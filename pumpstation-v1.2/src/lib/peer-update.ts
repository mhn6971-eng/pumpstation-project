import { spawn } from "node:child_process";
import { openSync } from "node:fs";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import yauzl from "yauzl";
import { machineHeaders } from "./pair-token.ts";
import { peerFetch, type PeerFetchResponse } from "./peer-fetch.ts";
import { inspectUpdateZip } from "./update-zip.ts";
import { isNewerVersion } from "./updater.ts";
import { zipStored, type ZipEntry } from "./zip.ts";
import { APP_VERSION } from "./version.ts";

/**
 * Peer-to-peer program update over the existing pinned HTTPS link.
 *
 * Serving side (whoever is currently installed): builds one cached ZIP of the
 * application folder — exactly the file set and layout produced by
 * scripts/package-update.py (stored entries under pumpstation-v1.2/) — and
 * exposes its manifest {version, sha256, sizeBytes} plus the package bytes.
 *
 * Receiving side: when the peer announces a strictly newer version, it
 * downloads the package through the pinned/cert-verified peer connection,
 * verifies SHA-256 and the update-ZIP structure, extracts it OUTSIDE the app
 * folder, and hands the proven Windows updater (update-windows.ps1 from the
 * extracted layout) to PowerShell detached. The updater itself stops the
 * server, backs up the database, swaps the app folder, rebuilds and relaunches
 * — the same code path operators already run manually. Nothing here touches
 * the disabled legacy in-app updater (scripts/update-runner.mjs).
 *
 * Safety: authenticated peer session + pinned TLS fingerprint, strictly newer
 * versions only, 100 MB package cap, SHA-256 pinning, entry traversal guards,
 * per-version failure backoff (30 min), and an operator toggle
 * (settings.peerAutoUpdate, per-node only — never replicated).
 */

const ARCHIVE_ROOT = "pumpstation-v1.2/";
const MAX_PACKAGE_BYTES = 100 * 1024 * 1024;
const MAX_EXTRACTED_BYTES = 500 * 1024 * 1024;
const MAX_ENTRIES = 20_000;
const FAILURE_BACKOFF_MS = 30 * 60 * 1000;

// Mirror of scripts/package-update.py — keep in sync.
const ROOT_FILES = [
  ".gitignore", "CODE-MAP_FA.md", "CODE_ALL_FA.txt", "README_PREVIEW_FA.md",
  "package.json", "package-lock.json", "next.config.ts", "tsconfig.json",
  "eslint.config.mjs", "postcss.config.mjs", "drizzle.config.json",
  "launch-pumpstation.ps1", "launch-pumpstation.vbs", "data/roster.sample.json",
] as const;
const BUNDLE_DIRS = ["src", "public", "scripts", "audit", "docs", "drizzle", "deploy"] as const;
const DENIED_DIRS = new Set([".git", "node_modules", ".next", ".data", ".audit", "coverage", "dist", "out", "build", "__pycache__"]);

export class PeerUpdateError extends Error {
  readonly status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.status = status;
  }
}

export type PeerUpdateManifest = { version: string; sha256: string; sizeBytes: number; entryCount: number };
export type PeerUpdateBundle = PeerUpdateManifest & { file: string };

export type PeerUpdateOutcome =
  | { outcome: "up-to-date"; peerVersion: string | null }
  | { outcome: "deferred"; version: string; retryAfterMs: number }
  | { outcome: "busy"; version: string }
  | { outcome: "staged"; version: string; dryRun: boolean; stageDir: string; sha256: string }
  | { outcome: "restarting"; version: string; sha256: string };

export function peerUpdateAppDir(): string {
  return path.resolve(process.env.PUMPSTATION_APP_DIR?.trim() || process.cwd());
}

export function peerUpdateDir(): string {
  const configured = process.env.PUMPSTATION_DATA_ROOT?.trim();
  const pglite = process.env.PGLITE_DATA_DIR?.trim();
  const base = configured ? path.resolve(configured) : pglite ? path.dirname(path.resolve(pglite)) : path.resolve(".data");
  return path.join(base, "peer-update");
}

function isDeniedDirName(name: string): boolean {
  const lower = name.toLowerCase();
  return DENIED_DIRS.has(lower) || lower.startsWith(".env");
}

function isIncludedFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return !(lower.endsWith(".local.json") || lower.endsWith(".log") || lower.endsWith(".zip")
    || lower.endsWith(".pyc") || lower.endsWith(".tsbuildinfo") || lower === "roster.local.json");
}

async function collectBundleFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  for (const name of ROOT_FILES) files.push(path.join(root, name));
  const walk = async (dir: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!isDeniedDirName(entry.name)) await walk(full);
      } else if (entry.isFile() && isIncludedFileName(entry.name)) {
        files.push(full);
      }
    }
  };
  for (const dir of BUNDLE_DIRS) await walk(path.join(root, dir));
  return files.sort();
}

let bundleBuild: Promise<PeerUpdateBundle> | null = null;

/** Build (once per installed version) and cache this node's update package. */
export async function ensurePeerUpdateBundle(): Promise<PeerUpdateBundle> {
  if (bundleBuild) return bundleBuild;
  bundleBuild = (async () => {
    const dir = peerUpdateDir();
    await mkdir(dir, { recursive: true });
    const zipFile = path.join(dir, "bundle.zip");
    const metaFile = path.join(dir, "bundle-meta.json");
    try {
      const meta = JSON.parse(await readFile(metaFile, "utf8")) as Partial<PeerUpdateManifest>;
      if (meta.version === APP_VERSION && typeof meta.sha256 === "string" && Number.isSafeInteger(meta.sizeBytes)) {
        const bytes = await readFile(zipFile);
        if (bytes.byteLength === meta.sizeBytes) {
          return { version: APP_VERSION, sha256: meta.sha256, sizeBytes: bytes.byteLength, entryCount: meta.entryCount ?? 0, file: zipFile };
        }
      }
    } catch { /* rebuild below */ }

    const root = peerUpdateAppDir();
    const collected = await collectBundleFiles(root);
    const entries: ZipEntry[] = [];
    for (const file of collected) {
      const rel = path.relative(root, file).split(path.sep).join("/");
      entries.push({ name: `${ARCHIVE_ROOT}${rel}`, data: await readFile(file) });
    }
    const bytes = zipStored(entries);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const manifest: PeerUpdateManifest = { version: APP_VERSION, sha256, sizeBytes: bytes.byteLength, entryCount: entries.length };
    const tmpZip = `${zipFile}.${process.pid}.tmp`;
    const tmpMeta = `${metaFile}.${process.pid}.tmp`;
    await writeFile(tmpZip, bytes);
    await rename(tmpZip, zipFile);
    await writeFile(tmpMeta, JSON.stringify(manifest, null, 2));
    await rename(tmpMeta, metaFile);
    return { ...manifest, file: zipFile };
  })();
  try {
    return await bundleBuild;
  } finally {
    bundleBuild = null;
  }
}

type AttemptMarker = { version: string; at: number; failed: boolean };

async function readAttempt(): Promise<AttemptMarker | null> {
  try {
    const parsed = JSON.parse(await readFile(path.join(peerUpdateDir(), "attempt.json"), "utf8")) as Partial<AttemptMarker>;
    return typeof parsed.version === "string" && Number.isFinite(parsed.at) ? parsed as AttemptMarker : null;
  } catch {
    return null;
  }
}

async function writeAttempt(marker: AttemptMarker): Promise<void> {
  const dir = peerUpdateDir();
  await mkdir(dir, { recursive: true });
  const target = path.join(dir, "attempt.json");
  const temp = `${target}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(marker));
  await rename(temp, target);
}

function validManifest(value: unknown): PeerUpdateManifest | null {
  if (!value || typeof value !== "object") return null;
  const m = value as Partial<PeerUpdateManifest>;
  if (typeof m.version !== "string" || !/^\d+\.\d+\.\d+$/.test(m.version)) return null;
  if (typeof m.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(m.sha256)) return null;
  if (!Number.isSafeInteger(m.sizeBytes) || (m.sizeBytes as number) < 1024 || (m.sizeBytes as number) > MAX_PACKAGE_BYTES) return null;
  return m as PeerUpdateManifest;
}

function validateExtractName(name: string): string {
  if (!name || name.includes("\0") || name.includes("\\") || name.startsWith("/") || /^[A-Za-z]:/.test(name)) {
    throw new PeerUpdateError(`نام مسیر نامعتبر در بستهٔ بروزرسانی: ${name.slice(0, 120)}`, 409);
  }
  if (!name.startsWith(ARCHIVE_ROOT)) throw new PeerUpdateError("ساختار بستهٔ بروزرسانی سیستم مقابل معتبر نیست", 409);
  const parts = name.split("/").filter(Boolean);
  if (parts.some((p) => p === "." || p === "..")) throw new PeerUpdateError("مسیر ناامن در بستهٔ بروزرسانی", 409);
  return parts.join("/");
}

async function extractUpdateZip(buffer: Buffer, stageRoot: string): Promise<number> {
  const zip = await yauzl.fromBufferPromise(buffer, {
    autoClose: true,
    lazyEntries: true,
    decodeStrings: true,
    validateEntrySizes: true,
    strictFileNames: true,
  });
  let count = 0;
  let total = 0;
  try {
    for await (const entry of zip.eachEntry()) {
      count += 1;
      if (count > MAX_ENTRIES) throw new PeerUpdateError("تعداد فایل‌های بستهٔ بروزرسانی بیش از حد مجاز است", 409);
      const relPosix = validateExtractName(entry.fileName);
      const fileType = (entry.externalFileAttributes >>> 16) & 0xf000;
      if (fileType === 0xa000 || (fileType !== 0 && fileType !== 0x8000 && fileType !== 0x4000)) {
        throw new PeerUpdateError("نوع فایل ویژه در بستهٔ بروزرسانی مجاز نیست", 409);
      }
      if (entry.fileName.endsWith("/")) continue;
      if (entry.uncompressedSize > MAX_EXTRACTED_BYTES) throw new PeerUpdateError("یک فایل بستهٔ بروزرسانی بیش از حد بزرگ است", 409);
      total += entry.uncompressedSize;
      if (total > MAX_EXTRACTED_BYTES) throw new PeerUpdateError("حجم بازشدهٔ بستهٔ بروزرسانی بیش از حد مجاز است", 409);
      const dest = path.resolve(stageRoot, ...relPosix.split("/"));
      if (dest !== stageRoot && !dest.startsWith(stageRoot + path.sep)) {
        throw new PeerUpdateError("مسیر ناامن در بستهٔ بروزرسانی", 409);
      }
      await mkdir(path.dirname(dest), { recursive: true });
      const stream = await zip.openReadStreamPromise(entry);
      await pipeline(stream, createWriteStream(dest));
    }
  } finally {
    if (zip.isOpen) zip.close();
  }
  return count;
}

let applyInFlight = false;

/**
 * Fetch the peer's update manifest and, when it announces a strictly newer
 * version, download + verify + stage + (on Windows) launch the updater.
 * The caller (route) supplies the pinned peer target, fingerprint and the
 * authenticated peer-session cookie for the current shift.
 */
export async function applyPeerUpdate(opts: {
  target: URL;
  fingerprint: string;
  /** نشست کاربری همتا (مسیر قدیمی) — یکی از cookie/pairToken کافی است؛ مسیر خودکار بدون PIN از توکن جفت‌سازی استفاده می‌کند. */
  cookie?: string;
  pairToken?: string;
  force?: boolean;
}): Promise<PeerUpdateOutcome> {
  const authHeaders = machineHeaders(opts.pairToken ?? "", opts.cookie ?? "");
  let response: PeerFetchResponse;
  try {
    response = await peerFetch(new URL("/api/sync/update/manifest", opts.target), {
      method: "GET",
      timeoutMs: 15_000,
      headers: authHeaders,
      expectedFingerprint: opts.fingerprint,
    });
  } catch {
    throw new PeerUpdateError("دسترسی به سیستم مقابل برای بررسی بروزرسانی برقرار نشد", 502);
  }
  if (response.status === 401 || response.status === 403) {
    throw new PeerUpdateError("اعتماد ماشینی به سیستم مقابل برقرار نیست؛ از پنل اتصال جفت‌سازی خودکار را بزنید", 401);
  }
  let manifestBody: { ok?: boolean; version?: unknown; sha256?: unknown; sizeBytes?: unknown } = {};
  try { manifestBody = await response.json() as typeof manifestBody; } catch { /* validated below */ }
  if (!response.ok || !manifestBody.ok) throw new PeerUpdateError("پاسخ بررسی بروزرسانی از سیستم مقابل معتبر نیست", 502);
  const manifest = validManifest(manifestBody);
  if (!manifest) throw new PeerUpdateError("اعلام نسخهٔ سیستم مقابل نامعتبر است", 502);

  if (!isNewerVersion(manifest.version, APP_VERSION)) {
    return { outcome: "up-to-date", peerVersion: manifest.version };
  }

  if (!opts.force) {
    const attempt = await readAttempt();
    if (attempt?.failed && attempt.version === manifest.version) {
      const retryAfterMs = FAILURE_BACKOFF_MS - (Date.now() - attempt.at);
      if (retryAfterMs > 0) return { outcome: "deferred", version: manifest.version, retryAfterMs };
    }
  }
  if (applyInFlight) return { outcome: "busy", version: manifest.version };
  applyInFlight = true;
  const startedAt = Date.now();
  try {
    await writeAttempt({ version: manifest.version, at: startedAt, failed: true });

    // Download with a hard size cap while hashing.
    let packageResponse: PeerFetchResponse;
    try {
      packageResponse = await peerFetch(new URL("/api/sync/update/package", opts.target), {
        method: "GET",
        timeoutMs: 120_000,
        headers: authHeaders,
        expectedFingerprint: opts.fingerprint,
        maxResponseBytes: MAX_PACKAGE_BYTES,
      });
    } catch {
      throw new PeerUpdateError("دانلود بستهٔ بروزرسانی از سیستم مقابل ناموفق بود", 502);
    }
    if (packageResponse.status === 401 || packageResponse.status === 403) {
      throw new PeerUpdateError("نشست سیستم مقابل منقضی شده است؛ اتصال امن را دوباره برقرار کنید", 401);
    }
    if (!packageResponse.ok) throw new PeerUpdateError("دریافت بستهٔ بروزرسانی از سیستم مقابل ناموفق بود", 502);

    const dir = peerUpdateDir();
    await mkdir(dir, { recursive: true });
    const stamp = new Date(startedAt).toISOString().replace(/[:.]/g, "-");
    const tempFile = path.join(dir, `download-${manifest.version}-${stamp}.zip.tmp`);
    const buffer = Buffer.from(await packageResponse.bytes());
    if (buffer.byteLength !== manifest.sizeBytes) throw new PeerUpdateError("حجم بستهٔ دریافتی با اعلام سیستم مقابل یکسان نیست", 409);
    if (createHash("sha256").update(buffer).digest("hex") !== manifest.sha256) {
      throw new PeerUpdateError("امضای SHA-256 بستهٔ بروزرسانی با اعلام سیستم مقابل یکسان نیست", 409);
    }
    await writeFile(tempFile, buffer);

    let info;
    try {
      info = await inspectUpdateZip(buffer);
    } catch (error) {
      throw new PeerUpdateError(`بستهٔ بروزرسانی معتبر نیست: ${error instanceof Error ? error.message : "خطای ساختار ZIP"}`, 409);
    }
    if (info.version !== manifest.version || !isNewerVersion(info.version, APP_VERSION)) {
      throw new PeerUpdateError("نسخهٔ داخل بستهٔ بروزرسانی با اعلام سیستم مقابل یکسان نیست", 409);
    }

    // Extract OUTSIDE the app folder, next to the proven Windows updater.
    const stageParent = path.join(path.dirname(peerUpdateAppDir()), ".pumpstation-peer-update");
    const stageRoot = path.join(stageParent, `${manifest.version}-${stamp}`);
    await rm(stageParent, { recursive: true, force: true }).catch(() => {});
    await mkdir(stageRoot, { recursive: true });
    await extractUpdateZip(buffer, stageRoot);
    const extractedScript = path.join(stageRoot, ARCHIVE_ROOT, "scripts", "update-windows.ps1");
    const scriptPath = path.join(stageRoot, "update-windows.ps1");
    await copyFile(extractedScript, scriptPath);
    await rm(tempFile, { force: true }).catch(() => {});

    const dryRun = process.env.PUMPSTATION_PEER_UPDATE_DRYRUN === "1" || process.platform !== "win32";
    if (dryRun) {
      return { outcome: "staged", version: manifest.version, dryRun: true, stageDir: stageRoot, sha256: manifest.sha256 };
    }

    // خروجی آپدیتر در لاگ ذخیره می‌شود تا اگر تعویض فایل/بیلد وسط کار شکست خورد،
    // دلیلش قابل خواندن باشد (قبلاً stdio نادیده گرفته می‌شد و شکست پنهان می‌ماند).
    const updaterLog = path.join(dir, `updater-${manifest.version}.log`);
    let logFd: number | undefined;
    try { logFd = openSync(updaterLog, "a"); } catch { logFd = undefined; }
    const child = spawn("powershell.exe", [
      "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath,
    ], {
      cwd: stageRoot,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", logFd ?? "ignore", logFd ?? "ignore"],
      env: { ...process.env },
    });
    await new Promise<void>((resolve, reject) => {
      child.once("spawn", () => resolve());
      child.once("error", (error) => reject(error));
    });
    child.unref();
    await writeAttempt({ version: manifest.version, at: Date.now(), failed: false });
    return { outcome: "restarting", version: manifest.version, sha256: manifest.sha256 };
  } finally {
    applyInFlight = false;
  }
}

/** آخرین تلاش آپدیت peer (برای نمایش وضعیت در پنل اتصال). */
export async function readPeerUpdateAttempt(): Promise<AttemptMarker | null> {
  return readAttempt();
}

/** Stream helper for the serving route (package bytes from the cached bundle). */
export function peerUpdateBundleStream(file: string) {
  return createReadStream(file);
}

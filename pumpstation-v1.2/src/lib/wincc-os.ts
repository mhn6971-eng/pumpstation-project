import { execFile } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { SECRET, sessionSecretStatus } from "./secret.ts";

const execFileAsync = promisify(execFile);

export const WINCC_OS_CONFIG_KEY = "winccOsFolderConfig";
export const WINCC_OS_MAX_BYTES = 50 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set([".csv", ".tsv", ".txt", ".xlsx", ".zip"]);

export type WinccOsImportedReceipt = {
  size: number;
  mtimeMs: number;
  importedAt: string;
  hourlySaved: number;
  sha256?: string;
};

export type WinccOsFolderConfig = {
  osLabel: string;
  folderPath: string;
  username: string;
  lastStatus: "not_configured" | "connected" | "error";
  lastCheckedAt: string;
  lastError: string;
  autoPollEnabled: boolean;
  autoPollMinutes: number;
  staleWarnMinutes: number;
  tzMode: "tehran" | "utc";
  samplingMode: "hourly" | "shifts" | "all";
  lastPollAt: string;
  lastPollMs: number;
  lastSuccessImportAt: string;
  lastSuccessImportMs: number;
  knownHashes: Record<string, string>;
  importedFiles: Record<string, WinccOsImportedReceipt>;
};

export type WinccOsCredentials = {
  username: string;
  password: string;
};

export type WinccOsFileItem = {
  name: string;
  ext: string;
  size: number;
  mtimeMs: number;
  mtimeIso: string;
  alreadyImported: boolean;
  importedAt?: string;
};

type SecretEnvelope = { version: 1; iv: string; tag: string; ciphertext: string };

const OS_SECRET_FILE = path.resolve(
  process.cwd(),
  process.env.WINCC_OS_SECRET_FILE ?? ".data/wincc-os-secret.enc",
);
const ENCRYPTION_KEY = createHash("sha256").update("pumpstation-wincc-os-folder-v1\0").update(SECRET).digest();

export const DEFAULT_WINCC_OS_CONFIG: WinccOsFolderConfig = {
  osLabel: "سیستم OS / WinCC",
  folderPath: "",
  username: "",
  lastStatus: "not_configured",
  lastCheckedAt: "",
  lastError: "",
  autoPollEnabled: false,
  autoPollMinutes: 15,
  staleWarnMinutes: 120,
  tzMode: "tehran",
  samplingMode: "hourly",
  lastPollAt: "",
  lastPollMs: 0,
  lastSuccessImportAt: "",
  lastSuccessImportMs: 0,
  knownHashes: {},
  importedFiles: {},
};

export function pruneKnownHashes(knownHashes: Record<string, string>, maxEntries = 2000): Record<string, string> {
  const entries = Object.entries(knownHashes ?? {});
  if (entries.length <= maxEntries) return knownHashes;
  return Object.fromEntries(entries.slice(-maxEntries));
}

export function computeBufferSha256(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

export function isDuplicateOsFile(
  config: WinccOsFolderConfig,
  fileName: string,
  size: number,
  mtimeMs: number,
  sha256?: string,
): boolean {
  if (sha256 && config.knownHashes?.[sha256]) return true;
  const receipt = config.importedFiles?.[fileName];
  if (!receipt) return false;
  if (sha256 && receipt.sha256 && receipt.sha256 === sha256) return true;
  return receipt.size === size && Math.abs(receipt.mtimeMs - mtimeMs) < 1000;
}

export function evaluateWinccStaleStatus(
  config: WinccOsFolderConfig,
  nowMs = Date.now(),
): { stale: boolean; minutesSinceLastImport: number | null; warnMinutes: number; message: string } {
  const warnMinutes = Math.max(15, Math.min(1440, Number(config.staleWarnMinutes || 120)));
  if (!config.folderPath.trim()) {
    return { stale: false, minutesSinceLastImport: null, warnMinutes, message: "" };
  }
  if (!config.lastSuccessImportMs || config.lastSuccessImportMs <= 0) {
    if (config.autoPollEnabled) {
      return {
        stale: true,
        minutesSinceLastImport: null,
        warnMinutes,
        message: "هنوز هیچ فایل خروجی از پوشهٔ اشتراکی WinCC دریافت نشده است؛ ارتباط پوشه یا خروجی OS را بررسی کنید.",
      };
    }
    return { stale: false, minutesSinceLastImport: null, warnMinutes, message: "" };
  }
  const elapsedMin = Math.max(0, Math.round((nowMs - config.lastSuccessImportMs) / 60000));
  if (elapsedMin >= warnMinutes) {
    return {
      stale: true,
      minutesSinceLastImport: elapsedMin,
      warnMinutes,
      message: `بیش از ${elapsedMin} دقیقه از آخرین دریافت دادهٔ WinCC گذشته است (آستانهٔ هشدار: ${warnMinutes} دقیقه).`,
    };
  }
  return { stale: false, minutesSinceLastImport: elapsedMin, warnMinutes, message: "" };
}

/**
 * Extract `\\HOST\Share` from a Windows UNC path like `\\192.168.1.50\WinCC_Export\Sub`.
 * Returns null for local/mapped paths like `Z:\WinCC_Export`.
 */
export function extractUncShareRoot(folderPath: string): string | null {
  const normalized = folderPath.trim().replace(/\//g, "\\");
  const m = /^\\\\([^\\\/]+)\\([^\\\/]+)(?:\\.*)?$/.exec(normalized);
  if (!m) return null;
  return `\\\\${m[1]}\\${m[2]}`;
}

export function validateWinccFolderPath(rawPath: string): string {
  const trimmed = String(rawPath ?? "").trim();
  if (!trimmed) throw new Error("مسیر پوشهٔ اشتراکی سیستم OS وارد نشده است");
  if (trimmed.includes("\0") || /[\r\n]/.test(trimmed)) {
    throw new Error("مسیر پوشه نامعتبر است");
  }
  const unc = extractUncShareRoot(trimmed);
  if (unc) {
    const normalized = trimmed.replace(/\//g, "\\").replace(/\\+$/, "");
    if (normalized.split("\\").includes("..")) {
      throw new Error("مسیر پوشه نباید شامل '..' باشد");
    }
    return normalized;
  }
  if (/^[a-zA-Z]:[\\/]/.test(trimmed) || trimmed.startsWith("/")) {
    if (trimmed.split(/[\\/]/).includes("..")) {
      throw new Error("مسیر پوشه نباید شامل '..' باشد");
    }
    return trimmed.replace(/[\\/]+$/, "") || trimmed;
  }
  throw new Error("مسیر پوشه باید مسیر اشتراکی شبکه (مثل \\\\192.168.1.50\\WinCC_Export) یا مسیر کامل محلی/درایو متصل (مثل Z:\\WinCC_Export) باشد");
}

export function sanitizeWinccOsFileName(fileName: string): string {
  const clean = String(fileName ?? "").trim();
  if (!clean || clean.includes("/") || clean.includes("\\") || clean.includes("\0") || clean === "." || clean === "..") {
    throw new Error("نام فایل نامعتبر است");
  }
  const ext = path.extname(clean).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error("فقط فایل‌های خروجی WinCC با پسوند csv, zip, xlsx, txt, tsv مجاز هستند");
  }
  return clean;
}

export function saveOsFolderCredentials(creds: WinccOsCredentials | null): boolean {
  if (!creds || (!creds.username.trim() && !creds.password)) {
    try { rmSync(OS_SECRET_FILE, { force: true }); } catch { /* ignore */ }
    return true;
  }
  if (!sessionSecretStatus().persistent) return false;
  mkdirSync(path.dirname(OS_SECRET_FILE), { recursive: true, mode: 0o700 });
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", ENCRYPTION_KEY, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(creds), "utf8"), cipher.final()]);
  const envelope: SecretEnvelope = {
    version: 1,
    iv: iv.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
    ciphertext: ciphertext.toString("base64url"),
  };
  const tmp = `${OS_SECRET_FILE}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(envelope), { encoding: "utf8", mode: 0o600, flag: "wx" });
    renameSync(tmp, OS_SECRET_FILE);
    return true;
  } finally {
    try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
  }
}

export function loadOsFolderCredentials(): WinccOsCredentials | null {
  if (!existsSync(OS_SECRET_FILE)) return null;
  try {
    const raw = JSON.parse(readFileSync(OS_SECRET_FILE, "utf8")) as Partial<SecretEnvelope>;
    if (raw.version !== 1 || !raw.iv || !raw.tag || !raw.ciphertext) return null;
    const decipher = createDecipheriv("aes-256-gcm", ENCRYPTION_KEY, Buffer.from(raw.iv, "base64url"));
    decipher.setAuthTag(Buffer.from(raw.tag, "base64url"));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(raw.ciphertext, "base64url")),
      decipher.final(),
    ]).toString("utf8");
    const parsed = JSON.parse(plain) as Partial<WinccOsCredentials>;
    return {
      username: typeof parsed.username === "string" ? parsed.username : "",
      password: typeof parsed.password === "string" ? parsed.password : "",
    };
  } catch {
    return null;
  }
}

export function hasOsFolderPassword(): boolean {
  const c = loadOsFolderCredentials();
  return Boolean(c?.password);
}

/**
 * Connect ONLY to the single configured SMB UNC share on Windows when credentials are provided,
 * never joining or syncing the rest of the OS computer.
 */
async function ensureReadAccessToSingleFolder(folderPath: string, creds: WinccOsCredentials | null): Promise<void> {
  try {
    const st = await fs.stat(folderPath);
    if (!st.isDirectory()) throw new Error("مسیر انتخاب‌شده یک پوشه نیست");
    return;
  } catch (err) {
    const uncRoot = extractUncShareRoot(folderPath);
    if (process.platform === "win32" && uncRoot && creds?.username.trim() && creds?.password) {
      const connectWithNetUse = async () => {
        await execFileAsync(
          "net",
          ["use", uncRoot, `/user:${creds.username.trim()}`, creds.password, "/persistent:no"],
          { timeout: 10000, windowsHide: true },
        );
      };
      try {
        await connectWithNetUse();
      } catch {
        // Error 1219 (multiple connections to a server) or stale SMB session: reset this share and retry once
        try {
          await execFileAsync("net", ["use", uncRoot, "/delete", "/y"], { timeout: 6000, windowsHide: true });
        } catch {
          /* ignore */
        }
        try {
          await connectWithNetUse();
        } catch (netErr) {
          const msg = netErr instanceof Error ? netErr.message : String(netErr);
          throw new Error(`اتصال به پوشهٔ اشتراکی OS برقرار نشد (${msg})`);
        }
      }
      const st2 = await fs.stat(folderPath);
      if (!st2.isDirectory()) throw new Error("مسیر انتخاب‌شده یک پوشه نیست");
      return;
    }
    throw err;
  }
}

export type OsShareCandidate = { path: string; label: string; kind: "smb" | "drive" | "local" };

export async function discoverWindowsShareCandidates(): Promise<OsShareCandidate[]> {
  const found: OsShareCandidate[] = [];
  const seen = new Set<string>();
  const add = (p: string, label: string, kind: OsShareCandidate["kind"]) => {
    const norm = p.trim().replace(/[\\/]+$/, "");
    if (!norm || seen.has(norm.toLowerCase())) return;
    seen.add(norm.toLowerCase());
    found.push({ path: norm, label, kind });
  };

  if (process.platform === "win32") {
    try {
      const { stdout } = await execFileAsync("net", ["use"], { timeout: 6000, windowsHide: true });
      for (const line of stdout.split(/\r?\n/)) {
        const m = /(\\\\[^\s\\]+\\[^\s\\]+)/.exec(line);
        if (m) add(m[1], `اشتراک شبکه (${m[1]})`, "smb");
      }
    } catch { /* ignore */ }
    try {
      const { stdout } = await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-Command", "Get-PSDrive -PSProvider FileSystem | Select-Object Root,DisplayRoot | ConvertTo-Json -Compress"],
        { timeout: 6000, windowsHide: true },
      );
      const parsed = JSON.parse(stdout || "[]") as Array<{ Root?: string; DisplayRoot?: string }> | { Root?: string; DisplayRoot?: string };
      const list = Array.isArray(parsed) ? parsed : [parsed];
      for (const d of list) {
        if (d.DisplayRoot && d.DisplayRoot.startsWith("\\\\")) {
          add(d.DisplayRoot, `درایو شبکه (${d.Root ?? ""} -> ${d.DisplayRoot})`, "smb");
        } else if (d.Root && /^[A-Z]:\\$/i.test(d.Root) && d.Root.toUpperCase() !== "C:\\") {
          add(d.Root, `درایو ${d.Root}`, "drive");
        }
      }
    } catch { /* ignore */ }
    for (const candidate of ["C:\\WinCC_Export", "D:\\WinCC_Export", "E:\\WinCC_Export", "C:\\OS_Export", "D:\\OS_Export"]) {
      if (existsSync(candidate)) add(candidate, `پوشهٔ آماده (${candidate})`, "local");
    }
  }
  return found;
}

export async function pickWindowsFolderDialog(initialPath = ""): Promise<{ supported: boolean; cancelled: boolean; path: string }> {
  if (process.platform !== "win32") {
    return { supported: false, cancelled: true, path: "" };
  }
  const safeInit = initialPath.replace(/'/g, "''");
  const script = [
    "Add-Type -AssemblyName System.Windows.Forms;",
    "$dlg = New-Object System.Windows.Forms.FolderBrowserDialog;",
    "$dlg.Description = 'Select WinCC / OS Export Shared Folder';",
    "$dlg.ShowNewFolderButton = $false;",
    safeInit ? `if (Test-Path -LiteralPath '${safeInit}') { $dlg.SelectedPath = '${safeInit}'; }` : "",
    "$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0; Width = 1; Height = 1 };",
    "$res = $dlg.ShowDialog($owner);",
    "$owner.Dispose();",
    "if ($res -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dlg.SelectedPath) }",
  ].filter(Boolean).join(" ");
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-STA", "-Command", script],
      { timeout: 60000, windowsHide: true },
    );
    const picked = stdout.trim();
    return { supported: true, cancelled: !picked, path: picked };
  } catch {
    return { supported: true, cancelled: true, path: "" };
  }
}

export async function disconnectOsShare(folderPath: string): Promise<void> {
  const uncRoot = extractUncShareRoot(folderPath);
  if (process.platform === "win32" && uncRoot) {
    try {
      await execFileAsync("net", ["use", uncRoot, "/delete", "/y"], { timeout: 6000, windowsHide: true });
    } catch {
      /* share might already be unmounted */
    }
  }
}

export async function listWinccOsFolderFiles(
  config: WinccOsFolderConfig,
  creds: WinccOsCredentials | null,
): Promise<{
  connected: boolean;
  folderPath: string;
  shareRoot: string | null;
  files: WinccOsFileItem[];
  error?: string;
}> {
  if (!config.folderPath.trim()) {
    return {
      connected: false,
      folderPath: "",
      shareRoot: null,
      files: [],
      error: "مسیر پوشهٔ اشتراکی سیستم OS هنوز تنظیم نشده است",
    };
  }
  const safeFolder = validateWinccFolderPath(config.folderPath);
  const shareRoot = extractUncShareRoot(safeFolder);
  try {
    await ensureReadAccessToSingleFolder(safeFolder, creds);
    const entries = await fs.readdir(safeFolder, { withFileTypes: true });
    const files: WinccOsFileItem[] = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!ALLOWED_EXTENSIONS.has(ext)) continue;
      try {
        const full = path.join(safeFolder, entry.name);
        const st = await fs.stat(full);
        if (st.size <= 0 || st.size > WINCC_OS_MAX_BYTES) continue;
        const receipt = config.importedFiles?.[entry.name];
        const alreadyImported = Boolean(
          receipt && receipt.size === st.size && Math.abs(receipt.mtimeMs - st.mtimeMs) < 1000,
        );
        files.push({
          name: entry.name,
          ext,
          size: st.size,
          mtimeMs: Math.round(st.mtimeMs),
          mtimeIso: new Date(st.mtimeMs).toISOString(),
          alreadyImported,
          importedAt: alreadyImported ? receipt?.importedAt : undefined,
        });
      } catch {
        /* skip unreadable file entry */
      }
    }
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return { connected: true, folderPath: safeFolder, shareRoot, files };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code ?? "";
    let message = err instanceof Error ? err.message : "خطا در خواندن پوشهٔ اشتراکی OS";
    if (code === "ENOENT") message = "پوشهٔ اشتراکی OS پیدا نشد یا در دسترس نیست";
    else if (code === "EACCES" || code === "EPERM") message = "دسترسی خواندن به پوشهٔ اشتراکی OS رد شد؛ نام کاربری/رمز پوشه را بررسی کنید";
    return { connected: false, folderPath: safeFolder, shareRoot, files: [], error: message };
  }
}

export async function readWinccOsFolderFile(
  config: WinccOsFolderConfig,
  creds: WinccOsCredentials | null,
  fileName: string,
): Promise<{ fileName: string; buffer: Buffer; size: number; mtimeMs: number }> {
  const safeFolder = validateWinccFolderPath(config.folderPath);
  const safeName = sanitizeWinccOsFileName(fileName);
  await ensureReadAccessToSingleFolder(safeFolder, creds);
  const full = path.join(safeFolder, safeName);
  const st = await fs.stat(full);
  if (!st.isFile()) throw new Error("مورد انتخاب‌شده فایل نیست");
  if (st.size <= 0) throw new Error("فایل انتخاب‌شده خالی است");
  if (st.size > WINCC_OS_MAX_BYTES) throw new Error("حجم فایل بیش از ۵۰ مگابایت است");
  const buffer = await fs.readFile(full);
  return { fileName: safeName, buffer, size: st.size, mtimeMs: Math.round(st.mtimeMs) };
}

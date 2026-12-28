import { createHash, randomBytes } from "node:crypto";
import { constants, createReadStream, createWriteStream } from "node:fs";
import { finished, pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import { Readable, Transform, type Writable } from "node:stream";
import { copyFile, cp, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { createInterface } from "node:readline";
import path from "node:path";
import { db } from "@/db";
import { archiveRuns, catalogs, channels, settings, shifts } from "@/db/schema";
import { APP_VERSION } from "@/lib/version";
import { ARCHIVE_DIR } from "@/lib/archive";
import { BUNDLE_SERIAL_TABLES, BUNDLE_TABLES, BACKUP_DIR, CATALOG_DIR } from "@/lib/backup";
import { eq, gt, sql } from "drizzle-orm";
import { badRequest } from "@/lib/errors";
import { isProcessIntervalsStartDay, PROCESS_INTERVALS_V2_START_DAY } from "@/lib/restore-schedule-marker";

export const BUNDLE_DIR = path.join(BACKUP_DIR, "bundles");
const FORMAT = "pumpstation-recovery-bundle";
const FORMAT_VERSION = 1;
const PAGE_SIZE = 5000;
const RESTORE_BATCH = 400;

type BundleAsset = { path: string; bytes: number; sha256: string };
type BundleTable = { table: string; file: string; rows: number; bytes: number; contentBytes: number; sha256: string; fileSha256: string };
export type BundleManifest = {
  format: string;
  formatVersion: number;
  name: string;
  createdAt: string;
  appVersion: string;
  tables: BundleTable[];
  tableCounts: Record<string, number>;
  assets: BundleAsset[];
  missingCatalogFiles: string[];
  missingColdFiles: string[];
  complete: boolean;
  totalBytes: number;
};

function sha256(data: Uint8Array | string) {
  return createHash("sha256").update(data).digest("hex");
}

async function hashFile(file: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

function safeLeaf(value: string) {
  const leaf = path.basename(value.replace(/\\/g, "/"));
  const safe = leaf.replace(/[^\w.-]/g, "_");
  if (!safe || safe === "." || safe === "..") throw new Error("نام فایل نامعتبر است");
  return safe;
}

function safeBundleName(name: string) {
  if (!/^pumpstation-bundle-[a-zA-Z0-9_-]+$/.test(name) || path.basename(name) !== name) {
    throw new Error("نام بستهٔ بازیابی نامعتبر است");
  }
  return name;
}

async function writeLine(stream: Writable, text: string) {
  if (!stream.write(text)) await once(stream, "drain");
}

function tableFileName(name: string) {
  if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(name)) throw new Error(`نام جدول نامعتبر است: ${name}`);
  return `tables/${name}.jsonl.gz`;
}

async function assetMetadata(root: string, relativePath: string): Promise<BundleAsset> {
  const file = path.join(root, ...relativePath.split("/"));
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error(`دارایی بسته فایل عادی نیست: ${relativePath}`);
  return { path: relativePath, bytes: info.size, sha256: await hashFile(file) };
}

async function addAsset(stage: string, source: string, relativePath: string, assets: BundleAsset[]) {
  const target = path.join(stage, ...relativePath.split("/"));
  await mkdir(path.dirname(target), { recursive: true });
  await copyFile(source, target);
  const item = await assetMetadata(stage, relativePath);
  const samePath = assets.find((asset) => asset.path === item.path);
  if (samePath && samePath.sha256 !== item.sha256) throw new Error(`دو فایل متفاوت نام یکسان دارند: ${relativePath}`);
  if (!samePath) assets.push(item);
  return item;
}

function transformExportRow(table: string, raw: Record<string, unknown>, assets: BundleAsset[], missingCatalogFiles: string[], coldFiles: Set<string>, missingColdFiles: Set<string>) {
  const row = { ...raw };
  if (table === "channels") row.token = "";
  if (table === "shifts") {
    // Authentication credentials are node-local; never transfer the primary PIN/hash or role.
    row.pin = "";
    row.role = "operator";
    row.totpSecret = "";
    row.totpPending = "";
    row.totpEnabled = false;
    row.totpBackupCodes = [];
    row.totpEnabledAt = "";
  }
  if (table === "catalogs") {
    const storedPath = String(row.path ?? "");
    if (storedPath) {
      let fileName = "";
      try { fileName = safeLeaf(storedPath); } catch { /* فایل نامعتبر به‌عنوان مفقود ثبت می‌شود */ }
      const assetPath = fileName ? `assets/catalogs/${fileName}` : "";
      const asset = assets.find((item) => item.path === assetPath);
      if (asset) {
        row.path = fileName;
        row.sha256 = asset.sha256;
      } else {
        missingCatalogFiles.push(`${String(row.tag ?? "")} — ${String(row.name ?? "کاتالوگ")}`);
        row.path = "";
        row.data = "";
      }
    } else if (!String(row.data ?? "")) {
      missingCatalogFiles.push(`${String(row.tag ?? "")} — ${String(row.name ?? "کاتالوگ")}`);
    }
  }
  if (table === "archiveRuns") {
    const stored = String(row.file ?? "");
    let fileName = "";
    try { fileName = stored ? safeLeaf(stored) : ""; } catch { /* مسیر قدیمی/نامعتبر */ }
    if (fileName && coldFiles.has(fileName)) row.file = fileName;
    else {
      if (stored) missingColdFiles.add(fileName || stored);
      row.file = "";
    }
  }
  return row;
}

async function writeTableSnapshot(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], stage: string, name: string, table: unknown, assets: BundleAsset[], missingCatalogFiles: string[], coldFiles: Set<string>, missingColdFiles: Set<string>): Promise<BundleTable> {
  const relativePath = tableFileName(name);
  const fullPath = path.join(stage, ...relativePath.split("/"));
  await mkdir(path.dirname(fullPath), { recursive: true });
  const gzip = createGzip({ level: 6 });
  const output = createWriteStream(fullPath);
  gzip.pipe(output);
  const gzipDone = finished(gzip);
  const outputDone = finished(output);
  const hash = createHash("sha256");
  let contentBytes = 0;
  let rowsWritten = 0;
  let cursor: unknown = undefined;
  const sortColumn = name === "motors" ? "tag" : ["channels", "shifts", "settings"].includes(name) ? "key" : "id";
  const sortField = (table as Record<string, unknown>)[sortColumn] as never;
  try {
    for (;;) {
      const query = tx.select().from(table as never);
      const page = cursor === undefined
        ? await query.orderBy(sortField).limit(PAGE_SIZE)
        : await query.where(gt(sortField, cursor as never)).orderBy(sortField).limit(PAGE_SIZE);
      const rows = page as unknown as Record<string, unknown>[];
      if (!rows.length) break;
      for (const raw of rows) {
        const line = `${JSON.stringify(transformExportRow(name, raw, assets, missingCatalogFiles, coldFiles, missingColdFiles))}\n`;
        const lineBytes = Buffer.byteLength(line, "utf8");
        hash.update(line);
        contentBytes += lineBytes;
        await writeLine(gzip, line);
        rowsWritten += 1;
      }
      cursor = rows[rows.length - 1][sortColumn];
      if (rows.length < PAGE_SIZE) break;
    }
    gzip.end();
    await Promise.all([gzipDone, outputDone]);
  } catch (error) {
    gzip.destroy(error instanceof Error ? error : undefined);
    output.destroy(error instanceof Error ? error : undefined);
    await Promise.allSettled([gzipDone, outputDone]);
    throw error;
  }
  const info = await stat(fullPath);
  return { table: name, file: relativePath, rows: rowsWritten, bytes: info.size, contentBytes, sha256: hash.digest("hex"), fileSha256: await hashFile(fullPath) };
}

/** پوشهٔ قابل‌انتقال، با جدول‌بندیِ جریانی تا آرشیو بزرگ یک‌جا وارد RAM نشود. */
export async function writeBackupBundle() {
  await mkdir(BUNDLE_DIR, { recursive: true });
  const suffix = `${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}-${randomBytes(3).toString("hex")}`;
  const name = `pumpstation-bundle-${suffix}`;
  const stage = path.join(BUNDLE_DIR, `.${name}.tmp`);
  const destination = path.join(BUNDLE_DIR, name);
  await mkdir(stage, { recursive: true });

  try {
    const assets: BundleAsset[] = [];
    const missingCatalogFiles: string[] = [];
    const missingColdFiles = new Set<string>();
    const coldFiles = new Set<string>();
    const tableFiles: BundleTable[] = [];
    await db.transaction(async (tx) => {
      await tx.execute(sql`set transaction isolation level repeatable read`);
      const catalogRows = await tx.select().from(catalogs);
      for (const row of catalogRows) {
        const storedPath = String(row.path ?? "");
        if (!storedPath) continue;
        let fileName = "";
        try { fileName = safeLeaf(storedPath); } catch { /* تبدیل پایین‌تر به هشدار می‌شود */ }
        const source = fileName ? path.join(CATALOG_DIR, fileName) : "";
        const actual = source ? await stat(source).then((s) => s.isFile() ? hashFile(source) : "").catch(() => "") : "";
        if (!actual || (row.sha256 && actual !== row.sha256)) continue;
        await addAsset(stage, source, `assets/catalogs/${fileName}`, assets);
      }
      const runs = await tx.select({ file: archiveRuns.file }).from(archiveRuns);
      for (const run of runs) {
        const stored = String(run.file ?? "");
        if (!stored) continue;
        let fileName = "";
        try { fileName = safeLeaf(stored); } catch { /* ثبت پایین‌تر به‌عنوان فایل سرد مفقود می‌شود */ }
        const source = fileName ? path.join(ARCHIVE_DIR, fileName) : "";
        const info = source ? await stat(source).catch(() => null) : null;
        if (!info?.isFile() || !fileName.endsWith(".jsonl.gz")) {
          missingColdFiles.add(fileName || stored);
          continue;
        }
        await addAsset(stage, source, `assets/archive/${fileName}`, assets);
        coldFiles.add(fileName);
      }
      for (const [name, table] of Object.entries(BUNDLE_TABLES)) {
        tableFiles.push(await writeTableSnapshot(tx, stage, name, table, assets, missingCatalogFiles, coldFiles, missingColdFiles));
      }
    });

    const tableCounts = Object.fromEntries(tableFiles.map((item) => [item.table, item.rows]));
    const totalBytes = tableFiles.reduce((sum, item) => sum + item.bytes, 0) + assets.reduce((sum, item) => sum + item.bytes, 0);
    const manifest: BundleManifest = {
      format: FORMAT,
      formatVersion: FORMAT_VERSION,
      name,
      createdAt: new Date().toISOString(),
      appVersion: APP_VERSION,
      tables: tableFiles,
      tableCounts,
      assets,
      missingCatalogFiles: [...new Set(missingCatalogFiles)],
      missingColdFiles: [...missingColdFiles],
      complete: missingCatalogFiles.length === 0 && missingColdFiles.size === 0,
      totalBytes,
    };
    await writeFile(path.join(stage, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
    await rename(stage, destination);
    return {
      name,
      bytes: totalBytes,
      rows: Object.values(tableCounts).reduce((sum, count) => sum + count, 0),
      tableCounts,
      assets: assets.length,
      complete: manifest.complete,
      warnings: [...manifest.missingCatalogFiles.map((file) => `PDF مفقود/ناسازگار: ${file}`), ...manifest.missingColdFiles.map((file) => `فایل سرد مفقود: ${file}`)],
    };
  } catch (error) {
    await rm(stage, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

async function readManifest(root: string, name: string): Promise<BundleManifest> {
  const safe = safeBundleName(name);
  const directoryInfo = await lstat(path.join(root, safe));
  const manifestPath = path.join(root, safe, "manifest.json");
  const manifestInfo = await lstat(manifestPath);
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink() || !manifestInfo.isFile() || manifestInfo.isSymbolicLink()) throw new Error("پوشه یا manifest بسته فایل امنی نیست");
  const raw = JSON.parse(await readFile(manifestPath, "utf8")) as BundleManifest;
  if (raw.format !== FORMAT || raw.formatVersion !== FORMAT_VERSION || raw.name !== safe || !Array.isArray(raw.tables) || !Array.isArray(raw.assets)) {
    throw new Error("قالب بستهٔ بازیابی پشتیبانی نمی‌شود یا manifest مخدوش است");
  }
  return raw;
}

async function scanTableFile(root: string, item: BundleTable, onRow: (row: Record<string, unknown>) => void | Promise<void>) {
  const relative = item.file;
  if (relative !== tableFileName(item.table)) throw new Error(`مسیر جدول ناامن است: ${relative}`);
  const fullPath = path.join(root, ...relative.split("/"));
  const fileInfo = await lstat(fullPath);
  if (!fileInfo.isFile() || fileInfo.isSymbolicLink() || fileInfo.size !== item.bytes) throw new Error(`حجم فایل فشردهٔ ${item.table} ناسازگار است`);
  const fileHash = createHash("sha256");
  const hash = createHash("sha256");
  let contentBytes = 0;
  let rows = 0;
  const input = createReadStream(fullPath);
  input.on("data", (chunk) => fileHash.update(chunk));
  const gunzip = input.pipe(createGunzip());
  const lines = createInterface({ input: gunzip, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      const normalized = `${line}\n`;
      hash.update(normalized);
      contentBytes += Buffer.byteLength(normalized, "utf8");
      if (!line) continue;
      let row: unknown;
      try { row = JSON.parse(line); } catch { throw new Error(`JSON سطر ${rows + 1} در ${item.table} خراب است`); }
      if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error(`ردیف نامعتبر در جدول ${item.table}`);
      await onRow(row as Record<string, unknown>);
      rows += 1;
    }
  } finally {
    lines.close();
    if (!input.destroyed) input.destroy();
    if (!gunzip.destroyed) gunzip.destroy();
  }
  if (rows !== item.rows || contentBytes !== item.contentBytes || hash.digest("hex") !== item.sha256 || fileHash.digest("hex") !== item.fileSha256) {
    throw new Error(`شمار ردیف، حجم یا checksum محتوای جدول ${item.table} ناسازگار است`);
  }
  return rows;
}

async function verifyAt(root: string, name: string) {
  const manifest = await readManifest(root, name);
  const expectedNames = Object.keys(BUNDLE_TABLES).sort();
  const actualNames = manifest.tables.map((item) => item.table).sort();
  if (expectedNames.join("|") !== actualNames.join("|")) throw new Error("فهرست جدول‌های بسته ناقص یا تکراری است");

  const assetSet = new Set<string>();
  let bytes = 0;
  for (const asset of manifest.assets) {
    const parts = String(asset.path ?? "").split("/");
    if (parts.length !== 3 || parts[0] !== "assets" || !["catalogs", "archive"].includes(parts[1]) || safeLeaf(parts[2]) !== parts[2]) {
      throw new Error(`مسیر دارایی ناامن/نامعتبر است: ${asset.path}`);
    }
    if (assetSet.has(asset.path)) throw new Error(`دارایی تکراری در manifest: ${asset.path}`);
    assetSet.add(asset.path);
    const actual = await assetMetadata(path.join(root, name), asset.path);
    if (actual.bytes !== asset.bytes || actual.sha256 !== asset.sha256) throw new Error(`checksum یا حجم دارایی ناسازگار است: ${asset.path}`);
    bytes += actual.bytes;
  }

  let missingCatalogs = 0;
  const catalogPaths = new Set(manifest.assets.filter((asset) => asset.path.startsWith("assets/catalogs/")).map((asset) => asset.path.slice("assets/catalogs/".length)));
  const counts: Record<string, number> = {};
  for (const item of manifest.tables) {
    if (manifest.tableCounts[item.table] !== item.rows) throw new Error(`شمار ردیف‌های ${item.table} با manifest نمی‌خواند`);
    counts[item.table] = await scanTableFile(path.join(root, name), item, (row) => {
      if (item.table === "channels" && row.token !== "") throw new Error("توکن کانال در بستهٔ خارجی باید خالی باشد");
      if (item.table === "shifts" && (row.pin !== "" || row.role !== "operator" || row.totpSecret !== "" || row.totpPending !== "" || row.totpEnabled !== false || !Array.isArray(row.totpBackupCodes) || row.totpBackupCodes.length !== 0 || row.totpEnabledAt !== "")) {
        throw new Error("اطلاعات ورود یا نقش در بستهٔ خارجی باید حذف/خنثی شده باشد");
      }
      if (item.table === "catalogs") {
        const storedPath = String(row.path ?? "");
        if (storedPath && !catalogPaths.has(safeLeaf(storedPath))) throw new Error(`PDF کاتالوگ داخل بسته نیست: ${storedPath}`);
        if (!storedPath && !String(row.data ?? "")) missingCatalogs += 1;
      }
    });
    bytes += item.bytes;
  }
  if (manifest.complete !== (missingCatalogs === 0 && manifest.missingColdFiles.length === 0)
    || manifest.complete !== (manifest.missingCatalogFiles.length === 0 && manifest.missingColdFiles.length === 0)) {
    throw new Error("وضعیت کامل‌بودن بسته با فهرست فایل‌های کاتالوگ/آرشیو مفقود نمی‌خواند");
  }
  if (manifest.totalBytes !== bytes) throw new Error("حجم کل بسته با manifest نمی‌خواند");
  return { manifest, bytes, counts };
}

/** بررسی کامل جریانی؛ هیچ تغییری در دیتابیس اعمال نمی‌شود. */
export async function verifiedBundleManifest(name: string) {
  return (await verifyAt(BUNDLE_DIR, name)).manifest;
}

const REMOTE_BUNDLE_MAX_BYTES = 512 * 1024 * 1024;
const REMOTE_BUNDLE_FILE_MAX_BYTES = 128 * 1024 * 1024;

export function validateRemoteBundleManifest(value: unknown, expectedVersion = APP_VERSION): BundleManifest {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw badRequest("manifest بستهٔ دریافتی معتبر نیست");
  const manifest = value as Partial<BundleManifest>;
  if (manifest.format !== FORMAT || manifest.formatVersion !== FORMAT_VERSION || typeof manifest.name !== "string") throw badRequest("قالب بستهٔ دریافتی پشتیبانی نمی‌شود");
  safeBundleName(manifest.name);
  if (manifest.appVersion !== expectedVersion) throw badRequest("نسخهٔ دو سامانه یکسان نیست؛ همگام‌سازی بسته متوقف شد");
  if (manifest.complete !== true || !Array.isArray(manifest.tables) || !Array.isArray(manifest.assets)
    || !Array.isArray(manifest.missingCatalogFiles) || !Array.isArray(manifest.missingColdFiles)
    || manifest.missingCatalogFiles.length || manifest.missingColdFiles.length) throw badRequest("بسته ناقص است یا فایل‌های همراه آن مفقودند؛ دادهٔ مقصد تغییری نکرد");
  const expectedTables = Object.keys(BUNDLE_TABLES).sort();
  const actualTables = manifest.tables.map((item) => item?.table).sort();
  if (expectedTables.join("|") !== actualTables.join("|")) throw badRequest("فهرست جدول‌های بسته ناقص یا تکراری است");
  const paths = new Set<string>();
  let totalBytes = 0;
  for (const item of manifest.tables) {
    if (typeof item?.bytes === "number" && item.bytes > REMOTE_BUNDLE_FILE_MAX_BYTES) throw badRequest("یکی از فایل‌های بسته از سقف انتقال ۱۲۸ مگابایت بیشتر است؛ دادهٔ مقصد تغییری نکرد");
    if (item.file !== tableFileName(item.table) || !Number.isSafeInteger(item.bytes) || item.bytes < 1 || item.bytes > REMOTE_BUNDLE_FILE_MAX_BYTES
      || !Number.isSafeInteger(item.rows) || item.rows < 0 || !Number.isSafeInteger(item.contentBytes) || item.contentBytes < 0
      || !/^[a-f0-9]{64}$/.test(item.sha256) || !/^[a-f0-9]{64}$/.test(item.fileSha256)
      || manifest.tableCounts?.[item.table] !== item.rows || paths.has(item.file)) throw badRequest("مشخصات یک جدول در manifest ناامن یا ناسازگار است");
    paths.add(item.file); totalBytes += item.bytes;
  }
  if (manifest.assets.length > 1000) throw badRequest("تعداد دارایی‌های بسته بیش از سقف مجاز است");
  for (const item of manifest.assets) {
    if (typeof item?.bytes === "number" && item.bytes > REMOTE_BUNDLE_FILE_MAX_BYTES) throw badRequest("یکی از دارایی‌های بسته از سقف انتقال ۱۲۸ مگابایت بیشتر است؛ دادهٔ مقصد تغییری نکرد");
    const parts = typeof item.path === "string" ? item.path.split("/") : [];
    if (parts.length !== 3 || parts[0] !== "assets" || !["catalogs", "archive"].includes(parts[1])
      || safeLeaf(parts[2]) !== parts[2] || !Number.isSafeInteger(item.bytes) || item.bytes < 1
      || item.bytes > REMOTE_BUNDLE_FILE_MAX_BYTES || !/^[a-f0-9]{64}$/.test(item.sha256) || paths.has(item.path)) {
      throw badRequest("مشخصات یک دارایی در manifest ناامن یا ناسازگار است");
    }
    paths.add(item.path); totalBytes += item.bytes;
  }
  if (totalBytes !== manifest.totalBytes || totalBytes > REMOTE_BUNDLE_MAX_BYTES) throw badRequest("حجم کل بسته از سقف ۵۱۲ مگابایت بیشتر است یا با manifest نمی‌خواند");
  return manifest as BundleManifest;
}

/** Stream each manifest-listed file to a private staging folder; verify bytes before atomic publication. */
export async function receiveRemoteBundle(value: unknown, fetchFile: (relativePath: string) => Promise<Response>) {
  const manifest = validateRemoteBundleManifest(value);
  await mkdir(BUNDLE_DIR, { recursive: true });
  const destination = path.join(BUNDLE_DIR, manifest.name);
  if (await lstat(destination).then(() => true).catch(() => false)) {
    const existing = await verifyAt(BUNDLE_DIR, manifest.name);
    if (existing.manifest.createdAt !== manifest.createdAt || existing.manifest.totalBytes !== manifest.totalBytes) throw badRequest("بسته‌ای با همین نام از قبل وجود دارد اما با نسخهٔ دریافتی یکسان نیست");
    return { name: manifest.name, bytes: existing.bytes, existing: true };
  }
  const stage = await mkdtemp(path.join(BUNDLE_DIR, `.${manifest.name}.receive-`));
  try {
    const files = [
      ...manifest.tables.map((item) => ({ path: item.file, bytes: item.bytes, sha256: item.fileSha256 })),
      ...manifest.assets.map((item) => ({ path: item.path, bytes: item.bytes, sha256: item.sha256 })),
    ];
    for (const file of files) {
      const target = path.join(stage, ...file.path.split("/"));
      await mkdir(path.dirname(target), { recursive: true });
      const response = await fetchFile(file.path);
      if (!response.ok || !response.body) throw new Error(`دریافت فایل بسته ناموفق بود: ${path.basename(file.path)} (${response.status})`);
      const declared = response.headers.get("content-length");
      if (declared && (!/^\d+$/.test(declared) || Number(declared) !== file.bytes)) throw new Error(`حجم اعلام‌شدهٔ فایل بسته ناسازگار است: ${path.basename(file.path)}`);
      let bytes = 0;
      const hash = createHash("sha256");
      const meter = new Transform({ transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.byteLength;
        if (bytes > file.bytes) { callback(new Error("حجم فایل دریافتی از manifest بیشتر است")); return; }
        hash.update(chunk); callback(null, chunk);
      } });
      await pipeline(Readable.fromWeb(response.body as never), meter, createWriteStream(target, { flags: "wx", mode: 0o600 }));
      if (bytes !== file.bytes || hash.digest("hex") !== file.sha256) throw new Error(`چک‌سام فایل دریافتی ناسازگار است: ${path.basename(file.path)}`);
    }
    await writeFile(path.join(stage, "manifest.json"), JSON.stringify(manifest, null, 2), { encoding: "utf8", flag: "wx", mode: 0o600 });
    await rename(stage, destination);
    const verified = await verifyAt(BUNDLE_DIR, manifest.name);
    return { name: manifest.name, bytes: verified.bytes, existing: false };
  } catch (error) {
    await rm(stage, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

/** Return only a manifest-listed regular file, after verifying the complete bundle. */
export async function streamVerifiedBundleFile(name: string, relativePath: string) {
  const safeName = safeBundleName(name);
  const manifest = await readManifest(BUNDLE_DIR, safeName);
  const table = manifest.tables.find((item) => item.file === relativePath);
  const asset = manifest.assets.find((item) => item.path === relativePath);
  const item = table ?? asset;
  if (!item) throw badRequest("فایل در manifest بسته ثبت نشده است");
  const parts = relativePath.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) throw badRequest("مسیر فایل بسته نامعتبر است");
  const file = path.join(BUNDLE_DIR, safeName, ...parts);
  const info = await lstat(file);
  const expectedHash = table ? table.fileSha256 : asset!.sha256;
  if (!info.isFile() || info.isSymbolicLink() || info.size !== item.bytes || await hashFile(file) !== expectedHash) throw badRequest("فایل بسته پس از تأیید تغییر کرده است");
  return { stream: createReadStream(file), bytes: item.bytes, name: path.basename(file), sha256: expectedHash };
}

export async function verifyBackupBundle(name: string) {
  const { manifest, bytes, counts } = await verifyAt(BUNDLE_DIR, name);
  return {
    name: manifest.name,
    createdAt: manifest.createdAt,
    appVersion: manifest.appVersion,
    complete: manifest.complete,
    bytes,
    rows: Object.values(counts).reduce((sum, count) => sum + count, 0),
    assets: manifest.assets.length,
    tableCounts: counts,
    warnings: [...manifest.missingCatalogFiles.map((file) => `PDF مفقود/ناسازگار: ${file}`), ...manifest.missingColdFiles.map((file) => `فایل سرد مفقود: ${file}`)],
  };
}

export async function listBackupBundles() {
  await mkdir(BUNDLE_DIR, { recursive: true });
  const entries = await readdir(BUNDLE_DIR, { withFileTypes: true });
  const out: { name: string; createdAt: string; bytes: number; rows: number; assets: number; complete: boolean; warnings: number }[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith("pumpstation-bundle-")) continue;
    try {
      const manifest = await readManifest(BUNDLE_DIR, entry.name);
      out.push({
        name: manifest.name,
        createdAt: manifest.createdAt,
        bytes: manifest.totalBytes,
        rows: Object.values(manifest.tableCounts).reduce((sum, count) => sum + count, 0),
        assets: manifest.assets.length,
        complete: manifest.complete,
        warnings: manifest.missingCatalogFiles.length + manifest.missingColdFiles.length,
      });
    } catch {
      out.push({ name: entry.name, createdAt: "", bytes: 0, rows: 0, assets: 0, complete: false, warnings: 1 });
    }
  }
  return out.sort((a, b) => b.name.localeCompare(a.name));
}

async function installAsset(source: string, targetDir: string, preferredName: string, expectedHash: string) {
  await mkdir(targetDir, { recursive: true });
  const base = safeLeaf(preferredName);
  const stem = `${expectedHash.slice(0, 12)}-${base}`.slice(0, 230);
  let target = path.join(targetDir, stem);
  const currentHash = await hashFile(target).catch(() => "");
  if (currentHash === expectedHash) return path.basename(target);
  if (currentHash) target = path.join(targetDir, `${Date.now()}-${stem}`.slice(0, 240));
  await copyFile(source, target, constants.COPYFILE_EXCL);
  return path.basename(target);
}

async function restoreSnapshotFromBundle(root: string, manifest: BundleManifest, name: string, preserveScheduleMarker = true) {
  const catalogNames = new Map<string, string>();
  const archiveNames = new Map<string, string>();

  for (const asset of manifest.assets) {
    const source = path.join(root, name, ...asset.path.split("/"));
    if (asset.path.startsWith("assets/catalogs/")) {
      const original = asset.path.slice("assets/catalogs/".length);
      catalogNames.set(original, await installAsset(source, CATALOG_DIR, original, asset.sha256));
    } else {
      const original = asset.path.slice("assets/archive/".length);
      archiveNames.set(original, await installAsset(source, ARCHIVE_DIR, original, asset.sha256));
    }
  }

  let localTotpKeys: string[] = [];
  const expectedRestoredRows = new Map<string, number>();
  await db.transaction(async (tx) => {
    const localShifts = await tx.select().from(shifts);
    const totpMap = new Map(localShifts.map((item) => [item.key, item]));
    localTotpKeys = localShifts.filter((item) => item.totpEnabled).map((item) => item.key);
    const localChannels = await tx.select({ key: channels.key, provider: channels.provider, chatId: channels.chatId, token: channels.token }).from(channels);
    const tokenMap = new Map(localChannels.map((item) => [`${item.key}\0${item.provider}\0${item.chatId}`, item.token]));
    // This is destination migration metadata, not backup-owned data.
    const localScheduleMarker = preserveScheduleMarker
      ? (await tx.select().from(settings).where(eq(settings.key, PROCESS_INTERVALS_V2_START_DAY)).limit(1))[0] ?? null
      : null;
    for (const item of manifest.tables) {
      const table = BUNDLE_TABLES[item.table as keyof typeof BUNDLE_TABLES];
      await tx.delete(table as never);
      let batch: Record<string, unknown>[] = [];
      let backupHadScheduleMarker = false;
      const flush = async () => {
        if (batch.length) await tx.insert(table as never).values(batch as never);
        batch = [];
      };
      await scanTableFile(path.join(root, name), item, async (original) => {
        if (item.table === "settings" && isProcessIntervalsStartDay(original)) {
          backupHadScheduleMarker = true;
          if (localScheduleMarker) return;
        }
        const row = { ...original };
        if (item.table === "channels") {
          const key = `${String(row.key ?? "")}\0${String(row.provider ?? "")}\0${String(row.chatId ?? "")}`;
          const token = tokenMap.get(key) ?? "";
          row.token = token;
        }
        if (item.table === "shifts") {
          const local = totpMap.get(String(row.key ?? ""));
          row.pin = local?.pin ?? "";
          row.role = local?.role ?? "operator";
          row.totpSecret = local?.totpSecret ?? "";
          row.totpPending = local?.totpPending ?? "";
          row.totpEnabled = local?.totpEnabled ?? false;
          row.totpBackupCodes = local?.totpBackupCodes ?? [];
          row.totpEnabledAt = local?.totpEnabledAt ?? "";
        }
        if (item.table === "catalogs" && row.path) {
          const restored = catalogNames.get(safeLeaf(String(row.path)));
          row.path = restored ?? "";
          if (!restored) row.data = "";
        }
        if (item.table === "archiveRuns") {
          const restored = row.file ? archiveNames.get(safeLeaf(String(row.file))) : "";
          row.file = restored ? path.join(ARCHIVE_DIR, restored) : "";
        }
        if (item.table === "motors") {
          row.hoursBase = typeof row.hoursBase === "number" ? row.hoursBase : (typeof row.totalHours === "number" ? row.totalHours : 0);
          row.baseAt = typeof row.baseAt === "string" && row.baseAt ? row.baseAt : String(row.stateChangedAt ?? "");
          row.baseState = typeof row.baseState === "string" && row.baseState ? row.baseState : String(row.state ?? "off");
        }
        batch.push(row);
        if (batch.length >= RESTORE_BATCH) await flush();
      });
      await flush();
      if (item.table === "settings" && localScheduleMarker) {
        if (!backupHadScheduleMarker) {
          await tx.insert(settings).values(localScheduleMarker);
          expectedRestoredRows.set(item.table, item.rows + 1);
        } else {
          await tx.insert(settings).values(localScheduleMarker);
          expectedRestoredRows.set(item.table, item.rows);
        }
      } else {
        expectedRestoredRows.set(item.table, item.rows);
      }
    }
    for (const table of BUNDLE_SERIAL_TABLES) {
      await tx.execute(sql.raw(`select setval(pg_get_serial_sequence('${table}','id'), greatest(coalesce((select max(id) from ${table}),0),1))`));
    }
    for (const item of manifest.tables) {
      const table = BUNDLE_TABLES[item.table as keyof typeof BUNDLE_TABLES];
      const counts = (await tx.select({ count: sql<number>`count(*)::int` }).from(table as never)) as unknown as { count: number }[];
      const row = counts[0];
      const expectedRows = expectedRestoredRows.get(item.table) ?? item.rows;
      if ((row?.count ?? 0) !== expectedRows) throw new Error(`تعداد ردیف‌های بازیابی‌شدهٔ ${item.table} نادرست است`);
    }
  });
  return localTotpKeys;
}

/** بازیابی بسته؛ یک snapshot ایمنی ساخته و فایل‌های هدف با نام یکتا نصب می‌شوند. */
export async function restoreBackupBundle(name: string, opts: { allowIncomplete?: boolean; preserveScheduleMarker?: boolean } = {}) {
  const verified = await verifyAt(BUNDLE_DIR, name);
  const hasMissingAssets = verified.manifest.missingCatalogFiles.length > 0 || verified.manifest.missingColdFiles.length > 0;
  if (hasMissingAssets && !opts.allowIncomplete) {
    throw badRequest("بسته فایل PDF یا آرشیو سرد مفقود دارد؛ برای ادامه باید هشدار را صریحاً تأیید کنید");
  }
  const safety = await writeBackupBundle();
  if (!safety.complete || safety.warnings.length) {
    throw badRequest("نسخهٔ ایمنی مقصد کامل نیست؛ هیچ داده‌ای جایگزین نشد. فایل‌های PDF و آرشیو سرد مقصد را بررسی و دوباره بک‌آپ بگیرید.");
  }
  await verifyAt(BUNDLE_DIR, safety.name);
  const totpPreserved = await restoreSnapshotFromBundle(
    BUNDLE_DIR, verified.manifest, name, opts.preserveScheduleMarker !== false,
  );
  const channelsNeedSetup = (await db.select().from(channels)).filter((row) => row.enabled && !row.token).map((row) => row.key);
  const warnings = [
    "رازها و کدهای TOTP در بستهٔ خارجی ذخیره نمی‌شوند؛ تنظیمات دستگاه مقصد حفظ شد. در دستگاه تازه، ورود دوعاملی را دوباره تنظیم کنید.",
    ...verified.manifest.missingCatalogFiles.map((file) => `PDF مفقود/ناسازگار: ${file}`),
    ...verified.manifest.missingColdFiles.map((file) => `فایل سرد مفقود: ${file}`),
  ];
  return {
    name: verified.manifest.name,
    complete: verified.manifest.complete,
    bytes: verified.bytes,
    rows: Object.values(verified.counts).reduce((sum, count) => sum + count, 0),
    warnings,
    channelsNeedSetup,
    totpPreserved,
    safetyBundle: safety.name,
  };
}

export async function copyLatestBundleTo(targetRoot: string) {
  const bundles = await listBackupBundles();
  const latest = bundles[0];
  if (!latest) return null;
  const source = path.resolve(BUNDLE_DIR, latest.name);
  const destinationRoot = path.resolve(targetRoot, "bundles");
  const destination = path.join(destinationRoot, latest.name);
  if (destination === source) return { name: latest.name, bytes: latest.bytes, complete: latest.complete };
  if (destination.startsWith(`${source}${path.sep}`)) throw new Error("مسیر آینه داخل بستهٔ مبدأ قرار گرفته است؛ MIRROR_DIR را جداگانه تنظیم کنید");
  // Do not propagate a damaged source, and do not trust a matching manifest as proof
  // that an existing destination bundle's table files and assets are intact.
  const sourceVerified = await verifyAt(BUNDLE_DIR, latest.name);
  await mkdir(path.dirname(destination), { recursive: true });
  const existing = await stat(destination).catch(() => null);
  if (!existing) {
    await cp(source, destination, { recursive: true, errorOnExist: true, force: false });
  } else {
    const sourceManifest = await readFile(path.join(source, "manifest.json"), "utf8");
    const mirrorManifest = await readFile(path.join(destination, "manifest.json"), "utf8");
    if (sourceManifest !== mirrorManifest) throw new Error(`بستهٔ هم‌نام روی آینه با مبدأ متفاوت است: ${latest.name}`);
  }
  const destinationVerified = await verifyAt(destinationRoot, latest.name);
  if (
    destinationVerified.manifest.name !== sourceVerified.manifest.name ||
    destinationVerified.bytes !== sourceVerified.bytes ||
    destinationVerified.manifest.totalBytes !== sourceVerified.manifest.totalBytes
  ) {
    throw new Error(`صحت کامل بستهٔ آینه‌شده با مبدأ یکسان نیست: ${latest.name}`);
  }
  return { name: latest.name, bytes: destinationVerified.bytes, complete: destinationVerified.manifest.complete };
}

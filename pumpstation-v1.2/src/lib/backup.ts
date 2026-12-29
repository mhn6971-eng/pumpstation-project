import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, stat, open, link, unlink, lstat, writeFile } from "node:fs/promises";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  activity,
  alerts,
  archiveRuns,
  backups,
  catalogs,
  channels,
  dailyTotals,
  equipment,
  equipmentReports,
  meggerTests,
  motorReadings,
  motorServices,
  motorStateLogs,
  motors,
  motorReadingsArchive,
  processReadingsArchive,
  oilChanges,
  operatorNotes,
  pmRecords,
  pmTemplates,
  problems,
  processReadings,
  reports,
  sendQueue,
  settings,
  shifts,
  valueAudits,
} from "@/db/schema";
import { jalaliNow, jalaliStamp } from "@/lib/jalali";
import { getAllSettings, saveSettings } from "@/db/seed";
import { assertCompleteSnapshot } from "@/lib/backup-validation";
import { badRequest } from "@/lib/errors";
import { publishBackupFile } from "@/lib/backup-file";
import { publishBackupZip } from "@/lib/backup-zip";
import { PROCESS_INTERVALS_V2_START_DAY, preserveProcessIntervalsStartDay } from "@/lib/restore-schedule-marker";
import { BACKUPS_DIR } from "@/lib/storage-layout";

/**
 * snapshot JSON جدول‌های عملیاتی (به‌جز جدول‌های آرشیو و فایل‌های جانبی)، روزانه و دستی.
 * بازیابی جدول‌های snapshot در یک تراکنش با تطبیق شمارش ردیف‌ها؛ بستهٔ کامل جداست.
 */

export const BACKUP_DIR = BACKUPS_DIR;
export const CATALOG_DIR = path.resolve(process.cwd(), process.env.CATALOG_DIR ?? "files/catalogs");
const INTERVAL_MS = 24 * 60 * 60 * 1000;

export type Snapshot = Record<string, unknown[]>;

export const TABLES = {
  valueAudits,
  processReadings,
  dailyTotals,
  motorReadings,
  motorStateLogs,
  motorServices,
  meggerTests,
  oilChanges,
  equipmentReports,
  pmRecords,
  pmTemplates,
  catalogs,
  alerts,
  activity,
  problems,
  sendQueue,
  reports,
  operatorNotes,
  motors,
  equipment,
  channels,
  shifts,
  settings,
};

/** جدول‌های بایگانی و سابقهٔ بایگانی فقط در بستهٔ کامل قرار می‌گیرند. */
export const BUNDLE_TABLES = {
  ...TABLES,
  archiveRuns,
  motorReadingsArchive,
  processReadingsArchive,
};

/** جدول‌هایی که ستون id سری دارند و پس از بازیابی باید شمارنده‌شان هم‌تراز شود */
const SERIAL_TABLES = [
  "value_audits", "process_readings", "daily_totals", "motor_readings", "motor_state_logs",
  "motor_services", "megger_tests", "oil_changes", "equipment_reports", "pm_records",
  "pm_templates", "catalogs", "alerts", "activity", "problems", "send_queue", "reports",
  "operator_notes", "equipment",
];

export async function snapshotAll(): Promise<Snapshot> {
  // All tables must represent one database snapshot, not different moments
  // interleaved with active operators' writes.
  return db.transaction(async (tx) => {
    await tx.execute(sql`set transaction isolation level repeatable read`);
    const out: Snapshot = {};
    for (const [name, table] of Object.entries(TABLES)) out[name] = await tx.select().from(table);
    return out;
  });
}

/** فایل‌های PDF داخل بک‌آپ تکرار نمی‌شوند؛ خود فایل روی دیسک است (فقط مسیر و هش می‌ماند) */
function stripBinaries(snapshot: Snapshot): Snapshot {
  const rows = snapshot.catalogs;
  if (!Array.isArray(rows)) return snapshot;
  return {
    ...snapshot,
    catalogs: rows.map((row) => {
      const catalog = row as Record<string, unknown>;
      // فایل‌های جدید مسیر جدا دارند؛ کاتالوگ‌های قدیمیِ embed شده باید در بک‌آپ بمانند.
      return catalog.path ? { ...catalog, data: "" } : catalog;
    }),
  };
}

/** رازهای بازگشت‌پذیر نباید از دستگاه خارج شوند؛ توکن‌ها محلی دوباره وارد می‌شوند. */
function stripBackupSecrets(snapshot: Snapshot): Snapshot {
  return {
    ...snapshot,
    ...(Array.isArray(snapshot.channels)
      ? { channels: snapshot.channels.map((row) => ({ ...(row as Record<string, unknown>), token: "" })) }
      : {}),
    ...(Array.isArray(snapshot.shifts)
      ? {
          shifts: snapshot.shifts.map((row) => ({
            ...(row as Record<string, unknown>),
            totpSecret: "",
            totpPending: "",
            totpEnabled: false,
            totpBackupCodes: [],
            totpEnabledAt: "",
          })),
        }
      : {}),
  };
}

/**
 * بازیابی مجموعهٔ جدول‌های snapshot JSON: جایگزینی در یک تراکنش و تطبیق شمارش ردیف‌ها.
 */
export const BUNDLE_SERIAL_TABLES = [...SERIAL_TABLES, "archive_runs"];

async function restoreTables(snapshot: Snapshot, tables: Record<string, unknown>, serialTables: string[]) {
  assertCompleteSnapshot(snapshot, Object.keys(tables));
  let restoredSnapshot = snapshot;

  await db.transaction(async (tx) => {
    if (Object.hasOwn(tables, "settings")) {
      const localMarker = (await tx.select().from(settings).where(eq(settings.key, PROCESS_INTERVALS_V2_START_DAY)).limit(1))[0];
      if (localMarker) {
        restoredSnapshot = {
          ...snapshot,
          settings: preserveProcessIntervalsStartDay(snapshot.settings, [localMarker]),
        };
      }
    }
    for (const [name, table] of Object.entries(tables)) {
      const rows = restoredSnapshot[name];
      await tx.delete(table as never);
      for (let i = 0; i < rows.length; i += 400) {
        await tx.insert(table as never).values(rows.slice(i, i + 400) as never);
      }
    }
    // شمارنده‌های سری را هم‌تراز کن تا رکورد جدید با شناسهٔ تکراری برخورد نکند
    for (const table of serialTables) {
      await tx.execute(
        sql.raw(
          `select setval(pg_get_serial_sequence('${table}','id'), greatest(coalesce((select max(id) from ${table}),0),1))`,
        ),
      );
    }
  });

  const mismatched: string[] = [];
  for (const [name, table] of Object.entries(tables)) {
    const counts = (await db.select({ count: sql<number>`count(*)::int` }).from(table as never)) as unknown as { count: number }[];
    const row = counts[0];
    if ((row?.count ?? 0) !== restoredSnapshot[name].length) mismatched.push(`${name} (${row?.count ?? 0}/${restoredSnapshot[name].length})`);
  }
  if (mismatched.length) throw new Error(`بازیابی ناقص بود: ${mismatched.join("، ")}`);
}

async function preserveLocalTotp(snapshot: Snapshot): Promise<Snapshot> {
  const localShifts = await db.select().from(shifts);
  const localTotp = new Map(localShifts.map((row) => [row.key, row]));
  const rows = Array.isArray(snapshot.shifts) ? snapshot.shifts as Record<string, unknown>[] : [];
  return {
    ...snapshot,
    shifts: rows.map((row) => {
      const local = localTotp.get(String(row.key ?? ""));
      return {
        ...row,
        // Restore data without changing the destination's login credentials or role.
        pin: local?.pin ?? row.pin,
        role: local?.role ?? row.role,
        totpSecret: local?.totpSecret ?? "",
        totpPending: local?.totpPending ?? "",
        totpEnabled: local?.totpEnabled ?? false,
        totpBackupCodes: local?.totpBackupCodes ?? [],
        totpEnabledAt: local?.totpEnabledAt ?? "",
      };
    }),
  };
}

export async function restoreAll(snapshot: Snapshot) {
  return restoreTables(await preserveLocalTotp(snapshot), TABLES, SERIAL_TABLES);
}

export async function restoreBundleAll(snapshot: Snapshot) {
  return restoreTables(await preserveLocalTotp(snapshot), BUNDLE_TABLES, BUNDLE_SERIAL_TABLES);
}

export function hashPayload(payload: unknown) {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

/** نوشتن یک فایل بک‌آپ با چک‌سام کنار آن */
export async function writeFileBackup(label: string) {
  const payload = stripBackupSecrets(stripBinaries(await snapshotAll()));
  // Fail closed: never publish a backup that silently omitted a table.
  assertCompleteSnapshot(payload, Object.keys(TABLES));
  const tableCounts = Object.fromEntries(Object.entries(payload).map(([name, rows]) => [name, rows.length]));
  const json = JSON.stringify(payload);
  const stem = jalaliStamp();
  // هر بک‌آپ پوشهٔ جداگانهٔ خودش را دارد: Backups\<تاریخ جلالی>\backup-<زمان>-<شناسه>\
  const dateFolder = stem.slice(0, 10);
  const folderName = `backup-${stem}-${randomBytes(4).toString("hex")}`;
  const namedDir = path.join(BACKUP_DIR, dateFolder, folderName);
  const jsonBytes = Buffer.from(json, "utf8");
  const written = await publishBackupFile(namedDir, jsonBytes, stem);
  let zip: Awaited<ReturnType<typeof publishBackupZip>> | null = null;
  let zipError = "";
  try { zip = await publishBackupZip(namedDir, stem, jsonBytes); }
  catch (error) { zipError = error instanceof Error ? error.message : "خطای نامشخص در ساخت ZIP"; }
  let folderInfoSaved = true;
  try {
    const info = {
      label,
      createdAt: jalaliNow(),
      dateFolder,
      folderName,
      files: [
        { name: path.basename(written.file), kind: "json", bytes: written.bytes, sha256: written.checksum },
        ...(zip ? [{ name: zip.file, kind: "zip", bytes: zip.bytes, sha256: zip.sha256 }] : []),
      ],
      rows: Object.values(payload).reduce((a, b) => a + b.length, 0),
      tableCounts,
      ...(zipError ? { zipError } : {}),
    };
    await writeFile(path.join(namedDir, "مشخصات.json"), `${JSON.stringify(info, null, 2)}\n`, "utf8");
  } catch { folderInfoSaved = false; }
  let metadataSaved = true;
  try { await saveSettings({ lastFileBackupAt: Date.now(), lastFileBackupFile: written.file, lastFileBackupZip: zip?.file ?? "", lastFileBackupLabel: label, lastFileBackupError: zipError } as never); }
  catch { metadataSaved = false; }
  return { file: path.relative(BACKUP_DIR, written.file).replaceAll(path.sep, "/"), zip: zip ? path.relative(BACKUP_DIR, path.join(namedDir, zip.file)).replaceAll(path.sep, "/") : null, bytes: written.bytes, zipBytes: zip?.bytes ?? null, zipError, rows: Object.values(payload).reduce((a, b) => a + b.length, 0), tableCounts, metadataSaved, folderInfoSaved, folderPath: `${dateFolder}/${folderName}` };
}

export type FileBackupInfo = { file: string; bytes: number; modifiedAt: string; sha256: string | null; kind: "json" | "zip" };
const NAMED_BACKUP_ROOT = path.join(path.dirname(BACKUP_DIR), "بک‌آپ‌ها");

export async function resolveBackupArtifact(file: string) {
  if (!file || file.length > 512 || file.includes("\\") || path.isAbsolute(file)) throw badRequest("نام بک‌آپ نامعتبر است");
  const parts = file.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || /[<>:"|?*\u0000-\u001f]/.test(part))) throw badRequest("مسیر بک‌آپ نامعتبر است");
  if (!/\.(json|zip)$/i.test(parts.at(-1) ?? "")) throw badRequest("نوع فایل بک‌آپ پشتیبانی نمی‌شود");
  const roots = [BACKUP_DIR, NAMED_BACKUP_ROOT];
  for (const root of roots) {
    const rootInfo = await lstat(/*turbopackIgnore: true*/ root).catch(() => null);
    if (!rootInfo?.isDirectory() || rootInfo.isSymbolicLink()) continue;
    const candidate = path.resolve(root, ...parts);
    const rel = path.relative(root, candidate);
    if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) continue;
    let cursor = root, safe = true;
    for (const part of parts) {
      cursor = path.join(cursor, part);
      const info = await lstat(/*turbopackIgnore: true*/ cursor).catch(() => null);
      if (!info || info.isSymbolicLink()) { safe = false; break; }
      if (cursor !== candidate && !info.isDirectory()) { safe = false; break; }
    }
    if (safe) {
      const info = await lstat(/*turbopackIgnore: true*/ candidate);
      if (info.isFile()) return candidate;
    }
  }
  throw badRequest("فایل بک‌آپ پیدا نشد یا مسیر امن نیست");
}

async function readBackupChecksum(fullPath: string) {
  const sidecar = `${fullPath}.sha256`;
  const info = await lstat(/*turbopackIgnore: true*/ sidecar).catch(() => null);
  if (!info?.isFile() || info.isSymbolicLink()) return "";
  return (await readFile(/*turbopackIgnore: true*/ sidecar, "utf8").catch(() => "")).trim();
}

export async function readBackupArtifact(file: string) {
  const fullPath = await resolveBackupArtifact(file);
  const bytes = await readFile(/*turbopackIgnore: true*/ fullPath);
  const hash = await readBackupChecksum(fullPath);
  const actual = createHash("sha256").update(bytes).digest("hex");
  return { name: path.basename(fullPath), bytes, checksumOk: Boolean(hash) && hash === actual, kind: fullPath.toLowerCase().endsWith(".zip") ? "zip" as const : "json" as const };
}

export async function deleteFileBackup(file: string) {
  const full = await resolveBackupArtifact(file);
  const info = await lstat(/*turbopackIgnore: true*/ full);
  if (!info.isFile() || info.isSymbolicLink()) throw badRequest("فایل بک‌آپ معتبر نیست");
  const sidecar = `${full}.sha256`;
  const sidecarInfo = await lstat(/*turbopackIgnore: true*/ sidecar).catch(() => null);
  if (sidecarInfo && (!sidecarInfo.isFile() || sidecarInfo.isSymbolicLink())) throw badRequest("فایل چک‌سام امن نیست؛ بک‌آپ حذف نشد");
  await unlink(/*turbopackIgnore: true*/ full);
  if (sidecarInfo?.isFile()) await unlink(/*turbopackIgnore: true*/ sidecar).catch(() => {});
  return { file, bytes: info.size, checksumDeleted: Boolean(sidecarInfo?.isFile()) };
}

export async function listFileBackups(): Promise<FileBackupInfo[]> {
  const roots = [BACKUP_DIR, NAMED_BACKUP_ROOT];
  const out: FileBackupInfo[] = [];
  for (const root of roots) {
    await mkdir(/*turbopackIgnore: true*/ root, { recursive: true });
    const rootInfo = await lstat(/*turbopackIgnore: true*/ root).catch(() => null);
    if (!rootInfo?.isDirectory() || rootInfo.isSymbolicLink()) continue;
    const stack = [root];
    while (stack.length) {
      const dir = stack.pop()!;
      const entries = await readdir(/*turbopackIgnore: true*/ dir, { withFileTypes: true }).catch(() => []);
      for (const ent of entries) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory() && !ent.isSymbolicLink()) { stack.push(full); continue; }
        if (!ent.isFile() || ent.name === "مشخصات.json" || !/\.(json|zip)$/i.test(ent.name)) continue;
        const info = await lstat(/*turbopackIgnore: true*/ full).catch(() => null);
        if (!info?.isFile()) continue;
        const sha = await readBackupChecksum(full);
        out.push({ file: path.relative(root, full).replaceAll(path.sep, "/"), bytes: info.size, modifiedAt: info.mtime.toISOString(), sha256: sha || null, kind: ent.name.toLowerCase().endsWith(".zip") ? "zip" : "json" });
      }
    }
  }
  const unique = [...new Map(out.map((x) => [x.file, x])).values()];
  return unique.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt) || b.file.localeCompare(a.file));
}

/** خواندن و صحت‌سنجی یک فایل بک‌آپ (بدون اعمال) — «آزمون بازیابی» */
export async function verifyFileBackup(file: string) {
  const full = await resolveBackupArtifact(file);
  if (!full.toLowerCase().endsWith(".json")) throw badRequest("تأیید ساختاری فقط برای بک‌آپ JSON پشتیبانی می‌شود");
  const safe = file;
  const json = await readFile(/*turbopackIgnore: true*/ full, "utf8");
  const sha = await readBackupChecksum(full);
  const actual = createHash("sha256").update(json).digest("hex");
  let payload: Snapshot;
  try {
    payload = JSON.parse(json) as Snapshot;
  } catch {
    throw badRequest("ساختار JSON بک‌آپ خراب است و قابل بررسی نیست");
  }
  const checksumPresent = Boolean(sha);
  const checksumOk = checksumPresent && sha === actual;
  const counts = Object.fromEntries(Object.entries(payload).map(([k, v]) => [k, Array.isArray(v) ? v.length : 0]));
  return { file: safe, checksumPresent, checksumOk, counts, bytes: Buffer.byteLength(json, "utf8") };
}

/** بررسی فایل‌های پیوست کاتالوگ؛ JSON به‌تنهایی PDFهای جدا از دیتابیس را حمل نمی‌کند. */
async function inspectCatalogFiles(snapshot: Snapshot) {
  const rows = Array.isArray(snapshot.catalogs) ? snapshot.catalogs : [];
  const missing: string[] = [];
  for (const raw of rows) {
    const row = raw as Record<string, unknown>;
    const label = `${String(row.tag ?? "")}${row.tag ? " — " : ""}${String(row.name ?? "کاتالوگ")}`;
    const storedPath = String(row.path ?? "");
    if (!storedPath) {
      if (!String(row.data ?? "")) missing.push(label);
      continue;
    }
    const safeName = path.basename(storedPath).replace(/[^\w.-]/g, "_");
    const bytes = await readFile(/*turbopackIgnore: true*/ path.join(CATALOG_DIR, safeName)).catch(() => null);
    const expected = String(row.sha256 ?? "");
    if (!bytes || (expected && createHash("sha256").update(bytes).digest("hex") !== expected)) missing.push(label);
  }
  return { checked: rows.length, missing };
}

/** بازیابی snapshot JSON از دیسک؛ فایل‌های جانبی و جدول‌های آرشیو در این مسیر نیستند. */
export async function restoreFromFile(file: string, opts: { force?: boolean } = {}) {
  const full = await resolveBackupArtifact(file);
  if (!full.toLowerCase().endsWith(".json")) throw badRequest("بازیابی فقط از بک‌آپ JSON پشتیبانی می‌شود");
  const safe = file;
  const json = await readFile(/*turbopackIgnore: true*/ full, "utf8");
  const sha = await readBackupChecksum(full);
  const actual = createHash("sha256").update(json).digest("hex");
  if (!sha && !opts.force) {
    throw badRequest("فایل .sha256 کنار بک‌آپ پیدا نشد؛ بازیابی متوقف شد. فقط با تأیید صریح و مسئولیت خودتان force را فعال کنید.");
  }
  if (sha && sha !== actual && !opts.force) {
    throw badRequest("چک‌سام فایل با محتوای آن نمی‌خواند؛ برای جلوگیری از بازیابی مخدوش متوقف شد");
  }
  let payload: Snapshot;
  try {
    payload = JSON.parse(json) as Snapshot;
  } catch {
    throw badRequest("ساختار JSON بک‌آپ خراب است و قابل بازیابی نیست");
  }
  // هر جدول باید حاضر باشد؛ snapshot ناقص نباید دادهٔ فعلی را با دادهٔ قدیمی مخلوط کند.
  assertCompleteSnapshot(payload, Object.keys(TABLES));
  const localShifts = await db.select().from(shifts);
  const localChannels = await db.select({ key: channels.key, provider: channels.provider, chatId: channels.chatId, token: channels.token }).from(channels);
  const channelsNeedSetup: string[] = [];
  const restoredChannels: Record<string, unknown>[] = (payload.channels as Record<string, unknown>[]).map((row) => {
    const key = String(row.key ?? "");
    const local = localChannels.find((item) => item.key === key && item.provider === row.provider && item.chatId === row.chatId);
    const token = local?.token ?? "";
    if (row.enabled === true && !token) channelsNeedSetup.push(key);
    return { ...row, token };
  });
  payload.channels = restoredChannels;
  // نسخهٔ ایمنی از وضعیت فعلی، تا اگر فایل قدیمی بود بتوان برگشت
  await createInternalBackup("نسخه ایمنی قبل از بازیابی از فایل");
  await restoreAll(payload);
  const catalogFiles = await inspectCatalogFiles(payload);
  return {
    file: safe,
    checksumPresent: Boolean(sha),
    checksumOk: Boolean(sha) && sha === actual,
    totpPreserved: localShifts.filter((row) => row.totpEnabled).map((row) => row.key),
    rows: Object.values(payload).reduce((a, b) => a + (Array.isArray(b) ? b.length : 0), 0),
    catalogFiles,
    channelsNeedSetup,
  };
}

let lastCheck = 0;

/**
 * در فعالیت کاربر، حداکثر یک بار در ساعت، عقب‌ماندن بک‌آپ روزانه بررسی می‌شود.
 * این تابع به تنهایی زمان‌بند مستقل نیست: در خاموشی یا بدون درخواست اجرا نمی‌شود.
 */
export async function ensureDailyFileBackup() {
  const now = Date.now();
  if (now - lastCheck < 60 * 60 * 1000) return null;
  lastCheck = now;
  try {
    const cfg = (await getAllSettings()) as Record<string, unknown>;
    const last = Number(cfg.lastFileBackupAt ?? 0);
    if (now - last < INTERVAL_MS) return null;
    const result = await writeFileBackup("بک‌آپ خودکار روزانه");
    if (!result.metadataSaved) throw new Error("فایل بک‌آپ ساخته شد ولی وضعیت زمان بک‌آپ ثبت نشد؛ فایل را جداگانه بررسی کنید");
    return result;
  } catch (error) {
    await saveSettings({ lastFileBackupError: error instanceof Error ? error.message : "خطای نامشخص" } as never);
    return null;
  }
}

/** ساخت بک‌آپ داخلی (جدول backups) — نسخهٔ سریع برای «قبل از بازیابی» */
export async function createInternalBackup(label: string) {
  const payload = await snapshotAll();
  const sizeBytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
  const row = await db
    .insert(backups)
    .values({ label: `${label} ${jalaliNow()}`, createdAt: jalaliNow(), sizeBytes, payload })
    .returning({ id: backups.id });
  return { id: row[0]?.id, sizeBytes };
}

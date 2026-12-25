import { createHash, randomBytes } from "node:crypto";
import { open, mkdir, readFile, readdir, lstat } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { getTableColumns, getTableName, sql, type Table } from "drizzle-orm";
import { db } from "@/db";
import { archiveRuns, channels, motorReadingsArchive, processReadingsArchive, shifts } from "@/db/schema";
import { BACKUP_DIR, BUNDLE_SERIAL_TABLES, TABLES, type Snapshot } from "@/lib/backup";
import { preserveProcessIntervalsStartDay } from "@/lib/restore-schedule-marker";
import { assertCompleteSnapshot } from "@/lib/backup-validation";
import { badRequest } from "@/lib/errors";

type Database = typeof db;
const tables = Object.entries(TABLES);
const archiveTables = [archiveRuns, motorReadingsArchive, processReadingsArchive];
const maxBytes = 25 * 1024 * 1024;
export const SELECTED_BACKUP_LIMIT = maxBytes;
const serialTables = BUNDLE_SERIAL_TABLES.filter((t) => t !== "archive_runs");

export function digest(bytes: Uint8Array) { return createHash("sha256").update(bytes).digest("hex"); }

export function parseSelected(bytes: Uint8Array): Snapshot {
  if (!bytes.byteLength || bytes.byteLength > maxBytes) throw badRequest("فایل خالی است یا بیش از ۲۵ مگابایت است");
  let data: unknown;
  try { data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { throw badRequest("فایل JSON معتبر نیست"); }
  assertCompleteSnapshot(data, tables.map(([name]) => name));
  const unknown = Object.keys(data).filter((key) => !Object.hasOwn(TABLES, key));
  if (unknown.length) throw badRequest(`جدول‌های ناشناخته در فایل وجود دارند؛ برای جلوگیری از حذف داده بازیابی متوقف شد: ${unknown.join("، ")}`);
  for (const [name, table] of tables) {
    const allowed = new Set(Object.keys(getTableColumns(table as Table)));
    for (const row of data[name]) {
      if (!row || typeof row !== "object" || Array.isArray(row)) throw badRequest(`ردیف نامعتبر در ${name}`);
      const extra = Object.keys(row).filter((key) => !allowed.has(key));
      if (extra.length) throw badRequest(`ستون ناشناخته در ${name}: ${extra.join("، ")}`);
    }
  }
  const keys = (data.shifts as { key?: unknown }[]).map((r) => r.key);
  if (keys.length !== 4 || ["A", "B", "C", "admin"].some((key) => keys.filter((x) => x === key).length !== 1)) throw badRequest("بک‌آپ باید هر چهار شیفت و مدیر را داشته باشد");
  return data;
}

async function replaceInTransaction(tx: Database, snapshot: Snapshot) {
  for (const [name, table] of tables) {
    await tx.delete(table as never);
    const rows = snapshot[name];
    for (let i = 0; i < rows.length; i += 400) await tx.insert(table as never).values(rows.slice(i, i + 400) as never);
  }
  for (const table of serialTables) {
    await tx.execute(sql.raw(`select setval(pg_get_serial_sequence('${table}','id'), greatest(coalesce((select max(id) from ${table}),0),1))`));
  }
  for (const [name, table] of tables) {
    const result = await tx.select({ count: sql<number>`count(*)::int` }).from(table as never) as unknown as { count: number }[];
    if (result[0]?.count !== snapshot[name].length) throw new Error(`تعداد ردیف‌های ${name} تطبیق ندارد`);
  }
}

/** Actual insert/constraint/count test into a fresh disposable IN-MEMORY database. */
export async function dryRunSelected(snapshot: Snapshot) {
  const client = new PGlite();
  try {
    const dir = path.join(process.cwd(), "drizzle");
    for (const name of (await readdir(dir)).filter((x) => x.endsWith(".sql")).sort()) {
      const source = await readFile(path.join(dir, name), "utf8");
      for (const statement of source.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean)) await client.exec(statement);
    }
    const isolated = drizzle(client) as unknown as Database;
    await isolated.transaction(async (tx) => replaceInTransaction(tx as unknown as Database, snapshot));
  } finally { await client.close(); }
}

/** Write, flush, reread and hash-verify a separate logical copy of every table
 * modified by JSON restore. It contains credentials; it is not an off-disk copy. */
async function saveSafety(snapshot: Snapshot) {
  const bytes = Buffer.from(JSON.stringify(snapshot), "utf8");
  if (bytes.length > maxBytes) throw badRequest("نسخهٔ ایمنی از سقف ۲۵ مگابایت بیشتر است؛ بازیابی متوقف شد تا مسیر بازگشت قابل انتخاب بماند");
  const checksum = digest(bytes);
  const dir = path.join(BACKUP_DIR, "pre-restore-safety");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const dirStat = await lstat(dir);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) throw new Error("مسیر نسخهٔ ایمنی معتبر نیست");
  const name = `safety-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomBytes(6).toString("hex")}.json`;
  const file = path.join(dir, name);
  const handle = await open(file, "wx", 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
  const copied = await readFile(file);
  if (copied.length !== bytes.length || digest(copied) !== checksum) throw new Error("نسخهٔ ایمنی پس از نوشتن تأیید نشد");
  const side = await open(`${file}.sha256`, "wx", 0o600);
  try { await side.writeFile(checksum + "\n"); await side.sync(); } finally { await side.close(); }
  return { name, checksum };
}

/** Never replace destination credentials. Old JSON lacks archived rows/files;
 * refuse mixing it with destination archives. No external files are modified. */
export async function restoreSelected(snapshot: Snapshot) {
  return db.transaction(async (rawTx) => {
    const tx = rawTx as unknown as Database;
    const lockNames = [...tables.map(([, t]) => getTableName(t)), ...archiveTables.map((t) => getTableName(t))].sort();
    for (const name of lockNames) await tx.execute(sql.raw(`lock table "${name}" in access exclusive mode`));
    for (const table of archiveTables) {
      const rows = await tx.select({ count: sql<number>`count(*)::int` }).from(table) as unknown as { count: number }[];
      if (rows[0].count > 0) throw badRequest("مقصد دارای آرشیو است و JSON آرشیو ندارد؛ برای جلوگیری از مخلوط‌شدن اطلاعات، بازیابی متوقف شد. بستهٔ آرشیودار و راه انتقال مناسب لازم است.");
    }
    const current: Snapshot = {};
    for (const [name, table] of tables) current[name] = await tx.select().from(table as never);
    // Validate that the safety copy is itself restorable before replacement.
    await dryRunSelected(current);
    const safety = await saveSafety(current);
    const localShifts = current.shifts as (typeof shifts.$inferSelect)[];
    const localChannels = current.channels as (typeof channels.$inferSelect)[];
    const adjusted: Snapshot = { ...snapshot,
      // Restore historical operational data, but keep the destination's schedule
      // cutover so an old backup cannot switch today's four slots back to six.
      settings: preserveProcessIntervalsStartDay(snapshot.settings, current.settings),
      shifts: (snapshot.shifts as Record<string, unknown>[]).map((row) => {
        const local = localShifts.find((x) => x.key === row.key);
        if (!local) throw badRequest("شیفت محلی برای حفظ PIN پیدا نشد");
        return { ...row, pin: local.pin, role: local.role, totpSecret: local.totpSecret, totpPending: local.totpPending, totpEnabled: local.totpEnabled, totpBackupCodes: local.totpBackupCodes, totpEnabledAt: local.totpEnabledAt };
      }),
      channels: (snapshot.channels as Record<string, unknown>[]).map((row) => {
        const local = localChannels.find((x) => x.key === row.key && x.provider === row.provider && x.chatId === row.chatId);
        return { ...row, token: local?.token ?? "" };
      }),
    };
    await replaceInTransaction(tx, adjusted);
    return { safetyName: safety.name, safetySha256: safety.checksum, rows: Object.values(snapshot).reduce((n, a) => n + a.length, 0) };
  });
}

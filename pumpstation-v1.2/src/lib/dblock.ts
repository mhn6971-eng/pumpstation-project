import { randomUUID } from "node:crypto";
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Cooperative PGlite lock. New app and migration processes use an exclusive
 * guard while inspecting/replacing a lock. This does not prove that unrelated
 * or older software respects the protocol; it is not an updater lease.
 * An unreadable/ambiguous lock or abandoned guard fails closed.
 */
export type LockInfo = { pid: number; startedAt: number; dir: string; token?: string };
const held = new Map<string, string>();

export function lockPath(dataDir: string) {
  return path.join(path.resolve(process.cwd(), dataDir), ".pumpstation.lock");
}

function isMissing(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}

function possiblyAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM or any other ambiguous OS error must not be treated as exit.
    return (error as NodeJS.ErrnoException)?.code !== "ESRCH";
  }
}

function inspectLock(file: string): LockInfo | null {
  let raw: string;
  try { raw = readFileSync(file, "utf8"); }
  catch (error) { if (isMissing(error)) return null; throw error; }
  let value: Partial<LockInfo>;
  try { value = JSON.parse(raw) as Partial<LockInfo>; }
  catch { throw new Error("قفل دیتابیس ناقص یا ناخواناست؛ برای جلوگیری از خرابی، اجرا متوقف شد."); }
  if (!Number.isSafeInteger(value.pid) || (value.pid as number) <= 0) {
    throw new Error("شناسهٔ قفل دیتابیس نامعتبر است؛ اجرا متوقف شد.");
  }
  return value as LockInfo;
}

function withGuard<T>(file: string, fn: () => T): T {
  const guard = `${file}.guard`;
  let fd: number;
  try { fd = openSync(guard, "wx", 0o600); }
  catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "EEXIST") {
      throw new Error("قفل هماهنگی دیتابیس موجود است؛ هم‌زمانی یا قطع قبلی باید بررسی شود.");
    }
    throw error;
  }
  try {
    writeFileSync(fd, JSON.stringify({ pid: process.pid, createdAt: Date.now() }));
    fsyncSync(fd);
    return fn();
  } finally {
    closeSync(fd);
    unlinkSync(guard);
  }
}

export function acquireDbLock(dataDir: string, options: { enforce?: boolean } = {}): boolean {
  const file = lockPath(dataDir);
  mkdirSync(path.dirname(file), { recursive: true });
  if (held.has(file)) return true;
  try {
    return withGuard(file, () => {
      const existing = inspectLock(file);
      if (existing) {
        if (possiblyAlive(existing.pid)) {
          throw new Error(`دیتابیس احتمالاً توسط پردازهٔ ${existing.pid} در حال استفاده است؛ هم‌زمان اجرا نکنید.`);
        }
        // Stale-file removal happens under the guard, shared by new processes.
        unlinkSync(file);
      }
      const token = randomUUID();
      const fd = openSync(file, "wx", 0o600);
      try {
        writeFileSync(fd, JSON.stringify({ pid: process.pid, startedAt: Date.now(), dir: path.resolve(dataDir), token }));
        fsyncSync(fd);
      } finally { closeSync(fd); }
      held.set(file, token);
      return true;
    });
  } catch (error) {
    if (options.enforce !== false) throw error;
    console.warn(`[db-lock] قفل توسعه قابل تأیید نیست؛ ادامه صرفاً در محیط توسعه: ${error instanceof Error ? error.message : error}`);
    return false;
  }
}

/** Call only after the database client has closed successfully. */
export function releaseDbLock(dataDir: string): void {
  const file = lockPath(dataDir);
  const token = held.get(file);
  if (!token) return;
  withGuard(file, () => {
    const info = inspectLock(file);
    if (!info || info.pid !== process.pid || info.token !== token) {
      throw new Error("مالکیت قفل دیتابیس قابل تأیید نیست؛ قفل حذف نشد.");
    }
    unlinkSync(file);
    held.delete(file);
  });
}

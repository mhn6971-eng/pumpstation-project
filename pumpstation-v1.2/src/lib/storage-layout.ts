import path from "node:path";

/**
 * چیدمان یکسان پوشه‌های داده روی هر دو سیستم (سیستم اصلی و فرعی).
 * مسیر ریشه از تنظیمات نصب‌کننده می‌آید (`PUMPSTATION_DATA_ROOT` یا پوشهٔ والدِ
 * `BACKUP_DIR`) و نام زیرپوشه‌ها مستقل از نقش گره است؛ پس روی هر دو سیستم دقیقاً
 * همین ساختار ساخته می‌شود:
 *
 *   <DataRoot>\
 *     Reports\<YYYY-MM-DD جلالی>\<نام گزارش - تاریخ - شماره گزارش>\گزارش.pdf|html|مشخصات.json
 *     Process-Reports\<YYYY-MM-DD>\process-<روز>-<زمان>.zip
 *     PM-Reports\<YYYY-MM-DD>\pm-<روز>-<زمان>.zip
 *     Backups\<YYYY-MM-DD>\<زمان بک‌آپ>\backup.json|zip + چک‌سام + مشخصات.json
 */
function envValue(...names: string[]) {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return "";
}

function resolveFromCwd(value: string) {
  return path.resolve(/*turbopackIgnore: true*/ process.cwd(), value);
}

const backupDirEnv = envValue("BACKUP_DIR");
const dataRootEnv = envValue("PUMPSTATION_DATA_DIR", "PUMPSTATION_DATA_ROOT");

export const DATA_ROOT = dataRootEnv
  ? resolveFromCwd(dataRootEnv)
  : backupDirEnv
    ? path.dirname(resolveFromCwd(backupDirEnv))
    : path.join(process.cwd(), ".data");

export const REPORTS_DIR = envValue("REPORTS_DIR")
  ? resolveFromCwd(envValue("REPORTS_DIR"))
  : path.join(DATA_ROOT, "Reports");

/** پوشه‌های قدیمی گزارش‌ها (فقط خواندنی برای نمایه؛ گزارش‌های موجود آنجا می‌مانند). */
export const LEGACY_REPORTS_DIRS = [
  path.join(DATA_ROOT, "گزارش‌ها"),
  path.join(process.cwd(), ".data", "گزارشات"),
].filter((dir, index, all) => dir !== REPORTS_DIR && all.indexOf(dir) === index);

export const PROCESS_REPORTS_DIR = envValue("PROCESS_REPORT_DIR")
  ? resolveFromCwd(envValue("PROCESS_REPORT_DIR"))
  : path.join(DATA_ROOT, "Process-Reports");

export const PM_REPORTS_DIR = envValue("PM_REPORT_DIR")
  ? resolveFromCwd(envValue("PM_REPORT_DIR"))
  : path.join(DATA_ROOT, "PM-Reports");

export const BACKUPS_DIR = backupDirEnv
  ? resolveFromCwd(backupDirEnv)
  : path.join(DATA_ROOT, "Backups");

/** تبدیل روز جلالیِ ذخیره‌شده (YYYY/MM/DD؛ DD/MM/YYYY هم پذیرفته می‌شود) به نام پوشهٔ تاریخ YYYY-MM-DD. */
export function jalaliDateFolder(day: string) {
  const parts = String(day).trim().split("/");
  if (parts.length === 3 && parts.every((x) => /^\d+$/.test(x))) {
    const [a, b, c] = parts;
    if (a.length === 4) return `${Number(a)}-${b.padStart(2, "0")}-${c.padStart(2, "0")}`;
    if (c.length === 4) return `${Number(c)}-${b.padStart(2, "0")}-${a.padStart(2, "0")}`;
  }
  return day.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/[. ]+$/, "") || "بدون-تاریخ";
}

/** مسیرهای مطلق پوشه‌های داده برای نمایش به مدیر (روی هر دو سیستم یکسان‌اند). */
export function storagePaths() {
  return {
    dataRoot: DATA_ROOT,
    reportsDir: REPORTS_DIR,
    processReportsDir: PROCESS_REPORTS_DIR,
    pmReportsDir: PM_REPORTS_DIR,
    backupsDir: BACKUPS_DIR,
  };
}

import { faDigits } from "./jalali.ts";

/**
 * قالب رسمی شمارهٔ نامه/گزارش مطابق سربرگ ایستگاه:
 * نمونه: ۰۰۴۲ / ۱۴۰۵ / پمپاژ
 */
export function formatReportNumber(id: number | string, day?: string): string {
  const num = Number(id);
  const seq = Number.isFinite(num) && num > 0 ? String(Math.trunc(num)).padStart(4, "0") : String(id ?? "0000");
  const yearMatch = /^(\d{4})\//.exec(String(day ?? "").trim());
  const year = yearMatch ? yearMatch[1] : "1405";
  return `${faDigits(seq)} / ${faDigits(year)} / پمپاژ`;
}

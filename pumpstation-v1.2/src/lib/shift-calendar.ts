import { isValidJalaliDay, jalaaliDayNo, jalaaliMonthLength, pad, PERSIAN_MONTHS, toGregorian } from "./jalali";

/** برنامهٔ ثابت، نه مدرک حضور واقعی: ۱۴۰۵/۰۹/۰۱=C، سپس A و B. */
export function plannedShift(day: string): "A" | "B" | "C" {
  if (!isValidJalaliDay(day)) throw new Error("تاریخ نامعتبر");
  const [y, m, d] = day.split("/").map(Number);
  const delta = jalaaliDayNo(y, m, d) - jalaaliDayNo(1405, 9, 1);
  return (["C", "A", "B"] as const)[((delta % 3) + 3) % 3];
}

export function monthGrid(year: number, month: number) {
  if (!Number.isInteger(year) || year < 1300 || year > 1500 || !Number.isInteger(month) || month < 1 || month > 12) throw new Error("ماه نامعتبر");
  const days = jalaaliMonthLength(year, month);
  const g = toGregorian(year, month, 1);
  const firstWeekday = new Date(Date.UTC(g.gy, g.gm - 1, g.gd)).getUTCDay();
  return { label: `${PERSIAN_MONTHS[month - 1]} ${year}`, leading: (firstWeekday + 1) % 7, days: Array.from({length: days}, (_, i) => {
    const day = `${year}/${pad(month)}/${pad(i + 1)}`;
    const weekday = (firstWeekday + i) % 7;
    return { day, number: i + 1, friday: weekday === 5, shift: plannedShift(day) };
  }) };
}

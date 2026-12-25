/** Display complete motor hours without rounding up. Never mutate the stored
 * fractional counter: accumulated minutes remain available for later totals. */
export function displayMotorHours(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  const hours = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(hours) && hours >= 0 ? String(Math.floor(hours)) : "—";
}

/** Only format the machine-generated hour prefix; do not rewrite free text. */
export function displayServiceReason(value: unknown, kind: unknown): string {
  const text = String(value ?? "");
  if (kind !== "motor_service" && kind !== "motor_overhaul") return text;
  return text.replace(/^(سرویس ماهانه|اورهال موتور) — ساعت (\d+(?:\.\d+)?)(?=\s|$)/, (_all, prefix: string, hours: string) => `${prefix} — ساعت ${displayMotorHours(hours)}`);
}

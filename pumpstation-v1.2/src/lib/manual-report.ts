const STRUCTURED_NOTE_PREFIX = "[[PUMPSTATION_MANUAL_REPORT_V1]]\n";

export type ManualReportFields = {
  operations: string;
  failures: string;
  checks?: string[]; // eight pumps, eight binary inspection marks per pump
};

export const INSPECTION_ITEMS = ["دستگاه‌های جانبی و تنظیم تجهیزات وابسته", "قرائت آمپر، ولتاژ و فشار", "آب‌بندی و نشتی", "دمای سیم‌پیچ و بلبرینگ", "اتصالات", "لرزش و صدا", "تابلوها", "نظافت"] as const;
export function validInspection(value: unknown): value is string[] { return Array.isArray(value) && value.length === 8 && value.every((row) => typeof row === "string" && /^[01]{8}$/.test(row)); }
export function reportLines(text: string): string { return text.split(/\r?\n/).map((line) => line.trimEnd()).join("\n").trim(); }

/** Old notes remain readable as the operations field; the DB column stays unchanged. */
export function parseManualReport(text: string): ManualReportFields {
  if (!text.startsWith(STRUCTURED_NOTE_PREFIX)) return { operations: text, failures: "" };
  try {
    const value = JSON.parse(text.slice(STRUCTURED_NOTE_PREFIX.length)) as Partial<ManualReportFields>;
    if (typeof value.operations === "string" && typeof value.failures === "string") {
      return { operations: value.operations, failures: value.failures, ...(validInspection(value.checks) ? { checks: value.checks } : {}) };
    }
  } catch {
    // A malformed marker is kept visible as a legacy note instead of discarded.
  }
  return { operations: text, failures: "" };
}

export function serializeManualReport(fields: ManualReportFields): string {
  return `${STRUCTURED_NOTE_PREFIX}${JSON.stringify({
    operations: fields.operations.trim(),
    failures: fields.failures.trim(),
    ...(validInspection(fields.checks) ? { checks: fields.checks } : {}),
  })}`;
}

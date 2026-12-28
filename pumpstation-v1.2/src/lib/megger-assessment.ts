// ارزیابی تست مگر (مقاومت عایقی) — مبنای مشترک فرم ثبت، چاپ و گزارش کانال.
// معیارها بر اساس IEEE 43-2013 و رویهٔ رایج صنعتی برای DAR:
// - حداقل مقاومت ۱ دقیقه سیم‌پیچ فورم‌وند (موتورهای مدرن) پس از تصحیح به ۴۰ درجه: ۱۰۰ مگااهم؛ بالای ۱۰۰۰ مگااهم «عالی»
// - DAR (R60/R30): بالای ۱٫۶ خشک، ۱٫۲۵ تا ۱٫۶ مرزی، زیر ۱٫۲۵ مرطوب
// - PI (R10min/R1min): حداقل ۲ برای کلاس B و بالاتر، ۱٫۵ برای کلاس A
// - در مقاومت بالای ۵ گیگااهم نسبت‌های DAR/PI قابل اتکا نیستند و مقدار مطلق مقاومت ملاک است.

export type MoistureState = "dry" | "borderline" | "wet" | "unknown";
export type IrState = "excellent" | "in-range" | "out-of-range" | "unknown";
export type MeggerResult = "قابل قبول" | "مرزی" | "مردود" | "نامشخص";

export const MOISTURE_FA: Record<MoistureState, string> = {
  dry: "خشک",
  borderline: "مرزی",
  wet: "مرطوب",
  unknown: "نامشخص",
};

export function normalizeMeggerUnit(unit: unknown): string {
  return unit === "GΩ" ? "GΩ" : "MΩ";
}

/** تبدیل مقدار خوانده‌شده با واحد خودش به مگااهم (برای محاسبه). */
export function toMohm(value: number | null | undefined, unit: unknown): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return normalizeMeggerUnit(unit) === "GΩ" ? value * 1000 : value;
}

function trimNumber(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** نمایش مقدار با همان واحد ثبت‌شده (مثل «6.8 GΩ»)؛ خالی = «—». */
export function formatReading(value: number | null | undefined, unit: unknown): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${trimNumber(value)} ${normalizeMeggerUnit(unit)}`;
}

/** DAR = مقاومت ۶۰ ثانیه ÷ ۳۰ ثانیه (هر دو مگااهم)، گرد‌شده به دو رقم اعشار. */
export function computeDar(r30Mohm: number | null, r60Mohm: number | null): number | null {
  if (r30Mohm === null || r60Mohm === null || r30Mohm <= 0) return null;
  return Math.round((r60Mohm / r30Mohm) * 100) / 100;
}

/** تصحیح مقاومت به دمای مرجع ۴۰ درجه (قاعدهٔ کلاسیک نصف‌شدن با هر ۱۰ درجه؛ برای عایق اپوکسی مدرن محافظه‌کارانه است). */
export function correctTo40(mohm: number | null, tempC: number | null | undefined): number | null {
  if (mohm === null) return null;
  if (tempC === null || tempC === undefined || !Number.isFinite(tempC)) return mohm;
  return mohm * Math.pow(0.5, (40 - tempC) / 10);
}

/** PI = مقاومت ۱۰ دقیقه ÷ مقاومت ۱ دقیقه (هر دو مگااهم)، گرد‌شده به دو رقم اعشار. */
export function computePi(r60Mohm: number | null, r10Mohm: number | null): number | null {
  if (r60Mohm === null || r10Mohm === null || r60Mohm <= 0) return null;
  return Math.round((r10Mohm / r60Mohm) * 100) / 100;
}

export type WindingAssessmentInput = {
  r30: number | null;
  r30Unit: unknown;
  r60: number | null;
  r60Unit: unknown;
  r10?: number | null;
  r10Unit?: unknown;
  dar?: number | null;
  pi?: number | null;
};

export type WindingAssessment = {
  dar: number | null;
  pi: number | null;
  correctedMohm: number | null;
  ir: IrState;
  moisture: MoistureState;
  result: MeggerResult;
};

export function assessWinding(w: WindingAssessmentInput, tempC: number | null | undefined): WindingAssessment {
  const r30Mohm = toMohm(w.r30, w.r30Unit);
  const r60Mohm = toMohm(w.r60, w.r60Unit);
  const dar = w.dar !== null && w.dar !== undefined && Number.isFinite(w.dar) ? w.dar : computeDar(r30Mohm, r60Mohm);
  const pi = w.pi !== null && w.pi !== undefined && Number.isFinite(w.pi) ? w.pi : computePi(r60Mohm, toMohm(w.r10 ?? null, w.r10Unit));
  const correctedMohm = correctTo40(r60Mohm, tempC);
  const ir: IrState =
    correctedMohm === null ? "unknown" : correctedMohm >= 1000 ? "excellent" : correctedMohm >= 100 ? "in-range" : "out-of-range";

  let moisture: MoistureState = "unknown";
  if (dar !== null) moisture = dar >= 1.6 ? "dry" : dar >= 1.25 ? "borderline" : "wet";
  else if (pi !== null) moisture = pi >= 2 ? "dry" : pi >= 1.5 ? "borderline" : "wet";
  else if (correctedMohm !== null && correctedMohm < 100) moisture = "wet";

  let result: MeggerResult = "نامشخص";
  if (r60Mohm !== null || dar !== null) {
    if (ir === "out-of-range" || moisture === "wet") result = "مردود";
    else if (moisture === "borderline") result = "مرزی";
    else result = "قابل قبول";
  }
  return { dar, pi, correctedMohm, ir, moisture, result };
}

/** بدترین وضعیت رطوبت بین سیم‌پیچ‌ها (مرطوب > مرزی > خشک > نامشخص). */
export function worstMoisture(results: Pick<WindingAssessment, "moisture">[]): MoistureState {
  if (results.some((r) => r.moisture === "wet")) return "wet";
  if (results.some((r) => r.moisture === "borderline")) return "borderline";
  if (results.some((r) => r.moisture === "dry")) return "dry";
  return "unknown";
}

/** متن راهنمای ارزیابی مشترک چاپ و گزارش کانال. */
export const MEGGER_GUIDE_LINES: string[] = [
  "مقاومت ۱ دقیقه: حداقل قابل‌قبول پس از تصحیح به ۴۰ درجه برای سیم‌پیچ فورم‌وند این موتورها طبق IEEE 43 برابر ۱۰۰ مگااهم است؛ بالای ۱ گیگااهم یعنی خوب تا عالی (معیار برگ تست: ≥ 1 GΩ).",
  "مقاومت عایقی با دما تغییر می‌کند (در عایق‌های قدیمی با هر ۱۰ درجه تقریباً نصف می‌شود؛ در عایق اپوکسی مدرن این تغییر کمتر است)؛ به همین دلیل دمای هنگام تست ثبت می‌شود و روند با تست‌های قبلی در شرایط مشابه مقایسه می‌شود.",
  "نسبت DAR (مقاومت ۶۰ به ۳۰ ثانیه): بالای ۱٫۶ عایق خشک و سالم؛ ۱٫۲۵ تا ۱٫۶ مرزی (پایش شود)؛ زیر ۱٫۲۵ مرطوب و نیازمند خشک‌کردن پیش از بهره‌برداری. (PI ده‌دقیقه‌ای: حداقل ۲ برای کلاس B و بالاتر.)",
  "در مقاومت‌های بالای ۵ گیگااهم، نسبت‌های DAR و PI ممکن است دقیق نباشند (جریان نشتی در حد نانومپـر است)؛ در این حالت ملاک اصلی، مقدار مطلق مقاومت عایقی است.",
  "ظرفیت خازنی (nF): معیار قبول/رد ندارد؛ برای روندگیری ثبت می‌شود و افزایش محسوس آن نسبت به تست قبلی هشدار رطوبت یا آلودگی است.",
];

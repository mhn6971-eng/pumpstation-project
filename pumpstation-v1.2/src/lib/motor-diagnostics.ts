/**
 * تحلیل‌های تشخیصی موتور و پمپ (استاندارد ISO 10816-7 / توان تخمینی ۶.۶ کیلوولت / عدم تعادل فاز / شیب رشد).
 */

export type IsoVibrationZone = "A" | "B" | "C" | "D";

export type IsoVibrationAssessment = {
  zone: IsoVibrationZone;
  labelFa: string;
  guidanceFa: string;
  tone: "ok" | "accent" | "warn" | "danger";
};

/**
 * حدود کلاسیک نواحی لرزش ISO 10816-7 برای پمپ‌های گریزازمرکز صنعتی بالای ۲۰۰ کیلووات (mm/s RMS).
 */
export function assessIso10816Vibration(vibMmPerSec: number | null): IsoVibrationAssessment | null {
  if (vibMmPerSec === null || !Number.isFinite(vibMmPerSec) || vibMmPerSec < 0) return null;
  if (vibMmPerSec <= 2.3) {
    return {
      zone: "A",
      labelFa: "ناحیه A (مطلوب)",
      guidanceFa: "لرزش در وضعیت عادی و بهینه است.",
      tone: "ok",
    };
  }
  if (vibMmPerSec <= 4.5) {
    return {
      zone: "B",
      labelFa: "ناحیه B (مجاز مداوم)",
      guidanceFa: "کارکرد مداوم بدون محدودیت مجاز است.",
      tone: "accent",
    };
  }
  if (vibMmPerSec <= 7.1) {
    return {
      zone: "C",
      labelFa: "ناحیه C (احتیاط / محدود)",
      guidanceFa: "نیازمند پایش بیشتر، بررسی هم‌محوری و بالانس.",
      tone: "warn",
    };
  }
  return {
    zone: "D",
    labelFa: "ناحیه D (خطر آسیب)",
    guidanceFa: "احتمال آسیب یاتاقان/کوپلینگ؛ برنامه‌ریزی توقف و بازرسی فوری.",
    tone: "danger",
  };
}

export type ThreePhaseElectricalSummary = {
  avgCurrent: number;
  maxCurrent: number;
  minCurrent: number;
  imbalancePct: number;
  estimatedPowerKw: number;
  imbalanceSeverity: "ok" | "warn" | "danger";
};

/**
 * محاسبهٔ عدم تعادل جریان سه‌فاز (IEC/NEMA) و برآورد توان ورودی/الکتریکی در ولتاژ ۶۶۰۰ ولت.
 * فرض استاندارد موتور فشارقوی ۱۸۰۰ کیلووات: cos(phi) ≈ 0.89، راندمان ≈ 0.96
 */
export function assessThreePhaseElectrical(
  i1: number | null,
  i2: number | null,
  i3: number | null,
  lineVoltageV = 6600,
): ThreePhaseElectricalSummary | null {
  if (i1 === null || i2 === null || i3 === null) return null;
  if (![i1, i2, i3].every((n) => Number.isFinite(n) && n >= 0)) return null;
  const avg = (i1 + i2 + i3) / 3;
  const max = Math.max(i1, i2, i3);
  const min = Math.min(i1, i2, i3);
  const maxDev = Math.max(Math.abs(i1 - avg), Math.abs(i2 - avg), Math.abs(i3 - avg));
  const imbalancePct = avg > 1 ? Math.round((maxDev / avg) * 1000) / 10 : 0;
  // P_kW = sqrt(3) * V_L * I_avg * cosPhi / 1000
  const estimatedPowerKw = Math.round(((Math.sqrt(3) * lineVoltageV * avg * 0.89) / 1000) * 10) / 10;
  const imbalanceSeverity: "ok" | "warn" | "danger" =
    imbalancePct >= 10 ? "danger" : imbalancePct >= 5 ? "warn" : "ok";
  return {
    avgCurrent: Math.round(avg * 10) / 10,
    maxCurrent: Math.round(max * 10) / 10,
    minCurrent: Math.round(min * 10) / 10,
    imbalancePct,
    estimatedPowerKw,
    imbalanceSeverity,
  };
}

/**
 * محاسبهٔ شیب روند خطی برای تشخیص صعود/نزول معنادار در نقاط اخیر (مقدار تغییر به‌ازای هر گام).
 */
export function computeTrendSlope(values: number[]): {
  slopePerStep: number;
  deltaTotal: number;
  direction: "rising" | "falling" | "steady";
} | null {
  const clean = values.filter((v) => Number.isFinite(v));
  if (clean.length < 3) return null;
  const n = clean.length;
  const meanX = (n - 1) / 2;
  const meanY = clean.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i += 1) {
    num += (i - meanX) * (clean[i] - meanY);
    den += (i - meanX) * (i - meanX);
  }
  const slope = den > 0 ? num / den : 0;
  const deltaTotal = clean[n - 1] - clean[0];
  const rel = Math.abs(meanY) > 1e-6 ? Math.abs(deltaTotal / meanY) : Math.abs(deltaTotal);
  const direction = rel < 0.03 ? "steady" : slope > 0 ? "rising" : "falling";
  return {
    slopePerStep: Math.round(slope * 100) / 100,
    deltaTotal: Math.round(deltaTotal * 100) / 100,
    direction,
  };
}

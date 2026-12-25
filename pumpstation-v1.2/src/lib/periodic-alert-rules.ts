import { addDaysToDay } from "./jalali.ts";

export type PeriodicAlertCandidate = {
  tag: string;
  pumpTag: string;
  state: string;
  lastMeggerDay: string;
  lastVibrationDay: string;
};

export type PeriodicAlertEvaluation = {
  tag: string;
  pumpTag: string;
  param: "MEGGER_DUE" | "VIB_DUE";
  due: boolean;
  label: string;
  message: string;
};

export function jalaliMonthsSince(day: string, nowDay: string): number {
  const [year, month] = day.split("/").map(Number);
  const [nowYear, nowMonth] = nowDay.split("/").map(Number);
  return Number.isFinite(year + month + nowYear + nowMonth)
    ? (nowYear - year) * 12 + nowMonth - month
    : Number.POSITIVE_INFINITY;
}

export function evaluatePeriodicMotorReminders(
  motorsList: PeriodicAlertCandidate[],
  opDay: string,
  meggerIntervalMonths: number,
): PeriodicAlertEvaluation[] {
  const vibCutoff = addDaysToDay(opDay, -31);
  const out: PeriodicAlertEvaluation[] = [];

  for (const motor of motorsList) {
    const isOn = motor.state === "on";
    const meggerDue =
      isOn &&
      (motor.lastMeggerDay === "—" ||
        jalaliMonthsSince(motor.lastMeggerDay, opDay) >= meggerIntervalMonths);
    out.push({
      tag: motor.tag,
      pumpTag: motor.pumpTag,
      param: "MEGGER_DUE",
      due: meggerDue,
      label: "تست مگر",
      message: `یادآوری تست مگر ${motor.pumpTag} — آخرین ثبت: ${motor.lastMeggerDay} — دورهٔ تنظیم‌شده ${meggerIntervalMonths} ماه`,
    });

    const vibDue =
      isOn &&
      (motor.lastVibrationDay === "—" || motor.lastVibrationDay <= vibCutoff);
    out.push({
      tag: motor.tag,
      pumpTag: motor.pumpTag,
      param: "VIB_DUE",
      due: vibDue,
      label: "اندازه‌گیری ماهانه لرزش",
      message: `یادآوری اندازه‌گیری ماهانه لرزش ${motor.pumpTag} — آخرین ثبت: ${motor.lastVibrationDay}`,
    });
  }

  return out;
}

import { and, eq, inArray, or } from "drizzle-orm";
import { db } from "@/db";
import { alerts } from "@/db/schema";
import { jalaliNow } from "@/lib/jalali";
import {
  evaluatePeriodicMotorReminders,
  jalaliMonthsSince,
  type PeriodicAlertCandidate,
  type PeriodicAlertEvaluation,
} from "@/lib/periodic-alert-rules";

export { evaluatePeriodicMotorReminders, jalaliMonthsSince, type PeriodicAlertCandidate, type PeriodicAlertEvaluation };

export async function syncPeriodicMotorAlerts(input: {
  motors: PeriodicAlertCandidate[];
  opDay: string;
  meggerIntervalMonths: number;
  shiftKey: string;
}): Promise<boolean> {
  const evaluations = evaluatePeriodicMotorReminders(
    input.motors,
    input.opDay,
    input.meggerIntervalMonths,
  );
  const existing = await db
    .select()
    .from(alerts)
    .where(
      and(
        inArray(alerts.param, ["MEGGER_DUE", "VIB_DUE"]),
        or(eq(alerts.resolvedAt, ""), eq(alerts.day, input.opDay)),
      ),
    );

  let changed = false;
  const now = jalaliNow();

  for (const item of evaluations) {
    const openRows = existing.filter(
      (a) => a.tag === item.tag && a.param === item.param && !a.actedAt && !a.resolvedAt,
    );
    const actedToday = existing.some(
      (a) =>
        a.tag === item.tag &&
        a.param === item.param &&
        Boolean(a.actedAt) &&
        a.day === input.opDay,
    );

    if (item.due) {
      if (openRows.length === 0 && !actedToday) {
        await db
          .insert(alerts)
          .values({
            at: now,
            day: input.opDay,
            tag: item.tag,
            param: item.param,
            label: item.label,
            value: 0,
            severity: "warning",
            message: item.message,
            shiftKey: input.shiftKey,
            seenAt: "",
            actedAt: "",
            seenShift: "",
            actedShift: "",
            resolvedAt: "",
          })
          .onConflictDoNothing();
        changed = true;
      } else if (openRows.length > 0 && openRows[0].message !== item.message) {
        await db
          .update(alerts)
          .set({ message: item.message })
          .where(eq(alerts.id, openRows[0].id));
        changed = true;
      }
    } else if (openRows.length > 0) {
      await db
        .update(alerts)
        .set({ resolvedAt: now })
        .where(
          inArray(
            alerts.id,
            openRows.map((r) => r.id),
          ),
        );
      changed = true;
    }
  }

  return changed;
}

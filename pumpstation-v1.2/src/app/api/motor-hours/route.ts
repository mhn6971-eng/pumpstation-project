import { asc, inArray } from "drizzle-orm";
import { db } from "@/db";
import { motors, motorStateLogs } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { MOTORS } from "@/lib/domain";
import { isValidJalaliDay, operationalDay, parseStoredInstant } from "@/lib/jalali";
import { computeMonthlyMotorHours, type MotorHourLog } from "@/lib/motor-hours";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "ابتدا وارد سامانه شوید" }, { status: 401, headers: { "cache-control": "no-store" } });
  const currentMonth = operationalDay().day.slice(0, 7);
  const supplied = new URL(request.url).searchParams.get("month") ?? currentMonth;
  if (!/^\d{4}\/\d{2}$/.test(supplied) || !isValidJalaliDay(`${supplied}/01`) || supplied > currentMonth) {
    return Response.json({ error: "ماه شمسی معتبر و نه در آینده انتخاب کنید" }, { status: 400 });
  }
  const tags = MOTORS.map((motor) => motor.tag);
  const [logsRaw, currentRows] = await Promise.all([
    db.select().from(motorStateLogs).where(inArray(motorStateLogs.tag, tags)).orderBy(asc(motorStateLogs.at), asc(motorStateLogs.id)),
    db.select({ tag: motors.tag, state: motors.state, stateChangedAt: motors.stateChangedAt }).from(motors).where(inArray(motors.tag, tags)),
  ]);
  const logs: MotorHourLog[] = logsRaw.flatMap((log) => {
    const instant = parseStoredInstant(log.at);
    return instant === null ? [] : [{ tag: log.tag, fromState: log.fromState, toState: log.toState, at: log.at, instant, hoursDelta: log.hoursDelta ?? null }];
  });
  const payload = computeMonthlyMotorHours({ month: supplied, logs, currentRows, nowMs: Date.now() });
  return Response.json(payload, { headers: { "cache-control": "no-store" } });
}

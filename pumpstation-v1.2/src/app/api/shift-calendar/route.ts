import { like } from "drizzle-orm";
import { db } from "@/db";
import { settings } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { monthGrid } from "@/lib/shift-calendar";
import { pad } from "@/lib/jalali";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "ابتدا وارد شوید" }, { status: 401 });
  const url = new URL(request.url);
  const year = Number(url.searchParams.get("year"));
  const month = Number(url.searchParams.get("month"));
  try {
    const calendar = monthGrid(year, month);
    const rows = await db.select({ value: settings.value }).from(settings).where(like(settings.key, `shiftLeave:${year}/${pad(month)}/%`));
    const peopleRows = await db.select({ value: settings.value }).from(settings).where(like(settings.key, `shiftPerson:${year}/${pad(month)}/%`));
    const people = peopleRows.map((r) => r.value).filter((v) => v && typeof v === "object" && !Array.isArray(v));
    const leave = rows.map((r) => r.value).filter((v) => v && typeof v === "object" && !Array.isArray(v));
    return Response.json({ calendar, leave, people }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "ماه نامعتبر است یا دریافت تقویم ناموفق بود" }, { status: 400 });
  }
}

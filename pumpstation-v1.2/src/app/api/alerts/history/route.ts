import { and, desc, ilike, lt, or } from "drizzle-orm";
import { db } from "@/db";
import { alerts } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

// Cursor pagination avoids truncating history to the active dashboard limit.
// All rows are read-only here; no history is deleted or rewritten.
export async function GET(request: Request) {
  if (!(await getSessionUser())) return Response.json({ error: "ابتدا وارد شوید" }, { status: 401 });
  const url = new URL(request.url);
  const beforeRaw = url.searchParams.get("before");
  const before = beforeRaw === null ? null : Number(beforeRaw);
  if (before !== null && (!Number.isSafeInteger(before) || before <= 0)) return Response.json({ error: "شناسهٔ صفحه نامعتبر است" }, { status: 400 });
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 100);
  const pattern = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const where = and(
    before === null ? undefined : lt(alerts.id, before),
    q ? or(ilike(alerts.tag, pattern), ilike(alerts.message, pattern), ilike(alerts.day, pattern)) : undefined,
  );
  const found = await db.select().from(alerts).where(where).orderBy(desc(alerts.id)).limit(101);
  const rows = found.slice(0, 100);
  return Response.json({ rows, nextBefore: found.length > 100 ? rows[rows.length - 1].id : null }, { headers: { "cache-control": "no-store, private" } });
}

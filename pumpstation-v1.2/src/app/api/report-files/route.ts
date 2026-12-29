import { and, desc, eq, like, lt } from "drizzle-orm";
import { db } from "@/db";
import { reports, settings } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { listReportFolderIndex, persistReportFolder } from "@/lib/report-files";
import { isValidJalaliDay } from "@/lib/jalali";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "ابتدا وارد سامانه شوید" }, { status: 401 });
  const url = new URL(request.url);
  const kind = (url.searchParams.get("kind") ?? "").slice(0, 40);
  const day = (url.searchParams.get("day") ?? "").trim();
  if (day && !isValidJalaliDay(day)) return Response.json({ error: "تاریخ شمسی معتبر نیست" }, { status: 400 });
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 100).replace(/[\\%_]/g, "\\$&");
  const beforeRaw = url.searchParams.get("before");
  const before = beforeRaw ? Number(beforeRaw) : null;
  const repairStatusFilter = (url.searchParams.get("status") ?? "").trim();
  const limitRaw = Number(url.searchParams.get("limit") ?? 80);
  const limit = Number.isInteger(limitRaw) ? Math.max(1, Math.min(100, limitRaw)) : 80;
  if (before !== null && (!Number.isSafeInteger(before) || before <= 0)) return Response.json({ error: "نشانگر صفحه نامعتبر است" }, { status: 400 });
  const conditions = [];
  if (kind) conditions.push(eq(reports.kind, kind));
  if (day) conditions.push(eq(reports.day, day));
  if (before !== null) conditions.push(lt(reports.id, before));
  if (q) conditions.push(like(reports.title, `%${q}%`));
  const rows = await db.select().from(reports).where(conditions.length ? and(...conditions) : undefined).orderBy(desc(reports.id)).limit(limit + 1);
  const page = rows.slice(0, limit);
  const hiddenRows = await db.select({ key: settings.key, value: settings.value }).from(settings).where(like(settings.key, "reportHidden:%"));
  const hidden = new Set(hiddenRows.filter((x) => x.value === true).map((x) => Number(x.key.slice("reportHidden:".length))));
  const visible = page.filter((r) => {
    if (hidden.has(r.id)) return false;
    if (r.kind === "repair_request" && (repairStatusFilter === "open" || repairStatusFilter === "closed")) {
      const payload = r.payload && typeof r.payload === "object" && !Array.isArray(r.payload) ? r.payload as Record<string, unknown> : {};
      const st = payload.status === "closed" ? "closed" : "open";
      return st === repairStatusFilter;
    }
    return true;
  });
  const folderIndex = await listReportFolderIndex().catch(() => []);
  const folderById = new Map(folderIndex.map((x) => [x.reportId, x]));
  const items = await Promise.all(visible.map(async (r) => {
    let folderName = folderById.get(r.id)?.folderName ?? "";
    let relativeFolderPath = folderById.get(r.id)?.relativePath ?? "";
    if (!folderName || !folderById.get(r.id)?.pdfReady) {
      try { const persisted = await persistReportFolder(r); folderName = persisted.folderName; relativeFolderPath = persisted.relativePath; }
      catch { /* DB report remains available; disclose that folder write failed. */ }
    }
    const payload = r.payload && typeof r.payload === "object" && !Array.isArray(r.payload) ? r.payload as Record<string, unknown> : {};
    const repairStatus = r.kind === "repair_request" ? (payload.status === "closed" ? "closed" : "open") : undefined;
    return { id: r.id, kind: r.kind, title: r.title, day: r.day, operators: r.operators, createdAt: r.createdAt, folderName, relativeFolderPath, fileReady: Boolean(folderName), ...(repairStatus ? { repairStatus } : {}) };
  }));
  const nextBefore = rows.length > limit ? page[page.length - 1]?.id ?? null : null;
  return Response.json({ rows: items, nextBefore }, { headers: { "Cache-Control": "no-store" } });
}

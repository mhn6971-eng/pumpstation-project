import { eq } from "drizzle-orm";
import { db } from "@/db";
import { reports, settings } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { getReportFolderFile, persistReportFolderById } from "@/lib/report-files";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return new Response("ابتدا وارد سامانه شوید", { status: 401 });
  const { id: raw } = await params;
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) return new Response("شناسهٔ گزارش نامعتبر است", { status: 400 });
  const hidden = (await db.select({ value: settings.value }).from(settings).where(eq(settings.key, `reportHidden:${id}`)).limit(1))[0]?.value === true;
  if (hidden) return new Response("این گزارش از فهرست خارج شده است", { status: 404 });
  const report = (await db.select().from(reports).where(eq(reports.id, id)).limit(1))[0];
  if (!report) return new Response("گزارش پیدا نشد", { status: 404 });
  // A restored database can reuse a report ID while an older HTML artifact with that ID remains on disk.
  // Always rewrite the artifact from the canonical current DB row before serving it.
  let file: Awaited<ReturnType<typeof getReportFolderFile>> = null;
  try { await persistReportFolderById(id); file = await getReportFolderFile(id); }
  catch { return new Response("فایل گزارش در پوشه قابل بازسازی نیست؛ فضای دیسک و مجوز نوشتن را بررسی کنید", { status: 500 }); }
  if (!file) return new Response("فایل گزارش پیدا نشد", { status: 404 });
  return new Response(file.bytes, { headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Disposition": "inline; filename=report.html",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:",
    "Cache-Control": "no-store",
  } });
}

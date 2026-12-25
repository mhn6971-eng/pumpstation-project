import { Readable } from "node:stream";
import { getSessionUser } from "@/lib/auth";
import { APP_VERSION } from "@/lib/version";
import { writeBackupBundle, verifiedBundleManifest, streamVerifiedBundleFile } from "@/lib/backup-bundle";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "cache-control": "no-store", "x-content-type-options": "nosniff" };

async function authorizedPrimaryAdmin() {
  const user = await getSessionUser();
  return user && user.role === "admin" && process.env.PUMPSTATION_NODE_ROLE !== "secondary" ? user : null;
}

/** Create a complete, secret-redacted transfer bundle on the primary. */
export async function POST() {
  const user = await authorizedPrimaryAdmin();
  if (!user) return Response.json({ ok: false, error: "فقط مدیر واردشده در سیستم اصلی مجاز است" }, { status: 403, headers });
  try {
    const created = await writeBackupBundle();
    if (!created.complete || created.warnings.length) {
      return Response.json({ ok: false, error: "بستهٔ کامل برای همگام‌سازی ساخته نشد؛ PDFها و آرشیو سرد را بررسی کنید", warnings: created.warnings }, { status: 409, headers });
    }
    const manifest = await verifiedBundleManifest(created.name);
    if (manifest.appVersion !== APP_VERSION) return Response.json({ ok: false, error: "نسخهٔ بسته با برنامهٔ اصلی یکسان نیست" }, { status: 409, headers });
    return Response.json({ ok: true, manifest }, { headers });
  } catch {
    return Response.json({ ok: false, error: "ساخت یا تأیید بستهٔ همگام‌سازی ناموفق بود" }, { status: 500, headers });
  }
}

/** Serve only manifest-listed assets of a verified bundle to an authenticated admin. */
export async function GET(request: Request) {
  const user = await authorizedPrimaryAdmin();
  if (!user) return Response.json({ ok: false, error: "فقط مدیر واردشده در سیستم اصلی مجاز است" }, { status: 403, headers });
  const url = new URL(request.url);
  const name = url.searchParams.get("name") ?? "";
  const file = url.searchParams.get("file") ?? "";
  if (!name || !file) return Response.json({ ok: false, error: "نام بسته یا فایل مشخص نشده است" }, { status: 400, headers });
  try {
    const asset = await streamVerifiedBundleFile(name, file);
    return new Response(Readable.toWeb(asset.stream) as ReadableStream, { headers: {
      ...headers,
      "content-type": "application/octet-stream",
      "content-length": String(asset.bytes),
      "content-disposition": `attachment; filename="${asset.name.replace(/[\r\n"\\]/g, "_")}"`,
      "x-content-sha256": asset.sha256,
    } });
  } catch {
    return Response.json({ ok: false, error: "فایل بسته پیدا نشد یا تأیید آن ناموفق بود" }, { status: 404, headers });
  }
}

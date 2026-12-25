import { getSessionUser } from "@/lib/auth";
import { readBackupArtifact } from "@/lib/backup";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return new Response("ابتدا وارد سامانه شوید", { status: 401 });
  if (user.role !== "admin") return new Response("دسترسی مدیر لازم است", { status: 403 });
  const file = new URL(request.url).searchParams.get("file") ?? "";
  try {
    const artifact = await readBackupArtifact(file);
    if (!artifact.checksumOk) return new Response("چک‌سام بک‌آپ معتبر نیست یا وجود ندارد", { status: 422 });
    const safeName = artifact.name.replace(/[\r\n"\\]/g, "_");
    return new Response(artifact.bytes, { headers: {
      "Content-Type": artifact.kind === "zip" ? "application/zip" : "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(artifact.name)}`,
      "Content-Length": String(artifact.bytes.byteLength),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    } });
  } catch {
    return new Response("فایل بک‌آپ پیدا نشد یا مسیر امن نیست", { status: 404 });
  }
}

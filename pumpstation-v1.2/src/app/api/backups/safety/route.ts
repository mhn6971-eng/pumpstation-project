import { lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { getSessionUser } from "@/lib/auth";
import { BACKUP_DIR } from "@/lib/backup";
import { digest } from "@/lib/selected-backup";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user || user.role !== "admin") return Response.json({ error: "دسترسی مدیر لازم است" }, { status: 403 });
  const url = new URL(request.url), name = url.searchParams.get("name") ?? "";
  const safeName = /^safety-[0-9TZ-]+-[a-f0-9]{12}\.json$/;
  if (!name) {
    const directory = path.join(BACKUP_DIR, "pre-restore-safety");
    try {
      const dir = await lstat(directory);
      if (!dir.isDirectory() || dir.isSymbolicLink()) throw new Error("unsafe path");
      const files = (await readdir(directory)).filter((f) => safeName.test(f)).sort().reverse().slice(0, 100);
      return Response.json({ files }, { headers: { "cache-control": "no-store" } });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return Response.json({ files: [] }, { headers: { "cache-control": "no-store" } });
      return Response.json({ error: "فهرست نسخه‌های ایمنی قابل خواندن نیست" }, { status: 500, headers: { "cache-control": "no-store" } });
    }
  }
  if (!safeName.test(name)) return Response.json({ error: "نام نامعتبر است" }, { status: 400 });
  try {
    const directory = path.join(BACKUP_DIR, "pre-restore-safety");
    const full = path.join(directory, name);
    const stats = await Promise.all([lstat(directory), lstat(full), lstat(`${full}.sha256`)]);
    if (!stats[0].isDirectory() || stats[0].isSymbolicLink() || stats.slice(1).some((s) => !s.isFile() || s.isSymbolicLink())) throw new Error("unsafe path");
    const [bytes, expected] = await Promise.all([readFile(full), readFile(`${full}.sha256`, "utf8")]);
    const hash = expected.trim();
    if (!/^[a-f0-9]{64}$/.test(hash) || digest(bytes) !== hash) throw new Error("checksum mismatch");
    const checksum = url.searchParams.get("sha") === "1";
    return new Response(checksum ? `${hash}\n` : new Uint8Array(bytes), { headers: { "content-type": checksum ? "text/plain; charset=utf-8" : "application/json", "content-disposition": `attachment; filename="${name}${checksum ? ".sha256" : ""}"`, "cache-control": "no-store" } });
  } catch { return Response.json({ error: "فایل ایمنی پیدا نشد یا چک‌سام آن معتبر نیست" }, { status: 404 }); }
}

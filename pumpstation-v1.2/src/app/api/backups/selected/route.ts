import { AppError, badRequest } from "@/lib/errors";
import { getSessionId, getSessionUser } from "@/lib/auth";
import { SELECTED_BACKUP_LIMIT, digest, dryRunSelected, parseSelected, restoreSelected } from "@/lib/selected-backup";
import { withSyncActionGate } from "@/lib/sync-pull-gate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

declare global {
  var __psBackupTests: Map<string, { hash: string; expires: number }> | undefined;
  var __psSelectedBackupBusy: boolean | undefined;
}

async function readLimited(request: Request) {
  const length = request.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > SELECTED_BACKUP_LIMIT)) throw badRequest("فایل بیش از ۲۵ مگابایت است");
  if (!request.body) throw badRequest("فایل انتخاب نشده است");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > SELECTED_BACKUP_LIMIT) { await reader.cancel(); throw badRequest("فایل بیش از ۲۵ مگابایت است"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks, size);
}

async function handlePost(request: Request) {
  const user = await getSessionUser();
  const session = await getSessionId();
  if (!user || !session) return Response.json({ ok: false, error: "ابتدا وارد شوید" }, { status: 401 });
  if (user.role !== "admin") return Response.json({ ok: false, error: "فقط مدیر می‌تواند بک‌آپ را بررسی یا بازیابی کند" }, { status: 403 });
  const mode = request.headers.get("x-backup-mode");
  if (mode !== "test" && mode !== "restore") return Response.json({ ok: false, error: "عملیات نامعتبر است" }, { status: 400 });
  if (globalThis.__psSelectedBackupBusy) return Response.json({ ok: false, error: "بررسی یا بازیابی دیگری در حال انجام است" }, { status: 409 });
  globalThis.__psSelectedBackupBusy = true;
  const tests = globalThis.__psBackupTests ??= new Map();
  try {
    // Any new test attempt supersedes prior authorization, even if it fails.
    if (mode === "test") tests.delete(session);
    const bytes = await readLimited(request);
    const hash = digest(bytes);
    const expected = (request.headers.get("x-backup-sha256") ?? "").trim().toLowerCase();
    if (expected && (!/^[a-f0-9]{64}$/.test(expected) || expected !== hash)) throw badRequest("چک‌سام انتخاب‌شده با فایل یکسان نیست؛ بازیابی متوقف شد");
    const snapshot = parseSelected(bytes);
    if (mode === "restore") {
      const tested = tests.get(session);
      if (!tested || tested.hash !== hash || tested.expires < Date.now()) throw badRequest("ابتدا همین فایل را دوباره آزمایش کنید");
      if (request.headers.get("x-backup-confirm") !== "REPLACE" || request.headers.get("x-backup-partial") !== "ACKNOWLEDGED") throw badRequest("تأیید جایگزینی و محدودیت‌های JSON لازم است");
      tests.delete(session); // never auto-retry an uncertain result
      await dryRunSelected(snapshot); // re-test the exact bytes immediately before restore
      const result = await restoreSelected(snapshot);
      return Response.json({ ok: true, ...result, checksumVerified: Boolean(expected) }, { headers: { "cache-control": "no-store" } });
    }
    await dryRunSelected(snapshot);
    for (const [key, value] of tests) if (value.expires < Date.now()) tests.delete(key);
    tests.set(session, { hash, expires: Date.now() + 10 * 60_000 });
    return Response.json({ ok: true, hash, checksumVerified: Boolean(expected), counts: Object.fromEntries(Object.entries(snapshot).map(([key, rows]) => [key, rows.length])) }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const message = error instanceof AppError ? error.message : "بررسی یا بازیابی ناموفق شد؛ داده‌ها را بررسی کنید. نتیجهٔ نامشخص را دوباره خودکار اجرا نکنید.";
    return Response.json({ ok: false, error: message }, { status: error instanceof AppError ? error.status : 422, headers: { "cache-control": "no-store" } });
  } finally { globalThis.__psSelectedBackupBusy = false; }
}

export async function POST(request: Request) {
  return process.env.PUMPSTATION_NODE_ROLE === "secondary" ? withSyncActionGate(() => handlePost(request)) : handlePost(request);
}

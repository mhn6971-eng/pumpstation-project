// The former endpoint used process.kill(self, 'SIGTERM'). On Windows this is
// unconditional termination, not a proven graceful PGlite shutdown. Disable
// it until there is a tested cross-platform shutdown and exclusive lease.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const message = "توقف برای به‌روزرسانی تا تکمیل و آزمون حفاظت داده غیرفعال است.";
export async function POST() {
  return Response.json({ ok: false, error: message }, { status: 409 });
}
export async function DELETE() {
  return Response.json({ ok: false, error: message }, { status: 409 });
}

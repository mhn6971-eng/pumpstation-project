import { getSessionUser } from "@/lib/auth";
import { remoteBrowserStatus } from "@/lib/remote-browser-status";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

declare global { var __psRemoteBrowserLastSeen: number | undefined; }
const headers = { "cache-control": "no-store" };

// An operator explicitly designates a browser as the second room. This is a
// short-lived application heartbeat, not proof of physical PC identity or PLC.
export async function POST() {
  if (!await getSessionUser()) return Response.json({ ok: false }, { status: 401, headers });
  globalThis.__psRemoteBrowserLastSeen = Date.now();
  return Response.json({ ok: true }, { headers });
}
export async function GET() {
  if (!await getSessionUser()) return Response.json({ ok: false }, { status: 401, headers });
  return Response.json({ ok: true, ...remoteBrowserStatus(globalThis.__psRemoteBrowserLastSeen, Date.now()) }, { headers });
}

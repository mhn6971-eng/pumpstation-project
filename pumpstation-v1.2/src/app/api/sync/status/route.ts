import { getSessionUser } from "@/lib/auth";
import { peerHealthStatus } from "@/lib/peer-health";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "cache-control": "no-store" };

async function handle() {
  const user = await getSessionUser();
  if (!user) return Response.json({ ok: false, error: "ابتدا وارد سامانه شوید" }, { status: 401, headers });
  const result = await peerHealthStatus(user.key);
  return Response.json({ ok: result.status === "connected", ...result }, { headers });
}

export async function GET() { return handle(); }
export async function POST() { return handle(); }

import { POST as mirrorPost } from "../mirror/route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "cache-control": "no-store" };

/**
 * Bidirectional pull entry point: delegates to the mirror-pull handler, which
 * fetches the peer node's payload with this node's peer session and upserts
 * it locally. Active on both the primary and the secondary node.
 */
export async function POST() {
  return mirrorPost();
}

export async function GET() {
  return Response.json({ ok: false, error: "روش مجاز نیست" }, { status: 405, headers });
}

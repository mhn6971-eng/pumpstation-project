import { Readable } from "node:stream";
import { getSessionUser } from "@/lib/auth";
import { getPairToken, hasValidPairToken } from "@/lib/pair-token";
import { ensurePeerUpdateBundle, peerUpdateBundleStream } from "@/lib/peer-update";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "cache-control": "no-store" };

/** Serves this node's cached update package (same file set/layout as the release ZIP) to the authenticated peer. */
export async function GET(request: Request) {
  const user = await getSessionUser();
  const authorized = Boolean(user) || (await hasValidPairToken(request)) || !(await getPairToken());
  if (!authorized) return Response.json({ ok: false, error: "ابتدا وارد سیستم شوید" }, { status: 401, headers });
  try {
    const bundle = await ensurePeerUpdateBundle();
    const stream = peerUpdateBundleStream(bundle.file);
    return new Response(Readable.toWeb(stream) as BodyInit, {
      headers: {
        ...headers,
        "content-type": "application/zip",
        "content-length": String(bundle.sizeBytes),
        "x-pumpstation-update-sha256": bundle.sha256,
        "x-pumpstation-update-version": bundle.version,
      },
    });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "بستهٔ بروزرسانی آماده نیست" },
      { status: 500, headers },
    );
  }
}

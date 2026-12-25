import { getSessionUser } from "@/lib/auth";
import { discoverLanPeers } from "@/lib/peer-fetch";
import { APP_VERSION } from "@/lib/version";

export const dynamic = "force-dynamic";

export async function POST() {
  const user = await getSessionUser();
  if (!user) return Response.json({ ok: false, error: "ابتدا وارد سیستم شوید" }, { status: 401 });
  if (user.role !== "admin") {
    return Response.json({ ok: false, error: "فقط مدیر فنی می‌تواند جستجوی شبکه را اجرا کند" }, { status: 403 });
  }

  const httpsPort = Number(process.env.PUMPSTATION_HTTPS_PORT || 3443);
  const ports = Number.isInteger(httpsPort) && httpsPort > 0 && httpsPort !== 443 ? [httpsPort, 443] : [3443, 443];
  const peers = await discoverLanPeers(ports);

  return Response.json({
    ok: true,
    peers: peers.map((peer) => ({
      ...peer,
      matchesVersion: peer.version === APP_VERSION,
    })),
  });
}

import { getSessionUser } from "@/lib/auth";
import { getLocalLanIps } from "@/lib/peer-fetch";
import { APP_VERSION } from "@/lib/version";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return Response.json({ ok: false, error: "ابتدا وارد سیستم شوید" }, { status: 401 });

  const httpsPort = Number(process.env.PUMPSTATION_HTTPS_PORT || 3443);
  const ips = getLocalLanIps();
  const role = process.env.PUMPSTATION_NODE_ROLE === "secondary" ? "secondary" : "primary";

  return Response.json({
    ok: true,
    role,
    version: APP_VERSION,
    httpsPort: Number.isInteger(httpsPort) && httpsPort > 0 ? httpsPort : 3443,
    ips,
    addresses: ips.map((ip) => (httpsPort === 443 ? `https://${ip}` : `https://${ip}:${httpsPort}`)),
  });
}

import { APP_VERSION } from "@/lib/version";
import { getAllSettings } from "@/db/seed";
import { centralSessionFor, peerCentralSessionFor } from "@/lib/central-session";
import { peerFetch } from "@/lib/peer-fetch";
import { parseConfiguredPeerAddress } from "@/lib/peer-target";

export type PeerHealthStatus = {
  role: "primary" | "secondary";
  status: "connected" | "disconnected" | "not_configured" | "insecure_target" | "version_mismatch";
  target: string;
  serverVersion?: string;
  sessionReady?: boolean;
};

/** Probe only a validated private HTTPS peer; never follow redirects or expose credentials. */
export async function peerHealthStatus(userKey?: string): Promise<PeerHealthStatus> {
  const role = process.env.PUMPSTATION_NODE_ROLE === "secondary" ? "secondary" : "primary";
  const config = await getAllSettings();
  const raw = role === "secondary"
    ? config.system1Address || process.env.PUMPSTATION_PRIMARY_URL || ""
    : config.system2Address || "";
  const target = parseConfiguredPeerAddress(raw);
  if (!target) {
    return {
      role,
      status: raw.trim() ? "insecure_target" : "not_configured",
      target: "",
      ...(userKey ? { sessionReady: Boolean(role === "secondary" ? centralSessionFor(userKey) : peerCentralSessionFor(userKey)) } : {}),
    };
  }

  let status: PeerHealthStatus["status"] = "disconnected";
  let serverVersion: string | undefined;
  try {
    const response = await peerFetch(new URL("/api/health", target), {
      timeoutMs: 3500,
      headers: { "x-pumpstation-client": "peer-health-check" },
      expectedFingerprint: config.peerTlsFingerprint,
    });
    if (response.ok) {
      const data = await response.json() as { ok?: boolean; version?: string };
      if (data.ok) {
        serverVersion = typeof data.version === "string" ? data.version.slice(0, 40) : undefined;
        status = serverVersion === APP_VERSION ? "connected" : "version_mismatch";
      }
    }
  } catch {
    // A bounded timeout and generic status are enough for diagnostics; don't leak network internals.
  }

  return {
    role,
    status,
    target: target.origin,
    ...(serverVersion ? { serverVersion } : {}),
    ...(userKey ? { sessionReady: Boolean(role === "secondary" ? centralSessionFor(userKey) : peerCentralSessionFor(userKey)) } : {}),
  };
}

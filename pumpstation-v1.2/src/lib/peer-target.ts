/** Accept only a literal RFC1918 IPv4 HTTPS origin for private peer checks. */
export function parsePrivateHttpsOrigin(raw: string): URL | null {
  if (!raw.trim()) return null;
  try {
    const url = new URL(raw.trim());
    const octets = url.hostname.split(".").map(Number);
    const literalIpv4 = octets.length === 4 && octets.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) && url.hostname === octets.join(".");
    const privateIpv4 = literalIpv4 && (
      octets[0] === 10 ||
      (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
      (octets[0] === 192 && octets[1] === 168)
    );
    const suppliedOrigin = raw.trim().replace(/\/$/, "");
    if (!privateIpv4 || url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/" || suppliedOrigin.toLowerCase() !== url.origin.toLowerCase()) return null;
    return url;
  } catch { return null; }
}

/** Accept a private IP entered alone or as HTTPS://IP[:PORT]; never resolve hostnames. */
export type PumpNodeRole = "primary" | "secondary";

/** This node's role in the two-node LAN pair. Sync is bidirectional: every node both sends (push) and receives (mirror pull). */
export function selfRole(): PumpNodeRole {
  return process.env.PUMPSTATION_NODE_ROLE === "secondary" ? "secondary" : "primary";
}

/** The settings key holding THIS node's configured address of the peer node. */
export function peerAddressSettingKeyFor(role: PumpNodeRole): "system1Address" | "system2Address" {
  return role === "primary" ? "system2Address" : "system1Address";
}

/** Resolve the configured peer address for a node role (legacy env fallback only on the secondary). */
export function peerAddressFor(role: PumpNodeRole, config: { system1Address?: string; system2Address?: string }): string {
  const stored = role === "primary" ? config.system2Address : config.system1Address;
  if (stored && stored.trim()) return stored;
  return role === "secondary" ? process.env.PUMPSTATION_PRIMARY_URL ?? "" : "";
}
export function parseConfiguredPeerAddress(raw: string): URL | null {
  const value = raw.trim();
  if (!value) return null;
  const normalized = /^\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?$/.test(value) ? `https://${value}` : value;
  return parsePrivateHttpsOrigin(normalized);
}

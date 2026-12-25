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
export function parseConfiguredPeerAddress(raw: string): URL | null {
  const value = raw.trim();
  if (!value) return null;
  const normalized = /^\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?$/.test(value) ? `https://${value}` : value;
  return parsePrivateHttpsOrigin(normalized);
}

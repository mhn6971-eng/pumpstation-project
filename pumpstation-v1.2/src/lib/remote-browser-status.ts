export type BrowserConnection = { status: "unknown" | "recent" | "stale"; ageSeconds: number | null };

/** A heartbeat is only evidence of an application request, not device identity.
 * A backwards clock change invalidates the timestamp rather than claiming online. */
export function remoteBrowserStatus(last: number | undefined, now: number): BrowserConnection {
  if (last === undefined || !Number.isFinite(last) || !Number.isFinite(now) || now < last) return { status: "unknown", ageSeconds: null };
  const ageSeconds = Math.floor((now - last) / 1000);
  return { status: now - last <= 75_000 ? "recent" : "stale", ageSeconds };
}

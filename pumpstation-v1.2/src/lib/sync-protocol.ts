export type BoundedJsonResult =
  | { status: "ok"; value: unknown }
  | { status: "invalid" }
  | { status: "too_large" };

/** Read untrusted JSON without buffering more than the configured byte budget. */
export async function readBoundedJson(request: Request, maxBytes: number): Promise<BoundedJsonResult> {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength && /^\d+$/.test(declaredLength) && Number(declaredLength) > maxBytes) return { status: "too_large" };
  if (!request.body || !Number.isSafeInteger(maxBytes) || maxBytes < 1) return { status: "invalid" };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* body already closed */ }
        return { status: "too_large" };
      }
      chunks.push(value);
    }
    const joined = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.byteLength; }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(joined);
    try { return { status: "ok", value: JSON.parse(text) as unknown }; }
    catch { return { status: "invalid" }; }
  } catch {
    return { status: "invalid" };
  } finally {
    try { reader.releaseLock(); } catch { /* canceled stream */ }
  }
}

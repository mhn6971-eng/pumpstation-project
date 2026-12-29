import https from "node:https";
import os from "node:os";
import tls from "node:tls";
import { parseConfiguredPeerAddress, parsePrivateHttpsOrigin } from "./peer-target.ts";

export function normalizeFingerprint(raw: string): string {
  return raw.replace(/[^a-fA-F0-9]/g, "").toUpperCase();
}

export function isPrivateIpv4(ip: string): boolean {
  const parts = ip.trim().split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return parts[0] === 10 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || (parts[0] === 192 && parts[1] === 168);
}

export function getLocalLanIps(): string[] {
  const nets = os.networkInterfaces();
  const ips: string[] = [];
  for (const entries of Object.values(nets)) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal && isPrivateIpv4(entry.address)) {
        if (!ips.includes(entry.address)) ips.push(entry.address);
      }
    }
  }
  return ips;
}

export type PeerFetchResponse = {
  status: number;
  ok: boolean;
  headers: {
    get: (name: string) => string | null;
  };
  text: () => Promise<string>;
  json: <T = unknown>() => Promise<T>;
  /** Raw response bytes (for binary downloads such as the peer update package). */
  bytes: () => Promise<Uint8Array>;
};

export async function peerFetch(
  targetUrl: URL,
  opts?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
    expectedFingerprint?: string;
    /** Abort while streaming once the buffered response exceeds this many bytes. */
    maxResponseBytes?: number;
  },
): Promise<PeerFetchResponse> {
  const origin = parsePrivateHttpsOrigin(targetUrl.origin);
  if (!origin) {
    throw new Error("آدرس مقصد باید IP خصوصی معتبر با HTTPS باشد");
  }

  const expected = opts?.expectedFingerprint ? normalizeFingerprint(opts.expectedFingerprint) : "";
  const timeoutMs = opts?.timeoutMs ?? 12_000;

  // If no pinned self-signed fingerprint is stored, use standard verified HTTPS fetch.
  if (!expected) {
    const response = await fetch(targetUrl, {
      method: opts?.method ?? "GET",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
      headers: opts?.headers,
      body: opts?.body,
    });
    const maxBytes = opts?.maxResponseBytes;
    const chunks: Buffer[] = [];
    let total = 0;
    if (response.body) {
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (maxBytes !== undefined && total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error("حجم پاسخ سیستم مقابل بیش از حد مجاز است");
        }
        chunks.push(Buffer.from(value));
      }
    }
    const raw = Buffer.concat(chunks);
    const rawText = raw.toString("utf8");
    return {
      status: response.status,
      ok: response.ok,
      headers: { get: (name) => response.headers.get(name) },
      text: async () => rawText,
      json: async <T = unknown>() => JSON.parse(rawText) as T,
      bytes: async () => raw,
    };
  }

  const port = Number(origin.port || 443);
  const host = origin.hostname;

  return new Promise<PeerFetchResponse>((resolve, reject) => {
    let settled = false;
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const agent = new https.Agent({
      keepAlive: false,
      maxSockets: 1,
    });
    // Override createConnection so the TLS fingerprint is pinned BEFORE any HTTP bytes are sent.
    (agent as unknown as { createConnection: (options: tls.ConnectionOptions, cb: (err: Error | null, sock?: tls.TLSSocket) => void) => tls.TLSSocket }).createConnection = (
      _options,
      cb,
    ) => {
      const sock = tls.connect(
        {
          host,
          port,
          rejectUnauthorized: false,
          servername: undefined,
        },
        () => {
          const cert = sock.getPeerCertificate();
          const actual = normalizeFingerprint(cert?.fingerprint256 || "");
          if (!actual || actual !== expected) {
            const err = new Error("گواهی امنیتی سیستم مقابل با گواهی ذخیره‌شده هم‌خوانی ندارد");
            sock.destroy(err);
            cb(err);
            return;
          }
          cb(null, sock);
        },
      );
      sock.once("error", (err) => cb(err));
      return sock;
    };

    const req = https.request(
      {
        agent,
        hostname: host,
        port,
        path: `${targetUrl.pathname}${targetUrl.search}`,
        method: opts?.method ?? "GET",
        headers: {
          ...(opts?.headers ?? {}),
          ...(opts?.body ? { "content-length": String(Buffer.byteLength(opts.body, "utf8")) } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let receivedBytes = 0;
        res.on("data", (chunk: Buffer) => {
          receivedBytes += chunk.byteLength;
          if (opts?.maxResponseBytes !== undefined && receivedBytes > opts.maxResponseBytes) {
            req.destroy(new Error("حجم پاسخ سیستم مقابل بیش از حد مجاز است"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          if (settled) return;
          settled = true;
          const status = res.statusCode ?? 502;
          const raw = Buffer.concat(chunks);
          const rawText = raw.toString("utf8");
          resolve({
            status,
            ok: status >= 200 && status < 300,
            headers: {
              get: (name: string) => {
                const value = res.headers[name.toLowerCase()];
                if (Array.isArray(value)) return value.join(", ");
                return typeof value === "string" ? value : null;
              },
            },
            text: async () => rawText,
            json: async <T = unknown>() => JSON.parse(rawText) as T,
            bytes: async () => raw,
          });
        });
      },
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error("اتصال به سیستم مقابل زمان‌بندی شد"));
    });
    req.on("error", (err) => fail(err instanceof Error ? err : new Error("خطای ارتباط با سیستم مقابل")));
    if (opts?.body) req.write(opts.body);
    req.end();
  });
}

export type ProbedPeer = {
  origin: string;
  ip: string;
  port: number;
  version: string;
  fingerprint: string;
};

export async function probeLanPeer(targetUrl: URL, timeoutMs = 1800): Promise<ProbedPeer | null> {
  const origin = parsePrivateHttpsOrigin(targetUrl.origin);
  if (!origin) return null;
  const port = Number(origin.port || 443);
  const host = origin.hostname;

  return new Promise<ProbedPeer | null>((resolve) => {
    let settled = false;
    let fingerprint = "";
    const finish = (val: ProbedPeer | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const agent = new https.Agent({ keepAlive: false, maxSockets: 1 });
    (agent as unknown as { createConnection: (options: tls.ConnectionOptions, cb: (err: Error | null, sock?: tls.TLSSocket) => void) => tls.TLSSocket }).createConnection = (
      _options,
      cb,
    ) => {
      const sock = tls.connect(
        { host, port, rejectUnauthorized: false },
        () => {
          const cert = sock.getPeerCertificate();
          fingerprint = normalizeFingerprint(cert?.fingerprint256 || "");
          cb(null, sock);
        },
      );
      sock.once("error", (err) => cb(err));
      return sock;
    };

    const req = https.request(
      {
        agent,
        hostname: host,
        port,
        path: "/api/health",
        method: "GET",
        headers: { "x-pumpstation-client": "peer-discovery" },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          try {
            if ((res.statusCode ?? 0) !== 200) return finish(null);
            const data = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { ok?: boolean; version?: string };
            if (!data.ok || typeof data.version !== "string" || !fingerprint) return finish(null);
            finish({
              origin: origin.origin,
              ip: host,
              port,
              version: data.version.slice(0, 40),
              fingerprint,
            });
          } catch {
            finish(null);
          }
        });
      },
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy();
      finish(null);
    });
    req.on("error", () => finish(null));
    req.end();
  });
}

export async function resolveAndProbePeer(rawAddress: string, defaultHttpsPort = 3443): Promise<ProbedPeer | null> {
  const trimmed = rawAddress.trim();
  if (!trimmed) return null;
  const candidates: URL[] = [];
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(trimmed)) {
    const withDefaultPort = parseConfiguredPeerAddress(`${trimmed}:${defaultHttpsPort}`);
    if (withDefaultPort) candidates.push(withDefaultPort);
    const bare = parseConfiguredPeerAddress(trimmed);
    if (bare) candidates.push(bare);
  } else {
    const parsed = parseConfiguredPeerAddress(trimmed);
    if (parsed) candidates.push(parsed);
  }

  for (const candidate of candidates) {
    const probed = await probeLanPeer(candidate, 2500);
    if (probed) return probed;
  }
  return null;
}

export async function discoverLanPeers(ports: number[] = [3443, 443]): Promise<ProbedPeer[]> {
  const localIps = getLocalLanIps();
  const selfSet = new Set(localIps);
  const targets: URL[] = [];
  const seenTargets = new Set<string>();

  for (const localIp of localIps) {
    const prefix = localIp.split(".").slice(0, 3).join(".");
    for (const port of ports) {
      for (let host = 1; host <= 254; host += 1) {
        const ip = `${prefix}.${host}`;
        if (selfSet.has(ip)) continue;
        const origin = port === 443 ? `https://${ip}` : `https://${ip}:${port}`;
        if (seenTargets.has(origin)) continue;
        seenTargets.add(origin);
        const url = parsePrivateHttpsOrigin(origin);
        if (url) targets.push(url);
      }
    }
  }

  const found: ProbedPeer[] = [];
  const concurrency = 64;
  let index = 0;

  async function worker() {
    while (index < targets.length) {
      const current = targets[index];
      index += 1;
      const result = await probeLanPeer(current, 800);
      if (result) found.push(result);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, targets.length)) }, () => worker()));
  return found;
}

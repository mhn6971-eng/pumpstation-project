/**
 * پروکسی داخلی HTTPS روی شبکهٔ محلی ایستگاه (بدون نیاز به Caddy/nginx جداگانه).
 *
 * - روی 0.0.0.0:$HTTPS_PORT با گواهی TLS محلی گوش می‌دهد.
 * - درخواست‌ها را فقط به http://127.0.0.1:$TARGET_PORT می‌فرستد.
 * - هدرهای X-Forwarded-* جعلی را پاک کرده و IP واقعی کلاینت را می‌گذارد.
 */
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";

const certFile = process.env.TLS_CERT_FILE?.trim() || "";
const keyFile = process.env.TLS_KEY_FILE?.trim() || "";
const targetPort = Number(process.env.TARGET_PORT || process.env.PORT || 3000);
const httpsPort = Number(process.env.HTTPS_PORT || 3443);
const listenHost = process.env.HTTPS_BIND?.trim() || "0.0.0.0";

if (!certFile || !keyFile) {
  console.error("[lan-tls] TLS_CERT_FILE و TLS_KEY_FILE مشخص نشده‌اند.");
  process.exit(1);
}
if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
  console.error(`[lan-tls] پورت مقصد نامعتبر است: ${targetPort}`);
  process.exit(1);
}
if (!Number.isInteger(httpsPort) || httpsPort < 1 || httpsPort > 65535) {
  console.error(`[lan-tls] پورت HTTPS نامعتبر است: ${httpsPort}`);
  process.exit(1);
}

const tlsOptions = {
  cert: readFileSync(certFile),
  key: readFileSync(keyFile),
};

function normalizeClientIp(remoteAddress) {
  const raw = String(remoteAddress || "").trim();
  if (raw.startsWith("::ffff:")) return raw.slice(7);
  if (raw === "::1") return "127.0.0.1";
  return raw || "127.0.0.1";
}

const server = https.createServer(tlsOptions, (req, res) => {
  const clientIp = normalizeClientIp(req.socket?.remoteAddress);
  const headers = { ...req.headers };
  delete headers["x-forwarded-for"];
  delete headers["x-real-ip"];
  delete headers["x-forwarded-host"];
  delete headers["x-forwarded-proto"];
  headers["x-forwarded-for"] = clientIp;
  headers["x-real-ip"] = clientIp;
  headers["x-forwarded-proto"] = "https";
  if (req.headers.host) headers["x-forwarded-host"] = req.headers.host;

  const upstream = http.request(
    {
      hostname: "127.0.0.1",
      port: targetPort,
      path: req.url || "/",
      method: req.method,
      headers,
    },
    (upRes) => {
      res.writeHead(upRes.statusCode || 502, upRes.headers);
      upRes.pipe(res, { end: true });
    },
  );

  upstream.on("error", () => {
    if (!res.headersSent) {
      res.writeHead(502, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: "سرور داخلی در حال راه‌اندازی است" }));
    } else {
      res.destroy();
    }
  });

  req.pipe(upstream, { end: true });
});

server.on("clientError", (_err, socket) => {
  if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
});

server.listen(httpsPort, listenHost, () => {
  console.log(`[lan-tls] HTTPS proxy listening on https://${listenHost}:${httpsPort} -> http://127.0.0.1:${targetPort}`);
});

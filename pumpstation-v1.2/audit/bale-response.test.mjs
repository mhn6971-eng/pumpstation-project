import assert from "node:assert/strict";
import { createServer } from "node:http";
import { botSendDocumentUrl, botSendUrl, sendBotDocument, sendBotText } from "../src/lib/bot.ts";

let answer = JSON.stringify({ ok: true });
const requests = [];
const server = createServer((req, res) => {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
  req.on("end", () => {
    requests.push({ url: new URL(req.url, "http://127.0.0.1"), contentType: req.headers["content-type"] ?? "", body: Buffer.concat(chunks).toString("latin1") });
    res.writeHead(200, { "content-type": "application/json" }); res.end(answer);
  });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
process.env.EITAA_API_BASE = `http://127.0.0.1:${server.address().port}`;
const text = () => sendBotText({ provider: "eitaa", token: "secret-token", chatId: "-100", text: "test" });
const document = () => sendBotDocument({ provider: "eitaa", token: "secret-token", chatId: "-100", filename: "report.html", data: new Uint8Array([1]), caption: "گزارش روزانه" });
try {
  await text();
  await document();
  const fileRequest = requests.at(-1);
  assert.equal(fileRequest.url.pathname, "/secret-token/sendFile");
  assert.equal(fileRequest.url.search, "");
  assert.match(fileRequest.contentType, /^multipart\/form-data; boundary=/i);
  assert.match(fileRequest.body, /name="chat_id"\r\n\r\n-100/);
  assert.ok(fileRequest.body.includes(`name="caption"\r\n\r\n${Buffer.from("گزارش روزانه", "utf8").toString("latin1")}`));
  assert.match(fileRequest.body, /name="file"; filename="report\.html"/);
  assert.match(fileRequest.body, /\r\n\r\n\x01\r\n/);
  process.env.BALE_API_BASE = `http://127.0.0.1:${server.address().port}/bot`;
  assert.equal(botSendUrl("bale", "TOK"), `http://127.0.0.1:${server.address().port}/botTOK/sendMessage`);
  assert.equal(botSendDocumentUrl("bale", "TOK"), `http://127.0.0.1:${server.address().port}/botTOK/sendDocument`);
  await sendBotText({ provider: "bale", token: "bale-token", chatId: "-200", text: "test" });
  await sendBotDocument({ provider: "bale", token: "bale-token", chatId: "-200", filename: "monthly.html", data: new Uint8Array([2]), caption: "گزارش ماهانه" });
  const baleFile = requests.at(-1);
  assert.equal(baleFile.url.pathname, "/botbale-token/sendDocument");
  assert.match(baleFile.contentType, /^multipart\/form-data; boundary=/i);
  assert.match(baleFile.body, /name="document"; filename="monthly\.html"/);
  assert.match(baleFile.body, /name="chat_id"\r\n\r\n-200/);
  assert.ok(baleFile.body.includes(`name="caption"\r\n\r\n${Buffer.from("گزارش ماهانه", "utf8").toString("latin1")}`));
  answer = JSON.stringify({ ok: false, description: "secret-token" });
  for (const send of [text, document]) await assert.rejects(send, (e) => e.message.includes("تأیید نکرد") && !e.message.includes("secret-token"));
  answer = "not json";
  await assert.rejects(text, /قابل بررسی نیست/);
  console.log("PASS: Eitaa and Bale text/document multipart endpoints and safe errors (local mock)");
} finally {
  delete process.env.EITAA_API_BASE;
  delete process.env.BALE_API_BASE;
  await new Promise((resolve) => server.close(resolve));
}

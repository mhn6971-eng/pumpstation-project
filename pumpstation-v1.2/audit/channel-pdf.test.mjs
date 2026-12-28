import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { sendBotDocument } from "../src/lib/bot.ts";
import { renderHtmlToPdf } from "../src/lib/channel-pdf.ts";

const tmp = await mkdtemp(path.join(os.tmpdir(), "pumpstation-pdf-test-"));
try {
  const argsCapture = path.join(tmp, "args.json");
  const fakeBrowser = path.join(tmp, "fake-browser.mjs");
  await writeFile(
    fakeBrowser,
    `#!/usr/bin/env node
import { writeFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const args = process.argv.slice(2);
writeFileSync(${JSON.stringify(argsCapture)}, JSON.stringify(args));
const outArg = args.find((a) => a.startsWith("--print-to-pdf="));
const fileUrl = args.at(-1);
const html = readFileSync(fileURLToPath(fileUrl), "utf8");
if (!html.includes("گزارش آزمون")) process.exit(2);
const pdfPath = outArg.slice("--print-to-pdf=".length);
writeFileSync(pdfPath, "%PDF-1.4\\n1 0 obj<<>>endobj\\n" + "0".repeat(120) + "\\n%%EOF\\n");
`,
    "utf8",
  );
  await chmod(fakeBrowser, 0o755);

  const pdfBytes = await renderHtmlToPdf("<!doctype html><html><body>گزارش آزمون</body></html>", {
    browserPath: fakeBrowser,
  });
  assert(Buffer.from(pdfBytes.subarray(0, 5)).toString("ascii") === "%PDF-", "output starts with %PDF-");
  const captured = JSON.parse(await readFile(argsCapture, "utf8"));
  assert(captured.includes("--headless=new"), "uses --headless=new");
  assert(captured.includes("--no-pdf-header-footer"), "suppresses browser headers/footers");
  assert(captured.some((a) => a.startsWith("--user-data-dir=")), "uses isolated temp user-data-dir");
  assert(captured.some((a) => a.startsWith("--print-to-pdf=")), "passes --print-to-pdf target");

  const realFetch = globalThis.fetch;
  let capturedMime = "";
  let capturedFilename = "";
  globalThis.fetch = async (_url, init) => {
    const form = init.body;
    const doc = form.get("document");
    capturedMime = doc.type;
    capturedFilename = doc.name;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  try {
    await sendBotDocument({
      provider: "bale",
      token: "test-token",
      chatId: "12345",
      filename: "گزارش-1.pdf",
      data: pdfBytes,
      caption: "گزارش روزانه",
    });
    assert.equal(capturedMime, "application/pdf", "Bale document upload uses application/pdf");
    assert.equal(capturedFilename, "گزارش-1.pdf", "Bale document keeps .pdf filename");
  } finally {
    globalThis.fetch = realFetch;
  }

  const reportQueueSource = await readFile(new URL("../src/lib/report-queue.ts", import.meta.url), "utf8");
  assert(reportQueueSource.includes("renderHtmlToPdf"), "report queue converts HTML reports to PDF");
  assert(reportQueueSource.includes('".pdf"'), "report queue builds .pdf filenames");
  assert(reportQueueSource.includes('"application/pdf"'), "report queue sends application/pdf mimeType");
  assert(!reportQueueSource.includes('"text/html"'), "report queue never falls back to sending HTML files");
  assert(!reportQueueSource.includes('.html"'), "report queue builds no .html filenames");
  assert(reportQueueSource.includes("reportFilename"), "report queue builds dated/shifted PDF filenames");
  assert(reportQueueSource.includes("شیفت"), "PDF filename includes the shift label");

  console.log("PASS: Bale channel PDF rendering and MIME upload contract");
} finally {
  await rm(tmp, { recursive: true, force: true });
}

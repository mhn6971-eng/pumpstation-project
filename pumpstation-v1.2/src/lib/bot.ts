/** پیام و فایل گزارش را به ایتا یا بله می‌فرستد؛ پیاده‌سازی وابستگی داخلی ندارد تا mock محلی ممکن باشد. */
export type BotProvider = "eitaa" | "bale";

export function botApiBase(provider: BotProvider): string {
  if (provider === "bale") return (process.env.BALE_API_BASE ?? "https://tapi.bale.ai/bot").replace(/\/$/, "");
  return (process.env.EITAA_API_BASE ?? "https://eitaayar.ir/api").replace(/\/$/, "");
}

export function botSendUrl(provider: BotProvider, token: string): string {
  return provider === "bale"
    ? `${botApiBase(provider)}${token}/sendMessage`
    : `${botApiBase(provider)}/${token}/sendMessage`;
}

/** سقف محافظه‌کارانهٔ حجم فایل ارسالی: ۵۰ مگابایت */
export const BOT_FILE_SIZE_LIMIT = 50 * 1024 * 1024;

async function assertBotSuccess(res: Response, provider: BotProvider): Promise<void> {
  const name = provider === "bale" ? "بله" : "ایتا";
  if (!res.ok) throw new Error(`پاسخ ${res.status}`);
  let body: unknown;
  try { body = await res.json(); } catch { throw new Error(`پاسخ ${name} قابل بررسی نیست؛ ارسال تأیید نشد`); }
  if (!body || typeof body !== "object" || (body as { ok?: unknown }).ok !== true) {
    throw new Error(`${name} ارسال را تأیید نکرد؛ توکن ربات و شناسهٔ مقصد را بررسی کنید`);
  }
}

export function botSendDocumentUrl(provider: BotProvider, token: string): string {
  return provider === "bale"
    ? `${botApiBase(provider)}${token}/sendDocument`
    : `${botApiBase(provider)}/${token}/sendFile`;
}

/** ارسال فایل HTML گزارش با multipart/form-data؛ نام فیلد فایل بر اساس API پیام‌رسان است. */
export async function sendBotDocument(opts: {
  provider: BotProvider;
  token: string;
  chatId: string;
  filename: string;
  data: Uint8Array;
  caption?: string;
  mimeType?: string;
  timeoutMs?: number;
}): Promise<void> {
  if (opts.data.byteLength > BOT_FILE_SIZE_LIMIT) {
    throw new Error(`حجم فایل (${(opts.data.byteLength / 1048576).toFixed(1)}MB) بیش از سقف ۵۰ مگابایت است؛ ارسال نشد`);
  }
  const form = new FormData();
  form.append("chat_id", opts.chatId);
  const fileField = opts.provider === "bale" ? "document" : "file";
  const mimeType = opts.mimeType ?? (opts.filename.toLowerCase().endsWith(".pdf") ? "application/pdf" : "text/html");
  form.append(fileField, new Blob([opts.data as BlobPart], { type: mimeType }), opts.filename);
  if (opts.caption) form.append("caption", opts.caption.slice(0, 900));
  const res = await fetch(botSendDocumentUrl(opts.provider, opts.token), {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(opts.timeoutMs ?? 15000),
  });
  await assertBotSuccess(res, opts.provider);
}

export async function sendBotText(opts: {
  provider: BotProvider;
  token: string;
  chatId: string;
  text: string;
  timeoutMs?: number;
}): Promise<void> {
  const res = await fetch(botSendUrl(opts.provider, opts.token), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: opts.chatId, text: opts.text }),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 15000),
  });
  await assertBotSuccess(res, opts.provider);
}

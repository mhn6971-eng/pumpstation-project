"use client";

import { useEffect, useRef, useState } from "react";

const REQUIRED = ["valueAudits", "processReadings", "dailyTotals", "motorReadings", "motorStateLogs", "motorServices", "meggerTests", "oilChanges", "equipmentReports", "pmRecords", "pmTemplates", "catalogs", "alerts", "activity", "problems", "sendQueue", "reports", "operatorNotes", "motors", "equipment", "channels", "shifts", "settings"];
type Preview = { name: string; size: number; counts: Record<string, number>; missing: string[]; readings: { day: string; tag: string; value: string }[]; reports: { day: string; title: string }[] };
type Result = { ok: boolean; error?: string; hash?: string; checksumVerified?: boolean; safetyName?: string; safetySha256?: string; rows?: number };

export default function BackupInspection() {
  const [file, setFile] = useState<File | null>(null);
  const [checksum, setChecksum] = useState("");
  const [checksumState, setChecksumState] = useState<"none" | "loading" | "valid" | "invalid">("none");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [tested, setTested] = useState<Result | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [safetyFiles, setSafetyFiles] = useState<string[]>([]);
  const [safetyError, setSafetyError] = useState("");
  const selection = useRef(0);
  const checksumSelection = useRef(0);
  const picker = useRef<HTMLInputElement>(null);
  const checksumPicker = useRef<HTMLInputElement>(null);
  async function loadSafety() {
    try { const r = await fetch("/api/backups/safety", { cache: "no-store" }); if (!r.ok) throw new Error(); const data = await r.json() as { files: string[] }; setSafetyFiles(data.files); setSafetyError(""); }
    catch { setSafetyError("فهرست نسخه‌های ایمنی در دسترس نیست."); }
  }
  useEffect(() => {
    const t = window.setTimeout(() => { void loadSafety(); }, 0);
    return () => window.clearTimeout(t);
  }, []);
  async function select(next: File | undefined) {
    const generation = ++selection.current;
    setFile(next ?? null); setPreview(null); setTested(null); setResult(null); setError("");
    if (!next) return;
    if (next.size > 25 * 1024 * 1024) { setError("سقف فایل JSON این بخش ۲۵ مگابایت است؛ فایل اصلی تغییری نکرده است."); return; }
    try {
      const raw: unknown = JSON.parse(await next.text());
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error();
      const data = raw as Record<string, unknown>;
      const missing = REQUIRED.filter((key) => !Array.isArray(data[key]));
      const records = (key: string) => Array.isArray(data[key]) ? (data[key] as unknown[]).filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object" && !Array.isArray(x)).slice(-10).reverse() : [];
      if (generation !== selection.current) return;
      setPreview({ name: next.name, size: next.size, counts: Object.fromEntries(REQUIRED.map((key) => [key, Array.isArray(data[key]) ? (data[key] as unknown[]).length : 0])), missing,
        readings: records("processReadings").map((r) => ({ day: String(r.day ?? ""), tag: String(r.tag ?? ""), value: String(r.value ?? "") })),
        reports: records("reports").map((r) => ({ day: String(r.day ?? ""), title: String(r.title ?? "") })) });
    } catch { if (generation === selection.current) setError("فایل JSON معتبر یا قابل خواندن نیست."); }
  }
  function clearChecksum() {
    checksumSelection.current += 1;
    setChecksum(""); setChecksumState("none"); setTested(null); setError("");
    if (checksumPicker.current) checksumPicker.current.value = "";
  }
  async function selectChecksum(next: File | undefined) {
    const generation = ++checksumSelection.current;
    setTested(null); setResult(null); setError(""); setChecksum("");
    if (!next) { setChecksumState("none"); return; }
    setChecksumState("loading");
    try {
      if (next.size > 1024) throw new Error();
      const value = (await next.text()).trim().split(/\s+/)[0];
      if (!/^[0-9a-f]{64}$/i.test(value)) throw new Error();
      if (generation !== checksumSelection.current) return;
      setChecksum(value); setChecksumState("valid");
    } catch {
      if (generation !== checksumSelection.current) return;
      setChecksumState("invalid");
      setError("فایل چک‌سام قابل خواندن یا معتبر نیست؛ فایل درست را انتخاب یا چک‌سام را حذف کنید.");
    }
  }
  async function run(mode: "test" | "restore") {
    if (!file || checksumState === "loading" || checksumState === "invalid") return;
    if (mode === "restore" && !window.confirm("همهٔ کاربران دیگر باید از برنامه خارج باشند و تا پایان بازیابی هیچ ثبت یا تغییری انجام ندهند. داده‌های فعلی جدول‌های برنامه جایگزین می‌شوند. JSON شامل قرائت‌های آرشیوی و فایل‌های جداگانه نیست. نسخهٔ ایمنی در همان دیسک ساخته می‌شود و مستقل از خرابی دیسک نیست. ادامه می‌دهید؟")) return;
    if (mode === "restore" && !window.confirm("تأیید نهایی: تنها فایل آزموده‌شده بازیابی شود و محدودیت‌های JSON را پذیرفته‌ام.")) return;
    setBusy(true); setError(""); if (mode === "test") { setTested(null); setResult(null); }
    try {
      const response = await fetch("/api/backups/selected", { method: "POST", headers: { "content-type": "application/json", "x-backup-mode": mode, ...(checksum ? { "x-backup-sha256": checksum } : {}), ...(mode === "restore" ? { "x-backup-confirm": "REPLACE", "x-backup-partial": "ACKNOWLEDGED" } : {}) }, body: file });
      const data = await response.json() as Result;
      if (!response.ok || !data.ok) throw new Error(data.error || "عملیات ناموفق بود");
      if (mode === "test") setTested(data); else { setTested(null); setResult(data); await loadSafety(); }
    } catch (e) {
      setTested(null);
      setError(mode === "restore" ? `نتیجهٔ بازیابی را بررسی کنید؛ تا اطمینان از وضعیت، دوباره اجرا نکنید. ${e instanceof Error ? e.message : "ارتباط قطع شد"}` : e instanceof Error ? e.message : "آزمون ناموفق بود");
    } finally { setBusy(false); }
  }
  return <div style={{ margin: "12px 0" }}>
    <h4>انتخاب، آزمون و بازیابی فایل بک‌آپ JSON</h4>
    <div className="row"><button type="button" className="btn" disabled={busy} onClick={() => picker.current?.click()}>جست‌وجو و انتخاب فایل بک‌آپ JSON</button><input ref={picker} type="file" accept=".json,application/json" disabled={busy} aria-label="انتخاب فایل بک‌آپ JSON" onChange={(e) => void select(e.target.files?.[0])} />
      <label className="small">فایل چک‌سام اختیاری (.sha256): <input ref={checksumPicker} type="file" accept=".sha256,.txt" disabled={busy} aria-label="انتخاب فایل چک‌سام" onChange={(e) => void selectChecksum(e.target.files?.[0])} /></label>
      {checksumState !== "none" && <button type="button" className="btn tiny" disabled={busy} onClick={clearChecksum}>حذف چک‌سام انتخاب‌شده</button>}</div>
    <p className="tiny muted">{checksumState === "loading" ? "در حال خواندن چک‌سام؛ لطفاً صبر کنید." : checksumState === "valid" ? "چک‌سام انتخاب شده است؛ تطبیق آن هنگام آزمون بررسی می‌شود." : checksumState === "invalid" ? "چک‌سام نامعتبر است؛ تا انتخاب چک‌سام معتبر یا حذف صریح آن، آزمون و بازیابی غیرفعال‌اند." : "چک‌سام انتخاب نشده است؛ بدون آن صحت محتوا از مرجع مستقل بررسی نمی‌شود."}</p>
    <p className="tiny muted">فقط بک‌آپ JSON سازگار این برنامه، حداکثر ۲۵ مگابایت. فایل انتخابی در آزمون و بازیابی به سرور همین برنامه ارسال می‌شود؛ در شبکهٔ بدون رمزگذاری، اطلاعات قابل شنود است. ZIP و پوشه پشتیبانی نمی‌شوند.</p>
    {error && <div className="note warn-note" role="alert">{error}</div>}
    <div className="small"><b>نسخه‌های ایمنی محلی (حداکثر ۱۰۰ مورد):</b> {safetyError || (!safetyFiles.length ? "موردی نمایش داده نشده است." : "")}
      {safetyFiles.map((name) => <div key={name}><a href={`/api/backups/safety?name=${encodeURIComponent(name)}`}>{name}</a> — <a href={`/api/backups/safety?name=${encodeURIComponent(name)}&sha=1`}>چک‌سام</a></div>)}
    </div>
    {preview && <div className="note"><b>{preview.name}</b> — {(preview.size / 1024 / 1024).toFixed(2)} MB
      {preview.missing.length ? <p>جدول‌های ناموجود: {preview.missing.join("، ")}؛ قابل بازیابی نیست.</p> : <p>ساختار اولیه شناسایی شد. برای بررسی واقعی، دکمهٔ آزمون را بزنید.</p>}
      <p>تعداد: قرائت فرآیندی {preview.counts.processReadings}، گزارش {preview.counts.reports}، سرویس موتور {preview.counts.motorServices}، هشدار {preview.counts.alerts}</p>
      {preview.readings.length > 0 && <div><b>نمونهٔ ردیف‌های قرائت:</b>{preview.readings.map((r, i) => <div key={i} dir="auto">{r.day} — {r.tag}: {r.value}</div>)}</div>}
      {preview.reports.length > 0 && <div><b>نمونهٔ گزارش‌ها:</b>{preview.reports.map((r, i) => <div key={i} dir="auto">{r.day} — {r.title}</div>)}</div>}
      <p>JSON قرائت‌های آرشیوی، PDFهای جداگانه و فایل‌های گزارش را شامل نمی‌شود. PIN و رازهای محلی مقصد جایگزین نمی‌شوند. از فایل محرمانه محافظت کنید.</p>
      <div className="row"><button type="button" className="btn primary" disabled={busy || checksumState === "loading" || checksumState === "invalid" || Boolean(preview.missing.length)} onClick={() => void run("test")}>آزمون فایل</button>
      <button type="button" className="btn danger" disabled={busy || checksumState === "loading" || checksumState === "invalid" || !tested} onClick={() => void run("restore")}>بازیابی فایل آزموده‌شده</button></div>
      {busy && <p>عملیات در حال انجام است؛ پنجره را نبندید.</p>}
      {tested && <p>آزمون درج در پایگاه‌دادهٔ موقت و شمارش ردیف‌ها موفق بود. {tested.checksumVerified ? "چک‌سام انتخابی مطابقت داشت." : "چک‌سام مستقل ارائه نشده؛ اصالت و کامل‌بودن فایل تأیید نشده است."} نتیجه تا ۱۰ دقیقه برای همین نشست معتبر است.</p>}
      {result && <p>بازیابی انجام شد؛ {result.rows} ردیف. نسخهٔ ایمنی جدول‌های جایگزین‌شده: <a href={`/api/backups/safety?name=${encodeURIComponent(result.safetyName ?? "")}`}>{result.safetyName}</a> (<a href={`/api/backups/safety?name=${encodeURIComponent(result.safetyName ?? "")}&sha=1`}>دانلود چک‌سام</a>). آن را در حافظه‌ای مستقل و امن نگهداری کنید؛ حاوی اطلاعات محرمانه است. فایل‌های جانبی در این نسخهٔ ایمنی نیستند و در عملیات تغییر نمی‌کنند. صفحه را تازه کنید.</p>}
    </div>}
  </div>;
}

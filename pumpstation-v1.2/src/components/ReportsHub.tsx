"use client";

import { useEffect, useMemo, useState } from "react";
import { useApp } from "./context";
import JalaliDatePicker from "./JalaliDatePicker";
import { Icon, Panel } from "./ui";
import { addDaysToDay, faDigits, operationalDay } from "@/lib/jalali";
import { EQUIPMENT_SEED } from "@/lib/domain";
import { formatMotorHoursCompact } from "@/lib/motor-hours";
import { formatReportNumber } from "@/lib/report-number";
import PrintHeader from "./PrintHeader";

const displayReportTitle = (title: string) => title.replace(/M-(0[1-8])\b/g, "P-$1");

const KINDS: { key: string; label: string; desc: string; creatable: boolean }[] = [
  { key: "daily", label: "پایش روزانه", desc: "پارامترهای فرآیندی، موتورهای روشن، گزارش دستی و امضاها", creatable: true },
  { key: "handover", label: "تحویل شیفت (یک کلیک)", desc: "خلاصهٔ کامل وضعیت پمپ‌ها، هشدارهای باز، گزارش شیفت و آخرین پیام‌های دو اتاق برای تحویل شیفت", creatable: true },
  { key: "monthly_operations", label: "گزارش ماهانه بهره‌برداری", desc: "جمع ماهانهٔ کارکرد پمپ‌های اصلی و دبی کل از برنامه؛ اعداد کمپرسورها و دیزل‌ژنراتورها به‌صورت دستی", creatable: false },
  { key: "motor_hours", label: "کارکرد ماهانهٔ موتورها", desc: "گزارش روزانه از یکم تا آخر ماه و توتال ماهانهٔ هر موتور", creatable: false },
  { key: "monthly_totals", label: "توتال ماهانهٔ دبی", desc: "جدول روزهای ماه و جمع کل دبی (m³)", creatable: false },
  { key: "aux", label: "تجهیزات جانبی", desc: "وضعیت و توضیحات سرویس تجهیزات جانبی و ایمنی", creatable: true },
  { key: "motor_service", label: "سرویس موتور اصلی", desc: "ذغال‌ها، ساعت HMI، انجام‌دهندگان", creatable: false },
  { key: "motor_state", label: "تغییر وضعیت سرویس موتور", desc: "ثبت شروع/پایان وضعیت سرویس هر یک از ۸ موتور اصلی", creatable: false },
  { key: "megger", label: "تست مگر", desc: "مقاومت عایقی استاتور/رتور، دما، PI", creatable: false },
  { key: "oil", label: "تعویض روغن پمپ", desc: "تاریخ، ساعت کارکرد، یادداشت", creatable: false },
  { key: "pm", label: "نگهداشت / PM", desc: "چک‌لیست PM هر تجهیز", creatable: false },
  { key: "registry", label: "لیست تجهیزات", desc: "گزارش تکی، دسته‌ای یا کلی رجیستری", creatable: true },
  { key: "repair_request", label: "فرم تعمیرات", desc: "ثبت بخش درخواست تعمیرات؛ شرح تعمیرات برای تکمیل دستی خالی می‌ماند", creatable: false },
  { key: "trend", label: "روند پارامتر", desc: "نمودار و جدول روند هر پارامتر در بازهٔ دلخواه — از دکمهٔ نمودار هر پارامتر ساخته می‌شود", creatable: false },
];

type FolderReport = { id: number; kind: string; title: string; day: string; operators: string; createdAt: string; folderName: string; fileReady: boolean; repairStatus?: "open" | "closed" };
function ReportFoldersPanel({ onBack }: { onBack: () => void }) {
  const { act, busy } = useApp();
  const [kind, setKind] = useState("");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<FolderReport[]>([]);
  const [nextBefore, setNextBefore] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true); setError(""); setRows([]); setNextBefore(null);
      try {
        const params = new URLSearchParams({ limit: "80" });
        if (kind) params.set("kind", kind);
        if (q.trim()) params.set("q", q.trim());
        const response = await fetch(`/api/report-files?${params}`, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("خواندن پوشهٔ گزارش‌ها ناموفق بود");
        const page = await response.json() as { rows: FolderReport[]; nextBefore: number | null };
        if (!controller.signal.aborted) { setRows(page.rows); setNextBefore(page.nextBefore); }
      } catch { if (!controller.signal.aborted) setError("پوشهٔ گزارش‌ها در دسترس نیست؛ اتصال و فضای دیسک را بررسی کنید."); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }, 150);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [kind, q, revision]);
  async function more() {
    if (!nextBefore || loading) return;
    setLoading(true); setError("");
    try {
      const params = new URLSearchParams({ limit: "80", before: String(nextBefore) });
      if (kind) params.set("kind", kind);
      if (q.trim()) params.set("q", q.trim());
      const response = await fetch(`/api/report-files?${params}`, { cache: "no-store" });
      if (!response.ok) throw new Error();
      const page = await response.json() as { rows: FolderReport[]; nextBefore: number | null };
      setRows((old) => [...old, ...page.rows]); setNextBefore(page.nextBefore);
    } catch { setError("گرفتن صفحهٔ بعد ناموفق بود."); }
    finally { setLoading(false); }
  }
  return <Panel title="پوشهٔ گزارش‌ها" icon="file" hint="هر گزارش در پوشهٔ جدا ذخیره می‌شود؛ از همین‌جا باز یا ارسال کنید" actions={<button type="button" className="btn tiny" onClick={onBack}>بازگشت به مرکز گزارش‌ها</button>}>
    <div className="toolbar" style={{ marginBottom: 10 }}>
      <select className="input" style={{ width: 220 }} value={kind} onChange={(e) => setKind(e.target.value)}><option value="">همهٔ دسته‌ها</option>{KINDS.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select>
      <input className="input" style={{ maxWidth: 300 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="جستجو در عنوان گزارش…" />
      <button type="button" className="btn tiny" onClick={() => setRevision((x) => x + 1)}>تازه‌سازی</button>
    </div>
    {error && <div className="note warn-note" role="alert">{error}</div>}
    {loading && <div className="small muted">در حال خواندن فهرست…</div>}
    {!loading && rows.length === 0 && !error && <div className="empty">گزارشی در این جستجو پیدا نشد.</div>}
    {rows.length > 0 && <div className="table-wrap"><table className="data"><thead><tr><th>شماره</th><th>نام پوشه</th><th>دسته</th><th>تاریخ</th><th>عنوان</th><th>عملیات</th></tr></thead><tbody>{rows.map((r) => <tr key={r.id}><td className="mono">{formatReportNumber(r.id, r.day)}</td><td className="small">{r.folderName || "پوشه هنوز ساخته نشده"}</td><td>{KINDS.find((x) => x.key === r.kind)?.label ?? r.kind}</td><td className="mono">{r.day}</td><td>{displayReportTitle(r.title)}</td><td><div className="row"><button type="button" className="btn tiny primary" onClick={() => window.open(`/api/report-files/${r.id}`, "_blank", "noopener,noreferrer")}>بازکردن گزارش</button><button type="button" className="btn tiny" disabled={busy} onClick={() => void act("report.send", { reportId: r.id })}>ارسال فایل گزارش</button></div></td></tr>)}</tbody></table></div>}
    {nextBefore !== null && <button type="button" className="btn" disabled={loading} onClick={more} style={{ marginTop: 10 }}>گزارش‌های قدیمی‌تر</button>}
    <div className="note small" style={{ marginTop: 10 }}>فایل‌های گزارش روی رایانهٔ سرور در پوشهٔ داده نگه‌داری می‌شوند؛ این صفحه دسترسی وب امن می‌دهد و مسیر فیزیکی ویندوز را افشا نمی‌کند.</div>
  </Panel>;
}

function RepairFormsPanel({ onBack }: { onBack: () => void }) {
  const { state, act, busy } = useApp();
  const op = operationalDay();
  const [label, setLabel] = useState("");
  const [equipmentTag, setEquipmentTag] = useState("");
  const [requestDate, setRequestDate] = useState(op.day);
  const [requesterName, setRequesterName] = useState("");
  const [requestDescription, setRequestDescription] = useState("");
  const [categories, setCategories] = useState<string[]>([]);
  const [otherCategory, setOtherCategory] = useState("");
  const [repairStatus, setRepairStatus] = useState<"open" | "closed">("open");
  const [statusFilter, setStatusFilter] = useState<"" | "open" | "closed">("");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<FolderReport[]>([]);
  const [nextBefore, setNextBefore] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true); setError(""); setRows([]); setNextBefore(null);
      try {
        const params = new URLSearchParams({ kind: "repair_request", limit: "80" });
        if (q.trim()) params.set("q", q.trim());
        if (statusFilter) params.set("status", statusFilter);
        const response = await fetch(`/api/report-files?${params}`, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const page = await response.json() as { rows: FolderReport[]; nextBefore: number | null };
        if (!controller.signal.aborted) { setRows(page.rows); setNextBefore(page.nextBefore); }
      } catch { if (!controller.signal.aborted) setError("خواندن فرم‌های ذخیره‌شده ناموفق بود."); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }, 120);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [q, statusFilter, revision]);
  const toggleCategory = (key: string) => setCategories((old) => old.includes(key) ? old.filter((x) => x !== key) : [...old, key]);
  async function save() {
    const id = await act("report.create", { kind: "repair_request", label, equipmentTag, requestDate, requesterName, requestDescription, categories, otherCategory, status: repairStatus });
    if (typeof id === "number") {
      setRevision((x) => x + 1);
      window.open(`/report/${id}`, "_blank", "noopener,noreferrer");
    }
  }
  async function toggleRepairStatus(row: FolderReport) {
    const nextStatus = row.repairStatus === "closed" ? "open" : "closed";
    const ok = await act("repair.status", { reportId: row.id, status: nextStatus });
    if (ok) setRevision((x) => x + 1);
  }
  async function more() {
    if (!nextBefore || loading) return;
    setLoading(true); setError("");
    try {
      const params = new URLSearchParams({ kind: "repair_request", limit: "80", before: String(nextBefore) });
      if (q.trim()) params.set("q", q.trim());
      if (statusFilter) params.set("status", statusFilter);
      const response = await fetch(`/api/report-files?${params}`, { cache: "no-store" });
      if (!response.ok) throw new Error();
      const page = await response.json() as { rows: FolderReport[]; nextBefore: number | null };
      setRows((old) => [...old, ...page.rows]); setNextBefore(page.nextBefore);
    } catch { setError("گرفتن فرم‌های قدیمی‌تر ناموفق بود."); }
    finally { setLoading(false); }
  }
  return <Panel title="فرم تعمیرات و خدمات فنی" icon="wrench" hint="فقط بخش درخواست‌کننده در سامانه ثبت می‌شود؛ شرح تعمیرات برای نوشتن با خودکار خالی است" actions={<button type="button" className="btn tiny" onClick={onBack}>بازگشت به گزارش‌ها</button>}>
    <div className="repair-form-editor">
      <div className="toolbar">
        <label>عنوان فرم (نام دلخواه) <b>*</b><input className="input" maxLength={100} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="مثلاً موتور، پمپ ۲ یا تابلو برق" /></label>
        <label>تجهیز مرتبط <select className="input" value={equipmentTag} onChange={(e) => setEquipmentTag(e.target.value)}><option value="">انتخاب تجهیز از فهرست…</option>{EQUIPMENT_SEED.map((item) => <option key={item.tag} value={item.tag}>{item.tag.replace(/M-(0[1-8])\b/g, "P-$1")} — {item.name}</option>)}</select></label>
        <JalaliDatePicker label="تاریخ درخواست (شمسی)" value={requestDate} onChange={setRequestDate} max={state.now.day} />
        <label>نام درخواست‌کننده <b>*</b><input className="input" maxLength={100} value={requesterName} onChange={(e) => setRequesterName(e.target.value)} placeholder="نام و نام خانوادگی" /></label>
        <label>وضعیت پیگیری تعمیرات
          <select className="input" value={repairStatus} onChange={(e) => setRepairStatus(e.target.value === "closed" ? "closed" : "open")}>
            <option value="open">باز — هنوز انجام نشده</option>
            <option value="closed">بسته — انجام شد</option>
          </select>
        </label>
      </div>
      <fieldset className="repair-category-picker"><legend>بخش موردنیاز تعمیرات <b>*</b></legend>{[["mechanical", "مکانیک"], ["electrical", "برق"], ["services", "خدمات"], ["other", "سایر"]].map(([key, title]) => <label key={key}><input type="checkbox" checked={categories.includes(key)} onChange={() => toggleCategory(key)} />{title}</label>)}</fieldset>
      {categories.includes("other") && <label className="repair-other">شرح گزینهٔ سایر<input className="input" maxLength={120} value={otherCategory} onChange={(e) => setOtherCategory(e.target.value)} /></label>}
      <label className="repair-description-input">شرح درخواست تعمیرات <b>*</b><textarea className="input" rows={5} maxLength={2000} value={requestDescription} onChange={(e) => setRequestDescription(e.target.value)} placeholder="شرح خرابی یا نیاز تعمیراتی را بنویسید؛ قسمت شرح تعمیراتِ واحد تعمیرات در فرم چاپی خالی می‌ماند." /></label>
      <div className="note">واحد درخواست‌کننده در فرم «ایستگاه پمپاژ زیرزمینی» است. عنوان دلخواه برای تشخیص فرم در فهرست ذخیره می‌شود. وضعیت «باز» یا «بسته (انجام شد)» را می‌توان هنگام ثبت یا بعداً در فهرست تغییر داد. شرح تعمیرات و امضای واحد تعمیرات در برنامه وارد نمی‌شود.</div>
      <div className="row" style={{ justifyContent: "flex-end", marginTop: 10 }}><button type="button" className="btn primary" disabled={busy || !label.trim() || !equipmentTag || !requesterName.trim() || !requestDescription.trim() || !categories.length || (categories.includes("other") && !otherCategory.trim())} onClick={() => void save()}><Icon name="save" size={14} /> ذخیره و بازکردن فرم چاپی A5</button></div>
    </div>
    <div className="repair-forms-list">
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
        <h3 style={{ margin: 0 }}>فرم‌های ذخیره‌شده</h3>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <select className="input" style={{ width: 175 }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value === "open" || e.target.value === "closed" ? e.target.value : "")}>
            <option value="">همه وضعیت‌ها</option>
            <option value="open">فقط باز (انجام نشده)</option>
            <option value="closed">فقط بسته (انجام شد)</option>
          </select>
          <input className="input" style={{ maxWidth: 260 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="جست‌وجو با نامی که ذخیره کرده‌اید…" />
        </div>
      </div>
      {error && <div className="note warn-note" role="alert">{error}</div>}
      {loading && <div className="small muted">در حال بارگذاری…</div>}
      {!loading && !rows.length && !error && <div className="empty">فرمی با این فیلتر پیدا نشد.</div>}
      {rows.length > 0 && <div className="table-wrap"><table className="data"><thead><tr><th>نام ذخیره‌شده</th><th>تاریخ درخواست</th><th>شماره</th><th>وضعیت تعمیرات</th><th>عملیات</th></tr></thead><tbody>{rows.map((row) => {
        const closed = row.repairStatus === "closed";
        return <tr key={row.id}>
          <td>{displayReportTitle(row.title.replace(/^فرم تعمیرات — /, ""))}</td>
          <td className="mono">{row.day}</td>
          <td className="mono">{formatReportNumber(row.id, row.day)}</td>
          <td><span className={`chip ${closed ? "live" : "warn"}`}>{closed ? "بسته — انجام شد" : "باز — انجام نشده"}</span></td>
          <td><div className="row"><button type="button" className={`btn tiny ${closed ? "" : "primary"}`} disabled={busy} onClick={() => void toggleRepairStatus(row)}>{closed ? "بازگشایی" : "انجام شد (بستن)"}</button><button type="button" className="btn tiny" onClick={() => window.open(`/report/${row.id}`, "_blank", "noopener,noreferrer")}>بازکردن / چاپ A5</button><button type="button" className="btn tiny" disabled={busy} onClick={() => void act("report.send", { reportId: row.id })}>ارسال فایل گزارش</button></div></td>
        </tr>;
      })}</tbody></table></div>}
      {nextBefore !== null && <button type="button" className="btn" disabled={loading} onClick={more} style={{ marginTop: 8 }}>فرم‌های قدیمی‌تر</button>}
    </div>
  </Panel>;
}

type MotorHoursPayload = {
  month: string;
  note: string;
  stationTotalHours?: number;
  monthly: { tag: string; pumpTag: string; hours: number | null; complete: boolean; knownDays: number; elapsedDays?: number; monthDays: number }[];
  daily: {
    day: string;
    future?: boolean;
    totalHours?: number | null;
    motors: { tag: string; pumpTag: string; hours: number | null; complete: boolean; partial: boolean; future?: boolean }[];
  }[];
};

function MotorHoursReportPanel() {
  const { state, act, busy } = useApp();
  const [month, setMonth] = useState(state.now.day.slice(0, 7));
  const [data, setData] = useState<MotorHoursPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function load() {
    setLoading(true); setError("");
    try {
      const response = await fetch(`/api/motor-hours?month=${encodeURIComponent(month)}`, { cache: "no-store", signal: AbortSignal.timeout(15000) });
      const payload = await response.json() as MotorHoursPayload & { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "خواندن گزارش کارکرد ناموفق بود");
      setData(payload);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "خواندن گزارش کارکرد ناموفق بود"); }
    finally { setLoading(false); }
  }
  useEffect(() => {
    let alive = true;
    const timer = window.setTimeout(() => {
      if (!alive) return;
      setLoading(true); setError("");
      fetch(`/api/motor-hours?month=${encodeURIComponent(month)}`, { cache: "no-store", signal: AbortSignal.timeout(15000) })
        .then(async (response) => {
          const payload = await response.json() as MotorHoursPayload & { error?: string };
          if (!response.ok) throw new Error(payload.error ?? "خواندن گزارش کارکرد ناموفق بود");
          if (alive) setData(payload);
        })
        .catch((cause) => { if (alive) setError(cause instanceof Error ? cause.message : "خواندن گزارش کارکرد ناموفق بود"); })
        .finally(() => { if (alive) setLoading(false); });
    }, 0);
    return () => { alive = false; window.clearTimeout(timer); };
    // فقط بارگذاری اولیه هنگام باز شدن تب گزارش ساعات موتور
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const stationTotal = data?.stationTotalHours ?? (data?.monthly.reduce((sum, item) => sum + (item.hours ?? 0), 0) ?? 0);
  const [yearPart, monthPart] = (data?.month ?? month).split("/");
  return <div className={data ? "motor-hours-report" : undefined}>
    <div className="motor-hours-print-head">
      <PrintHeader
        reportNumber={`ساعات-${faDigits(monthPart ?? "01")} / ${faDigits(yearPart ?? "1405")} / پمپاژ`}
        reportDate={faDigits(state.now.day)}
        recipient="مدیریت محترم بهره‌برداری و نگهداری"
        subject={`گزارش کارکرد روزانه و توتال ماهانهٔ موتورهای اصلی (${faDigits(data?.month ?? month)})`}
      />
    </div>
    <Panel title="گزارش کارکرد روزانه و ماهانهٔ موتورهای اصلی" icon="clock" hint="کارکرد روزانه از یکم تا آخر ماه و جمع کل (توتال) هر موتور در ماه">
    <div className="toolbar no-print" style={{ marginBottom: 10 }}>
      <label className="small muted" htmlFor="motor-hours-month">ماه شمسی:</label>
      <JalaliDatePicker id="motor-hours-month" label="ماه شمسی" mode="month" value={month} onChange={setMonth} max={state.now.day} />
      <button type="button" className="btn tiny primary" disabled={loading} onClick={() => void load()}>{loading ? "در حال محاسبه…" : "نمایش گزارش"}</button>
      {data && <button type="button" className="btn tiny" onClick={() => window.print()}>چاپ گزارش</button>}
      <button type="button" className="btn tiny" disabled={busy || loading} onClick={() => void act("report.send", { kind: "motor_hours", month })}>ارسال فایل گزارش</button>
    </div>
    {error && <div className="note warn-note" role="alert">{error}</div>}
    {loading && <div className="empty">در حال محاسبهٔ ساعات از لاگ وضعیت موتورها…</div>}
    {data && !loading && <>
      <div className="note no-print" style={{ marginBottom: 10 }}>{data.note}</div>
      <h4>توتال کارکرد ماهانهٔ موتورها — {data.month}</h4>
      <div className="table-wrap" style={{ marginBottom: 14 }}>
        <table className="data">
          <thead><tr><th>پمپ</th><th>موتور</th><th>توتال کارکرد در ماه (ساعت)</th><th>میانگین روزانه</th><th>بازهٔ محاسبه</th></tr></thead>
          <tbody>
            {data.monthly.map((item) => {
              const elapsed = item.elapsedDays ?? item.knownDays;
              const avg = elapsed > 0 && item.hours !== null ? item.hours / elapsed : 0;
              return (
                <tr key={item.tag}>
                  <td className="mono">{item.pumpTag}</td>
                  <td className="mono">{item.tag}</td>
                  <td className="mono" style={{ fontWeight: 700 }} dir="ltr">{item.hours === null ? "0h" : formatMotorHoursCompact(item.hours)}</td>
                  <td className="mono" dir="ltr">{formatMotorHoursCompact(avg)}</td>
                  <td>{elapsed} از {item.monthDays} روز</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th colSpan={2}>جمع کل (توتال ایستگاه در ماه)</th>
              <td className="mono" style={{ fontWeight: 800 }} dir="ltr">{formatMotorHoursCompact(stationTotal)}</td>
              <td colSpan={2} className="small">{stationTotal.toFixed(2)} ساعت در مجموع ۸ موتور</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <h4>کارکرد روزانه از یکم تا آخر ماه — {data.month}</h4>
      <div className="table-wrap" style={{ maxHeight: 520 }}>
        <table className="data">
          <thead>
            <tr>
              <th>تاریخ</th>
              {data.daily[0]?.motors.map((motor) => <th key={motor.tag}>{motor.pumpTag}</th>)}
              <th>توتال روز</th>
            </tr>
          </thead>
          <tbody>
            {data.daily.map((row) => (
              <tr key={row.day}>
                <td className="mono">{row.day}</td>
                {row.motors.map((motor) => (
                  <td key={motor.tag} className="mono" dir="ltr">
                    {motor.future || motor.hours === null
                      ? "—"
                      : `${formatMotorHoursCompact(motor.hours)}${motor.partial ? " *" : ""}`}
                  </td>
                ))}
                <td className="mono" style={{ fontWeight: 700 }} dir="ltr">
                  {row.future || row.totalHours === null || row.totalHours === undefined ? "—" : formatMotorHoursCompact(row.totalHours)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th>توتال ماه</th>
              {data.monthly.map((item) => (
                <td key={item.tag} className="mono" style={{ fontWeight: 800 }} dir="ltr">
                  {item.hours === null ? "0h" : formatMotorHoursCompact(item.hours)}
                </td>
              ))}
              <td className="mono" style={{ fontWeight: 800 }} dir="ltr">{formatMotorHoursCompact(stationTotal)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="small muted" style={{ marginTop: 6 }}>* کارکرد روز جاری تا این لحظه محاسبه شده است؛ روزهای آیندهٔ ماه با «—» نمایش داده می‌شوند.</div>
    </>}
  </Panel></div>;
}


function MonthlyOperationsPanel({ onBack }: { onBack: () => void }) {
  const { state, act, busy } = useApp();
  const [month, setMonth] = useState(state.now.day.slice(0, 7));
  const [pumpHours, setPumpHours] = useState<MotorHoursPayload["monthly"] | null>(null);
  const [monthlyFlow, setMonthlyFlow] = useState<number | null>(null);
  const [compressor1, setCompressor1] = useState("");
  const [compressor2, setCompressor2] = useState("");
  const [dieselVentilation, setDieselVentilation] = useState("");
  const [dieselTunnel, setDieselTunnel] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    const [year, monthNumber] = month.split("/").map(Number);
    const timer = window.setTimeout(() => {
      if (!alive) return;
      setLoading(true); setError(""); setPumpHours(null); setMonthlyFlow(null);
      void Promise.all([
        fetch(`/api/motor-hours?month=${encodeURIComponent(month)}`, { cache: "no-store" }).then(async (r) => { const d = await r.json() as MotorHoursPayload & { error?: string }; if (!r.ok) throw new Error(d.error ?? "محاسبهٔ کارکرد پمپ‌ها ناموفق بود"); return d; }),
        fetch(`/api/totals?year=${year}&month=${monthNumber}`, { cache: "no-store" }).then(async (r) => { const d = await r.json() as { data?: { sum?: number; count?: number }; error?: string }; if (!r.ok) throw new Error(d.error ?? "محاسبهٔ دبی ماهانه ناموفق بود"); return d; }),
      ]).then(([motors, totals]) => {
        if (alive) { setPumpHours(motors.monthly); setMonthlyFlow((totals.data?.count ?? 0) > 0 && typeof totals.data?.sum === "number" ? totals.data.sum : null); }
      }).catch((cause) => { if (alive) setError(cause instanceof Error ? cause.message : "گرفتن جمع ماهانه ناموفق بود"); })
        .finally(() => { if (alive) setLoading(false); });
    }, 0);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [month]);

  async function save(send = false) {
    if (!pumpHours) return;
    const payload = {
      kind: "monthly_operations", month, monthlyFlow,
      pumpHours: pumpHours.map((item) => ({ pumpTag: item.pumpTag, motorTag: item.tag, hours: item.hours, complete: item.complete, knownDays: item.knownDays, monthDays: item.monthDays })),
      equipment: { compressor1, compressor2, dieselVentilation, dieselTunnel },
    };
    const id = await act(send ? "report.send" : "report.create", payload);
    if (!send && typeof id === "number") { window.open(`/report/${id}`, "_blank", "noopener,noreferrer"); onBack(); }
    else if (send && id) onBack();
  }

  const manualFields = [
    ["کمپرسور ۱", compressor1, setCompressor1],
    ["کمپرسور ۲", compressor2, setCompressor2],
    ["دیزل سولهٔ تهویه", dieselVentilation, setDieselVentilation],
    ["دیزل داخل تونل", dieselTunnel, setDieselTunnel],
  ] as const;
  return <Panel title="فرم گزارش ماهانهٔ بهره‌برداری" icon="file" hint="کارکرد پمپ‌ها و جمع دبی از داده‌های ثبت‌شدهٔ برنامه گرفته می‌شود؛ برای بقیهٔ تجهیزات عدد ماهانه را وارد کنید" actions={<button type="button" className="btn tiny" onClick={onBack}>بازگشت به گزارش‌ها</button>}>
    <div className="toolbar" style={{ marginBottom: 10 }}><label className="small muted">ماه گزارش:</label><JalaliDatePicker label="ماه گزارش" mode="month" value={month} onChange={setMonth} max={state.now.day} />{loading && <span className="small muted">در حال محاسبهٔ جمع ماهانه…</span>}</div>
    {error && <div className="note warn-note" role="alert">{error}</div>}
    {pumpHours && <>
      <h4>جمع ماهانهٔ پمپ‌های اصلی — بدون ریز روزانه</h4>
      <div className="table-wrap"><table className="data"><thead><tr><th>پمپ</th><th>موتور</th><th>جمع کارکرد ماه (ساعت)</th><th>پوشش محاسبه</th></tr></thead><tbody>{pumpHours.map((item) => <tr key={item.tag}><td className="mono">{item.pumpTag}</td><td className="mono">{item.tag}</td><td className="mono">{item.hours === null ? "نامشخص" : item.hours.toFixed(2)}</td><td>{item.complete ? "کامل" : `${item.knownDays} از ${item.monthDays} روز`}</td></tr>)}</tbody></table></div>
      <div className="note" style={{ margin: "10px 0" }}><b>دبی کل ماهانه:</b> {monthlyFlow === null ? "نامشخص؛ توتال روزانه‌ای برای این ماه ثبت نشده" : `${monthlyFlow.toLocaleString("fa-IR")} m³`} (جمع توتال‌های ثبت‌شدهٔ روزانه در کل ماه)</div>
      <h4>اعداد ماهانهٔ دستی (ساعت)</h4>
      <div className="form-grid">{manualFields.map(([label, value, setter]) => <label className="field" key={label}><span>{label}</span><input className="input" type="number" min="0" step="0.01" value={value} onChange={(e) => setter(e.target.value)} placeholder="عدد ماهانه را وارد کنید" /></label>)}</div>
      <div className="row" style={{ justifyContent: "flex-end", marginTop: 12 }}>
        <button type="button" className="btn" disabled={busy} onClick={() => void save(false)}>ذخیره و نمایش فرم گزارش ماهانه</button>
        <button type="button" className="btn primary" disabled={busy} onClick={() => void save(true)}>ذخیره و ارسال فایل گزارش</button>
      </div>
    </>}
  </Panel>;
}

export default function ReportsHub() {
  const { state, act, busy, isAdmin } = useApp();
  const op = operationalDay();
  const [kind, setKind] = useState("daily");
  const [day, setDay] = useState(op.day);
  const [view, setView] = useState<"center" | "folders" | "repair" | "monthly">("center");
  const [matches, setMatches] = useState<FolderReport[]>([]);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [reportsError, setReportsError] = useState("");
  const [nextReportsBefore, setNextReportsBefore] = useState<number | null>(null);
  const [reportRevision, setReportRevision] = useState(0);
  const kindMeta = KINDS.find((k) => k.key === kind)!;
  const daysWithReports = useMemo(() => Array.from(new Set(state.reports.filter((r) => r.kind === kind).map((r) => r.day))).sort().reverse(), [state.reports, kind]);

  useEffect(() => {
    if (view !== "center") return;
    const controller = new AbortController();
    const params = new URLSearchParams({ kind, limit: "100" });
    if (kind !== "registry" && kind !== "trend" && kind !== "monthly_operations" && kind !== "motor_hours" && kind !== "monthly_totals") params.set("day", day);
    const timer = window.setTimeout(() => {
      if (controller.signal.aborted) return;
      setMatches([]); setNextReportsBefore(null); setReportsLoading(true); setReportsError("");
      void fetch(`/api/report-files?${params}`, { cache: "no-store", signal: controller.signal })
        .then(async (response) => {
          const payload = await response.json() as { rows?: FolderReport[]; nextBefore?: number | null; error?: string };
          if (!response.ok) throw new Error(payload.error ?? "خواندن گزارش‌های این تاریخ ناموفق بود");
          if (!controller.signal.aborted) { setMatches(payload.rows ?? []); setNextReportsBefore(payload.nextBefore ?? null); }
        })
        .catch((error) => { if (!controller.signal.aborted) setReportsError(error instanceof Error ? error.message : "خواندن گزارش‌ها ناموفق بود"); })
        .finally(() => { if (!controller.signal.aborted) setReportsLoading(false); });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [kind, day, view, reportRevision]);

  async function loadOlderReports() {
    if (!nextReportsBefore || reportsLoading) return;
    setReportsLoading(true); setReportsError("");
    try {
      const params = new URLSearchParams({ kind, limit: "100", before: String(nextReportsBefore) });
      if (kind !== "registry" && kind !== "trend" && kind !== "monthly_operations" && kind !== "motor_hours" && kind !== "monthly_totals") params.set("day", day);
      const response = await fetch(`/api/report-files?${params}`, { cache: "no-store" });
      const page = await response.json() as { rows?: FolderReport[]; nextBefore?: number | null; error?: string };
      if (!response.ok) throw new Error(page.error ?? "دریافت گزارش‌های قدیمی‌تر ناموفق بود");
      setMatches((old) => [...old, ...(page.rows ?? [])]); setNextReportsBefore(page.nextBefore ?? null);
    } catch (error) { setReportsError(error instanceof Error ? error.message : "دریافت گزارش‌های قدیمی‌تر ناموفق بود"); }
    finally { setReportsLoading(false); }
  }

  async function create() {
    const id = await act("report.create", { kind, day });
    if (typeof id === "number") { window.open(`/report/${id}`, "_blank"); setReportRevision((value) => value + 1); }
  }

  return (
    <div className="grid reports-hub-grid">
      {view === "folders" ? <ReportFoldersPanel onBack={() => setView("center")} /> : view === "repair" ? <RepairFormsPanel onBack={() => setView("center")} /> : view === "monthly" ? <MonthlyOperationsPanel onBack={() => setView("center")} /> : <Panel title="مرکز گزارش‌ها" icon="file" hint="همهٔ گزارش‌ها بر اساس دسته و تاریخ — نسخه‌های قبلی حذف نمی‌شوند" actions={<><button type="button" className="btn tiny primary" onClick={() => setView("monthly")}><Icon name="file" size={13} /> فرم گزارش ماهانه</button><button type="button" className="btn tiny" onClick={() => setView("repair")}><Icon name="wrench" size={13} /> فرم تعمیرات</button><button type="button" className="btn tiny" onClick={() => setView("folders")}><Icon name="folder" size={13} /> پوشهٔ گزارش‌ها</button></>}>
        <div className="row" style={{ marginBottom: 12 }}>
          {KINDS.map((k) => {
            return <button key={k.key} type="button" className={`btn ${kind === k.key ? "active" : ""}`} onClick={() => setKind(k.key)}>{k.label}</button>;
          })}
        </div>
        <div className="note" style={{ marginBottom: 12 }}>{kindMeta.desc}</div>

        {kind !== "registry" && kind !== "trend" && kind !== "monthly_operations" && kind !== "motor_hours" && kind !== "monthly_totals" && (
          <div className="toolbar" style={{ marginBottom: 12 }}>
            <label className="small muted">تاریخ (شمسی):</label>
            <JalaliDatePicker label="روز گزارش" value={day} onChange={setDay} max={op.day} />
            <button type="button" className="btn tiny" onClick={() => setDay(addDaysToDay(day, -1))}>روز قبل</button>
            <button type="button" className="btn tiny" onClick={() => setDay(op.day)}>امروز</button>
            <button type="button" className="btn tiny" disabled={day >= op.day} onClick={() => setDay(addDaysToDay(day, 1))}>روز بعد</button>
            {daysWithReports.length > 0 && (
              <select className="input" style={{ width: 190 }} value="" onChange={(e) => e.target.value && setDay(e.target.value)}>
                <option value="">روزهای دارای گزارش…</option>
                {daysWithReports.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            )}
          </div>
        )}

        {reportsError && <div className="note warn-note" role="alert">{reportsError}</div>}
        {reportsLoading && <div className="empty">در حال جست‌وجوی همهٔ گزارش‌های ذخیره‌شدهٔ این دسته و تاریخ…</div>}
        {!reportsLoading && !reportsError && matches.length === 0 && (
          <div className="empty" style={{ padding: 28 }}>
            <div style={{ fontSize: 18, fontWeight: 700, color: "var(--red)", marginBottom: 6 }}>گزارشی ثبت نگردیده</div>
            <div className="small muted">برای {kindMeta.label}{kind !== "registry" && kind !== "trend" ? ` در تاریخ ${day}` : ""} گزارشی وجود ندارد.</div>
            {kindMeta.creatable && (
              <div className="row" style={{ justifyContent: "center", marginTop: 12 }}>
                <button type="button" className="btn primary" disabled={busy} onClick={create}>
                  <Icon name="file" size={14} /> ساخت فرم گزارش این تاریخ (داده‌های ثبت‌نشده با «—» و مهر «ثبت نگردیده»)
                </button>
                <button type="button" className="btn" disabled={busy} onClick={() => void act("report.send", { kind, day }).then(() => setReportRevision((value) => value + 1))}>
                  <Icon name="bolt" size={14} /> ارسال فایل گزارش
                </button>
              </div>
            )}
            {!kindMeta.creatable && <div className="small muted" style={{ marginTop: 8 }}>{kind === "repair_request" ? "برای ثبت فرم تازه، دکمهٔ «فرم تعمیرات» بالای مرکز گزارش‌ها را بزنید." : kind === "monthly_operations" ? "برای ساخت فرم این ماه، دکمهٔ «فرم گزارش ماهانه» بالای مرکز گزارش‌ها را بزنید." : "این نوع گزارش هنگام ثبت رکورد (سرویس/مگر/روغن/PM) به‌صورت خودکار ساخته می‌شود."}</div>}
          </div>
        )}
        {matches.length > 0 && <div className="table-wrap">
          <table className="data">
            <thead><tr><th>شماره گزارش</th><th>عنوان</th><th>تاریخ</th><th>شیفت / اپراتورها</th><th>زمان ساخت</th><th>PDF</th></tr></thead>
            <tbody>
              {matches.map((r) => (
                <tr key={r.id}>
                  <td className="mono">{formatReportNumber(r.id, r.day)}</td><td>{displayReportTitle(r.title)}</td><td className="mono">{r.day}</td><td className="small">{r.operators}</td><td className="mono small">{r.createdAt}</td>
                  <td><div className="row"><button type="button" className="btn tiny primary" onClick={() => window.open(`/report/${r.id}`, "_blank")}>مشاهده / چاپ PDF</button><button type="button" className="btn tiny" disabled={busy} onClick={() => void act("report.send", { reportId: r.id })}>ارسال فایل گزارش</button>{isAdmin && <button type="button" className="btn tiny danger" disabled={busy} onClick={async () => { const reason = window.prompt("دلیل حذف این نسخه از فهرست را بنویسید. نسخه و قرائت‌های اصلی حفظ می‌شوند و مدیر می‌تواند آن را بازگرداند:"); if (reason !== null) { await act("report.visibility", { id: r.id, hidden: true, reason }); setReportRevision((value) => value + 1); } }}>حذف از فهرست</button>}</div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>}
        {nextReportsBefore !== null && <button type="button" className="btn" disabled={reportsLoading} onClick={() => void loadOlderReports()} style={{ marginTop: 10 }}>گزارش‌های قدیمی‌تر</button>}
        {kindMeta.creatable && matches.length > 0 && (
          <div className="row" style={{ marginTop: 10, justifyContent: "flex-end" }}>
            <button type="button" className="btn" disabled={busy} onClick={() => void act("report.send", { kind, day }).then(() => setReportRevision((value) => value + 1))}><Icon name="bolt" size={13} /> ارسال نسخهٔ جدید</button>
            <button type="button" className="btn" disabled={busy} onClick={create}><Icon name="plus" size={13} /> ساخت نسخهٔ جدید (اصلاحی) برای این تاریخ</button>
          </div>
        )}
      </Panel>}

      {view === "center" && <MotorHoursReportPanel />}

      {isAdmin && <Panel title="گزارش‌های حذف‌شده از فهرست" icon="file" hint="حذف قابل بازگشت است؛ فقط ۳۰۰ نسخهٔ اخیر نمایش داده می‌شود">
        <div className="note">این کار نسخهٔ گزارش و قرائت‌های اصلی را پاک نمی‌کند؛ فایل‌هایی که قبلاً خروجی یا ارسال شده‌اند هم حذف نمی‌شوند.</div>
        {state.hiddenReports.length === 0 ? <div className="empty">گزارش حذف‌شده‌ای در نسخه‌های اخیر نیست.</div> : <div className="table-wrap"><table className="data"><thead><tr><th>شماره</th><th>عنوان</th><th>تاریخ</th><th>عملیات</th></tr></thead><tbody>{state.hiddenReports.map((r) => <tr key={r.id}><td>{r.id}</td><td>{displayReportTitle(r.title)}</td><td>{r.day}</td><td><button type="button" className="btn tiny" disabled={busy} onClick={() => { if (window.confirm("این نسخه به فهرست گزارش‌ها بازگردد؟")) void act("report.visibility", { id: r.id, hidden: false }); }}>بازگرداندن</button></td></tr>)}</tbody></table></div>}
      </Panel>}

      <Panel title="صف ارسال فایل گزارش" icon="bolt" hint="گزارش هنگام قطعی در صف می‌ماند و سرور با فاصلهٔ افزایشی خودکار تلاش می‌کند">
        {state.queue.length === 0 ? <div className="empty">آیتمی در صف نیست.</div> : (
          <div className="table-wrap"><table className="data"><thead><tr><th>#</th><th>گزارش</th><th>وضعیت</th><th>تلاش</th><th>آخرین خطا</th><th>زمان</th></tr></thead>
            <tbody>{state.queue.map((q) => <tr key={q.id}><td className="mono">{q.id}</td><td className="mono">{q.reportId}</td><td>{q.status === "sent" ? <span className="chip live">ارسال شد</span> : q.status === "canceled" ? <span className="chip muted">لغو</span> : <span className="chip warn">{q.lastError === "در حال تلاش برای ارسال" ? "در حال ارسال" : "در صف ارسال خودکار"}</span>}</td><td className="mono">{q.attempts}</td><td className="small muted">{q.lastError || "—"}</td><td className="mono small">{q.sentAt || q.createdAt}</td></tr>)}</tbody></table></div>
        )}
      </Panel>
    </div>
  );
}

import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { reports } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { ensureSeed } from "@/db/seed";
import PrintBar from "@/components/PrintBar";
import PrintHeader from "@/components/PrintHeader";
import { APP_NAME, MOTOR_POWER_KW, ORG_NAME, pumpTagOf } from "@/lib/domain";
import { faDigits } from "@/lib/jalali";
import { displayMotorHours, displayServiceReason } from "@/lib/hour-format";
import { INSPECTION_ITEMS, parseManualReport, reportLines } from "@/lib/manual-report";
import { formatReportNumber } from "@/lib/report-number";
import { REPORT_KINDS } from "@/lib/reporting";
import { assessWinding, formatReading, MEGGER_GUIDE_LINES, MOISTURE_FA, worstMoisture } from "@/lib/megger-assessment";

export const dynamic = "force-dynamic";

type Any = Record<string, unknown>;
const v = (x: unknown) => (x === null || x === undefined || x === "" ? "—" : String(x));
const numOrNull = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
const reportTag = (tag: unknown) => pumpTagOf(String(tag ?? ""));
const reportText = (value: unknown) => String(value ?? "").replace(/M-(0[1-8])\b/g, "P-$1");
const kindOf = (k: string) => (k === "on" ? "روشن" : k === "off" ? "خاموش" : k === "service" ? "در حال سرویس" : k === "ready" ? "آماده به کار" : k === "motor_service" ? "سرویس موتور" : k === "motor_overhaul" ? "سرویس اورهال" : k === "pm" ? "PM" : "گزارش سرویس");

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  await ensureSeed();
  const user = await getSessionUser();
  if (!user) redirect("/");
  const { id } = await params;
  const row = (await db.select().from(reports).where(eq(reports.id, Number(id))).limit(1))[0];
  if (!row) notFound();
  const d = row.payload as Any;
  const letterNumber = formatReportNumber(row.id, row.day);
  if (row.kind === "repair_request") {
    return <main className="report-page"><PrintBar title={`${reportText(row.title)} — شماره ${letterNumber}`} reportId={row.id} /><RepairRequestForm row={row} d={d} letterNumber={letterNumber} /></main>;
  }
  const [opShift, opMembers] = row.operators.includes(" — ") ? row.operators.split(" — ") : [row.operators || row.shiftKey, ""];
  const letterSubject = reportText(REPORT_KINDS[row.kind] ?? row.title);

  return (
    <main className="report-page">
      <PrintBar title={`${reportText(row.title)} — شماره ${letterNumber}`} reportId={row.id} />
      <article className={`print-sheet${row.kind === "pm" ? " pm-landscape" : ""}`}>
        <PrintHeader
          reportNumber={letterNumber}
          reportDate={faDigits(row.day)}
          recipient="مدیریت محترم بهره‌برداری و نگهداری"
          subject={`${letterSubject} (${faDigits(row.day)})`}
        />

        <h1 className="print-title">{REPORT_KINDS[row.kind] ?? row.title}</h1>
        <div className="print-meta">
          <span><b>شماره نامه / گزارش:</b> {letterNumber}</span>
          <span><b>تاریخ گزارش:</b> {row.day}{d.weekday ? ` — ${String(d.weekday)}` : ""}</span>
          <span><b>شیفت / اپراتورها:</b> {row.operators}</span>
          <span><b>زمان تولید:</b> {row.createdAt}</span>
        </div>
        {d.empty === true && <div className="print-stamp">گزارشی ثبت نگردیده — داده‌ای برای این تاریخ وارد نشده است</div>}

        {row.kind === "daily" && <Daily d={d} />}
        {row.kind === "handover" && <Handover d={d} />}
        {row.kind === "monthly_operations" && <MonthlyOperations d={d} />}
        {row.kind === "motor_hours" && <MotorHours d={d} />}
        {row.kind === "monthly_totals" && <MonthlyTotals d={d} />}
        {row.kind === "aux" && <Aux d={d} />}
        {row.kind === "motor_service" && <MotorService d={d} />}
        {row.kind === "motor_overhaul" && <Simple rows={[["پمپ", v(d.pumpTag ?? reportTag(d.tag))], ["تاریخ اورهال", v(d.day)], ["کارکرد هنگام اورهال (ساعت HMI)", displayMotorHours(d.hours)], ["انجام‌دهندگان", v(d.workers)], ["شیفت ثبت‌کننده", v(d.shiftLabel)], ["شرح عملیات و قطعات", v(d.note)]]} />}
        {row.kind === "motor_state" && <Simple rows={[["پمپ", v(d.pumpTag ?? reportTag(d.tag))], ["تاریخ", v(d.day)], ["رویداد", d.toState === "service" ? "شروع وضعیت سرویس" : "پایان وضعیت سرویس"], ["تغییر وضعیت", `${kindOf(String(d.fromState))} ← ${kindOf(String(d.toState))}`], ["زمان ثبت", v(d.changedAt)], ["شیفت / اپراتورها", v(d.shiftLabel)], ["شرح", v(d.reason)]]} />}
        {row.kind === "megger" && <Megger d={d} />}
        {row.kind === "oil" && <Simple rows={[["پمپ", v(reportTag(d.tag))], ["تاریخ", v(d.day)], ["ساعت کارکرد", displayMotorHours(d.hours)], ["یادداشت", v(d.note)]]} />}
        {row.kind === "pm" && <Pm d={d} />}
        {row.kind === "registry" && <Registry d={d} />}
        {row.kind === "trend" && <Trend d={d} />}
        {row.kind === "assistant_manual" && <Simple rows={[["تجهیز مرتبط", v(d.equipmentTag)], ["خلاصه", v(d.summary)], ["شرح", v(d.details)]]} />}

        {row.kind === "megger" ? (
          <table className="sign-table">
            <thead><tr><th style={{ width: "50%" }}>امضای سرپرست پمپاژخانه</th><th style={{ width: "50%" }}>امضای مدیر پروژه</th></tr></thead>
            <tbody><tr><td><div className="signature-space"></div></td><td><div className="signature-space"></div></td></tr></tbody>
          </table>
        ) : (
          <table className="sign-table">
            <thead><tr><th style={{ width: "33%" }}>اپراتور</th><th style={{ width: "34%" }}>سرپرست ایستگاه پمپاژ</th><th style={{ width: "33%" }}>مدیر پروژه</th></tr></thead>
            <tbody><tr><td><div className="signature-space"></div><div style={{ fontWeight: 700 }}>{opShift}</div><div>{opMembers}</div></td><td></td><td></td></tr></tbody>
          </table>
        )}
        <div className="print-foot">{ORG_NAME} — {APP_NAME} — تولیدشده توسط {row.operators}</div>
      </article>
    </main>
  );
}

function RepairRequestForm({ row, d, letterNumber }: { row: typeof reports.$inferSelect; d: Any; letterNumber: string }) {
  const selected = new Set(Array.isArray(d.categories) ? d.categories.map(String) : []);
  const categories = [["mechanical", "مکانیک"], ["electrical", "برق"], ["services", "خدمات"], ["other", "سایر"]] as const;
  const statusLabel = d.status === "closed" ? "بسته (انجام شد)" : "باز (انجام نشده)";
  return <article className="repair-request-sheet" dir="rtl">
    <div className="repair-request-header"><PrintHeader reportNumber={letterNumber} reportDate={faDigits(String(d.requestDate ?? row.day))} /><div className="repair-request-heading"><b>درخواست تعمیرات و خدمات فنی</b></div><div className="repair-request-meta"><span>تاریخ: <b>{v(d.requestDate)}</b></span><span>شماره: <b>{letterNumber}</b></span><span>واحد درخواست‌کننده: <b>{v(d.requestingUnit)}</b></span><span>وضعیت: <b>{statusLabel}</b></span></div></div>
    <div className="repair-request-device">تجهیز مرتبط: <b>{reportText(String(d.equipmentTag ?? ""))} — {v(d.equipmentName)}</b></div>
    <div className="repair-request-grid">
      <section className="repair-request-cell repair-request-categories"><h2>بخش موردنیاز تعمیرات</h2><div>{categories.map(([key, label]) => <div key={key} className="repair-request-choice"><span className="repair-request-box">{selected.has(key) ? "✓" : ""}</span><span>{label}{key === "other" && selected.has(key) && d.otherCategory ? `: ${v(d.otherCategory)}` : ""}</span></div>)}</div></section>
      <section className="repair-request-cell"><h2>شرح درخواست</h2><div className="repair-request-description">{v(d.requestDescription)}</div><div className="repair-request-signature repair-request-requester-signature"><span>نام درخواست‌کننده: <b>{v(d.requesterName)}</b></span><span>تاریخ: <b>{v(d.requestDate)}</b></span><span>امضاء:</span></div></section>
      <section className="repair-request-cell"><h2>شرح تعمیرات — تکمیل توسط واحد تعمیرات</h2><div className="repair-request-description repair-request-handwrite" aria-label="فضای خالی برای نوشتن شرح تعمیرات با خودکار" /><div className="repair-request-signature"><span>نام:</span><span>تاریخ:</span><span>امضاء:</span></div></section>
    </div>
    <div className="repair-request-bottom"><div>تحویل‌گیرنده:</div><div>سرپرست ایستگاه پمپاژ زیرزمینی:</div></div>
  </article>;
}

function Simple({ rows }: { rows: [string, string][] }) {
  return <table><tbody>{rows.map(([k, val]) => <tr key={k}><th style={{ width: 160 }}>{k}</th><td>{val}</td></tr>)}</tbody></table>;
}

function MonthlyOperations({ d }: { d: Any }) {
  const pumps = Array.isArray(d.pumpHours) ? d.pumpHours as Any[] : [];
  const equipment = (d.equipment as Any) ?? {};
  return <>
    <h2>جمع ماهانهٔ کارکرد پمپ‌های اصلی — {v(d.month)}</h2>
    <table><thead><tr><th>پمپ</th><th>موتور</th><th>کارکرد کل ماه (ساعت)</th><th>پوشش تاریخچه</th></tr></thead><tbody>
      {pumps.map((pump, i) => <tr key={`${String(pump.pumpTag)}-${i}`}><td className="ltr">{v(pump.pumpTag)}</td><td className="ltr">{v(pump.motorTag)}</td><td className="ltr">{pump.hours === null || pump.hours === undefined ? "نامشخص" : Number(pump.hours).toLocaleString("fa-IR", { maximumFractionDigits: 2 })}</td><td>{pump.complete ? "کامل" : `${v(pump.knownDays)} از ${v(pump.monthDays)} روز`}</td></tr>)}
    </tbody></table>
    <h2>دبی کل ماهانه</h2><table><tbody><tr><th>جمع توتال‌های ثبت‌شدهٔ ماه</th><td>{d.monthlyFlow === null || d.monthlyFlow === undefined ? "نامشخص — توتالی برای این ماه ثبت نشده" : `${v(d.monthlyFlow)} m³`}</td></tr></tbody></table>
    <h2>کارکرد ماهانهٔ تجهیزات جانبی (ورودی دستی)</h2>
    <Simple rows={[["کمپرسور ۱ (ساعت)", v(equipment.compressor1)], ["کمپرسور ۲ (ساعت)", v(equipment.compressor2)], ["دیزل سولهٔ تهویه (ساعت)", v(equipment.dieselVentilation)], ["دیزل داخل تونل (ساعت)", v(equipment.dieselTunnel)]]} />
    <p className="print-note">مقادیر پمپ‌ها و دبی از داده‌های ذخیره‌شده در برنامه گرفته شده‌اند. مقدار «نامشخص» یعنی پوشش تاریخچه برای محاسبهٔ دقیق کافی نبوده است.</p>
  </>;
}

function MotorHours({ d }: { d: Any }) {
  const monthly = ((d.monthly as Any[]) ?? []);
  const daily = ((d.daily as Any[]) ?? []);
  return <>
    <h2>توتال کارکرد ماهانهٔ موتورهای اصلی — {v(d.month)}</h2>
    <table><thead><tr><th>پمپ</th><th>موتور</th><th>توتال ماه (ساعت)</th><th>بازهٔ محاسبه</th></tr></thead>
      <tbody>{monthly.map((m, i) => <tr key={i}><td className="ltr">{v(m.pumpTag)}</td><td className="ltr">{v(m.tag)}</td><td className="ltr"><b>{Number(m.hours ?? 0).toFixed(2)} h</b></td><td>{v(m.elapsedDays ?? m.knownDays)} از {v(m.monthDays)} روز</td></tr>)}
      </tbody></table>
    <h2>کارکرد روزانهٔ هر موتور از یکم تا آخر ماه</h2>
    <table><thead><tr><th>تاریخ</th>{(daily[0]?.motors as Any[] ?? []).map((m, i) => <th key={i}>{v(m.pumpTag)}</th>)}</tr></thead>
      <tbody>{daily.map((row, i) => <tr key={i}><td className="ltr">{v(row.day)}</td>{((row.motors as Any[]) ?? []).map((m, j) => <td key={j} className="ltr">{m.future || m.hours === null || m.hours === undefined ? "—" : `${Number(m.hours).toFixed(2)} h`}</td>)}</tr>)}
        <tr><th>جمع ماه هر موتور</th>{monthly.map((m, i) => <td key={i} className="ltr"><b>{Number(m.hours ?? 0).toFixed(2)} h</b></td>)}</tr>
      </tbody></table>
  </>;
}

function MonthlyTotals({ d }: { d: Any }) {
  const rows = ((d.rows as Any[]) ?? []);
  return <>
    <h2>توتال ماهانه دبی (m³) — {v(d.monthLabel)}</h2>
    <table><thead><tr><th style={{ width: 60 }}>روز</th><th>تاریخ</th><th>مقدار (m³)</th></tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}><td className="ltr">{v(r.d)}</td><td className="ltr">{v(r.day)}</td><td className="ltr"><b>{r.value === null || r.value === undefined ? "—" : Number(r.value).toLocaleString("en-US")}</b></td></tr>)}
        <tr><th colSpan={2}>جمع کل {v(d.monthLabel)}</th><td className="ltr"><b>{Number(d.sum ?? 0).toLocaleString("en-US")} m³</b></td></tr>
      </tbody></table>
  </>;
}

function Daily({ d }: { d: Any }) {
  const process = (d.process as Any[]) ?? [];
  const motorsOn = ((d.motorsOn as string[]) ?? []).map(reportTag);
  const motorsService = ((d.motorsService as string[]) ?? []).map(reportTag);
  const motorsOff = ((d.motorsOff as string[]) ?? []).map(reportTag);
  const manualReport = parseManualReport(String(d.note ?? ""));
  const intervalLabels = (d.intervalLabels as string[] | undefined)
    ?? (Array.isArray(process[0]?.byInterval) && process[0].byInterval.length === 6
      ? ["۷ تا ۱۱", "۱۱ تا ۱۵", "۱۵ تا ۱۹", "۱۹ تا ۲۳", "۲۳ تا ۳", "۳ تا ۷"]
      : ["۱۲:۰۰", "۱۸:۰۰", "۲۴:۰۰", "۰۶:۰۰"]);
  const legacyValues = (p: Any): (number | null)[] => Array.isArray(p.legacyByInterval) ? p.legacyByInterval as (number | null)[] : [];
  const hasLegacyValues = process.some((p) => legacyValues(p).some((x) => x !== null && x !== undefined));
  const checks = manualReport.checks ?? Array.from({ length: 8 }, () => "00000000");
  const winccHourly = Array.isArray(d.winccHourly) ? d.winccHourly as Array<{ targetId: string; hours: Record<string, number | null> }> : [];
  const winccHourCols = Array.from({ length: 24 }, (_, i) => i + 1);
  const formatTargetName = (targetId: string) => {
    if (targetId === "total:TOTAL-FIT") return "TOTAL-FIT (دبی توتال)";
    if (targetId.startsWith("process:")) return targetId.slice("process:".length);
    if (targetId.startsWith("motor:")) {
      const [, mTag, pKey] = targetId.split(":");
      return `${reportTag(mTag)} / ${pKey}`;
    }
    return targetId;
  };
  return (
    <>
      <h2>پارامترهای فرآیندی</h2>
      <table>
        <thead><tr><th style={{ width: 70 }}>تگ</th><th>توضیح فارسی</th>{intervalLabels.map((h) => <th key={h} style={{ width: 60, textAlign: "center" }}>ساعت {h}</th>)}<th style={{ width: 40 }}>واحد</th></tr></thead>
        <tbody>
          {process.map((p) => (
            <tr key={String(p.tag)}>
              <td className="ltr">{v(p.tag)}</td><td>{v(p.label)}{p.out ? <span className="print-star"> *</span> : ""}</td>
              {((p.byInterval as (number | null)[]) ?? []).map((x, i) => <td key={i} className="ltr center">{x ?? "—"}</td>)}
              <td>{v(p.unit)}</td>
            </tr>
          ))}
          <tr><td className="ltr">TOTAL-FIT</td><td>توتال روزانه دبی</td><td colSpan={intervalLabels.length} className="ltr center"><b>{v(d.total)}</b></td><td>m³</td></tr>
        </tbody>
      </table>
      {hasLegacyValues && <>
        <h2>ثبت‌های تاریخی با بازه‌های چهار ساعتهٔ قدیمی</h2>
        <table><thead><tr><th>تگ</th><th>توضیح فارسی</th>{["۷ تا ۱۱", "۱۱ تا ۱۵", "۱۵ تا ۱۹", "۱۹ تا ۲۳", "۲۳ تا ۳", "۳ تا ۷"].map((h) => <th key={h}>ساعت {h}</th>)}</tr></thead>
          <tbody>{process.filter((p) => legacyValues(p).some((x) => x !== null && x !== undefined)).map((p) => <tr key={`legacy-${String(p.tag)}`}><td className="ltr">{v(p.tag)}</td><td>{v(p.label)}</td>{Array.from({ length: 6 }, (_, i) => <td key={i} className="ltr center">{legacyValues(p)[i] ?? "—"}</td>)}</tr>)}</tbody>
        </table>
        <p className="print-note">قرائت‌های ثبت‌شده با برنامهٔ قبلی حفظ شده‌اند و در جدول جداگانه نمایش داده می‌شوند.</p>
      </>}
      {process.some((p) => p.out) && <p className="print-note">* آخرین مقدار ثبت‌شدهٔ این پارامتر خارج از ست‌پوینت است؛ محل ستاره به معنی خروج همهٔ ساعت‌ها نیست.</p>}

      {winccHourly.length > 0 && <>
        <h2>داده‌های ۲۴ ساعتهٔ واردشده از WinCC (ساعت ۱ تا ۲۴)</h2>
        <table>
          <thead><tr><th>تگ / پارامتر</th>{winccHourCols.map((h) => <th key={h} className="center ltr">{h}</th>)}</tr></thead>
          <tbody>
            {winccHourly.map((row) => (
              <tr key={row.targetId}>
                <td className="ltr small"><b>{formatTargetName(row.targetId)}</b></td>
                {winccHourCols.map((h) => <td key={h} className="ltr center small">{row.hours?.[String(h)] ?? "—"}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </>}

      <h2>وضعیت موتورهای اصلی</h2>
      <table><tbody>
        <tr><th style={{ width: 160 }}>تعداد موتورهای روشن</th><td><b>{faDigits(motorsOn.length)}</b> دستگاه{motorsOn.length ? ` — ${motorsOn.join("، ")}` : ""}</td></tr>
        <tr><th>خاموش / آماده به کار</th><td className="ltr">{motorsOff.join("، ") || "—"}</td></tr>
        <tr><th>در حال سرویس</th><td className="ltr">{motorsService.join("، ") || "—"}</td></tr>
      </tbody></table>

      <h2>چک‌لیست بازدید روزانهٔ پمپ‌ها</h2>
      <p className="small">✓ یعنی بازدید انجام شده است؛ خانهٔ خالی به معنی تأیید سلامت نیست.</p>
      <table className="inspection-print"><thead><tr><th>پمپ</th>{INSPECTION_ITEMS.map((name) => <th key={name}>{name}</th>)}</tr></thead><tbody>{checks.map((row, i) => <tr key={i}><td>P-{String(i + 1).padStart(2, "0")}</td>{INSPECTION_ITEMS.map((name, j) => <td key={name}>{row[j] === "1" ? "✓" : "—"}</td>)}</tr>)}</tbody></table>

      <h2>گزارش دستی اپراتور — شرح عملیات انجام‌شده</h2>
      <p className="print-para">{v(reportLines(manualReport.operations))}</p>
      {manualReport.failures.trim() ? <>
        <h2>عیب‌ها و موارد نیازمند پیگیری (سوابق پیشین)</h2>
        <p className="print-para">{v(reportLines(manualReport.failures))}</p>
      </> : null}
    </>
  );
}

function Aux({ d }: { d: Any }) {
  const equipment = (d.equipment as Any[]) ?? [];
  const svc = (d.serviceReports as Any[]) ?? [];
  const tone = (t: string) => (t.includes("آماده") ? "st-ok" : t.includes("سرویس") ? "st-warn" : "");
  return (
    <>
      <h2>وضعیت تجهیزات جانبی</h2>
      <table><thead><tr><th style={{ width: 80 }}>تگ</th><th>تجهیز</th><th style={{ width: 100 }}>وضعیت</th><th>توضیحات / دلیل سرویس</th><th style={{ width: 120 }}>زمان ثبت</th></tr></thead>
        <tbody>{equipment.map((e) => <tr key={String(e.tag)}><td className="ltr">{reportTag(e.tag)}{e.safetyCritical ? " *" : ""}</td><td>{reportText(e.name)}</td><td><span className={`st ${tone(String(e.statusFa ?? ""))}`}>{v(e.statusFa)}</span></td><td className="small">{v(e.description)}</td><td className="ltr small">{v(e.descriptionAt)}</td></tr>)}</tbody></table>
      <p className="print-note">* تجهیز حیاتی ایمنی</p>
      <h2>گزارش‌های سرویس امروز</h2>
      {svc.length === 0 ? <p className="print-para">گزارشی ثبت نشده است.</p> : (
        <table><thead><tr><th style={{ width: 80 }}>تگ</th><th style={{ width: 100 }}>نوع</th><th>توضیحات</th><th style={{ width: 130 }}>زمان</th></tr></thead>
          <tbody>{svc.map((s, i) => <tr key={i}><td className="ltr">{reportTag(s.tag)}</td><td>{kindOf(String(s.kind))}</td><td>{v(displayServiceReason(s.reason, s.kind))}</td><td className="ltr small">{v(s.at)}</td></tr>)}</tbody></table>)}
    </>
  );
}

function MotorService({ d }: { d: Any }) {
  const brush = (d.brush as Record<string, number>) ?? {};
  const megger = d.megger as Any | null;
  const oil = d.oil as Any | null;
  return (
    <>
      <Simple rows={[["پمپ", v(d.pumpTag ?? reportTag(d.tag))], ["تاریخ سرویس", v(d.day)], ["ساعت HMI هنگام سرویس", displayMotorHours(d.hours)], ["شیفت ثبت‌کننده", v(d.shiftLabel ?? d.workers)], ["یادداشت", v(d.note)]]} />
      <h2>قرائت ذغال‌ها (میلی‌متر)</h2>
      <table><thead><tr><th>فاز</th>{Array.from({ length: 8 }, (_, i) => <th key={i} className="center">برس {i + 1}</th>)}</tr></thead>
        <tbody>{["U", "V", "W"].map((ph) => <tr key={ph}><td className="ltr"><b>{ph}</b></td>{Array.from({ length: 8 }, (_, i) => <td key={i} className="ltr center">{brush[`${ph}${i + 1}`] ?? "—"}</td>)}</tr>)}</tbody></table>
      <h2>آخرین تست مگر</h2>
      {megger ? <MotorMeggerSummary megger={megger} /> : <p className="print-para">ثبت نشده است.</p>}
      <h2>آخرین تعویض روغن پمپ</h2>
      {oil ? <Simple rows={[["تاریخ", v(oil.day)], ["ساعت کارکرد", displayMotorHours(oil.hours)], ["یادداشت", v(oil.note)]]} /> : <p className="print-para">ثبت نشده است.</p>}
    </>
  );
}


function MotorMeggerSummary({ megger }: { megger: Any }) {
  const fmt = (value: unknown, unit: unknown) => formatReading(numOrNull(value), unit);
  const temp = numOrNull(megger.windingTemp);
  const windings = [
    { r30: megger.statorU30, u30: megger.statorU30Unit, r60: megger.statorU, u60: megger.statorU60Unit ?? megger.unit, r10: megger.statorU10, u10: megger.statorU10Unit, dar: megger.statorUDar, cap: megger.statorUCapNf, pi: megger.piStatorU },
    { r30: megger.statorV30, u30: megger.statorV30Unit, r60: megger.statorV, u60: megger.statorV60Unit ?? megger.unit, r10: megger.statorV10, u10: megger.statorV10Unit, dar: megger.statorVDar, cap: megger.statorVCapNf, pi: megger.piStatorV },
    { r30: megger.statorW30, u30: megger.statorW30Unit, r60: megger.statorW, u60: megger.statorW60Unit ?? megger.unit, r10: megger.statorW10, u10: megger.statorW10Unit, dar: megger.statorWDar, cap: megger.statorWCapNf, pi: megger.piStatorW },
    { r30: megger.rotorU30, u30: megger.rotorU30Unit, r60: megger.rotorU, u60: megger.rotorU60Unit ?? megger.unit, r10: megger.rotorU10, u10: megger.rotorU10Unit, dar: megger.rotorUDar, cap: megger.rotorUCapNf, pi: megger.piRotor },
    { r30: megger.rotorV30, u30: megger.rotorV30Unit, r60: megger.rotorV, u60: megger.rotorV60Unit ?? megger.unit, r10: megger.rotorV10, u10: megger.rotorV10Unit, dar: megger.rotorVDar, cap: megger.rotorVCapNf, pi: megger.piRotorV },
    { r30: megger.rotorW30, u30: megger.rotorW30Unit, r60: megger.rotorW, u60: megger.rotorW60Unit ?? megger.unit, r10: megger.rotorW10, u10: megger.rotorW10Unit, dar: megger.rotorWDar, cap: megger.rotorWCapNf, pi: megger.piRotorW },
  ];
  const assessed = windings.map((w) => assessWinding({ r30: numOrNull(w.r30), r30Unit: w.u30, r60: numOrNull(w.r60), r60Unit: w.u60, r10: numOrNull(w.r10), r10Unit: w.u10, dar: numOrNull(w.dar), pi: numOrNull(w.pi) }, temp));
  const moisture = worstMoisture(assessed);
  const overall = assessed.some((a) => a.result === "مردود") ? "مردود" : assessed.some((a) => a.result === "مرزی") ? "مرزی" : assessed.every((a) => a.result === "نامشخص") ? "نامشخص" : "قابل قبول";
  const darOf = (w: (typeof windings)[number], a: (typeof assessed)[number]) => (a.dar === null ? "—" : String(a.dar));
  return <Simple rows={[
    ["تاریخ آخرین تست مگر", v(megger.day)],
    ["استاتور U1/V1/W1 (۱ دقیقه)", `${fmt(megger.statorU, megger.statorU60Unit ?? megger.unit)} / ${fmt(megger.statorV, megger.statorV60Unit ?? megger.unit)} / ${fmt(megger.statorW, megger.statorW60Unit ?? megger.unit)}`],
    ["استاتور U1/V1/W1 (۳۰ ثانیه)", `${fmt(megger.statorU30, megger.statorU30Unit)} / ${fmt(megger.statorV30, megger.statorV30Unit)} / ${fmt(megger.statorW30, megger.statorW30Unit)}`],
    ["استاتور U1/V1/W1 (۱۰ دقیقه)", `${fmt(megger.statorU10, megger.statorU10Unit)} / ${fmt(megger.statorV10, megger.statorV10Unit)} / ${fmt(megger.statorW10, megger.statorW10Unit)}`],
    ["DAR استاتور U1/V1/W1", `${darOf(windings[0], assessed[0])} / ${darOf(windings[1], assessed[1])} / ${darOf(windings[2], assessed[2])}`],
    ["PI استاتور U1/V1/W1 (خودکار از تست ۱۰ دقیقه‌ای)", `${assessed[0].pi ?? "—"} / ${assessed[1].pi ?? "—"} / ${assessed[2].pi ?? "—"}`],
    ["رتور U/V/W (۱ دقیقه)", `${fmt(megger.rotorU, megger.rotorU60Unit ?? megger.unit)} / ${fmt(megger.rotorV, megger.rotorV60Unit ?? megger.unit)} / ${fmt(megger.rotorW, megger.rotorW60Unit ?? megger.unit)}`],
    ["رتور U/V/W (۳۰ ثانیه)", `${fmt(megger.rotorU30, megger.rotorU30Unit)} / ${fmt(megger.rotorV30, megger.rotorV30Unit)} / ${fmt(megger.rotorW30, megger.rotorW30Unit)}`],
    ["رتور U/V/W (۱۰ دقیقه)", `${fmt(megger.rotorU10, megger.rotorU10Unit)} / ${fmt(megger.rotorV10, megger.rotorV10Unit)} / ${fmt(megger.rotorW10, megger.rotorW10Unit)}`],
    ["DAR رتور U/V/W", `${darOf(windings[3], assessed[3])} / ${darOf(windings[4], assessed[4])} / ${darOf(windings[5], assessed[5])}`],
    ["PI رتور U/V/W (خودکار از تست ۱۰ دقیقه‌ای)", `${assessed[3].pi ?? "—"} / ${assessed[4].pi ?? "—"} / ${assessed[5].pi ?? "—"}`],
    ["ظرفیت خازنی استاتور (nF)", `${v(megger.statorUCapNf)} / ${v(megger.statorVCapNf)} / ${v(megger.statorWCapNf)}`],
    ["ظرفیت خازنی رتور (nF)", `${v(megger.rotorUCapNf)} / ${v(megger.rotorVCapNf)} / ${v(megger.rotorWCapNf)}`],
    ["دمای سیم‌پیچ هنگام تست", temp === null ? "—" : `${temp} °C`],
    ["رطوبت محیط هنگام تست", numOrNull(megger.humidity) === null ? "—" : `${numOrNull(megger.humidity)}٪`],
    ["وضعیت رطوبت سیم‌پیچ", MOISTURE_FA[moisture]],
    ["ولتاژ تست S/R", `${v(megger.testVoltage)} / ${v(megger.testVoltageRotor ?? megger.testVoltage)} V`],
    ["نتیجهٔ کلی تست مگر", overall],
  ]} />;
}

function Megger({ d }: { d: Any }) {
  const temp = numOrNull(d.windingTemp);
  const windings = [
    { group: "استاتور", title: "U1", r30: d.statorU30, u30: d.statorU30Unit, r60: d.statorU, u60: d.statorU60Unit ?? d.unit, r10: d.statorU10, u10: d.statorU10Unit, dar: d.statorUDar, cap: d.statorUCapNf, pi: d.piStatorU },
    { group: "استاتور", title: "V1", r30: d.statorV30, u30: d.statorV30Unit, r60: d.statorV, u60: d.statorV60Unit ?? d.unit, r10: d.statorV10, u10: d.statorV10Unit, dar: d.statorVDar, cap: d.statorVCapNf, pi: d.piStatorV },
    { group: "استاتور", title: "W1", r30: d.statorW30, u30: d.statorW30Unit, r60: d.statorW, u60: d.statorW60Unit ?? d.unit, r10: d.statorW10, u10: d.statorW10Unit, dar: d.statorWDar, cap: d.statorWCapNf, pi: d.piStatorW },
    { group: "رتور", title: "U", r30: d.rotorU30, u30: d.rotorU30Unit, r60: d.rotorU, u60: d.rotorU60Unit ?? d.unit, r10: d.rotorU10, u10: d.rotorU10Unit, dar: d.rotorUDar, cap: d.rotorUCapNf, pi: d.piRotor },
    { group: "رتور", title: "V", r30: d.rotorV30, u30: d.rotorV30Unit, r60: d.rotorV, u60: d.rotorV60Unit ?? d.unit, r10: d.rotorV10, u10: d.rotorV10Unit, dar: d.rotorVDar, cap: d.rotorVCapNf, pi: d.piRotorV },
    { group: "رتور", title: "W", r30: d.rotorW30, u30: d.rotorW30Unit, r60: d.rotorW, u60: d.rotorW60Unit ?? d.unit, r10: d.rotorW10, u10: d.rotorW10Unit, dar: d.rotorWDar, cap: d.rotorWCapNf, pi: d.piRotorW },
  ].map((w) => ({ ...w, a: assessWinding({ r30: numOrNull(w.r30), r30Unit: w.u30, r60: numOrNull(w.r60), r60Unit: w.u60, r10: numOrNull(w.r10), r10Unit: w.u10, dar: numOrNull(w.dar), pi: numOrNull(w.pi) }, temp) }));
  const moisture = worstMoisture(windings.map((w) => w.a));
  const overall = windings.some((w) => w.a.result === "مردود") ? "مردود" : windings.some((w) => w.a.result === "مرزی") ? "مرزی" : windings.every((w) => w.a.result === "نامشخص") ? "نامشخص" : "قابل قبول";
  const table = (group: string, voltage: unknown) => {
    const rows = windings.filter((w) => w.group === group);
    const volt = numOrNull(voltage);
    return (<>
      <h2>برگهٔ تست مقاومت عایقی (مگر) — {group}{volt !== null ? <span className="ltr"> ({volt} VDC)</span> : null}</h2>
      <table><thead><tr><th>سیم‌پیچ</th><th>مقاومت ۳۰ ثانیه</th><th>مقاومت ۱ دقیقه</th><th>مقاومت ۱۰ دقیقه</th><th>DAR</th><th>PI</th><th>ظرفیت خازنی سیم‌پیچ (nF)</th><th>نتیجهٔ سیم‌پیچ</th></tr></thead>
        <tbody>{rows.map((w) => <tr key={w.title}><td className="ltr"><b>{w.title}</b></td><td className="ltr center">{formatReading(numOrNull(w.r30), w.u30)}</td><td className="ltr center"><b>{formatReading(numOrNull(w.r60), w.u60)}</b></td><td className="ltr center">{formatReading(numOrNull(w.r10), w.u10)}</td><td className="ltr center">{w.a.dar === null ? "—" : w.a.dar}</td><td className="ltr center">{w.a.pi === null ? "—" : w.a.pi}</td><td className="ltr center">{v(w.cap)}</td><td className="center">{w.a.result}</td></tr>)}</tbody></table>
    </>);
  };
  return (
    <>
      <Simple rows={[
        ["پمپ", v(reportTag(d.tag))],
        ["تاریخ تست", v(d.day)],
        ["شیفت ثبت‌کننده", v(d.shiftLabel ?? d.workers)],
        ["دمای سیم‌پیچ هنگام تست", temp === null ? "—" : `${temp} °C`],
        ["رطوبت محیط هنگام تست", numOrNull(d.humidity) === null ? "—" : `${numOrNull(d.humidity)}٪`],
        ["وضعیت رطوبت سیم‌پیچ", MOISTURE_FA[moisture]],
        ["نتیجهٔ کلی تست", overall],
        ...(d.pi !== null && d.pi !== undefined ? [["ضریب پلاریزاسیون (PI)", v(d.pi)] as [string, string]] : []),
      ]} />
      {table("استاتور", d.testVoltage)}
      {table("رتور", d.testVoltageRotor ?? d.testVoltage)}
      {d.note ? <p className="print-para">توضیحات: {String(d.note)}</p> : null}
      <h2>راهنمای ارزیابی مقاومت عایقی</h2>
      <ul className="print-para">{MEGGER_GUIDE_LINES.map((line, i) => <li key={i}>{line}</li>)}</ul>
    </>
  );
}

function Pm({ d }: { d: Any }) {
  const results = (d.results as Record<string, string>) ?? {};
  const keys = Array.isArray(d.items) ? (d.items as string[]) : Object.keys(results);
  const entries = keys.map((key) => [key, results[key] ?? ""] as [string, string]);
  const monthly = String(d.templateName ?? "").includes("ماهیانه") || entries.length >= 16;
  const monthlyData = (d.monthlyData as Any[]) ?? [];
  const equipmentIsMotor = Boolean(d.isMotor) || /^M-0[1-8]$/.test(String(d.tag ?? ""));
  const pmHeading = monthly
    ? equipmentIsMotor
      ? `چک‌لیست ماهانهٔ الکتروموتورهای ${faDigits(MOTOR_POWER_KW)} کیلووات`
      : `چک‌لیست ماهانهٔ ${reportText(d.templateName ?? d.name ?? "تجهیز")}`
    : `فرم نگهداشت پیشگیرانه — ${reportText(d.templateName ?? "PM")}`;
  const motorTags = Array.from({ length: 8 }, (_, i) => `P-${String(i + 1).padStart(2, "0")}`);
  const cell = (stage: string, pumpTag: string, item: string) => {
    const records = monthlyData.filter((r) => String(r.stage) === stage && pumpTagOf(String(r.tag ?? "")) === pumpTag);
    const rec = records[records.length - 1];
    if (!rec) return "";
    const raw = String(((rec.results as Record<string, string>) ?? {})[item] ?? "");
    const [result, note] = raw.split(" | ");
    return <span title={[result, note, rec.day].filter(Boolean).join(" — ")}>{result || ""}</span>;
  };
  return (
    <div className={monthly ? "pm-print-form" : ""}>
      <div className="pm-print-heading"><b>{pmHeading}</b></div>
      <table className="pm-meta"><tbody>
        <tr><th>تجهیز</th><td>{reportTag(d.tag)} — {reportText(d.name)}</td><th>مشخصات</th><td>{v(d.spec)}</td></tr>
        <tr><th>تاریخ بازدید</th><td>{v(d.day)}</td><th>تعداد دستگاه‌ها</th><td>{monthly ? "۸ موتور اصلی" : reportTag(d.tag)}</td></tr>
        <tr><th>مسئول تکمیل فرم</th><td>{v(d.workers)}</td><th>مرحلهٔ جاری / قالب</th><td>{monthly ? (String(d.stage) === "2" ? "مرحلهٔ دوم — هفتهٔ سوم ماه" : "مرحلهٔ اول — هفتهٔ اول ماه") : v(d.templateName)}</td></tr>
      </tbody></table>
      <h2>{monthly ? "شرح بازدید و نتیجهٔ کنترل" : "چک‌لیست"}</h2>
      {monthly ? <div className="table-wrap"><table className="pm-checklist pm-matrix"><thead><tr><th rowSpan={2} style={{ minWidth: 32 }}>ردیف</th><th rowSpan={2} style={{ minWidth: 240 }}>شرح بازدید</th><th colSpan={8}>مرحلهٔ اول — هفتهٔ اول ماه</th><th colSpan={8}>مرحلهٔ دوم — هفتهٔ سوم ماه</th></tr><tr>{[...motorTags, ...motorTags].map((tag, i) => <th key={`${i}-${tag}`} className="ltr">{tag}</th>)}</tr></thead>
        <tbody>{entries.map(([item], i) => <tr key={item}><td className="center">{i + 1}</td><td>{item}</td>{motorTags.map((tag) => <td key={`1-${tag}-${item}`} className="center">{cell("1", tag, item)}</td>)}{motorTags.map((tag) => <td key={`2-${tag}-${item}`} className="center">{cell("2", tag, item)}</td>)}</tr>)}</tbody></table></div> : <table className="pm-checklist"><thead><tr><th style={{ width: 34 }}>ردیف</th><th>شرح بازدید</th><th style={{ width: 100 }}>نتیجه</th><th>توضیحات</th></tr></thead><tbody>{entries.map(([k, val], i) => { const [r, note] = String(val).split(" | "); return <tr key={k}><td className="center">{i + 1}</td><td>{k}</td><td className="center">{r || "—"}</td><td className="small">{note || ""}</td></tr>; })}</tbody></table>}
      {monthlyData.length > 0 && <table className="pm-notes"><thead><tr><th>موتور</th><th>مرحله</th><th>تاریخ بازدید</th><th>شرح عملیات / توضیحات</th></tr></thead><tbody>{monthlyData.map((r, i) => <tr key={`${pumpTagOf(String(r.tag ?? ""))}-${String(r.stage)}-${i}`}><td className="ltr">{pumpTagOf(String(r.tag ?? ""))}</td><td>{String(r.stage) === "2" ? "مرحلهٔ دوم" : "مرحلهٔ اول"}</td><td>{v(r.day)}</td><td>{v(r.note)}</td></tr>)}</tbody></table>}
      <table className="pm-notes"><tbody><tr><th>شرح عملیات انجام‌شده</th></tr><tr><td>{v(d.note)}</td></tr><tr><th>نام و امضای بازدیدکننده</th></tr><tr><td style={{ height: 34 }}>{v(d.workers)}</td></tr></tbody></table>
    </div>
  );
}

function Trend({ d }: { d: Any }) {
  const points = (d.points as Any[]) ?? [];
  const stats = (d.stats as Any) ?? {};
  const W = 760, H = 240, px = 52, py = 18;
  const vals = points.map((p) => Number(p.y));
  const min = vals.length ? Math.min(...vals) : 0;
  const max = vals.length ? Math.max(...vals) : 1;
  const span = max - min || 1;
  const X = (i: number) => px + (points.length <= 1 ? (W - px * 2) / 2 : (i / (points.length - 1)) * (W - px * 2));
  const Y = (vv: number) => py + (H - py * 2) - ((vv - min) / span) * (H - py * 2);
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${X(i).toFixed(1)},${Y(Number(p.y)).toFixed(1)}`).join(" ");
  const shown = points.slice(0, 1500);
  const isCompare = d.grouped === "motor";
  return (
    <>
      <Simple rows={[
        ["پارامتر", v(d.label)],
        ["واحد", v(d.unit)],
        ["بازهٔ گزارش", `${v(d.from)} تا ${v(d.to)}`],
        ["تعداد نقاط", v(stats.count)],
        ["میانگین / کمینه / بیشینه", `${v(stats.avg)} / ${v(stats.min)} / ${v(stats.max)}`],
        ...(d.grouped === "day" ? [["تجمیع", "میانگین روزانه (بازهٔ طولانی)"] as [string, string]] : []),
      ]} />
      {points.length > 0 && (<><h2>نمودار روند</h2>
        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", border: "1px solid #b9c7d6", borderRadius: 6 }}>
          {[0, 1, 2, 3, 4].map((i) => { const gy = py + ((H - py * 2) / 4) * i; return (<g key={i}><line x1={px} y1={gy} x2={W - 10} y2={gy} stroke="#cbd8e6" strokeDasharray="3 4" /><text x={px - 6} y={gy + 3} fill="#64748b" fontSize="9" textAnchor="end" fontFamily="monospace">{(max - (span / 4) * i).toFixed(1)}</text></g>); })}
          <path d={line} fill="none" stroke="#0e7490" strokeWidth="2" strokeLinejoin="round" />
        </svg></>)}
      <h2>جدول مقادیر</h2>
      {shown.length === 0 ? <p className="print-para">داده‌ای در این بازه ثبت نشده است.</p> : (
        <table><thead><tr><th style={{ width: 110 }}>{isCompare ? "موتور" : "تاریخ"}</th><th style={{ width: 110 }}>{isCompare ? "پارامتر" : d.grouped === "day" ? "نوع" : "ساعت"}</th><th>مقدار ({v(d.unit)})</th><th style={{ width: 120 }}>شیفت / ثبت</th></tr></thead>
          <tbody>{shown.map((p, i) => (
            <tr key={i}>
              <td className="ltr">{isCompare ? reportTag(p.x) : v(p.day)}</td>
              <td className="small">{isCompare ? v(d.label) : d.grouped === "day" ? "میانگین روزانه" : `ساعت ${v(p.slotLabel ?? Number(p.interval) + 1)}`}</td>
              <td className="ltr"><b>{v(p.y)}</b></td>
              <td className="small">{v(p.shift)}</td>
            </tr>
          ))}</tbody></table>
      )}
      {points.length > shown.length && <p className="print-note">جدول {shown.length} ردیف اول از {points.length} نقطه را نشان می‌دهد.</p>}
    </>
  );
}

function Registry({ d }: { d: Any }) {
  const items = (d.items as Any[]) ?? [];
  return (
    <>
      <p className="print-para">محدوده: {d.scope === "all" ? "کل رجیستری" : d.scope === "category" ? `دستهٔ ${v(d.category)}` : d.scope === "single" ? "یک تجهیز" : "چند تجهیز انتخابی"} — {items.length} رکورد</p>
      <table><thead><tr><th style={{ width: 80 }}>تگ</th><th>نام</th><th>دسته</th><th>مشخصات</th><th>پلاک / قطعات</th><th>محل</th><th style={{ width: 80 }}>وضعیت</th><th style={{ width: 70 }}>آخرین PM</th></tr></thead>
        <tbody>{items.map((e) => <tr key={String(e.tag)}><td className="ltr">{reportTag(e.tag)}</td><td>{reportText(e.name)}</td><td className="small">{v(e.category)}</td><td className="small">{v(e.spec)}</td><td className="small">{[e.plate, e.partNumbers].filter(Boolean).join(" — ") || "—"}</td><td className="small">{v(e.location)}</td><td>{v(e.statusFa)}</td><td className="ltr small">{v(e.lastPm)}</td></tr>)}</tbody></table>
    </>
  );
}

function Handover({ d }: { d: Any }) {
  const motorsSnapshot = Array.isArray(d.motorsSnapshot) ? d.motorsSnapshot as Any[] : [];
  const openAlerts = Array.isArray(d.openAlerts) ? d.openAlerts as Any[] : [];
  const resolvedToday = Array.isArray(d.resolvedTodayAlerts) ? d.resolvedTodayAlerts as Any[] : [];
  const recentChat = Array.isArray(d.recentChat) ? d.recentChat as Any[] : [];
  return (
    <>
      <h2>وضعیت پمپ‌ها و ساعات کارکرد در لحظهٔ تحویل شیفت</h2>
      <table>
        <thead>
          <tr><th>پمپ</th><th>موتور</th><th>وضعیت فعلی</th><th>کارکرد کل (ساعت)</th><th>کارکرد از آخرین سرویس</th></tr>
        </thead>
        <tbody>
          {motorsSnapshot.map((m, i) => (
            <tr key={`${String(m.tag)}-${i}`}>
              <td className="ltr"><b>{v(m.pumpTag)}</b></td>
              <td className="ltr">{v(m.tag)}</td>
              <td>{v(m.stateFa)}</td>
              <td className="ltr">{Number(m.totalHours ?? 0).toLocaleString("en-US")} h</td>
              <td className="ltr">{Number(m.hoursSinceService ?? 0).toLocaleString("en-US")} h</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>هشدارهای باز در لحظهٔ تحویل ({openAlerts.length})</h2>
      {openAlerts.length === 0 ? (
        <p className="print-para">در لحظهٔ تحویل شیفت هیچ هشدار بازی وجود ندارد.</p>
      ) : (
        <table>
          <thead><tr><th>زمان</th><th>تگ</th><th>شدت</th><th>شرح</th><th>اقدام/تأیید</th></tr></thead>
          <tbody>
            {openAlerts.map((a, i) => (
              <tr key={`${String(a.id)}-${i}`}>
                <td className="ltr small">{v(a.at)}</td>
                <td className="ltr">{reportTag(a.tag)}</td>
                <td>{a.severity === "critical" ? "بحرانی" : "هشدار"}</td>
                <td>{v(a.message)}</td>
                <td className="small">{a.actedAt ? `اقدام: ${v(a.actedAt)}` : a.seenAt ? `دیده: ${v(a.seenAt)}` : "در انتظار پیگیری"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {resolvedToday.length > 0 && (
        <>
          <h2>هشدارهای برطرف‌شدهٔ امروز ({resolvedToday.length})</h2>
          <table>
            <thead><tr><th>تگ</th><th>شرح</th><th>زمان رفع</th></tr></thead>
            <tbody>
              {resolvedToday.map((a, i) => (
                <tr key={`res-${String(a.id)}-${i}`}>
                  <td className="ltr">{reportTag(a.tag)}</td>
                  <td>{v(a.message)}</td>
                  <td className="ltr small">{v(a.resolvedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <Daily d={d} />

      {recentChat.length > 0 && (
        <>
          <h2>خلاصهٔ مکاتبات دو سیستم در شیفت جاری</h2>
          <table>
            <thead><tr><th style={{ width: 95 }}>مبدأ</th><th style={{ width: 130 }}>زمان</th><th>متن پیام</th></tr></thead>
            <tbody>
              {recentChat.map((m, i) => (
                <tr key={`chat-${i}`}>
                  <td className="small">{m.fromSystem === 2 ? "سیستم ۲" : "سیستم ۱"} — {v(m.senderLabel)}</td>
                  <td className="ltr small">{v(m.at)}</td>
                  <td>{v(m.text)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <table className="sign-table" style={{ marginTop: 14 }}>
        <thead><tr><th style={{ width: "50%" }}>امضای اپراتور تحویل‌دهندهٔ شیفت</th><th style={{ width: "50%" }}>امضای اپراتور تحویل‌گیرندهٔ شیفت</th></tr></thead>
        <tbody><tr><td><div className="signature-space"></div></td><td><div className="signature-space"></div></td></tr></tbody>
      </table>
    </>
  );
}

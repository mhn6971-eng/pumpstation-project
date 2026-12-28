import { readFileSync } from "node:fs";
import path from "node:path";
import { faDigits } from "./jalali.ts";
import { INSPECTION_ITEMS, parseManualReport, reportLines } from "./manual-report.ts";
import { formatMotorHoursCompact } from "./motor-hours.ts";
import { formatReportNumber } from "./report-number.ts";
import { assessWinding, formatReading, MEGGER_GUIDE_LINES, MOISTURE_FA, worstMoisture } from "./megger-assessment.ts";

let cachedLogoDataUri: string | null = null;
function embeddedLogoDataUri(): string {
  if (cachedLogoDataUri !== null) return cachedLogoDataUri;
  try {
    const logoBytes = readFileSync(path.resolve(process.cwd(), "public/brand/logo.jpg"));
    cachedLogoDataUri = `data:image/jpeg;base64,${logoBytes.toString("base64")}`;
  } catch {
    cachedLogoDataUri = "";
  }
  return cachedLogoDataUri;
}
// A standalone, script-free HTML snapshot for channel PDF conversion and folder archive.
// It is intentionally generated from the saved report payload only, never
// from a hydrated Next.js page, credentials, cookies, or database settings.
type Row = Record<string, unknown>;
export type ChannelSnapshot = { id: number; kind: string; title: string; day: string; operators: string; createdAt: string; payload: unknown };
function obj(value: unknown): Row { return value && typeof value === "object" && !Array.isArray(value) ? value as Row : {}; }
function list(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }
function text(value: unknown): string { return value === null || value === undefined || value === "" ? "—" : String(value); }
function escape(value: unknown): string { return text(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!); }
function pump(value: unknown): string { return text(value).replace(/\bM-(0[1-8])\b/g, "P-$1"); }
function joined(value: unknown): string { const values = list(value).map(pump); return values.length ? values.join("، ") : "—"; }
function serviceReason(value: unknown, kind: unknown): string {
  const raw = text(value);
  if (kind !== "motor_service" && kind !== "motor_overhaul") return raw;
  return raw.replace(/^(سرویس ماهانه|اورهال موتور) — ساعت (\d+(?:\.\d+)?)(?=\s|$)/, (_all, prefix: string, hours: string) => `${prefix} — ساعت ${Math.floor(Number(hours))}`);
}
const fieldLabels: Record<string, string> = {
  tag: "تگ موتور", pumpTag: "پمپ", day: "تاریخ", hours: "ساعت کارکرد HMI", workers: "انجام‌دهندگان", summary: "خلاصه", details: "شرح", equipmentTag: "تجهیز مرتبط",
  shiftLabel: "شیفت / اپراتورها", note: "شرح و نتیجه", reason: "شرح تغییر وضعیت", fromState: "وضعیت پیشین", toState: "وضعیت جدید", changedAt: "زمان تغییر وضعیت", brush: "قرائت ذغال‌ها", megger: "آخرین تست مگر",
  oil: "آخرین تعویض روغن", generatedAt: "زمان ثبت", testVoltage: "ولتاژ تست", testVoltageRotor: "ولتاژ تست رتور",
  statorU: "U1 استاتور", statorV: "V1 استاتور", statorW: "W1 استاتور", rotorU: "U1 رتور", rotorV: "V1 رتور", rotorW: "W1 رتور",
  windingTemp: "دمای سیم‌پیچ", piStatorU: "PI استاتور U1", piStatorV: "PI استاتور V1", piStatorW: "PI استاتور W1", piRotor: "PI رتور",
  statorU30: "مقاومت ۳۰ ثانیه استاتور U1", statorV30: "مقاومت ۳۰ ثانیه استاتور V1", statorW30: "مقاومت ۳۰ ثانیه استاتور W1",
  rotorU30: "مقاومت ۳۰ ثانیه رتور U", rotorV30: "مقاومت ۳۰ ثانیه رتور V", rotorW30: "مقاومت ۳۰ ثانیه رتور W",
  statorU30Unit: "واحد ۳۰ ثانیه استاتور U1", statorU60Unit: "واحد ۱ دقیقه استاتور U1", statorV30Unit: "واحد ۳۰ ثانیه استاتور V1", statorV60Unit: "واحد ۱ دقیقه استاتور V1",
  statorW30Unit: "واحد ۳۰ ثانیه استاتور W1", statorW60Unit: "واحد ۱ دقیقه استاتور W1",
  rotorU30Unit: "واحد ۳۰ ثانیه رتور U", rotorU60Unit: "واحد ۱ دقیقه رتور U", rotorV30Unit: "واحد ۳۰ ثانیه رتور V", rotorV60Unit: "واحد ۱ دقیقه رتور V",
  rotorW30Unit: "واحد ۳۰ ثانیه رتور W", rotorW60Unit: "واحد ۱ دقیقه رتور W",
  statorUDar: "DAR استاتور U1", statorVDar: "DAR استاتور V1", statorWDar: "DAR استاتور W1",
  rotorUDar: "DAR رتور U", rotorVDar: "DAR رتور V", rotorWDar: "DAR رتور W",
  statorUCapNf: "ظرفیت خازنی استاتور U1 (nF)", statorVCapNf: "ظرفیت خازنی استاتور V1 (nF)", statorWCapNf: "ظرفیت خازنی استاتور W1 (nF)",
  rotorUCapNf: "ظرفیت خازنی رتور U (nF)", rotorVCapNf: "ظرفیت خازنی رتور V (nF)", rotorWCapNf: "ظرفیت خازنی رتور W (nF)",
  humidity: "رطوبت محیط حین تست (%)",
  statorU10: "مقاومت ۱۰ دقیقه استاتور U1", statorV10: "مقاومت ۱۰ دقیقه استاتور V1", statorW10: "مقاومت ۱۰ دقیقه استاتور W1",
  rotorU10: "مقاومت ۱۰ دقیقه رتور U", rotorV10: "مقاومت ۱۰ دقیقه رتور V", rotorW10: "مقاومت ۱۰ دقیقه رتور W",
  statorU10Unit: "واحد ۱۰ دقیقه استاتور U1", statorV10Unit: "واحد ۱۰ دقیقه استاتور V1", statorW10Unit: "واحد ۱۰ دقیقه استاتور W1",
  rotorU10Unit: "واحد ۱۰ دقیقه رتور U", rotorV10Unit: "واحد ۱۰ دقیقه رتور V", rotorW10Unit: "واحد ۱۰ دقیقه رتور W",
  piRotorV: "PI رتور V", piRotorW: "PI رتور W",
};
function readable(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (Array.isArray(value)) return value.map(readable).join("، ");
  if (typeof value === "object") return Object.entries(value as Record<string, unknown>).map(([k, v]) => `${fieldLabels[k] ?? k}: ${readable(v)}`).join(" | ");
  return String(value);
}

const CHANNEL_REPORT_CSS = `@page{size:A4 portrait;margin:5mm 6mm}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
html,body{margin:0;padding:0;background:#fff;color:#10202e;font-family:Tahoma,"Segoe UI",Arial,sans-serif;font-size:11px;line-height:1.5}
.doc{width:100%;max-width:none;margin:0 auto;padding:4mm;border:1.5px solid #0b2745}
header.doc-head{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.35fr) minmax(0,1fr);align-items:center;gap:6px;border-bottom:2px solid #0b2745;padding-bottom:5px;margin-bottom:4px;line-height:1.35}
header.doc-head .org-col{display:grid;justify-items:start;gap:2px}
header.doc-head .org-logo{height:42px;width:auto}
header.doc-head .org{font-size:13px;font-weight:700;color:#0b2745}
header.doc-head .org-sub{font-size:10.5px;color:#355166}
header.doc-head .center-col{text-align:center;color:#0b2745}
header.doc-head .center-col b{display:block;font-size:15px;margin:0}
header.doc-head .center-col .sub{font-size:12px;font-weight:700;color:#0b2745}
header.doc-head .center-col .tunnel{font-size:10.5px;color:#355166}
header.doc-head .meta-col{justify-self:end;text-align:start;font-size:11.5px;line-height:1.5;color:#0b2745}
.letter-head{display:grid;gap:2px;padding:3px 2px 4px;margin-bottom:4px;border-bottom:1px solid #cbd5e1;font-size:11.5px;line-height:1.5;color:#0b2745}
h1.doc-title{font-size:16px;text-align:center;margin:4px 0 5px;padding:7px;background:#eef4f9;color:#0b2745;border-radius:4px;border:1px solid #d5e2ee}
.meta-bar{display:flex;flex-wrap:wrap;gap:3px 14px;font-size:11px;line-height:1.5;color:#29455a;background:#f8fbfd;border:1px solid #dbe5ef;border-radius:4px;padding:6px 9px;margin:0 0 5px}
h2{font-size:13.5px;color:#0b2745;margin:8px 0 3px;padding-inline-start:6px;border-inline-start:3px solid #0e7490;break-after:avoid;page-break-after:avoid}
table{width:100%;border-collapse:collapse;margin:3px 0 7px;font-size:11px;line-height:1.45;border:1px solid #4d677d}
table.dense{font-size:8.2px;line-height:1.22}
table.dense th,table.dense td{padding:1.2px 3.5px}
thead{display:table-header-group}
tr{break-inside:avoid;page-break-inside:avoid}
th,td{border:1px solid #9ab0c2;padding:4.5px 6px;text-align:center;vertical-align:middle}
th{background:#0b2745;color:#fff;font-weight:700}
tbody th{background:#e8f0f7;color:#0b2745;text-align:start;width:26%}
tbody tr:nth-child(even) td{background:#f3f7fb}
td.text-start{text-align:start}
td.ltr{direction:ltr;font-variant-numeric:tabular-nums}
.checklist{table-layout:fixed;font-size:9px}
.checklist th{padding:2.4px 2px;font-size:8.5px;line-height:1.22;white-space:normal}
.checklist th:first-child{width:44px}
.checklist td{padding:2.2px 2px;line-height:1.25}
.checklist td:first-child{font-weight:700;background:#eef4f9;color:#0b2745;direction:ltr}
.megger-table{font-size:11px}
.megger-table th{font-size:10px;padding:5px 4px}
.megger-table td{padding:5px 4px}
.checked{color:#15803d;font-weight:700;background:#f0fdf4 !important}
.unchecked{color:#b91c1c;font-weight:700}
.st{display:inline-block;padding:1px 7px;border-radius:999px;border:1px solid #94a3b8;font-size:10px;background:#fff;white-space:nowrap}
.st-ok{border-color:#15803d;color:#14532d;background:#f0fdf4}
.st-warn{border-color:#b45309;color:#92400e;background:#fffbeb}
.para-box{white-space:pre-wrap;overflow-wrap:anywhere;margin:3px 0 6px;padding:6px 9px;border:1px dashed #9ab0c2;border-radius:4px;background:#fbfdff;min-height:28px;text-align:start;font-size:11px;line-height:1.5}
.note{color:#475569;font-size:10px;margin:2px 0 4px;line-height:1.45}
.warn-note{color:#7f1d1d;font-size:11px;font-weight:700;border:1.5px dashed #b91c1c;background:#fff5f5;padding:6px 8px;border-radius:4px;text-align:center;margin:4px 0}
.scroll{overflow-x:auto}
.sign-table{margin-top:5px}
.sign-table td{height:36px;vertical-align:bottom;font-size:11px}
.doc-foot{margin-top:6px;padding-top:4px;border-top:1px solid #dbe5ef;font-size:10px;color:#64748b;text-align:center}
@media print{
  .doc{max-width:none;padding:4mm;display:flex;flex-direction:column;min-height:calc(297mm - 10mm);break-inside:avoid-page;page-break-inside:avoid}
  .doc>*{flex:0 0 auto}
  .fill-spacer{flex:1 1 auto !important;min-height:0}
  .scroll{overflow:visible}
}
`;

function docLetterhead(reportNumber: string, reportDate: string, subject: string, recipient = "مدیریت محترم بهره‌برداری و نگهداری"): string {
  const logoUri = embeddedLogoDataUri();
  const logoTag = logoUri ? `<img class="org-logo" src="${logoUri}" alt="شرکت سهامی آب منطقه‌ای اصفهان">` : "";
  return `<header class="doc-head"><div class="org-col">${logoTag}<div class="org">شرکت سهامی آب منطقه‌ای اصفهان</div><div class="org-sub">سامانه پایش ایستگاه پمپاژ زیرزمینی</div></div><div class="center-col"><b>امور بهره برداری و نگهداری</b><div class="sub">طرح انتقال آب زاینده رود به کاشان</div><div class="tunnel">پمپاژخانه زیر زمینی - تونل گلاب</div></div><div class="meta-col"><div>شماره : <b>${escape(reportNumber)}</b></div><div>تاریخ : <b>${escape(reportDate)}</b></div></div></header><div class="letter-head"><div><b>به :</b> ${escape(recipient)}</div><div><b>موضوع :</b> ${escape(subject)}</div></div>`;
}

function signFooter(operators: string): string {
  const [opShift, opMembers] = operators.includes(" — ") ? operators.split(" — ") : [operators || "—", ""];
  return `<div class="fill-spacer"></div><table class="sign-table"><thead><tr><th style="width:34%">امضای اپراتور</th><th style="width:33%">امضای سرپرست پمپاژخانه</th><th style="width:33%">امضای مدیر پروژه</th></tr></thead><tbody><tr><td><b>${escape(opShift)}</b>${opMembers ? `<br>${escape(opMembers)}` : ""}</td><td></td><td></td></tr></tbody></table>`;
}

function renderRepairRequestReport(report: ChannelSnapshot): string {
  const data = obj(report.payload);
  const selected = new Set(list(data.categories).map(String));
  const categories = [
    ["mechanical", "مکانیک"], ["electrical", "برق"], ["services", "خدمات"], ["other", "سایر"],
  ].map(([key, label]) => `<div class="choice"><span class="box">${selected.has(key) ? "✓" : ""}</span><span>${escape(label)}${key === "other" && selected.has(key) ? `: ${escape(data.otherCategory)}` : ""}</span></div>`).join("");
  const letterNo = formatReportNumber(report.id, String(data.requestDate || report.day));
  const statusLabel = data.status === "closed" ? "بسته (انجام شد)" : "باز (انجام نشده)";
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:"><title>${escape(report.title)}</title><style>@page repairForm{size:A5 landscape;margin:5mm}*{box-sizing:border-box}html,body{margin:0;background:#fff;color:#111;font-family:Tahoma,Arial,sans-serif}body{padding:5mm;font-size:10pt;line-height:1.45}.sheet{page:repairForm;width:200mm;min-height:138mm;margin:auto;border:1.3px solid #222;padding:4mm;display:flex;flex-direction:column}.head{display:grid;grid-template-columns:1fr 1fr 1fr;align-items:center;gap:3mm;text-align:center;margin-bottom:3mm}.head img{width:25mm;height:auto}.head-title{font-size:13pt;font-weight:bold}.head-sub{font-size:9pt}.head-meta{text-align:right;font-size:8pt;line-height:1.8}.grid{display:grid;grid-template-columns:22% 39% 39%;direction:rtl;border:1.2px solid #222;flex:1;min-height:0}.cell{display:flex;flex-direction:column;min-width:0;min-height:0;border-left:1px solid #222}.cell:last-child{border-left:0}.cell-title{font-weight:bold;text-align:center;padding:2mm;border-bottom:1px solid #222;background:#f3f5f6}.main{padding:3mm;flex:1;white-space:pre-wrap;overflow-wrap:anywhere}.categories{padding:2mm 3mm;display:flex;flex-direction:column;gap:4mm}.choice{display:flex;align-items:center;gap:2mm}.box{width:5mm;height:5mm;border:1px solid #222;display:inline-flex;align-items:center;justify-content:center;font-weight:bold}.small{font-size:8pt}.line{display:inline-block;min-width:28mm;border-bottom:1px dotted #333;height:5mm;vertical-align:bottom}.signs{display:grid;grid-template-columns:1fr 1fr;border-top:1px solid #222;min-height:18mm}.sign{padding:2mm 3mm;display:grid;grid-template-columns:1fr 1fr;gap:1mm;border-left:1px solid #222}.sign:last-child{border-left:0}.bottom{display:grid;grid-template-columns:1fr 1fr;border:1px solid #222;border-top:0;min-height:13mm}.bottom div{padding:2mm 3mm;border-left:1px solid #222}.bottom div:last-child{border-left:0}@media print{body{padding:0}.sheet{margin:0;width:200mm;min-height:138mm;border:1.3px solid #222;break-inside:avoid}.cell-title,.head{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style></head><body><main class="sheet"><header class="head"><img src="/brand/logo.jpg" alt="لوگوی شرکت"><div><div class="head-title">امور بهره‌برداری و نگهداری</div><div class="head-title">درخواست تعمیرات و خدمات فنی</div><div class="small">تجهیز مرتبط: ${escape(pump(data.equipmentTag))} — ${escape(data.equipmentName)}</div></div><div class="head-meta">تاریخ: ${escape(data.requestDate)}<br>شماره: ${escape(letterNo)}<br>واحد درخواست‌کننده: ${escape(data.requestingUnit)}<br>وضعیت: ${escape(statusLabel)}</div></header><section class="grid"><div class="cell"><div class="cell-title">بخش موردنیاز تعمیرات</div><div class="categories">${categories}</div></div><div class="cell"><div class="cell-title">شرح درخواست</div><div class="main">${escape(data.requestDescription)}</div><div class="signs"><div class="sign"><span>نام درخواست‌کننده:</span><span>${escape(data.requesterName)}</span><span>تاریخ:</span><span>${escape(data.requestDate)}</span><span>امضاء:</span><span></span></div><div class="sign"><span>نام:</span><span></span><span>تاریخ:</span><span></span><span>امضاء:</span><span></span></div></div></div><div class="cell"><div class="cell-title">شرح تعمیرات — تکمیل توسط واحد تعمیرات</div><div class="main"></div><div class="signs"><div class="sign"><span>نام:</span><span></span><span>تاریخ:</span><span></span><span>امضاء:</span><span></span></div><div class="sign"><span>شرح خدمات / پیگیری:</span><span></span><span>تاریخ:</span><span></span><span>امضاء:</span><span></span></div></div></div></section><footer class="bottom"><div>تحویل‌گیرنده:</div><div>سرپرست ایستگاه پمپاژ زیرزمینی:</div></footer></main></body></html>`;
}


function numOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function renderMeggerReport(report: ChannelSnapshot): string {
  const data = obj(report.payload);
  const letterNo = formatReportNumber(report.id, report.day);
  const temp = numOrNull(data.windingTemp);
  const windings = [
    { group: "استاتور", title: "U1", r30: data.statorU30, u30: data.statorU30Unit, r60: data.statorU, u60: data.statorU60Unit ?? data.unit, r10: data.statorU10, u10: data.statorU10Unit, dar: data.statorUDar, cap: data.statorUCapNf, pi: data.piStatorU },
    { group: "استاتور", title: "V1", r30: data.statorV30, u30: data.statorV30Unit, r60: data.statorV, u60: data.statorV60Unit ?? data.unit, r10: data.statorV10, u10: data.statorV10Unit, dar: data.statorVDar, cap: data.statorVCapNf, pi: data.piStatorV },
    { group: "استاتور", title: "W1", r30: data.statorW30, u30: data.statorW30Unit, r60: data.statorW, u60: data.statorW60Unit ?? data.unit, r10: data.statorW10, u10: data.statorW10Unit, dar: data.statorWDar, cap: data.statorWCapNf, pi: data.piStatorW },
    { group: "رتور", title: "U", r30: data.rotorU30, u30: data.rotorU30Unit, r60: data.rotorU, u60: data.rotorU60Unit ?? data.unit, r10: data.rotorU10, u10: data.rotorU10Unit, dar: data.rotorUDar, cap: data.rotorUCapNf, pi: data.piRotor },
    { group: "رتور", title: "V", r30: data.rotorV30, u30: data.rotorV30Unit, r60: data.rotorV, u60: data.rotorV60Unit ?? data.unit, r10: data.rotorV10, u10: data.rotorV10Unit, dar: data.rotorVDar, cap: data.rotorVCapNf, pi: data.piRotorV },
    { group: "رتور", title: "W", r30: data.rotorW30, u30: data.rotorW30Unit, r60: data.rotorW, u60: data.rotorW60Unit ?? data.unit, r10: data.rotorW10, u10: data.rotorW10Unit, dar: data.rotorWDar, cap: data.rotorWCapNf, pi: data.piRotorW },
  ].map((w) => ({ ...w, a: assessWinding({ r30: numOrNull(w.r30), r30Unit: w.u30, r60: numOrNull(w.r60), r60Unit: w.u60, r10: numOrNull(w.r10), r10Unit: w.u10, dar: numOrNull(w.dar), pi: numOrNull(w.pi) as number | null }, temp) }));
  const moisture = worstMoisture(windings.map((w) => w.a));
  const overall = windings.some((w) => w.a.result === "مردود") ? "مردود" : windings.some((w) => w.a.result === "مرزی") ? "مرزی" : windings.every((w) => w.a.result === "نامشخص") ? "نامشخص" : "قابل قبول";
  const rowHtml = (w: (typeof windings)[number]) => `<tr><td class="ltr"><b>${escape(w.title)}</b></td><td class="ltr">${escape(formatReading(numOrNull(w.r30), w.u30))}</td><td class="ltr"><b>${escape(formatReading(numOrNull(w.r60), w.u60))}</b></td><td class="ltr">${escape(formatReading(numOrNull(w.r10), w.u10))}</td><td class="ltr">${w.a.dar === null ? "—" : escape(w.a.dar)}</td><td class="ltr">${w.a.pi === null ? "—" : escape(w.a.pi)}</td><td class="ltr">${numOrNull(w.cap) === null ? "—" : escape(numOrNull(w.cap))}</td><td>${escape(w.a.result)}</td></tr>`;
  const tableHtml = (group: string, voltage: unknown) => `<h2>برگهٔ تست مقاومت عایقی (مگر) — ${escape(group)}${
    numOrNull(voltage) !== null ? ` <span class="ltr">(${escape(numOrNull(voltage))} VDC)</span>` : ""
  }</h2><table class="checklist megger-table"><thead><tr><th>سیم‌پیچ</th><th>مقاومت ۳۰ ثانیه</th><th>مقاومت ۱ دقیقه</th><th>مقاومت ۱۰ دقیقه</th><th>DAR</th><th>PI</th><th>ظرفیت خازنی (nF)</th><th>نتیجهٔ سیم‌پیچ</th></tr></thead><tbody>${windings.filter((w) => w.group === group).map(rowHtml).join("")}</tbody></table>`;
  const guide = MEGGER_GUIDE_LINES.map((line) => `<li>${escape(line)}</li>`).join("");
  const humidity = numOrNull(data.humidity);
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:"><title>${escape(report.title)}</title><style>${CHANNEL_REPORT_CSS}</style></head><body><main class="doc">${docLetterhead(letterNo, faDigits(report.day), pump(report.title))}<h1 class="doc-title">${escape(pump(report.title))}</h1><div class="meta-bar"><span><b>شماره گزارش:</b> ${escape(letterNo)}</span><span><b>تاریخ تست:</b> ${escape(report.day)}</span><span><b>شیفت / اپراتورها:</b> ${escape(report.operators)}</span><span><b>دمای سیم‌پیچ هنگام تست:</b> ${temp === null ? "—" : `${escape(temp)} °C`}</span>${humidity === null ? "" : `<span><b>رطوبت محیط:</b> ${escape(humidity)}٪</span>`}<span><b>وضعیت رطوبت سیم‌پیچ:</b> ${escape(MOISTURE_FA[moisture])}</span><span><b>نتیجهٔ کلی:</b> ${escape(overall)}</span></div>${tableHtml("استاتور", data.testVoltage)}${tableHtml("رتور", data.testVoltageRotor)}${data.note ? `<div class="para-box"><b>توضیحات:</b> ${escape(data.note)}</div>` : ""}<h2>راهنمای ارزیابی مقاومت عایقی</h2><div class="para-box"><ul style="margin:0;padding-inline-start:14px">${guide}</ul></div>${signFooter(report.operators)}<footer class="doc-foot">تولیدشده از سامانه پایش ایستگاه پمپاژ زیرزمینی</footer></main></body></html>`;
}

function renderRecordReport(report: ChannelSnapshot): string {
  const data = obj(report.payload);
  const letterNo = formatReportNumber(report.id, report.day);
  const rows = Object.entries(data)
    .filter(([key]) => !["id", "serviceId", "overhaulId"].includes(key))
    .map(([key, value]) => `<tr><th>${escape(fieldLabels[key] ?? key)}</th><td class="text-start">${escape(readable(value))}</td></tr>`)
    .join("");
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:"><title>${escape(report.title)}</title><style>${CHANNEL_REPORT_CSS}</style></head><body><main class="doc">${docLetterhead(letterNo, faDigits(report.day), pump(report.title))}<h1 class="doc-title">${escape(pump(report.title))}</h1><div class="meta-bar"><span><b>شماره گزارش:</b> ${escape(letterNo)}</span><span><b>تاریخ:</b> ${escape(report.day)}</span><span><b>انجام‌دهندگان:</b> ${escape(report.operators)}</span><span><b>زمان ثبت:</b> ${escape(report.createdAt)}</span></div><table><tbody>${rows}</tbody></table>${signFooter(report.operators)}<footer class="doc-foot">تولیدشده از سامانه پایش ایستگاه پمپاژ زیرزمینی</footer></main></body></html>`;
}

function renderMonthlyOperationsReport(report: ChannelSnapshot): string {
  const data = obj(report.payload);
  const letterNo = formatReportNumber(report.id, report.day);
  const equipment = obj(data.equipment);
  const pumps = list(data.pumpHours).map(obj);
  const rows = pumps.map((p) => `<tr><td class="ltr">${escape(p.pumpTag)}</td><td class="ltr">${escape(p.motorTag)}</td><td class="ltr">${p.hours === null || p.hours === undefined ? "0h" : escape(formatMotorHoursCompact(Number(p.hours)))}</td><td>${p.complete ? "کامل" : `${escape(p.knownDays)} از ${escape(p.monthDays)} روز`}</td></tr>`).join("");
  const manual = [["کمپرسور ۱ (ساعت)", equipment.compressor1], ["کمپرسور ۲ (ساعت)", equipment.compressor2], ["دیزل سولهٔ تهویه (ساعت)", equipment.dieselVentilation], ["دیزل داخل تونل (ساعت)", equipment.dieselTunnel]]
    .map(([label, value]) => `<tr><th>${escape(label)}</th><td class="ltr">${escape(value === null || value === undefined ? "نامشخص" : value)}</td></tr>`).join("");
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:"><title>${escape(report.title)}</title><style>${CHANNEL_REPORT_CSS}</style></head><body><main class="doc">${docLetterhead(letterNo, faDigits(report.day), pump(report.title))}<h1 class="doc-title">${escape(pump(report.title))}</h1><div class="meta-bar"><span><b>شماره گزارش:</b> ${escape(letterNo)}</span><span><b>ماه:</b> ${escape(data.month)}</span><span><b>ثبت‌کننده:</b> ${escape(report.operators)}</span></div><h2>جمع ماهانهٔ کارکرد پمپ‌های اصلی (ساعت)</h2><table><thead><tr><th>پمپ</th><th>موتور</th><th>ساعت ماهانه</th><th>پوشش داده</th></tr></thead><tbody>${rows}</tbody></table><h2>دبی کل ماهانه</h2><div class="para-box"><b>${data.monthlyFlow === null || data.monthlyFlow === undefined ? "نامشخص — توتالی ثبت نشده" : `${escape(data.monthlyFlow)} m³`}</b></div><h2>اعداد ثبت‌شدهٔ دستی (ساعت)</h2><table><tbody>${manual}</tbody></table>${signFooter(report.operators)}<footer class="doc-foot">تولیدشده از سامانه پایش ایستگاه پمپاژ زیرزمینی</footer></main></body></html>`;
}

function renderMotorHoursReport(report: ChannelSnapshot): string {
  const data = obj(report.payload);
  const letterNo = formatReportNumber(report.id, report.day);
  const monthly = list(data.monthly).map(obj);
  const daily = list(data.daily).map(obj);
  const summaryRows = monthly.map((m) => `<tr><td class="ltr">${escape(m.pumpTag)}</td><td class="ltr">${escape(m.tag)}</td><td class="ltr"><b>${escape(formatMotorHoursCompact(Number(m.hours ?? 0)))}</b></td><td>${escape(m.elapsedDays ?? m.knownDays)} از ${escape(m.monthDays)} روز</td></tr>`).join("");
  const headers = list(daily[0]?.motors).map((m) => `<th>${escape(obj(m).pumpTag)}</th>`).join("");
  const dailyRows = daily.map((row) => {
    const cells = list(row.motors).map((m) => {
      const entry = obj(m);
      return `<td class="ltr">${entry.future || entry.hours === null || entry.hours === undefined ? "—" : `${escape(formatMotorHoursCompact(Number(entry.hours)))}${entry.partial ? " *" : ""}`}</td>`;
    }).join("");
    return `<tr><td class="ltr">${escape(row.day)}</td>${cells}</tr>`;
  }).join("");
  const footerTotals = monthly.map((m) => `<td class="ltr"><b>${escape(formatMotorHoursCompact(Number(m.hours ?? 0)))}</b></td>`).join("");
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:"><title>${escape(report.title)}</title><style>${CHANNEL_REPORT_CSS}</style></head><body><main class="doc">${docLetterhead(letterNo, faDigits(report.day), pump(report.title))}<h1 class="doc-title">${escape(pump(report.title))}</h1><div class="meta-bar"><span><b>شماره گزارش:</b> ${escape(letterNo)}</span><span><b>ماه:</b> ${escape(data.month)}</span><span><b>تهیه‌کننده:</b> ${escape(report.operators)}</span></div><h2>توتال کارکرد ماهانهٔ هر موتور</h2><table class="dense"><thead><tr><th>پمپ</th><th>موتور</th><th>توتال کارکرد در ماه</th><th>بازهٔ محاسبه</th></tr></thead><tbody>${summaryRows}</tbody></table><h2>کارکرد روزانهٔ هر موتور از یکم تا آخر ماه</h2><div class="scroll"><table class="dense"><thead><tr><th>تاریخ</th>${headers}</tr></thead><tbody>${dailyRows}<tr><th>جمع ماه هر موتور</th>${footerTotals}</tr></tbody></table></div><p class="note">* کارکرد روز جاری تا لحظهٔ تهیهٔ گزارش محاسبه شده است.</p>${signFooter(report.operators)}<footer class="doc-foot">تولیدشده از سامانه پایش ایستگاه پمپاژ زیرزمینی</footer></main></body></html>`;
}

function renderMonthlyTotalsReport(report: ChannelSnapshot): string {
  const data = obj(report.payload);
  const letterNo = formatReportNumber(report.id, report.day);
  const rows = list(data.rows).map(obj).map((r) => `<tr><td class="ltr">${escape(r.d)}</td><td class="ltr">${escape(r.day)}</td><td class="ltr"><b>${r.value === null || r.value === undefined ? "—" : escape(Number(r.value).toLocaleString("en-US"))}</b></td></tr>`).join("");
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:"><title>${escape(report.title)}</title><style>${CHANNEL_REPORT_CSS}</style></head><body><main class="doc">${docLetterhead(letterNo, faDigits(report.day), pump(report.title))}<h1 class="doc-title">${escape(pump(report.title))}</h1><div class="meta-bar"><span><b>شماره گزارش:</b> ${escape(letterNo)}</span><span><b>ماه:</b> ${escape(data.monthLabel)}</span><span><b>ثبت‌شده:</b> ${escape(data.count)} از ${escape(data.days)} روز</span><span><b>جمع کل:</b> ${escape(Number(data.sum ?? 0).toLocaleString("en-US"))} m³</span></div><table class="dense"><thead><tr><th>روز</th><th>تاریخ</th><th>مقدار توتال دبی (m³)</th></tr></thead><tbody>${rows}<tr><th colspan="2">جمع کل ${escape(data.monthLabel)}</th><td class="ltr"><b>${escape(Number(data.sum ?? 0).toLocaleString("en-US"))} m³</b></td></tr></tbody></table>${signFooter(report.operators)}<footer class="doc-foot">تولیدشده از سامانه پایش ایستگاه پمپاژ زیرزمینی</footer></main></body></html>`;
}

function renderRegistryReport(report: ChannelSnapshot): string {
  const data = obj(report.payload);
  const letterNo = formatReportNumber(report.id, report.day);
  const items = list(data.items).map(obj);
  const rows = items.map((e) => `<tr><td class="ltr">${escape(e.tag)}</td><td class="text-start">${escape(e.name)}</td><td>${escape(e.category)}</td><td>${escape(e.spec)}</td><td>${escape(e.statusFa)}</td></tr>`).join("");
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:"><title>${escape(report.title)}</title><style>${CHANNEL_REPORT_CSS}</style></head><body><main class="doc">${docLetterhead(letterNo, faDigits(report.day), pump(report.title))}<h1 class="doc-title">${escape(pump(report.title))}</h1><div class="meta-bar"><span><b>شماره گزارش:</b> ${escape(letterNo)}</span><span><b>دامنه:</b> ${escape(data.scope)}</span><span><b>تعداد تجهیزات:</b> ${escape(items.length)}</span><span><b>تاریخ:</b> ${escape(report.day)}</span></div><table class="dense"><thead><tr><th>تگ</th><th>نام تجهیز</th><th>دسته</th><th>مشخصات</th><th>وضعیت</th></tr></thead><tbody>${rows || '<tr><td colspan="5">—</td></tr>'}</tbody></table>${signFooter(report.operators)}<footer class="doc-foot">تولیدشده از سامانه پایش ایستگاه پمپاژ زیرزمینی</footer></main></body></html>`;
}

function renderTrendReport(report: ChannelSnapshot): string {
  const data = obj(report.payload);
  const stats = obj(data.stats);
  const letterNo = formatReportNumber(report.id, report.day);
  const points = list(data.points).slice(0, 200).map(obj);
  const rows = points.map((p) => `<tr><td class="ltr">${escape(p.day || p.x)}</td><td>${escape(p.slotLabel ?? p.x)}</td><td class="ltr"><b>${escape(p.y)}</b></td><td>${escape(p.shift)}</td></tr>`).join("");
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:"><title>${escape(report.title)}</title><style>${CHANNEL_REPORT_CSS}</style></head><body><main class="doc">${docLetterhead(letterNo, faDigits(report.day), pump(report.title))}<h1 class="doc-title">${escape(pump(report.title))}</h1><div class="meta-bar"><span><b>شماره گزارش:</b> ${escape(letterNo)}</span><span><b>بازه:</b> ${escape(data.from)} تا ${escape(data.to)}</span><span><b>میانگین:</b> ${escape(stats.avg)}</span><span><b>کمینه/بیشینه:</b> ${escape(stats.min)} / ${escape(stats.max)}</span></div><table class="dense"><thead><tr><th>تاریخ</th><th>بازه / تجهیز</th><th>مقدار (${escape(data.unit)})</th><th>شیفت / توضیح</th></tr></thead><tbody>${rows || '<tr><td colspan="4">—</td></tr>'}</tbody></table>${signFooter(report.operators)}<footer class="doc-foot">تولیدشده از سامانه پایش ایستگاه پمپاژ زیرزمینی</footer></main></body></html>`;
}

export function renderChannelReport(report: ChannelSnapshot): string {
  if (report.kind === "repair_request") return renderRepairRequestReport(report);
  if (report.kind === "monthly_operations") return renderMonthlyOperationsReport(report);
  if (report.kind === "motor_hours") return renderMotorHoursReport(report);
  if (report.kind === "monthly_totals") return renderMonthlyTotalsReport(report);
  if (report.kind === "registry") return renderRegistryReport(report);
  if (report.kind === "trend") return renderTrendReport(report);
  if (report.kind === "megger") return renderMeggerReport(report);
  if (report.kind !== "daily" && report.kind !== "aux") {
    if (!["motor_service", "motor_overhaul", "motor_state", "megger", "oil", "pm", "assistant_manual"].includes(report.kind)) throw new Error("ارسال فایل برای این نوع گزارش پشتیبانی نمی‌شود");
    return renderRecordReport(report);
  }
  const d = obj(report.payload);
  const note = parseManualReport(typeof d.note === "string" ? d.note : "");
  const process = list(d.process).map(obj);
  const suppliedLabels = list(d.intervalLabels).map(String);
  const slotCount = suppliedLabels.length || list(process[0]?.byInterval).length || 4;
  const slotLabels = suppliedLabels.length
    ? suppliedLabels
    : slotCount === 6
      ? ["۷ تا ۱۱", "۱۱ تا ۱۵", "۱۵ تا ۱۹", "۱۹ تا ۲۳", "۲۳ تا ۳", "۳ تا ۷"]
      : ["۱۲:۰۰", "۱۸:۰۰", "۲۴:۰۰", "۰۶:۰۰"];
  const inspectionRows = note.checks ?? Array.from({ length: 8 }, () => "00000000");
  const inspection = `<h2>چک‌لیست بازدید روزانهٔ پمپ‌ها</h2><p class="note">✓ بازدید انجام شده؛ خانهٔ خالی به معنی تأیید سلامت نیست.</p><table class="checklist"><thead><tr><th>پمپ</th>${INSPECTION_ITEMS.map((x) => `<th>${escape(x)}</th>`).join("")}</tr></thead><tbody>${inspectionRows.map((row, i) => `<tr><td>P-${String(i + 1).padStart(2, "0")}</td>${INSPECTION_ITEMS.map((_x, j) => `<td class="${row[j] === "1" ? "checked" : "unchecked"}">${row[j] === "1" ? "✓" : "✕"}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  const processRows = process.map((p) => {
    const values = list(p.byInterval);
    return `<tr><td class="ltr">${escape(p.tag)}</td><td class="text-start">${escape(p.label)}${p.out ? " *" : ""}</td>${Array.from({ length: slotCount }, (_, i) => `<td class="ltr">${escape(values[i])}</td>`).join("")}<td>${escape(p.unit)}</td></tr>`;
  }).join("");
  const equipmentRows = list(d.equipment).map((v) => {
    const e = obj(v);
    const statusFa = text(e.statusFa);
    const cls = statusFa.includes("آماده") ? "st-ok" : statusFa.includes("سرویس") ? "st-warn" : "";
    return `<tr><td class="ltr">${escape(e.tag)}</td><td class="text-start">${escape(e.name)}</td><td>${escape(e.category)}</td><td><span class="st ${cls}">${escape(statusFa)}</span></td><td class="text-start">${escape(e.description)}</td></tr>`;
  }).join("");
  const services = list(d.serviceReports).map((v) => {
    const r = obj(v);
    return `<tr><td class="ltr">${escape(r.tag)}</td><td class="text-start">${escape(serviceReason(r.reason, r.kind))}</td><td>${escape(r.operator)}</td><td class="ltr">${escape(r.at)}</td></tr>`;
  }).join("");
  const letterNo = formatReportNumber(report.id, report.day);
  const header = docLetterhead(letterNo, faDigits(report.day), pump(report.title));
  const meta = `<div class="meta-bar"><span><b>شماره:</b> ${escape(letterNo)}</span><span><b>تاریخ:</b> ${escape(report.day)}</span><span><b>شیفت:</b> ${escape(report.operators)}</span><span><b>زمان تولید:</b> ${escape(report.createdAt)}</span></div>`;
  const processSection = `<h2>پارامترهای فرآیندی</h2><div class="scroll"><table class="dense"><thead><tr><th style="width:68px">تگ</th><th>پارامتر</th>${slotLabels.map((label) => `<th>ساعت ${escape(label)}</th>`).join("")}<th style="width:42px">واحد</th></tr></thead><tbody>${processRows}<tr><td class="ltr">TOTAL-FIT</td><td class="text-start"><b>توتال روزانه دبی</b></td><td class="ltr" colspan="${slotCount}"><b>${escape(d.total)}</b></td><td>m³</td></tr></tbody></table></div><p class="note">* ستاره به معنی خارج‌بودن آخرین مقدار ثبت‌شده از ست‌پوینت است.</p>`;
  const legacyProcess = process.filter((p) => list(p.legacyByInterval).some((value) => value !== null && value !== undefined));
  const legacyReadingsSection = legacyProcess.length
    ? `<h2>ثبت‌های تاریخی با بازه‌های چهار ساعتهٔ قدیمی</h2><div class="scroll"><table><thead><tr><th>تگ</th><th>پارامتر</th>${["۷ تا ۱۱", "۱۱ تا ۱۵", "۱۵ تا ۱۹", "۱۹ تا ۲۳", "۲۳ تا ۳", "۳ تا ۷"].map((label) => `<th>${label}</th>`).join("")}</tr></thead><tbody>${legacyProcess.map((p) => `<tr><td dir="ltr">${escape(p.tag)}</td><td class="text-start">${escape(p.label)}</td>${Array.from({ length: 6 }, (_, i) => `<td>${escape(list(p.legacyByInterval)[i])}</td>`).join("")}</tr>`).join("")}</tbody></table></div><p class="note">این جزئیات تاریخی جداگانه حفظ شده‌اند؛ ثبت‌های روزهای قدیمی در پایگاه داده تغییر یا حذف نشده‌اند.</p>`
    : "";
  const motorSection = `<h2>وضعیت موتورهای اصلی</h2><table class="dense"><tbody><tr><th>تعداد موتورهای روشن</th><td class="text-start"><b>${escape(list(d.motorsOn).length)}</b> — ${escape(joined(d.motorsOn))}</td></tr><tr><th>خاموش / آماده</th><td class="text-start ltr">${escape(joined(d.motorsOff))}</td></tr><tr><th>در سرویس</th><td class="text-start ltr">${escape(joined(d.motorsService))}</td></tr></tbody></table>`;
  const legacyFailures = note.failures.trim() ? `<h2>عیب‌ها و موارد پیگیری (سوابق پیشین)</h2><div class="para-box">${escape(reportLines(note.failures))}</div>` : "";
  const manualSection = `<h2>گزارش دستی اپراتور</h2><div class="para-box"><b>شرح عملیات انجام‌شده:</b>\n${escape(reportLines(note.operations))}</div>${legacyFailures}`;
  const auxiliarySection = `<h2>تجهیزات جانبی</h2><div class="scroll"><table><thead><tr><th>تگ</th><th>نام</th><th>دسته</th><th>وضعیت</th><th>توضیح</th></tr></thead><tbody>${equipmentRows || '<tr><td colspan="5">—</td></tr>'}</tbody></table></div><h2>گزارش‌های سرویس</h2><div class="scroll"><table><thead><tr><th>تگ</th><th>شرح</th><th>اپراتور</th><th>زمان</th></tr></thead><tbody>${services || '<tr><td colspan="4">—</td></tr>'}</tbody></table></div>`;
  const isDaily = report.kind === "daily";
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:"><title>${escape(report.title)}</title><style>${CHANNEL_REPORT_CSS}</style></head><body><main class="doc">${header}<h1 class="doc-title">${escape(report.title)}</h1>${meta}${d.empty === true ? '<p class="warn-note">گزارشی ثبت نگردیده — داده‌ای برای این تاریخ وارد نشده است</p>' : ""}${processSection}${legacyReadingsSection}${motorSection}${inspection}${manualSection}${isDaily ? "" : auxiliarySection}${signFooter(report.operators)}<footer class="doc-foot">تولیدشده از سامانه پایش ایستگاه پمپاژ زیرزمینی</footer></main></body></html>`;
}

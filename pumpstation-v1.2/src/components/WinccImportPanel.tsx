"use client";

import { useEffect, useRef, useState } from "react";
import { useApp } from "./context";
import { Icon, Panel } from "./ui";

export type WinccTargetOption = {
  id: string;
  label: string;
  group: "process" | "total" | "motor_current" | "motor_temp" | "motor_other";
  target: { scope: "process" | "motor" | "total" };
};

export type WinccDiscoveredTag = {
  rawTag: string;
  count: number;
  hourlyCount: number;
  samples: string[];
  targetId: string;
  autoMatched: boolean;
  isDiagnostic?: boolean;
};

export type WinccHourlyPoint = {
  lineNo: number;
  rawTag: string;
  targetId: string;
  rawTime: string;
  jalaliDay: string;
  gregorianDay: string;
  hour1to24: number;
  hourLabel: string;
  opDay: string;
  intervalIndex: number;
  value: number;
  offsetSec: number;
};

export type WinccHourlyPivotRow = {
  jalaliDay: string;
  gregorianDay: string;
  rawTag: string;
  targetId: string;
  hours: Record<number, number | null>;
  count: number;
};

export type WinccPreviewRecord = {
  lineNo: number;
  rawTag: string;
  day: string;
  intervalIndex: number;
  intervalLabel: string;
  scope: "process" | "motor" | "total";
  tag: string;
  param: string;
  value: number;
};

export type WinccPreviewData = {
  fileName: string;
  format: "long" | "wide" | "bulk_csv" | "trend_pairs";
  delimiter: string;
  samplingMode: "hourly" | "shifts" | "all";
  totalDataRows: number;
  validRecordCount: number;
  hourlyCount: number;
  minDay: string | null;
  maxDay: string | null;
  discoveredTags: WinccDiscoveredTag[];
  hourlyRows: WinccHourlyPoint[];
  hourlyPivot: WinccHourlyPivotRow[];
  previewRows: WinccPreviewRecord[];
  warnings: string[];
};

const HOURS_1_TO_24 = Array.from({ length: 24 }, (_, i) => i + 1);

function formatLabel(fmt: WinccPreviewData["format"]) {
  if (fmt === "trend_pairs") return "خروجی Trend WinCC (ستون جفتی Time / ValueY)";
  if (fmt === "long") return "جدولی سطربه‌سطر WinCC (VarName / Time / Value)";
  if (fmt === "wide") return "جدولی چندستونه WinCC (زمان + تگ‌ها)";
  return "CSV گروهی استاندارد";
}

function tagBadge(t: WinccDiscoveredTag, currentTarget: string) {
  if (t.isDiagnostic && currentTarget === "ignore") return { text: "ستون وضعیت (نادیده)", cls: "info" };
  if (!currentTarget || currentTarget === "ignore") return { text: "تطبیق‌نیافته", cls: "warn" };
  if (t.autoMatched) return { text: "خودکار", cls: "ok" };
  return { text: "نگاشت‌شده", cls: "info" };
}

function csvEscape(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? "" : String(v);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function buildInitialMappings(previewData: WinccPreviewData | null | undefined): Record<string, string> {
  if (!previewData) return {};
  const map: Record<string, string> = {};
  for (const t of previewData.discoveredTags) {
    map[t.rawTag] = t.targetId || "ignore";
  }
  return map;
}

export default function WinccImportPanel({
  initialOsPreview,
  initialTargetOptions,
  onClearOsPreview,
  onOsCommitted,
}: {
  initialOsPreview?: { fileName: string; preview: WinccPreviewData } | null;
  initialTargetOptions?: WinccTargetOption[];
  onClearOsPreview?: () => void;
  onOsCommitted?: () => void;
}) {
  const { toast, refresh } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [osFileName, setOsFileName] = useState<string | null>(initialOsPreview?.fileName ?? null);
  const [tzMode, setTzMode] = useState<"tehran" | "utc">("tehran");
  const [samplingMode, setSamplingMode] = useState<"hourly" | "shifts" | "all">("hourly");
  const [hourlyView, setHourlyView] = useState<"pivot" | "list">("pivot");
  const [mappings, setMappings] = useState<Record<string, string>>(() => buildInitialMappings(initialOsPreview?.preview));
  const [saveMappings, setSaveMappings] = useState(true);
  const [targetOptions, setTargetOptions] = useState<WinccTargetOption[]>(initialTargetOptions ?? []);
  const [preview, setPreview] = useState<WinccPreviewData | null>(initialOsPreview?.preview ?? null);
  const [loading, setLoading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [commitMessage, setCommitMessage] = useState("");

  useEffect(() => {
    if (targetOptions.length > 0) return;
    void fetch("/api/wincc-import", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => {
        if (j?.ok && Array.isArray(j.targetOptions)) {
          setTargetOptions(j.targetOptions);
        }
      })
      .catch(() => {});
  }, [targetOptions.length]);

  async function runPreview(opts: {
    file?: File | null;
    osName?: string | null;
    tz: "tehran" | "utc";
    sampling: "hourly" | "shifts" | "all";
    map: Record<string, string>;
  }) {
    setLoading(true);
    setCommitMessage("");
    try {
      let res: Response;
      if (opts.osName) {
        res = await fetch("/api/wincc-os", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "previewFile",
            fileName: opts.osName,
            tzMode: opts.tz,
            samplingMode: opts.sampling,
            mappings: opts.map,
          }),
        });
      } else if (opts.file) {
        const fd = new FormData();
        fd.append("file", opts.file);
        fd.append("mode", "preview");
        fd.append("tzMode", opts.tz);
        fd.append("samplingMode", opts.sampling);
        fd.append("mappings", JSON.stringify(opts.map));
        res = await fetch("/api/wincc-import", { method: "POST", body: fd });
      } else {
        return;
      }

      const j = await res.json();
      if (!res.ok || !j?.ok) {
        toast(j?.error || "خطا در تحلیل فایل WinCC", "error");
        return;
      }
      setPreview(j.preview);
      if (Array.isArray(j.targetOptions)) setTargetOptions(j.targetOptions);
      setMappings(buildInitialMappings(j.preview));
    } catch {
      toast("خطا در ارتباط با سرور هنگام بررسی فایل", "error");
    } finally {
      setLoading(false);
    }
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > 50 * 1024 * 1024) {
      toast("حداکثر حجم مجاز فایل ۵۰ مگابایت است", "error");
      return;
    }
    setOsFileName(null);
    onClearOsPreview?.();
    setSelectedFile(f);
    setMappings({});
    await runPreview({ file: f, tz: tzMode, sampling: samplingMode, map: {} });
  }

  async function handleMappingChange(rawTag: string, targetId: string) {
    const next = { ...mappings, [rawTag]: targetId };
    setMappings(next);
    if (osFileName || selectedFile) {
      await runPreview({ file: selectedFile, osName: osFileName, tz: tzMode, sampling: samplingMode, map: next });
    }
  }

  async function handleTzChange(nextTz: "tehran" | "utc") {
    setTzMode(nextTz);
    if (osFileName || selectedFile) {
      await runPreview({ file: selectedFile, osName: osFileName, tz: nextTz, sampling: samplingMode, map: mappings });
    }
  }

  async function handleSamplingChange(nextSampling: "hourly" | "shifts" | "all") {
    setSamplingMode(nextSampling);
    if (osFileName || selectedFile) {
      await runPreview({ file: selectedFile, osName: osFileName, tz: tzMode, sampling: nextSampling, map: mappings });
    }
  }

  function downloadHourlyCsv(kind: "pivot" | "list") {
    if (!preview || !preview.hourlyRows.length) return;
    let csv = "";
    if (kind === "pivot") {
      const header = ["تاریخ شمسی", "تاریخ میلادی", "سری / تگ", "تگ مقصد", ...HOURS_1_TO_24.map((h) => `${h}:00`)];
      const lines = [header.map(csvEscape).join(",")];
      for (const row of preview.hourlyPivot) {
        const vals = HOURS_1_TO_24.map((h) => (row.hours[h] === undefined || row.hours[h] === null ? "" : row.hours[h]));
        lines.push([row.jalaliDay, row.gregorianDay, row.rawTag, row.targetId === "ignore" ? "" : row.targetId, ...vals].map(csvEscape).join(","));
      }
      csv = lines.join("\r\n");
    } else {
      const header = ["تاریخ شمسی", "تاریخ میلادی", "ساعت", "زمان خام فایل", "سری / تگ", "تگ مقصد", "مقدار"];
      const lines = [header.map(csvEscape).join(",")];
      for (const h of preview.hourlyRows) {
        lines.push([h.jalaliDay, h.gregorianDay, h.hourLabel, h.rawTime, h.rawTag, h.targetId === "ignore" ? "" : h.targetId, h.value].map(csvEscape).join(","));
      }
      csv = lines.join("\r\n");
    }
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const base = preview.fileName.replace(/\.[^.]+$/, "");
    a.href = url;
    a.download = `${base}-24h-${kind}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleCommit() {
    const hasMappedHourly = preview ? preview.hourlyRows.some((h) => h.targetId && h.targetId !== "ignore") : false;
    if ((!selectedFile && !osFileName) || !preview || (preview.validRecordCount === 0 && !hasMappedHourly)) return;
    setCommitting(true);
    setCommitMessage("");
    try {
      let res: Response;
      if (osFileName) {
        res = await fetch("/api/wincc-os", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "importFile",
            fileName: osFileName,
            tzMode,
            samplingMode,
            mappings,
            saveMappings,
          }),
        });
      } else if (selectedFile) {
        const fd = new FormData();
        fd.append("file", selectedFile);
        fd.append("mode", "commit");
        fd.append("tzMode", tzMode);
        fd.append("samplingMode", samplingMode);
        fd.append("mappings", JSON.stringify(mappings));
        fd.append("saveMappings", String(saveMappings));
        res = await fetch("/api/wincc-import", { method: "POST", body: fd });
      } else {
        return;
      }

      const j = await res.json();
      if (!res.ok || !j?.ok) {
        toast(j?.error || "خطا در ثبت داده‌های WinCC", "error");
        return;
      }
      setCommitMessage(j.message || "داده‌ها با موفقیت ثبت شدند");
      toast(j.message || "داده‌های WinCC ثبت شدند", "ok");
      if (osFileName) onOsCommitted?.();
      await refresh();
    } catch {
      toast("خطا در ارتباط با سرور هنگام ثبت نهایی", "error");
    } finally {
      setCommitting(false);
    }
  }

  const processOpts = targetOptions.filter((o) => o.group === "process");
  const totalOpts = targetOptions.filter((o) => o.group === "total");
  const motorCurrentOpts = targetOptions.filter((o) => o.group === "motor_current");
  const motorTempOpts = targetOptions.filter((o) => o.group === "motor_temp");
  const motorOtherOpts = targetOptions.filter((o) => o.group === "motor_other");
  const mappedHourlyCount = preview
    ? preview.hourlyRows.filter((h) => h.targetId && h.targetId !== "ignore").length
    : 0;
  const unmappedCount = preview
    ? preview.discoveredTags.filter((t) => !t.isDiagnostic && (!t.targetId || t.targetId === "ignore")).length
    : 0;

  return (
    <Panel
      title="تحلیل، استخراج ۲۴ ساعته و ورود فایل WinCC (CSV / Excel / ZIP)"
      icon="upload"
      hint={osFileName ? `در حال بررسی فایل «${osFileName}» از پوشهٔ اشتراکی OS` : "انتخاب فایل دستی از این رایانه یا انتخاب مستقیم فایل از پوشهٔ اشتراکی OS در بالا"}
    >
      <div className="row" style={{ gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.tsv,.txt,.xlsx,.zip"
          style={{ display: "none" }}
          onChange={handleFileChange}
        />
        <button
          type="button"
          className="btn primary"
          disabled={loading || committing}
          onClick={() => fileRef.current?.click()}
        >
          <Icon name="upload" size={14} />
          {loading
            ? "در حال پردازش فایل..."
            : selectedFile
              ? `تغییر فایل محلی (${selectedFile.name})`
              : "انتخاب فایل از این رایانه"}
        </button>

        {osFileName && (
          <span className="badge info" style={{ fontSize: 12.5, padding: "5px 10px" }}>
            منبع فعال: پوشهٔ اشتراکی OS — <b dir="ltr">{osFileName}</b>
          </span>
        )}

        <label className="row tiny" style={{ gap: 6, alignItems: "center" }}>
          <span>فیلتر زمانی:</span>
          <select
            className="input"
            style={{ width: "auto", minWidth: 230 }}
            value={samplingMode}
            disabled={loading || committing}
            onChange={(e) => {
              const v = e.target.value;
              void handleSamplingChange(v === "shifts" ? "shifts" : v === "all" ? "all" : "hourly");
            }}
          >
            <option value="hourly">ساعتی (۲۴ عدد در روز — ۱:۰۰ تا ۲۴:۰۰)</option>
            <option value="shifts">فقط ۴ نوبت ثبت سامانه (۱۲ / ۱۸ / ۲۴ / ۰۶)</option>
            <option value="all">همهٔ رکوردهای فایل (بدون فیلتر ساعتی)</option>
          </select>
        </label>

        <label className="row tiny" style={{ gap: 6, alignItems: "center" }}>
          <span>منطقهٔ زمانی فایل:</span>
          <select
            className="input"
            style={{ width: "auto", minWidth: 175 }}
            value={tzMode}
            disabled={loading || committing}
            onChange={(e) => handleTzChange(e.target.value === "utc" ? "utc" : "tehran")}
          >
            <option value="tehran">وقت محلی ایران (تهران)</option>
            <option value="utc">UTC (تبدیل به تهران)</option>
          </select>
        </label>

        <label className="row tiny" style={{ gap: 6, alignItems: "center", cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={saveMappings}
            onChange={(e) => setSaveMappings(e.target.checked)}
          />
          <span>ذخیرهٔ نگاشت تگ‌ها برای دفعات بعد</span>
        </label>
      </div>

      {!preview && (
        <div className="note" style={{ marginTop: 10 }}>
          می‌توانید یک فایل خروجی WinCC (مانند <code>Control1.zip</code> یا <code>.csv</code> / <code>.xlsx</code>) را از بالا از داخل <strong>پوشهٔ اشتراکی سیستم OS</strong> انتخاب کنید یا از دکمهٔ «انتخاب فایل از این رایانه» بارگذاری نمایید.
          در حالت پیش‌فرض، از بین تمام ثانیه‌ها فقط <strong>۲۴ عدد رأس هر ساعت (۱:۰۰ تا ۲۴:۰۰)</strong> برای هر روز استخراج می‌شود.
        </div>
      )}

      {preview && (
        <div style={{ marginTop: 12, display: "grid", gap: 12 }}>
          <div className="kpi-grid">
            <div className="kpi">
              <div className="v" style={{ color: "var(--accent)", fontSize: 14 }}>{formatLabel(preview.format)}</div>
              <div className="l">ساختار تشخیص‌داده‌شده</div>
            </div>
            <div className="kpi">
              <div className="v">{preview.totalDataRows.toLocaleString("en-US")}</div>
              <div className="l">کل سطرهای فایل ورودی</div>
            </div>
            <div className="kpi">
              <div className="v" style={{ color: "var(--green)" }}>{preview.hourlyCount.toLocaleString("en-US")}</div>
              <div className="l">اعداد ساعتی استخراج‌شده (۲۴ عدد/روز)</div>
            </div>
            <div className="kpi">
              <div className="v" style={{ color: unmappedCount > 0 ? "var(--amber)" : "var(--green)" }}>
                {preview.validRecordCount.toLocaleString("en-US")}
              </div>
              <div className="l">رکورد نگاشت‌شده آمادهٔ ثبت در سامانه</div>
            </div>
            <div className="kpi">
              <div className="v mono" style={{ fontSize: 15 }}>
                {preview.minDay && preview.maxDay ? `${preview.minDay} تا ${preview.maxDay}` : "—"}
              </div>
              <div className="l">بازهٔ تاریخ شمسی</div>
            </div>
          </div>

          {preview.hourlyRows.length > 0 && (
            <div style={{ display: "grid", gap: 8 }}>
              <div className="row" style={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <div className="tiny" style={{ fontWeight: 700 }}>
                  اعداد ساعتی استخراج‌شده (رأس ساعت ۱:۰۰ تا ۲۴:۰۰ — هر روز ۲۴ عدد):
                </div>
                <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className={`btn tiny ${hourlyView === "pivot" ? "primary" : ""}`}
                    onClick={() => setHourlyView("pivot")}
                  >
                    جدول ۲۴ ساعته (۱ تا ۲۴ در یک ردیف)
                  </button>
                  <button
                    type="button"
                    className={`btn tiny ${hourlyView === "list" ? "primary" : ""}`}
                    onClick={() => setHourlyView("list")}
                  >
                    فهرست ساعت‌به‌ساعت ({preview.hourlyRows.length})
                  </button>
                  <button type="button" className="btn tiny" onClick={() => downloadHourlyCsv("pivot")}>
                    <Icon name="download" size={13} /> دانلود جدول ۲۴ ساعته (CSV)
                  </button>
                  <button type="button" className="btn tiny" onClick={() => downloadHourlyCsv("list")}>
                    <Icon name="download" size={13} /> دانلود لیست ساعتی (CSV)
                  </button>
                </div>
              </div>

              {hourlyView === "pivot" ? (
                <div className="table-wrap" style={{ maxHeight: 300 }}>
                  <table className="data">
                    <thead>
                      <tr>
                        <th>تاریخ شمسی</th>
                        <th>تاریخ میلادی</th>
                        <th>سری / تگ</th>
                        <th>تعداد</th>
                        {HOURS_1_TO_24.map((h) => (
                          <th key={h} className="mono">{h}:00</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {preview.hourlyPivot.map((row) => (
                        <tr key={`${row.gregorianDay}-${row.rawTag}`}>
                          <td className="mono tiny">{row.jalaliDay}</td>
                          <td className="mono tiny">{row.gregorianDay}</td>
                          <td className="mono tiny" dir="ltr">{row.rawTag}</td>
                          <td className="mono tiny">{row.count}/24</td>
                          {HOURS_1_TO_24.map((h) => (
                            <td key={h} className="mono tiny">
                              {row.hours[h] === undefined || row.hours[h] === null ? "—" : row.hours[h]}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="table-wrap" style={{ maxHeight: 300 }}>
                  <table className="data">
                    <thead>
                      <tr>
                        <th>تاریخ شمسی</th>
                        <th>تاریخ میلادی</th>
                        <th>ساعت</th>
                        <th>زمان در فایل</th>
                        <th>سری / تگ</th>
                        <th>مقدار</th>
                        <th>تغییر از ساعت قبل (Δ)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.hourlyRows.map((h, i) => {
                        let prevVal: number | null = null;
                        for (let j = i - 1; j >= 0; j -= 1) {
                          if (preview.hourlyRows[j].rawTag === h.rawTag) {
                            prevVal = preview.hourlyRows[j].value;
                            break;
                          }
                        }
                        const delta = prevVal !== null ? Math.round((h.value - prevVal) * 100) / 100 : null;
                        return (
                          <tr key={`${h.gregorianDay}-${h.hour1to24}-${h.rawTag}-${i}`}>
                            <td className="mono tiny">{h.jalaliDay}</td>
                            <td className="mono tiny">{h.gregorianDay}</td>
                            <td className="mono tiny">{h.hourLabel}</td>
                            <td className="mono tiny" dir="ltr">{h.rawTime}</td>
                            <td className="mono tiny" dir="ltr">{h.rawTag}</td>
                            <td className="mono tiny" style={{ fontWeight: 700 }}>{h.value}</td>
                            <td className="mono tiny" dir="ltr" style={{ color: delta === null || delta === 0 ? "var(--dim)" : delta > 0 ? "var(--accent)" : "var(--amber)" }}>
                              {delta === null ? "—" : delta > 0 ? `+${delta}` : String(delta)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {preview.warnings.length > 0 && (
            <div className="note warn-note">
              <strong>توضیحات / هشدارهای بررسی فایل:</strong>
              <ul style={{ margin: "6px 0 0", paddingInlineStart: 18 }}>
                {preview.warnings.slice(0, 8).map((w, i) => (
                  <li key={i} className="tiny">{w}</li>
                ))}
                {preview.warnings.length > 8 && (
                  <li className="tiny">و {preview.warnings.length - 8} مورد دیگر...</li>
                )}
              </ul>
            </div>
          )}

          {preview.discoveredTags.length > 0 && (
            <div>
              <div className="tiny" style={{ fontWeight: 700, marginBottom: 6 }}>
                نگاشت سری‌ها / تگ‌های فایل WinCC به پارامترهای سامانه:
              </div>
              <div className="table-wrap" style={{ maxHeight: 260 }}>
                <table className="data">
                  <thead>
                    <tr>
                      <th>تگ / سری در فایل WinCC</th>
                      <th>کل سطرها</th>
                      <th>اعداد ساعتی</th>
                      <th>نمونه مقدار</th>
                      <th>تگ / پارامتر مقصد در سامانه</th>
                      <th>وضعیت</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.discoveredTags.map((t) => {
                      const currentTarget = mappings[t.rawTag] ?? t.targetId ?? "ignore";
                      const badge = tagBadge(t, currentTarget);
                      return (
                        <tr key={t.rawTag}>
                          <td className="mono tiny" dir="ltr">{t.rawTag}</td>
                          <td className="mono tiny">{t.count.toLocaleString("en-US")}</td>
                          <td className="mono tiny">{t.hourlyCount.toLocaleString("en-US")}</td>
                          <td className="mono tiny" dir="ltr">{t.samples.join(" , ") || "—"}</td>
                          <td>
                            <select
                              className="input"
                              style={{ minWidth: 230 }}
                              value={currentTarget}
                              disabled={loading || committing}
                              onChange={(e) => handleMappingChange(t.rawTag, e.target.value)}
                            >
                              <option value="ignore">— نادیده بگیر —</option>
                              <optgroup label="دبی، فشار و ارتفاع مخزن (PIT-001 / PIT-002 / FIT-001 / LT-01 / LT-02)">
                                {processOpts.map((o) => (
                                  <option key={o.id} value={o.id}>{o.label}</option>
                                ))}
                              </optgroup>
                              <optgroup label="دبی توتال روزانه">
                                {totalOpts.map((o) => (
                                  <option key={o.id} value={o.id}>{o.label}</option>
                                ))}
                              </optgroup>
                              <optgroup label="جریان موتورهای ۱ تا ۸ (I1 تا I3)">
                                {motorCurrentOpts.map((o) => (
                                  <option key={o.id} value={o.id}>{o.label}</option>
                                ))}
                              </optgroup>
                              <optgroup label="دمای موتورهای ۱ تا ۸ (T1 تا T10)">
                                {motorTempOpts.map((o) => (
                                  <option key={o.id} value={o.id}>{o.label}</option>
                                ))}
                              </optgroup>
                              <optgroup label="سایر پارامترهای موتور (یاتاقان / لرزش)">
                                {motorOtherOpts.map((o) => (
                                  <option key={o.id} value={o.id}>{o.label}</option>
                                ))}
                              </optgroup>
                            </select>
                          </td>
                          <td>
                            <span className={`badge ${badge.cls}`}>{badge.text}</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="row" style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn primary"
              disabled={loading || committing || (preview.validRecordCount === 0 && mappedHourlyCount === 0)}
              onClick={handleCommit}
            >
              <Icon name="check" size={14} />
              {committing
                ? "در حال ثبت در پایگاه داده..."
                : `ثبت نهایی در نمودار و گزارش سامانه (${(mappedHourlyCount || preview.validRecordCount).toLocaleString("en-US")} عدد)`}
            </button>

            {commitMessage && (
              <span className="badge ok" style={{ fontSize: 13, padding: "6px 10px" }}>
                {commitMessage}
              </span>
            )}
          </div>
          <div className="tiny muted">
            نکتهٔ اولویت: اگر اپراتور در ساعت غیررأس (مثلاً ۱۳:۰۲) عددی ثبت کرده باشد، مقدار اپراتور دست‌نخورده می‌ماند و عدد فایل در ساعت ۱۳:۰۰ قرار می‌گیرد؛ اگر هر دو دقیقاً هم‌زمان (مثلاً ۱۳:۰۰) باشند، اولویت با فایل WinCC است.
          </div>
        </div>
      )}
    </Panel>
  );
}

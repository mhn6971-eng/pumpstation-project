"use client";

import { useCallback, useEffect, useState } from "react";
import { useApp } from "./context";
import { MOTOR_PARAMS, PROCESS_PARAMS } from "@/lib/domain";
import { addDaysToDay } from "@/lib/jalali";
import { computeTrendSlope } from "@/lib/motor-diagnostics";
import { Icon } from "./ui";
import JalaliDatePicker from "./JalaliDatePicker";
import TagWinccLoader from "./TagWinccLoader";

type Point = { x: string; y: number; day: string; interval: number; shift: string; slotLabel?: string };
type ChartAnnotation = { id: string; pointX: string; day: string; note: string; by: string; at: string };
type TrendThresholds = { warnMin?: number | null; warnMax?: number | null; critMin?: number | null; critMax?: number | null };
type TrendResp = {
  points: Point[]; unit: string; label: string; from: string; to: string;
  grouped: string; truncated: boolean;
  stats: { count: number; avg: number | null; min: number | null; max: number | null };
  annotations?: ChartAnnotation[];
};
type Props = { scope: "process" | "motor" | "total"; tag?: string; param?: string; openLoaderInitially?: boolean };
const COLORS = ["#0e7490", "#15803d", "#d97706", "#dc2626"];
const PRESETS: { label: string; days: number | "all" }[] = [
  { label: "۷ روز", days: 7 },
  { label: "۳۰ روز", days: 30 },
  { label: "۹۰ روز", days: 90 },
  { label: "۱ سال", days: 365 },
  { label: "از اولین ثبت", days: "all" },
];

export default function ChartModal({ scope, tag = "", param = "", openLoaderInitially = false }: Props) {
  if (scope === "total") return <TotalMonthlyChart openLoaderInitially={openLoaderInitially} />;
  return <TrendChart scope={scope} tag={tag} param={param} openLoaderInitially={openLoaderInitially} />;
}

function TrendChart({ scope, tag, param, openLoaderInitially = false }: { scope: "process" | "motor"; tag: string; param: string; openLoaderInitially?: boolean }) {
  const { state, act, busy, openModal } = useApp();
  const isMotor = scope === "motor";
  const [selectedTag, setSelectedTag] = useState(tag || (isMotor ? "M-01" : PROCESS_PARAMS[0].tag));
  const selectedPumpTag = state.motors.find((motor) => motor.tag === selectedTag)?.pumpTag ?? selectedTag;
  const [selectedParam, setSelectedParam] = useState(param || (isMotor ? "T10" : ""));
  const [compare, setCompare] = useState(false);
  const [from, setFrom] = useState(addDaysToDay(state.now.day, -13));
  const [to, setTo] = useState(state.now.day);
  const [applied, setApplied] = useState({ from: addDaysToDay(state.now.day, -13), to: state.now.day });
  const [type, setType] = useState<"line" | "bar" | "scatter">("line");
  const [view, setView] = useState<"chart" | "table" | "both">("both");
  const [data, setData] = useState<TrendResp | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedPoint, setSelectedPoint] = useState<Point | null>(null);
  const [noteText, setNoteText] = useState("");
  const [showLoader, setShowLoader] = useState(openLoaderInitially);

  const load = useCallback(async (f: string, t: string, st: string, sp: string, cmp: boolean) => {
    setLoading(true);
    try {
      const q = isMotor
        ? `scope=motor&tag=${cmp ? "" : st}&param=${sp}&from=${f}&to=${t}`
        : `scope=process&tag=${st}&from=${f}&to=${t}`;
      const res = await fetch(`/api/history?${q}`, { cache: "no-store", signal: AbortSignal.timeout(30000) });
      const json = await res.json();
      if (res.ok) {
        setData(json as TrendResp);
        setSelectedPoint(null);
      }
    } finally {
      setLoading(false);
    }
  }, [isMotor]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(applied.from, applied.to, selectedTag, selectedParam, compare); }, 0);
    return () => window.clearTimeout(timer);
  }, [applied, selectedTag, selectedParam, compare, load]);

  function preset(days: number | "all") {
    const t = state.now.day;
    const f = days === "all" ? "1300/01/01" : addDaysToDay(t, -(days - 1));
    setFrom(f); setTo(t); setApplied({ from: f, to: t });
  }

  async function makePrintable() {
    const id = await act("report.create", { kind: "trend", scope, tag: compare ? "" : selectedTag, param: selectedParam, from: applied.from, to: applied.to, compare });
    if (typeof id === "number") window.open(`/report/${id}`, "_blank");
  }

  async function addAnnotation(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPoint || noteText.trim().length < 2) return;
    const ok = await act("chart.annotate", {
      scope,
      tag: selectedTag,
      param: isMotor ? selectedParam : selectedTag,
      pointX: selectedPoint.x,
      day: selectedPoint.day,
      note: noteText.trim(),
    });
    if (ok) {
      setNoteText("");
      await load(applied.from, applied.to, selectedTag, selectedParam, compare);
    }
  }

  async function deleteAnnotation(id: string) {
    const ok = await act("chart.deleteAnnotation", {
      scope,
      tag: selectedTag,
      param: isMotor ? selectedParam : selectedTag,
      id,
    });
    if (ok) await load(applied.from, applied.to, selectedTag, selectedParam, compare);
  }

  const thresholds: TrendThresholds = (() => {
    if (compare) return {};
    if (!isMotor) {
      const p = state.process.find((x) => x.tag === selectedTag);
      return p ? { warnMin: p.warnMin, warnMax: p.warnMax, critMin: p.critMin, critMax: p.critMax } : {};
    }
    if (/^T\d+$/.test(selectedParam)) return { warnMax: state.settings.windingWarn, critMax: state.settings.windingCrit };
    if (selectedParam.startsWith("BRG-")) return { warnMax: state.settings.bearingWarn, critMax: state.settings.bearingCrit };
    if (selectedParam.startsWith("VIB-")) return { warnMax: state.settings.vibWarn, critMax: state.settings.vibCrit };
    return {};
  })();

  const slope = !compare && data?.points?.length ? computeTrendSlope(data.points.map((p) => p.y)) : null;
  const annotations = data?.annotations ?? [];
  const grouped = data?.grouped === "day";
  const shown = (data?.points ?? []).slice(0, 1500);

  return (
    <div>
      <div className="toolbar" style={{ marginBottom: 10 }}>
        {isMotor ? (
          <>
            <select className="input" style={{ width: 170 }} value={selectedTag} onChange={(e) => setSelectedTag(e.target.value)} disabled={compare}>
              {state.motors.map((m) => <option key={m.tag} value={m.tag}>{m.pumpTag}</option>)}
            </select>
            <select className="input" style={{ width: 210 }} value={selectedParam} onChange={(e) => setSelectedParam(e.target.value)}>
              {MOTOR_PARAMS.map((p) => <option key={p.key} value={p.key}>{p.label} ({p.key})</option>)}
            </select>
            <label className="row small" style={{ gap: 5 }}><input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} /> مقایسهٔ همهٔ پمپ‌ها</label>
          </>
        ) : (
          <select className="input" style={{ width: 250 }} value={selectedTag} onChange={(e) => setSelectedTag(e.target.value)}>
            {PROCESS_PARAMS.map((p) => <option key={p.tag} value={p.tag}>{p.tag} — {p.label}</option>)}
          </select>
        )}
        {!compare && (
          <button type="button" className={`btn tiny ${showLoader ? "primary" : ""}`} onClick={() => setShowLoader((v) => !v)}>
            <Icon name="upload" size={12} /> {showLoader ? "بستن انتخاب فایل/پوشه" : "باز کردن پوشه / انتخاب فایل خروجی این تگ"}
          </button>
        )}
      </div>

      {!compare && showLoader && (
        <TagWinccLoader
          scope={scope}
          tag={selectedTag}
          param={isMotor ? selectedParam : selectedTag}
          label={isMotor ? `${selectedPumpTag} (${selectedParam})` : selectedTag}
          onClose={() => setShowLoader(false)}
          onLoaded={({ minDay, maxDay }) => {
            const nextFrom = minDay && minDay < from ? minDay : (minDay ?? from);
            const nextTo = maxDay && maxDay > to ? maxDay : (maxDay ?? to);
            setFrom(nextFrom);
            setTo(nextTo);
            setApplied({ from: nextFrom, to: nextTo });
            void load(nextFrom, nextTo, selectedTag, selectedParam, false);
          }}
        />
      )}

      <div className="toolbar" style={{ marginBottom: 10 }}>
        <span className="small muted">بازهٔ زمانی (شمسی):</span>
        {PRESETS.map((p) => <button key={p.label} type="button" className="btn tiny" onClick={() => preset(p.days)}>{p.label}</button>)}
        <JalaliDatePicker label="" value={from} onChange={setFrom} max={state.now.operationalDay} />
        <JalaliDatePicker label="" value={to} onChange={setTo} max={state.now.operationalDay} />
        <button type="button" className="btn tiny primary" onClick={() => setApplied({ from, to })}>اعمال بازه</button>
      </div>

      <div className="row" style={{ marginBottom: 10, flexWrap: "wrap", gap: 6 }}>
        <span className="chip">میانگین: {data?.stats.avg ?? "—"}</span>
        <span className="chip">کمینه: {data?.stats.min ?? "—"}</span>
        <span className="chip">بیشینه: {data?.stats.max ?? "—"}</span>
        <span className="chip muted">نقاط: {data?.stats.count ?? 0}{data?.truncated ? " (خلاصه‌شده)" : ""}</span>
        <span className="chip muted">واحد: {data?.unit || "—"}</span>
        {slope && (
          <span className={`chip ${slope.direction === "rising" ? "warn" : slope.direction === "falling" ? "accent" : "live"}`}>
            روند کلی: {slope.direction === "rising" ? `صعودی (+${slope.deltaTotal})` : slope.direction === "falling" ? `نزولی (${slope.deltaTotal})` : "پایدار"}
          </span>
        )}
        {grouped && <span className="chip warn">بازهٔ طولانی — میانگین روزانه</span>}
      </div>

      {isMotor && <div className="note" style={{ marginBottom: 10 }}>این نمودار فقط قرائت‌های ثبت‌شده در زمان روشن‌بودن موتور را نمایش می‌دهد؛ بازه‌های خاموش و قرائت‌های نامشخص حذف شده‌اند و به‌صورت صفر نمایش داده نمی‌شوند.</div>}

      <div className="toolbar" style={{ marginBottom: 10 }}>
        <select className="input" style={{ width: 130 }} value={view} onChange={(e) => setView(e.target.value as typeof view)}>
          <option value="both">نمودار + جدول</option><option value="chart">فقط نمودار</option><option value="table">فقط جدول</option>
        </select>
        <select className="input" style={{ width: 120 }} value={type} onChange={(e) => setType(e.target.value as typeof type)}>
          <option value="line">خطی</option><option value="bar">میله‌ای</option><option value="scatter">پراکنده</option>
        </select>
        {isMotor && !compare && (
          <button type="button" className="btn tiny ghost" onClick={() => openModal(`ترند چندکاناله ${selectedPumpTag}`, <MultiParamChart tag={selectedTag} from={applied.from} to={applied.to} />, { wide: true })}>ترند چندکاناله</button>
        )}
        <button type="button" className="btn tiny primary" disabled={busy} onClick={makePrintable}><Icon name="file" size={12} /> گزارش چاپی / PDF این روند</button>
        <button type="button" className="btn tiny" disabled={busy} onClick={() => void act("report.send", { kind: "trend", scope, tag: compare ? "" : selectedTag, param: selectedParam, from: applied.from, to: applied.to, compare })}><Icon name="bolt" size={12} /> ارسال گزارش این روند</button>
      </div>

      {loading && <div className="empty">در حال دریافت داده…</div>}
      {!loading && (!data || data.points.length === 0) && <div className="empty">داده‌ای در این بازه ثبت نشده است.</div>}
      {!loading && data && data.points.length > 0 && (
        <>
          {view !== "table" && (
            <div className="chart-box" style={{ display: "grid", gap: 8 }}>
              <LineChart
                points={data.points}
                type={type}
                unit={data.unit}
                color={COLORS[0]}
                thresholds={thresholds}
                annotations={annotations}
                selectedPointX={selectedPoint?.x}
                onSelectPoint={compare ? undefined : setSelectedPoint}
              />
              {!compare && selectedPoint && (
                <form onSubmit={(e) => void addAnnotation(e)} className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center", padding: "6px 8px", borderRadius: 8, background: "var(--panel-2)", border: "1px solid var(--line)" }}>
                  <span className="tiny">
                    نقطهٔ انتخابی: <b className="mono" dir="ltr">{selectedPoint.x}</b> = <b className="mono">{selectedPoint.y} {data.unit}</b> ({selectedPoint.shift})
                  </span>
                  <input
                    className="input"
                    style={{ flex: 1, minWidth: 180, padding: "4px 8px" }}
                    maxLength={200}
                    placeholder="ثبت یادداشت اپراتور روی این نقطه (مثلاً تعویض پمپ / شست‌وشو)…"
                    value={noteText}
                    onChange={(e) => setNoteText(e.target.value)}
                  />
                  <button type="submit" className="btn tiny primary" disabled={busy || noteText.trim().length < 2}>ثبت یادداشت</button>
                  <button type="button" className="btn tiny ghost" onClick={() => setSelectedPoint(null)}>بستن</button>
                </form>
              )}
              {!compare && !selectedPoint && (
                <div className="tiny muted">برای مشاهدهٔ جزئیات هر نقطه یا ثبت یادداشت اپراتور روی نمودار، روی نقطهٔ مورد نظر کلیک کنید.</div>
              )}
              {!compare && annotations.length > 0 && (
                <div style={{ display: "grid", gap: 4 }}>
                  <div className="tiny" style={{ fontWeight: 700 }}>یادداشت‌های ثبت‌شده روی نمودار ({annotations.length}):</div>
                  <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                    {annotations.map((a) => (
                      <span key={a.id} className="chip muted" style={{ gap: 6 }}>
                        <span>★ <b dir="ltr">{a.pointX}</b>: {a.note} ({a.by})</span>
                        <button type="button" className="btn tiny ghost" style={{ padding: "0 4px" }} disabled={busy} onClick={() => void deleteAnnotation(a.id)} aria-label="حذف یادداشت">×</button>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
          {view !== "chart" && (
            <div className="table-wrap" style={{ maxHeight: 340, marginTop: view === "both" ? 10 : 0 }}>
              <table className="data">
                <thead><tr><th>تاریخ</th><th>{compare ? "پمپ" : grouped ? "نوع" : "ساعت"}</th><th>مقدار ({data.unit})</th><th>شیفت / ثبت</th></tr></thead>
                <tbody>
                  {shown.map((p, i) => (
                    <tr key={i}>
                      <td className="mono">{compare ? p.x : p.day}</td>
                      <td className="small">{compare ? `${data.label}` : grouped ? "میانگین روزانه" : `ساعت ${p.slotLabel ?? p.interval + 1}`}</td>
                      <td className="mono" style={{ fontWeight: 700 }}>{p.y}</td>
                      <td className="small muted">{p.shift}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.points.length > shown.length && <div className="empty">جدول {shown.length} ردیف اول از {data.points.length} نقطهٔ نمایش را نشان می‌دهد؛ گزارش چاپی شامل نقاط نمایش است{data.truncated ? " و برای این بازهٔ طولانی نمونه‌برداری شده است" : ""}.</div>}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function LineChart({
  points,
  type,
  unit,
  color = COLORS[0],
  thresholds,
  annotations,
  selectedPointX,
  onSelectPoint,
}: {
  points: Point[];
  type: "line" | "bar" | "scatter";
  unit: string;
  color?: string;
  thresholds?: TrendThresholds;
  annotations?: ChartAnnotation[];
  selectedPointX?: string;
  onSelectPoint?: (p: Point) => void;
}) {
  const width = 720, height = 280, padX = 52, padY = 26;
  const thresholdVals = [
    thresholds?.warnMin,
    thresholds?.warnMax,
    thresholds?.critMin,
    thresholds?.critMax,
  ].filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const values = [...points.map((p) => p.y), ...thresholdVals];
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const innerW = width - padX * 2, innerH = height - padY * 2;
  const x = (i: number) => padX + (points.length === 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const y = (v: number) => padY + innerH - ((v - min) / span) * innerH;
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join(" ");
  const labelEvery = Math.max(1, Math.ceil(points.length / 7));
  const annotatedSet = new Set((annotations ?? []).map((a) => a.pointX));
  const refLines: { val: number; color: string; label: string }[] = [];
  if (typeof thresholds?.warnMax === "number") refLines.push({ val: thresholds.warnMax, color: "#d97706", label: `هشدار بالا (${thresholds.warnMax})` });
  if (typeof thresholds?.warnMin === "number") refLines.push({ val: thresholds.warnMin, color: "#d97706", label: `هشدار پایین (${thresholds.warnMin})` });
  if (typeof thresholds?.critMax === "number") refLines.push({ val: thresholds.critMax, color: "#dc2626", label: `بحرانی بالا (${thresholds.critMax})` });
  if (typeof thresholds?.critMin === "number") refLines.push({ val: thresholds.critMin, color: "#dc2626", label: `بحرانی پایین (${thresholds.critMin})` });
  const showPointDots = points.length <= 120;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} style={{ width: "100%", height: "auto" }} role="img" aria-label="نمودار روند">
      <defs><linearGradient id="chartArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={color} stopOpacity="0.25" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
      {[0, 1, 2, 3, 4].map((i) => {
        const gy = padY + (innerH / 4) * i, val = max - (span / 4) * i;
        return (<g key={i}><line x1={padX} y1={gy} x2={width - padX} y2={gy} stroke="rgba(11,39,69,0.12)" strokeDasharray="3 4" /><text x={padX - 6} y={gy + 3} fill="#7b93ab" fontSize="10" textAnchor="end" fontFamily="monospace">{val.toFixed(1)}</text></g>);
      })}
      {refLines.map((rl, idx) => {
        const ry = y(rl.val);
        return (
          <g key={`ref-${idx}`}>
            <line x1={padX} y1={ry} x2={width - padX} y2={ry} stroke={rl.color} strokeWidth="1.2" strokeDasharray="5 4" opacity="0.8" />
            <text x={width - padX - 4} y={ry - 3} fill={rl.color} fontSize="9.5" textAnchor="end">{rl.label}</text>
          </g>
        );
      })}
      {type === "bar" && points.map((p, i) => (
        <rect
          key={i}
          x={x(i) - Math.max(2, innerW / points.length / 3)}
          y={y(p.y)}
          width={Math.max(3, innerW / points.length / 1.6)}
          height={padY + innerH - y(p.y)}
          fill={selectedPointX === p.x ? "#f59e0b" : color}
          opacity="0.75"
          rx="2"
          style={{ cursor: onSelectPoint ? "pointer" : "default" }}
          onClick={() => onSelectPoint?.(p)}
        >
          <title>{`${p.x} — ${p.y} ${unit} (${p.shift})`}</title>
        </rect>
      ))}
      {type === "scatter" && points.map((p, i) => (
        <circle
          key={i}
          cx={x(i)}
          cy={y(p.y)}
          r={selectedPointX === p.x ? "5.2" : "3.6"}
          fill={selectedPointX === p.x ? "#f59e0b" : color}
          style={{ cursor: onSelectPoint ? "pointer" : "default" }}
          onClick={() => onSelectPoint?.(p)}
        >
          <title>{`${p.x} — ${p.y} ${unit} (${p.shift})`}</title>
        </circle>
      ))}
      {type === "line" && (
        <>
          <path d={`${line} L${x(points.length - 1)},${padY + innerH} L${x(0)},${padY + innerH} Z`} fill="url(#chartArea)" />
          <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          {(showPointDots || onSelectPoint) && points.map((p, i) => {
            const isSel = selectedPointX === p.x;
            const hasAnn = annotatedSet.has(p.x);
            if (!showPointDots && !isSel && !hasAnn && i % Math.max(1, Math.floor(points.length / 80)) !== 0) return null;
            return (
              <g key={`pt-${i}`} style={{ cursor: onSelectPoint ? "pointer" : "default" }} onClick={() => onSelectPoint?.(p)}>
                <circle cx={x(i)} cy={y(p.y)} r={isSel ? 5.2 : hasAnn ? 4.4 : 2.8} fill={isSel || hasAnn ? "#f59e0b" : color} stroke="#fff" strokeWidth="1">
                  <title>{`${p.x} — ${p.y} ${unit} (${p.shift})`}</title>
                </circle>
                {hasAnn && <text x={x(i)} y={y(p.y) - 7} fontSize="10" textAnchor="middle" fill="#f59e0b">★</text>}
              </g>
            );
          })}
        </>
      )}
      {points.map((p, i) => i % labelEvery === 0 ? <text key={`l-${i}`} x={x(i)} y={height - 8} fill="#7b93ab" fontSize="9" textAnchor="middle" fontFamily="monospace">{p.x}</text> : null)}
    </svg>
  );
}

function MultiParamChart({ tag, from, to }: { tag: string; from: string; to: string }) {
  const [series, setSeries] = useState<string[]>(["T1", "T5", "T10"]);
  const [data, setData] = useState<Record<string, TrendResp>>({});
  useEffect(() => {
    let active = true;
    Promise.all(series.map(async (param) => {
      const res = await fetch(`/api/history?scope=motor&tag=${tag}&param=${param}&from=${from}&to=${to}`, { cache: "no-store", signal: AbortSignal.timeout(30000) });
      return [param, (await res.json()) as TrendResp] as const;
    })).then((entries) => { if (active) setData(Object.fromEntries(entries)); }).catch(() => {});
    return () => { active = false; };
  }, [series, tag, from, to]);
  const all = Object.values(data).flatMap((d) => (d.points ?? []).map((p) => p.y));
  const min = all.length ? Math.min(...all) : 0, max = all.length ? Math.max(...all) : 1, span = max - min || 1;
  const width = 720, height = 300, padX = 52, padY = 26;
  const innerW = width - padX * 2, innerH = height - padY * 2;
  const count = Math.max(...Object.values(data).map((d) => d.points?.length ?? 0), 1);
  return (
    <div>
      <div className="row" style={{ marginBottom: 10, flexWrap: "wrap", gap: 6 }}>
        {MOTOR_PARAMS.map((p) => <label key={p.key} className="row small" style={{ gap: 4 }}><input type="checkbox" checked={series.includes(p.key)} onChange={(e) => setSeries((s) => (e.target.checked ? [...s, p.key] : s.filter((x) => x !== p.key)))} />{p.key}</label>)}
      </div>
      <div className="chart-legend" style={{ marginBottom: 8 }}>
        {series.map((s, i) => <span key={s} className="row" style={{ gap: 5 }}><span style={{ width: 12, height: 3, background: COLORS[i % COLORS.length], display: "inline-block", borderRadius: 2 }} /> {s}</span>)}
      </div>
      <div className="chart-box">
        <svg viewBox={`0 0 ${width} ${height}`} style={{ width: "100%", height: "auto" }} role="img" aria-label="نمودار چندکاناله موتور">
          {[0, 1, 2, 3, 4].map((i) => {
            const gy = padY + (innerH / 4) * i;
            const val = max - (span / 4) * i;
            return (
              <g key={`grid-${i}`}>
                <line x1={padX} y1={gy} x2={width - padX} y2={gy} stroke="rgba(11,39,69,0.12)" strokeDasharray="3 4" />
                <text x={padX - 6} y={gy + 3} fill="#7b93ab" fontSize="10" textAnchor="end" fontFamily="monospace">{val.toFixed(1)}</text>
              </g>
            );
          })}
          {series.map((param, si) => {
            const points = data[param]?.points ?? [];
            const c = COLORS[si % COLORS.length];
            const px = (i: number) => padX + (i / Math.max(1, count - 1)) * innerW;
            const py = (v: number) => padY + innerH - ((v - min) / span) * innerH;
            const d = points.map((p, i) => `${i === 0 ? "M" : "L"}${px(i).toFixed(1)},${py(p.y).toFixed(1)}`).join(" ");
            return (
              <g key={param}>
                <path d={d} fill="none" stroke={c} strokeWidth="1.9" />
                {points.length <= 80 && points.map((p, i) => (
                  <circle key={`${param}-${i}`} cx={px(i)} cy={py(p.y)} r="2.6" fill={c}>
                    <title>{`${param} · ${p.x}: ${p.y}`}</title>
                  </circle>
                ))}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="small muted" style={{ marginTop: 6 }}>بازه: {from} تا {to}</div>
    </div>
  );
}

type TotalsResp = {
  months: { ym: string; count: number; sum: number }[];
  data: { year: number; month: number; monthLabel: string; days: number; rows: { day: string; d: number; value: number | null }[]; sum: number; count: number };
};

function TotalMonthlyChart({ openLoaderInitially = false }: { openLoaderInitially?: boolean }) {
  const { state, act, busy } = useApp();
  const [ym, setYm] = useState(state.now.day.slice(0, 7));
  const [resp, setResp] = useState<TotalsResp | null>(null);
  const [showLoader, setShowLoader] = useState(openLoaderInitially);
  const [reloadSeq, setReloadSeq] = useState(0);
  useEffect(() => {
    const [y, m] = ym.split("/");
    fetch(`/api/totals?year=${y}&month=${m}`, { cache: "no-store", signal: AbortSignal.timeout(30000) }).then((r) => r.json()).then(setResp).catch(() => {});
  }, [ym, reloadSeq]);
  const d = resp?.data;
  const max = Math.max(...(d?.rows.map((r) => r.value ?? 0) ?? [1]), 1);
  const cur = state.now.day.slice(0, 7);
  const options = Array.from(new Set([cur, ...(resp?.months.map((m) => m.ym) ?? [])])).sort().reverse();
  return (
    <div>
      <div className="toolbar" style={{ marginBottom: 10 }}>
        <label className="small muted">ماه:</label>
        <select className="input" style={{ width: 170 }} value={ym} onChange={(e) => setYm(e.target.value)}>
          {options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        <span className="chip live">جمع کل: {(d?.sum ?? 0).toLocaleString("en-US")} m³</span>
        <span className="chip muted">ثبت‌شده: {d?.count ?? 0} از {d?.days ?? 0} روز</span>
        <button type="button" className={`btn tiny ${showLoader ? "primary" : ""}`} onClick={() => setShowLoader((v) => !v)}><Icon name="upload" size={12} /> {showLoader ? "بستن انتخاب فایل/پوشه" : "باز کردن پوشه / انتخاب فایل TOTAL-FIT"}</button>
        <button type="button" className="btn tiny primary" onClick={() => { const [y, m] = ym.split("/"); window.open(`/totals?year=${y}&month=${m}`, "_blank"); }}><Icon name="file" size={12} /> چاپ / PDF جدول ماهانه</button>
        <button type="button" className="btn tiny" disabled={busy} onClick={() => { const [y, m] = ym.split("/"); void act("report.send", { kind: "monthly_totals", year: Number(y), month: Number(m) }); }}><Icon name="bolt" size={12} /> ارسال جدول ماهانه</button>
      </div>
      {showLoader && (
        <TagWinccLoader
          scope="total"
          tag="TOTAL-FIT"
          label="TOTAL-FIT (توتال روزانه)"
          onClose={() => setShowLoader(false)}
          onLoaded={({ minDay }) => {
            if (minDay && minDay.length >= 7) setYm(minDay.slice(0, 7));
            setReloadSeq((n) => n + 1);
          }}
        />
      )}
      {!d ? <div className="empty">در حال دریافت…</div> : (
        <>
          <div className="table-wrap" style={{ maxHeight: 380 }}>
            <table className="data">
              <thead><tr><th style={{ width: 60 }}>روز</th><th style={{ width: 130 }}>تاریخ</th><th>مقدار (m³)</th></tr></thead>
              <tbody>
                {d.rows.map((r) => <tr key={r.d}><td className="mono">{r.d}</td><td className="mono">{r.day}</td><td className="mono" style={{ fontWeight: 700 }}>{r.value === null ? "—" : r.value.toLocaleString("en-US")}</td></tr>)}
                <tr><th colSpan={2}>جمع کل {d.monthLabel}</th><td className="mono" style={{ fontWeight: 800, color: "var(--accent)" }}>{d.sum.toLocaleString("en-US")}</td></tr>
              </tbody>
            </table>
          </div>
          <div className="chart-box" style={{ marginTop: 10, overflowX: "auto" }}>
            <svg viewBox={`0 0 ${80 + d.rows.length * 52} 245`} style={{ width: "100%", minWidth: 900, height: "auto", display: "block" }} role="img" aria-label="نمودار توتال روزانه برحسب متر مکعب">
              <defs><linearGradient id="tbar" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#0e7490" stopOpacity="0.9" /><stop offset="1" stopColor="#0e7490" stopOpacity="0.25" /></linearGradient></defs>
              {[0, 1, 2, 3, 4].map((i) => {
                const y = 200 - i * 30;
                return <g key={i}><line x1="68" y1={y} x2={72 + d.rows.length * 52} y2={y} stroke="var(--line)" strokeDasharray="3 4" /><text x="63" y={y + 4} fontSize="11" fill="var(--text)" textAnchor="end" fontFamily="monospace">{(max * i / 4).toLocaleString("en-US", { maximumFractionDigits: 2 })}</text></g>;
              })}
              {d.rows.map((r, i) => {
                const x = 80 + i * 52;
                const h = ((r.value ?? 0) / max) * 120;
                const label = r.value === null ? "" : r.value.toLocaleString("en-US", { maximumFractionDigits: 20 });
                return <g key={r.d}>
                  <rect x={x} y={200 - h} width="26" height={h} rx="3" fill="url(#tbar)"><title>{`${r.day}: ${label || "ثبت نشده"} m³`}</title></rect>
                  {r.value !== null && <text x={x + 13} y={196 - h} transform={`rotate(-55 ${x + 13} ${196 - h})`} fontSize="10" fill="var(--text)" textAnchor="start" fontFamily="monospace">{label}</text>}
                  <text x={x + 13} y="217" fontSize="11" fill="var(--text)" textAnchor="middle" fontFamily="monospace">{r.d}</text>
                </g>;
              })}
            </svg>
          </div>
          <div className="small muted" style={{ marginTop: 6 }}>ثبت روزانه و مستقل از شیفت؛ ماه‌های دارای سابقه از فهرست بالا قابل انتخاب‌اند.</div>
        </>
      )}
    </div>
  );
}

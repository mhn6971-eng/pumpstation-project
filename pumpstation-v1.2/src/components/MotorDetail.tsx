"use client";

import { useState } from "react";
import { useApp } from "./context";
import { MOTOR_PARAM_GROUPS } from "@/lib/domain";
import { displayMotorHours } from "@/lib/hour-format";
import { INTERVALS } from "@/lib/jalali";
import { assessIso10816Vibration, assessThreePhaseElectrical, computeTrendSlope } from "@/lib/motor-diagnostics";
import { assessWinding, formatReading, toMohm } from "@/lib/megger-assessment";
import { Icon } from "./ui";
import JalaliDatePicker from "./JalaliDatePicker";
import { MeggerForm, OilForm } from "./ServiceForm";
import ChartModal from "./ChartModal";

export default function MotorDetail({ tag }: { tag: string }) {
  const { state, day, interval, act, busy, openModal, closeModal } = useApp();
  const motor = state.motors.find((m) => m.tag === tag);
  const [form, setForm] = useState<Record<string, string>>({});
  const [recordDay, setRecordDay] = useState(day);
  const [recordInterval, setRecordInterval] = useState(interval);
  const [recordShift, setRecordShift] = useState(state.shift.key);
  const [hours, setHours] = useState("");
  const [editingHours, setEditingHours] = useState(false);

  if (!motor) return <div className="empty">موتور پیدا نشد.</div>;

  const serviceHistory = state.motorServices.filter((s) => s.tag === tag);
  const meggerHistory = state.meggers.filter((r) => r.tag === tag).slice().sort((a, b) => a.day.localeCompare(b.day));
  // نوار هشدار جزئیات هم فقط «تازه‌ها» را نشان می‌دهد؛ دیده/اقدام‌شده فقط در سربرگ هشدارها
  const liveAlerts = state.alerts.filter((a) => a.tag === tag && !a.seenAt && !a.actedAt && !a.resolvedAt);
  const isoVib = assessIso10816Vibration(motor.maxVibration);
  const elecSummary = assessThreePhaseElectrical(motor.values.I1 ?? null, motor.values.I2 ?? null, motor.values.I3 ?? null);
  const meggerSlope = computeTrendSlope(
    meggerHistory
      .map((r) => {
        const vals = [0, 1, 2].map((i) => toMohm([r.statorU, r.statorV, r.statorW][i], [r.statorU60Unit, r.statorV60Unit, r.statorW60Unit][i] ?? r.unit)).filter((n): n is number => n !== null);
        return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : NaN;
      })
      .filter((n) => Number.isFinite(n)),
  );

  async function save() {
    const values = Object.fromEntries(Object.entries(form).filter(([, v]) => v !== ""));
    if (!Object.keys(values).length) return;
    const ok = await act("motor.values", { tag, values, day: recordDay, intervalIndex: recordInterval, shiftKey: recordShift });
    if (ok) {
      setForm({});
      closeModal();
    }
  }

  const shiftOptions = state.roster.length ? state.roster : [{ key: state.shift.key, label: state.shift.label, members: state.shift.members, role: "shift" }];
  const selectedIntervalLabel = INTERVALS[recordInterval]?.label ?? state.now.intervalLabel;
  const selectedShiftObj = shiftOptions.find((r) => r.key === recordShift);
  const sameSlotAsDashboard = recordDay === day && recordInterval === interval;

  return (
    <div className="grid" style={{ gap: 14 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div className="row" style={{ gap: 6 }}>
          <span className={`chip ${motor.state === "on" ? "live" : motor.state === "service" ? "warn" : "muted"}`}>
            <span className="dot" style={{ width: 6, height: 6, boxShadow: "none", background: motor.state === "on" ? "var(--green)" : motor.state === "service" ? "var(--amber)" : "#64748b" }} />
            {motor.stateFa}
          </span>
          <span className="chip muted">ساعت کارکرد: {Math.round(motor.totalHours).toLocaleString("en-US")}</span>
          <span className="chip muted">
            از سرویس: {Math.round(motor.hoursSinceService)} / {motor.serviceInterval} h
          </span>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <a href="/equipment-catalogs/siemens-1800kw-motor-catalog-fa-116p.pdf" target="_blank" rel="noreferrer" className="btn tiny">
            <Icon name="file" size={12} /> کاتالوگ ۱۸۰۰ kW
          </a>
          <button type="button" className="btn tiny" onClick={() => openModal(`نمودار ${tag}`, <ChartModal scope="motor" tag={tag} param="T10" />, { wide: true })}>
            <Icon name="chart" size={12} /> نمودار و مقایسه
          </button>
          <button type="button" className="btn tiny" onClick={() => openModal(`تست مگر ${tag}`, <MeggerForm tag={tag} />)}>تست مگر</button>
          <button type="button" className="btn tiny" onClick={() => openModal(`تعویض روغن پمپ ${tag}`, <OilForm tag={tag} />)}>تعویض روغن پمپ</button>
        </div>
      </div>

      <div className="note">
        تایمر با ثبت وضعیت «روشن» شروع و با «خاموش» یا «سرویس» متوقف می‌شود؛ زمان شروع روی دیسک می‌ماند و پس از خاموشی/راه‌اندازی دوبارهٔ برنامه نیز محاسبه می‌شود. این برآورد بر اساس دکمه‌های وضعیت است، نه سیگنال PLC؛ شمارندهٔ واقعی را می‌توانید از HMI در «ثبت جزئیات» وارد کنید.
      </div>

      <div className="motor-stats" style={{ gridTemplateColumns: "repeat(4, minmax(0,1fr))" }}>
        <div className="stat">
          <div className="v">{motor.avgCurrent !== null ? `${motor.avgCurrent.toFixed(1)} A` : "—"}</div>
          <div className="l">جریان میانگین (I1–I3)</div>
        </div>
        <div className="stat">
          <div className={`v ${(motor.windingTemp ?? 0) > state.settings.windingWarn ? "hot" : ""}`}>{motor.windingTemp !== null ? `${motor.windingTemp.toFixed(1)}°C` : "—"}</div>
          <div className="l">دمای سیم‌پیچ (T1–T10)</div>
        </div>
        <div className="stat">
          <div className={`v ${(motor.bearingTemp ?? 0) > state.settings.bearingWarn ? "hot" : ""}`}>{motor.bearingTemp !== null ? `${motor.bearingTemp.toFixed(1)}°C` : "—"}</div>
          <div className="l">دمای یاتاقان پمپ</div>
        </div>
        <div className="stat">
          <div className={`v ${(motor.maxVibration ?? 0) > state.settings.vibWarn ? "vib" : ""}`}>{motor.maxVibration !== null ? `${motor.maxVibration.toFixed(1)} mm/s` : "—"}</div>
          <div className="l">بیشینه لرزش{isoVib ? ` · ${isoVib.labelFa}` : ""}</div>
        </div>
      </div>

      {(isoVib || elecSummary) && (
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {elecSummary && (
            <>
              <span className="chip muted" title="برآورد توان الکتریکی از روی جریان میانگین سه‌فاز و ولتاژ ۶۶۰۰ ولت">
                توان تخمینی: <b dir="ltr">{elecSummary.estimatedPowerKw} kW</b>
              </span>
              <span
                className={`chip ${elecSummary.imbalanceSeverity === "danger" ? "danger" : elecSummary.imbalanceSeverity === "warn" ? "warn" : "live"}`}
                title="درصد عدم تعادل جریان بین سه فاز I1، I2 و I3"
              >
                عدم تعادل فاز: <b dir="ltr">{elecSummary.imbalancePct}%</b>
              </span>
            </>
          )}
          {isoVib && (
            <span
              className={`chip ${isoVib.tone === "danger" ? "danger" : isoVib.tone === "warn" ? "warn" : isoVib.tone === "ok" ? "live" : "accent"}`}
              title={isoVib.guidanceFa}
            >
              استاندارد ISO 10816-7: {isoVib.labelFa} — {isoVib.guidanceFa}
            </span>
          )}
        </div>
      )}

      {liveAlerts.length > 0 && (
        <div className="alert-strip" style={{ marginBottom: 0 }}>
          {liveAlerts.map((a) => (
            <div key={a.id} className={`alert-item ${a.severity}`}>
              <Icon name="alert" size={14} />
              <span className="msg">{a.message}</span>
            </div>
          ))}
        </div>
      )}

      <div className="form-grid">
        <div className="field">
          <JalaliDatePicker label="تاریخ ثبت (شمسی)" value={recordDay} onChange={setRecordDay} max={state.now.operationalDay} />
        </div>
        <div className="field">
          <label>ساعت ثبت</label>
          <select className="input" value={recordInterval} onChange={(e) => setRecordInterval(Number(e.target.value))}>
            {INTERVALS.map((iv, idx) => <option key={iv.label} value={idx}>ساعت {iv.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label>شیفت ثبت‌کننده</label>
          <select className="input" value={recordShift} onChange={(e) => setRecordShift(e.target.value)}>
            {shiftOptions.map((r) => <option key={r.key} value={r.key}>{r.label}{r.members.length ? ` — ${r.members.join(" و ")}` : ""}</option>)}
          </select>
        </div>
      </div>

      {MOTOR_PARAM_GROUPS.map((group) => (
        <div key={group.title}>
          <div className="panel-title" style={{ fontSize: 12, marginBottom: 6 }}>
            {group.title}
          </div>
          <div className="process-grid">
            {group.params.map((p) => {
              const current = motor.values[p.key];
              const exact = motor.exactValues[p.key] ?? null;
              return (
                <div key={p.key} className="param-card">
                  <div className="tag">
                    <span>{p.key}</span>
                    <div className="row" style={{ gap: 3, alignItems: "center" }}>
                      <span className="unit">{p.unit}</span>
                      <button
                        type="button"
                        tabIndex={-1}
                        className="btn tiny ghost"
                        style={{ padding: 2 }}
                        title={`باز کردن پوشه و انتخاب فایل خروجی ${motor.pumpTag} / ${p.key} برای نمودار`}
                        onClick={() => openModal(`نمودار و فایل ${motor.pumpTag} (${p.key})`, <ChartModal scope="motor" tag={tag} param={p.key} openLoaderInitially />, { wide: true })}
                      >
                        <Icon name="upload" size={12} />
                      </button>
                      <button
                        type="button"
                        tabIndex={-1}
                        className="btn tiny ghost"
                        style={{ padding: 2 }}
                        title={`نمودار ${motor.pumpTag} / ${p.key}`}
                        onClick={() => openModal(`نمودار ${motor.pumpTag} (${p.key})`, <ChartModal scope="motor" tag={tag} param={p.key} />, { wide: true })}
                      >
                        <Icon name="chart" size={12} />
                      </button>
                    </div>
                  </div>
                  <label>{p.label}</label>
                  <input
                    type="number"
                    step="any"
                    inputMode="decimal"
                    placeholder={current !== null ? String(current) : "—"}
                    value={form[p.key] ?? ""}
                    onChange={(e) => setForm((f) => ({ ...f, [p.key]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void save();
                    }}
                  />
                  <div className="tag" style={{ marginTop: 4, color: "var(--dim)", fontSize: 9.5 }}>
                    <span>{sameSlotAsDashboard ? (exact !== null ? `ثبت این ساعت: ${exact}` : "این ساعت ثبت نشده") : `تاریخ انتخابی: ${recordDay} (${selectedIntervalLabel})`} · آخرین قرائت: {current !== null ? current : "—"}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      <div className="note">
        این فرم برای تاریخ <b>{recordDay}</b>، ساعت <b>{selectedIntervalLabel}</b> و <b>{selectedShiftObj ? `${selectedShiftObj.label}${selectedShiftObj.members.length ? ` (${selectedShiftObj.members.join(" و ")})` : ""}` : state.shift.label}</b> است. جریان سه‌فاز، دماها، یاتاقان و لرزش هر موتور را در هر نوبت ثبت کنید. فیلد خالی، مقدار قبلی را تغییر نمی‌دهد؛ عددی که به‌عنوان «آخرین قرائت» می‌بینید فقط راهنماست و در نوبت جدید خودکار ثبت نمی‌شود.
      </div>

      <div className="row" style={{ justifyContent: "space-between" }}>
        <div className="row">
          <span className="small">شمارندهٔ ماندگار: <b dir="ltr">{displayMotorHours(motor.totalHours)}</b> ساعت</span>
          {!editingHours ? (
            <button type="button" className="btn tiny" onClick={() => { setHours(""); setEditingHours(true); }}>ویرایش شمارنده HMI</button>
          ) : (
            <>
              <input className="inline-input" style={{ width: 140 }} aria-label="مقدار جدید شمارنده HMI" placeholder="مقدار جدید HMI" type="number" min="0" step="any" value={hours} onChange={(e) => setHours(e.target.value)} />
              <button type="button" className="btn tiny" disabled={busy || hours === ""} onClick={async () => {
                if (!window.confirm(`شمارندهٔ ${tag} به ${hours} ساعت تغییر کند؟`)) return;
                const reason = state.me.role === "admin" && Number(hours) < motor.totalHours ? window.prompt("دلیل اصلاح شمارنده (ادمین):") ?? "" : "";
                const ok = await act("motor.hours", { tag, hours, reason });
                if (ok) { setHours(""); setEditingHours(false); }
              }}>ثبت تغییر</button>
              <button type="button" className="btn tiny ghost" disabled={busy} onClick={() => { setHours(""); setEditingHours(false); }}>انصراف</button>
            </>
          )}
        </div>
        <button type="button" className="btn primary" disabled={busy} onClick={save}>
          ثبت مقادیر واردشده
        </button>
      </div>

      <div>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center", marginBottom: 6, flexWrap: "wrap", gap: 6 }}>
          <div className="panel-title" style={{ fontSize: 12 }}>
            روند بلندمدت عایقی (مگر / PI) و لرزش یاتاقان
          </div>
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            <button type="button" className="btn tiny" onClick={() => openModal(`روند لرزش یاتاقان پمپ جلو ${motor.pumpTag}`, <ChartModal scope="motor" tag={tag} param="VIB-P-DE" />, { wide: true })}>
              <Icon name="chart" size={12} /> لرزش پمپ جلو (VIB-P-DE)
            </button>
            <button type="button" className="btn tiny" onClick={() => openModal(`روند لرزش یاتاقان پمپ عقب ${motor.pumpTag}`, <ChartModal scope="motor" tag={tag} param="VIB-P-NDE" />, { wide: true })}>
              <Icon name="chart" size={12} /> لرزش پمپ عقب (VIB-P-NDE)
            </button>
            <button type="button" className="btn tiny" onClick={() => openModal(`روند لرزش موتور جلو ${motor.pumpTag}`, <ChartModal scope="motor" tag={tag} param="VIB-M-DE" />, { wide: true })}>
              <Icon name="chart" size={12} /> لرزش موتور جلو (VIB-M-DE)
            </button>
            <button type="button" className="btn tiny" onClick={() => openModal(`روند لرزش موتور عقب ${motor.pumpTag}`, <ChartModal scope="motor" tag={tag} param="VIB-M-NDE" />, { wide: true })}>
              <Icon name="chart" size={12} /> لرزش موتور عقب (VIB-M-NDE)
            </button>
            <button type="button" className="btn tiny" onClick={() => openModal(`روند دمای یاتاقان پمپ ${motor.pumpTag}`, <ChartModal scope="motor" tag={tag} param="BRG-P-DE" />, { wide: true })}>
              <Icon name="chart" size={12} /> یاتاقان (BRG-P-DE)
            </button>
            <button type="button" className="btn tiny" onClick={() => openModal(`روند جریان فاز ۱ ${motor.pumpTag}`, <ChartModal scope="motor" tag={tag} param="I1" />, { wide: true })}>
              <Icon name="chart" size={12} /> جریان (I1)
            </button>
          </div>
        </div>
        {meggerSlope && (
          <div className={`note ${meggerSlope.direction === "falling" ? "warn-note" : ""}`} style={{ marginBottom: 8 }}>
            تحلیل روند مقاومت عایقی مگر ({meggerHistory.length} تست):{" "}
            <b>
              {meggerSlope.direction === "falling"
                ? `روند کاهشی (${meggerSlope.deltaTotal} واحد در بازه — نیازمند پایش عایقی)`
                : meggerSlope.direction === "rising"
                  ? `روند بهبود/صعودی (+${meggerSlope.deltaTotal})`
                  : "پایدار"}
            </b>
          </div>
        )}
        {meggerHistory.length === 0 ? (
          <div className="empty">هنوز تست مگری برای روند بلندمدت ثبت نشده است.</div>
        ) : (
          <div style={{ display: "grid", gap: 8 }}>
            {(() => {
              const pts = meggerHistory
                .map((r) => {
                  const vals = [0, 1, 2].map((i) => toMohm([r.statorU, r.statorV, r.statorW][i], [r.statorU60Unit, r.statorV60Unit, r.statorW60Unit][i] ?? r.unit)).filter((n): n is number => n !== null);
                  const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
                  const piAvg = [r.piStatorU, r.piStatorV, r.piStatorW, r.pi].filter((n): n is number => typeof n === "number" && Number.isFinite(n));
                  const piVal = piAvg.length ? piAvg.reduce((a, b) => a + b, 0) / piAvg.length : null;
                  return { day: r.day, avg, piVal, unit: r.unit };
                })
                .filter((x) => x.avg !== null);
              if (pts.length < 2) return null;
              const W = 540, H = 120, px = 38, py = 16;
              const vals = pts.map((p) => p.avg as number);
              const min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1;
              const X = (i: number) => px + (i / (pts.length - 1)) * (W - px * 2);
              const Y = (v: number) => py + (H - py * 2) - ((v - min) / span) * (H - py * 2);
              const pathD = pts.map((p, i) => `${i === 0 ? "M" : "L"}${X(i).toFixed(1)},${Y(p.avg as number).toFixed(1)}`).join(" ");
              return (
                <div className="chart-box" style={{ padding: 8 }}>
                  <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto" }} role="img" aria-label="نمودار روند مقاومت عایقی مگر">
                    <path d={pathD} fill="none" stroke="var(--accent)" strokeWidth="2.2" strokeLinejoin="round" />
                    {pts.map((p, i) => (
                      <circle key={p.day + i} cx={X(i)} cy={Y(p.avg as number)} r="3.2" fill="var(--accent)">
                        <title>{`${p.day}: ${(p.avg as number).toFixed(1)} ${p.unit}${p.piVal !== null ? ` · PI=${p.piVal.toFixed(2)}` : ""}`}</title>
                      </circle>
                    ))}
                  </svg>
                </div>
              );
            })()}
            <div className="table-wrap" style={{ maxHeight: 180 }}>
              <table className="data">
                <thead>
                  <tr><th>تاریخ</th><th>استاتور ۱ دقیقه (U1/V1/W1)</th><th>رتور ۱ دقیقه (U/V/W)</th><th>DAR استاتور</th><th>دما / رطوبت</th><th>نتیجه</th></tr>
                </thead>
                <tbody>
                  {meggerHistory.slice(-10).reverse().map((r) => {
                    const assessed = [
                      ...[0, 1, 2].map((i) => assessWinding({ r30: [r.statorU30, r.statorV30, r.statorW30][i], r30Unit: [r.statorU30Unit, r.statorV30Unit, r.statorW30Unit][i], r60: [r.statorU, r.statorV, r.statorW][i], r60Unit: [r.statorU60Unit, r.statorV60Unit, r.statorW60Unit][i] ?? r.unit, r10: [r.statorU10, r.statorV10, r.statorW10][i], r10Unit: [r.statorU10Unit, r.statorV10Unit, r.statorW10Unit][i], dar: [r.statorUDar, r.statorVDar, r.statorWDar][i], pi: [r.piStatorU, r.piStatorV, r.piStatorW][i] }, r.windingTemp)),
                      ...[0, 1, 2].map((i) => assessWinding({ r30: [r.rotorU30, r.rotorV30, r.rotorW30][i], r30Unit: [r.rotorU30Unit, r.rotorV30Unit, r.rotorW30Unit][i], r60: [r.rotorU, r.rotorV, r.rotorW][i], r60Unit: [r.rotorU60Unit, r.rotorV60Unit, r.rotorW60Unit][i] ?? r.unit, r10: [r.rotorU10, r.rotorV10, r.rotorW10][i], r10Unit: [r.rotorU10Unit, r.rotorV10Unit, r.rotorW10Unit][i], dar: [r.rotorUDar, r.rotorVDar, r.rotorWDar][i], pi: [r.piRotor, r.piRotorV, r.piRotorW][i] }, r.windingTemp)),
                    ];
                    const res = assessed.some((x) => x.result === "مردود") ? "مردود" : assessed.some((x) => x.result === "مرزی") ? "مرزی" : assessed.every((x) => x.result === "نامشخص") ? "نامشخص" : "قابل قبول";
                    const fr = (v: number | null, u: string) => formatReading(v, u);
                    return (
                    <tr key={r.id}>
                      <td className="mono tiny">{r.day}</td>
                      <td className="mono tiny" dir="ltr">{fr(r.statorU, r.statorU60Unit ?? r.unit)} / {fr(r.statorV, r.statorV60Unit ?? r.unit)} / {fr(r.statorW, r.statorW60Unit ?? r.unit)}</td>
                      <td className="mono tiny" dir="ltr">{fr(r.rotorU, r.rotorU60Unit ?? r.unit)} / {fr(r.rotorV, r.rotorV60Unit ?? r.unit)} / {fr(r.rotorW, r.rotorW60Unit ?? r.unit)}</td>
                      <td className="mono tiny">{[assessed[0].dar, assessed[1].dar, assessed[2].dar].map((x) => x ?? "—").join(" / ")}</td>
                      <td className="mono tiny">{r.windingTemp !== null ? `${r.windingTemp}°C` : "—"} / {r.humidity !== null ? `${r.humidity}٪` : "—"}</td>
                      <td><span className={`chip ${res === "قابل قبول" ? "live" : res === "مرزی" ? "warn" : res === "مردود" ? "danger" : "muted"}`}>{res}</span></td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      <div>
        <div className="panel-title" style={{ fontSize: 12, marginBottom: 6 }}>
          تاریخچه سرویس‌ها
        </div>
        {serviceHistory.length === 0 ? (
          <div className="empty">سرویسی ثبت نشده است.</div>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>تاریخ</th>
                  <th>ساعت HMI</th>
                  <th>انجام‌دهندگان</th>
                  <th>یادداشت</th>
                  <th>شیفت</th>
                </tr>
              </thead>
              <tbody>
                {serviceHistory.map((s) => (
                  <tr key={s.id}>
                    <td className="mono tiny">{s.day}</td>
                    <td className="mono">{s.hours}</td>
                    <td>{s.workers || "—"}</td>
                    <td>{s.note || "—"}</td>
                    <td className="tiny">{s.shiftLabel || s.shiftKey}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="row tiny muted" style={{ justifyContent: "space-between" }}>
        <span>حدود هشدار: دما {state.settings.windingWarn}°C / بحرانی {state.settings.windingCrit}°C</span>
        <span>لرزش {state.settings.vibWarn} / {state.settings.vibCrit} mm/s</span>
        <span>یاتاقان {state.settings.bearingWarn} / {state.settings.bearingCrit}°C</span>
        <span>آخرین مگر: {motor.lastMeggerDay} | آخرین روغن: {motor.lastOilDay}</span>
      </div>
    </div>
  );
}

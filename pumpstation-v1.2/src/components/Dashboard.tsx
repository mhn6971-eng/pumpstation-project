"use client";

import { useEffect, useRef, useState } from "react";
import { useApp, type AppContextValue } from "./context";
import { Icon, Panel } from "./ui";
import MotorCard from "./MotorCard";
import MotorDetail from "./MotorDetail";
import { MotorServiceForm, MotorServiceStartForm } from "./ServiceForm";
import ChartModal from "./ChartModal";
import { addDaysToDay, operationalDay } from "@/lib/jalali";
import { INSPECTION_ITEMS, parseManualReport } from "@/lib/manual-report";
import { MOTOR_PARAMS, pumpTagOf } from "@/lib/domain";

const MOTOR_DETAIL_KEYS = MOTOR_PARAMS.map(({ key }) => key);
import JalaliDatePicker from "./JalaliDatePicker";

export default function Dashboard() {
  const { state, day, interval, setDay, setInterval, act, busy, openModal, goTab } = useApp();
  const op = operationalDay();

  const activeAlerts = state.alerts.filter((a) => !a.seenAt && !a.actedAt && !a.resolvedAt);
  const on = state.motors.filter((m) => m.state === "on");
  const off = state.motors.filter((m) => m.state === "off");
  const svc = state.motors.filter((m) => m.state === "service");
  const [processDrafts, setProcessDrafts] = useState<Record<string, string>>({});
  const [monthlyHours, setMonthlyHours] = useState<Record<string, { hours: number | null; knownDays: number; monthDays: number }> | null>(null);
  const [winccStaleMsg, setWinccStaleMsg] = useState("");
  const monthlyKey = day.slice(0, 7);
  const motorStatesSignature = state.motors.map((m) => `${m.tag}:${m.state}:${Math.round(m.totalHours * 10)}`).join("|");
  useEffect(() => {
    let active = true;
    void fetch(`/api/motor-hours?month=${encodeURIComponent(monthlyKey)}`, { cache: "no-store", signal: AbortSignal.timeout(20000) })
      .then(async (response) => {
        if (!response.ok) throw new Error("monthly hours unavailable");
        return response.json() as Promise<{ monthly: { tag: string; hours: number | null; knownDays: number; monthDays: number }[] }>;
      })
      .then((data) => { if (active) setMonthlyHours(Object.fromEntries(data.monthly.map((item) => [item.tag, { hours: item.hours, knownDays: item.knownDays, monthDays: item.monthDays }]))); })
      .catch(() => { if (active) setMonthlyHours((prev) => prev ?? {}); });
    return () => { active = false; };
  }, [monthlyKey, motorStatesSignature]);

  useEffect(() => {
    let active = true;
    void fetch("/api/wincc-os?summary=1", { cache: "no-store", signal: AbortSignal.timeout(8000) })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!active || !j?.ok) return;
        const msg = j.staleStatus?.stale ? String(j.staleStatus.message ?? "") : "";
        setWinccStaleMsg(msg);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [day]);
  const pendingProcessDrafts = Object.entries(processDrafts).filter(([, value]) => value.trim() !== "");

  function updateProcessDraft(tag: string, value: string | null) {
    setProcessDrafts((current) => {
      const next = { ...current };
      if (value === null) delete next[tag];
      else next[tag] = value;
      return next;
    });
  }


  async function commitProcessValue(tag: string, value: string) {
    if (!Number.isFinite(Number(value))) return false;
    return Boolean(await act("process.set", { tag, value, day, intervalIndex: interval }));
  }

  async function saveProcessBatch() {
    const values = pendingProcessDrafts.filter(([tag, value]) => state.process.some((p) => p.tag === tag) && Number.isFinite(Number(value))).map(([tag, value]) => ({ tag, value: Number(value) }));
    if (!values.length) return;
    const ok = await act("process.batch", { values, day, intervalIndex: interval });
    if (ok) setProcessDrafts({});
  }

  function changeInterval(next: number) {
    if (pendingProcessDrafts.length && !window.confirm("مقدارهای واردشده هنوز ثبت نشده‌اند. با تغییر بازه، این ورودی‌ها پاک شوند؟")) return;
    setProcessDrafts({});
    setInterval(next);
  }

  function changeDay(next: string) {
    if (pendingProcessDrafts.length && !window.confirm("مقدارهای واردشده هنوز ثبت نشده‌اند. با تغییر روز، این ورودی‌ها پاک شوند؟")) return;
    setProcessDrafts({});
    setDay(next);
  }

  async function printReport() {
    const id = await act("report.create", { kind: "daily", day });
    if (typeof id === "number") window.open(`/report/${id}`, "_blank");
  }
  async function handoverReport() {
    const id = await act("report.create", { kind: "handover", day });
    if (typeof id === "number") window.open(`/report/${id}`, "_blank");
  }
  async function sendReport() {
    await act("report.send", { kind: "daily", day });
  }

  return (
    <div className="grid">
      {winccStaleMsg && (
        <div className="alert-item warning" role="alert">
          <Icon name="alert" size={16} />
          <span className="msg"><strong>هشدار دادهٔ WinCC:</strong> {winccStaleMsg}</span>
        </div>
      )}
      {/* نوار هشدار؛ پس از «اقدام کردم» به سربرگ هشدارها منتقل می‌شود */}
      <div className="alert-strip">
        {state.pmReminders.slice(0, 6).map((reminder) => (
          <div key={`pm-${reminder.tag}`} className={`alert-item ${reminder.status === "overdue" ? "critical" : "warning"}`}>
            <span className="tag">PM · {reminder.tag}</span>
            <span className="msg">{reminder.status === "overdue" ? `موعد PM گذشته: ${Math.abs(reminder.daysUntil)} روز` : reminder.status === "due" ? "موعد PM امروز است" : `موعد PM تا ${reminder.daysUntil} روز دیگر`} — {reminder.name}</span>
            <span className="chip muted" style={{ padding: "3px 8px" }}>{reminder.dueDay}</span>
            <button type="button" className="btn tiny" disabled={busy} onClick={() => goTab("pm")}>ثبت PM</button>
          </div>
        ))}
        {activeAlerts.length === 0 && state.pmReminders.length === 0 && <div className="chip live" style={{ justifySelf: "start", padding: "9px 14px" }}><Icon name="check" size={14} /> هشدار فعالی وجود ندارد</div>}
        {activeAlerts.slice(0, 20).map((a) => {
          const isPeriodic = a.param === "MEGGER_DUE" || a.param === "VIB_DUE";
          const periodicTitle = a.param === "MEGGER_DUE" ? `پمپ ${pumpTagOf(a.tag)} — تست مگر` : `پمپ ${pumpTagOf(a.tag)} — پیگیری لرزش`;
          return (
            <div key={a.id} className={`alert-item ${a.severity}`}>
              <span className="tag">{isPeriodic ? pumpTagOf(a.tag) : a.tag}</span>
              <span className="msg">{a.message}</span>
              <span className="chip muted" style={{ padding: "3px 8px" }}>{a.at.slice(11, 16)}{a.seenAt ? " — دیده شد" : ""}</span>
              <div className="row" style={{ gap: 6 }}>
                {isPeriodic && (
                  <button type="button" className="btn tiny" disabled={busy} onClick={() => openModal(periodicTitle, <MotorDetail tag={a.tag} />, { wide: true })}>ثبت / پیگیری</button>
                )}
                <button type="button" className="btn tiny" disabled={busy || Boolean(a.seenAt)} onClick={() => act("alert.ack", { id: a.id, kind: "seen" })}>دیدم</button>
                <button type="button" className="btn tiny green" disabled={busy} onClick={() => act("alert.ack", { id: a.id, kind: "acted" })}>اقدام کردم</button>
              </div>
            </div>
          );
        })}
      </div>

      {on.filter((motor) => MOTOR_DETAIL_KEYS.some((key) => motor.exactValues[key] === null || motor.exactValues[key] === undefined)).length > 0 && (
        <div className="alert-strip" role="status" aria-label="یادآوری ثبت جزئیات موتورهای روشن">
          {on.filter((motor) => MOTOR_DETAIL_KEYS.some((key) => motor.exactValues[key] === null || motor.exactValues[key] === undefined)).map((motor) => (
            <button key={`detail-reminder-${motor.tag}`} type="button" className="alert-item warning" style={{ width: "100%", textAlign: "start", cursor: "pointer" }} onClick={() => openModal(`پمپ ${motor.pumpTag} — ثبت جزئیات`, <MotorDetail tag={motor.tag} />, { wide: true, sub: `${motor.pumpTag} — ${day} — ساعت ${state.now.intervalLabel}` })}>
              <Icon name="alert" size={15} />
              <span className="msg">{motor.pumpTag} روشن است؛ جزئیات جریان، دما، یاتاقان یا لرزش این نوبت کامل نیست. برای ثبت مستقیم کلیک کنید.</span>
              <span className="btn tiny detail-missing">ثبت جزئیات</span>
            </button>
          ))}
        </div>
      )}

      {/* بازه‌های ثبت (با ناوبری روز در همین پنل) */}
      <Panel
        title="ساعت‌های ثبت پارامترها"
        icon="clock"
        actions={
          <>
            {day !== op.day && <span className="chip warn">ثبت دیرهنگام — {day}</span>}
            <JalaliDatePicker label="انتخاب تاریخ ثبت (شمسی)" value={day} onChange={changeDay} max={op.day} />
            <button type="button" className="btn tiny" onClick={() => changeDay(addDaysToDay(day, -1))}>روز قبل</button>
            <button type="button" className="btn tiny" onClick={() => changeDay(op.day)}>امروز</button>
            <button type="button" className="btn tiny" disabled={day >= op.day} onClick={() => changeDay(addDaysToDay(day, 1))}>روز بعد</button>
          </>
        }
      >
        <div className="intervals">
          {state.intervals.map((it) => {
            const missing = it.filled === 0;
            const partial = it.filled > 0 && it.filled < it.total;
            return (
              <button key={it.index} type="button" className={`interval ${it.current ? "current" : ""} ${missing ? "missing" : partial ? "partial" : "filled"} ${interval === it.index ? "selected" : ""}`} onClick={() => changeInterval(it.index)} title={`ثبت ساعت ${it.label}: ${it.filled} از ${it.total} پارامتر`}>
                ساعت {it.label}
                <span className="n">{missing ? "هنوز ثبتی ندارد" : it.filled === it.total ? `همهٔ ${it.total} پارامتر ثبت شده` : `${it.filled} پارامتر از ${it.total} ثبت شده`}{it.current ? " · جاری" : ""}</span>
              </button>
            );
          })}
        </div>
        <p className="panel-sub" style={{ marginTop: 8 }}>ثبت‌ها به‌ترتیب در ساعت‌های ۱۲:۰۰، ۱۸:۰۰، ۲۴:۰۰ و ۰۶:۰۰ انجام می‌شود؛ هر ساعت خانهٔ جدا دارد و مقدار ساعت قبلی به ساعت بعد منتقل نمی‌شود. تکرار یک عدد واقعی در دو ساعت متفاوت مجاز است و خطا محسوب نمی‌شود. با Tab بین ورودی‌های عددی حرکت کنید؛ Enter فقط همان پارامتر را ثبت می‌کند.</p>
      </Panel>

      {/* پارامترهای فرآیندی */}
      <Panel title="پارامترهای فرآیندی" icon="gauge" actions={<button type="button" className="btn tiny primary" disabled={busy || pendingProcessDrafts.length === 0} onClick={() => void saveProcessBatch()}>ثبت داده‌های واردشده ({pendingProcessDrafts.length})</button>}>
        <div className="process-grid">
          {state.process.map((p) => {
            const draftNum = processDrafts[p.tag] !== undefined && processDrafts[p.tag].trim() !== "" && Number.isFinite(Number(processDrafts[p.tag])) ? Number(processDrafts[p.tag]) : null;
            const activeVal = draftNum ?? p.exactValue;
            const prevReading = p.otherReadings
              .filter((r) => r.intervalIndex < interval)
              .sort((a, b) => b.intervalIndex - a.intervalIndex)[0];
            const delta = activeVal !== null && prevReading ? Math.round((activeVal - prevReading.value) * 100) / 100 : null;
            const rangeMin = p.critMin ?? p.warnMin;
            const rangeMax = p.critMax ?? p.warnMax;
            const hasRange = rangeMin !== null && rangeMax !== null && rangeMax > rangeMin;
            const valForBar = activeVal ?? p.value;
            const pctPos = hasRange && valForBar !== null
              ? Math.max(0, Math.min(100, ((valForBar - rangeMin) / (rangeMax - rangeMin)) * 100))
              : null;
            const warnStartPct = hasRange && p.warnMin !== null ? Math.max(0, Math.min(100, ((p.warnMin - rangeMin) / (rangeMax - rangeMin)) * 100)) : 0;
            const warnEndPct = hasRange && p.warnMax !== null ? Math.max(0, Math.min(100, ((p.warnMax - rangeMin) / (rangeMax - rangeMin)) * 100)) : 100;
            return (
              <div key={p.tag} className={`param-card ${p.out ? "out" : ""}`}>
                <div className="tag">
                  <span>{p.tag}</span>
                  <div className="row" style={{ gap: 2 }}>
                    <button type="button" tabIndex={-1} className="btn tiny ghost" style={{ padding: 3 }} title={`باز کردن پوشه و انتخاب فایل خروجی ${p.tag} برای نمودار`} onClick={() => openModal(`نمودار و فایل ${p.tag}`, <ChartModal scope="process" tag={p.tag} param={p.tag} openLoaderInitially />, { wide: true })}><Icon name="upload" size={13} /></button>
                    <button type="button" tabIndex={-1} className="btn tiny ghost" style={{ padding: 3 }} title={`نمودار ${p.tag}`} onClick={() => openModal(`نمودار ${p.tag}`, <ChartModal scope="process" tag={p.tag} param={p.tag} />, { wide: true })}><Icon name="chart" size={13} /></button>
                  </div>
                </div>
                <label>{p.label}</label>
                <NumericCell key={`${day}:${interval}:${p.tag}`} value={p.exactValue} savedValue={p.exactValue} commitOnBlur={false} onDraftChange={(v) => updateProcessDraft(p.tag, v)} onCommit={(v) => commitProcessValue(p.tag, v)} />
                <div className="tag" style={{ marginTop: 5, color: p.out ? "var(--red)" : "var(--dim)", fontWeight: 400 }}>
                  <span>{p.unit} {p.value !== null && p.out ? <b className="star">*</b> : ""}</span>
                  <span className="tiny">حد: {p.warnMin ?? "—"} … {p.warnMax ?? "—"}</span>
                </div>
                {hasRange && (
                  <div
                    aria-hidden="true"
                    title={`موقعیت در بازهٔ مجاز (${p.warnMin ?? rangeMin} تا ${p.warnMax ?? rangeMax} ${p.unit})`}
                    style={{
                      position: "relative",
                      height: 6,
                      borderRadius: 999,
                      background: "var(--panel-2)",
                      border: "1px solid var(--line)",
                      marginTop: 5,
                      overflow: "hidden",
                    }}
                  >
                    <div
                      style={{
                        position: "absolute",
                        top: 0,
                        bottom: 0,
                        left: `${warnStartPct}%`,
                        width: `${Math.max(4, warnEndPct - warnStartPct)}%`,
                        background: "rgba(34, 197, 94, 0.28)",
                      }}
                    />
                    {pctPos !== null && (
                      <div
                        style={{
                          position: "absolute",
                          top: -1,
                          bottom: -1,
                          left: `calc(${pctPos}% - 3px)`,
                          width: 6,
                          borderRadius: 999,
                          background: p.out ? "var(--red)" : "var(--accent)",
                        }}
                      />
                    )}
                  </div>
                )}
                {delta !== null && (
                  <div className="tiny" style={{ marginTop: 3, color: Math.abs(delta) > 0 ? "var(--accent)" : "var(--dim)" }} dir="ltr">
                    Δ از نوبت قبل: {delta > 0 ? `+${delta}` : delta} {p.unit}
                  </div>
                )}
                {p.legacyReadings.length > 0 && <div className="small muted" style={{ marginTop: 5, lineHeight: 1.6 }}>
                  ثبت‌های برنامهٔ قدیمی: {p.legacyReadings.map((reading) => `${reading.intervalLabel}: ${reading.value} ${p.unit}`).join(" · ")}
                </div>}
              </div>
            );
          })}
          <div className="param-card" style={{ borderColor: "var(--accent)" }}>
            <div className="tag">
              <span>TOTAL-FIT</span>
              <div className="row" style={{ gap: 2 }}>
                <button type="button" tabIndex={-1} className="btn tiny ghost" style={{ padding: 3 }} title="باز کردن پوشه و انتخاب فایل خروجی TOTAL-FIT برای نمودار" onClick={() => openModal("توتال ماهانه — انتخاب فایل", <ChartModal scope="total" openLoaderInitially />, { wide: true })}><Icon name="upload" size={13} /></button>
                <button type="button" tabIndex={-1} className="btn tiny ghost" style={{ padding: 3 }} title="جدول و نمودار ماهانه" onClick={() => openModal("توتال ماهانه", <ChartModal scope="total" />, { wide: true })}><Icon name="chart" size={13} /></button>
              </div>
            </div>
            <label>توتال روزانه دبی (متر مکعب)</label>
            <NumericCell value={state.total} onCommit={(v) => act("total.set", { value: v, day })} />
            <div className="tag" style={{ marginTop: 5, color: "var(--dim)", fontWeight: 400 }}><span>m³ — مستقل از شیفت</span><span>{state.total !== null ? "ثبت شد" : "ثبت نشده"}</span></div>
            <button type="button" tabIndex={-1} className="btn tiny" style={{ marginTop: 6, width: "100%" }} onClick={() => openModal("توتال ماهانه", <ChartModal scope="total" />, { wide: true })}><Icon name="chart" size={12} /> جدول و نمودار ماهانه</button>
          </div>
        </div>
      </Panel>

      {/* پمپ‌های اصلی: شناسهٔ نمایشی P است؛ داده و API همچنان از تگ داخلی موتور M استفاده می‌کنند. */}
      <Panel title="پمپ‌های اصلی P-01 تا P-08" icon="bolt" hint={`بازه سرویس ${state.settings.serviceInterval} ساعت`}>
        <div className="note" style={{ marginBottom: 10 }}>در هر نوبت ثبت (۱۲:۰۰، ۱۸:۰۰، ۲۴:۰۰ و ۰۶:۰۰)، پس از انتخاب بازهٔ همان ساعت، جزئیات موتور را هم ثبت کنید: سه جریان فاز، دما، دمای یاتاقان و لرزش. ۷ پارامتر فرآیندی بالای صفحه نیز برای همین نوبت جداگانه ثبت می‌شوند.</div>
        <div className="motor-summary">
          <div className="box on"><b style={{ color: "var(--green)" }}>● پمپ‌های روشن ({on.length})</b><div className="tags">{on.length ? on.map((m) => <span key={m.tag}>{m.pumpTag}</span>) : <span className="muted">—</span>}</div></div>
          <div className="box off"><b style={{ color: "var(--muted)" }}>● پمپ‌های خاموش / آماده به کار ({off.length})</b><div className="tags">{off.length ? off.map((m) => <span key={m.tag}>{m.pumpTag}</span>) : <span className="muted">—</span>}</div></div>
          <div className="box svc"><b style={{ color: "var(--amber)" }}>● پمپ‌های در حال سرویس ({svc.length})</b><div className="tags">{svc.length ? svc.map((m) => <span key={m.tag}>{m.pumpTag}</span>) : <span className="muted">—</span>}</div></div>
        </div>
        <div className="motors-grid">
          {state.motors.map((m) => (
            <MotorCard
              key={m.tag}
              m={m}
              settings={state.settings}
              monthly={monthlyHours?.[m.tag] ?? null}
              monthlyLoading={monthlyHours === null}
              monthLabel={monthlyKey}
              busy={busy}
              onOpen={() => openModal(`پمپ ${m.pumpTag} — ثبت داده و جزئیات`, <MotorDetail tag={m.tag} />, { wide: true, sub: `${m.pumpTag} — ${day} — ساعت ${state.now.intervalLabel}` })}
              onState={(next) => {
                if (next === "service") openModal(`علامت‌گذاری پمپ ${m.pumpTag} در حال سرویس`, <MotorServiceStartForm tag={m.tag} />);
                else void act("motor.state", { tag: m.tag, state: next });
              }}
              onService={() => openModal(`سرویس ماهانهٔ پمپ ${m.pumpTag}`, <MotorServiceForm tag={m.tag} />, { wide: true, sub: "ذغال‌ها، ساعت HMI، مگر و روغن" })}
              onChart={() => openModal(`نمودار پمپ ${m.pumpTag}`, <ChartModal scope="motor" tag={m.tag} param="T10" />, { wide: true })}
            />
          ))}
        </div>
      </Panel>

      {/* گزارش دستی اپراتور */}
      <ManualReportPanel
        key={`${day}:${state.note}`}
        note={state.note}
        day={day}
        shiftLabel={state.shift.label}
        members={state.shift.members}
        busy={busy}
        act={act}
      />

      {/* انتهای صفحه: فقط ارسال و چاپ */}
      <div className="panel" style={{ display: "flex", flexWrap: "wrap", gap: 10, justifyContent: "space-between", alignItems: "center" }}>
        <div className="small muted">زیر گزارش، نام <b>{state.shift.label}</b> و اپراتورها ({state.shift.members.join(" و ")}) ثبت می‌شود. نسخهٔ قبلی گزارش هرگز حذف نمی‌شود.</div>
        <div className="row">
          <button type="button" className="btn primary" style={{ padding: "11px 18px", fontSize: 15 }} disabled={busy} onClick={sendReport}><Icon name="bolt" size={15} /> ارسال گزارش</button>
          <button type="button" className="btn" style={{ padding: "11px 18px", fontSize: 15 }} disabled={busy} onClick={printReport}><Icon name="file" size={15} /> چاپ گزارش</button>
          <button type="button" className="btn" style={{ padding: "11px 18px", fontSize: 15 }} disabled={busy} onClick={handoverReport}><Icon name="check" size={15} /> گزارش تحویل شیفت</button>
        </div>
      </div>
    </div>
  );
}

function ManualReportPanel({ note, day, shiftLabel, members, busy, act }: {
  note: string;
  day: string;
  shiftLabel: string;
  members: string[];
  busy: boolean;
  act: AppContextValue["act"];
}) {
  const [manualReport, setManualReport] = useState(() => parseManualReport(note));
  const checks = manualReport.checks ?? Array(8).fill("11111111") as string[];
  return (
    <Panel title="گزارش دستی اپراتور" icon="file" hint={`${shiftLabel} — ${members.join(" و ")} — ${day}`}>
      <div className="manual-report-grid">
        <div className="field">
          <label>شرح عملیات انجام‌شده</label>
          <textarea className="input" rows={8} value={manualReport.operations} onChange={(e) => setManualReport({ ...manualReport, operations: e.target.value })} placeholder="کارها و اقدامات انجام‌شده در این شیفت…" />
        </div>
        <div>
          <h4 className="inspection-heading">چک لیست روزانه موتور و پمپ های اصلی</h4>
          <p className="small muted" style={{ margin: "2px 0 8px" }}>تیک‌ها به‌صورت پیش‌فرض خورده‌اند؛ پیش از ذخیره مواردی را که بازدید نشده‌اند بردارید. هر تیک یعنی مورد بازدید شده، نه تأیید سلامت.</p>
          <div className="table-wrap inspection-table-wrap"><table className="data inspection-table"><thead><tr><th>پمپ</th>{INSPECTION_ITEMS.map((name) => <th key={name}>{name}</th>)}</tr></thead><tbody>
            {checks.map((row, motor) => <tr key={motor}><td className="mono">P-{String(motor + 1).padStart(2, "0")}</td>{INSPECTION_ITEMS.map((name, item) => <td key={name}><label className="inspection-check-hit"><input className="inspection-check" type="checkbox" aria-label={`پمپ ${motor + 1}، ${name}`} checked={row[item] === "1"} onChange={(e) => { const next = [...checks]; next[motor] = row.slice(0, item) + (e.target.checked ? "1" : "0") + row.slice(item + 1); setManualReport({ ...manualReport, checks: next }); }} /></label></td>)}</tr>)}
          </tbody></table></div>
        </div>
      </div>
      <div className="row" style={{ marginTop: 10, justifyContent: "flex-end" }}>
        <button type="button" className="btn primary" disabled={busy} onClick={() => act("note.save", { operations: manualReport.operations, checks, day, expected: note })}>ذخیره گزارش دستی</button>
      </div>
    </Panel>
  );
}

function NumericCell({ value, savedValue = value, onCommit, onDraftChange, commitOnBlur = true }: {
  value: number | null;
  savedValue?: number | null;
  onCommit: (value: string) => Promise<boolean | number>;
  onDraftChange?: (value: string | null) => void;
  commitOnBlur?: boolean;
}) {
  const [text, setText] = useState(value === null ? "" : String(value));
  const [dirty, setDirty] = useState(false);
  const busyRef = useRef(false);
  const lastCommittedRef = useRef<string | null>(null);
  useEffect(() => {
    const t = window.setTimeout(() => {
      setText(value === null ? "" : String(value));
      setDirty(false);
      lastCommittedRef.current = null;
    }, 0);
    return () => window.clearTimeout(t);
  }, [value, savedValue]);
  async function commit() {
    if (!dirty || text === "") return true;
    const numeric = Number(text);
    if (!Number.isFinite(numeric)) return false;
    if (savedValue !== null && numeric === savedValue) {
      setDirty(false);
      onDraftChange?.(null);
      return true;
    }
    if (busyRef.current) return false;
    if (lastCommittedRef.current === text) return true;
    busyRef.current = true;
    lastCommittedRef.current = text;
    const ok = Boolean(await onCommit(text));
    busyRef.current = false;
    if (ok) {
      setDirty(false);
      onDraftChange?.(null);
    } else {
      lastCommittedRef.current = null;
    }
    return ok;
  }
  return (
    <input type="number" step="any" inputMode="decimal" placeholder="—" value={text}
      onChange={(e) => { setText(e.target.value); setDirty(true); onDraftChange?.(e.target.value); }}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void commit(); } }}
      onBlur={() => { if (commitOnBlur) void commit(); }} />
  );
}

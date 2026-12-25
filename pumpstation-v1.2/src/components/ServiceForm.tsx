"use client";

import { useState } from "react";
import { useApp } from "./context";
import { Icon } from "./ui";
import JalaliDatePicker from "./JalaliDatePicker";

const PHASES = ["U", "V", "W"] as const;

function shiftListOf(state: ReturnType<typeof useApp>["state"]) {
  return state.roster.length
    ? state.roster
    : [{ key: state.shift.key, label: state.shift.label, members: state.shift.members, role: "shift" }];
}

/** فرم کامل سرویس ماهانه موتور اصلی (مطابق نسخهٔ Flask): ۲۴ قرائت ذغال، ساعت HMI، انجام‌دهندگان، یادداشت */
export function MotorServiceForm({ tag }: { tag: string }) {
  const { state, act, busy, closeModal, openModal } = useApp();
  const motor = state.motors.find((m) => m.tag === tag);
  const [serviceDay, setServiceDay] = useState(state.now.day);
  const [shiftKey, setShiftKey] = useState(state.shift.key);
  const [hours, setHours] = useState(motor ? String(motor.totalHours) : "");
  const [note, setNote] = useState("");
  const [brush, setBrush] = useState<Record<string, string>>({});
  const history = state.motorServices.filter((s) => s.tag === tag);
  const [showHistory, setShowHistory] = useState(false);
  const lastMegger = state.meggers.find((m) => m.tag === tag);
  const lastOil = state.oils.find((o) => o.tag === tag);
  const shiftOptions = shiftListOf(state);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const id = await act("motor.service", { tag, hours, note, brush, day: serviceDay, shiftKey });
    if (id) {
      closeModal();
      if (typeof id === "number") window.open(`/report/${id}`, "_blank");
    }
  }

  return (
    <form onSubmit={submit} className="grid" style={{ gap: 12 }}>
      <div className="note">ساعت HMI زمان سرویس را وارد کنید؛ ساعت از سرویس، اختلاف ساعت فعلی و ساعت واردشده است. مثلاً ۱۷۰۰ منهای ۱۶۵۰ برابر ۵۰ ساعت است. ثبت سابقه وضعیت کنونی موتور را تغییر نمی‌دهد؛ وضعیت واقعی را جداگانه ثبت کنید. گزارش سرویس قابل چاپ است.</div>
      <div className="form-grid">
        <div className="field"><label>شمارنده HMI هنگام سرویس</label><input className="input mono" type="number" step="any" value={hours} onChange={(e) => setHours(e.target.value)} required /></div>
        <div className="field"><JalaliDatePicker label="تاریخ سرویس" value={serviceDay} onChange={setServiceDay} max={state.now.operationalDay} /></div>
        <div className="field"><label>شیفت ثبت‌کننده</label><select className="input" value={shiftKey} onChange={(e) => setShiftKey(e.target.value)}>{shiftOptions.map((r) => <option key={r.key} value={r.key}>{r.label}{r.members.length ? ` — ${r.members.join(" و ")}` : ""}</option>)}</select></div>
      </div>
      <div>
        <div className="panel-title" style={{ fontSize: 14, marginBottom: 6 }}><Icon name="bolt" size={14} /> قرائت ذغال‌ها (۸ برس برای هر فاز — میلی‌متر)</div>
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>فاز</th>{Array.from({ length: 8 }, (_, i) => <th key={i}>برس {i + 1}</th>)}</tr></thead>
            <tbody>
              {PHASES.map((ph) => (
                <tr key={ph}>
                  <td className="mono" style={{ fontWeight: 700 }}>{ph}</td>
                  {Array.from({ length: 8 }, (_, i) => {
                    const k = `${ph}${i + 1}`;
                    return <td key={k}><input className="inline-input" style={{ width: 64, padding: "5px 6px", fontSize: 14 }} type="number" step="any" value={brush[k] ?? ""} onChange={(e) => setBrush({ ...brush, [k]: e.target.value })} /></td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="field"><label>یادداشت سرویس</label><textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="تعویض ذغال، تمیزکاری حلقه‌ها، بررسی یاتاقان، تنظیم کوپلینگ…" /></div>

      <div className="row" style={{ justifyContent: "space-between" }}>
        <div className="row">
          <span className="chip muted">آخرین تست مگر: {lastMegger?.day ?? "—"}</span>
          <span className="chip muted">آخرین تعویض روغن پمپ: {lastOil?.day ?? "—"}</span>
          <button type="button" className="btn tiny" onClick={() => openModal(`تست مگر ${tag}`, <MeggerForm tag={tag} />)}>ثبت تست مگر</button>
          <button type="button" className="btn tiny" onClick={() => openModal(`تعویض روغن پمپ ${tag}`, <OilForm tag={tag} />)}>ثبت تعویض روغن پمپ</button>
        </div>
        <div className="row">
          <button type="button" className="btn ghost" onClick={closeModal}>انصراف</button>
          <button type="submit" className="btn primary" disabled={busy}><Icon name="wrench" size={14} /> ثبت سرویس و ساخت گزارش</button>
        </div>
      </div>

      <div>
        <button type="button" className="btn tiny" onClick={() => setShowHistory((value) => !value)}>
          تاریخچهٔ سرویس {tag} ({history.length}) {showHistory ? "▲" : "▼"}
        </button>
        {showHistory && <MotorServiceHistory tag={tag} />}
      </div>
    </form>
  );
}

/** تست مگر — فقط ۴ آیتم قفل‌شده + ولتاژ تست */
export function MeggerForm({ tag }: { tag: string }) {
  const { state, act, busy, closeModal } = useApp();
  const [meggerDay, setMeggerDay] = useState(state.now.day);
  const [shiftKey, setShiftKey] = useState(state.shift.key);
  const [f, setF] = useState<Record<string, string>>({ testVoltage: "1000", testVoltageRotor: "1000", unit: "MΩ" });
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  const history = state.meggers.filter((m) => m.tag === tag);
  const shiftOptions = shiftListOf(state);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const id = await act("motor.megger", { tag, ...f, testVoltage: Number(f.testVoltage), testVoltageRotor: Number(f.testVoltageRotor || f.testVoltage), unit: f.unit || "MΩ", day: meggerDay, shiftKey });
    if (id) closeModal();
  }
  return (
    <form onSubmit={submit}>
      <div className="form-grid" style={{ marginBottom: 10 }}>
        <div className="field"><JalaliDatePicker label="تاریخ تست" value={meggerDay} onChange={setMeggerDay} max={state.now.operationalDay} /></div>
        <div className="field"><label>شیفت ثبت‌کننده</label><select className="input" value={shiftKey} onChange={(e) => setShiftKey(e.target.value)}>{shiftOptions.map((r) => <option key={r.key} value={r.key}>{r.label}{r.members.length ? ` — ${r.members.join(" و ")}` : ""}</option>)}</select></div>
      </div>
      <div className="panel-title" style={{ fontSize: 14, marginBottom: 6 }}>مقاومت عایقی استاتور ({f.unit || "MΩ"})</div>
      <div className="form-grid">{["statorU", "statorV", "statorW"].map((k, i) => <div className="field" key={k}><label>{["U1", "V1", "W1"][i]}</label><input className="input mono" type="number" step="any" value={f[k] ?? ""} onChange={(e) => set(k, e.target.value)} /></div>)}</div>
      <div className="panel-title" style={{ fontSize: 14, margin: "10px 0 6px" }}>مقاومت عایقی رتور ({f.unit || "MΩ"})</div>
      <div className="form-grid">{["rotorU", "rotorV", "rotorW"].map((k, i) => <div className="field" key={k}><label>{["U1", "V1", "W1"][i]}</label><input className="input mono" type="number" step="any" value={f[k] ?? ""} onChange={(e) => set(k, e.target.value)} /></div>)}</div>
      <div className="form-grid" style={{ marginTop: 10 }}>
        <div className="field"><label>دمای سیم‌پیچ (°C)</label><input className="input mono" type="number" step="any" value={f.windingTemp ?? ""} onChange={(e) => set("windingTemp", e.target.value)} /></div>
        <div className="field"><label>یکا</label><select className="input" value={f.unit ?? "MΩ"} onChange={(e) => set("unit", e.target.value)}><option value="MΩ">مگااهم (MΩ)</option><option value="GΩ">گیگااهم (GΩ)</option></select></div>
        <div className="field"><label>ولتاژ تست استاتور</label><select className="input" value={f.testVoltage} onChange={(e) => set("testVoltage", e.target.value)}>{[500, 1000, 2500, 5000].map((v) => <option key={v} value={v}>{v} V</option>)}</select></div>
        <div className="field"><label>ولتاژ تست رتور</label><select className="input" value={f.testVoltageRotor} onChange={(e) => set("testVoltageRotor", e.target.value)}>{[500, 1000, 2500, 5000].map((v) => <option key={v} value={v}>{v} V</option>)}</select></div>
      </div>
      <div className="panel-title" style={{ fontSize: 14, margin: "10px 0 6px" }}>ضریب پلاریزاسیون (PI) هر سیم‌پیچ</div>
      <div className="form-grid">{["piStatorU", "piStatorV", "piStatorW"].map((k, i) => <div className="field" key={k}><label>{["PI‑U1", "PI‑V1", "PI‑W1"][i]}</label><input className="input mono" type="number" step="any" value={f[k] ?? ""} onChange={(e) => set(k, e.target.value)} /></div>)}
        <div className="field"><label>PI رتور</label><input className="input mono" type="number" step="any" value={f.piRotor ?? ""} onChange={(e) => set("piRotor", e.target.value)} /></div>
      </div>
      <div className="field"><label>یادداشت</label><textarea value={f.note ?? ""} onChange={(e) => set("note", e.target.value)} style={{ minHeight: 60 }} /></div>
      <div className="row" style={{ justifyContent: "flex-end" }}><button type="button" className="btn ghost" onClick={closeModal}>انصراف</button><button type="submit" className="btn primary" disabled={busy}>ثبت تست مگر</button></div>
      {history.length > 0 && (
        <div className="table-wrap" style={{ marginTop: 12 }}>
          <table className="data"><thead><tr><th>تاریخ</th><th>U1/V1/W1 استاتور</th><th>U1/V1/W1 رتور</th><th>دما</th><th>PI استاتور / رتور</th><th>ولتاژ S/R</th></tr></thead>
            <tbody>{history.map((m) => <tr key={m.id}><td className="mono">{m.day}</td><td className="mono">{m.statorU ?? "—"} / {m.statorV ?? "—"} / {m.statorW ?? "—"}</td><td className="mono">{m.rotorU ?? "—"} / {m.rotorV ?? "—"} / {m.rotorW ?? "—"}</td><td className="mono">{m.windingTemp ?? "—"}</td><td className="mono">{[m.piStatorU, m.piStatorV, m.piStatorW, m.piRotor].some((x) => x !== null && x !== undefined) ? `${m.piStatorU ?? "—"}/${m.piStatorV ?? "—"}/${m.piStatorW ?? "—"} | ${m.piRotor ?? "—"}` : (m.pi ?? "—")}</td><td className="mono">{m.testVoltage}/{m.testVoltageRotor ?? m.testVoltage}</td></tr>)}</tbody></table>
        </div>
      )}
    </form>
  );
}

export function OilForm({ tag }: { tag: string }) {
  const { state, act, busy, closeModal } = useApp();
  const motor = state.motors.find((m) => m.tag === tag);
  const [oilDay, setOilDay] = useState(state.now.day);
  const [shiftKey, setShiftKey] = useState(state.shift.key);
  const [hours, setHours] = useState(motor ? String(motor.totalHours) : "");
  const [note, setNote] = useState("");
  const shiftOptions = shiftListOf(state);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (await act("motor.oil", { tag, hours, note, day: oilDay, shiftKey })) closeModal();
  }
  return (
    <form onSubmit={submit}>
      <div className="form-grid">
        <div className="field"><JalaliDatePicker label="تاریخ" value={oilDay} onChange={setOilDay} max={state.now.operationalDay} /></div>
        <div className="field"><label>شیفت ثبت‌کننده</label><select className="input" value={shiftKey} onChange={(e) => setShiftKey(e.target.value)}>{shiftOptions.map((r) => <option key={r.key} value={r.key}>{r.label}{r.members.length ? ` — ${r.members.join(" و ")}` : ""}</option>)}</select></div>
        <div className="field"><label>ساعت کارکرد</label><input className="input mono" type="number" step="any" value={hours} onChange={(e) => setHours(e.target.value)} /></div>
      </div>
      <div className="field"><label>یادداشت (نوع روغن، مقدار، …)</label><textarea value={note} onChange={(e) => setNote(e.target.value)} style={{ minHeight: 60 }} /></div>
      <div className="row" style={{ justifyContent: "flex-end" }}><button type="button" className="btn ghost" onClick={closeModal}>انصراف</button><button type="submit" className="btn primary" disabled={busy}>ثبت تعویض روغن پمپ</button></div>
    </form>
  );
}

/** علامت‌گذاری موتور «در حال سرویس» با دلیل (بدون ریست شمارنده) */
export function MotorServiceStartForm({ tag }: { tag: string }) {
  const { state, act, busy, closeModal } = useApp();
  const [reason, setReason] = useState("");
  const [shiftKey, setShiftKey] = useState(state.shift.key);
  const [showHistory, setShowHistory] = useState(false);
  const historyCount = state.motorServices.filter((s) => s.tag === tag).length;
  const shiftOptions = shiftListOf(state);
  return (
    <div className="grid" style={{ gap: 10 }}>
      <form onSubmit={async (e) => { e.preventDefault(); if (await act("motor.state", { tag, state: "service", reason, shiftKey })) closeModal(); }}>
        <div className="note" style={{ marginBottom: 10 }}>موتور {tag} به حالت «در سرویس» می‌رود (زرد + آچار چشمک‌زن). شمارنده ریست نمی‌شود؛ شرح تغییر وضعیت هم در سابقهٔ فعالیت ثبت می‌شود. برای ثبت اندازه‌گیری‌های سرویس از «ثبت سرویس» استفاده کنید.</div>
        <div className="field"><label>شیفت ثبت‌کننده</label><select className="input" value={shiftKey} onChange={(e) => setShiftKey(e.target.value)}>{shiftOptions.map((r) => <option key={r.key} value={r.key}>{r.label}{r.members.length ? ` — ${r.members.join(" و ")}` : ""}</option>)}</select></div>
        <div className="field"><label>دلیل / توضیحات سرویس (اجباری)</label><textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثلاً: صدای غیرعادی یاتاقان، تعویض ذغال، بازدید فنی…" required minLength={3} /></div>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <button type="button" className="btn tiny" onClick={() => setShowHistory((value) => !value)}>تاریخچهٔ سرویس {tag} ({historyCount})</button>
          <div className="row"><button type="button" className="btn ghost" onClick={closeModal}>انصراف</button><button type="submit" className="btn warn" disabled={busy}><Icon name="wrench" size={14} /> ثبت در حال سرویس</button></div>
        </div>
      </form>
      {showHistory && <MotorServiceHistory tag={tag} />}
    </div>
  );
}

/** تاریخچهٔ مشترک برای «در حال سرویس» و «ثبت سرویس»؛ گزارش ذخیره‌شده قابل مشاهده و ارسال است. */
export function MotorServiceHistory({ tag }: { tag: string }) {
  const { state, act, busy } = useApp();
  const records = state.motorServices.filter((s) => s.tag === tag).map((service) => {
    const kind = service.serviceKind === "overhaul" ? "motor_overhaul" : "motor_service";
    const report = state.reports.find((item) => item.kind === kind && item.day === service.day && item.title.includes(tag));
    return { key: `service-${service.id}`, kindLabel: service.serviceKind === "overhaul" ? "اورهال" : "سرویس ماهانه", day: service.day, hours: String(service.hours), workers: service.workers || service.shiftLabel || service.shiftKey, note: service.note, title: report?.title ?? "", reportId: service.reportId || report?.id, sortId: service.id };
  });
  const stateReports = state.reports.filter((item) => item.kind === "motor_state" && item.title.includes(tag)).map((report) => ({
    key: `status-${report.id}`, kindLabel: report.title.startsWith("شروع سرویس") ? "شروع در حال سرویس" : "پایان وضعیت سرویس", day: report.day, hours: "—", workers: report.operators || report.shiftKey, note: report.title, title: report.title, reportId: report.id, sortId: report.id,
  }));
  const history = [...records, ...stateReports].sort((a, b) => b.day.localeCompare(a.day) || b.sortId - a.sortId);
  if (!history.length) return <div className="empty" style={{ marginTop: 8 }}>برای این موتور سابقهٔ سرویس ثبت نشده است.</div>;
  return <div className="table-wrap" style={{ marginTop: 8 }}><table className="data"><thead><tr><th>نوع رویداد</th><th>تاریخ</th><th>کارکرد (ساعت HMI)</th><th>انجام‌دهندگان / شیفت</th><th>شرح</th><th>گزارش ذخیره‌شده</th><th>ارسال</th></tr></thead><tbody>{history.map((entry) => <tr key={entry.key}><td>{entry.kindLabel}</td><td className="mono">{entry.day}</td><td className="mono">{entry.hours}</td><td>{entry.workers}</td><td className="small">{entry.note || "—"}</td><td>{entry.reportId ? <button type="button" className="btn tiny" onClick={() => window.open(`/report/${entry.reportId}`, "_blank")}>مشاهده / چاپ</button> : <span className="small muted">گزارش در فهرست اخیر نیست</span>}</td><td>{entry.reportId ? <button type="button" className="btn tiny primary" disabled={busy} onClick={() => void act("report.send", { reportId: entry.reportId })}>ارسال فایل گزارش</button> : "—"}</td></tr>)}</tbody></table></div>;
}

/** تغییر وضعیت تجهیز به «در حال سرویس» همراه با توضیحات اجباری */
export function EquipmentServiceForm({ tag, name, defaultMode = "in_service" }: { tag: string; name: string; defaultMode?: "in_service" | "report" | "ready" }) {
  const { state, act, busy, closeModal } = useApp();
  const [reason, setReason] = useState("");
  const [shiftKey, setShiftKey] = useState(state.shift.key);
  const [mode, setMode] = useState<"in_service" | "report" | "ready">(defaultMode);
  const shiftOptions = shiftListOf(state);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (reason.trim().length < 3) return;
    const ok = mode === "report" ? await act("equipment.report", { tag, reason, shiftKey }) : await act("equipment.status", { tag, status: mode, reason, shiftKey });
    if (ok) closeModal();
  }
  return (
    <form onSubmit={submit}>
      <div className="note" style={{ marginBottom: 12 }}>تجهیز <b>{tag}</b> — {name}<br />وضعیت فقط «آماده به کار» یا «در حال سرویس» است. توضیحات در کارت تجهیز و گزارش PDF همان روز می‌آید.</div>
      <div className="form-grid">
        <div className="field"><label>نوع ثبت</label>
          <select className="input" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
            <option value="in_service">شروع سرویس — وضعیت «در حال سرویس»</option>
            <option value="ready">پایان سرویس — بازگشت به «آماده به کار»</option>
            <option value="report">فقط ثبت گزارش سرویس (بدون تغییر وضعیت)</option>
          </select>
        </div>
        <div className="field"><label>شیفت ثبت‌کننده</label><select className="input" value={shiftKey} onChange={(e) => setShiftKey(e.target.value)}>{shiftOptions.map((r) => <option key={r.key} value={r.key}>{r.label}{r.members.length ? ` — ${r.members.join(" و ")}` : ""}</option>)}</select></div>
      </div>
      <div className="field"><label>توضیحات / دلیل سرویس (اجباری)</label><textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثلاً: نشتی از شیر ورودی، تعویض گسکت، تنظیم پرس‌استات…" required minLength={3} /></div>
      <div className="row" style={{ justifyContent: "flex-end" }}><button type="button" className="btn ghost" onClick={closeModal}>انصراف</button><button type="submit" className="btn primary" disabled={busy || reason.trim().length < 3}><Icon name="check" size={14} /> ثبت</button></div>
    </form>
  );
}


/** ثبت سابقهٔ جداگانهٔ اورهال؛ هر رکورد پایدار است و برای شمارش دفعات نگهداری می‌شود. */
export function MotorOverhaulForm({ tag }: { tag: string }) {
  const { state, act, busy, closeModal } = useApp();
  const motor = state.motors.find((m) => m.tag === tag);
  const history = state.motorServices.filter((s) => s.tag === tag && s.serviceKind === "overhaul").sort((a, b) => b.id - a.id);
  const [day, setDay] = useState(state.now.day);
  const [shiftKey, setShiftKey] = useState(state.shift.key);
  const [hours, setHours] = useState(motor ? String(motor.totalHours) : "");
  const [workers, setWorkers] = useState(state.shift.members.join("، "));
  const [note, setNote] = useState("");
  const shiftOptions = shiftListOf(state);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const id = await act("motor.overhaul", { tag, day, shiftKey, hours, workers, note });
    if (id) { closeModal(); if (typeof id === "number") window.open(`/report/${id}`, "_blank"); }
  }
  const latest = history[0];
  return <div className="grid" style={{ gap: 12 }}>
    <div className="note"><b>آخرین اورهال:</b> {latest ? `${latest.day} — ساعت کارکرد ${latest.hours}` : "هنوز سابقه‌ای ثبت نشده است"}؛ <b>تعداد ثبت‌شده:</b> {history.length} بار</div>
    <form onSubmit={submit} className="grid" style={{ gap: 10 }}>
      <div className="form-grid">
        <div className="field"><JalaliDatePicker label="تاریخ اورهال" value={day} onChange={setDay} max={state.now.operationalDay} /></div>
        <div className="field"><label>شیفت ثبت‌کننده</label><select className="input" value={shiftKey} onChange={(e) => setShiftKey(e.target.value)}>{shiftOptions.map((r) => <option key={r.key} value={r.key}>{r.label}{r.members.length ? ` — ${r.members.join(" و ")}` : ""}</option>)}</select></div>
        <div className="field"><label>کارکرد موتور (ساعت HMI)</label><input className="input mono" type="number" min="0" step="any" value={hours} onChange={(e) => setHours(e.target.value)} required /></div>
        <div className="field"><label>انجام‌دهندگان</label><input className="input" value={workers} onChange={(e) => setWorkers(e.target.value)} /></div>
      </div>
      <div className="field"><label>شرح عملیات اورهال / قطعات تعویضی / نتیجه</label><textarea value={note} onChange={(e) => setNote(e.target.value)} style={{ minHeight: 90 }} /></div>
      <div className="row" style={{ justifyContent: "flex-end" }}><button type="button" className="btn ghost" onClick={closeModal}>انصراف</button><button className="btn primary" disabled={busy}>ثبت سابقهٔ اورهال</button></div>
    </form>
    {history.length > 0 && <div><div className="panel-title" style={{ fontSize: 14 }}>تاریخچهٔ اورهال {tag} ({history.length} بار)</div><div className="table-wrap"><table className="data"><thead><tr><th>تاریخ</th><th>کارکرد (ساعت)</th><th>انجام‌دهندگان</th><th>شرح</th><th>گزارش</th></tr></thead><tbody>{history.map((h) => { const rep = state.reports.find((r) => r.kind === "motor_overhaul" && r.title.includes(tag) && r.day === h.day); return <tr key={h.id}><td className="mono">{h.day}</td><td className="mono">{h.hours}</td><td>{h.workers || h.shiftLabel || "—"}</td><td>{h.note || "—"}</td><td>{rep ? <div className="row"><button className="btn tiny" type="button" onClick={() => window.open(`/report/${rep.id}`, "_blank")}>PDF</button><button className="btn tiny primary" type="button" disabled={busy} onClick={() => void act("report.send", { reportId: rep.id })}>ارسال</button></div> : "—"}</td></tr>; })}</tbody></table></div></div>}
  </div>;
}

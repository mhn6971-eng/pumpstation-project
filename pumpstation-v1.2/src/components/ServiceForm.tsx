"use client";

import { useState } from "react";
import { useApp } from "./context";
import { Icon } from "./ui";
import JalaliDatePicker from "./JalaliDatePicker";
import { assessWinding, formatReading, MOISTURE_FA, worstMoisture, type MeggerResult } from "@/lib/megger-assessment";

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
type MeggerWindingState = { r30: string; r30Unit: string; r60: string; r60Unit: string; r10: string; r10Unit: string; dar: string; cap: string };
const emptyMeggerWinding = (): MeggerWindingState => ({ r30: "", r30Unit: "MΩ", r60: "", r60Unit: "MΩ", r10: "", r10Unit: "MΩ", dar: "", cap: "" });

function parseMeggerNum(raw: string): number | null {
  const cleaned = raw.trim().replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace("٫", ".");
  if (cleaned === "") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export function MeggerForm({ tag }: { tag: string }) {
  const { state, act, busy, closeModal } = useApp();
  const [meggerDay, setMeggerDay] = useState(state.now.day);
  const [shiftKey, setShiftKey] = useState(state.shift.key);
  const [voltStator, setVoltStator] = useState("5000");
  const [voltRotor, setVoltRotor] = useState("2000");
  const [windingTemp, setWindingTemp] = useState("");
  const [humidity, setHumidity] = useState("");
  const [note, setNote] = useState("");
  const [stator, setStator] = useState<MeggerWindingState[]>(() => [emptyMeggerWinding(), emptyMeggerWinding(), emptyMeggerWinding()]);
  const [rotor, setRotor] = useState<MeggerWindingState[]>(() => [emptyMeggerWinding(), emptyMeggerWinding(), emptyMeggerWinding()]);
  const history = state.meggers.filter((m) => m.tag === tag);
  const shiftOptions = shiftListOf(state);
  const setWinding = (which: "stator" | "rotor", idx: number, patch: Partial<MeggerWindingState>) => {
    const setter = which === "stator" ? setStator : setRotor;
    setter((prev) => prev.map((w, i) => (i === idx ? { ...w, ...patch } : w)));
  };
  const temp = parseMeggerNum(windingTemp);
  const assessRow = (w: MeggerWindingState) => assessWinding({ r30: parseMeggerNum(w.r30), r30Unit: w.r30Unit, r60: parseMeggerNum(w.r60), r60Unit: w.r60Unit, r10: parseMeggerNum(w.r10), r10Unit: w.r10Unit, dar: parseMeggerNum(w.dar), pi: null }, temp);
  const allAssessed = [...stator.map(assessRow), ...rotor.map(assessRow)];
  const moisture = worstMoisture(allAssessed);
  const overall: MeggerResult = allAssessed.some((a) => a.result === "مردود") ? "مردود" : allAssessed.some((a) => a.result === "مرزی") ? "مرزی" : allAssessed.every((a) => a.result === "نامشخص") ? "نامشخص" : "قابل قبول";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const windPayload = (prefix: string, w: MeggerWindingState) => ({
      [`${prefix}30`]: parseMeggerNum(w.r30),
      [`${prefix}30Unit`]: w.r30Unit,
      [`${prefix}60Unit`]: w.r60Unit,
      [`${prefix}10`]: parseMeggerNum(w.r10),
      [`${prefix}10Unit`]: w.r10Unit,
      [`${prefix}Dar`]: parseMeggerNum(w.dar),
      [`${prefix}CapNf`]: parseMeggerNum(w.cap),
    });
    const statorKeys = ["statorU", "statorV", "statorW"];
    const rotorKeys = ["rotorU", "rotorV", "rotorW"];
    const payload: Record<string, unknown> = {
      tag, day: meggerDay, shiftKey,
      testVoltage: parseMeggerNum(voltStator) ?? 1000,
      testVoltageRotor: parseMeggerNum(voltRotor) ?? parseMeggerNum(voltStator) ?? 1000,
      unit: stator[0].r60Unit,
      windingTemp: temp,
      humidity: parseMeggerNum(humidity),
      note: note.trim(),
    };
    stator.forEach((w, i) => { payload[statorKeys[i]] = parseMeggerNum(w.r60); Object.assign(payload, windPayload(statorKeys[i], w)); });
    rotor.forEach((w, i) => { payload[rotorKeys[i]] = parseMeggerNum(w.r60); Object.assign(payload, windPayload(rotorKeys[i], w)); });
    const id = await act("motor.megger", payload);
    if (id) closeModal();
  }

  const windingTable = (which: "stator" | "rotor", rows: MeggerWindingState[], labels: string[], voltage: string, setVoltage: (v: string) => void) => (
    <div style={{ marginTop: 12 }}>
      <div className="form-grid" style={{ marginBottom: 6 }}>
        <div className="field"><label>{which === "stator" ? "ولتاژ تست استاتور (V)" : "ولتاژ تست رتور (V)"}</label><input className="input mono" type="text" placeholder={which === "stator" ? "مثلاً 5000" : "مثلاً 2000"} value={voltage} onChange={(e) => setVoltage(e.target.value)} /></div>
      </div>
      <div className="table-wrap">
        <table className="data megger-grid">
          <thead><tr><th>سیم‌پیچ</th><th>مقاومت ۳۰ ثانیه</th><th>واحد</th><th>مقاومت ۱ دقیقه</th><th>واحد</th><th>مقاومت ۱۰ دقیقه (اختیاری)</th><th>واحد</th><th>DAR (ورود دستی)</th><th>PI (خودکار)</th><th>ظرفیت خازنی (nF)</th><th>نتیجهٔ سیم‌پیچ</th></tr></thead>
          <tbody>{rows.map((w, i) => {
            const a = assessRow(w);
            return (
              <tr key={labels[i]}>
                <td className="mono"><b>{labels[i]}</b></td>
                <td><input className="input mono megger-num" type="text" inputMode="decimal" value={w.r30} onChange={(e) => setWinding(which, i, { r30: e.target.value })} placeholder="—" /></td>
                <td><select className="input megger-unit" value={w.r30Unit} onChange={(e) => setWinding(which, i, { r30Unit: e.target.value })}><option value="MΩ">MΩ</option><option value="GΩ">GΩ</option></select></td>
                <td><input className="input mono megger-num" type="text" inputMode="decimal" value={w.r60} onChange={(e) => setWinding(which, i, { r60: e.target.value })} placeholder="—" /></td>
                <td><select className="input megger-unit" value={w.r60Unit} onChange={(e) => setWinding(which, i, { r60Unit: e.target.value })}><option value="MΩ">MΩ</option><option value="GΩ">GΩ</option></select></td>
                <td><input className="input mono megger-num" type="text" inputMode="decimal" value={w.r10} onChange={(e) => setWinding(which, i, { r10: e.target.value })} placeholder="—" /></td>
                <td><select className="input megger-unit" value={w.r10Unit} onChange={(e) => setWinding(which, i, { r10Unit: e.target.value })}><option value="MΩ">MΩ</option><option value="GΩ">GΩ</option></select></td>
                <td><input className="input mono megger-num" type="text" inputMode="decimal" value={w.dar} onChange={(e) => setWinding(which, i, { dar: e.target.value })} placeholder="—" /></td>
                <td className="mono">{a.pi === null ? "—" : a.pi}</td>
                <td><input className="input mono megger-num" type="text" inputMode="decimal" value={w.cap} onChange={(e) => setWinding(which, i, { cap: e.target.value })} placeholder="—" /></td>
                <td><span className={`chip ${a.result === "قابل قبول" ? "live" : a.result === "مرزی" ? "warn" : a.result === "مردود" ? "danger" : "muted"}`}>{a.result}</span></td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
    </div>
  );

  return (
    <form onSubmit={submit}>
      <div className="form-grid" style={{ marginBottom: 10 }}>
        <div className="field"><JalaliDatePicker label="تاریخ تست" value={meggerDay} onChange={setMeggerDay} max={state.now.operationalDay} /></div>
        <div className="field"><label>شیفت ثبت‌کننده</label><select className="input" value={shiftKey} onChange={(e) => setShiftKey(e.target.value)}>{shiftOptions.map((r) => <option key={r.key} value={r.key}>{r.label}{r.members.length ? ` — ${r.members.join(" و ")}` : ""}</option>)}</select></div>
        <div className="field"><label>دمای سیم‌پیچ هنگام تست (°C)</label><input className="input mono" type="text" inputMode="decimal" value={windingTemp} onChange={(e) => setWindingTemp(e.target.value)} placeholder="مثلاً 25" /></div>
        <div className="field"><label>رطوبت محیط هنگام تست (٪)</label><input className="input mono" type="text" inputMode="decimal" value={humidity} onChange={(e) => setHumidity(e.target.value)} placeholder="مثلاً 45" /></div>
      </div>
      {windingTable("stator", stator, ["U1", "V1", "W1"], voltStator, setVoltStator)}
      {windingTable("rotor", rotor, ["U", "V", "W"], voltRotor, setVoltRotor)}
      <div className="field" style={{ marginTop: 10 }}><label>توضیحات</label><textarea value={note} onChange={(e) => setNote(e.target.value)} style={{ minHeight: 60 }} placeholder="توضیحات تکمیلی تست (اختیاری)…" /></div>
      <div className="note" style={{ marginTop: 8 }}>
        نتیجهٔ زنده: وضعیت رطوبت سیم‌پیچ: <b>{MOISTURE_FA[moisture]}</b> — نتیجهٔ کلی: <b>{overall}</b>. مقدار DAR را از روی قرائت دستگاه خودتان وارد کنید؛ اگر DAR را وارد نکنید، برای ارزیابی رطوبت از تقسیم مقاومت ۱ دقیقه بر ۳۰ ثانیه استفاده می‌شود. PI به‌صورت خودکار از تقسیم مقاومت ۱۰ دقیقه بر ۱ دقیقه محاسبه می‌شود (ورود مقاومت ۱۰ دقیقه اختیاری است و فقط برای تست ۱۰ دقیقه‌ای لازم است). مقاومت پس از تصحیح به دمای ۴۰ درجه با حداقل ۱۰۰ مگااهم (IEEE 43) مقایسه می‌شود.
      </div>
      <div className="row" style={{ justifyContent: "flex-end", marginTop: 10 }}><button type="button" className="btn ghost" onClick={closeModal}>انصراف</button><button type="submit" className="btn primary" disabled={busy}>ثبت تست مگر</button></div>
      {history.length > 0 && (
        <div className="table-wrap" style={{ marginTop: 12 }}>
          <table className="data"><thead><tr><th>تاریخ</th><th>استاتور ۱ دقیقه (U1/V1/W1)</th><th>رتور ۱ دقیقه (U/V/W)</th><th>DAR استاتور</th><th>دما / رطوبت</th><th>ولتاژ S/R</th><th>نتیجه</th></tr></thead>
            <tbody>{history.map((m) => {
              const a = [...[m.statorU, m.statorV, m.statorW].map((r60, i) => assessWinding({ r30: [m.statorU30, m.statorV30, m.statorW30][i], r30Unit: [m.statorU30Unit, m.statorV30Unit, m.statorW30Unit][i], r60, r60Unit: [m.statorU60Unit, m.statorV60Unit, m.statorW60Unit][i] ?? m.unit, r10: [m.statorU10, m.statorV10, m.statorW10][i], r10Unit: [m.statorU10Unit, m.statorV10Unit, m.statorW10Unit][i], dar: [m.statorUDar, m.statorVDar, m.statorWDar][i], pi: [m.piStatorU, m.piStatorV, m.piStatorW][i] }, m.windingTemp)), ...[m.rotorU, m.rotorV, m.rotorW].map((r60, i) => assessWinding({ r30: [m.rotorU30, m.rotorV30, m.rotorW30][i], r30Unit: [m.rotorU30Unit, m.rotorV30Unit, m.rotorW30Unit][i], r60, r60Unit: [m.rotorU60Unit, m.rotorV60Unit, m.rotorW60Unit][i] ?? m.unit, r10: [m.rotorU10, m.rotorV10, m.rotorW10][i], r10Unit: [m.rotorU10Unit, m.rotorV10Unit, m.rotorW10Unit][i], dar: [m.rotorUDar, m.rotorVDar, m.rotorWDar][i], pi: [m.piRotor, m.piRotorV, m.piRotorW][i] }, m.windingTemp))];
              const res = a.some((x) => x.result === "مردود") ? "مردود" : a.some((x) => x.result === "مرزی") ? "مرزی" : a.every((x) => x.result === "نامشخص") ? "نامشخص" : "قابل قبول";
              const f1 = (v: number | null, u: string) => formatReading(v, u);
              return <tr key={m.id}><td className="mono">{m.day}</td><td className="mono">{f1(m.statorU, m.statorU60Unit ?? m.unit)} / {f1(m.statorV, m.statorV60Unit ?? m.unit)} / {f1(m.statorW, m.statorW60Unit ?? m.unit)}</td><td className="mono">{f1(m.rotorU, m.rotorU60Unit ?? m.unit)} / {f1(m.rotorV, m.rotorV60Unit ?? m.unit)} / {f1(m.rotorW, m.rotorW60Unit ?? m.unit)}</td><td className="mono">{[a[0].dar, a[1].dar, a[2].dar].map((x) => x ?? "—").join(" / ")}</td><td className="mono">{m.windingTemp ?? "—"}°C / {m.humidity ?? "—"}٪</td><td className="mono">{m.testVoltage}/{m.testVoltageRotor ?? m.testVoltage}</td><td><span className={`chip ${res === "قابل قبول" ? "live" : res === "مرزی" ? "warn" : res === "مردود" ? "danger" : "muted"}`}>{res}</span></td></tr>;
            })}</tbody></table>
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

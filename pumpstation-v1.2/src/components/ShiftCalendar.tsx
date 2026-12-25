"use client";

import { useCallback, useEffect, useState } from "react";
import { faDigits } from "@/lib/jalali";
import { plannedShift } from "@/lib/shift-calendar";
import { useApp } from "./context";

type Leave = { day: string; shiftKey: string; slot: number; member: string; leave: boolean; at: string; by: string };
type Person = { day: string; shiftKey: string; slot: number; member: string; status: "normal" | "leave" | "swap"; replacement: string; at: string; by: string };
type Calendar = { label: string; leading: number; days: { day: string; number: number; friday: boolean; shift: string }[] };
const pad = (value: number) => String(value).padStart(2, "0");

export default function ShiftCalendar() {
  const { state, act, busy } = useApp();
  const [cy, cm] = state.now.operationalDay.split("/").map(Number);
  const [ym, setYm] = useState({ year: cy, month: cm });
  const [selectedDay, setSelectedDay] = useState(state.now.operationalDay);
  const [calendar, setCalendar] = useState<Calendar | null>(null);
  const [leave, setLeave] = useState<Leave[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [replacement, setReplacement] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(async (signal?: AbortSignal) => {
    setCalendar(null); setError("");
    try {
      const response = await fetch(`/api/shift-calendar?year=${ym.year}&month=${ym.month}`, { cache: "no-store", signal });
      if (!response.ok) throw new Error("دریافت تقویم ناموفق بود؛ دوباره تلاش کنید.");
      const data = await response.json() as { calendar: Calendar; leave: Leave[]; people: Person[] };
      setCalendar(data.calendar); setLeave(data.leave); setPeople(data.people ?? []);
    } catch (e) { if (!signal?.aborted) setError(e instanceof Error ? e.message : "دریافت تقویم ناموفق بود"); }
  }, [ym.year, ym.month]);
  useEffect(() => {
    const controller = new AbortController();
    const t = window.setTimeout(() => { void load(controller.signal); }, 0);
    return () => { window.clearTimeout(t); controller.abort(); };
  }, [load]);
  function move(delta: number) {
    setYm(({ year, month }) => { const index = year * 12 + month - 1 + delta; const next = { year: Math.floor(index / 12), month: index % 12 + 1 }; return next.year >= 1300 && next.year <= 1500 ? next : { year, month }; });
  }

  const targetShiftKey = plannedShift(selectedDay);
  const targetRoster = state.roster.find((row) => row.key === targetShiftKey);
  const originals = targetRoster?.members.slice(0, 2) ?? [];
  const targetPerson = selected === null ? null : people.find((item) => item.day === selectedDay && item.shiftKey === targetShiftKey && item.slot === selected && item.member === originals[selected]) ?? null;
  const legacyLeave = selected !== null && !targetPerson && leave.some((item) => item.day === selectedDay && item.shiftKey === targetShiftKey && item.slot === selected && item.member === originals[selected] && item.leave);
  const canEdit = state.me.role === "admin" || (selectedDay === state.now.operationalDay && state.me.key === targetShiftKey);
  const candidates = [...new Set(state.roster.filter((row) => row.role === "operator").flatMap((row) => row.members))].filter((name) => name && name !== (selected === null ? "" : originals[selected]));

  async function setPerson(status: Person["status"]) {
    if (selected === null || !originals[selected] || !canEdit) return;
    if (status === "swap" && !replacement.trim()) { setError("نام نفر جایگزین را وارد کنید."); return; }
    if (!window.confirm(`ثبت وضعیت ${originals[selected]} برای ${faDigits(selectedDay)}، شیفت ${targetShiftKey}؟`)) return;
    if (await act("shift.person", { opDay: selectedDay, shiftKey: targetShiftKey, member: originals[selected], slot: selected, status, replacement: replacement.trim(), expected: targetPerson })) {
      setSelected(null); setReplacement(""); await load();
    }
  }
  function selectDay(day: string) { setSelectedDay(day); setSelected(null); setReplacement(""); setError(""); }

  return <div className="grid" style={{ gap: 12 }}>
    <div className="note">روز عملیاتی از ۷ صبح تا ۷ صبح فرداست. چرخهٔ برنامه‌ریزی C، A، B از ۱۴۰۵/۰۹/۰۱ است و گواه حضور نیست. روز تقویم را انتخاب کنید؛ مرخصی و جایگزین برای هر اپراتور جدا ذخیره می‌شود و روستر دائمی یا PIN را تغییر نمی‌دهد.</div>
    <div className="row" style={{ justifyContent: "space-between" }}><button type="button" className="btn tiny" onClick={() => move(-1)}>ماه قبل</button><b>{calendar ? faDigits(calendar.label) : "تقویم شیفت"}</b><button type="button" className="btn tiny" onClick={() => move(1)}>ماه بعد</button></div>
    {error && <div className="note warn-note" role="alert">{error} <button type="button" className="btn tiny" onClick={() => void load()}>تلاش دوباره</button></div>}
    {!error && !calendar && <div>در حال دریافت…</div>}
    {calendar && <div style={{ overflowX: "auto" }}><div style={{ minWidth: 590, display: "grid", gridTemplateColumns: "repeat(7, minmax(80px,1fr))", gap: 5 }}>
      {["شنبه", "یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه"].map((name, index) => <b key={name} style={{ textAlign: "center", color: index === 6 ? "#c02626" : "var(--text)" }}>{name}</b>)}
      {Array.from({ length: calendar.leading }, (_, index) => <div key={`blank-${index}`} />)}
      {calendar.days.map((entry) => {
        const selectedDayPeople = people.filter((item) => item.day === entry.day && item.status !== "normal");
        const selectedDayLeaves = leave.filter((item) => item.day === entry.day && item.leave && !people.some((person) => person.day === item.day && person.shiftKey === item.shiftKey && person.slot === item.slot && person.member === item.member));
        return <button key={entry.day} type="button" aria-pressed={entry.day === selectedDay} onClick={() => selectDay(entry.day)} style={{ minHeight: 88, padding: 6, border: `1px solid ${entry.day === selectedDay ? "var(--accent)" : "var(--line)"}`, borderRadius: 7, background: entry.day === selectedDay ? "var(--panel)" : "var(--panel-2)", color: entry.friday ? "#c02626" : "var(--text)", textAlign: "start", cursor: "pointer" }}>
          <b>{faDigits(entry.number)}</b> <span dir="ltr">{entry.shift}</span>{entry.day === state.now.operationalDay && <span className="small"> — امروز</span>}
          {selectedDayLeaves.map((item) => <div key={`leave-${item.shiftKey}-${item.slot}`} className="tiny">مرخصی: {item.member}</div>)}
          {selectedDayPeople.map((item) => <div key={`person-${item.shiftKey}-${item.slot}`} className="tiny" style={{ overflowWrap: "anywhere" }}>{item.member}: {item.status === "leave" ? "مرخصی" : `جایگزین ${item.replacement}`}</div>)}
        </button>;
      })}
    </div></div>}
    <section className="note" aria-live="polite">
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}><b>برنامهٔ {faDigits(selectedDay)} — شیفت {targetShiftKey}{targetRoster?.label ? ` (${targetRoster.label})` : ""}</b>{selectedDay !== state.now.operationalDay && <button type="button" className="btn tiny" onClick={() => selectDay(state.now.operationalDay)}>امروز</button>}</div>
      <p className="small">برای تغییر یک نفر، نام همان نفر را انتخاب کنید. جایگزینی و مرخصی روی نفر دیگر اثر نمی‌گذارد.</p>
      <div className="row">{originals.map((member, slot) => {
        const item = people.find((person) => person.day === selectedDay && person.shiftKey === targetShiftKey && person.slot === slot && person.member === member);
        const oldLeave = !item && leave.some((record) => record.day === selectedDay && record.shiftKey === targetShiftKey && record.slot === slot && record.member === member && record.leave);
        return <button type="button" className={`btn tiny ${selected === slot ? "primary" : ""}`} key={`${slot}:${member}`} disabled={busy} onClick={() => { setSelected(slot); setReplacement(item?.replacement ?? ""); setError(""); }}>
          {member}{item?.status === "leave" || oldLeave ? " — مرخصی" : item?.status === "swap" ? ` — جایگزین: ${item.replacement}` : ""}
        </button>;
      })}{!originals.length && <span className="small">برای این شیفت هنوز نام اپراتوری در روستر ثبت نشده است.</span>}</div>
      {selected !== null && originals[selected] && <div style={{ marginTop: 9 }}>
        <b>{originals[selected]}</b> — {targetPerson?.status === "leave" || legacyLeave ? "مرخصی" : targetPerson?.status === "swap" ? `جایگزین: ${targetPerson.replacement}` : "عادی"}
        {canEdit ? <div className="row" style={{ marginTop: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn tiny" disabled={busy} onClick={() => void setPerson("leave")}>{targetPerson?.status === "leave" || legacyLeave ? "ثبت مرخصی / لغو جایگزین" : "ثبت مرخصی این نفر"}</button>
          <label>نام یک جایگزین <input list="shift-replacement-options" value={replacement} maxLength={80} onChange={(event) => setReplacement(event.target.value)} /></label>
          <datalist id="shift-replacement-options">{candidates.map((name) => <option key={name} value={name} />)}</datalist>
          <button type="button" className="btn tiny" disabled={busy || !replacement.trim()} onClick={() => void setPerson("swap")}>ثبت جایگزینی این نفر</button>
          <button type="button" className="btn tiny ghost" disabled={busy || (!targetPerson && !legacyLeave)} onClick={() => void setPerson("normal")}>پاک‌کردن تغییر</button>
        </div> : <div className="small muted" style={{ marginTop: 6 }}>ثبت یا تغییر برنامه برای تاریخ‌های آینده فقط از حساب مدیر انجام می‌شود.</div>}
      </div>}
    </section>
  </div>;
}

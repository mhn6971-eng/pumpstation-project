"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { faDigits, isValidJalaliDay, jalaaliMonthLength, operationalDay, PERSIAN_MONTHS, toGregorian } from "@/lib/jalali";

type Props = {
  value: string;
  onChange: (value: string) => void;
  mode?: "day" | "month";
  min?: string;
  max?: string;
  disabled?: boolean;
  label?: string;
  id?: string;
};

function parts(value: string, mode: "day" | "month") {
  const match = mode === "day" ? /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(value) : /^(\d{4})\/(\d{2})$/.exec(value);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]), day: mode === "day" ? Number(match[3]) : 1 };
}

function pad(value: number) { return String(value).padStart(2, "0"); }
function normalized(value: string) { return value.replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit))).replace(/[-.]/g, "/"); }

export default function JalaliDatePicker({ value, onChange, mode = "day", min, max, disabled = false, label = "انتخاب تاریخ", id }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const parsed = parts(normalized(value), mode);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => {
    if (parsed) return { year: parsed.year, month: parsed.month };
    const today = parts(operationalDay().day, "day");
    return today ? { year: today.year, month: today.month } : { year: 1405, month: 1 };
  });
  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => { if (root.current && !root.current.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", outside); document.removeEventListener("keydown", key); };
  }, [open]);

  const dateBounds = useMemo(() => ({ minDay: min ? normalized(min) : "", maxDay: max ? normalized(max) : "" }), [min, max]);
  function togglePicker() {
    if (disabled) return;
    if (!open) {
      const current = parts(normalized(value), mode);
      const today = parts(operationalDay().day, "day");
      setView(current ? { year: current.year, month: current.month } : today ? { year: today.year, month: today.month } : { year: 1405, month: 1 });
    }
    setOpen((current) => !current);
  }
  function moveMonth(delta: number) {
    setView((current) => {
      const index = current.year * 12 + current.month - 1 + delta;
      const year = Math.floor(index / 12), month = index % 12 + 1;
      return year >= 1300 && year <= 1500 ? { year, month } : current;
    });
  }
  const days = mode === "day" ? Array.from({ length: jalaaliMonthLength(view.year, view.month) }, (_, index) => {
    const date = `${view.year}/${pad(view.month)}/${pad(index + 1)}`;
    const g = toGregorian(view.year, view.month, index + 1);
    const weekday = new Date(Date.UTC(g.gy, g.gm - 1, g.gd)).getUTCDay();
    return { date, number: index + 1, leading: (weekday + 1) % 7 };
  }) : [];
  const leading = days[0]?.leading ?? 0;
  const selectedMonth = parsed?.year === view.year && parsed.month === view.month;
  const currentMonth = mode === "day" ? `${faDigits(PERSIAN_MONTHS[view.month - 1])} ${faDigits(view.year)}` : faDigits(view.year);

  return <div ref={root} className="jalali-date-picker" style={{ position: "relative", minWidth: 0 }}>
    {label && <label className="small muted" htmlFor={id}>{label}</label>}
    <div className="row" style={{ gap: 5, flexWrap: "nowrap" }}>
      <input id={id} className="input mono" dir="ltr" value={faDigits(normalized(value))} readOnly aria-label={label} onClick={togglePicker} style={{ cursor: disabled ? "default" : "pointer", textAlign: "center" }} />
      <button type="button" className="btn tiny" aria-label={label} aria-expanded={open} disabled={disabled} onClick={togglePicker}>▦</button>
    </div>
    {open && <div role="dialog" aria-label={label} className="jalali-date-popover" style={{ position: "absolute", zIndex: 80, insetInlineStart: 0, top: "calc(100% + 6px)", width: 292, maxWidth: "min(92vw, 340px)", padding: 10, border: "1px solid var(--line)", borderRadius: 12, background: "var(--panel)", boxShadow: "0 12px 34px rgba(0,0,0,.22)" }}>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
        <button type="button" className="btn tiny" aria-label="ماه قبل" onClick={() => moveMonth(-1)}>‹</button>
        <b>{currentMonth}</b>
        <button type="button" className="btn tiny" aria-label="ماه بعد" onClick={() => moveMonth(1)}>›</button>
      </div>
      {mode === "day" ? <>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: 3, textAlign: "center", marginBottom: 4 }}>{["ش", "ی", "د", "س", "چ", "پ", "ج"].map((day, index) => <span key={day} className="tiny muted" style={{ color: index === 6 ? "#c02626" : undefined }}>{day}</span>)}</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: 3 }}>
          {Array.from({ length: leading }, (_, index) => <span key={`blank-${index}`} />)}
          {days.map(({ date, number }) => {
            const isDisabled = Boolean((dateBounds.minDay && date < dateBounds.minDay) || (dateBounds.maxDay && date > dateBounds.maxDay));
            const active = normalized(value) === date;
            return <button key={date} type="button" className={`btn tiny ${active ? "primary" : ""}`} disabled={isDisabled} aria-pressed={active} onClick={() => { if (isValidJalaliDay(date)) { onChange(date); setOpen(false); } }} style={{ minHeight: 33, padding: "4px 2px", opacity: isDisabled ? .4 : 1 }}>{faDigits(number)}</button>;
          })}
        </div>
      </> : <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 5 }}>
        {PERSIAN_MONTHS.map((month, index) => {
          const monthValue = `${view.year}/${pad(index + 1)}`;
          const isDisabled = Boolean((dateBounds.minDay && monthValue < dateBounds.minDay.slice(0, 7)) || (dateBounds.maxDay && monthValue > dateBounds.maxDay.slice(0, 7)));
          return <button key={month} type="button" className={`btn tiny ${selectedMonth && index + 1 === view.month ? "primary" : ""}`} disabled={isDisabled} onClick={() => { onChange(monthValue); setOpen(false); }}>{month}</button>;
        })}
      </div>}
    </div>}
  </div>;
}

"use client";

import { useState } from "react";
import { useApp } from "./context";
import { Panel } from "./ui";
import { PmForm } from "./RegistryTab";
import { pumpTagOf } from "@/lib/domain";
import JalaliDatePicker from "./JalaliDatePicker";

/** سربرگ نگهداشت دوره‌ای (PM): قالب‌ها + تاریخچهٔ همهٔ تجهیزات */
export default function PmTab() {
  const { state, act, busy, isAdmin, goTab } = useApp();
  const [tag, setTag] = useState("");
  const [eqTag, setEqTag] = useState("");
  const [openTpl, setOpenTpl] = useState<number | null>(null);
  const [newTpl, setNewTpl] = useState<{ category: string; name: string; items: string } | null>(null);
  const [scheduleTag, setScheduleTag] = useState("");
  const [scheduleInterval, setScheduleInterval] = useState("");
  const [scheduleUnit, setScheduleUnit] = useState<"" | "day" | "week" | "month" | "year">("");
  const [scheduleNextDue, setScheduleNextDue] = useState("");
  const [scheduleRemindDays, setScheduleRemindDays] = useState("7");

  function selectScheduleEquipment(nextTag: string) {
    setScheduleTag(nextTag);
    const schedule = state.pmSchedules.find((item) => item.tag === nextTag);
    setScheduleInterval(schedule ? String(schedule.interval) : "");
    setScheduleUnit(schedule?.unit ?? "");
    setScheduleNextDue(schedule?.nextDueDay ?? "");
    setScheduleRemindDays(String(schedule?.remindDays ?? 7));
  }

  const tags = Array.from(new Set(state.pmRecords.map((r) => r.tag))).sort();
  const history = state.pmRecords.filter((r) => !tag || r.tag === tag);
  const cats = Array.from(new Set(state.pmTemplates.map((t) => t.category)));
  const equipTags = [...state.equipment].sort((a, b) => a.tag.localeCompare(b.tag));

  return (
    <div className="grid">
      <Panel title="موعد و هشدارهای PM" icon="clock" hint="دوره برای هر تجهیز جداگانه تنظیم می‌شود؛ برنامه برای تجهیزهای تنظیم‌نشده حدس نمی‌زند">
        {isAdmin && <div className="grid" style={{ marginBottom: 12 }}>
          <div className="form-grid">
            <div className="field"><label>تجهیز</label><select className="input" value={scheduleTag} onChange={(e) => selectScheduleEquipment(e.target.value)}><option value="">— انتخاب تجهیز برای زمان‌بندی —</option>{equipTags.map((e) => <option key={e.tag} value={e.tag}>{pumpTagOf(e.tag)} — {e.name.replace(/M-(0[1-8])\b/g, "P-$1")}</option>)}</select></div>
            <div className="field"><label>تکرار هر چند وقت</label><div className="row"><input className="input" type="number" min="1" max="120" required value={scheduleInterval} onChange={(e) => setScheduleInterval(e.target.value)} style={{ maxWidth: 110 }} /><select className="input" required value={scheduleUnit} onChange={(e) => setScheduleUnit(e.target.value as typeof scheduleUnit)}><option value="">— واحد را انتخاب کنید —</option><option value="day">روز</option><option value="week">هفته</option><option value="month">ماه</option><option value="year">سال</option></select></div></div>
            <div className="field"><JalaliDatePicker label="موعد بعدی (شمسی)" value={scheduleNextDue} onChange={setScheduleNextDue} /></div>
            <div className="field"><label>هشدار چند روز قبل</label><input className="input" type="number" min="0" max="90" value={scheduleRemindDays} onChange={(e) => setScheduleRemindDays(e.target.value)} /></div>
          </div>
          <div className="row" style={{ justifyContent: "flex-end" }}><button type="button" className="btn primary" disabled={busy || !scheduleTag || !Number.isInteger(Number(scheduleInterval)) || Number(scheduleInterval) < 1 || Number(scheduleInterval) > 120 || !scheduleUnit || !/^\d{4}\/\d{2}\/\d{2}$/.test(scheduleNextDue) || !Number.isInteger(Number(scheduleRemindDays)) || Number(scheduleRemindDays) < 0 || Number(scheduleRemindDays) > 90} onClick={() => void act("pm.schedule", { tag: scheduleTag, interval: Number(scheduleInterval), unit: scheduleUnit, nextDueDay: scheduleNextDue, remindDays: Number(scheduleRemindDays) })}>ذخیرهٔ دوره و هشدار</button></div>
          <p className="small muted">موعد بعدی را یک‌بار مشخص کنید. پس از ثبت PM تکمیل‌شده، موعد بعدی بر اساس همین دوره محاسبه می‌شود. برای قالب ماهانهٔ دومرحله‌ای، موعد پس از ثبت مرحلهٔ دوم جلو می‌رود.</p>
        </div>}
        {state.pmReminders.length ? <div className="services-list">{state.pmReminders.map((r) => <div className={`service-item ${r.status === "overdue" ? "out" : ""}`} key={r.tag} style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
          <b>{pumpTagOf(r.tag)} — {r.name}</b><span>{r.status === "overdue" ? `عقب‌افتاده ${Math.abs(r.daysUntil)} روز` : r.status === "due" ? "موعد PM امروز" : `تا موعد ${r.daysUntil} روز`} · {r.dueDay}</span>
        </div>)}</div> : <div className="empty">هشدار سررسید فعالی نیست. {state.pmSchedules.length ? "موعدهای فعلی هنوز در محدودهٔ هشدار نیستند." : "ادمین می‌تواند پس از تعیین دوره و موعد هر تجهیز، هشدار را فعال کند."}</div>}
      </Panel>

      <Panel title="ثبت PM تازه" icon="plus" hint="تجهیز را انتخاب کنید و فرم PM همان‌جا باز می‌شود">
        <div className="field" style={{ maxWidth: 340, marginBottom: 10 }}>
          <label>تجهیز</label>
          <select className="input" value={eqTag} onChange={(e) => setEqTag(e.target.value)}>
            <option value="">— انتخاب تجهیز —</option>
            {equipTags.map((e) => (
              <option key={e.tag} value={e.tag}>{pumpTagOf(e.tag)} — {e.name.replace(/M-(0[1-8])\b/g, "P-$1")}</option>
            ))}
          </select>
        </div>
        {eqTag ? <PmForm key={eqTag} tag={eqTag} /> : <div className="empty">برای ثبت PM تازه، ابتدا یک تجهیز انتخاب کنید.</div>}
      </Panel>

      <Panel
        title="تاریخچهٔ PM همهٔ تجهیزات"
        icon="wrench"
        hint="ثبت PM تازه از پنل بالا انجام می‌شود"
        actions={
          <button type="button" className="btn tiny" onClick={() => goTab("registry")}>
            رفتن به لیست تجهیزات
          </button>
        }
      >
        <div className="row" style={{ marginBottom: 10 }}>
          <div className="field" style={{ minWidth: 200 }}>
            <label>پالایش بر اساس تجهیز</label>
            <select className="input" value={tag} onChange={(e) => setTag(e.target.value)}>
              <option value="">همهٔ تجهیزات</option>
              {tags.map((t) => (
                <option key={t} value={t}>{pumpTagOf(t)}</option>
              ))}
            </select>
          </div>
        </div>
        {history.length === 0 ? (
          <div className="empty">PM ثبت نشده است.</div>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>تاریخ</th><th>تجهیز</th><th>قالب</th><th>انجام‌دهندگان</th><th>شیفت</th><th>یادداشت</th><th>گزارش</th></tr></thead>
              <tbody>
                {history.map((r) => {
                  const rep = state.reports.find((x) => x.kind === "pm" && x.day === r.day && x.title.includes(r.tag));
                  return (
                    <tr key={r.id}>
                      <td className="mono">{r.day}</td>
                      <td className="mono">{pumpTagOf(r.tag)}</td>
                      <td>{r.templateName}</td>
                      <td>{r.workers || "—"}</td>
                      <td>{r.shiftKey}</td>
                      <td className="small">{r.note || "—"}</td>
                      <td>{rep ? <div className="row"><button type="button" className="btn tiny" onClick={() => window.open(`/report/${rep.id}`, "_blank")}>PDF</button><button type="button" className="btn tiny primary" disabled={busy} onClick={() => void act("report.send", { reportId: rep.id })}>ارسال</button></div> : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel
        title="قالب‌های PM"
        icon="file"
        hint="ساخت قالب تازه فقط ادمین؛ ویرایش قالب‌ها در سربرگ ادمین"
        actions={isAdmin ? (
          <button type="button" className="btn tiny primary" onClick={() => setNewTpl({ category: cats[0] ?? "", name: "", items: "" })}>
            قالب تازه
          </button>
        ) : undefined}
      >
        {newTpl && (
          <div className="service-item" style={{ flexDirection: "column", alignItems: "stretch", gap: 8, marginBottom: 10 }}>
            <div className="form-grid">
              <div className="field"><label>دسته</label><input className="input" value={newTpl.category} onChange={(e) => setNewTpl({ ...newTpl, category: e.target.value })} placeholder="مثلاً: الکتروموتور" /></div>
              <div className="field"><label>نام قالب</label><input className="input" value={newTpl.name} onChange={(e) => setNewTpl({ ...newTpl, name: e.target.value })} placeholder="مثلاً: PM ماهانه" /></div>
            </div>
            <div className="field"><label>آیتم‌های چک‌لیست (هر خط یک آیتم)</label><textarea className="input" rows={4} value={newTpl.items} onChange={(e) => setNewTpl({ ...newTpl, items: e.target.value })} /></div>
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn ghost tiny" onClick={() => setNewTpl(null)}>انصراف</button>
              <button type="button" className="btn tiny primary" disabled={busy} onClick={async () => { if (await act("pm.template", { category: newTpl.category, name: newTpl.name, items: newTpl.items.split("\n").map((x) => x.trim()).filter(Boolean) })) setNewTpl(null); }}>ذخیره قالب</button>
            </div>
          </div>
        )}
        {state.pmTemplates.length === 0 ? (
          <div className="empty">قالبی تعریف نشده است.</div>
        ) : (
          <div className="services-list">
            {cats.map((c) => (
              <div key={c}>
                <div className="panel-title" style={{ fontSize: 13, margin: "6px 0" }}>{c}</div>
                {state.pmTemplates.filter((t) => t.category === c).map((t) => (
                  <div key={t.id} className="service-item" style={{ flexWrap: "wrap" }}>
                    <button type="button" className="btn tiny ghost" onClick={() => setOpenTpl(openTpl === t.id ? null : t.id)} title="مشاهدهٔ آیتم‌ها">
                      <b>{openTpl === t.id ? "−" : "+"}</b> {t.name} <span className="muted">({t.items.length} آیتم)</span>
                    </button>
                    {openTpl === t.id && (
                      <ul className="small" style={{ flexBasis: "100%", margin: "6px 0 2px", paddingInlineStart: 18 }}>
                        {t.items.map((it) => <li key={it}>{it}</li>)}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}

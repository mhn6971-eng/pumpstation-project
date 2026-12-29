"use client";

import { useEffect, useRef, useState } from "react";
import { useApp } from "./context";
import JalaliDatePicker from "./JalaliDatePicker";
import { Icon, Panel } from "./ui";
import { EquipmentForm } from "./RegistryTab";
import TwoFactorPanel from "./TwoFactorPanel";
import MirrorPanel from "./MirrorPanel";
import UpdatePanel from "./UpdatePanel";
import BackupInspection from "./BackupInspection";
import WinccFilePanel from "./WinccFilePanel";

export default function AdminTab() {
  const { state, act, busy, toast, openModal, refresh, goTab } = useApp();
  const [backupFilesRevision, setBackupFilesRevision] = useState(0);
  const [adminSection, setAdminSection] = useState<"main" | "wincc-file">("main");

  return (
    <div>
      <div className="row" style={{ marginBottom: 12 }}>
        <button type="button" className={`btn tiny ${adminSection === "main" ? "primary" : ""}`} onClick={() => setAdminSection("main")}>مدیریت سیستم</button>
        <button type="button" className={`btn tiny ${adminSection === "wincc-file" ? "primary" : ""}`} onClick={() => setAdminSection("wincc-file")}>فایل WinCC</button>
      </div>
      {adminSection === "wincc-file" ? <WinccFilePanel /> : (
    <div className="grid">
      <div className="kpi-grid">
        <div className="kpi">
          <div className="v" style={{ color: "var(--accent)" }}>نسخه ۱.۴</div>
          <div className="l">تم B «فولاد روشن» — Next.js + PostgreSQL (PGlite/سروری)</div>
        </div>
        <div className="kpi">
          <div className="v">{state.backups.length}</div>
          <div className="l">بک‌آپ موجود</div>
        </div>
        <div className="kpi">
          <div className="v">{state.counts.equipment}</div>
          <div className="l">رکورد تجهیزات</div>
        </div>
        <div className="kpi">
          <div className="v">{state.counts.readings.toLocaleString("en-US")}</div>
          <div className="l">قرائت پارامتر فرآیندی</div>
        </div>
        <div className="kpi">
          <div className="v">{state.counts.services}</div>
          <div className="l">سرویس ثبت‌شده موتور</div>
        </div>
        <div className="kpi">
          <div className="v" style={{ color: "var(--amber)" }}>{state.alerts.filter((a) => !a.actedAt).length}</div>
          <div className="l">هشدار در انتظار اقدام</div>
        </div>
      </div>

      <Panel title="افزودن تجهیزات" icon="database" hint="ثبت تجهیز جدید با انتخاب دسته">
        <button type="button" className="btn primary" onClick={() => openModal("افزودن رکورد تجهیز", <EquipmentForm />)}><Icon name="plus" size={13} /> افزودن تجهیز</button>
      </Panel>

      <Panel title="فایل WinCC" icon="upload" hint="ورود فایل اکسل هر پارامتر از همین رایانه؛ اتصال شبکه‌ای به WinCC انجام نمی‌شود">
        <div className="note">برای هر پارامتر فرآیندی، جریان/دمای هر ۸ موتور و بقیهٔ پارامترها در سربرگ <strong>«فایل WinCC»</strong> همین بخش، فایل خروجی همان تگ را انتخاب کنید؛ مقادیر هر ساعت در تاریخ خودش ثبت می‌شود. گزارش‌های WinCC و بارگذاری گروهی یک فایل در سربرگ <strong>«گزارش WinCC»</strong> در نوار بالای صفحه قرار دارد.</div>
        <div className="row">
          <button type="button" className="btn primary" onClick={() => setAdminSection("wincc-file")}><Icon name="upload" size={14} /> باز کردن سربرگ فایل WinCC</button>
          <button type="button" className="btn" onClick={() => goTab("wincc")}>سربرگ گزارش WinCC</button>
        </div>
      </Panel>

      <UpdatePanel />

      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(340px,1fr))" }}>
        <ShiftPanel />
      </div>

      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(340px,1fr))" }}>
        <TwoFactorPanel />
        <MirrorPanel />
      </div>

      <Panel title="ست‌پوینت‌ها" icon="gauge" hint="همهٔ ست‌پوینت‌های موتور/سرویس و پارامترهای فرآیندی، یک‌جا">
        <div className="note">آستانه‌های هشدار موتورها و پارامترهای فرآیندی در یک صفحهٔ جدا باز می‌شود؛ ذخیره، اعمال فوری روی داشبورد و هشدارها دارد.</div>
        <button type="button" className="btn primary" onClick={() => openModal("تنظیمات ست‌پوینت", <SetpointsPanel />, { wide: true, sub: "آستانه‌های هشدار" })}><Icon name="gauge" size={14} /> باز کردن تنظیمات ست‌پوینت</button>
      </Panel>

      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(340px,1fr))" }}>
        <ChannelsPanel />
        <PmTemplatesPanel />
      </div>

      <ReportArchivePanel />

      <Panel
        title="بک‌آپ پایگاه‌داده و بازیابی"
        icon="database"
        hint="بازیابی فقط از مسیر انتخاب و آزمون JSON؛ روش‌های قدیمی غیرفعال‌اند"
        actions={
          <>
            <BackupCreateButton onCreated={() => setBackupFilesRevision((value) => value + 1)} />
          </>
        }
      >
        <div className="note warn-note" style={{ marginBottom: 10 }}>
          دکمهٔ «بک‌آپ هم‌اکنون» علاوه بر JSON، بستهٔ کامل داده‌ها را هم می‌سازد: همهٔ جدول‌های عملیاتی و آرشیوی، اعداد ثبت‌شده از ابتدا، اطلاعات موتورهای اصلی، سرویس‌ها و گزارش‌های ذخیره‌شده در پایگاه‌داده. PINها، توکن کانال و رازهای ورود دوعاملی عمداً در بستهٔ قابل‌انتقال نیستند تا اطلاعات ورود دستگاه افشا نشود.
        </div>
        <div className="note warn-note">بک‌آپ خودکار فقط هنگام فعالیت برنامه بررسی می‌شود؛ زمان‌بند مستقل نیست و هنگام خاموشی یا نبود درخواست اجرا نمی‌شود. فایل فقط پس از نوشتن و تطبیق چک‌سام اعلام می‌شود. پشتیبان مستقل و آزمون دوره‌ای همچنان ضروری است.</div>
        <div className="note warn-note">بازیابی مستقیم بک‌آپ داخلی، فایل روی دیسک و بستهٔ آرشیودار غیرفعال است. برای JSON ابتدا فایل را دانلود و در بخش انتخاب فایل آزمون کنید. انتقال آرشیو در این نسخه پشتیبانی نمی‌شود. بازیابی فایل محلی روی این رایانه برقرار است؛ این گزینه داده‌ها را از سیستم اصلی دریافت نمی‌کند.</div>
        <FileBackupsPanel revision={backupFilesRevision} />
        <BackupInspection />
        <RecoveryBundlesPanel revision={backupFilesRevision} />
        {state.backups.length === 0 ? (
          <div className="empty">هنوز بک‌آپی ساخته نشده است. اولین بک‌آپ را بسازید.</div>
        ) : (
          <div className="table-wrap" style={{ maxHeight: 300 }}>
            <table className="data">
              <thead>
                <tr>
                  <th>#</th>
                  <th>عنوان</th>
                  <th>زمان</th>
                  <th>حجم</th>
                  <th>اقدام</th>
                </tr>
              </thead>
              <tbody>
                {state.backups.map((b) => (
                  <tr key={b.id}>
                    <td className="mono">{b.id}</td>
                    <td className="tiny">{b.label}</td>
                    <td className="mono tiny">{b.createdAt}</td>
                    <td className="mono tiny">{(b.sizeBytes / 1024).toFixed(1)} KB</td>
                    <td>
                      <div className="row" style={{ gap: 4 }}>
                        <a className="btn tiny" href={`/api/backups/${b.id}`} target="_blank" rel="noreferrer">
                          دانلود
                        </a>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="note warn-note" style={{ marginTop: 10 }}>
          بازیابی داده‌های فعلی را جایگزین می‌کند. نسخهٔ ایمنی JSON همهٔ فایل‌های جانبی و آرشیو را پوشش نمی‌دهد؛ پیش از بازیابی، نسخهٔ مستقل و قابل‌برگشت از داده‌ها و فایل‌ها تهیه و بررسی کنید.
        </div>
      </Panel>

      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1.4fr) minmax(0,1fr)" }}>
        <Panel title="سابقهٔ تغییر مقادیر" icon="shield" hint="هر بازنویسی مقدار، نسخهٔ قبلی را در سابقه نگه می‌دارد">
        <div className="table-wrap" style={{ maxHeight: 260 }}>
          <table className="data">
            <thead>
              <tr>
                <th>زمان</th>
                <th>شیفت</th>
                <th>نوع</th>
                <th>تگ / پارامتر</th>
                <th>مقدار قبلی</th>
                <th>مقدار جدید</th>
              </tr>
            </thead>
            <tbody>
              {state.audits.map((a) => (
                <tr key={a.id}>
                  <td className="mono tiny">{a.at}</td>
                  <td className="tiny">{a.shiftKey}</td>
                  <td className="tiny">{a.scope === "process" ? "فرآیندی" : a.scope === "motor" ? "موتور" : "توتال"}</td>
                  <td className="mono tiny">
                    {a.tag}
                    {a.param && a.param !== a.tag ? ` / ${a.param}` : ""}
                  </td>
                  <td className="mono tiny" style={{ color: "var(--amber)" }}>{a.oldValue}</td>
                  <td className="mono tiny" style={{ color: "var(--green)" }}>{a.newValue}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {state.audits.length === 0 && <div className="empty">هنوز مقداری بازنویسی نشده است.</div>}
        </div>
      </Panel>

      <Panel title="لاگ فعالیت‌ها" icon="clock" hint="چه شیفتی، چه زمانی، چه کاری">
          <div className="table-wrap" style={{ maxHeight: 380 }}>
            <table className="data">
              <thead>
                <tr>
                  <th>زمان</th>
                  <th>شیفت</th>
                  <th>عملیات</th>
                  <th>جزئیات</th>
                </tr>
              </thead>
              <tbody>
                {state.activity.map((a) => (
                  <tr key={a.id}>
                    <td className="mono tiny">{a.at}</td>
                    <td className="tiny">{a.shiftKey}</td>
                    <td>{a.action}</td>
                    <td className="tiny muted">{a.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="امنیت و پایداری داده" icon="shield" hint="وضعیت فعلی + پیشنهاد">
          <ul className="small" style={{ lineHeight: 2.1, paddingInlineStart: 18, color: "var(--text)" }}>
            <li>PIN شیفت‌ها با scrypt هش می‌شود؛ مقدار خام در دیتابیس نیست.</li>
            <li>کوکی نشست HttpOnly و امضاشده است؛ دسترسی ادمین در سرور بررسی می‌شود.</li>
            <li>بازیابی JSON انتخابی نسخهٔ ایمنی محدود روی همان دیسک می‌سازد؛ به بک‌آپ مستقل نیز نیاز است.</li>
            <li>همهٔ تغییرات در لاگ فعالیت با زمان و شیفت ثبت می‌شوند.</li>
            <li>برای بازگردانی تاریخچهٔ کامل، بستهٔ بازیابی را آزمون کنید؛ PIN و رازهای ورودِ مقصد حفظ می‌شوند و نشست‌های دیگر باید خارج باشند.</li>
            <li>پیشنهاد برای نسخه نهایی: رمزنگاری AES-256 فایل بک‌آپ، بک‌آپ روزانهٔ خودکار ۳۰ نسخه‌ای و ارسال به کانال ایتا جداگانه.</li>
            <li>پیشنهاد: محدودیت تلاش ورود و قفل موقت پس از ۵ بار PIN اشتباه.</li>
          </ul>
        </Panel>
      </div>

      <Panel
        title="مدیریت رکوردهای تجهیزات"
        icon="database"
        hint="داده‌محور؛ بدون تغییر کد"
        actions={
          <button type="button" className="btn" onClick={() => openModal("افزودن رکورد تجهیز", <EquipmentForm />)}>
            <Icon name="plus" size={13} /> افزودن تجهیز
          </button>
        }
      >
        <div className="row" style={{ justifyContent: "space-between" }}>
          <span className="chip muted">{state.equipment.length} رکورد ثبت‌شده در رجیستری</span>
          <span className="chip muted">{state.equipment.filter((e) => e.isAux).length} تجهیز جانبی</span>
          <button
            type="button"
            className="btn tiny ghost"
            onClick={async () => {
              await refresh();
              toast("فهرست به‌روزرسانی شد");
            }}
          >
            به‌روزرسانی فهرست
          </button>
        </div>
      </Panel>
    </div>
      )}
    </div>
  );
}

function SetpointsPanel() {
  const { state, act, busy } = useApp();
  const [form, setForm] = useState({
    serviceInterval: String(state.settings.serviceInterval),
    meggerIntervalMonths: String(state.settings.meggerIntervalMonths),
    vibWarn: String(state.settings.vibWarn),
    vibCrit: String(state.settings.vibCrit),
    windingWarn: String(state.settings.windingWarn),
    windingCrit: String(state.settings.windingCrit),
    bearingWarn: String(state.settings.bearingWarn),
    bearingCrit: String(state.settings.bearingCrit),
    currentWarn: String(state.settings.currentWarn),
    currentCrit: String(state.settings.currentCrit),
  });

  return (
    <Panel title="ست‌پوینت‌ها" icon="gauge" hint="اعمال فوری روی داشبورد و هشدارها">
      <div className="panel-title" style={{ fontSize: 14, marginBottom: 8 }}>موتورها و بازهٔ سرویس</div>
      <div className="form-grid">
        {[
          ["serviceInterval", "بازه سرویس (ساعت)"],
          ["vibWarn", "لرزش هشدار (mm/s)"],
          ["vibCrit", "لرزش بحرانی (mm/s)"],
          ["windingWarn", "دمای سیم‌پیچ هشدار (°C)"],
          ["windingCrit", "دمای سیم‌پیچ بحرانی (°C)"],
          ["bearingWarn", "یاتاقان هشدار (°C)"],
          ["bearingCrit", "یاتاقان بحرانی (°C)"],
          ["currentWarn", "جریان هشدار (A)"],
          ["currentCrit", "جریان بحرانی (A)"],
        ].map(([key, label]) => (
          <div className="field" key={key}>
            <label>{label}</label>
            <input
              className="input mono"
              type="number"
              step="any"
              value={form[key as keyof typeof form]}
              onChange={(e) => setForm({ ...form, [key]: e.target.value })}
            />
          </div>
        ))}
      </div>
      <div className="field" style={{ maxWidth: 340, marginTop: 10 }}>
        <label>دورهٔ تست مگر</label>
        <select className="input" value={form.meggerIntervalMonths} onChange={(e) => setForm({ ...form, meggerIntervalMonths: e.target.value })}>
          <option value="6">هر ۶ ماه</option><option value="12">هر ۱۲ ماه</option>
        </select>
      </div>
      <div className="row" style={{ justifyContent: "flex-end", marginTop: 10 }}>
        <button type="button" className="btn primary" disabled={busy} onClick={() => act("admin.settings", { settings: form })}>
          ذخیره ست‌پوینت‌ها
        </button>
      </div>
      <div className="note" style={{ marginTop: 10, fontSize: 10.5 }}>
        تغییر بازه سرویس بلافاصله رنگ‌بندی ۰–۵۰٪ سبز، ۵۰–۹۰٪ زرد و ۹۰–۱۰۰٪ قرمز کارت موتورها را تغییر می‌دهد.
      </div>
      <div className="note" style={{ marginTop: 8, fontSize: 10.5, color: "var(--warn)" }}>
        پیش از بهره‌برداری، آستانه‌های جریان و سایر ست‌پوینت‌ها را با پلاک واقعی موتور و تأیید مسئول برق/ابزار دقیق تنظیم کنید؛ مقادیر پیش‌فرض نمونه‌اند.
      </div>
      <div className="panel-title" style={{ fontSize: 14, margin: "16px 0 8px" }}>پارامترهای فرآیندی</div>
      <div className="note" style={{ marginBottom: 8 }}>ست‌پوینت‌ها فقط هشدار بصری را تعیین می‌کنند؛ محدودهٔ ورود فشار سرچ‌تانک ۰ تا ۳۰ بار است. حدود هشدار سرچ‌تانک را پس از تأیید مسئول ابزار دقیق تنظیم کنید؛ پیش‌فرض‌های قبلی خودکار عوض نمی‌شوند.</div>
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th>تگ</th>
              <th>پارامتر</th>
              <th>هشدار حداقل</th>
              <th>هشدار حداکثر</th>
              <th>بحرانی حداقل</th>
              <th>بحرانی حداکثر</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {state.process.map((p) => (
              <SetpointRow key={p.tag} p={p} busy={busy} onSave={(values) => act("admin.setpoints", { tag: p.tag, ...values })} />
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function ShiftPanel() {
  const { state, act, busy } = useApp();
  const [pins, setPins] = useState<Record<string, string>>({});
  const [members, setMembers] = useState<Record<string, string>>(
    Object.fromEntries(state.roster.map((r) => [r.key, r.members.join(" و ")])),
  );
  const [override, setOverride] = useState(state.settings.shiftOverride || "auto");

  return (
    <Panel title="افراد، PIN و چرخش شیفت" icon="users" hint="روستر اپراتورها و شیفت فعال">
      <div className="tiny muted" style={{ marginBottom: 10 }}>
        برای هر حساب یک PIN مستقل چهاررقمی تعیین کنید؛ عدد جدید را وارد کنید و دکمهٔ PIN همان سطر را بزنید.
      </div>
      <div className="services-list">
        {state.roster.map((r) => (
          <div key={r.key} className="service-item" style={{ alignItems: "center" }}>
            <div style={{ flex: "1 1 160px" }}>
              <b>{r.label}</b>
              <div className="tiny muted">{r.role === "admin" ? "دسترسی مدیریت" : "اپراتور شیفت"}</div>
            </div>
            <input
              className="input"
              style={{ flex: "1 1 200px", fontSize: 11 }}
              value={members[r.key] ?? ""}
              onChange={(e) => setMembers({ ...members, [r.key]: e.target.value })}
              placeholder="نام‌ها"
            />
            <input
              className="input mono"
              style={{ width: 90, fontSize: 11 }}
              placeholder="PIN جدید (۴ رقم)"
              maxLength={4}
              value={pins[r.key] ?? ""}
              onChange={(e) => setPins({ ...pins, [r.key]: e.target.value.replace(/\D/g, "").slice(0, 4) })}
            />
            <div className="row" style={{ gap: 4 }}>
              <button
                type="button"
                className="btn tiny"
                disabled={busy || !members[r.key]}
                onClick={() => act("admin.members", { key: r.key, members: members[r.key].split(/\s+و\s+|،|,/).filter(Boolean) })}
              >
                نام‌ها
              </button>
              <button type="button" className="btn tiny warn" disabled={busy || (pins[r.key] ?? "").length !== 4} onClick={() => act("admin.pin", { key: r.key, pin: pins[r.key] })}>
                PIN
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="field" style={{ marginTop: 12 }}>
        <label>شیفت فعال</label>
        <div className="row">
          <select className="input" value={override} onChange={(e) => setOverride(e.target.value)}>
            <option value="auto">چرخش خودکار (تغییر ساعت ۷ صبح)</option>
            <option value="A">تثبیت روی شیفت A</option>
            <option value="B">تثبیت روی شیفت B</option>
            <option value="C">تثبیت روی شیفت C</option>
          </select>
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={() => act("admin.shift", { key: override === "auto" ? "" : override })}
          >
            اعمال شیفت
          </button>
        </div>
      </div>
      <div className="note" style={{ fontSize: 10.5 }}>
        شیفت جاری: <b>{state.shift.label}</b> — {state.shift.members.join(" و ") || "بدون عضو"} ({state.shift.auto ? "چرخش خودکار" : "تثبیت‌شده"})
      </div>
    </Panel>
  );
}

function SetpointRow({
  p,
  busy,
  onSave,
}: {
  p: { tag: string; label: string; warnMin: number | null; warnMax: number | null; critMin: number | null; critMax: number | null };
  busy: boolean;
  onSave: (values: Record<string, string>) => Promise<boolean | number>;
}) {
  const [values, setValues] = useState({
    warnMin: p.warnMin === null ? "" : String(p.warnMin),
    warnMax: p.warnMax === null ? "" : String(p.warnMax),
    critMin: p.critMin === null ? "" : String(p.critMin),
    critMax: p.critMax === null ? "" : String(p.critMax),
  });
  return (
    <tr>
      <td className="mono">{p.tag}</td>
      <td className="tiny">{p.label}</td>
      {(["warnMin", "warnMax", "critMin", "critMax"] as const).map((k) => (
        <td key={k}>
          <input
            className="inline-input"
            style={{ width: 76, fontSize: 11 }}
            type="number"
            step="any"
            min={p.tag === "PIT-003" || p.tag === "PIT-004" ? 0 : undefined}
            max={p.tag === "PIT-003" || p.tag === "PIT-004" ? 30 : undefined}
            value={values[k]}
            onChange={(e) => setValues({ ...values, [k]: e.target.value })}
          />
        </td>
      ))}
      <td>
        <button type="button" className="btn tiny" disabled={busy} onClick={() => onSave(values)}>
          ذخیره
        </button>
      </td>
    </tr>
  );
}

function ReportArchivePanel() {
  const { state, isAdmin } = useApp();
  const [day, setDay] = useState(state.now.day);
  const [busy, setBusy] = useState("");

  async function createZip(kind: "process" | "pm") {
    setBusy(kind);
    try {
      const response = await fetch("/api/report-archives", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, day }),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        window.alert(error?.error ?? `ساخت ZIP ناموفق بود (${response.status})`);
        return;
      }
      const blob = await response.blob();
      const name = response.headers.get("x-report-archive-filename") ?? `${kind}-${day.replaceAll("/", "-")}.zip`;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      const savedPath = response.headers.get("x-report-archive-relative-path") ?? name;
      window.alert(`فایل فشرده ساخته و در پوشهٔ گزارشات ذخیره شد:\n${savedPath}`);
    } catch {
      window.alert("ساخت ZIP انجام نشد؛ اتصال، فضای درایو و دسترسی پوشه را بررسی کنید.");
    } finally {
      setBusy("");
    }
  }

  if (!isAdmin) return null;
  return (
    <Panel title="آرشیو ZIP گزارش‌ها" icon="file" hint="خروجی فشردهٔ گزارش‌های فرآیندی یا PM؛ هم دانلود می‌شود و هم در پوشهٔ گزارشات ثبت می‌ماند">
      <div className="row" style={{ gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
        <label className="field" style={{ minWidth: 180, flex: "0 1 220px" }}>
          <span>تاریخ شمسی</span>
          <JalaliDatePicker label="تاریخ شمسی" value={day} onChange={setDay} max={state.now.day} />
        </label>
        <button type="button" className="btn primary" disabled={Boolean(busy)} onClick={() => void createZip("process")}>{busy === "process" ? "در حال ساخت…" : "ZIP گزارش فرآیندی"}</button>
        <button type="button" className="btn primary" disabled={Boolean(busy)} onClick={() => void createZip("pm")}>{busy === "pm" ? "در حال ساخت…" : "ZIP گزارش PM"}</button>
      </div>
      <div className="note small">ZIPها روی درایو داده، داخل پوشهٔ تاریخ جلالیِ همان روز ذخیره می‌شوند (فرایندی در Process-Reports و PM در PM-Reports). ساخت هر ZIP یک نسخهٔ تازه می‌سازد و نسخه‌های قبلی را حذف نمی‌کند.</div>
    </Panel>
  );
}

function ChannelsPanel() {
  const { state, act, busy, isAdmin } = useApp();
  const offline = typeof navigator !== "undefined" && !navigator.onLine;
  const channel = state.channels.find((c) => c.key === "daily");
  const setupRequired = (state.settings as unknown as { eitaaSetupRequired?: unknown }).eitaaSetupRequired === true;
  const [form, setForm] = useState({
    provider: channel?.provider === "bale" ? "bale" : "eitaa",
    chatId: setupRequired ? "" : channel?.chatId ?? "",
    token: "", enabled: channel?.enabled ?? false, clearToken: false,
  });
  const pending = state.queue.filter((q) => q.status === "pending").length;
  const providerName = form.provider === "bale" ? "بله" : "ایتا";
  return (
    <Panel title="ارسال گزارش به بله یا ایتا" icon="bolt" hint="در هر نوبت یک پیام‌رسان انتخاب می‌شود؛ فایل گزارش به صورت سند ارسال می‌شود"
      actions={<button type="button" className="btn tiny" disabled={busy || !pending} onClick={() => { if (window.confirm("ارسال موارد صف اکنون دوباره امتحان شود؟ در خطای نامشخص ممکن است پیام تکراری شود.")) void act("queue.retry"); }}>تلاش دوبارهٔ صف ({pending})</button>}>
      {setupRequired && <div className="note warn-note">برای حفظ امنیت، اتصال قدیمی نیاز به تنظیم دوباره دارد. پیام‌رسان را انتخاب کنید و توکن تازهٔ ربات و chat_id را وارد کنید.</div>}
      {!channel ? <div className="note warn-note">رکورد کانال گزارش پیدا نشد؛ برای فعال‌سازی با مدیر سامانه تماس بگیرید.</div> : <div className="service-item" style={{ flexDirection: "column", alignItems: "stretch", gap: 8, marginBottom: 8 }}>
        <div className="spread"><b>تنظیم ربات {providerName}</b><span className={`chip ${channel.enabled && channel.hasToken ? "live" : "muted"}`}>{channel.enabled && channel.hasToken ? "فعال" : "تنظیم نشده"}</span></div>
        <div className="form-grid">
          <div className="field"><label>پیام‌رسان</label><select className="input" value={form.provider} onChange={(e) => { const provider = e.target.value === "bale" ? "bale" : "eitaa"; setForm({ ...form, provider, chatId: "", token: "", enabled: false, clearToken: false }); }}><option value="bale">بله</option><option value="eitaa">ایتا</option></select></div>
          <div className="field"><label>شناسهٔ مقصد / chat_id</label><input className="input mono" dir="ltr" value={form.chatId} onChange={(e) => setForm({ ...form, chatId: e.target.value })} /></div>
          <div className="field"><label>توکن ربات {channel.hasToken && form.provider === channel.provider ? "(ذخیره است؛ برای تغییر وارد کنید)" : ""}</label><input className="input mono" dir="ltr" type="password" value={form.token} disabled={form.clearToken} onChange={(e) => setForm({ ...form, token: e.target.value })} /></div>
        </div>
        <div className="spread">
          <div className="row" style={{ gap: 10 }}>
            <label className="row small" style={{ gap: 5 }}><input type="checkbox" checked={form.enabled && !form.clearToken} disabled={form.clearToken} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> فعال</label>
            {channel.hasToken && form.provider === channel.provider && <label className="row small" style={{ gap: 5, color: "var(--red)" }}><input type="checkbox" checked={form.clearToken} onChange={(e) => setForm({ ...form, clearToken: e.target.checked, enabled: e.target.checked ? false : form.enabled })} /> پاک‌کردن توکن</label>}
          </div>
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className="btn tiny" disabled={busy || !channel.enabled || !channel.hasToken || form.provider !== channel.provider} title="این آزمون پیام متنی می‌فرستد؛ ارسال فایل واقعی از دکمهٔ ارسال گزارش آزمایش می‌شود" onClick={() => { if (window.confirm(`یک پیام متنی آزمایشی به مقصد ${providerName} ارسال شود؟`)) void act("channel.test", { key: "daily" }); }}>تست پیام متنی</button>
            <button type="button" className="btn tiny primary" disabled={busy} onClick={() => void act("admin.channel", { key: "daily", ...form })}>ذخیره تنظیمات {providerName}</button>
          </div>
        </div>
        <div className="small muted">پس از تغییر پیام‌رسان، توکن و chat_id تازهٔ همان پیام‌رسان را وارد کنید. فایل گزارش در قالب HTML به صورت سند ارسال می‌شود.</div>
      </div>}
      {isAdmin && <div className="service-item" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
        <div className="spread"><b>ارسال آخرین گزارش روزانه با {channel?.provider === "bale" ? "بله" : "ایتا"}</b>{offline && <span className="chip danger">این مرورگر آفلاین است</span>}</div>
        <button type="button" className="btn tiny primary" disabled={busy || offline || !channel?.enabled || !channel.hasToken} title="گزارش به صورت فایل ارسال می‌شود؛ در صورت خطای موقت در صف می‌ماند" onClick={() => { if (window.confirm("فایل آخرین گزارش روزانه ارسال شود؟")) void act("channel.sendReport"); }}>ارسال فایل آخرین گزارش</button>
        <div className="note" style={{ fontSize: 12 }}>ارسال صف‌شده با برگشت اتصال سرور دوباره امتحان می‌شود. توکن در مرورگر نمایش داده نمی‌شود و در فایل‌های بک‌آپ خروجی نمی‌آید.</div>
      </div>}
    </Panel>
  );
}

function PmTemplatesPanel() {
  const { state, act, busy } = useApp();
  const [editing, setEditing] = useState<{ id?: number; category: string; name: string; items: string } | null>(null);
  return (
    <Panel title="قالب چک‌لیست PM هر دسته" icon="file" hint="فرم کامل PM پس از دریافت از کارفرما این‌جا وارد می‌شود"
      actions={<button type="button" className="btn tiny" onClick={() => setEditing({ category: state.pmTemplates[0]?.category ?? "", name: "", items: "" })}><Icon name="plus" size={12} /> قالب جدید</button>}>
      {editing && (
        <div className="service-item" style={{ flexDirection: "column", alignItems: "stretch", gap: 8, marginBottom: 10 }}>
          <div className="form-grid">
            <div className="field"><label>دسته</label><select className="input" value={editing.category} onChange={(e) => setEditing({ ...editing, category: e.target.value })}>{Array.from(new Set(state.equipment.map((x) => x.category))).map((c) => <option key={c} value={c}>{c}</option>)}</select></div>
            <div className="field"><label>نام قالب</label><input className="input" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></div>
          </div>
          <div className="field"><label>آیتم‌ها (هر خط یک آیتم)</label><textarea value={editing.items} onChange={(e) => setEditing({ ...editing, items: e.target.value })} /></div>
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button type="button" className="btn ghost tiny" onClick={() => setEditing(null)}>انصراف</button>
            <button type="button" className="btn tiny primary" disabled={busy} onClick={async () => { if (await act("pm.template", { id: editing.id, category: editing.category, name: editing.name, items: editing.items.split("\n").map((x) => x.trim()).filter(Boolean) })) setEditing(null); }}>ذخیره قالب</button>
          </div>
        </div>
      )}
      <div className="table-wrap" style={{ maxHeight: 320 }}>
        <table className="data"><thead><tr><th>دسته</th><th>قالب</th><th>آیتم‌ها</th><th></th></tr></thead>
          <tbody>{state.pmTemplates.map((t) => <tr key={t.id}><td className="small">{t.category}</td><td>{t.name}</td><td className="small muted">{t.items.length} آیتم</td><td><button type="button" className="btn tiny" onClick={() => setEditing({ id: t.id, category: t.category, name: t.name, items: t.items.join("\n") })}>ویرایش</button></td></tr>)}</tbody></table>
      </div>
    </Panel>
  );
}


/* ============================================================================
 * کارت امنیت و پایداری — سلامت سامانه، دستگاه‌های فعال، بایگانی، بازیابی
 * ========================================================================== */
type HealthFull = {
  ok: boolean;
  version: string;
  uptimeSec: number;
  db: { ok: boolean; latencyMs: number };
  warnings?: string[];
  detail?: {
    dbSizeMB?: number | null;
    diskFreeMB?: number | null;
    backups?: { count: number; lastAt: string | null; ageHours: number | null } | null;
    sessions?: { active: number } | null;
    queue?: { pending: number } | null;
    errors24h?: number;
    events24h?: number;
    rows?: { motor: number; process: number; totals: number; archiveMotor: number; archiveProcess: number } | null;
    migrations?: { name: string; applied_at: string }[];
  };
};

type SessionRow = {
  id: string;
  shiftKey: string;
  role: string;
  ip: string;
  agent: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  current: boolean;
};

type BackupFile = { file: string; bytes: number; modifiedAt: string; sha256: string | null; kind: "json" | "zip" };
type StoragePaths = { dataRoot?: string; reportsDir?: string; processReportsDir?: string; pmReportsDir?: string; backupsDir?: string };
type RecoveryBundle = { name: string; createdAt: string; bytes: number; rows: number; assets: number; complete: boolean; warnings: number };

function FileBackupsPanel({ revision }: { revision: number }) {
  const [files, setFiles] = useState<BackupFile[]>([]);
  const [storage, setStorage] = useState<StoragePaths>({});
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [deleting, setDeleting] = useState("");
  const [checks, setChecks] = useState<Record<string, { ok: boolean; counts?: Record<string, number>; message?: string }>>({});

  const load = async () => {
    try {
      const response = await fetch("/api/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ action: "backup.files", payload: {} }),
        signal: AbortSignal.timeout(60000),
      });
      const data = await response.json() as { ok?: boolean; files?: BackupFile[]; error?: string };
      if (!response.ok || data.ok !== true) throw new Error(data.error || "فهرست فایل‌ها دریافت نشد");
      setFiles(Array.isArray(data.files) ? data.files : []);
      setError("");
      setChecks({});
    } catch (e) {
      setError(e instanceof Error ? e.message : "فهرست فایل‌های بک‌آپ در دسترس نیست");
    } finally { setLoaded(true); }
  };

  useEffect(() => { void load(); }, [revision]);

  async function verify(file: string) {
    setChecks((previous) => ({ ...previous, [file]: { ok: false, message: "در حال بررسی…" } }));
    try {
      const response = await fetch("/api/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ action: "backup.verify", payload: { file } }),
        signal: AbortSignal.timeout(60000),
      });
      const data = await response.json() as { ok?: boolean; checksumOk?: boolean; counts?: Record<string, number>; error?: string };
      if (!response.ok || data.ok !== true || data.checksumOk !== true) throw new Error(data.error || "چک‌سام یا ساختار فایل معتبر نیست");
      setChecks((previous) => ({ ...previous, [file]: { ok: true, counts: data.counts ?? {} } }));
    } catch (e) {
      setChecks((previous) => ({ ...previous, [file]: { ok: false, message: e instanceof Error ? e.message : "بررسی فایل ناموفق بود" } }));
    }
  }

  async function removeBackup(file: string) {
    const confirmation = window.prompt(`حذف بک‌آپ برگشت‌پذیر نیست. برای ادامه، نام دقیق فایل را وارد کنید:\n${file}`);
    if (confirmation !== file) return;
    setDeleting(file); setError(""); setNotice("");
    try {
      const response = await fetch("/api/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ action: "backup.delete", payload: { file, confirm: confirmation } }),
        signal: AbortSignal.timeout(60000),
      });
      const data = await response.json() as { ok?: boolean; message?: string; error?: string };
      if (!response.ok || data.ok !== true) throw new Error(data.error || "حذف فایل بک‌آپ ناموفق بود");
      setNotice(data.message ?? "فایل بک‌آپ حذف شد.");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "حذف فایل بک‌آپ ناموفق بود"); }
    finally { setDeleting(""); }
  }

  return (
    <div style={{ margin: "12px 0" }}>
      <div className="row" style={{ justifyContent: "space-between", gap: 8, marginBottom: 6 }}>
        <h4 style={{ margin: 0 }}>فایل‌های بک‌آپ ذخیره‌شده روی سیستم</h4>
        <button type="button" className="btn tiny" onClick={() => void load()}>بازخوانی فهرست</button>
      </div>
      <div className="note" style={{ marginBottom: 8 }}>
        فایل‌های این فهرست روی دیسکِ سیستمِ میزبان برنامه هستند، نه داخل پنجرهٔ انتخاب فایل شما. برای بازیابی، اول JSON را با «دریافت» روی همین دستگاه دانلود کنید، سپس همان فایل دانلودشده را در بخش انتخاب فایل پایین‌تر برگزینید؛ ZIP در بازیابی JSON قابل انتخاب نیست. برای پاک‌کردن بک‌آپ قدیمی، دکمهٔ حذف را بزنید و نام کامل فایل را تأیید کنید؛ برنامه اجازه نمی‌دهد آخرین بک‌آپ باقی‌مانده حذف شود. این کار فایل‌های گزارش عملیاتی یا داده‌های اصلی را پاک نمی‌کند.
      </div>
      {storage.dataRoot && (
        <div className="note small" style={{ marginBottom: 8 }}>
          <b>پوشه‌های ذخیره‌سازی (یکسان روی هر دو سیستم):</b>
          <div className="mono" dir="ltr" style={{ textAlign: "right", marginTop: 4 }}>
            <div>گزارش‌ها: {storage.reportsDir} ← پوشهٔ تاریخ جلالی ← پوشهٔ هر گزارش (گزارش.pdf)</div>
            <div>ZIP فرآیندی: {storage.processReportsDir} ← پوشهٔ تاریخ جلالی</div>
            <div>ZIP ‏PM: {storage.pmReportsDir} ← پوشهٔ تاریخ جلالی</div>
            <div>بک‌آپ‌ها: {storage.backupsDir} ← پوشهٔ تاریخ جلالی ← پوشهٔ جدا برای هر بک‌آپ</div>
          </div>
        </div>
      )}
      {notice && <div className="note" role="status">{notice}</div>}
      {error && <div className="note warn-note" role="alert">{error}</div>}
      {!loaded ? <div className="tiny muted">در حال خواندن فهرست…</div> : !files.length ? <div className="empty">هنوز فایل JSON یا ZIP روی این سیستم پیدا نشد.</div> : (
        <div className="table-wrap" style={{ maxHeight: 240 }}>
          <table className="data">
            <thead><tr><th>فایل</th><th>حجم</th><th>تاریخ</th><th>عملیات</th></tr></thead>
            <tbody>{files.map((item) => {
              const check = checks[item.file];
              return <tr key={`${item.kind}:${item.file}`}>
                <td className="tiny mono">{item.file} <span className="chip muted">{item.kind.toUpperCase()}</span></td>
                <td className="tiny">{(item.bytes / 1024).toFixed(0)} KB</td>
                <td className="tiny">{new Date(item.modifiedAt).toLocaleString("fa-IR")}</td>
                <td><div className="row" style={{ gap: 4 }}>
                  {item.sha256 && <a className="btn tiny" href={`/api/backup-files?file=${encodeURIComponent(item.file)}`}>دریافت</a>}
                  {item.kind === "json" && <button type="button" className="btn tiny ghost" onClick={() => void verify(item.file)}>بررسی جدول‌ها</button>}
                  <button type="button" className="btn tiny danger" disabled={Boolean(deleting)} onClick={() => void removeBackup(item.file)}>{deleting === item.file ? "در حال حذف…" : "حذف بک‌آپ"}</button>
                </div>
                  {check && <div className="tiny" role={check.ok ? "status" : "alert"} style={{ color: check.ok ? "var(--green)" : "var(--amber)", marginTop: 4 }}>
                    {check.counts ? `ساختار و چک‌سام سالم؛ ${Object.values(check.counts).reduce((sum, count) => sum + count, 0)} ردیف در ${Object.keys(check.counts).length} جدول. قرائت: ${check.counts.processReadings ?? 0}، گزارش: ${check.counts.reports ?? 0}، سرویس موتور: ${check.counts.motorServices ?? 0}.` : check.message}
                  </div>}
                </td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function RecoveryBundlesPanel({ revision = 0 }: { revision?: number }) {
  const { act, busy, toast } = useApp();
  const [bundles, setBundles] = useState<RecoveryBundle[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [verified, setVerified] = useState<Record<string, boolean>>({});

  const call = async (action: string, payload: Record<string, unknown> = {}) => {
    const res = await fetch("/api/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, payload }),
      signal: AbortSignal.timeout(120000),
    });
    return (await res.json().catch(() => ({}))) as Record<string, unknown>;
  };

  const load = async () => {
    const result = await call("backup.bundle.files");
    setBundles((result.bundles as RecoveryBundle[]) ?? []);
    setVerified({});
    setLoaded(true);
  };

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
    // با هر بک‌آپ کامل، فهرست همین‌جا تازه می‌شود.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision]);

  return (
    <div style={{ margin: "12px 0" }}>
      <div className="row" style={{ justifyContent: "space-between", gap: 8, marginBottom: 6 }}>
        <h4 style={{ margin: 0 }}>بستهٔ بازیابی آرشیو و فایل‌ها</h4>
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className="btn tiny" disabled={busy} onClick={() => void load()}>بازخوانی</button>
          <button type="button" className="btn tiny primary" disabled={busy} onClick={async () => { await act("backup.bundle.create"); await load(); }}>
            <Icon name="archive" size={12} /> ساخت بستهٔ بازیابی
          </button>
        </div>
      </div>
      <div className="tiny muted" style={{ marginBottom: 6 }}>
        بستهٔ کامل شامل همهٔ جدول‌های ثبت‌شده (از جمله تاریخچهٔ قرائت‌ها، رکورد موتورهای اصلی، سرویس و گزارش‌ها)، جدول‌های آرشیو، فایل‌های سرد و PDF کاتالوگ‌های موجود است. PINها و رازهای ورود به مقصد منتقل نمی‌شوند و تنظیمات ورود مقصد حفظ می‌شود. برای انتقال به نصب تازه، پوشهٔ کامل بسته را زیر پوشهٔ Backups\\bundles مقصد کپی کنید؛ بعد ابتدا آزمون کنید و سپس بازیابی را بزنید. فایل‌های PDF/HTML خروجیِ گزارش، اگر لازم باشند، جداگانه نگهداری شوند.
      </div>
      {!loaded ? <div className="tiny muted">در حال خواندن بسته‌ها…</div> : !bundles.length ? <div className="empty">هنوز بستهٔ بازیابی ساخته نشده است.</div> : (
        <div className="table-wrap" style={{ maxHeight: 220 }}>
          <table className="data">
            <thead><tr><th>بسته</th><th>حجم</th><th>وضعیت</th><th>عملیات</th></tr></thead>
            <tbody>
              {bundles.map((bundle) => (
                <tr key={bundle.name}>
                  <td className="tiny mono">{bundle.name}</td>
                  <td className="tiny">{(bundle.bytes / 1024 / 1024).toFixed(2)} MB</td>
                  <td className="tiny" style={{ color: bundle.complete ? "var(--green)" : "var(--amber)" }}>
                    {bundle.complete && bundle.warnings === 0 ? `${bundle.assets} فایل` : `نیازمند بررسی؛ ${bundle.warnings} هشدار`}
                  </td>
                  <td><div className="row" style={{ gap: 4 }}>
                    <button type="button" className="btn tiny ghost" disabled={busy} onClick={async () => {
                      const result = await call("backup.bundle.verify", { name: bundle.name });
                      const warnings = (result.warnings as string[]) ?? [];
                      const good = result.ok === true && result.complete === true && warnings.length === 0;
                      setVerified((previous) => ({ ...previous, [bundle.name]: good }));
                      toast(good ? `بسته سالم است؛ ${result.rows ?? bundle.rows} ردیف در ${Object.keys((result.tableCounts as object) ?? {}).length} جدول` : String(result.error ?? (warnings.length ? warnings.join(" | ") : "بسته ناقص است")), good ? "ok" : "error");
                    }}>آزمون</button>
                    <button type="button" className="btn tiny danger" disabled={busy || !verified[bundle.name] || !bundle.complete || bundle.warnings > 0} onClick={async () => {
                      if (!window.confirm(`هشدار: داده‌های فعلی این برنامه با ${bundle.rows} ردیف از بستهٔ ${bundle.name} جایگزین می‌شود. ابتدا از همهٔ کاربران دیگر بخواهید خارج شوند و از یک کپی مستقل از بسته مطمئن شوید. ادامه می‌دهید؟`)) return;
                      if (!window.confirm("تأیید نهایی: پس از بررسی کامل checksum، تمام جدول‌های عملیاتی و آرشیوی جایگزین شوند؟")) return;
                      const result = await act("backup.bundle.restore", { name: bundle.name, confirm: "RESTORE_FULL_BUNDLE" });
                      if (result !== false) { setVerified({}); await load(); }
                    }}>بازیابی کامل</button>
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function SecurityPanel() {
  const { act, busy, toast, refresh } = useApp();
  const [health, setHealth] = useState<HealthFull | null>(null);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [files, setFiles] = useState<BackupFile[]>([]);
  const [chain, setChain] = useState<{ ok: boolean; checked: number; brokenAtId: number | null } | null>(null);
  const [stats, setStats] = useState<{ main: { motor: number; process: number }; archive: { motor: number; process: number }; runs: { id: number; at: string; cutoffDay: string; motorRows: number; processRows: number }[] } | null>(null);
  const [loading, setLoading] = useState(true);

  const call = async (action: string, payload: Record<string, unknown> = {}) => {
    const res = await fetch("/api/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, payload }),
      signal: AbortSignal.timeout(60000),
    });
    return (await res.json().catch(() => ({}))) as Record<string, unknown>;
  };

  const load = async () => {
    setLoading(true);
    try {
      const [h, s, f, c, d] = await Promise.all([
        fetch("/api/health?full=1", { cache: "no-store", signal: AbortSignal.timeout(30000) }).then((r) => r.json() as Promise<HealthFull>),
        call("session.list", { shifts: true }),
        call("backup.files"),
        call("audit.verify", { limit: 5000 }),
        call("data.stats"),
      ]);
      setHealth(h);
      setSessions((s.sessions as SessionRow[]) ?? []);
      setFiles((f.files as BackupFile[]) ?? []);
      setChain(c as { ok: boolean; checked: number; brokenAtId: number | null });
      setStats((d.archive as typeof stats) ?? null);
    } catch {
      toast("دریافت اطلاعات سلامت ناموفق بود", "error");
    } finally {
      setLoading(false);
    }
  };

  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const t = window.setTimeout(() => {
      setNowMs(Date.now());
      void load();
    }, 0);
    const tick = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => {
      window.clearTimeout(t);
      window.clearInterval(tick);
    };
    // فقط یک‌بار در ورود به تب ادمین
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function deleteBackup(file: string) {
    const confirmation = window.prompt(`حذف بک‌آپ برگشت‌پذیر نیست. برای ادامه، نام دقیق فایل را وارد کنید:\n${file}`);
    if (confirmation !== file) return;
    const result = await call("backup.delete", { file, confirm: confirmation });
    if (result.ok !== true) { toast(String(result.error ?? "حذف بک‌آپ انجام نشد"), "error"); return; }
    toast(String(result.message ?? "بک‌آپ حذف شد"), "ok");
    await load();
  }

  const ago = (ts: number) => {
    const min = Math.max(0, Math.round((nowMs - ts) / 60000));
    if (min < 60) return `${min} دقیقه پیش`;
    const h = Math.round(min / 60);
    if (h < 24) return `${h} ساعت پیش`;
    return `${Math.round(h / 24)} روز پیش`;
  };

  return (
    <Panel
      title="امنیت، سلامت و نگه‌داری"
      icon="shield"
      hint="بازبینی وضعیت سرور، دستگاه‌های واردشده، صحت دفتر فعالیت و بایگانی"
      actions={
        <button type="button" className="btn tiny" onClick={() => void load()} disabled={loading}>
          <Icon name="refresh" size={12} /> {loading ? "در حال خواندن…" : "به‌روزرسانی"}
        </button>
      }
    >
      <div className="kpi-grid">
        <div className="kpi">
          <div className="v" style={{ color: health?.ok ? "var(--green)" : "var(--red)" }}>{health?.ok ? "سالم" : "مشکل"}</div>
          <div className="l">وضعیت پایهٔ سامانه — نسخه {health?.version ?? "…"}</div>
        </div>
        <div className="kpi">
          <div className="v">{health?.db?.latencyMs ?? "—"}<span className="tiny muted">ms</span></div>
          <div className="l">زمان پاسخ دیتابیس</div>
        </div>
        <div className="kpi">
          <div className="v">{health?.detail?.dbSizeMB ?? "—"}<span className="tiny muted">MB</span></div>
          <div className="l">حجم دیتابیس</div>
        </div>
        <div className="kpi">
          <div className="v">{health?.detail?.diskFreeMB ?? "—"}<span className="tiny muted">MB</span></div>
          <div className="l">فضای آزاد دیسک</div>
        </div>
        <div className="kpi">
          <div className="v">{health?.detail?.backups?.count ?? 0}</div>
          <div className="l">
            بک‌آپ فایلی{health?.detail?.backups?.ageHours != null ? ` — آخرین ${health.detail.backups.ageHours} ساعت پیش` : ""}
          </div>
        </div>
        <div className="kpi">
          <div className="v">{health?.detail?.sessions?.active ?? 0}</div>
          <div className="l">دستگاه فعال</div>
        </div>
        <div className="kpi">
          <div className="v" style={{ color: (health?.detail?.errors24h ?? 0) > 0 ? "var(--amber)" : undefined }}>{health?.detail?.errors24h ?? 0}</div>
          <div className="l">خطای ثبت‌شده ۲۴ ساعت</div>
        </div>
        <div className="kpi">
          <div className="v" style={{ color: chain?.ok === false ? "var(--red)" : "var(--green)" }}>{chain?.ok === false ? "شکسته" : "سالم"}</div>
          <div className="l">زنجیرهٔ دفتر فعالیت ({chain?.checked ?? 0} ردیف)</div>
        </div>
      </div>

      {!!health?.warnings?.length && (
        <div className="note warn-note" style={{ marginTop: 10 }}>
          {health.warnings.map((w) => (
            <div key={w}>• {w}</div>
          ))}
        </div>
      )}

      <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 10 }}>
        <BackupCreateButton compact />
        <button type="button" className="btn tiny" disabled={busy} onClick={async () => { await act("data.optimize"); void load(); }}>
          <Icon name="settings" size={12} /> بهینه‌سازی دیتابیس
        </button>
        <button type="button" className="btn tiny" disabled={busy} onClick={async () => { await act("data.archive", { years: 3 }); void load(); await refresh(); }}>
          <Icon name="archive" size={12} /> بایگانی قدیمی‌تر از ۳ سال
        </button>
        <button type="button" className="btn tiny" disabled={busy} onClick={async () => { await act("session.revoke_others", {}); void load(); }}>
          <Icon name="logout" size={12} /> خروج از سایر دستگاه‌ها
        </button>
        <button type="button" className="btn tiny" disabled={busy} onClick={() => void act("audit.verify", { limit: 20000 }).then(load)}>
          <Icon name="check" size={12} /> بازبینی کامل دفتر فعالیت
        </button>
      </div>

      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(320px,1fr))", marginTop: 12 }}>
        <div>
          <h4 style={{ margin: "0 0 6px" }}>دستگاه‌های واردشده</h4>
          <div className="table-wrap" style={{ maxHeight: 240 }}>
            <table className="data">
              <thead>
                <tr><th>شیفت</th><th>نشانی</th><th>آخرین فعالیت</th><th></th></tr>
              </thead>
              <tbody>
                {sessions.map((s) => (
                  <tr key={s.id}>
                    <td className="mono">{s.shiftKey}{s.current ? " (این دستگاه)" : ""}</td>
                    <td className="tiny muted" title={s.agent}>{s.ip || "—"}</td>
                    <td className="tiny">{ago(s.lastSeenAt)}</td>
                    <td>
                      <button type="button" className="btn tiny ghost" disabled={busy} onClick={async () => { await act("session.revoke", { id: s.id }); void load(); }}>
                        بستن
                      </button>
                    </td>
                  </tr>
                ))}
                {!sessions.length && <tr><td colSpan={4} className="tiny muted">نشست فعالی ثبت نشده است.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        <div>
          <h4 style={{ margin: "0 0 6px" }}>بک‌آپ‌های روی دیسک</h4>
          <div className="table-wrap" style={{ maxHeight: 240 }}>
            <table className="data">
              <thead>
                <tr><th>فایل</th><th>حجم</th><th>چک‌سام</th><th></th></tr>
              </thead>
              <tbody>
                {files.map((f) => (
                  <tr key={f.file}>
                    <td className="tiny mono">{f.file} <span className="chip muted">{f.kind.toUpperCase()}</span></td>
                    <td className="tiny">{(f.bytes / 1024).toFixed(0)} KB</td>
                    <td className="tiny" style={{ color: f.sha256 ? "var(--green)" : "var(--amber)" }}>{f.sha256 ? "دارد" : "ندارد"}</td>
                    <td><div className="row">
                      {f.sha256 && <a className="btn tiny" href={`/api/backup-files?file=${encodeURIComponent(f.file)}`}>دریافت</a>}
                      {f.kind === "json" && <button
                        type="button"
                        className="btn tiny ghost"
                        disabled={busy}
                        title="بررسی چک‌سام و ساختار فایل؛ بازیابی واقعی نیست"
                        onClick={async () => {
                          const r = await call("backup.verify", { file: f.file });
                          toast(r.checksumOk === true ? "چک‌سام و ساختار JSON مطابق است؛ آزمون بازیابی واقعی انجام نشده است" : r.checksumPresent ? "چک‌سام فایل ناسازگار است" : "فایل چک‌سام ندارد؛ یکپارچگی آن از مرجع جداگانه تأیید نشده است", r.checksumOk === true ? "ok" : "error");
                        }}
                      >آزمون</button>}
                      <button type="button" className="btn tiny danger" disabled={busy} onClick={() => void deleteBackup(f.file)}>حذف</button>
                    </div></td>
                  </tr>
                ))}
                {!files.length && <tr><td colSpan={4} className="tiny muted">فایلی موجود نیست.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <h4 style={{ margin: "12px 0 6px" }}>بایگانی داده‌ها</h4>
      <div className="note" style={{ fontSize: 11 }}>
        جاری: {stats?.main.motor.toLocaleString("en-US") ?? 0} قرائت موتور و {stats?.main.process.toLocaleString("en-US") ?? 0} قرائت فرایندی — بایگانی‌شده: {stats?.archive.motor.toLocaleString("en-US") ?? 0} و {stats?.archive.process.toLocaleString("en-US") ?? 0}.
        {!!stats?.runs.length && <span> آخرین بایگانی {stats.runs[stats.runs.length - 1].at} تا {stats.runs[stats.runs.length - 1].cutoffDay}.</span>}
      </div>
    </Panel>
  );
}

/** Keep partial-success warnings visible; a generic transient success toast is
 * not enough when the internal copy exists but the file backup failed. */
function BackupCreateButton({ compact = false, onCreated }: { compact?: boolean; onCreated?: () => void }) {
  const { call, busy, refresh } = useApp();
  const pending = useRef(false);
  const [result, setResult] = useState<{ message: string; warning: boolean } | null>(null);
  async function create() {
    if (pending.current) return;
    pending.current = true; setResult(null);
    try {
      const data = await call("backup.create");
      const warning = typeof data.warning === "string" && data.warning.length > 0;
      setResult({ message: typeof data.message === "string" ? data.message : "نتیجهٔ بک‌آپ مشخص نیست؛ وضعیت را بررسی کنید.", warning });
      onCreated?.();
      await refresh();
    } catch (error) {
      onCreated?.();
      setResult({ warning: true, message: `نتیجهٔ بک‌آپ را بررسی کنید؛ ممکن است نسخه‌ای ساخته شده باشد. ${error instanceof Error ? error.message : "خطای نامشخص"}` });
    } finally { pending.current = false; }
  }
  return <div>
    <button type="button" className={`btn ${compact ? "tiny " : ""}primary`} disabled={busy} onClick={() => void create()}>
      <Icon name={compact ? "save" : "download"} size={13} /> {compact ? "بک‌آپ فوری" : "بک‌آپ هم‌اکنون"}
    </button>
    {result && <div role={result.warning ? "alert" : "status"} className={result.warning ? "note warn-note" : "note"}>{result.message}</div>}
  </div>;
}

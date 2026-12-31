"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "./context";
import { Icon, Panel } from "./ui";
import WinccImportPanel, { type WinccPreviewData, type WinccTargetOption } from "./WinccImportPanel";
import WinccFilePanel from "./WinccFilePanel";

type WinccStaleStatus = {
  stale: boolean;
  minutesSinceLastImport: number | null;
  warnMinutes: number;
  message: string;
};

type OsConfigPublic = {
  osLabel: string;
  folderPath: string;
  username: string;
  hasPassword: boolean;
  lastStatus: "not_configured" | "connected" | "error";
  lastCheckedAt: string;
  lastError: string;
  autoPollEnabled?: boolean;
  autoPollMinutes?: number;
  staleWarnMinutes?: number;
  tzMode?: "tehran" | "utc";
  samplingMode?: "hourly" | "shifts" | "all";
  lastPollAt?: string;
  lastSuccessImportAt?: string;
  staleStatus?: WinccStaleStatus;
  importedCount: number;
};

type OsFileItem = {
  name: string;
  ext: string;
  size: number;
  mtimeMs: number;
  mtimeIso: string;
  alreadyImported: boolean;
  importedAt?: string;
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function WinccReportTab({ nodeRole }: { nodeRole: "primary" | "secondary" }) {
  const { toast, refresh } = useApp();
  const [config, setConfig] = useState<OsConfigPublic | null>(null);
  const [osLabel, setOsLabel] = useState("سیستم OS / WinCC");
  const [folderPath, setFolderPath] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [autoPollEnabled, setAutoPollEnabled] = useState(false);
  const [autoPollMinutes, setAutoPollMinutes] = useState(15);
  const [staleWarnMinutes, setStaleWarnMinutes] = useState(120);
  const [tzMode, setTzMode] = useState<"tehran" | "utc">("tehran");
  const [samplingMode, setSamplingMode] = useState<"hourly" | "shifts" | "all">("hourly");

  const [files, setFiles] = useState<OsFileItem[]>([]);
  const [connected, setConnected] = useState(false);
  const [scanError, setScanError] = useState("");
  const [busyOs, setBusyOs] = useState(false);
  const [activeFileBusy, setActiveFileBusy] = useState("");
  const [shareCandidates, setShareCandidates] = useState<Array<{ path: string; label: string; kind: string }>>([]);

  const [selectedOsPreview, setSelectedOsPreview] = useState<{
    key: string;
    fileName: string;
    preview: WinccPreviewData;
  } | null>(null);
  const [targetOptions, setTargetOptions] = useState<WinccTargetOption[]>([]);
  const previewSeqRef = useRef(0);

  const applyOsPayload = useCallback((j: Record<string, unknown>) => {
    if (j.config) {
      const c = j.config as OsConfigPublic;
      setConfig(c);
      setOsLabel(c.osLabel || "سیستم OS / WinCC");
      setFolderPath(c.folderPath || "");
      setUsername(c.username || "");
      setAutoPollEnabled(Boolean(c.autoPollEnabled));
      setAutoPollMinutes(Number(c.autoPollMinutes || 15));
      setStaleWarnMinutes(Number(c.staleWarnMinutes || 120));
      setTzMode(c.tzMode === "utc" ? "utc" : "tehran");
      setSamplingMode(c.samplingMode === "shifts" ? "shifts" : c.samplingMode === "all" ? "all" : "hourly");
      setScanError((typeof j.error === "string" ? j.error : "") || c.lastError || "");
    }
    setConnected(Boolean(j.connected));
    setFiles(Array.isArray(j.files) ? (j.files as OsFileItem[]) : []);
  }, []);

  const loadOsStatus = useCallback(async (scan = false) => {
    setBusyOs(true);
    try {
      const res = await fetch(`/api/wincc-os${scan ? "?scan=1" : ""}`, { cache: "no-store" });
      const j = await res.json();
      if (!res.ok || !j?.ok) {
        if (j?.error) setScanError(j.error);
        return;
      }
      applyOsPayload(j);
    } catch {
      setScanError("بررسی وضعیت پوشهٔ OS ناموفق بود");
    } finally {
      setBusyOs(false);
    }
  }, [applyOsPayload]);

  useEffect(() => {
    if (nodeRole !== "primary") return;
    let alive = true;
    void fetch("/api/wincc-os?scan=1", { cache: "no-store" })
      .then(async (res) => ({ ok: res.ok, j: await res.json() }))
      .then(({ ok, j }) => {
        if (!alive) return;
        if (!ok || !j?.ok) {
          if (j?.error) setScanError(String(j.error));
          return;
        }
        applyOsPayload(j);
      })
      .catch(() => {
        if (alive) setScanError("بررسی وضعیت پوشهٔ OS ناموفق بود");
      });
    return () => {
      alive = false;
    };
  }, [applyOsPayload, nodeRole]);

  async function saveAndConnect() {
    if (!folderPath.trim()) {
      toast("مسیر پوشهٔ اشتراکی OS را وارد کنید", "error");
      return;
    }
    setBusyOs(true);
    setScanError("");
    try {
      const res = await fetch("/api/wincc-os", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "saveConfig",
          osLabel,
          folderPath: folderPath.trim(),
          username: username.trim(),
          password,
          clearPassword,
          autoPollEnabled,
          autoPollMinutes,
          staleWarnMinutes,
          tzMode,
          samplingMode,
        }),
      });
      const j = await res.json();
      if (!res.ok || !j?.ok) {
        toast(j?.error || "ذخیره و اتصال به پوشهٔ OS ناموفق بود", "error");
        return;
      }
      applyOsPayload(j);
      setPassword("");
      setClearPassword(false);
      window.dispatchEvent(new Event("ps-wincc-os-config-changed"));
      if (j.connected) {
        toast(`اتصال به پوشهٔ OS برقرار شد (${(j.files as OsFileItem[])?.length ?? 0} فایل یافت شد)`, "ok");
      } else {
        toast(j.error || "پوشه در دسترس نیست", "error");
      }
    } catch {
      toast("خطا در اتصال به پوشهٔ OS", "error");
    } finally {
      setBusyOs(false);
    }
  }

  async function discoverOsShares() {
    setBusyOs(true);
    try {
      const res = await fetch("/api/wincc-os", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "discoverShares" }),
      });
      const j = await res.json();
      if (res.ok && j?.ok && Array.isArray(j.candidates)) {
        setShareCandidates(j.candidates);
        if (j.candidates.length === 0) toast("پوشه یا درایو اشتراکی آماده پیدا نشد؛ مسیر شبکه را دستی وارد کنید یا از دکمهٔ انتخاب پوشه استفاده کنید");
        else toast(`${j.candidates.length} مسیر/درایو یافت شد؛ روی یکی کلیک کنید`, "ok");
      }
    } catch {
      toast("خطا در جست‌وجوی پوشه‌های شبکه", "error");
    } finally {
      setBusyOs(false);
    }
  }

  async function browseOsFolder() {
    setBusyOs(true);
    try {
      const res = await fetch("/api/wincc-os", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "browseFolder", folderPath }),
      });
      const j = await res.json();
      if (!res.ok || !j?.ok) {
        toast(j?.error || "باز کردن پنجرهٔ انتخاب پوشه ناموفق بود", "error");
        return;
      }
      if (!j.supported) {
        toast("انتخابگر پنجرهٔ پوشه فقط روی سرور ویندوز فعال است؛ مسیر را وارد کنید");
        return;
      }
      if (!j.cancelled && j.path) {
        setFolderPath(String(j.path));
        toast(`پوشه انتخاب شد: ${j.path} — اکنون «ذخیره و اتصال» را بزنید`, "ok");
      }
    } catch {
      toast("خطا در انتخاب پوشه", "error");
    } finally {
      setBusyOs(false);
    }
  }

  async function disconnectFolder() {
    setBusyOs(true);
    try {
      const res = await fetch("/api/wincc-os", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "disconnect" }),
      });
      const j = await res.json();
      if (res.ok && j?.ok) {
        setConfig(j.config);
        setFolderPath("");
        setUsername("");
        setPassword("");
        setConnected(false);
        setFiles([]);
        setScanError("");
        setSelectedOsPreview(null);
        window.dispatchEvent(new Event("ps-wincc-os-config-changed"));
        toast("اتصال پوشهٔ اشتراکی OS قطع شد", "ok");
      }
    } finally {
      setBusyOs(false);
    }
  }

  async function previewFromOs(fileName: string) {
    setActiveFileBusy(fileName);
    try {
      const res = await fetch("/api/wincc-os", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "previewFile", fileName, tzMode, samplingMode }),
      });
      const j = await res.json();
      if (!res.ok || !j?.ok) {
        toast(j?.error || "خواندن فایل از پوشهٔ OS ناموفق بود", "error");
        return;
      }
      if (Array.isArray(j.targetOptions)) setTargetOptions(j.targetOptions);
      previewSeqRef.current += 1;
      setSelectedOsPreview({
        key: `${fileName}-${previewSeqRef.current}`,
        fileName,
        preview: j.preview,
      });
      toast(`فایل «${fileName}» از پوشهٔ OS بارگذاری شد؛ پایین جدول ۲۴ ساعته را ببینید`, "ok");
    } catch {
      toast("خطا در ارتباط هنگام خواندن فایل از پوشهٔ OS", "error");
    } finally {
      setActiveFileBusy("");
    }
  }

  async function quickImportFromOs(fileName: string) {
    setActiveFileBusy(fileName);
    try {
      const res = await fetch("/api/wincc-os", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "importFile", fileName, tzMode, samplingMode }),
      });
      const j = await res.json();
      if (!res.ok || !j?.ok) {
        toast(j?.error || "ثبت مستقیم فایل ناموفق بود", "error");
        return;
      }
      if (j.config) setConfig(j.config);
      if (Array.isArray(j.files)) setFiles(j.files);
      toast(j.message || `فایل ${fileName} با موفقیت ثبت شد`, "ok");
      await refresh();
    } catch {
      toast("خطا در ارتباط هنگام ثبت فایل از OS", "error");
    } finally {
      setActiveFileBusy("");
    }
  }

  async function importAllNewFromOs() {
    setBusyOs(true);
    try {
      const res = await fetch("/api/wincc-os", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "importNew", tzMode, samplingMode }),
      });
      const j = await res.json();
      if (!res.ok || !j?.ok) {
        toast(j?.error || "دریافت فایل‌های جدید ناموفق بود", "error");
        return;
      }
      if (j.config) setConfig(j.config);
      if (Array.isArray(j.files)) setFiles(j.files);
      toast(j.message || "فایل‌های جدید وارد شدند", j.errors?.length ? "error" : "ok");
      if (j.importedFilesCount > 0) await refresh();
    } catch {
      toast("خطا در دریافت فایل‌های جدید از OS", "error");
    } finally {
      setBusyOs(false);
    }
  }

  async function runAutoPollNow() {
    setBusyOs(true);
    try {
      const res = await fetch("/api/wincc-os", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "autoPoll", tzMode, samplingMode }),
      });
      const j = await res.json();
      if (!res.ok || !j?.ok) {
        toast(j?.error || "اجرای پایش خودکار ناموفق بود", "error");
        return;
      }
      if (j.config) setConfig(j.config);
      if (Array.isArray(j.files)) setFiles(j.files);
      toast(j.message || "پایش خودکار انجام شد", j.errors?.length ? "error" : "ok");
      if ((j.importedFilesCount ?? 0) > 0) await refresh();
    } catch {
      toast("خطا در اجرای پایش خودکار پوشهٔ OS", "error");
    } finally {
      setBusyOs(false);
    }
  }

  const newFilesCount = files.filter((f) => !f.alreadyImported).length;
  const statusChip = connected
    ? { cls: "live", text: `متصل به پوشهٔ OS (${files.length} فایل)` }
    : config?.lastStatus === "error"
      ? { cls: "danger", text: "خطا در دسترسی به پوشهٔ OS" }
      : { cls: "muted", text: "پوشهٔ OS تنظیم نشده" };

  return (
    <div className="grid">
      <Panel
        title="اتصال به سیستم OS / WinCC (فقط خواندن یک پوشهٔ اشتراکی)"
        icon="database"
        hint="فقط خواندن فایل‌های خروجی WinCC از یک پوشهٔ اشتراکی در سیستم ۱ (اصلی) — بدون شبکه‌شدن یا همگام‌سازی کامل با سیستم OS"
        actions={
          <span className={`chip ${statusChip.cls}`}>
            <span className="dot" style={{ width: 7, height: 7, boxShadow: "none", background: connected ? "var(--green)" : config?.lastStatus === "error" ? "var(--red)" : "#64748b" }} />
            {statusChip.text}
          </span>
        }
      >
        {nodeRole === "secondary" ? (
          <div className="note warn-note">
            این دستگاه به عنوان <strong>سیستم دوم</strong> راه‌اندازی شده است. اتصال و خواندن پوشهٔ اشتراکی سیستم OS/WinCC فقط روی <strong>سیستم ۱ (اصلی)</strong> فعال است تا یکپارچگی داده‌ها حفظ شود؛ در صورت نیاز می‌توانید فایل دستی را در سیستم اصلی وارد کنید.
          </div>
        ) : (
          <div style={{ display: "grid", gap: 12 }}>
            <div className="note">
              در رایانهٔ <strong>WinCC / OS</strong> فقط <strong>یک پوشه</strong> (مثلاً <code>C:\WinCC_Export</code>) را به‌صورت <strong>فقط‌خواندنی (Read-Only Share)</strong> اشتراک بگذارید و خروجی‌های Trend/CSV/ZIP را داخل همان پوشه بریزید.
              سیستم ۱ هیچ اتصال شبکهٔ کامل یا دسترسی به بقیهٔ سیستم OS برقرار نمی‌کند و فقط فایل‌های خروجی درون همین یک پوشه را می‌خواند.
            </div>

            <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
              <div className="field">
                <label htmlFor="os-folder-path">مسیر پوشهٔ اشتراکی در OS / شبکه</label>
                <div className="row" style={{ gap: 6 }}>
                  <input
                    id="os-folder-path"
                    className="input mono"
                    dir="ltr"
                    style={{ flex: 1 }}
                    placeholder="\\192.168.1.50\WinCC_Export  یا  Z:\WinCC_Export"
                    value={folderPath}
                    onChange={(e) => setFolderPath(e.target.value)}
                  />
                  <button type="button" className="btn tiny" disabled={busyOs} onClick={() => void browseOsFolder()} title="باز کردن پنجرهٔ انتخاب پوشه در ویندوز">
                    انتخاب پوشه
                  </button>
                  <button type="button" className="btn tiny" disabled={busyOs} onClick={() => void discoverOsShares()} title="شناسایی خودکار درایوها و اشتراک‌های شبکه">
                    یافتن خودکار
                  </button>
                </div>
                {shareCandidates.length > 0 && (
                  <div className="row" style={{ gap: 4, flexWrap: "wrap", marginTop: 6 }}>
                    {shareCandidates.map((c) => (
                      <button
                        key={c.path}
                        type="button"
                        className="btn tiny ghost"
                        onClick={() => setFolderPath(c.path)}
                        dir="ltr"
                        title={c.label}
                      >
                        {c.path}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="field">
                <label htmlFor="os-label">نام نمایشی سیستم OS</label>
                <input
                  id="os-label"
                  className="input"
                  value={osLabel}
                  onChange={(e) => setOsLabel(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="os-username">نام کاربری اشتراک ویندوز (اختیاری)</label>
                <input
                  id="os-username"
                  className="input mono"
                  dir="ltr"
                  placeholder="WinCCReader"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="os-password">
                  رمز اشتراک ویندوز {config?.hasPassword ? "(ذخیره شده — برای تغییر وارد کنید)" : "(اختیاری)"}
                </label>
                <input
                  id="os-password"
                  type="password"
                  className="input mono"
                  dir="ltr"
                  autoComplete="new-password"
                  placeholder={config?.hasPassword ? "••••••••" : "در صورت نیاز به رمز پوشه"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="os-autopoll-min">بازهٔ پایش خودکار (دقیقه)</label>
                <input
                  id="os-autopoll-min"
                  type="number"
                  min={1}
                  max={240}
                  className="input mono"
                  value={autoPollMinutes}
                  onChange={(e) => setAutoPollMinutes(Math.max(1, Math.min(240, Number(e.target.value) || 15)))}
                />
              </div>
              <div className="field">
                <label htmlFor="os-stale-min">آستانهٔ هشدار قطع داده (دقیقه)</label>
                <input
                  id="os-stale-min"
                  type="number"
                  min={15}
                  max={1440}
                  className="input mono"
                  value={staleWarnMinutes}
                  onChange={(e) => setStaleWarnMinutes(Math.max(15, Math.min(1440, Number(e.target.value) || 120)))}
                />
              </div>
              <div className="field">
                <label htmlFor="os-tz-mode">منطقهٔ زمانی فایل‌های OS</label>
                <select
                  id="os-tz-mode"
                  className="input"
                  value={tzMode}
                  onChange={(e) => setTzMode(e.target.value === "utc" ? "utc" : "tehran")}
                >
                  <option value="tehran">وقت محلی ایران (تهران)</option>
                  <option value="utc">UTC (تبدیل به ساعت تهران)</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="os-sampling-mode">حالت استخراج داده در پایش</label>
                <select
                  id="os-sampling-mode"
                  className="input"
                  value={samplingMode}
                  onChange={(e) => setSamplingMode(e.target.value === "shifts" ? "shifts" : e.target.value === "all" ? "all" : "hourly")}
                >
                  <option value="hourly">ساعتی ۲۴ ساعته (۱:۰۰ تا ۲۴:۰۰)</option>
                  <option value="shifts">فقط ۴ نوبت شیفت</option>
                  <option value="all">همهٔ نقاط ثبت‌شده</option>
                </select>
              </div>
            </div>

            <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <label className="row tiny" style={{ gap: 8, alignItems: "center", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={autoPollEnabled}
                  onChange={(e) => setAutoPollEnabled(e.target.checked)}
                />
                <span>پایش و به‌روزرسانی خودکار خروجی‌های WinCC از پوشهٔ OS در پس‌زمینه</span>
              </label>
              <div className="row" style={{ gap: 4 }}>
                {[1, 5, 15].map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`btn tiny ${autoPollEnabled && autoPollMinutes === m ? "primary" : "ghost"}`}
                    onClick={() => { setAutoPollEnabled(true); setAutoPollMinutes(m); }}
                  >
                    هر {m} دقیقه
                  </button>
                ))}
              </div>
            </div>

            {config && (config.lastPollAt || config.lastSuccessImportAt || config.importedCount > 0) && (
              <div className="row tiny" style={{ gap: 6, flexWrap: "wrap" }}>
                {config.lastPollAt && <span className="chip muted">آخرین پایش: {config.lastPollAt}</span>}
                {config.lastSuccessImportAt && <span className="chip live">آخرین ورود موفق: {config.lastSuccessImportAt}</span>}
                <span className="chip muted">فایل‌های ثبت‌شده از OS: {config.importedCount}</span>
              </div>
            )}

            {config?.staleStatus?.stale && (
              <div className="alert-item warning" role="alert">
                <Icon name="alert" size={16} />
                <span className="msg"><strong>هشدار تأخیر دادهٔ WinCC:</strong> {config.staleStatus.message}</span>
                {config.lastSuccessImportAt && (
                  <span className="chip muted">آخرین ورود موفق: {config.lastSuccessImportAt}</span>
                )}
              </div>
            )}

            <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <button type="button" className="btn primary" disabled={busyOs} onClick={() => void saveAndConnect()}>
                <Icon name="check" size={14} /> {busyOs ? "در حال بررسی..." : "ذخیره و اتصال به پوشهٔ OS"}
              </button>
              <button
                type="button"
                className="btn"
                disabled={busyOs || !config?.folderPath}
                onClick={() => void loadOsStatus(true)}
              >
                ↻ به‌روزرسانی فهرست فایل‌های پوشه
              </button>
              {connected && newFilesCount > 0 && (
                <button type="button" className="btn primary" disabled={busyOs} onClick={() => void importAllNewFromOs()}>
                  <Icon name="download" size={14} /> دریافت یکجای فایل‌های جدید ({newFilesCount})
                </button>
              )}
              {connected && config?.autoPollEnabled && (
                <button type="button" className="btn" disabled={busyOs} onClick={() => void runAutoPollNow()}>
                  اجرای پایش خودکار اکنون
                </button>
              )}
              {config?.folderPath && (
                <button type="button" className="btn danger" disabled={busyOs} onClick={() => void disconnectFolder()}>
                  قطع اتصال پوشه
                </button>
              )}
              {config?.hasPassword && (
                <label className="row tiny" style={{ gap: 5, alignItems: "center", cursor: "pointer" }}>
                  <input type="checkbox" checked={clearPassword} onChange={(e) => setClearPassword(e.target.checked)} />
                  <span>حذف رمز ذخیره‌شده</span>
                </label>
              )}
            </div>

            {scanError && (
              <div className="note warn-note">
                <strong>وضعیت اتصال:</strong> {scanError}
              </div>
            )}

            {connected && (
              <div>
                <div className="row" style={{ justifyContent: "space-between", alignItems: "center", marginBottom: 6, flexWrap: "wrap" }}>
                  <span className="tiny" style={{ fontWeight: 700 }}>
                    فایل‌های موجود در پوشهٔ اشتراکی (<code dir="ltr">{config?.folderPath}</code>):
                  </span>
                  {config?.lastCheckedAt && (
                    <span className="tiny muted">آخرین بررسی: {config.lastCheckedAt}</span>
                  )}
                </div>

                {files.length === 0 ? (
                  <div className="empty">پوشه متصل است، اما هنوز هیچ فایل <code>.csv / .zip / .xlsx / .txt</code> داخل آن وجود ندارد.</div>
                ) : (
                  <div className="table-wrap" style={{ maxHeight: 260 }}>
                    <table className="data">
                      <thead>
                        <tr>
                          <th>نام فایل در پوشهٔ OS</th>
                          <th>حجم</th>
                          <th>تاریخ فایل</th>
                          <th>وضعیت</th>
                          <th>عملیات</th>
                        </tr>
                      </thead>
                      <tbody>
                        {files.map((f) => {
                          const rowBusy = activeFileBusy === f.name;
                          return (
                            <tr key={f.name}>
                              <td className="mono tiny" dir="ltr"><b>{f.name}</b></td>
                              <td className="mono tiny">{formatBytes(f.size)}</td>
                              <td className="mono tiny" dir="ltr">{f.mtimeIso.replace("T", " ").slice(0, 19)}</td>
                              <td>
                                {f.alreadyImported ? (
                                  <span className="badge ok" title={f.importedAt ? `ثبت‌شده در ${f.importedAt}` : ""}>وارد شده</span>
                                ) : (
                                  <span className="badge warn">جدید</span>
                                )}
                              </td>
                              <td>
                                <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                                  <button
                                    type="button"
                                    className="btn tiny primary"
                                    disabled={busyOs || Boolean(activeFileBusy)}
                                    onClick={() => void previewFromOs(f.name)}
                                  >
                                    {rowBusy ? "در حال خواندن..." : "پیش‌نمایش ۲۴ ساعته و نگاشت"}
                                  </button>
                                  <button
                                    type="button"
                                    className="btn tiny"
                                    disabled={busyOs || Boolean(activeFileBusy)}
                                    onClick={() => void quickImportFromOs(f.name)}
                                  >
                                    دریافت و ثبت فوری
                                  </button>
                                </div>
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
          </div>
        )}
      </Panel>

      <WinccFilePanel initialTargetOptions={targetOptions} />

      <WinccImportPanel
        key={selectedOsPreview?.key ?? "manual"}
        initialOsPreview={selectedOsPreview ? { fileName: selectedOsPreview.fileName, preview: selectedOsPreview.preview } : null}
        initialTargetOptions={targetOptions}
        onClearOsPreview={() => setSelectedOsPreview(null)}
        onOsCommitted={() => void loadOsStatus(true)}
      />
    </div>
  );
}

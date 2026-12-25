"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { useApp } from "./context";
import { Icon } from "./ui";

type DiscoveredTag = {
  rawTag: string;
  count: number;
  hourlyCount: number;
  samples: string[];
  targetId: string;
  autoMatched: boolean;
  isDiagnostic?: boolean;
};

type PreviewPayload = {
  fileName: string;
  format: string;
  samplingMode: "hourly" | "shifts" | "all";
  totalDataRows: number;
  discoveredTags: DiscoveredTag[];
  hourlyCount: number;
  validRecordCount: number;
  warnings: string[];
  minDay: string | null;
  maxDay: string | null;
};

type OsFileItem = {
  name: string;
  ext: string;
  size: number;
  mtimeMs: number;
  alreadyImported: boolean;
  importedAt?: string;
};

export function targetIdOf(scope: "process" | "motor" | "total", tag = "", param = ""): string {
  if (scope === "total") return "total:TOTAL-FIT";
  if (scope === "process") return `process:${tag}`;
  return `motor:${tag}:${param}`;
}

export default function TagWinccLoader({
  scope,
  tag = "",
  param = "",
  label,
  onLoaded,
  onClose,
}: {
  scope: "process" | "motor" | "total";
  tag?: string;
  param?: string;
  label: string;
  onLoaded: (range: { minDay: string | null; maxDay: string | null; count: number }) => void;
  onClose?: () => void;
}) {
  const { toast, refresh } = useApp();
  const forcedTargetId = useMemo(() => targetIdOf(scope, tag, param), [scope, tag, param]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [tzMode, setTzMode] = useState<"tehran" | "utc">("tehran");
  const [samplingMode, setSamplingMode] = useState<"hourly" | "shifts" | "all">("hourly");
  const [autoCommitSingle, setAutoCommitSingle] = useState(true);
  const [busy, setBusy] = useState(false);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedOsFileName, setSelectedOsFileName] = useState<string>("");
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [mappings, setMappings] = useState<Record<string, string>>({});

  const [osOpen, setOsOpen] = useState(false);
  const [osLoading, setOsLoading] = useState(false);
  const [osConnected, setOsConnected] = useState(false);
  const [osFolderPath, setOsFolderPath] = useState("");
  const [osFiles, setOsFiles] = useState<OsFileItem[]>([]);
  const [osError, setOsError] = useState("");
  const [osSearch, setOsSearch] = useState("");

  const loadOsFiles = useCallback(async () => {
    setOsLoading(true);
    setOsError("");
    try {
      const res = await fetch("/api/wincc-os?scan=1", { cache: "no-store" });
      const j = await res.json().catch(() => null) as {
        ok?: boolean;
        connected?: boolean;
        error?: string;
        config?: { folderPath?: string };
        files?: OsFileItem[];
      } | null;
      if (!res.ok || !j?.ok) {
        setOsConnected(false);
        setOsError(j?.error || "دسترسی به پوشهٔ اشتراکی OS ممکن نشد");
        return;
      }
      setOsConnected(Boolean(j.connected));
      setOsFolderPath(j.config?.folderPath || "");
      setOsFiles(Array.isArray(j.files) ? j.files : []);
      if (!j.connected) {
        setOsError(j.error || "پوشهٔ اشتراکی OS در سیستم ۱ تنظیم یا متصل نیست");
      }
    } catch {
      setOsConnected(false);
      setOsError("خطا در خواندن فهرست فایل‌های پوشهٔ OS");
    } finally {
      setOsLoading(false);
    }
  }, []);

  const commitUploadedFile = useCallback(async (
    file: File,
    modeSampling: "hourly" | "shifts" | "all",
    overrideMap: Record<string, string>,
  ) => {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("mode", "commit");
      fd.append("tzMode", tzMode);
      fd.append("samplingMode", modeSampling);
      fd.append("forcedTargetId", forcedTargetId);
      fd.append("onlyForcedTarget", "true");
      fd.append("saveMappings", "false");
      if (Object.keys(overrideMap).length > 0) {
        fd.append("mappings", JSON.stringify(overrideMap));
      }
      const res = await fetch("/api/wincc-import", { method: "POST", body: fd });
      const j = await res.json().catch(() => null) as {
        ok?: boolean;
        error?: string;
        message?: string;
        result?: { hourlySaved?: number; inserted?: number; updated?: number };
      } | null;
      if (!res.ok || !j?.ok) {
        toast(j?.error || "ثبت فایل روی نمودار تگ ناموفق بود", "error");
        return false;
      }
      const savedCount = (j.result?.hourlySaved ?? 0) + (j.result?.inserted ?? 0) + (j.result?.updated ?? 0);
      toast(j.message || `داده‌های ${label} در نمودار بارگذاری شد`, "ok");
      await refresh();
      return savedCount;
    } catch {
      toast("خطا در ارسال فایل به سرور", "error");
      return false;
    } finally {
      setBusy(false);
    }
  }, [forcedTargetId, label, refresh, toast, tzMode]);

  const previewUploadedFile = useCallback(async (file: File, overrideSampling?: "hourly" | "shifts" | "all", overrideMap?: Record<string, string>) => {
    setBusy(true);
    setSelectedFile(file);
    setSelectedOsFileName("");
    const initialSampling = overrideSampling ?? samplingMode;
    const activeMap = overrideMap ?? mappings;
    const candidates: Array<"hourly" | "shifts" | "all"> = initialSampling === "hourly" && !overrideSampling ? ["hourly", "all"] : [initialSampling];
    try {
      for (let idx = 0; idx < candidates.length; idx += 1) {
        const activeSampling = candidates[idx];
        const fd = new FormData();
        fd.append("file", file);
        fd.append("mode", "preview");
        fd.append("tzMode", tzMode);
        fd.append("samplingMode", activeSampling);
        fd.append("forcedTargetId", forcedTargetId);
        fd.append("onlyForcedTarget", "true");
        if (Object.keys(activeMap).length > 0) {
          fd.append("mappings", JSON.stringify(activeMap));
        }
        const res = await fetch("/api/wincc-import", { method: "POST", body: fd });
        const j = await res.json().catch(() => null) as { ok?: boolean; error?: string; preview?: PreviewPayload } | null;
        if (!res.ok || !j?.ok || !j.preview) {
          toast(j?.error || "خواندن فایل خروجی WinCC ناموفق بود", "error");
          return;
        }
        if (j.preview.hourlyCount === 0 && j.preview.validRecordCount === 0 && j.preview.totalDataRows > 0 && idx + 1 < candidates.length) {
          setSamplingMode(candidates[idx + 1]);
          continue;
        }
        setPreview(j.preview);
        const matchedCount = j.preview.discoveredTags.filter((t) => t.targetId === forcedTargetId).length;
        const pointCount = Math.max(j.preview.hourlyCount, j.preview.validRecordCount);
        if (autoCommitSingle && matchedCount >= 1 && pointCount > 0) {
          const saved = await commitUploadedFile(file, activeSampling, activeMap);
          if (saved !== false) {
            onLoaded({ minDay: j.preview.minDay, maxDay: j.preview.maxDay, count: pointCount });
          }
        }
        return;
      }
    } catch {
      toast("خطا در تحلیل فایل انتخاب‌شده", "error");
    } finally {
      setBusy(false);
    }
  }, [autoCommitSingle, commitUploadedFile, forcedTargetId, mappings, onLoaded, samplingMode, toast, tzMode]);

  const commitOsFile = useCallback(async (
    fileName: string,
    modeSampling: "hourly" | "shifts" | "all",
    overrideMap: Record<string, string>,
  ) => {
    setBusy(true);
    try {
      const res = await fetch("/api/wincc-os", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "importFile",
          fileName,
          tzMode,
          samplingMode: modeSampling,
          forcedTargetId,
          onlyForcedTarget: true,
          saveMappings: false,
          mappings: overrideMap,
        }),
      });
      const j = await res.json().catch(() => null) as { ok?: boolean; error?: string; message?: string } | null;
      if (!res.ok || !j?.ok) {
        toast(j?.error || "بارگذاری فایل از پوشهٔ OS ناموفق بود", "error");
        return false;
      }
      toast(j.message || `فایل «${fileName}» برای ${label} ثبت شد`, "ok");
      await refresh();
      return true;
    } catch {
      toast("خطا در ثبت فایل از پوشهٔ OS", "error");
      return false;
    } finally {
      setBusy(false);
    }
  }, [forcedTargetId, label, refresh, toast, tzMode]);

  const previewOsFile = useCallback(async (fileName: string, overrideSampling?: "hourly" | "shifts" | "all", overrideMap?: Record<string, string>) => {
    setBusy(true);
    setSelectedFile(null);
    setSelectedOsFileName(fileName);
    const initialSampling = overrideSampling ?? samplingMode;
    const activeMap = overrideMap ?? mappings;
    const candidates: Array<"hourly" | "shifts" | "all"> = initialSampling === "hourly" && !overrideSampling ? ["hourly", "all"] : [initialSampling];
    try {
      for (let idx = 0; idx < candidates.length; idx += 1) {
        const activeSampling = candidates[idx];
        const res = await fetch("/api/wincc-os", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "previewFile",
            fileName,
            tzMode,
            samplingMode: activeSampling,
            forcedTargetId,
            onlyForcedTarget: true,
            mappings: activeMap,
          }),
        });
        const j = await res.json().catch(() => null) as { ok?: boolean; error?: string; preview?: PreviewPayload } | null;
        if (!res.ok || !j?.ok || !j.preview) {
          toast(j?.error || "خواندن فایل از پوشهٔ OS ناموفق بود", "error");
          return;
        }
        if (j.preview.hourlyCount === 0 && j.preview.validRecordCount === 0 && j.preview.totalDataRows > 0 && idx + 1 < candidates.length) {
          setSamplingMode(candidates[idx + 1]);
          continue;
        }
        setPreview(j.preview);
        const matchedCount = j.preview.discoveredTags.filter((t) => t.targetId === forcedTargetId).length;
        const pointCount = Math.max(j.preview.hourlyCount, j.preview.validRecordCount);
        if (autoCommitSingle && matchedCount >= 1 && pointCount > 0) {
          const ok = await commitOsFile(fileName, activeSampling, activeMap);
          if (ok) {
            onLoaded({ minDay: j.preview.minDay, maxDay: j.preview.maxDay, count: pointCount });
          }
        }
        return;
      }
    } catch {
      toast("خطا در خواندن فایل پوشهٔ OS", "error");
    } finally {
      setBusy(false);
    }
  }, [autoCommitSingle, commitOsFile, forcedTargetId, mappings, onLoaded, samplingMode, toast, tzMode]);

  async function applyManualCommit() {
    if (!preview) return;
    const pointCount = Math.max(preview.hourlyCount, preview.validRecordCount);
    if (selectedFile) {
      const res = await commitUploadedFile(selectedFile, samplingMode, mappings);
      if (res !== false) onLoaded({ minDay: preview.minDay, maxDay: preview.maxDay, count: pointCount });
    } else if (selectedOsFileName) {
      const ok = await commitOsFile(selectedOsFileName, samplingMode, mappings);
      if (ok) onLoaded({ minDay: preview.minDay, maxDay: preview.maxDay, count: pointCount });
    }
  }

  const nonDiagTags = preview?.discoveredTags.filter((t) => !t.isDiagnostic) ?? [];
  const filteredOsFiles = useMemo(() => {
    const q = osSearch.trim().toLowerCase();
    const score = (name: string) => {
      const low = name.toLowerCase();
      let s = 0;
      if (tag && low.includes(tag.toLowerCase())) s += 3;
      if (param && low.includes(param.toLowerCase())) s += 3;
      if (tag && low.includes(tag.replace("-", "").toLowerCase())) s += 2;
      return s;
    };
    return osFiles
      .filter((f) => !q || f.name.toLowerCase().includes(q))
      .slice()
      .sort((a, b) => score(b.name) - score(a.name) || b.mtimeMs - a.mtimeMs);
  }, [osFiles, osSearch, param, tag]);

  return (
    <div
      style={{
        border: "1px solid var(--accent)",
        borderRadius: 12,
        padding: 12,
        marginBottom: 12,
        background: "var(--panel-2)",
        display: "grid",
        gap: 10,
      }}
    >
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div>
          <strong style={{ fontSize: 13.5, color: "var(--accent)" }}>
            بارگذاری خروجی WinCC مستقیم در نمودار {label}
          </strong>
          <div className="tiny muted">
            فایل خروجی همین تگ را از کامپیوتر/پوشه انتخاب کنید یا مستقیم از پوشهٔ اشتراکی OS بردارید تا داده روی نمودار نمایش داده شود.
          </div>
        </div>
        {onClose && (
          <button type="button" className="btn tiny ghost" onClick={onClose}>بستن پنل انتخاب فایل</button>
        )}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,.tsv,.txt,.xlsx,.zip"
        style={{ display: "none" }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void previewUploadedFile(f);
        }}
      />

      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <button
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={() => fileInputRef.current?.click()}
        >
          <Icon name="upload" size={14} /> {busy ? "در حال پردازش…" : "باز کردن پوشه و انتخاب فایل (CSV / XLSX / ZIP)"}
        </button>

        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => {
            const next = !osOpen;
            setOsOpen(next);
            if (next) void loadOsFiles();
          }}
        >
          <Icon name="database" size={14} /> {osOpen ? "بستن فهرست پوشهٔ اشتراکی OS" : "انتخاب از پوشهٔ اشتراکی سیستم OS"}
        </button>

        <select
          className="input"
          style={{ width: 155 }}
          value={tzMode}
          onChange={(e) => setTzMode(e.target.value === "utc" ? "utc" : "tehran")}
          title="منطقهٔ زمانی فایل خروجی"
        >
          <option value="tehran">ساعت محلی ایران</option>
          <option value="utc">ساعت UTC فایل</option>
        </select>

        <select
          className="input"
          style={{ width: 165 }}
          value={samplingMode}
          onChange={(e) => {
            const next = e.target.value === "shifts" ? "shifts" : e.target.value === "all" ? "all" : "hourly";
            setSamplingMode(next);
            if (selectedFile) void previewUploadedFile(selectedFile, next);
            else if (selectedOsFileName) void previewOsFile(selectedOsFileName, next);
          }}
          title="روش خواندن نقاط زمانی"
        >
          <option value="hourly">ساعتی (۲۴ ساعت)</option>
          <option value="all">همهٔ نقاط فایل</option>
          <option value="shifts">فقط ۴ نوبت شیفت</option>
        </select>

        <label className="row tiny" style={{ gap: 5, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={autoCommitSingle}
            onChange={(e) => setAutoCommitSingle(e.target.checked)}
          />
          <span>نمایش خودکار در نمودار بلافاصله بعد از انتخاب فایل</span>
        </label>
      </div>

      {osOpen && (
        <div style={{ border: "1px solid var(--line)", borderRadius: 10, padding: 10, background: "var(--panel)", display: "grid", gap: 8 }}>
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
            <span className="tiny">
              <strong>پوشهٔ اشتراکی OS:</strong>{" "}
              {osFolderPath ? <code dir="ltr">{osFolderPath}</code> : "هنوز تنظیم نشده"}
            </span>
            <div className="row" style={{ gap: 6 }}>
              <input
                className="input"
                style={{ width: 170, padding: "4px 8px", fontSize: 12 }}
                placeholder="جست‌وجوی نام فایل…"
                value={osSearch}
                onChange={(e) => setOsSearch(e.target.value)}
              />
              <button type="button" className="btn tiny" disabled={osLoading} onClick={() => void loadOsFiles()}>
                {osLoading ? "در حال خواندن…" : "↻ تازه‌سازی"}
              </button>
            </div>
          </div>

          {osError && <div className="tiny" style={{ color: "var(--amber)" }}>{osError}</div>}

          {osConnected && filteredOsFiles.length === 0 && (
            <div className="tiny muted">فایلی در پوشهٔ اشتراکی OS یافت نشد.</div>
          )}

          {osConnected && filteredOsFiles.length > 0 && (
            <div style={{ maxHeight: 190, overflowY: "auto", display: "grid", gap: 4 }}>
              {filteredOsFiles.slice(0, 40).map((f) => (
                <div
                  key={f.name}
                  className="row"
                  style={{
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: "5px 8px",
                    borderRadius: 8,
                    background: "var(--panel-2)",
                    border: "1px solid var(--line)",
                    gap: 8,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                    <span className="mono tiny" dir="ltr" style={{ fontWeight: 700 }}>{f.name}</span>
                    <span className="tiny muted" dir="ltr">{(f.size / 1024).toFixed(1)} KB</span>
                    {f.alreadyImported && <span className="chip muted" style={{ fontSize: 10.5, padding: "1px 6px" }}>قبلاً ثبت‌شده</span>}
                  </div>
                  <button
                    type="button"
                    className="btn tiny primary"
                    disabled={busy}
                    onClick={() => void previewOsFile(f.name)}
                  >
                    انتخاب و نمایش در نمودار
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {preview && (
        <div style={{ border: "1px solid var(--line)", borderRadius: 10, padding: 10, background: "var(--panel)", display: "grid", gap: 8 }}>
          <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
            <span className="tiny">
              فایل: <b className="mono" dir="ltr">{preview.fileName}</b> ·{" "}
              نقاط ساعتی: <b>{preview.hourlyCount}</b> ·{" "}
              رکورد شیفت: <b>{preview.validRecordCount}</b>
              {preview.minDay && preview.maxDay ? ` · بازه: ${preview.minDay} تا ${preview.maxDay}` : ""}
            </span>
            <button
              type="button"
              className="btn tiny primary"
              disabled={busy || (preview.hourlyCount === 0 && preview.validRecordCount === 0)}
              onClick={() => void applyManualCommit()}
            >
              ثبت و نمایش در نمودار
            </button>
          </div>

          {nonDiagTags.length > 0 && nonDiagTags.some((t) => t.targetId !== forcedTargetId) && (
            <div style={{ display: "grid", gap: 4 }}>
              <div className="tiny muted">در این فایل چند ستون دیده شد؛ در صورت نیاز ستون مربوط به <b>{label}</b> را انتخاب کنید:</div>
              <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                {nonDiagTags.map((t) => {
                  const isBound = (mappings[t.rawTag] ?? t.targetId) === forcedTargetId;
                  return (
                    <button
                      key={t.rawTag}
                      type="button"
                      className={`btn tiny ${isBound ? "primary" : ""}`}
                      onClick={() => {
                        const nextMap = { ...mappings, [t.rawTag]: isBound ? "ignore" : forcedTargetId };
                        setMappings(nextMap);
                        if (selectedFile) void previewUploadedFile(selectedFile, samplingMode, nextMap);
                        else if (selectedOsFileName) void previewOsFile(selectedOsFileName, samplingMode, nextMap);
                      }}
                    >
                      {t.rawTag} ({t.count}) {isBound ? "✓ متصل به این تگ" : "← اتصال به این تگ"}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {preview.warnings.length > 0 && (
            <div className="tiny" style={{ color: "var(--amber)" }}>
              {preview.warnings.slice(0, 3).join(" | ")}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import { useApp } from "./context";
import { Icon, Panel } from "./ui";

type TargetOption = {
  id: string;
  label: string;
  group: "process" | "total" | "motor_current" | "motor_temp" | "motor_other";
  target: { scope: "process" | "motor" | "total" };
};

type PreviewInfo = {
  fileName: string;
  format: string;
  totalDataRows: number;
  validRecordCount: number;
  hourlyCount: number;
  minDay: string | null;
  maxDay: string | null;
  warnings: string[];
};

type RowState = {
  file: File | null;
  phase: "idle" | "previewing" | "previewed" | "committing" | "done" | "error";
  preview?: PreviewInfo;
  message?: string;
};

const GROUP_LABELS: Record<TargetOption["group"], string> = {
  process: "مقادیر فرآیندی",
  total: "توتال",
  motor_current: "جریان موتورها",
  motor_temp: "دمای موتورها",
  motor_other: "سایر پارامترهای موتور",
};

const GROUP_ORDER: TargetOption["group"][] = ["process", "total", "motor_current", "motor_temp", "motor_other"];

export default function WinccFilePanel() {
  const { toast, refresh } = useApp();
  const [options, setOptions] = useState<TargetOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [rows, setRows] = useState<Record<string, RowState>>({});

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const response = await fetch("/api/wincc-import", { cache: "no-store", signal: AbortSignal.timeout(30000) });
        const data = await response.json().catch(() => ({}));
        if (!alive) return;
        if (!response.ok || data.ok !== true) throw new Error(data.error || "فهرست پارامترها دریافت نشد");
        setOptions(Array.isArray(data.targetOptions) ? data.targetOptions : []);
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : "خطا در دریافت فهرست پارامترها");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, []);

  const visible = useMemo(() => {
    const q = filter.trim();
    return q ? options.filter((o) => o.label.includes(q) || o.id.includes(q)) : options;
  }, [options, filter]);

  async function upload(option: TargetOption, file: File, mode: "preview" | "commit"): Promise<{ preview?: PreviewInfo; message?: string }> {
    const form = new FormData();
    form.append("file", file);
    form.append("mode", mode);
    form.append("tzMode", "tehran");
    form.append("samplingMode", "hourly");
    form.append("forcedTargetId", option.id);
    form.append("onlyForcedTarget", "true");
    form.append("saveMappings", "false");
    form.append("mappings", "{}");
    const response = await fetch("/api/wincc-import", { method: "POST", body: form, signal: AbortSignal.timeout(180000) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok !== true) throw new Error(data.error || (mode === "preview" ? "خطا در بررسی فایل" : "خطا در ثبت فایل"));
    return { preview: data.preview as PreviewInfo | undefined, message: typeof data.message === "string" ? data.message : undefined };
  }

  async function onPickFile(option: TargetOption, file: File | null) {
    if (!file) return;
    setRows((prev) => ({ ...prev, [option.id]: { file, phase: "previewing" } }));
    try {
      const { preview } = await upload(option, file, "preview");
      setRows((prev) => ({ ...prev, [option.id]: { file, phase: "previewed", preview } }));
    } catch (err) {
      const message = err instanceof Error ? err.message : "خطا در بررسی فایل";
      setRows((prev) => ({ ...prev, [option.id]: { file, phase: "error", message } }));
      toast(message, "error");
    }
  }

  async function onCommit(option: TargetOption) {
    const row = rows[option.id];
    if (!row?.file) return;
    setRows((prev) => ({ ...prev, [option.id]: { ...row, phase: "committing" } }));
    try {
      const { message } = await upload(option, row.file, "commit");
      setRows((prev) => ({ ...prev, [option.id]: { ...row, phase: "done", message: message || "ثبت شد" } }));
      toast(message || "مقادیر فایل WinCC ثبت شد");
      void refresh();
    } catch (err) {
      const messageText = err instanceof Error ? err.message : "خطا در ثبت فایل";
      setRows((prev) => ({ ...prev, [option.id]: { ...row, phase: "error", message: messageText } }));
      toast(messageText, "error");
    }
  }

  return (
    <Panel title="فایل WinCC" icon="upload" hint="برای هر پارامتر، فایل خروجی همان تگ را انتخاب کنید؛ مقادیر ساعتیِ هر تاریخ فایل طبق زمان‌بندی سامانه ثبت می‌شود">
      <div className="note" style={{ marginBottom: 8 }}>
        اتصال شبکه‌ای به WinCC انجام نمی‌شود. برای هر پارامتر فرآیندی، جریان و دمای هر ۸ موتور و بقیهٔ پارامترها، فایل Excel/CSV خروجی همان تگ را از سطر خودش انتخاب کنید؛ ابتدا پیش‌نمایش (بازهٔ تاریخ و تعداد دادهٔ ساعتی) نشان داده می‌شود و با «ثبت در سامانه» مقادیر هر ساعت در تاریخ خودش وارد می‌شود. اگر اپراتور در ساعتِ غیررأس عددی ثبت کرده باشد، آن عدد حفظ می‌شود و مقدار فایل در ساعت رأس قرار می‌گیرد.
      </div>
      <div className="row" style={{ marginBottom: 8 }}>
        <input className="input" style={{ maxWidth: 320 }} value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="جستجوی پارامتر یا موتور…" />
        <span className="chip muted">{visible.length} پارامتر</span>
      </div>
      {loading && <div className="tiny muted">در حال خواندن فهرست پارامترها…</div>}
      {error && <div className="note warn-note" role="alert">{error}</div>}
      {!loading && !options.length && !error && <div className="empty">فهرست پارامترها خالی است.</div>}
      {GROUP_ORDER.map((group) => {
        const items = visible.filter((o) => o.group === group);
        if (!items.length) return null;
        return (
          <div key={group} style={{ marginBottom: 14 }}>
            <h4 style={{ margin: "10px 0 6px" }}>{GROUP_LABELS[group]}</h4>
            {items.map((option) => {
              const row = rows[option.id];
              const busy = row?.phase === "previewing" || row?.phase === "committing";
              return (
                <div key={option.id} className="row" style={{ alignItems: "flex-start", gap: 8, padding: "6px 0", borderBottom: "1px solid var(--border)" }}>
                  <div style={{ flex: "1 1 260px", minWidth: 220 }}>
                    <div>{option.label}</div>
                    <div className="tiny muted mono">{option.id}</div>
                    {row?.preview && (
                      <div className="tiny" role="status" style={{ marginTop: 4 }}>
                        پیش‌نمایش: {row.preview.hourlyCount} دادهٔ ساعتی از {row.preview.minDay ?? "—"} تا {row.preview.maxDay ?? "—"}
                        {row.preview.warnings?.length ? ` · ${row.preview.warnings.length} هشدار` : ""}
                      </div>
                    )}
                    {row?.phase === "done" && row.message && <div className="tiny" role="status" style={{ marginTop: 4 }}>{row.message}</div>}
                    {row?.phase === "error" && row.message && <div className="tiny" role="alert" style={{ marginTop: 4, color: "var(--red)" }}>{row.message}</div>}
                    {row?.preview?.warnings?.slice(0, 3).map((w, i) => <div key={i} className="tiny muted" style={{ marginTop: 2 }}>هشدار: {w}</div>)}
                  </div>
                  <label className="btn tiny" style={{ cursor: busy ? "wait" : "pointer" }}>
                    <Icon name="upload" size={13} /> {row?.file ? "تغییر فایل" : "انتخاب فایل"}
                    <input
                      type="file"
                      accept=".xlsx,.csv,.tsv,.txt,.zip"
                      style={{ display: "none" }}
                      disabled={busy}
                      onChange={(e) => { void onPickFile(option, e.target.files?.[0] ?? null); e.target.value = ""; }}
                    />
                  </label>
                  {row?.file && <span className="tiny muted" style={{ maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.file.name}</span>}
                  <button
                    type="button"
                    className="btn tiny primary"
                    disabled={!row?.file || row.phase !== "previewed"}
                    onClick={() => void onCommit(option)}
                  >
                    {row?.phase === "committing" ? "در حال ثبت…" : "ثبت در سامانه"}
                  </button>
                </div>
              );
            })}
          </div>
        );
      })}
    </Panel>
  );
}

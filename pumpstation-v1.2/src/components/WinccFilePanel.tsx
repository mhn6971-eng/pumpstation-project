"use client";

import { useEffect, useMemo, useState } from "react";
import { useApp } from "./context";
import { Icon, Panel } from "./ui";

type TargetOptionLike = { id: string; label: string; group: string };

type PreviewInfo = {
  fileName: string;
  format: string;
  totalDataRows: number;
  validRecordCount: number;
  hourlyCount: number;
  minDay: string | null;
  maxDay: string | null;
  warnings: string[];
  discoveredTags?: Array<{ rawTag: string; count: number; hourlyCount: number; targetId: string }>;
};

type Phase = "idle" | "previewing" | "previewed" | "committing" | "done" | "error";

type TagForm = {
  motorTag: string;
  targetId: string;
  file: File | null;
  phase: Phase;
  preview?: PreviewInfo;
  previewFor?: string;
  message?: string;
};

const emptyForm = (motorTag = "", targetId = ""): TagForm => ({ motorTag, targetId, file: null, phase: "idle" });

function motorTagOf(id: string) {
  return id.startsWith("motor:") ? (id.split(":")[1] ?? "") : "";
}

function paramLabel(option: TargetOptionLike) {
  const parts = option.label.split("—");
  return parts.length > 1 ? parts.slice(1).join("—").trim() : option.label;
}

function motorLabel(options: TargetOptionLike[], tag: string) {
  const hit = options.find((o) => motorTagOf(o.id) === tag);
  if (!hit) return tag;
  return hit.label.split("—")[0].trim() || tag;
}

export default function WinccFilePanel({ initialTargetOptions }: { initialTargetOptions?: TargetOptionLike[] }) {
  const { toast, refresh } = useApp();
  const [fetchedOptions, setFetchedOptions] = useState<TargetOptionLike[]>([]);
  const [loading, setLoading] = useState(!initialTargetOptions?.length);
  const [error, setError] = useState("");
  const [proc, setProc] = useState<TagForm>(() => emptyForm());
  const [mot, setMot] = useState<TagForm>(() => emptyForm());

  useEffect(() => {
    if (initialTargetOptions?.length) return;
    let alive = true;
    (async () => {
      try {
        const response = await fetch("/api/wincc-import", { cache: "no-store", signal: AbortSignal.timeout(30000) });
        const data = await response.json().catch(() => ({}));
        if (!alive) return;
        if (!response.ok || data.ok !== true) throw new Error(data.error || "فهرست پارامترها دریافت نشد");
        setFetchedOptions(Array.isArray(data.targetOptions) ? data.targetOptions : []);
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : "خطا در دریافت فهرست پارامترها");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [initialTargetOptions]);

  const options = initialTargetOptions?.length ? initialTargetOptions : fetchedOptions;

  const processOptions = useMemo(
    () => options.filter((o) => o.group === "process" || o.group === "total"),
    [options],
  );

  const motorTags = useMemo(() => {
    const seen: string[] = [];
    for (const o of options) {
      const tag = motorTagOf(o.id);
      if (tag && !seen.includes(tag)) seen.push(tag);
    }
    return seen;
  }, [options]);

  const motorParams = useMemo(() => {
    const mine = mot.motorTag ? options.filter((o) => motorTagOf(o.id) === mot.motorTag) : [];
    return {
      current: mine.filter((o) => o.group === "motor_current"),
      temp: mine.filter((o) => o.group === "motor_temp"),
      other: mine.filter((o) => o.group !== "motor_current" && o.group !== "motor_temp"),
    };
  }, [options, mot.motorTag]);

  async function upload(targetId: string, file: File, mode: "preview" | "commit"): Promise<{ preview?: PreviewInfo; message?: string }> {
    const form = new FormData();
    form.append("file", file);
    form.append("mode", mode);
    form.append("tzMode", "tehran");
    form.append("samplingMode", "hourly");
    form.append("forcedTargetId", targetId);
    form.append("onlyForcedTarget", "true");
    form.append("saveMappings", "false");
    form.append("mappings", "{}");
    const response = await fetch("/api/wincc-import", { method: "POST", body: form, signal: AbortSignal.timeout(180000) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok !== true) throw new Error(data.error || (mode === "preview" ? "خطا در بررسی فایل" : "خطا در ثبت فایل"));
    return { preview: data.preview as PreviewInfo | undefined, message: typeof data.message === "string" ? data.message : undefined };
  }

  // Changing the tag ALWAYS clears the chosen file and preview, so a file can
  // never be registered under a different tag than the one it was picked for.
  function pickProcessTarget(targetId: string) {
    setProc(emptyForm("", targetId));
  }
  function pickMotorTag(motorTag: string) {
    setMot(emptyForm(motorTag, ""));
  }
  function pickMotorParam(targetId: string) {
    setMot((prev) => emptyForm(prev.motorTag, targetId));
  }

  async function onPickFile(which: "proc" | "mot", file: File | null) {
    if (!file) return;
    const form = which === "proc" ? proc : mot;
    const setForm = which === "proc" ? setProc : setMot;
    if (!form.targetId) return;
    setForm((prev) => ({ ...prev, file, phase: "previewing", preview: undefined, previewFor: undefined, message: undefined }));
    try {
      const { preview } = await upload(form.targetId, file, "preview");
      setForm((prev) => (prev.file === file && prev.targetId ? { ...prev, phase: "previewed", preview, previewFor: prev.targetId } : prev));
    } catch (err) {
      const message = err instanceof Error ? err.message : "خطا در بررسی فایل";
      setForm((prev) => (prev.file === file ? { ...prev, phase: "error", message } : prev));
      toast(message, "error");
    }
  }

  async function onCommit(which: "proc" | "mot") {
    const form = which === "proc" ? proc : mot;
    const setForm = which === "proc" ? setProc : setMot;
    if (!form.file || !form.targetId || form.phase !== "previewed" || form.previewFor !== form.targetId) return;
    const file = form.file;
    const targetId = form.targetId;
    setForm((prev) => ({ ...prev, phase: "committing" }));
    try {
      const { message } = await upload(targetId, file, "commit");
      setForm((prev) => (prev.file === file ? { ...prev, phase: "done", message: message || "ثبت شد" } : prev));
      toast(message || "مقادیر فایل WinCC ثبت شد");
      void refresh();
    } catch (err) {
      const messageText = err instanceof Error ? err.message : "خطا در ثبت فایل";
      setForm((prev) => (prev.file === file ? { ...prev, phase: "error", message: messageText } : prev));
      toast(messageText, "error");
    }
  }

  function renderFileRow(which: "proc" | "mot", form: TagForm) {
    const busy = form.phase === "previewing" || form.phase === "committing";
    const seriesCount = form.preview?.discoveredTags?.length ?? 0;
    return (
      <div>
        <div className="row" style={{ alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <label className="btn tiny" style={{ cursor: busy || !form.targetId ? "not-allowed" : "pointer", opacity: form.targetId ? 1 : 0.5 }}>
            <Icon name="upload" size={13} /> {form.file ? "تغییر فایل" : "انتخاب فایل"}
            <input
              key={form.targetId || "none"}
              type="file"
              accept=".xlsx,.xls,.csv,.tsv,.txt,.zip"
              style={{ display: "none" }}
              disabled={busy || !form.targetId}
              onChange={(e) => { void onPickFile(which, e.target.files?.[0] ?? null); e.target.value = ""; }}
            />
          </label>
          {form.file && <span className="tiny muted" style={{ maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{form.file.name}</span>}
          <button
            type="button"
            className="btn tiny primary"
            disabled={!form.file || form.phase !== "previewed" || form.previewFor !== form.targetId}
            onClick={() => void onCommit(which)}
          >
            {form.phase === "committing" ? "در حال ثبت…" : "ثبت مقادیر در سامانه"}
          </button>
          {form.phase === "previewing" && <span className="tiny muted">در حال خواندن فایل…</span>}
        </div>
        {form.preview && (
          <div className="tiny" role="status" style={{ marginTop: 6 }}>
            پیش‌نمایش: {form.preview.hourlyCount} دادهٔ ساعتی (هر ساعت یک عدد) از {form.preview.minDay ?? "—"} تا {form.preview.maxDay ?? "—"} (شمسی)
            {seriesCount > 1 ? ` · فایل ${seriesCount} سری دارد؛ فقط سریِ تگ انتخاب‌شده خوانده می‌شود` : ""}
          </div>
        )}
        {form.phase === "done" && form.message && <div className="tiny" role="status" style={{ marginTop: 4 }}>{form.message}</div>}
        {form.phase === "error" && form.message && <div className="tiny" role="alert" style={{ marginTop: 4, color: "var(--red)" }}>{form.message}</div>}
        {form.preview?.warnings?.slice(0, 3).map((w, i) => <div key={i} className="tiny muted" style={{ marginTop: 2 }}>هشدار: {w}</div>)}
      </div>
    );
  }

  return (
    <Panel title="افزودن از فایل برای هر تگ" icon="upload" hint="برای هر پارامتر، تگ را انتخاب کنید و فایل خروجی همان تگ را بارگذاری کنید؛ فایل در برنامه ذخیره نمی‌شود و فقط اعداد ساعتی خوانده می‌شوند">
      <div className="note" style={{ marginBottom: 10 }}>
        تگ را انتخاب کنید، بعد فایل همان تگ را انتخاب کنید. با تغییر تگ، فایل انتخاب‌شده پاک می‌شود تا مقادیر هیچ‌وقت در تگ اشتباه ثبت نشود. فایل شما در برنامه نمی‌ماند و حجم برنامه را زیاد نمی‌کند؛ فقط هر ساعت یک عدد (۲۴ عدد در روز) در تاریخ خودش خوانده و ثبت می‌شود. تاریخ میلادی فایل خودکار به شمسی تبدیل می‌شود.
      </div>
      {loading && <div className="tiny muted">در حال خواندن فهرست تگ‌ها…</div>}
      {error && <div className="note warn-note" role="alert">{error}</div>}
      {!loading && !options.length && !error && <div className="empty">فهرست تگ‌ها خالی است.</div>}

      <h4 style={{ margin: "12px 0 6px" }}>مقادیر فرایندی</h4>
      <div className="row" style={{ marginBottom: 8, alignItems: "flex-end" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, flex: "1 1 320px", maxWidth: 460 }}>
          <span className="tiny muted">پارامتر فرایندی</span>
          <select
            className="input"
            value={proc.targetId}
            disabled={proc.phase === "previewing" || proc.phase === "committing"}
            onChange={(e) => pickProcessTarget(e.target.value)}
          >
            <option value="">— انتخاب پارامتر فرایندی —</option>
            {processOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </label>
        {proc.targetId && <span className="chip muted mono" dir="ltr">{proc.targetId}</span>}
      </div>
      {renderFileRow("proc", proc)}

      <h4 style={{ margin: "18px 0 6px" }}>موتورها</h4>
      <div className="row" style={{ marginBottom: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, flex: "1 1 220px", maxWidth: 300 }}>
          <span className="tiny muted">موتور</span>
          <select
            className="input"
            value={mot.motorTag}
            disabled={mot.phase === "previewing" || mot.phase === "committing"}
            onChange={(e) => pickMotorTag(e.target.value)}
          >
            <option value="">— انتخاب موتور —</option>
            {motorTags.map((tag) => <option key={tag} value={tag}>{motorLabel(options, tag)}</option>)}
          </select>
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, flex: "1 1 260px", maxWidth: 380 }}>
          <span className="tiny muted">پارامتر موتور (جریان، دما و سایر)</span>
          <select
            className="input"
            value={mot.targetId}
            disabled={!mot.motorTag || mot.phase === "previewing" || mot.phase === "committing"}
            onChange={(e) => pickMotorParam(e.target.value)}
          >
            <option value="">— انتخاب پارامتر —</option>
            {motorParams.current.length > 0 && (
              <optgroup label="جریان">
                {motorParams.current.map((o) => <option key={o.id} value={o.id}>{paramLabel(o)}</option>)}
              </optgroup>
            )}
            {motorParams.temp.length > 0 && (
              <optgroup label="دما">
                {motorParams.temp.map((o) => <option key={o.id} value={o.id}>{paramLabel(o)}</option>)}
              </optgroup>
            )}
            {motorParams.other.length > 0 && (
              <optgroup label="سایر پارامترها (یاتاقان و لرزش)">
                {motorParams.other.map((o) => <option key={o.id} value={o.id}>{paramLabel(o)}</option>)}
              </optgroup>
            )}
          </select>
        </label>
        {mot.targetId && <span className="chip muted mono" dir="ltr">{mot.targetId}</span>}
      </div>
      {renderFileRow("mot", mot)}
    </Panel>
  );
}

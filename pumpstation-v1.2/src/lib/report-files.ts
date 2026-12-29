import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readdir, lstat, readFile, rename, rm } from "node:fs/promises";
import type { Dirent } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { renderChannelReport } from "@/lib/channel-report";
import { renderHtmlToPdf } from "@/lib/channel-pdf";
import { LEGACY_REPORTS_DIRS, PM_REPORTS_DIR, PROCESS_REPORTS_DIR, REPORTS_DIR, jalaliDateFolder } from "@/lib/storage-layout";
import { db } from "@/db";
import { reports } from "@/db/schema";

type SavedReport = typeof reports.$inferSelect;
/** پوشهٔ ریشهٔ گزارش‌های رسمی؛ روی هر دو سیستم یکسان است (Reports\<تاریخ>\<گزارش>). */
export { REPORTS_DIR };
export type ReportFolderIndex = { reportId: number; folderName: string; relativePath: string; pdfReady?: boolean };
type FolderEntry = ReportFolderIndex & { folder: string; root: string; pdfReady: boolean };

const HTML_NAME = "گزارش.html";
const PDF_NAME = "گزارش.pdf";
const META_NAME = "مشخصات.json";
const DATE_FOLDER_RE = /^\d{4}-\d{1,2}-\d{1,2}$/;

function motorNumber(payload: Record<string, unknown>) {
  const raw = String(payload.tag ?? payload.pumpTag ?? "");
  const match = /(?:M|P)-(\d{1,2})/i.exec(raw);
  return match ? match[1].padStart(2, "0") : "تجهیز";
}
function reportPrefix(report: SavedReport) {
  const payload = report.payload as Record<string, unknown>;
  const motor = motorNumber(payload);
  if (report.kind === "daily") return "گزارش پایش ایستگاه پمپاژ زیرزمینی";
  if (report.kind === "aux") return "گزارش پایش تجهیزات جانبی";
  if (report.kind === "motor_service") return `گزارش سرویس الکتروموتور ${motor}`;
  if (report.kind === "motor_overhaul") return `گزارش اورهال الکتروموتور ${motor}`;
  if (report.kind === "motor_state") return `گزارش وضعیت سرویس الکتروموتور ${motor}`;
  if (report.kind === "megger") return `گزارش تست میگر الکتروموتور ${motor}`;
  if (report.kind === "oil") return `گزارش تعویض روغن پمپ ${motor}`;
  if (report.kind === "pm") return payload.isMotor ? `گزارش PM الکتروموتور ${motor}` : `گزارش PM ${String(payload.name ?? payload.tag ?? "تجهیز")}`;
  if (report.kind === "trend") return `گزارش روند ${String(payload.label ?? "پارامتر")}`;
  if (report.kind === "registry") return "گزارش فهرست تجهیزات";
  if (report.kind === "repair_request") return `فرم تعمیرات ${String(payload.label ?? report.title.replace(/^فرم تعمیرات — /, "") ?? "تجهیز")}`;
  return `گزارش ${report.title}`;
}
function cleanSegment(input: string) {
  return input.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/[. ]+$/g, "").replace(/\s+/g, " ").trim().slice(0, 160) || "گزارش";
}
const PROCESS_KINDS = new Set(["daily", "aux", "trend", "handover", "monthly_operations", "monthly_totals"]);
const PM_KINDS = new Set(["pm", "motor_service", "motor_overhaul", "motor_state", "megger", "oil", "motor_hours", "repair_request"]);

/** ریشهٔ پوشهٔ هر گروه گزارش؛ روی هر دو سیستم یکسان است. */
function rootForKind(kind: string) {
  if (PROCESS_KINDS.has(kind)) return PROCESS_REPORTS_DIR;
  if (PM_KINDS.has(kind)) return PM_REPORTS_DIR;
  return REPORTS_DIR;
}
export { PROCESS_KINDS, PM_KINDS, rootForKind };

export function reportFolderBaseName(report: SavedReport) {
  const date = jalaliDateFolder(report.day);
  const number = String(Math.max(0, Math.trunc(report.id) || 0)).padStart(4, "0");
  return cleanSegment(`${reportPrefix(report)} - ${date} - گزارش ${number}`);
}

async function ensureSafeDirectory(dir: string) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const st = await lstat(dir);
  if (!st.isDirectory() || st.isSymbolicLink()) throw new Error("پوشهٔ گزارش معتبر نیست");
}
async function atomicWrite(file: string, bytes: Uint8Array) {
  const temp = `${file}.${randomUUID()}.tmp`;
  const handle = await open(temp, "wx", 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
  try { await rename(temp, file); }
  catch (error) { await rm(temp, { force: true }); throw error; }
}
function sha256(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

type ReportMetadata = {
  reportId: number;
  folderName: string;
  kind: string;
  title: string;
  day: string;
  createdAt: string;
  operators?: string;
  relativePath?: string;
  files?: {
    html: { name: string; bytes: number; sha256: string };
    pdf: { name: string; bytes: number; sha256: string; htmlSha256: string; generatedAt: string } | null;
  };
  pdfPending?: boolean;
  pdfError?: string;
  updatedAt?: string;
};

async function readFolderMetadata(folder: string): Promise<ReportMetadata | null> {
  try {
    const stat = await lstat(folder);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return null;
    const metadata = JSON.parse(await readFile(path.join(folder, META_NAME), "utf8")) as ReportMetadata;
    return Number.isSafeInteger(metadata.reportId) && typeof metadata.folderName === "string" && metadata.folderName === path.basename(folder) ? metadata : null;
  } catch { return null; }
}

async function scanRoot(root: string): Promise<FolderEntry[]> {
  const out: FolderEntry[] = [];
  let top: Dirent[] = [];
  try { top = await readdir(root, { withFileTypes: true }); } catch { return out; }
  const consider = async (folder: string) => {
    const metadata = await readFolderMetadata(folder);
    if (metadata) out.push({
      reportId: metadata.reportId,
      folderName: metadata.folderName,
      relativePath: metadata.relativePath ?? `${path.basename(root)}/${path.relative(root, folder).replaceAll(path.sep, "/")}`,
      folder,
      root,
      pdfReady: Boolean(metadata.files?.pdf),
    });
  };
  for (const entry of top) {
    if (!entry.isDirectory()) continue;
    const full = path.join(root, entry.name);
    if (DATE_FOLDER_RE.test(entry.name)) {
      // چیدمان جدید: زیرپوشهٔ تاریخ جلالی، و داخل آن پوشهٔ جدا برای هر گزارش.
      const children = await readdir(full, { withFileTypes: true }).catch(() => []);
      for (const child of children) if (child.isDirectory()) await consider(path.join(full, child.name));
    } else {
      // چیدمان قدیمی: پوشهٔ گزارش مستقیم زیر ریشه؛ اگر نبود، یک سطح پایین‌تر هم بررسی می‌شود.
      const before = out.length;
      await consider(full);
      if (out.length === before) {
        const children = await readdir(full, { withFileTypes: true }).catch(() => []);
        for (const child of children) if (child.isDirectory()) await consider(path.join(full, child.name));
      }
    }
  }
  return out;
}

async function scanReportFolders(): Promise<FolderEntry[]> {
  const roots = [REPORTS_DIR, PROCESS_REPORTS_DIR, PM_REPORTS_DIR, ...LEGACY_REPORTS_DIRS];
  const all: FolderEntry[] = [];
  for (const root of roots) all.push(...await scanRoot(root));
  const unique = new Map<number, FolderEntry>();
  for (const entry of all) if (!unique.has(entry.reportId)) unique.set(entry.reportId, entry);
  return [...unique.values()];
}

export async function listReportFolderIndex(): Promise<ReportFolderIndex[]> {
  await ensureSafeDirectory(REPORTS_DIR);
  return (await scanReportFolders()).map(({ reportId, folderName, relativePath, pdfReady }) => ({ reportId, folderName, relativePath, pdfReady }));
}

// ساخت PDF پس‌زمینه و سریالی است تا فهرست گزارش‌ها و ساخت گزارش منتظر مرورگر نمانند؛
// باز کردن PDF یا درخواست صریح، منتظر همان کار می‌ماند.
const pdfTasks = new Map<number, Promise<void>>();
let pdfChain: Promise<void> = Promise.resolve();
function scheduleReportPdf(reportId: number, work: () => Promise<void>) {
  const existing = pdfTasks.get(reportId);
  if (existing) return existing;
  const task = pdfChain.then(work, work).finally(() => { pdfTasks.delete(reportId); });
  pdfChain = task.catch(() => undefined);
  pdfTasks.set(reportId, task);
  return task;
}

async function generatePdfIntoFolder(folder: string, htmlBytes: Uint8Array, htmlHash: string) {
  const pdfPath = path.join(folder, PDF_NAME);
  try {
    const pdf = await renderHtmlToPdf(new TextDecoder().decode(htmlBytes));
    await atomicWrite(pdfPath, pdf);
    const metadata = await readFolderMetadata(folder);
    if (metadata) {
      metadata.files = {
        html: { name: HTML_NAME, bytes: htmlBytes.byteLength, sha256: htmlHash },
        pdf: { name: PDF_NAME, bytes: pdf.byteLength, sha256: sha256(pdf), htmlSha256: htmlHash, generatedAt: new Date().toISOString() },
      };
      metadata.pdfPending = false;
      metadata.pdfError = "";
      metadata.updatedAt = new Date().toISOString();
      await atomicWrite(path.join(folder, META_NAME), new TextEncoder().encode(`${JSON.stringify(metadata, null, 2)}\n`));
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : "خطای نامشخص در ساخت PDF";
    console.warn(`[reports] PDF folder generation failed for ${path.basename(folder)}: ${detail}`);
    const metadata = await readFolderMetadata(folder).catch(() => null);
    if (metadata) {
      metadata.pdfPending = false;
      metadata.pdfError = detail.slice(0, 500);
      metadata.updatedAt = new Date().toISOString();
      await atomicWrite(path.join(folder, META_NAME), new TextEncoder().encode(`${JSON.stringify(metadata, null, 2)}\n`)).catch(() => undefined);
    }
  }
}

async function writeReportFolder(report: SavedReport, opts?: { awaitPdf?: boolean }): Promise<ReportFolderIndex> {
  await ensureSafeDirectory(REPORTS_DIR);
  const base = reportFolderBaseName(report);
  const dateFolder = jalaliDateFolder(report.day);
  const existing = (await scanReportFolders()).find((entry) => entry.reportId === report.id);
  // Prefer the report ID's already-indexed folder even if its title/date changed;
  // this prevents stale duplicate folders for restored or edited report IDs.
  let folder = existing?.folder ?? "";
  let folderName = existing?.folderName ?? base;
  let root = existing?.root ?? rootForKind(report.kind);
  if (!folder) {
    await ensureSafeDirectory(root);
    await ensureSafeDirectory(path.join(root, dateFolder));
    for (let version = 2; ; version += 1) {
      const candidate = path.join(root, dateFolder, folderName);
      try {
        await mkdir(candidate, { mode: 0o700 });
        folder = candidate;
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        const metadata = await readFolderMetadata(candidate);
        if (metadata?.reportId === report.id) { folder = candidate; break; }
        folderName = cleanSegment(`${base} - نسخه ${version}`);
      }
    }
  }
  const stat = await lstat(folder);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("مسیر گزارش به پوشهٔ امن اشاره نمی‌کند");
  const relativePath = `${path.basename(root)}/${path.relative(root, folder).replaceAll(path.sep, "/")}`;
  const html = renderChannelReport({ id: report.id, kind: report.kind, title: report.title, day: report.day, operators: report.operators, createdAt: report.createdAt, payload: report.payload });
  const htmlBytes = new TextEncoder().encode(html);
  const htmlHash = sha256(htmlBytes);
  await atomicWrite(path.join(folder, HTML_NAME), htmlBytes);

  const previous = await readFolderMetadata(folder);
  const previousPdf = previous?.files?.pdf ?? null;
  let pdfFresh = false;
  if (previousPdf && previousPdf.htmlSha256 === htmlHash) {
    const pdfStat = await lstat(path.join(folder, PDF_NAME)).catch(() => null);
    pdfFresh = Boolean(pdfStat?.isFile() && !pdfStat.isSymbolicLink());
  }
  const metadata: ReportMetadata = {
    reportId: report.id,
    folderName,
    relativePath,
    kind: report.kind,
    title: report.title,
    day: report.day,
    operators: report.operators,
    createdAt: report.createdAt,
    files: { html: { name: HTML_NAME, bytes: htmlBytes.byteLength, sha256: htmlHash }, pdf: pdfFresh ? previousPdf : null },
    pdfPending: !pdfFresh,
    pdfError: pdfFresh ? "" : previous?.pdfError ?? "",
    updatedAt: new Date().toISOString(),
  };
  await atomicWrite(path.join(folder, META_NAME), new TextEncoder().encode(`${JSON.stringify(metadata, null, 2)}\n`));
  if (!pdfFresh) {
    const task = scheduleReportPdf(report.id, () => generatePdfIntoFolder(folder, htmlBytes, htmlHash));
    if (opts?.awaitPdf) await task;
  }
  return { reportId: report.id, folderName, relativePath };
}

const activeWrites = new Map<number, Promise<ReportFolderIndex>>();
export function persistReportFolder(report: SavedReport, opts?: { awaitPdf?: boolean }): Promise<ReportFolderIndex> {
  const inFlight = activeWrites.get(report.id);
  if (inFlight) return inFlight;
  const work = writeReportFolder(report, opts).finally(() => activeWrites.delete(report.id));
  activeWrites.set(report.id, work);
  return work;
}

export async function persistReportFolderById(id: number, opts?: { awaitPdf?: boolean }) {
  const report = (await db.select().from(reports).where(eq(reports.id, id)).limit(1))[0];
  if (!report) throw new Error("گزارش برای ذخیره در پوشه پیدا نشد");
  return persistReportFolder(report, opts);
}

async function folderEntryById(id: number) {
  return (await scanReportFolders()).find((entry) => entry.reportId === id) ?? null;
}

export async function getReportFolderFile(id: number) {
  const match = await folderEntryById(id);
  if (!match) return null;
  const file = path.join(match.folder, HTML_NAME);
  const stat = await lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("فایل گزارش امن نیست");
  return { folderName: match.folderName, relativePath: match.relativePath, file, bytes: await readFile(file) };
}

/** PDF پوشهٔ گزارش را می‌سازد (یا تازه‌اش را برمی‌گرداند)؛ در نبود مرورگر، null برمی‌گرداند. */
export async function getReportFolderPdf(id: number) {
  await persistReportFolderById(id, { awaitPdf: true });
  const pending = pdfTasks.get(id);
  if (pending) await pending;
  const match = await folderEntryById(id);
  if (!match) return null;
  const file = path.join(match.folder, PDF_NAME);
  const stat = await lstat(file).catch(() => null);
  if (!stat?.isFile() || stat.isSymbolicLink()) return null;
  return { folderName: match.folderName, relativePath: match.relativePath, file, bytes: await readFile(file) };
}

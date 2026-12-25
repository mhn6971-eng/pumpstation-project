import { randomUUID } from "node:crypto";
import { mkdir, open, readdir, lstat, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { renderChannelReport } from "@/lib/channel-report";
import { db } from "@/db";
import { reports } from "@/db/schema";

type SavedReport = typeof reports.$inferSelect;
export const REPORTS_DIR = path.resolve(process.cwd(), process.env.REPORTS_DIR ?? path.join(".data", "گزارشات"));
export type ReportFolderIndex = { reportId: number; folderName: string };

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
  return `گزارش ${report.title}`;
}
function cleanSegment(input: string) {
  return input.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/[. ]+$/g, "").replace(/\s+/g, " ").trim().slice(0, 140) || "گزارش";
}
export function reportFolderBaseName(report: SavedReport) {
  const parts = report.day.split("/");
  const date = parts.length === 3 && parts.every((x) => /^\d+$/.test(x))
    ? `${Number(parts[2])}-${parts[1].padStart(2, "0")}-${parts[0]}`
    : report.day.replace(/[\\/:*?"<>|]/g, "-");
  return cleanSegment(`${reportPrefix(report)} - ${date}`);
}

async function ensureSafeDirectory(dir: string) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const st = await lstat(dir);
  if (!st.isDirectory() || st.isSymbolicLink()) throw new Error("پوشهٔ گزارش معتبر نیست");
}
async function atomicCreate(file: string, bytes: Uint8Array) {
  const temp = `${file}.${randomUUID()}.tmp`;
  const handle = await open(temp, "wx", 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
  try { await rename(temp, file); }
  catch (error) { await rm(temp, { force: true }); throw error; }
}
async function atomicReplace(file: string, bytes: Uint8Array) {
  const temp = `${file}.${randomUUID()}.tmp`;
  const handle = await open(temp, "wx", 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
  try { await rename(temp, file); }
  catch (error) { await rm(temp, { force: true }); throw error; }
}
async function readFolderMetadata(folder: string): Promise<ReportFolderIndex | null> {
  try {
    const stat = await lstat(folder);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return null;
    const metadata = JSON.parse(await readFile(path.join(folder, "مشخصات.json"), "utf8")) as ReportFolderIndex;
    return Number.isSafeInteger(metadata.reportId) && typeof metadata.folderName === "string" && metadata.folderName === path.basename(folder) ? metadata : null;
  } catch { return null; }
}

async function writeReportFolder(report: SavedReport): Promise<ReportFolderIndex> {
  await ensureSafeDirectory(REPORTS_DIR);
  const base = reportFolderBaseName(report);
  const existing = (await listReportFolderIndex()).find((entry) => entry.reportId === report.id);
  // Prefer the report ID's already-indexed folder even if its title/date changed;
  // this prevents stale duplicate folders for restored or edited report IDs.
  let folderName = existing?.folderName ?? base;
  for (let version = 2; ; version += 1) {
    const folder = path.join(REPORTS_DIR, folderName);
    try {
      await mkdir(folder, { mode: 0o700 });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const metadata = await readFolderMetadata(folder);
      if (metadata?.reportId === report.id) { folderName = metadata.folderName; break; }
      folderName = cleanSegment(`${base} - نسخه ${version}`);
    }
  }
  const folder = path.join(REPORTS_DIR, folderName);
  const stat = await lstat(folder);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("مسیر گزارش به پوشهٔ امن اشاره نمی‌کند");
  const html = renderChannelReport({ id: report.id, kind: report.kind, title: report.title, day: report.day, operators: report.operators, createdAt: report.createdAt, payload: report.payload });
  const files = await readdir(folder);
  const htmlPath = path.join(folder, "گزارش.html");
  if (files.includes("گزارش.html")) await atomicReplace(htmlPath, new TextEncoder().encode(html));
  else await atomicCreate(htmlPath, new TextEncoder().encode(html));
  const metadata = { reportId: report.id, folderName, kind: report.kind, title: report.title, day: report.day, createdAt: report.createdAt };
  const metadataBytes = new TextEncoder().encode(`${JSON.stringify(metadata, null, 2)}\n`);
  if (files.includes("مشخصات.json")) await atomicReplace(path.join(folder, "مشخصات.json"), metadataBytes);
  else await atomicCreate(path.join(folder, "مشخصات.json"), metadataBytes);
  return { reportId: report.id, folderName };
}

const activeWrites = new Map<number, Promise<ReportFolderIndex>>();
export function persistReportFolder(report: SavedReport): Promise<ReportFolderIndex> {
  const inFlight = activeWrites.get(report.id);
  if (inFlight) return inFlight;
  const work = writeReportFolder(report).finally(() => activeWrites.delete(report.id));
  activeWrites.set(report.id, work);
  return work;
}

export async function persistReportFolderById(id: number) {
  const report = (await db.select().from(reports).where(eq(reports.id, id)).limit(1))[0];
  if (!report) throw new Error("گزارش برای ذخیره در پوشه پیدا نشد");
  return persistReportFolder(report);
}

export async function listReportFolderIndex() {
  await ensureSafeDirectory(REPORTS_DIR);
  const entries = await readdir(REPORTS_DIR, { withFileTypes: true });
  const result: ReportFolderIndex[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const metadata = await readFolderMetadata(path.join(REPORTS_DIR, entry.name));
    if (metadata) result.push(metadata);
  }
  const unique = new Map<number, ReportFolderIndex>();
  for (const entry of result) if (!unique.has(entry.reportId)) unique.set(entry.reportId, entry);
  return [...unique.values()];
}

export async function getReportFolderFile(id: number) {
  const index = await listReportFolderIndex();
  const match = index.find((entry) => entry.reportId === id);
  if (!match) return null;
  const folder = path.join(REPORTS_DIR, match.folderName);
  const file = path.join(folder, "گزارش.html");
  const stat = await lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("فایل گزارش امن نیست");
  return { folderName: match.folderName, file, bytes: await readFile(file) };
}

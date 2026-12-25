import yauzl from "yauzl";
import { MOTORS, MOTOR_PARAMS, MOTOR_TYPE_LIMITS, PROCESS_LIMITS, PROCESS_PARAMS, TOTAL_LIMITS } from "./domain.ts";
import {
  INTERVALS,
  addDaysToDay,
  isValidJalaliDay,
  legacyIntervalIndexForHour,
  pad,
  toGregorian,
  toJalaali,
} from "./jalali.ts";

export type WinccTarget =
  | { scope: "ignore" }
  | { scope: "process"; tag: string }
  | { scope: "total" }
  | { scope: "motor"; tag: string; param: string };

export type WinccTargetOption = {
  id: string;
  label: string;
  group: "process" | "total" | "motor_current" | "motor_temp" | "motor_other";
  target: Exclude<WinccTarget, { scope: "ignore" }>;
};

export type WinccTzMode = "tehran" | "utc";
export type WinccSamplingMode = "hourly" | "shifts" | "all";
export type TwoDigitDateOrder = "ymd" | "dmy" | "mdy";

export type WinccDiscoveredTag = {
  rawTag: string;
  count: number;
  hourlyCount: number;
  samples: string[];
  targetId: string;
  autoMatched: boolean;
  isDiagnostic?: boolean;
};

export type WinccHourlyPoint = {
  lineNo: number;
  rawTag: string;
  targetId: string;
  rawTime: string;
  jalaliDay: string;
  gregorianDay: string;
  hour1to24: number;
  hourLabel: string;
  opDay: string;
  intervalIndex: number;
  value: number;
  offsetSec: number;
};

export type WinccHourlyPivotRow = {
  jalaliDay: string;
  gregorianDay: string;
  rawTag: string;
  targetId: string;
  hours: Record<number, number | null>;
  count: number;
};

export type WinccNormalizedRecord = {
  lineNo: number;
  rawTag: string;
  day: string;
  intervalIndex: number;
  intervalLabel: string;
  scope: "process" | "motor" | "total";
  tag: string;
  param: string;
  value: number;
  isShiftAnchor: boolean;
};

export type WinccPreview = {
  fileName: string;
  format: "long" | "wide" | "bulk_csv" | "trend_pairs";
  delimiter: string;
  samplingMode: WinccSamplingMode;
  totalDataRows: number;
  discoveredTags: WinccDiscoveredTag[];
  hourlyRows: WinccHourlyPoint[];
  hourlyPivot: WinccHourlyPivotRow[];
  records: WinccNormalizedRecord[];
  previewRows: WinccNormalizedRecord[];
  warnings: string[];
  minDay: string | null;
  maxDay: string | null;
};

export function winccTargetToId(target: WinccTarget | null | undefined): string {
  if (!target || target.scope === "ignore") return "ignore";
  if (target.scope === "total") return "total:TOTAL-FIT";
  if (target.scope === "process") return `process:${target.tag}`;
  return `motor:${target.tag}:${target.param}`;
}

export function winccIdToTarget(id: string): WinccTarget {
  if (!id || id === "ignore") return { scope: "ignore" };
  if (id === "total:TOTAL-FIT") return { scope: "total" };
  if (id.startsWith("process:")) {
    const tag = id.slice("process:".length);
    if (PROCESS_PARAMS.some((p) => p.tag === tag)) return { scope: "process", tag };
  }
  if (id.startsWith("motor:")) {
    const [, tag, param] = id.split(":");
    if (MOTORS.some((m) => m.tag === tag) && MOTOR_PARAMS.some((p) => p.key === param)) {
      return { scope: "motor", tag, param };
    }
  }
  return { scope: "ignore" };
}

export function getWinccTargetOptions(): WinccTargetOption[] {
  const options: WinccTargetOption[] = [];
  const primaryTags = ["PIT-001", "PIT-002", "FIT-001", "LT-01", "LT-02"];
  const orderedProcess = [
    ...PROCESS_PARAMS.filter((p) => primaryTags.includes(p.tag)),
    ...PROCESS_PARAMS.filter((p) => !primaryTags.includes(p.tag)),
  ];
  for (const p of orderedProcess) {
    options.push({
      id: `process:${p.tag}`,
      label: `${p.tag} — ${p.label} (${p.unit})`,
      group: "process",
      target: { scope: "process", tag: p.tag },
    });
  }
  options.push({
    id: "total:TOTAL-FIT",
    label: "TOTAL-FIT — دبی توتال روزانه (m³)",
    group: "total",
    target: { scope: "total" },
  });
  for (const m of MOTORS) {
    for (const p of MOTOR_PARAMS.filter((x) => x.type === "current")) {
      options.push({
        id: `motor:${m.tag}:${p.key}`,
        label: `موتور ${m.pumpTag} (${m.tag}) — ${p.label} (${p.key})`,
        group: "motor_current",
        target: { scope: "motor", tag: m.tag, param: p.key },
      });
    }
  }
  for (const m of MOTORS) {
    for (const p of MOTOR_PARAMS.filter((x) => x.type === "temp")) {
      options.push({
        id: `motor:${m.tag}:${p.key}`,
        label: `موتور ${m.pumpTag} (${m.tag}) — ${p.label} (${p.key})`,
        group: "motor_temp",
        target: { scope: "motor", tag: m.tag, param: p.key },
      });
    }
  }
  for (const m of MOTORS) {
    for (const p of MOTOR_PARAMS.filter((x) => x.type !== "current" && x.type !== "temp")) {
      options.push({
        id: `motor:${m.tag}:${p.key}`,
        label: `موتور ${m.pumpTag} (${m.tag}) — ${p.label} (${p.key})`,
        group: "motor_other",
        target: { scope: "motor", tag: m.tag, param: p.key },
      });
    }
  }
  return options;
}

export function isDiagnosticSeriesName(rawTag: string): boolean {
  return /^(connection\s*error|quality|status|validity)/i.test(rawTag.trim());
}

export function autoMapWinccTag(rawTag: string): WinccTarget | null {
  const clean = rawTag.trim();
  if (!clean || isDiagnosticSeriesName(clean)) return null;
  const withoutSuffix = clean.replace(/\.(pv|value|val|out|v)$/i, "");
  const pathParts = withoutSuffix.split(/[/\\]/).pop() ?? withoutSuffix;
  const dotTail = pathParts.includes(".") && !/^(M|P|MOTOR|PUMP)[_-]?\d+\./i.test(pathParts)
    ? pathParts.split(".").pop() ?? pathParts
    : pathParts;
  const norm = dotTail
    .toUpperCase()
    .replace(/\s+/g, "_")
    .replace(/-/g, "_");

  if (/TOTAL[_-]?FIT|DAILY[_-]?TOTAL|FLOW[_-]?TOTAL|TOTAL[_-]?DAILY[_-]?FLOW|^TOTAL$/.test(norm)) {
    return { scope: "total" };
  }

  for (const p of PROCESS_PARAMS) {
    const pNorm = p.tag.replace(/-/g, "_");
    const pCompact = p.tag.replace(/-/g, "");
    if (norm === pNorm || norm === pCompact || norm.endsWith(`_${pNorm}`) || norm.endsWith(`_${pCompact}`)) {
      return { scope: "process", tag: p.tag };
    }
  }
  if (/^PIT[_-]?0*1$/.test(norm)) return { scope: "process", tag: "PIT-001" };
  if (/^PIT[_-]?0*2$/.test(norm)) return { scope: "process", tag: "PIT-002" };
  if (/^FIT[_-]?0*1$/.test(norm)) return { scope: "process", tag: "FIT-001" };
  if (/^(?:LT|TANK)[_-]?0?1$/.test(norm)) return { scope: "process", tag: "LT-01" };
  if (/^(?:LT|TANK)[_-]?0?2$/.test(norm)) return { scope: "process", tag: "LT-02" };

  const motorMatch = /(?:^|[^A-Z0-9])(?:M|P|MOTOR|PUMP)[_-]?0?([1-8])(?:[._:/-]+(.+))$/.exec(norm)
    ?? /^(?:M|P)0?([1-8])([IT]\d+|BRG.+|VIB.+)$/.exec(norm);
  if (motorMatch) {
    const motorNum = Number(motorMatch[1]);
    const restRaw = motorMatch[2]
      .toUpperCase()
      .replace(/\s+/g, "_")
      .replace(/_/g, "-");
    const tag = `M-${String(motorNum).padStart(2, "0")}`;
    const exactParam = MOTOR_PARAMS.find((p) => p.key === restRaw || p.key.replace(/-/g, "") === restRaw.replace(/-/g, ""));
    if (exactParam) return { scope: "motor", tag, param: exactParam.key };
    if (/^BRG-?DE$/.test(restRaw)) return { scope: "motor", tag, param: "BRG-P-DE" };
    if (/^BRG-?NDE$/.test(restRaw)) return { scope: "motor", tag, param: "BRG-P-NDE" };
    if (/^VIB-?DE$/.test(restRaw)) return { scope: "motor", tag, param: "VIB-P-DE" };
    if (/^VIB-?NDE$/.test(restRaw)) return { scope: "motor", tag, param: "VIB-P-NDE" };
  }

  return null;
}

export function decodeWinccText(buffer: Buffer): string {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString("utf16le");
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.allocUnsafe(buffer.length - 2);
    for (let i = 2; i + 1 < buffer.length; i += 2) {
      swapped[i - 2] = buffer[i + 1];
      swapped[i - 1] = buffer[i];
    }
    return swapped.toString("utf16le");
  }
  let text = buffer.toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return text;
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  if (!line.includes('"')) {
    const parts = line.split(delimiter);
    for (let i = 0; i < parts.length; i += 1) parts[i] = parts[i].trim();
    return parts;
  }
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function detectDelimiter(lines: string[]): string {
  const sample = lines.slice(0, 5).join("\n");
  const counts = [
    { d: ";", n: (sample.match(/;/g) ?? []).length },
    { d: "\t", n: (sample.match(/\t/g) ?? []).length },
    { d: ",", n: (sample.match(/,/g) ?? []).length },
  ].sort((a, b) => b.n - a.n);
  return counts[0].n > 0 ? counts[0].d : ",";
}

export function parseCsvRows(text: string): { delimiter: string; rows: string[][] } {
  const rawLines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  let explicitSep = "";
  const dataLines: string[] = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const raw = rawLines[i];
    if (!raw || !raw.trim()) continue;
    const trimmed = raw.trim();
    const sepMatch = /^sep=(.)$/i.exec(trimmed);
    if (sepMatch) { explicitSep = sepMatch[1]; continue; }
    if (trimmed.startsWith("#")) continue;
    dataLines.push(raw);
  }
  if (!dataLines.length) return { delimiter: ",", rows: [] };
  const delimiter = explicitSep || detectDelimiter(dataLines);
  const rows: string[][] = new Array(dataLines.length);
  for (let i = 0; i < dataLines.length; i += 1) {
    rows[i] = splitDelimitedLine(dataLines[i], delimiter);
  }
  return { delimiter, rows };
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function columnLettersToIndex(col: string): number {
  let idx = 0;
  for (let i = 0; i < col.length; i += 1) {
    idx = idx * 26 + (col.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function readZipEntry(zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => {
      if (err || !stream) return reject(err ?? new Error("Cannot read zip entry"));
      const chunks: Buffer[] = [];
      stream.on("data", (chunk: Buffer) => chunks.push(chunk));
      stream.on("error", reject);
      stream.on("end", () => resolve(Buffer.concat(chunks)));
    });
  });
}

export async function extractInnerFileFromZip(buffer: Buffer): Promise<{ fileName: string; buffer: Buffer }> {
  let picked: { fileName: string; buffer: Buffer } | null = null;
  await new Promise<void>((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err ?? new Error("فایل ZIP معتبر نیست"));
      zip.on("error", reject);
      zip.on("end", () => resolve());
      zip.on("entry", (entry) => {
        if (/\/$/.test(entry.fileName) || picked) { zip.readEntry(); return; }
        if (/\.(csv|tsv|txt|xlsx)$/i.test(entry.fileName) && !entry.fileName.startsWith("__MACOSX/")) {
          readZipEntry(zip, entry)
            .then((buf) => {
              picked = { fileName: entry.fileName.split("/").pop() ?? entry.fileName, buffer: buf };
              zip.readEntry();
            })
            .catch(reject);
        } else {
          zip.readEntry();
        }
      });
      zip.readEntry();
    });
  });
  if (!picked) throw new Error("فایل CSV یا Excel معتبری داخل فایل ZIP پیدا نشد");
  return picked;
}

export async function parseXlsxRows(buffer: Buffer): Promise<string[][]> {
  const entries = new Map<string, Buffer>();
  await new Promise<void>((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err ?? new Error("فایل Excel معتبر نیست"));
      zip.on("error", reject);
      zip.on("end", () => resolve());
      zip.on("entry", (entry) => {
        if (/\/$/.test(entry.fileName)) { zip.readEntry(); return; }
        if (entry.fileName === "xl/sharedStrings.xml" || /^xl\/worksheets\/sheet\d+\.xml$/i.test(entry.fileName)) {
          readZipEntry(zip, entry)
            .then((buf) => { entries.set(entry.fileName, buf); zip.readEntry(); })
            .catch(reject);
        } else {
          zip.readEntry();
        }
      });
      zip.readEntry();
    });
  });

  const sheetKey = Array.from(entries.keys()).filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k)).sort()[0];
  if (!sheetKey) throw new Error("برگ (Sheet) معتبری در فایل Excel پیدا نشد");

  const sharedStrings: string[] = [];
  const ssBuf = entries.get("xl/sharedStrings.xml");
  if (ssBuf) {
    const ssXml = ssBuf.toString("utf8");
    const siMatches = ssXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g);
    for (const m of siMatches) {
      const texts = Array.from(m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)).map((t) => decodeXmlEntities(t[1]));
      sharedStrings.push(texts.join(""));
    }
  }

  const sheetXml = entries.get(sheetKey)!.toString("utf8");
  const rows: string[][] = [];
  for (const rowMatch of sheetXml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const rowCells: string[] = [];
    for (const cellMatch of rowMatch[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = cellMatch[1];
      const inner = cellMatch[2];
      const refMatch = /\br="([A-Z]+)\d+"/i.exec(attrs);
      const typeMatch = /\bt="([^"]+)"/i.exec(attrs);
      const cellType = typeMatch ? typeMatch[1] : "";
      const colIdx = refMatch ? columnLettersToIndex(refMatch[1].toUpperCase()) : rowCells.length;
      let val = "";
      if (cellType === "inlineStr") {
        val = Array.from(inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)).map((t) => decodeXmlEntities(t[1])).join("");
      } else {
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);
        if (vMatch) {
          const rawVal = decodeXmlEntities(vMatch[1]);
          val = cellType === "s" ? (sharedStrings[Number(rawVal)] ?? "") : rawVal;
        }
      }
      while (rowCells.length <= colIdx) rowCells.push("");
      rowCells[colIdx] = val.trim();
    }
    if (rowCells.some((c) => c !== "")) rows.push(rowCells);
  }
  return rows;
}

const TEHRAN_FMT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Tehran",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function fastTehranParts(date: Date) {
  const parts: Record<string, string> = {};
  for (const p of TEHRAN_FMT.formatToParts(date)) {
    if (p.type !== "literal") parts[p.type] = p.value;
  }
  return {
    gy: Number(parts.year),
    gm: Number(parts.month),
    gd: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

const tehranOffsetCache = new Map<string, number>();

function tehranWallClockToDate(gy: number, gm: number, gd: number, hour: number, minute: number, second: number): Date {
  const wallAsUtc = Date.UTC(gy, gm - 1, gd, hour, minute, second);
  const cacheKey = `${gy}-${gm}-${gd}-${hour >= 2 ? 1 : 0}`;
  let offsetMs = tehranOffsetCache.get(cacheKey);
  if (offsetMs === undefined) {
    const tehran = fastTehranParts(new Date(wallAsUtc));
    const tehranAsUtc = Date.UTC(tehran.gy, tehran.gm - 1, tehran.gd, tehran.hour, tehran.minute, tehran.second);
    offsetMs = tehranAsUtc - wallAsUtc;
    tehranOffsetCache.set(cacheKey, offsetMs);
  }
  return new Date(wallAsUtc - offsetMs);
}

function parseNumericValue(raw: string, delimiter: string): number | null {
  let text = raw.trim().replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
  if (!text || text === "-" || text === "—" || /^nan$/i.test(text) || /^null$/i.test(text)) return null;
  if (delimiter !== "," && /^-?\d+,\d+$/.test(text)) text = text.replace(",", ".");
  else text = text.replace(/,/g, "");
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

export function inferTwoDigitDateOrder(samples: string[]): TwoDigitDateOrder {
  const firsts = new Set<number>();
  const thirds = new Set<number>();
  let dmyOnly = 0;
  let ymdOnly = 0;
  for (const raw of samples) {
    const m = /^(\d{2})[./-](\d{1,2})[./-](\d{2})(?:\s|$)/.exec(raw.trim());
    if (!m) continue;
    const a = Number(m[1]), b = Number(m[2]), c = Number(m[3]);
    firsts.add(a);
    thirds.add(c);
    if (b > 12) return "mdy";
    if (a > 31) ymdOnly += 1;
    if (c > 31) dmyOnly += 1;
  }
  if (ymdOnly > dmyOnly) return "ymd";
  if (dmyOnly > ymdOnly) return "dmy";
  // When multiple distinct days exist in the file, the year component stays constant (size 1) while day varies
  if (firsts.size === 1 && thirds.size > 1) return "ymd";
  if (thirds.size === 1 && firsts.size > 1) return "dmy";
  // Default to YY/MM/DD (WinCC ISO/Windows short date in Iran)
  return "ymd";
}

export type ParsedTimestamp = {
  day: string;
  intervalIndex: number;
  hour: number;
  minute: number;
  second: number;
  calendarJalaliDay: string;
  calendarGregorianDay: string;
  wallHour: number;
  ms: number;
};

const jalaliDayCache = new Map<string, { jDay: string; weekdayIndex: number }>();

function cachedJalaliForGregorian(gy: number, gm: number, gd: number): string {
  const key = `${gy}-${gm}-${gd}`;
  let hit = jalaliDayCache.get(key);
  if (!hit) {
    const j = toJalaali(gy, gm, gd);
    hit = { jDay: `${j.jy}/${pad(j.jm)}/${pad(j.jd)}`, weekdayIndex: 0 };
    jalaliDayCache.set(key, hit);
  }
  return hit.jDay;
}

function fastIntervalForHour(hour: number): number {
  if (hour >= 7 && hour < 18) return 0;
  if (hour >= 18) return 1;
  if (hour < 6) return 2;
  return 3;
}

function finalizeParsedDate(date: Date, tzMode: WinccTzMode): ParsedTimestamp {
  const tp = fastTehranParts(date);
  let opGy = tp.gy, opGm = tp.gm, opGd = tp.gd;
  if (tp.hour < 7) {
    const prev = new Date(Date.UTC(tp.gy, tp.gm - 1, tp.gd) - 86400_000);
    opGy = prev.getUTCFullYear();
    opGm = prev.getUTCMonth() + 1;
    opGd = prev.getUTCDate();
  }
  const opDay = cachedJalaliForGregorian(opGy, opGm, opGd);

  const p = tzMode === "utc"
    ? {
        gy: date.getUTCFullYear(),
        gm: date.getUTCMonth() + 1,
        gd: date.getUTCDate(),
        hour: date.getUTCHours(),
        minute: date.getUTCMinutes(),
        second: date.getUTCSeconds(),
      }
    : tp;
  return {
    day: opDay,
    intervalIndex: fastIntervalForHour(tp.hour),
    hour: tp.hour,
    minute: p.minute,
    second: p.second,
    calendarJalaliDay: cachedJalaliForGregorian(p.gy, p.gm, p.gd),
    calendarGregorianDay: `${p.gy}-${pad(p.gm)}-${pad(p.gd)}`,
    wallHour: p.hour,
    ms: date.getTime(),
  };
}

/** Fast check on raw timestamp string before full date math when filtering to top-of-hour */
function isNearTopOfHourRaw(tsText: string): boolean {
  const m = /(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(tsText);
  if (!m) return true; // serial number or date-only -> let full parser check
  const minute = Number(m[2]);
  const second = m[3] ? Number(m[3]) : 0;
  return (minute === 0 && second <= 30) || (minute === 59 && second >= 30);
}

export function parseWinccTimestamp(
  rawInput: string,
  tzMode: WinccTzMode = "tehran",
  twoDigitOrder: TwoDigitDateOrder = "ymd",
): ParsedTimestamp | null {
  const raw = rawInput.trim().replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
  if (!raw) return null;

  // Excel serial date (days since 1899-12-30)
  if (/^\d{5}(?:\.\d+)?$/.test(raw)) {
    const serial = Number(raw);
    if (serial > 30000 && serial < 80000) {
      const utcMs = Math.round((serial - 25569) * 86400 * 1000);
      const d = new Date(utcMs);
      const wall = tzMode === "utc"
        ? d
        : tehranWallClockToDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
      return finalizeParsedDate(wall, tzMode);
    }
  }

  // ISO-8601 with explicit Z or timezone offset
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) {
      return finalizeParsedDate(new Date(ms), tzMode);
    }
  }

  // Jalali YYYY/MM/DD or YYYY-MM-DD (year 1300..1500)
  const jalaliMatch = /^(1[34]\d{2}|1500)[-/](\d{1,2})[-/](\d{1,2})(?:[ T_]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/.exec(raw);
  if (jalaliMatch) {
    const jy = Number(jalaliMatch[1]), jm = Number(jalaliMatch[2]), jd = Number(jalaliMatch[3]);
    const candidate = `${jy}/${pad(jm)}/${pad(jd)}`;
    if (!isValidJalaliDay(candidate)) return null;
    const hour = jalaliMatch[4] ? Number(jalaliMatch[4]) : 12;
    const minute = jalaliMatch[5] ? Number(jalaliMatch[5]) : 0;
    const second = jalaliMatch[6] ? Number(jalaliMatch[6]) : 0;
    if (hour > 23 || minute > 59 || second > 59) return null;
    const g = toGregorian(jy, jm, jd);
    const date = tehranWallClockToDate(g.gy, g.gm, g.gd, hour, minute, second);
    return finalizeParsedDate(date, tzMode);
  }

  // Gregorian YYYY-MM-DD or YYYY/MM/DD
  const ymdMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T_]+(\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:[.,]\d+)?)?\s*(AM|PM)?)?$/i.exec(raw);
  if (ymdMatch) {
    const gy = Number(ymdMatch[1]), gm = Number(ymdMatch[2]), gd = Number(ymdMatch[3]);
    let hour = ymdMatch[4] ? Number(ymdMatch[4]) : 12;
    const minute = ymdMatch[5] ? Number(ymdMatch[5]) : 0;
    const second = ymdMatch[6] ? Number(ymdMatch[6]) : 0;
    const ampm = (ymdMatch[7] ?? "").toUpperCase();
    if (ampm === "PM" && hour < 12) hour += 12;
    if (ampm === "AM" && hour === 12) hour = 0;
    if (gm < 1 || gm > 12 || gd < 1 || gd > 31 || hour > 23 || minute > 59 || second > 59) return null;
    const date = tzMode === "utc"
      ? new Date(Date.UTC(gy, gm - 1, gd, hour, minute, second))
      : tehranWallClockToDate(gy, gm, gd, hour, minute, second);
    return finalizeParsedDate(date, tzMode);
  }

  // Two-digit year YY/MM/DD, DD/MM/YY, or MM/DD/YY (e.g. WinCC Trend CSV "26/11/26 9:57:05 AM")
  const twoYearMatch = /^(\d{2})[./-](\d{1,2})[./-](\d{2})(?:[ T_]+(\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:[.,]\d+)?)?\s*(AM|PM)?)?$/i.exec(raw);
  if (twoYearMatch) {
    const a = Number(twoYearMatch[1]), b = Number(twoYearMatch[2]), c = Number(twoYearMatch[3]);
    const gy = twoDigitOrder === "ymd" ? 2000 + a : 2000 + c;
    const gm = twoDigitOrder === "mdy" ? a : b;
    const gd = twoDigitOrder === "mdy" ? b : twoDigitOrder === "dmy" ? a : c;
    let hour = twoYearMatch[4] ? Number(twoYearMatch[4]) : 12;
    const minute = twoYearMatch[5] ? Number(twoYearMatch[5]) : 0;
    const second = twoYearMatch[6] ? Number(twoYearMatch[6]) : 0;
    const ampm = (twoYearMatch[7] ?? "").toUpperCase();
    if (ampm === "PM" && hour < 12) hour += 12;
    if (ampm === "AM" && hour === 12) hour = 0;
    if (gm < 1 || gm > 12 || gd < 1 || gd > 31 || hour > 23 || minute > 59 || second > 59) return null;
    const date = tzMode === "utc"
      ? new Date(Date.UTC(gy, gm - 1, gd, hour, minute, second))
      : tehranWallClockToDate(gy, gm, gd, hour, minute, second);
    return finalizeParsedDate(date, tzMode);
  }

  // European DD.MM.YYYY or DD/MM/YYYY or US MM/DD/YYYY
  const dmyMatch = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:[ T_]+(\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:[.,]\d+)?)?\s*(AM|PM)?)?$/i.exec(raw);
  if (dmyMatch) {
    const a = Number(dmyMatch[1]), b = Number(dmyMatch[2]), gy = Number(dmyMatch[3]);
    let gd = a, gm = b;
    if (!raw.includes(".") && b > 12 && a <= 12) {
      gm = a;
      gd = b;
    } else if (a > 12 && b <= 12) {
      gd = a;
      gm = b;
    }
    let hour = dmyMatch[4] ? Number(dmyMatch[4]) : 12;
    const minute = dmyMatch[5] ? Number(dmyMatch[5]) : 0;
    const second = dmyMatch[6] ? Number(dmyMatch[6]) : 0;
    const ampm = (dmyMatch[7] ?? "").toUpperCase();
    if (ampm === "PM" && hour < 12) hour += 12;
    if (ampm === "AM" && hour === 12) hour = 0;
    if (gm < 1 || gm > 12 || gd < 1 || gd > 31 || hour > 23 || minute > 59 || second > 59) return null;
    const date = tzMode === "utc"
      ? new Date(Date.UTC(gy, gm - 1, gd, hour, minute, second))
      : tehranWallClockToDate(gy, gm, gd, hour, minute, second);
    return finalizeParsedDate(date, tzMode);
  }

  void legacyIntervalIndexForHour;
  return null;
}

function checkRange(target: Exclude<WinccTarget, { scope: "ignore" }>, value: number): string | null {
  if (target.scope === "total") {
    const [min, max] = TOTAL_LIMITS;
    if (value < min || value > max) return `خارج از بازه مجاز دبی کل (${min}..${max})`;
    return null;
  }
  if (target.scope === "process") {
    const free = ["FIT-001", "LT-01", "LT-02"].includes(target.tag);
    if (!free) {
      const lim = PROCESS_LIMITS[target.tag];
      if (lim && (value < lim[0] || value > lim[1])) return `خارج از بازه ${target.tag} (${lim[0]}..${lim[1]})`;
    }
    return null;
  }
  const meta = MOTOR_PARAMS.find((p) => p.key === target.param);
  const lim = meta ? MOTOR_TYPE_LIMITS[meta.type] : undefined;
  if (lim && (value < lim[0] || value > lim[1])) return `خارج از بازه ${target.param} (${lim[0]}..${lim[1]})`;
  return null;
}

type TrendPair = {
  seriesName: string;
  timeCol: number;
  valCol: number;
};

function detectTrendPairs(headerRaw: string[]): TrendPair[] {
  const timeCols = new Map<string, number>();
  const valCols = new Map<string, { name: string; idx: number }>();

  for (let i = 0; i < headerRaw.length; i += 1) {
    const h = headerRaw[i].trim();
    const tm = /^(.+?)\s+(?:Time|Timestamp|DateTime)$/i.exec(h);
    if (tm) {
      timeCols.set(tm[1].trim().toLowerCase(), i);
      continue;
    }
    const vm = /^(.+?)\s+(?:ValueY|Value|Val)$/i.exec(h);
    if (vm) {
      valCols.set(vm[1].trim().toLowerCase(), { name: vm[1].trim(), idx: i });
    }
  }

  const pairs: TrendPair[] = [];
  for (const [key, valInfo] of valCols.entries()) {
    const timeIdx = timeCols.get(key);
    if (timeIdx !== undefined) {
      pairs.push({ seriesName: valInfo.name, timeCol: timeIdx, valCol: valInfo.idx });
    }
  }
  return pairs;
}

function addDaysGregorian(gDay: string, delta: number): string {
  const [y, m, d] = gDay.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d) + delta * 86400_000);
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export async function parseWinccFileToPreview(params: {
  fileName: string;
  buffer: Buffer;
  savedMappings?: Record<string, string>;
  overrideMappings?: Record<string, string>;
  tzMode?: WinccTzMode;
  samplingMode?: WinccSamplingMode;
  forcedTargetId?: string;
  onlyForcedTarget?: boolean;
}): Promise<WinccPreview> {
  const {
    fileName,
    savedMappings = {},
    overrideMappings = {},
    tzMode = "tehran",
    samplingMode = "hourly",
    forcedTargetId = "",
    onlyForcedTarget = false,
  } = params;

  let effectiveName = fileName;
  let effectiveBuf = params.buffer;
  if (/\.zip$/i.test(effectiveName)) {
    const extracted = await extractInnerFileFromZip(effectiveBuf);
    effectiveName = extracted.fileName;
    effectiveBuf = extracted.buffer;
  }

  const isXlsx = /\.xlsx$/i.test(effectiveName);
  let delimiter = ",";
  let rows: string[][];
  if (isXlsx) {
    rows = await parseXlsxRows(effectiveBuf);
  } else {
    const text = decodeWinccText(effectiveBuf);
    const parsed = parseCsvRows(text);
    delimiter = parsed.delimiter;
    rows = parsed.rows;
  }

  if (rows.length < 2) {
    throw new Error("فایل باید حداقل شامل یک سطر سرستون و یک سطر داده باشد");
  }

  const headerRaw = rows[0].map((c) => c.trim());
  const headerLower = headerRaw.map((c) => c.toLowerCase());
  const dataRows = rows.slice(1);
  const warnings: string[] = [];

  const isBulkCsv = ["day", "scope", "tag", "value"].every((k) => headerLower.includes(k));
  const trendPairs = !isBulkCsv ? detectTrendPairs(headerRaw) : [];
  const tagCol = headerLower.findIndex((h) => /^(varname|tagname|tag|name|پارس|نام تگ|تگ)$/.test(h));
  const valCol = headerLower.findIndex((h) => /^(varvalue|value|val|مقدار)$/.test(h));
  const timeCol = headerLower.findIndex((h) => /^(timestring|timestamp|datetime|time_string|date\/time|time|تاریخ و ساعت|زمان)$/.test(h));
  const dateCol = headerLower.findIndex((h) => /^(date|day|تاریخ)$/.test(h));
  const clockCol = headerLower.findIndex((h) => /^(time|clock|ساعت)$/.test(h));
  const validityCol = headerLower.findIndex((h) => /^(validity|quality|status)$/.test(h));

  const format: WinccPreview["format"] = isBulkCsv
    ? "bulk_csv"
    : trendPairs.length > 0
      ? "trend_pairs"
      : tagCol >= 0 && valCol >= 0 && (timeCol >= 0 || dateCol >= 0)
        ? "long"
        : "wide";

  // Sample timestamps to disambiguate 2-digit year order (YY/MM/DD vs DD/MM/YY)
  const tsSamples: string[] = [];
  const step = Math.max(1, Math.floor(dataRows.length / 500));
  const sampleTimeCol = format === "trend_pairs"
    ? trendPairs[0].timeCol
    : timeCol >= 0 ? timeCol : dateCol >= 0 ? dateCol : 0;
  for (let i = 0; i < dataRows.length && tsSamples.length < 500; i += step) {
    const s = dataRows[i][sampleTimeCol];
    if (s) tsSamples.push(s);
  }
  const twoDigitOrder = inferTwoDigitDateOrder(tsSamples);

  const tagStats = new Map<string, { count: number; samples: string[]; diagnostic: boolean }>();
  const recordMap = new Map<string, WinccNormalizedRecord>();
  const hourlyBuckets = new Map<string, WinccHourlyPoint>();

  const forcedTarget = forcedTargetId ? winccIdToTarget(forcedTargetId) : { scope: "ignore" as const };
  const hasForcedTarget = forcedTarget.scope !== "ignore";
  const singleSeries = (() => {
    if (!hasForcedTarget) return false;
    if (format === "trend_pairs") {
      return trendPairs.filter((p) => !isDiagnosticSeriesName(p.seriesName)).length === 1;
    }
    if (format === "wide") {
      const wTimeCol = timeCol >= 0 ? timeCol : dateCol >= 0 ? dateCol : 0;
      const wClockCol = timeCol < 0 && dateCol >= 0 && clockCol >= 0 && clockCol !== dateCol ? clockCol : -1;
      const dataCols = headerRaw.filter(
        (name, idx) => Boolean(name) && idx !== wTimeCol && idx !== wClockCol && !/^(validity|quality|status|time_ms|id|row)$/i.test(name) && !isDiagnosticSeriesName(name),
      );
      return dataCols.length === 1;
    }
    if (format === "long") {
      const distinct = new Set<string>();
      for (let i = 0; i < dataRows.length && distinct.size <= 2; i += 1) {
        const t = (dataRows[i][tagCol] ?? "").trim();
        if (t && !isDiagnosticSeriesName(t)) distinct.add(t);
      }
      return distinct.size <= 1;
    }
    return false;
  })();

  const resolveTag = (rawTag: string): { target: WinccTarget; autoMatched: boolean } => {
    if (overrideMappings[rawTag]) return { target: winccIdToTarget(overrideMappings[rawTag]), autoMatched: false };
    if (hasForcedTarget && !isDiagnosticSeriesName(rawTag)) {
      if (singleSeries) return { target: forcedTarget, autoMatched: true };
      const auto = autoMapWinccTag(rawTag);
      if (auto && winccTargetToId(auto) === forcedTargetId) return { target: auto, autoMatched: true };
      const saved = savedMappings[rawTag] ? winccIdToTarget(savedMappings[rawTag]) : null;
      if (saved && winccTargetToId(saved) === forcedTargetId) return { target: saved, autoMatched: false };
      if (onlyForcedTarget) return { target: { scope: "ignore" }, autoMatched: false };
    }
    if (savedMappings[rawTag]) return { target: winccIdToTarget(savedMappings[rawTag]), autoMatched: false };
    const auto = autoMapWinccTag(rawTag);
    return { target: auto ?? { scope: "ignore" }, autoMatched: Boolean(auto) };
  };

  const trackTag = (rawTag: string, sampleValue: string) => {
    let entry = tagStats.get(rawTag);
    if (!entry) {
      entry = { count: 0, samples: [], diagnostic: isDiagnosticSeriesName(rawTag) };
      tagStats.set(rawTag, entry);
    }
    entry.count += 1;
    if (entry.samples.length < 3 && sampleValue) entry.samples.push(sampleValue);
  };

  // Helper: feed one timestamped point from ANY non-bulk format
  const acceptPoint = (lineNo: number, rawTag: string, rawTime: string, ts: ParsedTimestamp, value: number) => {
    const { target } = resolveTag(rawTag);
    const targetId = winccTargetToId(target);

    // Distance from exact top-of-hour (:00:00), or nearest hour if within +-30s
    let targetHour = ts.wallHour;
    let calendarJalaliDay = ts.calendarJalaliDay;
    let calendarGregorianDay = ts.calendarGregorianDay;
    let offsetSec = ts.minute * 60 + ts.second;

    if (ts.minute === 59 && ts.second >= 30) {
      // 23:59:45 -> snaps to next hour (+1)
      offsetSec = 60 - ts.second;
      if (targetHour === 23) {
        targetHour = 0;
        calendarJalaliDay = addDaysToDay(calendarJalaliDay, 1);
        calendarGregorianDay = addDaysGregorian(calendarGregorianDay, 1);
      } else {
        targetHour += 1;
      }
    }

    // Hour 1..24 display mapping: 01:00..23:00 -> 1..23 on that day; 00:00 -> 24:00 of the ending day
    const isHourlyMatch = offsetSec <= 30;
    const isShiftHour = targetHour === 0 || targetHour === 6 || targetHour === 12 || targetHour === 18;
    const keepForHourly = isHourlyMatch || (samplingMode === "all" && target.scope !== "ignore");

    if (keepForHourly && (!onlyForcedTarget || !hasForcedTarget || targetId === forcedTargetId)) {
      const displayJDay = targetHour === 0 ? addDaysToDay(calendarJalaliDay, -1) : calendarJalaliDay;
      const displayGDay = targetHour === 0 ? addDaysGregorian(calendarGregorianDay, -1) : calendarGregorianDay;
      const hour1to24 = targetHour === 0 ? 24 : targetHour;
      const hourLabel = `${hour1to24}:00`;
      const bucketKey = `${rawTag}|${displayGDay}|${hour1to24}`;
      const existing = hourlyBuckets.get(bucketKey);
      if (!existing || offsetSec < existing.offsetSec) {
        hourlyBuckets.set(bucketKey, {
          lineNo,
          rawTag,
          targetId,
          rawTime,
          jalaliDay: displayJDay,
          gregorianDay: displayGDay,
          hour1to24,
          hourLabel,
          opDay: ts.day,
          intervalIndex: ts.intervalIndex,
          value,
          offsetSec,
        });
      }
    }

    if (target.scope === "ignore") return;
    if (onlyForcedTarget && hasForcedTarget && targetId !== forcedTargetId) return;

    if (samplingMode === "hourly" && !isHourlyMatch) return;
    if (samplingMode === "shifts" && !(isHourlyMatch && isShiftHour)) return;

    const rangeErr = checkRange(target, value);
    if (rangeErr) {
      if (warnings.length < 25) warnings.push(`سطر ${lineNo} (${rawTag}): ${rangeErr}`);
      return;
    }

    const targetTag = target.scope === "total" ? "TOTAL-FIT" : target.tag;
    const targetParam = target.scope === "motor" ? target.param : "";
    const slot = target.scope === "total" ? 0 : ts.intervalIndex;
    const key = `${target.scope}|${ts.day}|${slot}|${targetTag}|${targetParam}`;
    const isShiftAnchor = isHourlyMatch && isShiftHour;
    const prev = recordMap.get(key);
    // When multiple hours fall into the same 6-hour slot, prefer the exact shift anchor (12:00 / 18:00 / 00:00 / 06:00)
    if (!prev || isShiftAnchor || !prev.isShiftAnchor) {
      recordMap.set(key, {
        lineNo,
        rawTag,
        day: ts.day,
        intervalIndex: slot,
        intervalLabel: target.scope === "total" ? "روزانه" : INTERVALS[slot]?.label ?? String(slot),
        scope: target.scope,
        tag: targetTag,
        param: targetParam,
        value,
        isShiftAnchor,
      });
    }
  };

  if (format === "bulk_csv") {
    const idx = (k: string) => headerLower.indexOf(k);
    for (let i = 0; i < dataRows.length; i += 1) {
      const cells = dataRows[i];
      const lineNo = i + 2;
      const day = (cells[idx("day")] ?? "").trim();
      const intervalIndex = Number(cells[idx("interval")] ?? 0);
      const scope = (cells[idx("scope")] ?? "").trim().toLowerCase();
      const tag = (cells[idx("tag")] ?? "").trim();
      const param = (cells[idx("param")] ?? "").trim();
      const value = parseNumericValue(cells[idx("value")] ?? "", delimiter);
      if (!isValidJalaliDay(day) || !Number.isInteger(intervalIndex) || intervalIndex < 0 || intervalIndex >= INTERVALS.length || value === null) {
        if (warnings.length < 25) warnings.push(`سطر ${lineNo}: تاریخ، بازه یا مقدار معتبر نیست`);
        continue;
      }
      const rawTag = scope === "total" ? "TOTAL-FIT" : scope === "motor" ? `${tag}:${param}` : tag;
      trackTag(rawTag, String(value));
      const { target } = resolveTag(rawTag);
      const resolved: WinccTarget = target.scope !== "ignore"
        ? target
        : scope === "total"
          ? { scope: "total" }
          : scope === "process"
            ? { scope: "process", tag }
            : scope === "motor"
              ? { scope: "motor", tag, param }
              : { scope: "ignore" };
      if (resolved.scope === "ignore") continue;
      const rangeErr = checkRange(resolved, value);
      if (rangeErr) { if (warnings.length < 25) warnings.push(`سطر ${lineNo}: ${rangeErr}`); continue; }
      const targetTag = resolved.scope === "total" ? "TOTAL-FIT" : resolved.tag;
      const targetParam = resolved.scope === "motor" ? resolved.param : "";
      const key = `${resolved.scope}|${day}|${intervalIndex}|${targetTag}|${targetParam}`;
      recordMap.set(key, {
        lineNo,
        rawTag,
        day,
        intervalIndex,
        intervalLabel: INTERVALS[intervalIndex]?.label ?? String(intervalIndex),
        scope: resolved.scope,
        tag: targetTag,
        param: targetParam,
        value,
        isShiftAnchor: true,
      });
    }
  } else if (format === "trend_pairs") {
    for (let i = 0; i < dataRows.length; i += 1) {
      const cells = dataRows[i];
      const lineNo = i + 2;
      for (const pair of trendPairs) {
        const tsText = (cells[pair.timeCol] ?? "").trim();
        const rawVal = (cells[pair.valCol] ?? "").trim();
        if (!tsText || !rawVal) continue;
        trackTag(pair.seriesName, rawVal);
        if (samplingMode !== "all" && !isNearTopOfHourRaw(tsText)) continue;
        const ts = parseWinccTimestamp(tsText, tzMode, twoDigitOrder);
        if (!ts) {
          if (warnings.length < 25) warnings.push(`سطر ${lineNo} (${pair.seriesName}): زمان نامعتبر (${tsText})`);
          continue;
        }
        const value = parseNumericValue(rawVal, delimiter);
        if (value === null) {
          if (warnings.length < 25) warnings.push(`سطر ${lineNo} (${pair.seriesName}): مقدار غیرعددی (${rawVal})`);
          continue;
        }
        acceptPoint(lineNo, pair.seriesName, tsText, ts, value);
      }
    }
  } else if (format === "long") {
    for (let i = 0; i < dataRows.length; i += 1) {
      const cells = dataRows[i];
      const lineNo = i + 2;
      const rawTag = (cells[tagCol] ?? "").trim();
      const rawVal = (cells[valCol] ?? "").trim();
      if (!rawTag) continue;
      if (validityCol >= 0 && cells[validityCol] === "0") {
        if (warnings.length < 25) warnings.push(`سطر ${lineNo} (${rawTag}): وضعیت Validity=0 نادیده گرفته شد`);
        continue;
      }
      const tsText = timeCol >= 0
        ? (cells[timeCol] ?? "").trim()
        : `${(cells[dateCol] ?? "").trim()} ${(clockCol >= 0 ? cells[clockCol] : "12:00:00") ?? "12:00:00"}`.trim();
      trackTag(rawTag, rawVal);
      if (samplingMode !== "all" && !isNearTopOfHourRaw(tsText)) continue;
      const ts = parseWinccTimestamp(tsText, tzMode, twoDigitOrder);
      const value = parseNumericValue(rawVal, delimiter);
      if (!ts) { if (warnings.length < 25) warnings.push(`سطر ${lineNo} (${rawTag}): زمان نامعتبر (${tsText})`); continue; }
      if (value === null) { if (warnings.length < 25) warnings.push(`سطر ${lineNo} (${rawTag}): مقدار عددی نامعتبر (${rawVal})`); continue; }
      acceptPoint(lineNo, rawTag, tsText, ts, value);
    }
  } else {
    const wideTimeCol = timeCol >= 0 ? timeCol : dateCol >= 0 ? dateCol : 0;
    const wideClockCol = timeCol < 0 && dateCol >= 0 && clockCol >= 0 && clockCol !== dateCol ? clockCol : -1;
    const tagColumns = headerRaw
      .map((name, idx) => ({ name, idx }))
      .filter(({ name, idx }) => Boolean(name) && idx !== wideTimeCol && idx !== wideClockCol && !/^(validity|quality|status|time_ms|id|row)$/i.test(name));

    for (let i = 0; i < dataRows.length; i += 1) {
      const cells = dataRows[i];
      const lineNo = i + 2;
      const tsText = wideClockCol >= 0
        ? `${(cells[wideTimeCol] ?? "").trim()} ${(cells[wideClockCol] ?? "").trim()}`.trim()
        : (cells[wideTimeCol] ?? "").trim();
      if (samplingMode !== "all" && tsText && !isNearTopOfHourRaw(tsText)) {
        for (const col of tagColumns) {
          const rawVal = (cells[col.idx] ?? "").trim();
          if (rawVal) trackTag(col.name, rawVal);
        }
        continue;
      }
      const ts = parseWinccTimestamp(tsText, tzMode, twoDigitOrder);
      if (!ts) {
        if (tsText && warnings.length < 25) warnings.push(`سطر ${lineNo}: زمان نامعتبر (${tsText})`);
        continue;
      }
      for (const col of tagColumns) {
        const rawVal = (cells[col.idx] ?? "").trim();
        if (!rawVal) continue;
        trackTag(col.name, rawVal);
        const value = parseNumericValue(rawVal, delimiter);
        if (value === null) {
          if (warnings.length < 25) warnings.push(`سطر ${lineNo} (${col.name}): مقدار غیرعددی (${rawVal})`);
          continue;
        }
        acceptPoint(lineNo, col.name, tsText, ts, value);
      }
    }
  }

  // Filter out diagnostic-only series (like Connection Error) from hourlyRows unless explicitly mapped
  const hourlyRows = Array.from(hourlyBuckets.values())
    .filter((h) => !isDiagnosticSeriesName(h.rawTag) || h.targetId !== "ignore")
    .sort((a, b) => a.gregorianDay.localeCompare(b.gregorianDay) || a.hour1to24 - b.hour1to24 || a.rawTag.localeCompare(b.rawTag));

  const pivotMap = new Map<string, WinccHourlyPivotRow>();
  const hourlyCountByTag = new Map<string, number>();
  for (const h of hourlyRows) {
    hourlyCountByTag.set(h.rawTag, (hourlyCountByTag.get(h.rawTag) ?? 0) + 1);
    const pKey = `${h.rawTag}|${h.gregorianDay}`;
    let row = pivotMap.get(pKey);
    if (!row) {
      row = {
        jalaliDay: h.jalaliDay,
        gregorianDay: h.gregorianDay,
        rawTag: h.rawTag,
        targetId: h.targetId,
        hours: {},
        count: 0,
      };
      pivotMap.set(pKey, row);
    }
    if (row.hours[h.hour1to24] === undefined) row.count += 1;
    row.hours[h.hour1to24] = h.value;
  }
  const hourlyPivot = Array.from(pivotMap.values()).sort(
    (a, b) => a.gregorianDay.localeCompare(b.gregorianDay) || a.rawTag.localeCompare(b.rawTag),
  );

  const discoveredTags: WinccDiscoveredTag[] = Array.from(tagStats.entries()).map(([rawTag, info]) => {
    const { target, autoMatched } = resolveTag(rawTag);
    const targetId = winccTargetToId(target);
    if (!info.diagnostic && targetId === "ignore" && overrideMappings[rawTag] !== "ignore" && savedMappings[rawTag] !== "ignore") {
      warnings.push(`تگ نگاشت‌نشده: ${rawTag} (برای ثبت در پایگاه داده، تگ مقصد را انتخاب کنید)`);
    }
    return {
      rawTag,
      count: info.count,
      hourlyCount: hourlyCountByTag.get(rawTag) ?? 0,
      samples: info.samples,
      targetId,
      autoMatched,
      isDiagnostic: info.diagnostic,
    };
  });

  const records = Array.from(recordMap.values()).sort((a, b) => a.day.localeCompare(b.day) || a.intervalIndex - b.intervalIndex);
  const days = hourlyRows.length ? hourlyRows.map((h) => h.jalaliDay) : records.map((r) => r.day);
  const sortedDays = [...days].sort();

  return {
    fileName: effectiveName,
    format,
    delimiter,
    samplingMode,
    totalDataRows: dataRows.length,
    discoveredTags,
    hourlyRows,
    hourlyPivot,
    records,
    previewRows: records.slice(0, 60),
    warnings,
    minDay: sortedDays.length ? sortedDays[0] : null,
    maxDay: sortedDays.length ? sortedDays[sortedDays.length - 1] : null,
  };
}

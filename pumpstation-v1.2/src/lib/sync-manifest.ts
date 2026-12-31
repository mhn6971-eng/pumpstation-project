import { createHash } from "node:crypto";
import { MIRROR_COLLECTIONS, type MirrorCollectionName } from "./mirror-collections.ts";
import type { MirrorPayload } from "./mirror-payload.ts";

/**
 * مانیفست یکسان‌سازی: برای هر مجموعه، تعداد رکوردها و هش روی همهٔ رکوردها
 * بر اساس «کلید طبیعی» همان رکورد (همان کلیدی که آینه با آن upsert می‌کند) به‌همراه
 * هش محتوای کامل رکورد (بدون id محلی). دو سیستم فقط وقتی «کاملاً یکسان» اعلام
 * می‌شوند که مانیفست هر ۱۸ مجموعه‌شان در تعداد و هش دقیقاً برابر باشد.
 * این فایل عمداً فقط توابع خالص دارد تا در تست‌ها هم مستقیم قابل اجرا باشد.
 */

export type CollectionManifest = { count: number; hash: string };
export type SyncManifest = {
  version: string;
  collections: Record<MirrorCollectionName, CollectionManifest>;
};
export type CollectionDiff = {
  collection: MirrorCollectionName;
  localCount: number;
  peerCount: number;
  equal: boolean;
};

type Row = Record<string, unknown>;

function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") return Number.isFinite(value) ? JSON.stringify(value) : "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Row)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(String(value));
}

function rowContentHash(row: Row): string {
  const { id: _ignored, ...rest } = row;
  return createHash("sha256").update(stableStringify(rest), "utf8").digest("hex").slice(0, 16);
}

const IDENTITIES: Record<MirrorCollectionName, (row: Row) => string> = {
  shifts: (r) => `${r.key}`,
  settings: (r) => `${r.key}`,
  equipment: (r) => `${r.tag}`,
  motors: (r) => `${r.tag}`,
  motorStateLogs: (r) => `${r.tag}|${r.at}|${r.fromState}|${r.toState}`,
  processReadings: (r) => `${r.tag}|${r.day}|${r.intervalIndex}`,
  dailyTotals: (r) => `${r.day}`,
  motorReadings: (r) => `${r.tag}|${r.day}|${r.intervalIndex}|${r.param}`,
  operatorNotes: (r) => `${r.day}`,
  alerts: (r) => `${r.tag}|${r.param}|${r.day}|${r.at}`,
  motorServices: (r) => `${r.tag}|${r.day}|${r.hours}|${r.shiftKey}`,
  meggerTests: (r) => `${r.tag}|${r.day}|${r.shiftKey}|${r.testVoltage}`,
  oilChanges: (r) => `${r.tag}|${r.day}|${r.hours}|${r.shiftKey}`,
  equipmentReports: (r) => `${r.tag}|${r.kind}|${r.reason}|${r.shiftKey}`,
  pmTemplates: (r) => `${r.category}|${r.name}`,
  pmRecords: (r) => `${r.tag}|${r.day}|${r.templateName}|${r.stage}|${r.shiftKey}`,
  problems: (r) => `${r.shiftKey}|${r.text}`,
  reports: (r) => `${r.kind}|${r.day}|${r.title}|${r.shiftKey}`,
};

export function manifestFromMirror(payload: MirrorPayload): SyncManifest {
  const collections = {} as Record<MirrorCollectionName, CollectionManifest>;
  for (const name of MIRROR_COLLECTIONS) {
    const rows = ((payload[name] ?? []) as unknown as Row[]).filter((r) => r && typeof r === "object");
    const lines = rows.map((r) => `${IDENTITIES[name](r)}\t${rowContentHash(r)}`).sort();
    collections[name] = {
      count: rows.length,
      hash: createHash("sha256").update(lines.join("\n"), "utf8").digest("hex"),
    };
  }
  return { version: payload.version, collections };
}

/** مقایسهٔ ردیف‌به‌ردیف مانیفست دو سیستم؛ خروجی برای نمایش در پنل اتصال است. */
export function diffManifests(local: SyncManifest, peer: SyncManifest): CollectionDiff[] {
  return MIRROR_COLLECTIONS.map((name) => {
    const l = local.collections[name] ?? { count: 0, hash: "" };
    const p = peer.collections[name] ?? { count: 0, hash: "" };
    return {
      collection: name,
      localCount: l.count,
      peerCount: p.count,
      equal: l.count === p.count && l.hash === p.hash,
    };
  });
}

export function manifestsEqual(local: SyncManifest, peer: SyncManifest): boolean {
  return diffManifests(local, peer).every((d) => d.equal);
}

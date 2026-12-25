import { EQUIPMENT_SEED } from "./domain.ts";
import { isValidJalaliDay } from "./jalali.ts";

export const REPAIR_CATEGORIES = [
  { key: "mechanical", label: "مکانیک" },
  { key: "electrical", label: "برق" },
  { key: "services", label: "خدمات" },
  { key: "other", label: "سایر" },
] as const;
export type RepairCategory = (typeof REPAIR_CATEGORIES)[number]["key"];

export const REPAIR_STATUSES = [
  { key: "open", label: "باز (انجام نشده)" },
  { key: "closed", label: "بسته (انجام شد)" },
] as const;
export type RepairStatus = (typeof REPAIR_STATUSES)[number]["key"];

export type RepairRequestInput = {
  label?: unknown;
  equipmentTag?: unknown;
  requestDate?: unknown;
  requesterName?: unknown;
  requestDescription?: unknown;
  categories?: unknown;
  otherCategory?: unknown;
  status?: unknown;
};

const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

export function normalizeRepairStatus(value: unknown): RepairStatus {
  return value === "closed" ? "closed" : "open";
}

/** Validate and normalize only the requester half; maintenance handwriting is never collected. */
export function makeRepairRequest(input: RepairRequestInput, fallbackDay: string) {
  const label = text(input.label, 100);
  const equipmentTag = text(input.equipmentTag, 40);
  const equipment = EQUIPMENT_SEED.find((item) => item.tag === equipmentTag);
  const requestDate = text(input.requestDate, 10) || fallbackDay;
  const requesterName = text(input.requesterName, 100);
  const requestDescription = text(input.requestDescription, 2000);
  const categoriesRaw = Array.isArray(input.categories) ? input.categories : [];
  const allowed = new Set<string>(REPAIR_CATEGORIES.map((item) => item.key));
  const categories = [...new Set(categoriesRaw.map((item) => String(item)).filter((item): item is RepairCategory => allowed.has(item)))];
  const otherCategory = categories.includes("other") ? text(input.otherCategory, 120) : "";
  const status = normalizeRepairStatus(input.status);

  if (!label) throw new Error("برای پیدا کردن فرم در آینده، نام دلخواه دستگاه/فرم را وارد کنید");
  if (!equipment) throw new Error("تجهیز مرتبط را انتخاب کنید");
  if (!isValidJalaliDay(requestDate)) throw new Error("تاریخ درخواست شمسی معتبر نیست");
  if (!requesterName) throw new Error("نام درخواست‌کننده را وارد کنید");
  if (!requestDescription) throw new Error("شرح درخواست تعمیرات را وارد کنید");
  if (!categories.length) throw new Error("بخش موردنیاز تعمیرات را انتخاب کنید");
  if (categories.includes("other") && !otherCategory) throw new Error("برای گزینهٔ «سایر»، نوع تعمیرات را بنویسید");

  const title = `فرم تعمیرات — ${label}`;
  return {
    kind: "repair_request" as const,
    title,
    day: requestDate,
    payload: {
      label,
      equipmentTag: equipment.tag,
      equipmentName: equipment.name,
      deviceName: label,
      requestDate,
      requesterName,
      requestingUnit: "ایستگاه پمپاژ زیرزمینی",
      requestDescription,
      categories,
      otherCategory,
      status,
    },
  };
}

import { getSessionUser } from "@/lib/auth";
import { badRequest, errorResponse } from "@/lib/errors";
import { ensureSeed } from "@/db/seed";
import { commitWinccPreview, readSavedWinccMappings } from "@/lib/wincc-commit";
import {
  getWinccTargetOptions,
  parseWinccFileToPreview,
  type WinccSamplingMode,
  type WinccTzMode,
} from "@/lib/wincc-import";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export async function GET() {
  const user = await getSessionUser();
  if (!user) return Response.json({ ok: false, error: "ابتدا وارد سامانه شوید" }, { status: 401 });
  await ensureSeed();
  const savedMappings = await readSavedWinccMappings();
  return Response.json(
    { ok: true, savedMappings, targetOptions: getWinccTargetOptions() },
    { headers: { "cache-control": "no-store" } },
  );
}

type ParsedRequestPayload = {
  mode: "preview" | "commit";
  fileName: string;
  buffer: Buffer;
  tzMode: WinccTzMode;
  samplingMode: WinccSamplingMode;
  mappings: Record<string, string>;
  saveMappings: boolean;
  forcedTargetId: string;
  onlyForcedTarget: boolean;
};

async function parseUploadRequest(request: Request): Promise<ParsedRequestPayload> {
  const ct = (request.headers.get("content-type") ?? "").toLowerCase();
  if (ct.includes("multipart/form-data")) {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File) || !file.name) {
      throw badRequest("فایل خروجی WinCC انتخاب نشده است");
    }
    if (file.size > MAX_UPLOAD_BYTES) throw badRequest("حجم فایل بیش از ۵۰ مگابایت است");
    const buffer = Buffer.from(await file.arrayBuffer());
    if (!buffer.length) throw badRequest("فایل انتخاب‌شده خالی است");

    const mode = form.get("mode") === "commit" ? "commit" : "preview";
    const tzMode: WinccTzMode = form.get("tzMode") === "utc" ? "utc" : "tehran";
    const rawSampling = String(form.get("samplingMode") ?? "hourly");
    const samplingMode: WinccSamplingMode = rawSampling === "shifts" ? "shifts" : rawSampling === "all" ? "all" : "hourly";
    const forcedTargetId = String(form.get("forcedTargetId") ?? "").trim();
    const onlyForcedTarget = form.get("onlyForcedTarget") === "true";
    const saveMappings = forcedTargetId ? form.get("saveMappings") === "true" : form.get("saveMappings") !== "false";

    let mappings: Record<string, string> = {};
    const rawMap = form.get("mappings");
    if (typeof rawMap === "string" && rawMap.trim()) {
      try {
        const parsed = JSON.parse(rawMap) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            if (typeof v === "string") mappings[k] = v;
          }
        }
      } catch {
        mappings = {};
      }
    }
    return { mode, fileName: file.name, buffer, tzMode, samplingMode, mappings, saveMappings, forcedTargetId, onlyForcedTarget };
  }

  const body = await request.json().catch(() => null) as {
    mode?: "preview" | "commit";
    fileName?: string;
    contentBase64?: string;
    tzMode?: WinccTzMode;
    samplingMode?: WinccSamplingMode;
    mappings?: Record<string, string>;
    saveMappings?: boolean;
    forcedTargetId?: string;
    onlyForcedTarget?: boolean;
  } | null;

  if (!body || typeof body.contentBase64 !== "string" || !body.fileName) {
    throw badRequest("فایل خروجی WinCC انتخاب نشده است");
  }
  const buffer = Buffer.from(body.contentBase64, "base64");
  if (!buffer.length) throw badRequest("فایل انتخاب‌شده خالی است");
  if (buffer.length > MAX_UPLOAD_BYTES) throw badRequest("حجم فایل بیش از ۵۰ مگابایت است");

  const mode = body.mode === "commit" ? "commit" : "preview";
  const tzMode: WinccTzMode = body.tzMode === "utc" ? "utc" : "tehran";
  const samplingMode: WinccSamplingMode = body.samplingMode === "shifts" ? "shifts" : body.samplingMode === "all" ? "all" : "hourly";
  const mappings = body.mappings && typeof body.mappings === "object" ? body.mappings : {};
  const forcedTargetId = typeof body.forcedTargetId === "string" ? body.forcedTargetId.trim() : "";
  return {
    mode,
    fileName: body.fileName,
    buffer,
    tzMode,
    samplingMode,
    mappings,
    saveMappings: forcedTargetId ? body.saveMappings === true : body.saveMappings !== false,
    forcedTargetId,
    onlyForcedTarget: Boolean(body.onlyForcedTarget),
  };
}

export async function POST(request: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return Response.json({ ok: false, error: "ابتدا وارد سامانه شوید" }, { status: 401 });
    await ensureSeed();

    const parsed = await parseUploadRequest(request);
    const savedMappings = await readSavedWinccMappings();

    let preview;
    try {
      preview = await parseWinccFileToPreview({
        fileName: parsed.fileName,
        buffer: parsed.buffer,
        savedMappings,
        overrideMappings: parsed.mappings,
        tzMode: parsed.tzMode,
        samplingMode: parsed.samplingMode,
        forcedTargetId: parsed.forcedTargetId,
        onlyForcedTarget: parsed.onlyForcedTarget,
      });
    } catch (err) {
      throw badRequest(err instanceof Error ? err.message : "خطا در خواندن فایل خروجی WinCC");
    }

    if (parsed.mode === "preview") {
      return Response.json({
        ok: true,
        preview: {
          ...preview,
          validRecordCount: preview.records.length,
          hourlyCount: preview.hourlyRows.length,
          records: undefined,
        },
        targetOptions: getWinccTargetOptions(),
      });
    }

    const res = await commitWinccPreview({
      preview,
      samplingMode: parsed.samplingMode,
      savedMappings,
      overrideMappings: parsed.mappings,
      saveMappings: parsed.saveMappings,
      userKey: user.key,
      fileName: parsed.fileName,
      sourceLabel: parsed.forcedTargetId ? `بارگذاری تگ (${parsed.forcedTargetId})` : undefined,
    });
    return Response.json(res);
  } catch (error) {
    return errorResponse(error, { source: "wincc-import", path: "/api/wincc-import" });
  }
}

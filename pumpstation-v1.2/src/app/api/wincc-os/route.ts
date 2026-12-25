import { ensureSeed } from "@/db/seed";
import { getSessionUser } from "@/lib/auth";
import { badRequest, errorResponse, forbidden } from "@/lib/errors";
import { jalaliNow } from "@/lib/jalali";
import { logActivity } from "@/lib/state";
import { commitWinccPreview, readSavedWinccMappings } from "@/lib/wincc-commit";
import { getWinccTargetOptions, parseWinccFileToPreview, type WinccSamplingMode, type WinccTzMode } from "@/lib/wincc-import";
import {
  computeBufferSha256,
  DEFAULT_WINCC_OS_CONFIG,
  disconnectOsShare,
  discoverWindowsShareCandidates,
  evaluateWinccStaleStatus,
  listWinccOsFolderFiles,
  loadOsFolderCredentials,
  pickWindowsFolderDialog,
  readWinccOsFolderFile,
  saveOsFolderCredentials,
  validateWinccFolderPath,
  type WinccOsFolderConfig,
} from "@/lib/wincc-os";
import { executeWinccOsPollBatch, publicOsConfig, readOsConfig, writeOsConfig } from "@/lib/wincc-os-service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return Response.json({ ok: false, error: "ابتدا وارد سامانه شوید" }, { status: 401 });
    await ensureSeed();

    const nodeRole = process.env.PUMPSTATION_NODE_ROLE === "secondary" ? "secondary" : "primary";
    const config = await readOsConfig();
    const url = new URL(request.url);
    if (url.searchParams.get("summary") === "1") {
      return Response.json(
        {
          ok: true,
          nodeRole,
          configured: Boolean(config.folderPath.trim()),
          autoPollEnabled: config.autoPollEnabled,
          autoPollMinutes: config.autoPollMinutes,
          lastPollAt: config.lastPollAt,
          lastSuccessImportAt: config.lastSuccessImportAt,
          lastStatus: config.lastStatus,
          staleStatus: evaluateWinccStaleStatus(config),
        },
        { headers: { "cache-control": "no-store" } },
      );
    }
    const scan = url.searchParams.get("scan") === "1";

    if (!scan || !config.folderPath.trim() || nodeRole !== "primary") {
      return Response.json(
        { ok: true, nodeRole, config: publicOsConfig(config), files: [], connected: config.lastStatus === "connected" },
        { headers: { "cache-control": "no-store" } },
      );
    }

    const creds = loadOsFolderCredentials();
    const scanRes = await listWinccOsFolderFiles(config, creds);
    const updatedConfig: WinccOsFolderConfig = {
      ...config,
      lastStatus: scanRes.connected ? "connected" : "error",
      lastCheckedAt: jalaliNow(),
      lastError: scanRes.error ?? "",
    };
    await writeOsConfig(updatedConfig);

    return Response.json(
      {
        ok: true,
        nodeRole,
        config: publicOsConfig(updatedConfig),
        connected: scanRes.connected,
        shareRoot: scanRes.shareRoot,
        files: scanRes.files,
        error: scanRes.error,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error, { source: "wincc-os", path: "/api/wincc-os" });
  }
}

export async function POST(request: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return Response.json({ ok: false, error: "ابتدا وارد سامانه شوید" }, { status: 401 });
    await ensureSeed();

    if (process.env.PUMPSTATION_NODE_ROLE === "secondary") {
      throw badRequest("اتصال مستقیم به پوشهٔ اشتراکی OS/WinCC فقط در سیستم ۱ (اصلی) فعال است");
    }

    const body = await request.json().catch(() => null) as {
      action?: "saveConfig" | "test" | "disconnect" | "previewFile" | "importFile" | "importNew" | "autoPoll" | "discoverShares" | "browseFolder";
      osLabel?: string;
      folderPath?: string;
      username?: string;
      password?: string;
      clearPassword?: boolean;
      autoPollEnabled?: boolean;
      autoPollMinutes?: number;
      staleWarnMinutes?: number;
      tzMode?: WinccTzMode;
      samplingMode?: WinccSamplingMode;
      fileName?: string;
      mappings?: Record<string, string>;
      saveMappings?: boolean;
      forcedTargetId?: string;
      onlyForcedTarget?: boolean;
    } | null;

    if (!body || !body.action) throw badRequest("عملیات مشخص نشده است");

    const adminOnlyActions = new Set(["saveConfig", "disconnect", "discoverShares", "browseFolder"]);
    if (adminOnlyActions.has(body.action) && user.role !== "admin") {
      throw forbidden("تغییر تنظیمات پوشهٔ OS فقط برای مدیر سامانه مجاز است");
    }

    const curConfig = await readOsConfig();

    if (body.action === "discoverShares") {
      const candidates = await discoverWindowsShareCandidates();
      return Response.json({ ok: true, candidates });
    }

    if (body.action === "browseFolder") {
      const picked = await pickWindowsFolderDialog(body.folderPath || curConfig.folderPath || "");
      return Response.json({ ok: true, ...picked });
    }

    if (body.action === "disconnect") {
      await disconnectOsShare(curConfig.folderPath);
      saveOsFolderCredentials(null);
      const next: WinccOsFolderConfig = {
        ...DEFAULT_WINCC_OS_CONFIG,
        knownHashes: curConfig.knownHashes,
        importedFiles: curConfig.importedFiles,
      };
      await writeOsConfig(next);
      await logActivity(user.key, "قطع اتصال پوشه OS", curConfig.folderPath || "پوشهٔ OS");
      return Response.json({ ok: true, config: publicOsConfig(next), connected: false, files: [] });
    }

    if (body.action === "saveConfig") {
      let safePath: string;
      try {
        safePath = validateWinccFolderPath(body.folderPath ?? "");
      } catch (err) {
        throw badRequest(err instanceof Error ? err.message : "مسیر پوشه نامعتبر است");
      }

      const nextUser = typeof body.username === "string" ? body.username.trim() : curConfig.username;
      const existingCreds = loadOsFolderCredentials();
      const nextPass = body.clearPassword
        ? ""
        : typeof body.password === "string" && body.password.length > 0
          ? body.password
          : existingCreds?.password ?? "";

      const creds = nextUser || nextPass ? { username: nextUser, password: nextPass } : null;
      const credSaved = saveOsFolderCredentials(creds);
      if (creds && !credSaved) {
        throw badRequest("کلید رمزنگاری سرور ماندگار نیست؛ ذخیره‌سازی رمز پوشه ممکن نشد");
      }

      const nextConfig: WinccOsFolderConfig = {
        ...curConfig,
        osLabel: typeof body.osLabel === "string" && body.osLabel.trim() ? body.osLabel.trim().slice(0, 60) : "سیستم OS / WinCC",
        folderPath: safePath,
        username: nextUser,
        autoPollEnabled: typeof body.autoPollEnabled === "boolean" ? body.autoPollEnabled : curConfig.autoPollEnabled,
        autoPollMinutes: body.autoPollMinutes !== undefined
          ? Math.max(1, Math.min(240, Math.round(Number(body.autoPollMinutes) || 15)))
          : curConfig.autoPollMinutes,
        staleWarnMinutes: body.staleWarnMinutes !== undefined
          ? Math.max(15, Math.min(1440, Math.round(Number(body.staleWarnMinutes) || 120)))
          : curConfig.staleWarnMinutes,
        tzMode: body.tzMode === "utc" ? "utc" : body.tzMode === "tehran" ? "tehran" : curConfig.tzMode,
        samplingMode: body.samplingMode === "shifts" ? "shifts" : body.samplingMode === "all" ? "all" : body.samplingMode === "hourly" ? "hourly" : curConfig.samplingMode,
      };

      const scanRes = await listWinccOsFolderFiles(nextConfig, creds);
      nextConfig.lastStatus = scanRes.connected ? "connected" : "error";
      nextConfig.lastCheckedAt = jalaliNow();
      nextConfig.lastError = scanRes.error ?? "";
      await writeOsConfig(nextConfig);

      await logActivity(
        user.key,
        "تنظیم پوشه اشتراکی OS",
        `${safePath} (${scanRes.connected ? `متصل، ${scanRes.files.length} فایل` : scanRes.error ?? "خطا"})`,
      );

      return Response.json({
        ok: true,
        config: publicOsConfig(nextConfig),
        connected: scanRes.connected,
        shareRoot: scanRes.shareRoot,
        files: scanRes.files,
        error: scanRes.error,
      });
    }

    if (body.action === "test") {
      if (!curConfig.folderPath.trim()) throw badRequest("ابتدا مسیر پوشهٔ اشتراکی OS را وارد و ذخیره کنید");
      const creds = loadOsFolderCredentials();
      const scanRes = await listWinccOsFolderFiles(curConfig, creds);
      const nextConfig: WinccOsFolderConfig = {
        ...curConfig,
        lastStatus: scanRes.connected ? "connected" : "error",
        lastCheckedAt: jalaliNow(),
        lastError: scanRes.error ?? "",
      };
      await writeOsConfig(nextConfig);
      return Response.json({
        ok: true,
        config: publicOsConfig(nextConfig),
        connected: scanRes.connected,
        shareRoot: scanRes.shareRoot,
        files: scanRes.files,
        error: scanRes.error,
      });
    }

    const tzMode: WinccTzMode = body.tzMode === "utc" ? "utc" : body.tzMode === "tehran" ? "tehran" : curConfig.tzMode;
    const samplingMode: WinccSamplingMode = body.samplingMode === "shifts"
      ? "shifts"
      : body.samplingMode === "all"
        ? "all"
        : body.samplingMode === "hourly"
          ? "hourly"
          : curConfig.samplingMode;
    const overrideMappings = body.mappings && typeof body.mappings === "object" ? body.mappings : {};
    const saveMappings = body.saveMappings !== false;
    const creds = loadOsFolderCredentials();
    const savedMappings = await readSavedWinccMappings();

    const forcedTargetId = typeof body.forcedTargetId === "string" ? body.forcedTargetId.trim() : "";
    const onlyForcedTarget = Boolean(body.onlyForcedTarget);

    if (body.action === "previewFile") {
      if (!body.fileName) throw badRequest("نام فایل مشخص نشده است");
      let fileData;
      try {
        fileData = await readWinccOsFolderFile(curConfig, creds, body.fileName);
      } catch (err) {
        throw badRequest(err instanceof Error ? err.message : "خواندن فایل از پوشهٔ OS ناموفق بود");
      }
      const preview = await parseWinccFileToPreview({
        fileName: fileData.fileName,
        buffer: fileData.buffer,
        savedMappings,
        overrideMappings,
        tzMode,
        samplingMode,
        forcedTargetId,
        onlyForcedTarget,
      });
      return Response.json({
        ok: true,
        sourceFileName: fileData.fileName,
        preview: {
          ...preview,
          validRecordCount: preview.records.length,
          hourlyCount: preview.hourlyRows.length,
          records: undefined,
        },
        targetOptions: getWinccTargetOptions(),
      });
    }

    if (body.action === "importFile") {
      if (!body.fileName) throw badRequest("نام فایل مشخص نشده است");
      let fileData;
      try {
        fileData = await readWinccOsFolderFile(curConfig, creds, body.fileName);
      } catch (err) {
        throw badRequest(err instanceof Error ? err.message : "خواندن فایل از پوشهٔ OS ناموفق بود");
      }
      const sha256 = computeBufferSha256(fileData.buffer);
      const preview = await parseWinccFileToPreview({
        fileName: fileData.fileName,
        buffer: fileData.buffer,
        savedMappings,
        overrideMappings,
        tzMode,
        samplingMode,
        forcedTargetId,
        onlyForcedTarget,
      });
      const res = await commitWinccPreview({
        preview,
        samplingMode,
        savedMappings,
        overrideMappings,
        saveMappings: forcedTargetId ? Boolean(body.saveMappings === true) : saveMappings,
        userKey: user.key,
        fileName: fileData.fileName,
        sourceLabel: forcedTargetId ? `پوشه اشتراکی OS (${forcedTargetId})` : "پوشه اشتراکی OS",
      });
      const nowStr = jalaliNow();
      const nextConfig: WinccOsFolderConfig = {
        ...curConfig,
        lastStatus: "connected",
        lastCheckedAt: nowStr,
        lastError: "",
        lastSuccessImportAt: nowStr,
        lastSuccessImportMs: Date.now(),
        knownHashes: { ...curConfig.knownHashes, [sha256]: fileData.fileName },
        importedFiles: {
          ...curConfig.importedFiles,
          [fileData.fileName]: {
            size: fileData.size,
            mtimeMs: fileData.mtimeMs,
            importedAt: nowStr,
            hourlySaved: res.result.hourlySaved,
            sha256,
          },
        },
      };
      await writeOsConfig(nextConfig);
      const scanRes = await listWinccOsFolderFiles(nextConfig, creds);
      return Response.json({
        ...res,
        config: publicOsConfig(nextConfig),
        files: scanRes.files,
      });
    }

    if (body.action === "importNew" || body.action === "autoPoll") {
      try {
        const result = await executeWinccOsPollBatch({
          isAuto: body.action === "autoPoll",
          userKey: user.key,
          tzMode,
          samplingMode,
          overrideMappings,
          saveMappings,
        });
        return Response.json(result);
      } catch (err) {
        throw badRequest(err instanceof Error ? err.message : "دریافت فایل‌های جدید از پوشهٔ OS ناموفق بود");
      }
    }

    throw badRequest("عملیات پشتیبانی نمی‌شود");
  } catch (error) {
    return errorResponse(error, { source: "wincc-os", path: "/api/wincc-os" });
  }
}

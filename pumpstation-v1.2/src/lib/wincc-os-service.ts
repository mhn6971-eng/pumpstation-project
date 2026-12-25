import { eq } from "drizzle-orm";
import { db } from "@/db";
import { settings } from "@/db/schema";
import { withIdempotencyLock } from "@/lib/idempotency-lock";
import { jalaliNow } from "@/lib/jalali";
import { commitWinccPreview, readSavedWinccMappings } from "@/lib/wincc-commit";
import { parseWinccFileToPreview, type WinccSamplingMode, type WinccTzMode } from "@/lib/wincc-import";
import {
  computeBufferSha256,
  DEFAULT_WINCC_OS_CONFIG,
  evaluateWinccStaleStatus,
  hasOsFolderPassword,
  isDuplicateOsFile,
  listWinccOsFolderFiles,
  loadOsFolderCredentials,
  pruneKnownHashes,
  readWinccOsFolderFile,
  WINCC_OS_CONFIG_KEY,
  type WinccOsFileItem,
  type WinccOsFolderConfig,
} from "@/lib/wincc-os";

export async function readOsConfig(): Promise<WinccOsFolderConfig> {
  const row = (await db.select().from(settings).where(eq(settings.key, WINCC_OS_CONFIG_KEY)).limit(1))[0];
  if (!row || !row.value || typeof row.value !== "object" || Array.isArray(row.value)) {
    return { ...DEFAULT_WINCC_OS_CONFIG };
  }
  const v = row.value as Partial<WinccOsFolderConfig>;
  return {
    osLabel: typeof v.osLabel === "string" && v.osLabel.trim() ? v.osLabel : DEFAULT_WINCC_OS_CONFIG.osLabel,
    folderPath: typeof v.folderPath === "string" ? v.folderPath : "",
    username: typeof v.username === "string" ? v.username : "",
    lastStatus: v.lastStatus === "connected" || v.lastStatus === "error" ? v.lastStatus : "not_configured",
    lastCheckedAt: typeof v.lastCheckedAt === "string" ? v.lastCheckedAt : "",
    lastError: typeof v.lastError === "string" ? v.lastError : "",
    autoPollEnabled: Boolean(v.autoPollEnabled),
    autoPollMinutes: Number.isFinite(Number(v.autoPollMinutes)) ? Math.max(1, Math.min(240, Math.round(Number(v.autoPollMinutes)))) : 15,
    staleWarnMinutes: Number.isFinite(Number(v.staleWarnMinutes)) ? Math.max(15, Math.min(1440, Math.round(Number(v.staleWarnMinutes)))) : 120,
    tzMode: v.tzMode === "utc" ? "utc" : "tehran",
    samplingMode: v.samplingMode === "shifts" ? "shifts" : v.samplingMode === "all" ? "all" : "hourly",
    lastPollAt: typeof v.lastPollAt === "string" ? v.lastPollAt : "",
    lastPollMs: Number.isFinite(Number(v.lastPollMs)) ? Number(v.lastPollMs) : 0,
    lastSuccessImportAt: typeof v.lastSuccessImportAt === "string" ? v.lastSuccessImportAt : "",
    lastSuccessImportMs: Number.isFinite(Number(v.lastSuccessImportMs)) ? Number(v.lastSuccessImportMs) : 0,
    knownHashes: v.knownHashes && typeof v.knownHashes === "object" && !Array.isArray(v.knownHashes)
      ? v.knownHashes
      : {},
    importedFiles: v.importedFiles && typeof v.importedFiles === "object" && !Array.isArray(v.importedFiles)
      ? v.importedFiles
      : {},
  };
}

export async function writeOsConfig(config: WinccOsFolderConfig) {
  const clean: WinccOsFolderConfig = {
    ...config,
    knownHashes: pruneKnownHashes(config.knownHashes),
  };
  await db.insert(settings).values({ key: WINCC_OS_CONFIG_KEY, value: clean }).onConflictDoUpdate({
    target: settings.key,
    set: { value: clean },
  });
}

export function publicOsConfig(config: WinccOsFolderConfig) {
  return {
    osLabel: config.osLabel,
    folderPath: config.folderPath,
    username: config.username,
    hasPassword: hasOsFolderPassword(),
    lastStatus: config.lastStatus,
    lastCheckedAt: config.lastCheckedAt,
    lastError: config.lastError,
    autoPollEnabled: config.autoPollEnabled,
    autoPollMinutes: config.autoPollMinutes,
    staleWarnMinutes: config.staleWarnMinutes,
    tzMode: config.tzMode,
    samplingMode: config.samplingMode,
    lastPollAt: config.lastPollAt,
    lastPollMs: config.lastPollMs,
    lastSuccessImportAt: config.lastSuccessImportAt,
    lastSuccessImportMs: config.lastSuccessImportMs,
    staleStatus: evaluateWinccStaleStatus(config),
    importedCount: Object.keys(config.importedFiles ?? {}).length,
  };
}

export type WinccOsPollBatchResult = {
  ok: true;
  skipped?: boolean;
  connected: boolean;
  importedFilesCount: number;
  hourlySavedTotal: number;
  skippedDuplicates: number;
  errors: string[];
  message: string;
  config: ReturnType<typeof publicOsConfig>;
  files: WinccOsFileItem[];
};

export async function executeWinccOsPollBatch(params: {
  isAuto: boolean;
  userKey: string;
  tzMode?: WinccTzMode;
  samplingMode?: WinccSamplingMode;
  overrideMappings?: Record<string, string>;
  saveMappings?: boolean;
  respectSchedule?: boolean;
}): Promise<WinccOsPollBatchResult> {
  return withIdempotencyLock("wincc-os-poll", async () => {
    const curConfig = await readOsConfig();
    if (params.isAuto && (!curConfig.folderPath.trim() || !curConfig.autoPollEnabled)) {
      return {
        ok: true,
        skipped: true,
        connected: false,
        importedFilesCount: 0,
        hourlySavedTotal: 0,
        skippedDuplicates: 0,
        errors: [],
        message: "پایش خودکار غیرفعال یا مسیر تنظیم نشده است",
        config: publicOsConfig(curConfig),
        files: [],
      };
    }

    if (params.respectSchedule && curConfig.lastPollMs > 0) {
      const dueMs = Math.max(60_000, curConfig.autoPollMinutes * 60_000);
      if (Date.now() - curConfig.lastPollMs < dueMs - 2_000) {
        return {
          ok: true,
          skipped: true,
          connected: curConfig.lastStatus === "connected",
          importedFilesCount: 0,
          hourlySavedTotal: 0,
          skippedDuplicates: 0,
          errors: [],
          message: "هنوز زمان پایش بعدی نرسیده است",
          config: publicOsConfig(curConfig),
          files: [],
        };
      }
    }

    const creds = loadOsFolderCredentials();
    const scanRes = await listWinccOsFolderFiles(curConfig, creds);
    const nowStr = jalaliNow();
    const nowMs = Date.now();
    if (!scanRes.connected) {
      if (params.isAuto) {
        const failedConfig: WinccOsFolderConfig = {
          ...curConfig,
          lastStatus: "error",
          lastCheckedAt: nowStr,
          lastPollAt: nowStr,
          lastPollMs: nowMs,
          lastError: scanRes.error || "پوشهٔ اشتراکی OS در دسترس نیست",
        };
        await writeOsConfig(failedConfig);
        return {
          ok: true,
          connected: false,
          importedFilesCount: 0,
          hourlySavedTotal: 0,
          skippedDuplicates: 0,
          errors: [scanRes.error || "پوشهٔ اشتراکی OS در دسترس نیست"],
          message: scanRes.error || "پوشهٔ اشتراکی OS در دسترس نیست",
          config: publicOsConfig(failedConfig),
          files: [],
        };
      }
      throw new Error(scanRes.error || "پوشهٔ اشتراکی OS در دسترس نیست");
    }

    const pending = scanRes.files.filter((f) => !f.alreadyImported);
    if (pending.length === 0) {
      const polledConfig: WinccOsFolderConfig = {
        ...curConfig,
        lastStatus: "connected",
        lastCheckedAt: nowStr,
        lastPollAt: nowStr,
        lastPollMs: nowMs,
        lastError: "",
      };
      await writeOsConfig(polledConfig);
      return {
        ok: true,
        connected: true,
        importedFilesCount: 0,
        hourlySavedTotal: 0,
        skippedDuplicates: 0,
        errors: [],
        message: "فایل جدیدی در پوشهٔ اشتراکی OS یافت نشد؛ همهٔ فایل‌ها قبلاً وارد شده‌اند",
        files: scanRes.files,
        config: publicOsConfig(polledConfig),
      };
    }

    const tzMode = params.tzMode ?? curConfig.tzMode ?? "tehran";
    const samplingMode = params.samplingMode ?? curConfig.samplingMode ?? "hourly";
    const overrideMappings = params.overrideMappings ?? {};
    const saveMappings = params.saveMappings !== false;

    const nextConfig: WinccOsFolderConfig = {
      ...curConfig,
      importedFiles: { ...curConfig.importedFiles },
      knownHashes: { ...curConfig.knownHashes },
    };
    let hourlySavedTotal = 0;
    let importedFilesCount = 0;
    let skippedDuplicates = 0;
    const errors: string[] = [];

    for (const item of pending) {
      try {
        const fileData = await readWinccOsFolderFile(nextConfig, creds, item.name);
        const sha256 = computeBufferSha256(fileData.buffer);
        if (isDuplicateOsFile(nextConfig, fileData.fileName, fileData.size, fileData.mtimeMs, sha256)) {
          skippedDuplicates += 1;
          nextConfig.importedFiles[fileData.fileName] = {
            size: fileData.size,
            mtimeMs: fileData.mtimeMs,
            importedAt: nowStr,
            hourlySaved: 0,
            sha256,
          };
          continue;
        }
        const latestSaved = await readSavedWinccMappings();
        const preview = await parseWinccFileToPreview({
          fileName: fileData.fileName,
          buffer: fileData.buffer,
          savedMappings: latestSaved,
          overrideMappings,
          tzMode,
          samplingMode,
        });
        const res = await commitWinccPreview({
          preview,
          samplingMode,
          savedMappings: latestSaved,
          overrideMappings,
          saveMappings,
          userKey: params.userKey,
          fileName: fileData.fileName,
          sourceLabel: params.isAuto ? "پایش خودکار پوشه OS" : "پوشه اشتراکی OS",
        });
        hourlySavedTotal += res.result.hourlySaved;
        importedFilesCount += 1;
        nextConfig.knownHashes[sha256] = fileData.fileName;
        nextConfig.importedFiles[fileData.fileName] = {
          size: fileData.size,
          mtimeMs: fileData.mtimeMs,
          importedAt: nowStr,
          hourlySaved: res.result.hourlySaved,
          sha256,
        };
      } catch (err) {
        errors.push(`${item.name}: ${err instanceof Error ? err.message : "خطا"}`);
      }
    }

    nextConfig.lastStatus = "connected";
    nextConfig.lastCheckedAt = nowStr;
    nextConfig.lastPollAt = nowStr;
    nextConfig.lastPollMs = nowMs;
    if (importedFilesCount > 0) {
      nextConfig.lastSuccessImportAt = nowStr;
      nextConfig.lastSuccessImportMs = Date.now();
    }
    nextConfig.lastError = errors.join(" | ");
    await writeOsConfig(nextConfig);
    const afterScan = await listWinccOsFolderFiles(nextConfig, creds);

    return {
      ok: true,
      connected: true,
      importedFilesCount,
      hourlySavedTotal,
      skippedDuplicates,
      errors,
      config: publicOsConfig(nextConfig),
      files: afterScan.files,
      message: `${importedFilesCount} فایل جدید از پوشهٔ OS وارد شد (${hourlySavedTotal} دادهٔ ساعتی ثبت شد)${skippedDuplicates ? ` · ${skippedDuplicates} فایل تکراری رد شد` : ""}${errors.length ? ` — ${errors.length} خطا` : ""}`,
    };
  });
}

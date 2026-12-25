import { execFile } from "node:child_process";
import { access, mkdtemp, readFile, rm, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

function execFileAsync(file: string, args: string[], timeoutMs: number): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        const msg = stderr?.trim() || stdout?.trim() || error.message;
        reject(new Error(msg));
        return;
      }
      resolve({ stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    });
  });
}

async function fileExists(candidate: string): Promise<boolean> {
  if (!candidate) return false;
  try {
    await access(candidate);
    return true;
  } catch {
    return false;
  }
}

async function findInPath(names: string[]): Promise<string | null> {
  const locator = process.platform === "win32" ? "where" : "which";
  for (const name of names) {
    try {
      const { stdout } = await execFileAsync(locator, [name], 3000);
      const first = stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
      if (first && (await fileExists(first))) return first;
    } catch {
      // ignore missing executable in PATH
    }
  }
  return null;
}

export async function findPdfBrowser(): Promise<string | null> {
  const override = process.env.PUMPSTATION_PDF_BROWSER?.trim();
  if (override && (await fileExists(override))) return override;

  const candidates: string[] = [];
  if (process.platform === "win32") {
    const pf86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    const pf = process.env.ProgramFiles || "C:\\Program Files";
    const localAppData = process.env.LocalAppData || "";
    candidates.push(
      path.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
      ...(localAppData ? [path.join(localAppData, "Microsoft", "Edge", "Application", "msedge.exe")] : []),
      path.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(pf86, "Google", "Chrome", "Application", "chrome.exe"),
      ...(localAppData ? [path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe")] : []),
      path.join(pf, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
      path.join(pf86, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
    );
  } else {
    candidates.push(
      "/usr/bin/google-chrome",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/usr/bin/microsoft-edge",
      "/snap/bin/chromium",
    );
  }

  for (const candidate of candidates) {
    if (await fileExists(candidate)) return candidate;
  }

  return findInPath(
    process.platform === "win32"
      ? ["msedge.exe", "chrome.exe"]
      : ["google-chrome", "chromium", "chromium-browser", "microsoft-edge"],
  );
}

export async function renderHtmlToPdf(
  html: string,
  options?: { timeoutMs?: number; browserPath?: string },
): Promise<Uint8Array> {
  const browser = options?.browserPath?.trim() || (await findPdfBrowser());
  if (!browser) {
    throw new Error("مرورگر Edge یا Chrome برای ساخت فایل PDF روی سیستم پیدا نشد");
  }

  const timeoutMs = options?.timeoutMs ?? 25_000;
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "pumpstation-pdf-"));
  const profileDir = path.join(tempDir, "profile");
  const htmlPath = path.join(tempDir, "report.html");
  const pdfPath = path.join(tempDir, "report.pdf");

  try {
    await mkdir(profileDir, { recursive: true });
    await writeFile(htmlPath, html, "utf8");
    const fileUrl = pathToFileURL(htmlPath).href;

    const buildArgs = (headlessFlag: string) => [
      headlessFlag,
      "--disable-gpu",
      "--no-sandbox",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-background-networking",
      "--disable-sync",
      "--no-pdf-header-footer",
      "--print-to-pdf-no-header",
      `--user-data-dir=${profileDir}`,
      `--print-to-pdf=${pdfPath}`,
      fileUrl,
    ];

    let lastError: unknown = null;
    for (const headlessFlag of ["--headless=new", "--headless"]) {
      try {
        await execFileAsync(browser, buildArgs(headlessFlag), timeoutMs);
        if (await fileExists(pdfPath)) break;
      } catch (error) {
        lastError = error;
        if (await fileExists(pdfPath)) break;
      }
    }

    if (!(await fileExists(pdfPath))) {
      const detail = lastError instanceof Error ? `: ${lastError.message}` : "";
      throw new Error(`تبدیل گزارش به فایل PDF انجام نشد${detail}`);
    }

    const bytes = new Uint8Array(await readFile(pdfPath));
    const signature = Buffer.from(bytes.subarray(0, 5)).toString("ascii");
    if (signature !== "%PDF-" || bytes.byteLength < 100) {
      throw new Error("فایل PDF خروجی معتبر نیست");
    }
    return bytes;
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

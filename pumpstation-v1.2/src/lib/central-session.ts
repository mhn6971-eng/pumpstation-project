import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { SECRET, sessionSecretStatus } from "./secret.ts";

export type CentralSession = { cookie: string; expiresAt: number };
type SessionEnvelope = { version: 1; iv: string; tag: string; ciphertext: string };

const memorySessions = new Map<string, CentralSession>();
const SESSION_DIR = path.resolve(process.cwd(), process.env.CENTRAL_SESSION_DIR ?? ".data/central-sessions");
const ENCRYPTION_KEY = createHash("sha256").update("pumpstation-central-session-v1\0").update(SECRET).digest();

function fileFor(shiftKey: string) {
  const id = createHash("sha256").update(shiftKey).digest("hex");
  return path.join(SESSION_DIR, `${id}.enc`);
}

function validSession(value: unknown): value is CentralSession {
  if (!value || typeof value !== "object") return false;
  const session = value as Partial<CentralSession>;
  return typeof session.cookie === "string" && /^ps_session=[A-Za-z0-9._~-]+$/.test(session.cookie)
    && Number.isSafeInteger(session.expiresAt) && Number(session.expiresAt) > Date.now();
}

function persist(shiftKey: string, value: CentralSession) {
  if (!sessionSecretStatus().persistent) return false;
  mkdirSync(SESSION_DIR, { recursive: true, mode: 0o700 });
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", ENCRYPTION_KEY, iv);
  cipher.setAAD(Buffer.from(shiftKey, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  const envelope: SessionEnvelope = { version: 1, iv: iv.toString("base64url"), tag: cipher.getAuthTag().toString("base64url"), ciphertext: ciphertext.toString("base64url") };
  const target = fileFor(shiftKey);
  const temporary = `${target}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(envelope), { encoding: "utf8", mode: 0o600, flag: "wx" });
    renameSync(temporary, target);
    return true;
  } finally {
    try { rmSync(temporary, { force: true }); } catch { /* atomic rename may already have consumed the temporary file */ }
  }
}

function restore(shiftKey: string): CentralSession | null {
  if (!sessionSecretStatus().persistent) return null;
  let raw: string;
  try { raw = readFileSync(fileFor(shiftKey), "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.error("[sync] نشست مرکزی ذخیره‌شده خوانده نشد؛ اتصال دوباره لازم است.");
    return null;
  }
  try {
    const envelope = JSON.parse(raw) as Partial<SessionEnvelope>;
    if (envelope.version !== 1 || typeof envelope.iv !== "string" || typeof envelope.tag !== "string" || typeof envelope.ciphertext !== "string") throw new Error("invalid envelope");
    const iv = Buffer.from(envelope.iv, "base64url");
    const tag = Buffer.from(envelope.tag, "base64url");
    const ciphertext = Buffer.from(envelope.ciphertext, "base64url");
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length > 4096) throw new Error("invalid envelope size");
    const decipher = createDecipheriv("aes-256-gcm", ENCRYPTION_KEY, iv);
    decipher.setAAD(Buffer.from(shiftKey, "utf8"));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    const session: unknown = JSON.parse(plaintext);
    return validSession(session) ? session : null;
  } catch {
    // Decryption errors, secret rotation, and malformed files all fail closed.
    console.error("[sync] نشست مرکزی ذخیره‌شده معتبر نیست؛ اتصال دوباره لازم است.");
    return null;
  }
}

export function centralSessionFor(shiftKey: string): CentralSession | null {
  let value = memorySessions.get(shiftKey) ?? restore(shiftKey);
  if (!value || value.expiresAt <= Date.now()) {
    memorySessions.delete(shiftKey);
    if (sessionSecretStatus().persistent) {
      try { rmSync(fileFor(shiftKey), { force: true }); } catch { /* absent or unavailable */ }
    }
    return null;
  }
  memorySessions.set(shiftKey, value);
  return value;
}

/** Stores an authenticated upstream cookie encrypted at rest under the device's persistent session secret. */
export function setCentralSession(shiftKey: string, value: CentralSession) {
  if (!shiftKey || !validSession(value)) throw new Error("نشست سیستم اصلی معتبر نیست");
  const persisted = persist(shiftKey, value);
  memorySessions.set(shiftKey, value);
  return persisted;
}

export function clearCentralSession(shiftKey: string) {
  memorySessions.delete(shiftKey);
  if (sessionSecretStatus().persistent) {
    try { rmSync(fileFor(shiftKey), { force: true }); } catch { /* absent or unavailable */ }
  }
}

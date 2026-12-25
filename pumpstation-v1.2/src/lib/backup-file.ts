import { createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import path from "node:path";

type FileOps = Pick<typeof fs, "mkdir" | "open" | "readFile" | "link" | "unlink">;

/**
 * Publish a verified JSON + checksum without overwriting an existing file.
 * Hidden temporary files are written, flushed and reread first. The checksum is
 * published before the JSON, and the JSON hard link is the visibility point.
 * A crash can leave hidden temp files or a checksum without a JSON; neither is
 * an advertised backup. Hard links must be supported by this backup filesystem.
 * File sync is requested, but OS/filesystem/power-loss durability is not promised.
 */
export async function publishBackupFile(
  directory: string,
  bytes: Uint8Array,
  stamp: string,
  ops: FileOps = fs,
  suffix = () => randomBytes(16).toString("hex"),
) {
  if (!/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/.test(stamp)) throw new Error("نام زمانی بک‌آپ نامعتبر است");
  const token = suffix();
  if (!/^[a-f0-9]{32}$/.test(token)) throw new Error("شناسهٔ بک‌آپ نامعتبر است");
  await ops.mkdir(directory, { recursive: true });
  const base = `pumpstation-${stamp}-${token}.json`;
  const finalFile = path.join(directory, base);
  const finalHash = `${finalFile}.sha256`;
  const tempFile = path.join(directory, `.${base}.tmp`);
  const tempHash = `${tempFile}.sha256`;
  const checksum = createHash("sha256").update(bytes).digest("hex");
  let ownTempFile = false, ownTempHash = false, ownFinalHash = false, published = false;
  try {
    const jsonHandle = await ops.open(tempFile, "wx", 0o600); ownTempFile = true;
    try { await jsonHandle.writeFile(bytes); await jsonHandle.sync(); } finally { await jsonHandle.close(); }
    const hashHandle = await ops.open(tempHash, "wx", 0o600); ownTempHash = true;
    try { await hashHandle.writeFile(`${checksum}\n`, "utf8"); await hashHandle.sync(); } finally { await hashHandle.close(); }
    const [readBytes, readHash] = await Promise.all([ops.readFile(tempFile), ops.readFile(tempHash, "utf8")]);
    if (readBytes.byteLength !== bytes.byteLength || createHash("sha256").update(readBytes).digest("hex") !== checksum || readHash.trim() !== checksum) {
      throw new Error("بازخوانی و هش فایل بک‌آپ مطابقت ندارد");
    }
    // link(), unlike rename(), fails if the destination already exists.
    await ops.link(tempHash, finalHash); ownFinalHash = true;
    await ops.link(tempFile, finalFile); published = true;
    return { file: finalFile, checksum, bytes: bytes.byteLength };
  } finally {
    if (ownTempFile) await ops.unlink(tempFile).catch(() => {});
    if (ownTempHash) await ops.unlink(tempHash).catch(() => {});
    if (ownFinalHash && !published) await ops.unlink(finalHash).catch(() => {});
  }
}

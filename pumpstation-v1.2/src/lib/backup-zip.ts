import { createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import path from "node:path";
import { zipDeflated } from "./zip.ts";

type FileOps = Pick<typeof fs, "mkdir" | "open" | "readFile" | "link" | "unlink">;

/** Create an independently verifiable ZIP containing a JSON snapshot and its SHA-256. */
export async function publishBackupZip(
  directory: string,
  stamp: string,
  json: Uint8Array,
  ops: FileOps = fs,
  suffix = () => randomBytes(16).toString("hex"),
) {
  if (!/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/.test(stamp)) throw new Error("نام زمانی بک‌آپ نامعتبر است");
  const token = suffix();
  if (!/^[a-f0-9]{32}$/.test(token)) throw new Error("شناسهٔ بک‌آپ نامعتبر است");
  await ops.mkdir(directory, { recursive: true });
  const jsonHash = createHash("sha256").update(json).digest("hex");
  const archive = zipDeflated([
    { name: "backup.json", data: json },
    { name: "backup.json.sha256", data: new TextEncoder().encode(`${jsonHash}  backup.json\n`) },
  ]);
  const archiveHash = createHash("sha256").update(archive).digest("hex");
  const name = `pumpstation-${stamp}-${token}.zip`;
  const finalFile = path.join(directory, name);
  const finalHash = `${finalFile}.sha256`;
  const tempFile = path.join(directory, `.${name}.tmp`);
  const tempHash = `${tempFile}.sha256`;
  let ownTempFile = false, ownTempHash = false, ownFinalHash = false, published = false;
  try {
    const file = await ops.open(tempFile, "wx", 0o600); ownTempFile = true;
    try { await file.writeFile(archive); await file.sync(); } finally { await file.close(); }
    const hash = await ops.open(tempHash, "wx", 0o600); ownTempHash = true;
    try { await hash.writeFile(`${archiveHash}\n`, "utf8"); await hash.sync(); } finally { await hash.close(); }
    const [readArchive, readHash] = await Promise.all([ops.readFile(tempFile), ops.readFile(tempHash, "utf8")]);
    if (readArchive.byteLength !== archive.byteLength || createHash("sha256").update(readArchive).digest("hex") !== archiveHash || readHash.trim() !== archiveHash) throw new Error("صحت ZIP بک‌آپ پس از نوشتن تأیید نشد");
    await ops.link(tempHash, finalHash); ownFinalHash = true;
    await ops.link(tempFile, finalFile); published = true;
    return { file: name, bytes: archive.byteLength, sha256: archiveHash, jsonSha256: jsonHash };
  } finally {
    if (ownTempFile) await ops.unlink(tempFile).catch(() => {});
    if (ownTempHash) await ops.unlink(tempHash).catch(() => {});
    if (ownFinalHash && !published) await ops.unlink(finalHash).catch(() => {});
  }
}

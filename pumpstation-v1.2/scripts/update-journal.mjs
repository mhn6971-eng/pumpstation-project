// Experimental coordinator journal. This module DOES NOT run an update, touch a
// database, check administrator identity, or establish Windows crash durability.
// Callers must keep this directory outside the app and data being replaced.
import { randomBytes } from "node:crypto";
import { open, readFile, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { transition } from "./update-transaction-model.mjs";

const MAX_JOURNAL_BYTES = 32 * 1024;

function validate(state) {
  if (!state || typeof state !== "object" || Array.isArray(state) ||
      !["preparing", "prepared", "maintenance", "old_stopped", "backup_ready", "candidate_running", "candidate_healthy", "complete", "recovery_required", "rollback_running", "rolled_back"].includes(state.phase) ||
      !/^\d+\.\d+\.\d+$/.test(state.currentVersion ?? "") ||
      !/^\d+\.\d+\.\d+$/.test(state.candidateVersion ?? "") ||
      !/^[a-f0-9]{64}$/.test(state.candidateDigest ?? "") ||
      typeof state.writesUnlocked !== "boolean" || typeof state.backupRecorded !== "boolean") {
    throw new Error("invalid update journal");
  }
  // A journal that says writes were released during an unfinished transaction
  // is unsafe; no recovery/restore decision may be inferred from it.
  if (state.writesUnlocked !== (state.phase === "complete" || state.phase === "rolled_back")) {
    throw new Error("inconsistent update journal write state");
  }
  if (["backup_ready", "candidate_running", "candidate_healthy", "complete", "rollback_running", "rolled_back"].includes(state.phase) && !state.backupRecorded) {
    throw new Error("inconsistent update journal backup state");
  }
  return Object.freeze({ ...state });
}

export async function readJournal(file) {
  const bytes = await readFile(file);
  if (bytes.length === 0 || bytes.length > MAX_JOURNAL_BYTES) throw new Error("invalid update journal size");
  let value;
  try { value = JSON.parse(bytes.toString("utf8")); }
  catch { throw new Error("invalid update journal JSON"); }
  return validate(value);
}

// This lock has no expiry and must NOT be removed on uncertainty. Exclusive
// create prevents two normal coordinators in one directory. It is NOT a Windows
// OS-level exclusive database lock or proof that another coordinator is dead.
export async function acquireCoordinatorLock(file) {
  const token = randomBytes(32).toString("hex");
  const handle = await open(file, "wx", 0o600);
  try {
    await handle.writeFile(`${token}\n`, "utf8");
    await handle.sync();
  } catch (error) {
    await handle.close().catch(() => {});
    // Preserve a possibly created lock on error; never guess that it is safe to delete.
    throw error;
  }
  let released = false;
  return {
    async release() {
      if (released) throw new Error("coordinator lock already released");
      await handle.close();
      const content = await readFile(file, "utf8");
      if (content !== `${token}\n`) throw new Error("coordinator lock ownership changed; not removed");
      await unlink(file);
      released = true;
    },
  };
}

// Persist a complete state to a fresh same-directory temporary file then rename.
// The caller must hold the coordinator lock. Initial state may only be created
// with writeInitialJournal; transitions must derive from the stored state.
// This does not claim Windows directory metadata is power-loss durable.
async function replaceJournal(file, state) {
  const bytes = Buffer.from(`${JSON.stringify(validate(state), null, 2)}\n`, "utf8");
  if (bytes.length > MAX_JOURNAL_BYTES) throw new Error("update journal too large");
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.${randomBytes(12).toString("hex")}.tmp`);
  let handle;
  try {
    handle = await open(temp, "wx", 0o600);
    await handle.writeFile(bytes);
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temp, file);
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    // Do not auto-delete a temporary file after an uncertain write/rename.
    throw error;
  }
}

export async function writeInitialJournal(file, state) {
  const initial = validate(state);
  if (initial.phase !== "preparing" || initial.backupRecorded || initial.writesUnlocked) throw new Error("invalid initial transaction");
  const bytes = Buffer.from(`${JSON.stringify(initial, null, 2)}\n`, "utf8");
  const handle = await open(file, "wx", 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally { await handle.close(); }
}

export async function advanceJournal(file, event) {
  const current = await readJournal(file);
  const next = transition(current, event);
  await replaceJournal(file, next);
  return next;
}

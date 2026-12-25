import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createTransaction } from "../scripts/update-transaction-model.mjs";
import { acquireCoordinatorLock, advanceJournal, readJournal, writeInitialJournal } from "../scripts/update-journal.mjs";

const temp = await mkdtemp(path.join(os.tmpdir(), "pumpstation-update-journal-test-"));
const lockPath = path.join(temp, "coordinator.lock");
const journalPath = path.join(temp, "journal.json");
const digest = "a".repeat(64);
try {
  const lock = await acquireCoordinatorLock(lockPath);
  await assert.rejects(() => acquireCoordinatorLock(lockPath), { code: "EEXIST" });
  const start = createTransaction({ currentVersion: "1.4.33", candidateVersion: "1.4.35", candidateDigest: digest });
  await writeInitialJournal(journalPath, start);
  await assert.rejects(() => writeInitialJournal(journalPath, start), { code: "EEXIST" });
  assert.deepEqual(await readJournal(journalPath), start);
  await assert.rejects(() => advanceJournal(journalPath, { type: "commit", commitRecorded: true, writesUnlocked: true }), /not allowed/);
  assert.equal((await readJournal(journalPath)).phase, "preparing");
  await advanceJournal(journalPath, { type: "prepared", adminApproved: true, artifactVerified: true, rollbackSchemaCompatible: true, digest });
  assert.equal((await readJournal(journalPath)).phase, "prepared");
  await advanceJournal(journalPath, { type: "failure" });
  await assert.rejects(() => advanceJournal(journalPath, { type: "rollback", allOwnersStopped: true, dataExclusive: true, backupVerified: true, schemaCompatible: true, oldArtifactVerified: true }), /no verified backup/);
  assert.equal((await readJournal(journalPath)).phase, "recovery_required");
  assert.equal((await readdir(temp)).filter((f) => f.endsWith(".tmp")).length, 0);
  await lock.release();
  await assert.rejects(() => lock.release(), /already released/);
  const lock2 = await acquireCoordinatorLock(lockPath);
  await writeFile(lockPath, "changed by someone else\n", "utf8");
  await assert.rejects(() => lock2.release(), /ownership changed/);
  assert.equal(await readFile(lockPath, "utf8"), "changed by someone else\n");
  // The lock was deliberately invalidated above; remove only this test fixture.
  await rm(lockPath);

  await writeFile(journalPath, '{"phase":', "utf8");
  await assert.rejects(() => readJournal(journalPath), /JSON/);
  await writeFile(journalPath, JSON.stringify({ ...start, writesUnlocked: true }), "utf8");
  await assert.rejects(() => readJournal(journalPath), /write state/);
  await writeFile(journalPath, JSON.stringify({ ...start, phase: "candidate_running" }), "utf8");
  await assert.rejects(() => readJournal(journalPath), /backup state/);
  await writeFile(journalPath, "x".repeat(33 * 1024), "utf8");
  await assert.rejects(() => readJournal(journalPath), /size/);
  console.log("PASS | experimental journal: exclusive create, durable-file write, invalid states and fail-closed recovery");
} finally {
  await rm(temp, { recursive: true, force: true });
}

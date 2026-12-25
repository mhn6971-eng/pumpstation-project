import assert from "node:assert/strict";
import { afterInterruption, createTransaction, transition } from "../scripts/update-transaction-model.mjs";

const digest = "a".repeat(64);
const other = "b".repeat(64);
const create = () => createTransaction({ currentVersion: "1.4.33", candidateVersion: "1.4.35", candidateDigest: digest });
const prepared = { type: "prepared", adminApproved: true, artifactVerified: true, rollbackSchemaCompatible: true, digest };
const locked = { type: "maintenance_locked", drained: true };
const stopped = { type: "old_owner_stopped", ownerIdentityVerified: true, ownerExited: true, dataExclusive: true };
const backup = { type: "backup_verified", backupVerified: true, dataExclusive: true };
const started = { type: "candidate_started", artifactReverified: true, digest, dataExclusive: true };
const healthy = { type: "candidate_healthy", version: "1.4.35", digest, processIdentityVerified: true, databaseHealthy: true };
const commit = { type: "commit", commitRecorded: true, writesUnlocked: true };
const rollback = { type: "rollback", allOwnersStopped: true, dataExclusive: true, backupVerified: true, schemaCompatible: true, oldArtifactVerified: true };
const oldHealthy = { type: "rollback_healthy", version: "1.4.33", processIdentityVerified: true, databaseHealthy: true, commitRecorded: true, writesUnlocked: true };

assert.throws(() => createTransaction({ currentVersion: "1.4.33", candidateVersion: "1.4.33", candidateDigest: digest }), /newer/);
assert.throws(() => createTransaction({ currentVersion: "1.4.33", candidateVersion: "1.4.32", candidateDigest: digest }), /newer/);
assert.throws(() => createTransaction({ currentVersion: "1.4.33", candidateVersion: "1.4.35", candidateDigest: "x" }), /digest/);
assert.throws(() => transition(create(), { ...prepared, digest: other }), /verified artifact/);
assert.throws(() => transition(create(), { ...prepared, adminApproved: false }), /approval/);
assert.throws(() => transition(create(), { ...prepared, rollbackSchemaCompatible: false }), /schema/);

const steps = [prepared, locked, stopped, backup, started, healthy, commit];
let state = create();
const states = [state];
for (const step of steps) { state = transition(state, step); states.push(state); }
assert.equal(state.phase, "complete");
assert.equal(state.writesUnlocked, true);
assert.throws(() => transition(state, rollback), /not allowed/);
assert.throws(() => transition(state, { type: "failure" }), /explicit recovery/);
assert.equal(afterInterruption(state).phase, "complete");

for (let index = 0; index < steps.length; index++) {
  const current = states[index];
  assert.equal(afterInterruption(current).phase, "recovery_required", `interruption at ${current.phase} must fail closed`);
  for (let future = index + 1; future < steps.length; future++) {
    assert.throws(() => transition(current, steps[future]), undefined, `${steps[future].type} skipped ${current.phase}`);
  }
  const failed = transition(current, { type: "failure" });
  assert.equal(failed.phase, "recovery_required");
  if (!failed.backupRecorded) {
    assert.throws(() => transition(failed, rollback), /no verified backup/, "a failed pre-backup transaction cannot restore an unrecorded backup");
  } else {
    assert.throws(() => transition(failed, { ...rollback, allOwnersStopped: false }), /owners/);
    assert.throws(() => transition(failed, { ...rollback, dataExclusive: false }), /owners/);
    assert.throws(() => transition(failed, { ...rollback, backupVerified: false }), /prerequisites/);
    assert.throws(() => transition(failed, { ...rollback, schemaCompatible: false }), /prerequisites/);
  }
}
assert.throws(() => transition(states[2], { ...stopped, ownerExited: false }), /owner/);
assert.throws(() => transition(states[3], { ...backup, dataExclusive: false }), /exclusive/);
assert.throws(() => transition(states[4], { ...started, digest: other }), /reverified/);
assert.throws(() => transition(states[5], { ...healthy, version: "1.4.33" }), /identity/);
assert.throws(() => transition(states[5], { ...healthy, databaseHealthy: false }), /health/);
assert.throws(() => transition(states[6], { ...commit, commitRecorded: false }), /record/);
const failedCandidate = transition(states[5], { type: "failure" });
const rollingBack = transition(failedCandidate, rollback);
assert.throws(() => transition(rollingBack, { ...oldHealthy, version: "1.4.35" }), /old version/);
const recovered = transition(rollingBack, oldHealthy);
assert.equal(recovered.phase, "rolled_back");
assert.equal(afterInterruption(recovered).phase, "rolled_back");
assert.throws(() => transition({ ...failedCandidate, writesUnlocked: true }, rollback), /forbidden/);
console.log("PASS | experimental update state model: ordering, fail-closed, identity and rollback guards");

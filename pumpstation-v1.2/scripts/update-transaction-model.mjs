// Experimental, side-effect-free update protocol model. NOT an updater.
// Nothing here validates processes, files, databases, manifests, signatures or
// persists a journal. The real coordinator must prove and persist every event.

const DIGEST = /^[a-f0-9]{64}$/;
const VERSION = /^\d+\.\d+\.\d+$/;

function insist(condition, message) {
  if (!condition) throw new Error(message);
}

export function createTransaction({ currentVersion, candidateVersion, candidateDigest }) {
  insist(VERSION.test(currentVersion) && VERSION.test(candidateVersion), "invalid version");
  const current = currentVersion.split(".").map(Number);
  const candidate = candidateVersion.split(".").map(Number);
  insist([...current, ...candidate].every(Number.isSafeInteger), "invalid version component");
  const difference = candidate.findIndex((number, index) => number !== current[index]);
  insist(difference !== -1 && candidate[difference] > current[difference], "candidate must be newer");
  insist(DIGEST.test(candidateDigest), "invalid candidate digest");
  return Object.freeze({ phase: "preparing", currentVersion, candidateVersion, candidateDigest, writesUnlocked: false, backupRecorded: false });
}

// The coordinator is responsible for authenticating events and ensuring durable
// journal writes happen BEFORE each dangerous side effect. A boolean here is only
// a model input, not evidence that the underlying action occurred.
export function transition(state, event) {
  insist(state && event && typeof event.type === "string", "invalid transition");
  const expect = (phase) => insist(state.phase === phase, `event ${event.type} not allowed in ${state.phase}`);
  const change = (phase, extra = {}) => Object.freeze({ ...state, ...extra, phase });

  switch (event.type) {
    case "prepared":
      expect("preparing");
      insist(event.adminApproved === true && event.artifactVerified === true && event.digest === state.candidateDigest, "approval and verified artifact required");
      insist(event.rollbackSchemaCompatible === true, "previous release must support candidate schema");
      return change("prepared");
    case "maintenance_locked":
      expect("prepared");
      insist(event.drained === true, "in-flight writes must be drained");
      return change("maintenance");
    case "old_owner_stopped":
      expect("maintenance");
      insist(event.ownerIdentityVerified === true && event.ownerExited === true && event.dataExclusive === true, "old DB owner and exclusive access required");
      return change("old_stopped");
    case "backup_verified":
      expect("old_stopped");
      insist(event.backupVerified === true && event.dataExclusive === true, "verified backup and exclusive access required");
      return change("backup_ready", { backupRecorded: true });
    case "candidate_started":
      expect("backup_ready");
      insist(event.artifactReverified === true && event.digest === state.candidateDigest && event.dataExclusive === true, "reverified candidate and exclusive data required");
      return change("candidate_running");
    case "candidate_healthy":
      expect("candidate_running");
      insist(event.version === state.candidateVersion && event.digest === state.candidateDigest && event.processIdentityVerified === true && event.databaseHealthy === true, "candidate identity and DB health required");
      return change("candidate_healthy");
    case "commit":
      expect("candidate_healthy");
      insist(event.commitRecorded === true && event.writesUnlocked === true, "record commit before releasing maintenance");
      return change("complete", { writesUnlocked: true });
    case "failure":
      insist(!["complete", "rolled_back", "recovery_required"].includes(state.phase), "failure needs explicit recovery");
      // Never infer shutdown or restore from a failed health check.
      return change("recovery_required", { failedPhase: state.phase });
    case "rollback":
      expect("recovery_required");
      insist(state.writesUnlocked === false, "automatic DB rollback forbidden after writes unlocked");
      insist(state.backupRecorded === true, "no verified backup was recorded in this transaction");
      insist(event.allOwnersStopped === true && event.dataExclusive === true, "all DB owners must be stopped");
      insist(event.backupVerified === true && event.schemaCompatible === true && event.oldArtifactVerified === true, "rollback prerequisites missing");
      return change("rollback_running");
    case "rollback_healthy":
      expect("rollback_running");
      insist(event.version === state.currentVersion && event.processIdentityVerified === true && event.databaseHealthy === true, "old version health and identity required");
      insist(event.commitRecorded === true && event.writesUnlocked === true, "record rollback before releasing maintenance");
      return change("rolled_back", { writesUnlocked: true });
    default:
      throw new Error(`unknown event: ${event.type}`);
  }
}

// After a crash, persisted phase markers are not proof that OS processes, locks,
// writes or filesystem moves still have the state they had before power loss.
export function afterInterruption(state) {
  insist(state && typeof state.phase === "string", "invalid state");
  if (state.phase === "complete" || state.phase === "rolled_back") return Object.freeze({ ...state });
  return Object.freeze({ ...state, phase: "recovery_required", interruptedPhase: state.phase });
}

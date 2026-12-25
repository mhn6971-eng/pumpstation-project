// Experimental process supervisor. NOT connected to the operational updater.
// A tracked process exiting is NOT proof that its children exited, that the
// PGlite owner exited, or that any data files are closed. Never use its result
// alone to copy/restore a live database or to start another production server.
import { spawn } from "node:child_process";

function deadline(ms) {
  if (!Number.isSafeInteger(ms) || ms < 10 || ms > 300_000) throw new Error("invalid process timeout");
  return Date.now() + ms;
}

function waitUntil(promise, until) {
  return new Promise((resolve) => {
    const delay = Math.max(0, until - Date.now());
    const timer = setTimeout(() => resolve({ status: "timeout" }), delay);
    promise.then((value) => { clearTimeout(timer); resolve(value); });
  });
}

/**
 * Starts a direct child without a shell or detached process. This is NOT a
 * replacement for the launcher: serve.mjs itself spawns Next.js and the DB
 * owner may be a descendant. Caller must manage inherited env and logs, and
 * must never put secrets into command arguments or diagnostic output.
 */
export async function startTrackedProcess({ command, args = [], cwd, env, stdio = "ignore" }) {
  if (typeof command !== "string" || !command || !Array.isArray(args) || args.some((arg) => typeof arg !== "string")) {
    throw new Error("invalid process command");
  }
  const child = spawn(command, args, { cwd, env, stdio, shell: false, windowsHide: true });
  let finalResult;
  let resolveFinal;
  const finished = new Promise((resolve) => { resolveFinal = resolve; });
  const settle = (result) => {
    if (!finalResult) {
      finalResult = Object.freeze(result);
      resolveFinal(finalResult);
    }
  };
  const started = new Promise((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", reject);
  });
  child.once("error", (error) => settle({ status: "process_error", code: error.code ?? "unknown" }));
  child.once("close", (code, signal) => settle({ status: "exited", code, signal }));
  await started;
  let shutdownAttempted = false;

  return Object.freeze({
    // Expose the handle to the caller so a test may use IPC. Possession of this
    // handle does not establish identity or data ownership of descendants.
    child,
    async waitForExit(timeoutMs) {
      return waitUntil(finished, deadline(timeoutMs));
    },
    async requestGracefulStop(requestShutdown, timeoutMs) {
      if (typeof requestShutdown !== "function") throw new Error("shutdown request callback required");
      const until = deadline(timeoutMs);
      if (finalResult) return finalResult;
      if (shutdownAttempted) throw new Error("shutdown already attempted; inspect state instead of retrying blindly");
      shutdownAttempted = true;
      const controller = new AbortController();
      let timeout;
      const timedOut = new Promise((resolve) => {
        timeout = setTimeout(() => { controller.abort(); resolve({ status: "request_timeout" }); }, Math.max(0, until - Date.now()));
      });
      // The callback must enforce identity, not log secrets, and honor abort.
      // A late callback that ignores cancellation can act after this returns;
      // it is NOT suitable for production without that guarantee.
      const requested = Promise.resolve().then(() => requestShutdown({ signal: controller.signal, child })).then(
        () => ({ status: "requested" }),
        (error) => ({ status: "request_error", code: typeof error?.code === "string" ? error.code : "unknown" }),
      );
      const result = await Promise.race([requested, timedOut]);
      clearTimeout(timeout);
      if (result.status !== "requested") return result;
      // Do not kill the child on timeout. Its output is only direct-child status.
      return waitUntil(finished, until);
    },
  });
}

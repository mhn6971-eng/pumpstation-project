// Experimental Windows path planner. This only computes names: it DOES NOT
// inspect volumes/reparse points, create or delete directories, move data, or
// authorize an update. A real installer must validate the selected location
// against actual OS volumes, ACLs, aliases, existing data, space and backups.
import path from "node:path";

const p = path.win32;
const DEVICE_NAME = /^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\..*)?$/i;
const MAX_ROOT_LENGTH = 160;

export function planWindowsLayout(selectedRoot) {
  if (typeof selectedRoot !== "string" || !selectedRoot || selectedRoot !== selectedRoot.trim()) {
    throw new Error("select a full Windows folder path without surrounding whitespace");
  }
  // Reject UNC, device names, volume-relative paths, alternate streams and
  // ambiguous path syntax. This is syntax validation only: mapped network
  // drives and cloud-synced folders require separate OS-level checks.
  const input = selectedRoot.replaceAll("/", "\\");
  if (!/^[A-Za-z]:\\/.test(input) || input.startsWith("\\\\")) throw new Error("select an absolute drive folder, not a UNC or device path");
  const remainder = input.slice(3);
  if (/\\\\/.test(remainder)) throw new Error("empty path component");
  const pieces = remainder.split("\\");
  if (pieces.at(-1) === "") pieces.pop();
  if (pieces.length === 0) throw new Error("a drive root is not a dedicated program folder");
  for (const part of pieces) {
    if (!part || part === "." || part === ".." || /[<>:"|?*\u0000-\u001f]/.test(part) || /[. ]$/.test(part) || DEVICE_NAME.test(part)) {
      throw new Error("unsafe Windows folder component");
    }
  }
  const root = p.normalize(`${input.slice(0, 2).toUpperCase()}\\${pieces.join("\\")}`);
  if (root.length > MAX_ROOT_LENGTH) throw new Error("program folder path is too long");
  const config = p.join(root, "config");
  const data = p.join(root, "data");
  const backups = p.join(root, "backups");
  const work = p.join(root, "work");
  const paths = {
    root,
    app: p.join(root, "app"),
    runtime: p.join(root, "runtime"),
    config,
    data,
    database: p.join(data, "Database"),
    processReports: p.join(data, "Process-Reports"),
    pmReports: p.join(data, "PM-Reports"),
    backups,
    catalogs: p.join(backups, "Attachments-Catalog"),
    archives: p.join(backups, "Cold-Archive"),
    pgDumps: p.join(backups, "Postgres-Dumps"),
    logs: p.join(root, "logs"),
    work,
    stages: p.join(work, "stages"),
    journal: p.join(work, "update-journal.json"),
    roster: p.join(config, "roster.local.json"),
    sessionSecret: p.join(config, "session-secret"),
    mirrorToken: p.join(config, "mirror-token"),
  };
  // Do not specify an external mirror here: an existing mirror must be
  // discovered and preserved independently. Never assume the data layout of
  // a real installed machine from this hypothetical plan.
  return Object.freeze(paths);
}

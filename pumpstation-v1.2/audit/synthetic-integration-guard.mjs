import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";

const fail = (message) => {
  console.error(`REFUSING HTTP integration audit: ${message}`);
  process.exit(2);
};

if (process.env.SYNTHETIC_ONLY !== "yes") {
  fail("set SYNTHETIC_ONLY=yes only for a disposable synthetic fixture; the default audit is offline-only.");
}
const rootInput = process.env.PUMPSTATION_SYNTHETIC_ROOT;
const dbInput = process.env.PGLITE_DATA_DIR;
const baseInput = process.env.BASE;
if (!rootInput || !dbInput || !baseInput) fail("PUMPSTATION_SYNTHETIC_ROOT, PGLITE_DATA_DIR and BASE must all be explicit.");
const root = path.resolve(rootInput);
const db = path.resolve(dbInput);
const marker = path.join(root, ".pumpstation-synthetic-only");
if (!existsSync(marker) || readFileSync(marker, "utf8").trim() !== "SYNTHETIC_ONLY=yes") {
  fail("the synthetic-root marker file is missing or invalid.");
}
let realRoot, realDb;
try { realRoot = realpathSync(root); realDb = realpathSync(db); }
catch { fail("the declared synthetic root and database directory must already exist."); }
const relative = path.relative(realRoot, realDb);
if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
  fail("the database directory must be a child of the explicitly marked synthetic root, not the root itself.");
}
let base;
try { base = new URL(baseInput); } catch { fail("BASE must be an explicit loopback HTTP URL."); }
if (base.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)) {
  fail("HTTP integration audits are restricted to loopback; OT/PLC or remote hosts are never contacted.");
}

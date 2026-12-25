import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { extractBundle } from "../scripts/extract-code-all.mjs";

const root = path.resolve(import.meta.dirname, "..");
const read = (relative) => readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const guide = read("docs/AI_MAINTENANCE_GUIDE_FA.md");
for (const item of ["پرامپت آماده", "PIN", "PrintHeader.tsx", "package-update.py", "update-runner.mjs", "الگوریتم عمومی", "کپی آزمایشی"]) {
  assert.ok(guide.includes(item), `missing guide content: ${item}`);
}
assert.ok(read("CODE-MAP_FA.md").includes("docs/AI_MAINTENANCE_GUIDE_FA.md"));
const bundlePath = path.join(root, "CODE_ALL_FA.txt");
if (existsSync(bundlePath)) {
  const temp = mkdtempSync(path.join(os.tmpdir(), "pumpstation-guide-test-"));
  try {
    const { files } = extractBundle(bundlePath, temp);
    for (const file of ["docs/AI_MAINTENANCE_GUIDE_FA.md", "docs/UPDATE_REDESIGN_FA.md", "src/components/PrintHeader.tsx", "scripts/package-update.py", "scripts/update-transaction-model.mjs", "scripts/update-journal.mjs", "scripts/update-stage.mjs", "scripts/update-snapshot.mjs", "scripts/update-process.mjs", "scripts/update-layout.mjs", "audit/update-transaction-model.test.mjs", "audit/update-journal.test.mjs", "audit/update-stage.test.mjs", "audit/update-snapshot.test.mjs", "audit/update-process.test.mjs", "audit/update-layout.test.mjs", "audit/maintenance-guide.test.mjs", "src/app/api/sync/push/route.ts", "src/lib/sync-protocol.ts", "src/lib/central-session.ts"]) {
      assert.ok(files.includes(file), `missing from CODE_ALL_FA.txt: ${file}`);
      assert.equal(readFileSync(path.join(temp, file), "utf8"), read(file), `stale bundled file: ${file}`);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  console.log("PASS | maintenance guide, navigation and single-file source bundle");
} else {
  console.log("SKIP | source bundle freshness | the self-contained source bundle is intentionally not nested inside itself");
}

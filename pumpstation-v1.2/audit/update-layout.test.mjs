import assert from "node:assert/strict";
import path from "node:path";
import { planWindowsLayout } from "../scripts/update-layout.mjs";

const p = path.win32;
for (const selected of ["D:\\Pumpstation", "d:/سامانه پمپ", "E:\\Apps\\Pumpstation\\"]) {
  const layout = planWindowsLayout(selected);
  assert.ok(p.isAbsolute(layout.root));
  for (const [key, value] of Object.entries(layout)) {
    if (key === "root") continue;
    const relative = p.relative(layout.root, value);
    assert.ok(relative && relative !== ".." && !relative.startsWith("..\\") && !p.isAbsolute(relative), `${key} outside root`);
  }
  assert.equal(layout.database, p.join(layout.root, "data", "Database"));
  assert.equal(layout.roster, p.join(layout.root, "config", "roster.local.json"));
  assert.equal(layout.stages, p.join(layout.root, "work", "stages"));
  assert.ok(!Object.hasOwn(layout, "mirror"), "an existing external mirror must not be implicitly relocated");
}
for (const input of [
  "", " D:\\Pumpstation", "D:\\", "D:relative", "\\\\server\\share\\app",
  "\\\\?\\C:\\app", "\\\\.\\C:\\app", "D:\\a\\..\\data", "D:\\a\\.\\data",
  "D:\\con", "D:\\nul.log", "D:\\COM¹.txt", "D:\\CONOUT$", "D:\\trailing.",
  "D:\\trailing \\app", "D:\\file:stream", "D:\\bad?name", "D:\\a\\\\b",
  `D:\\${"x".repeat(161)}`,
]) assert.throws(() => planWindowsLayout(input), undefined, `must reject: ${input}`);
assert.equal(planWindowsLayout("d:/Pumpstation").root, "D:\\Pumpstation");
assert.equal(Object.isFrozen(planWindowsLayout("D:\\Pumpstation")), true);
console.log("PASS | experimental selectable Windows layout: safe syntax and all planned program paths under root");

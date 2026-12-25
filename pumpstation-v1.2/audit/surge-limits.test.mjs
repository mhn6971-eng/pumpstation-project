import assert from "node:assert/strict";
import { PROCESS_LIMITS } from "../src/lib/domain.ts";

// Only the input-validation bounds change; alarm thresholds and instrument
// specifications remain independent and must not be silently altered.
for (const tag of ["PIT-003", "PIT-004"]) {
  const [min, max] = PROCESS_LIMITS[tag];
  assert.deepEqual([min, max], [0, 30]);
  for (const value of [0, 22, 24, 30]) assert(value >= min && value <= max, `${tag}: ${value}`);
  for (const value of [-0.01, 30.01]) assert(value < min || value > max, `${tag}: ${value}`);
}
assert.deepEqual(PROCESS_LIMITS["PIT-001"], [0, 40]);
console.log("PASS: surge-tank input limits");

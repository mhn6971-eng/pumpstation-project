import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const {
  assessIso10816Vibration,
  assessThreePhaseElectrical,
  computeTrendSlope,
} = await import("../src/lib/motor-diagnostics.ts");

// 1. ISO 10816-7 vibration zone checks
assert.equal(assessIso10816Vibration(1.5)?.zone, "A");
assert.equal(assessIso10816Vibration(3.2)?.zone, "B");
assert.equal(assessIso10816Vibration(5.1)?.zone, "C");
assert.equal(assessIso10816Vibration(8.0)?.zone, "D");
assert.equal(assessIso10816Vibration(null), null);

// 2. Three-phase current imbalance & estimated 6.6kV power
const bal = assessThreePhaseElectrical(120, 121, 119);
assert.ok(bal !== null && Math.abs(bal.avgCurrent - 120) < 0.01);
assert.ok(bal !== null && bal.imbalancePct < 2);
assert.equal(bal?.imbalanceSeverity, "ok");
assert.ok(bal !== null && bal.estimatedPowerKw > 1100);

const unbal = assessThreePhaseElectrical(100, 125, 105);
assert.ok(unbal !== null && unbal.imbalancePct >= 10);
assert.equal(unbal?.imbalanceSeverity, "danger");

// 3. Trend slope calculation
const rising = computeTrendSlope([10, 12, 14, 16]);
assert.equal(rising?.direction, "rising");
assert.ok((rising?.slopePerStep ?? 0) > 1.5);

const falling = computeTrendSlope([100, 90, 80, 70]);
assert.equal(falling?.direction, "falling");
assert.ok((falling?.deltaTotal ?? 0) < -20);

const steady = computeTrendSlope([50, 50.01, 50.02, 50]);
assert.equal(steady?.direction, "steady");
assert.equal(computeTrendSlope([1, 2]), null);

// 4. UI wiring: verify MotorDetail uses canonical VIB-P-DE / VIB-M-DE (not VibPDE/VibMDE)
const motorDetail = fs.readFileSync(path.join(process.cwd(), "src/components/MotorDetail.tsx"), "utf8");
assert.ok(!motorDetail.includes("VibPDE"));
assert.ok(!motorDetail.includes("VibMDE"));
assert.ok(motorDetail.includes("VIB-P-DE"));
assert.ok(motorDetail.includes("VIB-M-DE"));
assert.ok(motorDetail.includes("assessIso10816Vibration"));
assert.ok(motorDetail.includes("assessThreePhaseElectrical"));

const chartModal = fs.readFileSync(path.join(process.cwd(), "src/components/ChartModal.tsx"), "utf8");
assert.ok(chartModal.includes("chart.annotate"));
assert.ok(chartModal.includes("chart.deleteAnnotation"));
assert.ok(chartModal.includes("thresholds"));

console.log("motor-diagnostics.test.mjs: ALL PASS");

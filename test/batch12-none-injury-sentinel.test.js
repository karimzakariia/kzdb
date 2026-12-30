import test from "node:test";
import assert from "node:assert/strict";

import { buildTrainingMesoCycle } from "../src/training-engine-v2/index.js";
import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";
import { evaluateIntake } from "z-coaching-intake-decision-engine";
import { COMPLETE_INTAKE } from "./fixtures/complete-intake.js";
import { EquipmentCode, EquipmentLoadCapacity } from "../src/intake-decision-engine/index.js";

// B12-2: the raw flat-form sentinel injuries_map.selected_areas: ["none"]
// must mean "no injuries" downstream. Before this fix the mesocycle builder
// mapped "none" to a phantom "NONE" injury in rawInjuriesList, which set
// hasInjuries = true and silently disabled the gym compound upgrades
// (build-training-mesocycle.js:1205) for direct callers. The live path was
// never affected: the intake adapter already filters "none"/"NONE" out
// (intake-adapter.js), and build-master-engine-v2.js listOf and
// program.controller.js filter "none" too — the mesocycle builder was the
// one place that did not filter, and this fix aligns it with the rest.
//
// The probe uses a 4-day full-room gym decision (UPPER_LOWER split, 145
// exercises over 5 weeks) with a flat-form direct-caller rawIntake that
// declares the full room explicitly. B17-2 (#21 RH-11): an undeclared list
// no longer inherits the full room (it is bodyweight only now), so the
// fixture must declare the room it assumes — the pins below are unchanged:
// clean = 40 barbell / 30 compound upgrades / 0 dumbbell fallbacks. Step 2 renamed two
// template codes to the unified catalog (BARBELL_SQUAT to BARBELL_BACK_SQUAT: +10 upgrades;
// HIP_THRUST to BARBELL_HIP_THRUST: +10 barbell), so clean is now 50 / 40 / 0; the
// sentinel used to give 20 / 10 / 25.

const FULL_ROOM = ["DUMBBELLS", "BARBELL_AND_PLATES", "CABLE_STATION", "SELECTORIZED_MACHINES", "BODYWEIGHT"]
  .map((code) => ({
    equipmentCode: EquipmentCode[code],
    otherEquipmentText: null,
    loadCapacity: code === "BODYWEIGHT" ? EquipmentLoadCapacity.BODYWEIGHT_ONLY : EquipmentLoadCapacity.HEAVY,
  }));

const canonical4 = {
  ...COMPLETE_INTAKE,
  training: { ...COMPLETE_INTAKE.training, maxDaysPerWeek: 4, preferredDaysPerWeek: 4, equipment: FULL_ROOM },
};

const ctx = Object.freeze({ system_time: "2026-09-20T08:00:00.000Z", assessmentDate: "2026-09-20" });
const decision = evaluateIntake(adaptIntakePayloadToCanonicalEngine(canonical4), ctx);

// Flat-form raw intake, as a direct caller passes it: gym, intermediate,
// 4 days/week, full room declared explicitly (B17-2 #21 RH-11).
const baseRaw = {
  training: { location: "GYM", experience: "INTERMEDIATE", preferredDaysPerWeek: 4, equipment: FULL_ROOM },
  available_days_per_week: 4,
};

const UPGRADE_CODES = ["BARBELL_BENCH_PRESS", "BARBELL_BACK_SQUAT", "BARBELL_BENT_OVER_ROW", "BARBELL_OVERHEAD_PRESS"];
const FALLBACK_CODES = ["ONE_ARM_DUMBBELL_ROW", "STANDING_DUMBBELL_SHOULDER_PRESS", "DUMBBELL_FLOOR_PRESS", "GOBLET_SQUAT"];

const countCodes = (program) => {
  const all = program.weeks.flatMap((w) => w.sessions).flatMap((s) => s.exercises);
  const codes = all.map((e) => e.exercise_code || e.code);
  return {
    total: codes.length,
    barbell: codes.filter((c) => String(c).startsWith("BARBELL")).length,
    upgrades: codes.filter((c) => UPGRADE_CODES.includes(c)).length,
    fallbacks: codes.filter((c) => FALLBACK_CODES.includes(c)).length,
  };
};

const buildWith = (rawIntake) => countCodes(buildTrainingMesoCycle(decision, { weeksCount: 5, rawIntake }));

test("B12-2: clean direct-caller plan pins (no injuries)", () => {
  // Pins measured on base e39be8f; the sentinel cases below must match these.
  assert.deepEqual(buildWith(baseRaw), { total: 145, barbell: 50, upgrades: 40, fallbacks: 0 });
  assert.deepEqual(buildWith({ ...baseRaw, injuries_map: { selected_areas: [] } }), { total: 145, barbell: 50, upgrades: 40, fallbacks: 0 });
});

test("B12-2: [\"none\"] sentinel is no injury — compound upgrades fire", () => {
  assert.deepEqual(
    buildWith({ ...baseRaw, injuries_map: { selected_areas: ["none"] } }),
    { total: 145, barbell: 50, upgrades: 40, fallbacks: 0 },
  );
});

test("B12-2: [\"NONE\"] sentinel (upper-case) is no injury", () => {
  assert.deepEqual(
    buildWith({ ...baseRaw, injuries_map: { selected_areas: ["NONE"] } }),
    { total: 145, barbell: 50, upgrades: 40, fallbacks: 0 },
  );
});

test("B12-2: [\"none\"] in the injuries list is no injury", () => {
  assert.deepEqual(
    buildWith({ ...baseRaw, injuries: ["none"] }),
    { total: 145, barbell: 50, upgrades: 40, fallbacks: 0 },
  );
});

test("B12-2: a real shoulder injury still blocks the upgrades (guard not weakened)", () => {
  const injured = buildWith({ ...baseRaw, injuries_map: { selected_areas: ["shoulder"] } });
  assert.equal(injured.total, 145);
  assert.ok(injured.upgrades < 40, `real injury must cut upgrades, got ${injured.upgrades}`);
  assert.ok(injured.fallbacks > 0, `real injury must add fallbacks, got ${injured.fallbacks}`);
});

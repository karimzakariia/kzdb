import test from "node:test";
import assert from "node:assert/strict";

import {
  auditWeeklyMuscleVolume as backendVolumeAudit,
  auditDeficitVolumeShield as backendDeficitShield,
} from "../src/api/utils/trainingNutritionCoupling.js";

import {
  auditWeeklyMuscleVolume as frontendVolumeAudit,
  auditDeficitVolumeShield as frontendDeficitShield,
} from "../frontend/src/utils/trainingCouplingUtils.js";

// Batch 26-B (P6 / K5): the weekly-volume alert told the coach "مقبول" for
// sets that were below the muscle's real building range, and it warned about
// a minimum that compound work already covered.
//
// The trial week (3 full-body days, 3 sets an exercise) reads, INTERMEDIATE:
// CHEST 9 / BACK 9 / QUADS 9 / HAMSTRINGS 6 / SHOULDERS 9 / BICEPS 3 /
// TRICEPS 3 / GLUTES 6 / CALVES 3 / CORE 3 — and the live trial plate read
// CHEST 11 / BACK 10 / QUADS 11, all below their MAV floor yet labelled
// "نطاق فعال مقبول".
const trialWeekSessions = [
  {
    name: "اليوم 1",
    exercises: [
      { code: "LEG_PRESS_MACHINE", sets: 3 },
      { code: "MACHINE_CHEST_PRESS", sets: 3 },
      { code: "CHEST_SUPPORTED_ROW", sets: 3 },
      { code: "SEATED_LEG_CURL_MACHINE", sets: 3 },
      { code: "STANDING_CALF_RAISE", sets: 3 },
      { code: "MACHINE_LATERAL_RAISE", sets: 3 },
    ],
  },
  {
    name: "اليوم 2",
    exercises: [
      { code: "HIP_THRUST", sets: 3 },
      { code: "GLUTE_BRIDGE", sets: 3 },
      { code: "MACHINE_CHEST_PRESS", sets: 3 },
      { code: "LAT_PULLDOWN", sets: 3 },
      { code: "LEG_PRESS_MACHINE", sets: 3 },
      { code: "PREACHER_BICEPS_CURL", sets: 3 },
      { code: "BENCH_DIPS_BODYWEIGHT", sets: 3 },
    ],
  },
  {
    name: "اليوم 3",
    exercises: [
      { code: "BODYWEIGHT_SPLIT_SQUAT", sets: 3 },
      { code: "MACHINE_SHOULDER_PRESS", sets: 3 },
      { code: "MACHINE_CHEST_PRESS", sets: 3 },
      { code: "CHEST_SUPPORTED_T_BAR_ROW", sets: 3 },
      { code: "LYING_LEG_CURL_MACHINE", sets: 3 },
      { code: "MACHINE_LATERAL_RAISE", sets: 3 },
      { code: "DEAD_BUG", sets: 3 },
    ],
  },
];

// The live trial plate's direct counts: CHEST 11, BACK 10, QUADS 11.
const livePlateSessions = [
  {
    name: "اليوم 1",
    exercises: [
      { code: "MACHINE_CHEST_PRESS", sets: 4 },
      { code: "LAT_PULLDOWN", sets: 4 },
      { code: "LEG_PRESS_MACHINE", sets: 4 },
    ],
  },
  {
    name: "اليوم 2",
    exercises: [
      { code: "MACHINE_CHEST_PRESS", sets: 4 },
      { code: "CHEST_SUPPORTED_ROW", sets: 3 },
      { code: "BODYWEIGHT_SPLIT_SQUAT", sets: 4 },
    ],
  },
  {
    name: "اليوم 3",
    exercises: [
      { code: "MACHINE_CHEST_PRESS", sets: 3 },
      { code: "CHEST_SUPPORTED_T_BAR_ROW", sets: 3 },
      { code: "LEG_EXTENSION_MACHINE", sets: 3 },
    ],
  },
];

for (const [copyName, auditFn] of [
  ["backend", backendVolumeAudit],
  ["frontend", frontendVolumeAudit],
]) {
  test(`[${copyName}] sets between MEV and the MAV floor are BELOW_MAV, never "مقبول"`, () => {
    const audit = auditFn(trialWeekSessions, "INTERMEDIATE");
    for (const key of ["CHEST", "QUADS", "HAMSTRINGS", "SHOULDERS", "GLUTES"]) {
      assert.equal(audit.analysis[key].status, "BELOW_MAV", `${key}: ${audit.analysis[key].weekly_sets}`);
      assert.doesNotMatch(audit.analysis[key].status_label_ar, /مقبول/, `${key} label`);
    }
    // The live plate: 11 / 10 / 11 are all still below the MAV floor.
    const live = auditFn(livePlateSessions, "INTERMEDIATE");
    assert.equal(live.analysis.CHEST.weekly_sets, 11);
    assert.equal(live.analysis.BACK.weekly_sets, 10);
    assert.equal(live.analysis.QUADS.weekly_sets, 11);
    for (const key of ["CHEST", "BACK", "QUADS"]) {
      assert.equal(live.analysis[key].status, "BELOW_MAV", `live ${key}`);
      assert.doesNotMatch(live.analysis[key].status_label_ar, /مقبول/, `live ${key} label`);
    }
  });

  test(`[${copyName}] sets above the MAV ceiling (up to MRV) are ABOVE_MAV, never "مقبول"`, () => {
    const audit = auditFn(
      [{ exercises: [{ code: "MACHINE_CHEST_PRESS", sets: 5 }, { code: "BARBELL_BENCH_PRESS", sets: 5 }, { code: "CHEST_FLY", sets: 5 }, { code: "DUMBBELL_BENCH_PRESS", sets: 5 }] }],
      "INTERMEDIATE"
    );
    assert.equal(audit.analysis.CHEST.weekly_sets, 20);
    assert.equal(audit.analysis.CHEST.status, "ABOVE_MAV");
    assert.doesNotMatch(audit.analysis.CHEST.status_label_ar, /مقبول/);
    assert.equal(audit.warnings.length, 0, "above-MAV is a truthful status, not a warning");
  });

  test(`[${copyName}] sets inside the MAV range stay OPTIMAL_MAV`, () => {
    const audit = auditFn(
      [{ exercises: [{ code: "MACHINE_CHEST_PRESS", sets: 5 }, { code: "BARBELL_BENCH_PRESS", sets: 5 }, { code: "CHEST_FLY", sets: 5 }] }],
      "INTERMEDIATE"
    );
    assert.equal(audit.analysis.CHEST.weekly_sets, 15);
    assert.equal(audit.analysis.CHEST.status, "OPTIMAL_MAV");
  });

  test(`[${copyName}] a minimum covered by compound work is explained, not warned`, () => {
    const audit = auditFn(trialWeekSessions, "INTERMEDIATE");
    // Biceps: 3 direct, but rows/pulldowns give 4.5 synergist sets (7.5 effective >= MEV 6).
    assert.equal(audit.analysis.BICEPS.weekly_sets, 3);
    assert.equal(audit.analysis.BICEPS.effective_sets, 7.5);
    assert.equal(audit.analysis.BICEPS.status, "COVERED_BY_SYNERGISTS");
    assert.match(audit.analysis.BICEPS.status_label_ar, /غير مباشر/);
    // Triceps: 3 direct, presses give 6 synergist sets (9 effective >= MEV 6).
    assert.equal(audit.analysis.TRICEPS.weekly_sets, 3);
    assert.equal(audit.analysis.TRICEPS.effective_sets, 9);
    assert.equal(audit.analysis.TRICEPS.status, "COVERED_BY_SYNERGISTS");
    assert.match(audit.analysis.TRICEPS.status_label_ar, /غير مباشر/);
    // Neither covered muscle may appear in the warnings.
    assert.ok(!audit.warnings.some((w) => w.includes("البايسبس")), "biceps must not be warned");
    assert.ok(!audit.warnings.some((w) => w.includes("الترايسبس")), "triceps must not be warned");
  });

  test(`[${copyName}] a minimum nothing covers still warns BELOW_MEV`, () => {
    const audit = auditFn(trialWeekSessions, "INTERMEDIATE");
    // Back: 9 direct, no synergist help, MEV 10. Calves 3 / MEV 6, core 3 / MEV 4.
    assert.equal(audit.analysis.BACK.status, "BELOW_MEV");
    assert.equal(audit.analysis.CALVES.status, "BELOW_MEV");
    assert.equal(audit.analysis.CORE.status, "BELOW_MEV");
    assert.equal(audit.has_below_mev, true);
    assert.equal(audit.warnings.length, 3, "only back, calves and core warn");
  });

  test(`[${copyName}] no label in the whole audit says "مقبول" outside the true MAV range`, () => {
    const audit = auditFn(trialWeekSessions, "INTERMEDIATE");
    for (const [key, muscle] of Object.entries(audit.analysis)) {
      if (muscle.status !== "OPTIMAL_MAV") {
        assert.doesNotMatch(muscle.status_label_ar, /مقبول/, `${key}: ${muscle.status_label_ar}`);
      }
    }
  });
}

for (const [copyName, shieldFn] of [
  ["backend", backendDeficitShield],
  ["frontend", frontendDeficitShield],
]) {
  test(`[${copyName}] deficit shield: below/above the MAV range is BELOW_MAV / ABOVE_MAV, never "مقبول"`, () => {
    const below = shieldFn({
      sessions: [{ exercises: [{ code: "LEG_PRESS_MACHINE", sets: 5 }, { code: "BODYWEIGHT_SPLIT_SQUAT", sets: 4 }] }],
      targetCalories: 2000,
      tdee: 2400,
      experienceLevel: "INTERMEDIATE",
    });
    assert.equal(below.analysis.QUADS.weekly_sets, 9);
    assert.equal(below.analysis.QUADS.status, "BELOW_MAV");
    assert.doesNotMatch(below.analysis.QUADS.status_label_ar, /مقبول/);

    const above = shieldFn({
      sessions: [{ exercises: [{ code: "LEG_PRESS_MACHINE", sets: 9 }, { code: "BODYWEIGHT_SPLIT_SQUAT", sets: 8 }] }],
      targetCalories: 2000,
      tdee: 2400,
      experienceLevel: "INTERMEDIATE",
    });
    assert.equal(above.analysis.QUADS.weekly_sets, 17);
    assert.equal(above.analysis.QUADS.status, "ABOVE_MAV");
    assert.doesNotMatch(above.analysis.QUADS.status_label_ar, /مقبول/);
  });

  test(`[${copyName}] deficit shield: sets inside the MAV range stay OPTIMAL_MAV`, () => {
    // QUADS intermediate: 9 sets under the deficit-adjusted MAV range
    // would be BELOW_MAV; 12 sets sit inside it. (A missing explicit
    // in-range branch once let the range fall through to ABOVE_MAV.)
    const inside = shieldFn({
      sessions: [{ exercises: [{ code: "LEG_PRESS_MACHINE", sets: 6 }, { code: "BODYWEIGHT_SPLIT_SQUAT", sets: 6 }] }],
      targetCalories: 2000,
      tdee: 2400,
      experienceLevel: "INTERMEDIATE",
    });
    assert.equal(inside.analysis.QUADS.weekly_sets, 12);
    assert.equal(inside.analysis.QUADS.status, "OPTIMAL_MAV");
  });
}

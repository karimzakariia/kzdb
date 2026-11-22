import test from "node:test";
import assert from "node:assert/strict";

import { evaluateCheckin } from "../src/checkin-engine/index.js";
import { buildAdaptedPlan, AdaptationAction } from "../src/adaptation-engine/index.js";

// Regression guard for the 26-week follow-up simulation finding (2026-11-21):
// once the observed-TDEE estimate became ready (week 3+), its retune branch ran
// before the plateau / gain-stall branches and recomputed ~current calories for
// any client eating near plan, so the analysis engine's suggested cut/surplus
// was silently dropped for the remaining 22 weeks (17 plateau verdicts and 6
// gain-stall verdicts produced no calorie action). A plateau or stall verdict
// carries its own prescribed action and must never be shadowed by the retune;
// the retune keeps serving ON_TRACK recalibration (same pattern as the rapid
// loss exclusion, commit 553ffce).

const program = {
  client: { gender: "male", weight_kg: 85 },
  nutrition_program: { macro_targets: { calories_kcal: 2600, protein_g: 180, carbohydrate_g: 280, fat_g: 70 } },
};

const plateauAnalysis = evaluateCheckin({
  daily_weights_kg: [85.0, 85.0, 85.1, 85.0, 85.0, 85.0, 85.0],
  previous_week_average_weight_kg: 85.0,
  nutrition_adherence_percent: 95,
  workouts_completed: 4,
  workouts_scheduled: 4,
  biofeedback: { hunger_level: 2, energy_in_gym: 4, sleep_quality: 4, stress_level: 2 },
});

const readyTdeeAtCurrentTarget = {
  ready: true,
  recommended_target_kcal: 2600,
  observed_tdee_kcal: 2850,
  weeks_used: 4,
  weight_trend_kg_per_week: 0,
  reason_ar: "x",
};

test("plateau verdict is not shadowed by a ready observed-TDEE retune", () => {
  assert.equal(plateauAnalysis.analysis_status, "PLATEAU_DETECTED");
  const adapted = buildAdaptedPlan({
    currentMasterProgram: program,
    checkinAnalysis: { ...plateauAnalysis, adaptive_tdee: readyTdeeAtCurrentTarget },
    options: { currentWeekNumber: 6 },
  });
  assert.equal(adapted.adaptation_action, AdaptationAction.REDUCE_CALORIES_FOR_PLATEAU);
  assert.equal(adapted.adapted_nutrition.target_calories_kcal, 2475);
});

test("true plateau verdict is not shadowed by a ready observed-TDEE retune", () => {
  const adapted = buildAdaptedPlan({
    currentMasterProgram: program,
    checkinAnalysis: {
      ...plateauAnalysis,
      analysis_status: "TRUE_PLATEAU",
      suggested_calorie_delta: -131,
      adaptive_tdee: readyTdeeAtCurrentTarget,
    },
    options: { currentWeekNumber: 15 },
  });
  assert.equal(adapted.adaptation_action, AdaptationAction.REDUCE_CALORIES_FOR_PLATEAU);
  assert.equal(adapted.adapted_nutrition.target_calories_kcal, 2469);
});

test("gain stall verdict is not shadowed by a ready observed-TDEE retune", () => {
  const adapted = buildAdaptedPlan({
    currentMasterProgram: program,
    checkinAnalysis: {
      ...plateauAnalysis,
      analysis_status: "GAIN_STALL",
      suggested_calorie_delta: 125,
      suggested_carb_delta_g: 31,
      adaptive_tdee: readyTdeeAtCurrentTarget,
    },
    options: { currentWeekNumber: 10 },
  });
  assert.equal(adapted.adaptation_action, AdaptationAction.INCREASE_CALORIES_GAIN_STALL);
  assert.equal(adapted.adapted_nutrition.target_calories_kcal, 2725);
});

test("on-track recalibration still uses the observed-TDEE retune", () => {
  const adapted = buildAdaptedPlan({
    currentMasterProgram: program,
    checkinAnalysis: {
      ...plateauAnalysis,
      analysis_status: "ON_TRACK",
      suggested_calorie_delta: 0,
      adaptive_tdee: { ...readyTdeeAtCurrentTarget, recommended_target_kcal: 2400 },
    },
    options: { currentWeekNumber: 6 },
  });
  assert.equal(adapted.adaptation_action, AdaptationAction.APPLY_OBSERVED_TDEE);
  assert.equal(adapted.adapted_nutrition.target_calories_kcal, 2400);
});

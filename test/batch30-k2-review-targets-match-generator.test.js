/* B30-K2: the review panel (coach macro calculator, /calculate-targets) must
   show the generator's own targets, never a second set of numbers.
   The Batch 27 re-test caught the divergence live: for the same trial
   persona the review panel suggested 2602 kcal / 202 protein / 287 carb /
   72 fat while the generator produced 2533 / 180 / 314 / 62.
   Root cause (proven by probe, 2026-11-13): buildClientTargets passed the
   RAW stored answers as the third argument to
   calculateUniversalNutritionTargets, while the generator passes the
   ADAPTED canonical intake. The raw answers carry neck + waist
   circumferences, so the review path resolved a US Navy body-fat estimate
   (~26%) and used the Katch-McArdle BMR; the generator never sees the
   tape measures (the adapter carries waist but drops neck), so it used
   Mifflin-St Jeor. Same intake, different BMR formula, different targets.
   The S4-7 parity test never caught this because its fixture has a waist
   but no neck, so Navy body fat could not resolve on either path.
   These tests pin the fix on the trial persona (neck 38, waist 99):
   calculator targets must equal generation targets on every compared key,
   and a coach-entered body-fat percentage must still reach the engine
   (Katch-McArdle) instead of being silently dropped. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { toEngineInput } from "../src/intake-decision-engine/adapters/engine-input.js";
import { buildClientTargets } from "../src/api/utils/calculateClientTargets.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(
  fs.readFileSync(path.join(root, "data/catalogs/core-global-food-batch-v1.json"), "utf8")
);
const EVALUATION_CONTEXT = {
  system_time: "2026-10-01T08:00:00.000Z",
  assessmentDate: "2026-10-01",
};

// Trial persona from test/batch26a-measurements-source.test.js (PERSONA_INTAKE):
// 28y man, 92 kg, 178 cm, fat loss + shape, gym, with neck + waist tape measures.
function trialPersonaIntake() {
  return {
    gender: "male", age: "28", height_cm: "178", weight_kg: "92",
    circumferences: { neck_cm: "38", waist_cm: "99", hips_cm: "102" },
    primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE", dangerous_symptoms: ["NONE"],
    medical_conditions: { has_conditions: false, selected: ["none"] }, injuries_map: { has_injuries: false, selected_areas: ["none"] },
    religion: "MUSLIM", strict_allergies: ["none"], meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
    training_environment: "commercial_gym", training_logistics: { days_per_week: 4, experience_level: "intermediate" }, recent_training: "ACTIVE",
  };
}

function generationTargets() {
  // The real generation call (program.controller.js): the adapted canonical intake plus the
  // whitelisted raw answers, so the tape measures reach the body-fat estimate.
  const canonical = adaptIntakePayloadToCanonicalEngine(trialPersonaIntake());
  const master = buildMasterEngineV2({
    intake: toEngineInput(canonical, trialPersonaIntake()),
    evaluationContext: EVALUATION_CONTEXT,
    nutritionFoodCatalog: CATALOG,
    options: {},
  });
  return master.nutrition_program.targets;
}

const COMPARED_KEYS = [
  "bmr",
  "bmr_formula",
  "activity_factor",
  "tdee",
  "target_calories_kcal",
  "protein_g",
  "carbohydrate_g",
  "fat_g",
  "water_liters",
  "calorie_floor_applied",
];

test("B30-K2: review-panel targets equal generator targets for the trial persona with neck + waist measures", () => {
  const fromGeneration = generationTargets();
  const fromCalculator = buildClientTargets({
    answers: trialPersonaIntake(),
    measurements: { weight_kg: 92, height_cm: 178, age: 28 },
    assessmentDate: EVALUATION_CONTEXT.assessmentDate,
  });
  assert.equal(fromCalculator.targets.target_source, "UNIVERSAL_TARGETS");
  for (const key of COMPARED_KEYS) {
    assert.deepEqual(
      fromCalculator.targets[key],
      fromGeneration[key],
      `calculator and generation must agree on ${key}`
    );
  }
  // Pinned from the generator on this persona: the tape measures reach it, so the US Navy
  // body-fat estimate selects Katch-McArdle.
  assert.equal(fromGeneration.bmr_formula, "KATCH_MCARDLE");
  assert.equal(fromCalculator.targets.bmr_formula, "KATCH_MCARDLE");
  assert.equal(fromGeneration.target_calories_kcal, 2280);
  assert.equal(fromGeneration.protein_g, 176);
});

test("B30-K2: a coach-entered body-fat percentage still reaches the engine (Katch-McArdle), not silently dropped", () => {
  const withBodyFat = buildClientTargets({
    answers: trialPersonaIntake(),
    measurements: { weight_kg: 92, height_cm: 178, age: 28, body_fat_percent: 26 },
    assessmentDate: EVALUATION_CONTEXT.assessmentDate,
  });
  assert.equal(withBodyFat.targets.bmr_formula, "KATCH_MCARDLE");
  assert.equal(withBodyFat.inputs_used.body_fat_percent, 26);
  // No tape measures and no entered percentage: nothing to estimate body fat from.
  const { circumferences, ...untaped } = trialPersonaIntake();
  const withoutBodyFat = buildClientTargets({
    answers: untaped,
    measurements: { weight_kg: 92, height_cm: 178, age: 28 },
    assessmentDate: EVALUATION_CONTEXT.assessmentDate,
  });
  assert.notEqual(
    withBodyFat.targets.target_calories_kcal,
    withoutBodyFat.targets.target_calories_kcal,
    "an explicit body-fat measurement must change the computed targets"
  );
});

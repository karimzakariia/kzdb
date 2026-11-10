import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { resolveAuthoritativeMeasurements } from "../frontend/src/utils/measurementSyncEngine.js";
import { reconcileClientBlockFromProfile } from "../src/api/controllers/program.controller.js";
import { evaluateProteinSparingRequirement } from "../src/api/utils/trainingNutritionCoupling.js";
import { auditPlanPreflightQuality } from "../src/execution-engines/plan-quality-preflight-shield.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));

// The 28y / 178cm / 92kg trial persona, as submitted in the intake.
const PERSONA_INTAKE = {
  gender: "male", age: "28", height_cm: "178", weight_kg: "92",
  circumferences: { neck_cm: "38", waist_cm: "99", hips_cm: "102" },
  primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE", dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: ["none"] }, injuries_map: { has_injuries: false, selected_areas: ["none"] },
  religion: "MUSLIM", strict_allergies: ["none"], meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
  training_environment: "commercial_gym", training_logistics: { days_per_week: 4, experience_level: "intermediate" }, recent_training: "ACTIVE",
};

function enginePlan() {
  return JSON.parse(JSON.stringify(buildMasterEngineV2({
    intake: PERSONA_INTAKE,
    evaluationContext: { system_time: "2026-10-01T08:00:00.000Z", assessmentDate: "2026-10-01" },
    nutritionFoodCatalog: CATALOG,
    options: {},
  })));
}

test("B26-A P1: the engine records the intake measurements in the plan's client_profile — and its own targets (never the 2602 estimate)", () => {
  const plan = enginePlan();
  assert.deepEqual(
    { age: plan.client_profile.age, height_cm: plan.client_profile.height_cm, weight_kg: plan.client_profile.weight_kg, bmi: plan.client_profile.bmi },
    { age: 28, height_cm: 178, weight_kg: 92, bmi: 29 },
  );
  // Pinned from the engine's own run on this persona (2026-11-10):
  // TDEE 2850, 20% deficit -> 2280 kcal. The 2602 figure was an
  // independent estimate, never engine output, and is pinned nowhere.
  const t = plan.nutrition_program.targets;
  assert.equal(t.target_calories, 2280);
  assert.equal(t.protein_g, 176);
  assert.equal(t.carb_g, 268);
  assert.equal(t.fat_g, 56);
});

test("B26-A P1: the resolver reads the engine's suffixed profile keys (weight_kg / height_cm), and invents nothing when all sources are missing", () => {
  const fromProfile = resolveAuthoritativeMeasurements({
    user: {},
    intake: {},
    program: { program_data: { client_profile: { age: 28, height_cm: 178, weight_kg: 92, gender: "male" } } },
  });
  assert.equal(fromProfile.height_cm, 178);
  assert.equal(fromProfile.age, 28);
  assert.equal(fromProfile.current_weight_kg, 92);
  assert.equal(fromProfile.measurement_source.type, "PROGRAM_PROFILE");

  // The old bare keys still resolve (backwards compatibility).
  const fromBareKeys = resolveAuthoritativeMeasurements({
    user: {},
    intake: {},
    program: { program_data: { client_profile: { age: 30, height: 180, weight: 80 } } },
  });
  assert.equal(fromBareKeys.height_cm, 180);
  assert.equal(fromBareKeys.current_weight_kg, 80);

  // Nothing anywhere: nulls, never 26 / 180 / 80, and no valid BMI.
  const empty = resolveAuthoritativeMeasurements({ user: {}, intake: {}, program: { program_data: {} } });
  assert.equal(empty.height_cm, null);
  assert.equal(empty.age, null);
  assert.equal(empty.current_weight_kg, null);
  assert.equal(empty.bmi_evaluation.is_valid, false);
  assert.equal(empty.bmi_evaluation.bmi, null);
});

test("B26-A P1: the server rewrites a baked wrong client block from the plan's own profile, and never clobbers a real value", () => {
  // The live trial plan's baked wrong block (26 / 180 / 80) is repaired.
  const baked = {
    client: { age: 26, height_cm: 180, weight_kg: 80, full_name: "عميل تجريبي" },
    client_profile: { age: 28, height_cm: 178, weight_kg: 92, gender: "male" },
  };
  reconcileClientBlockFromProfile(baked);
  assert.deepEqual(
    { age: baked.client.age, height_cm: baked.client.height_cm, weight_kg: baked.client.weight_kg },
    { age: 28, height_cm: 178, weight_kg: 92 },
  );
  assert.equal(baked.client.full_name, "عميل تجريبي", "unrelated client fields are untouched");

  // A missing measurement is filled from the profile.
  const missing = { client: {}, client_profile: { age: 28, height_cm: 178, weight_kg: 92, gender: "male" } };
  reconcileClientBlockFromProfile(missing);
  assert.equal(missing.client.age, 28);
  assert.equal(missing.client.weight_kg, 92);
  assert.equal(missing.client.gender, "male");

  // A real, different value (a coach correction) is kept, not overwritten.
  const corrected = {
    client: { age: 30, height_cm: 179, weight_kg: 90 },
    client_profile: { age: 28, height_cm: 178, weight_kg: 92, gender: "male" },
  };
  reconcileClientBlockFromProfile(corrected);
  assert.deepEqual(
    { age: corrected.client.age, height_cm: corrected.client.height_cm, weight_kg: corrected.client.weight_kg },
    { age: 30, height_cm: 179, weight_kg: 90 },
  );

  // A plan with no profile is left exactly as sent.
  const legacy = { client: { age: 26, height_cm: 180, weight_kg: 80 } };
  reconcileClientBlockFromProfile(legacy);
  assert.deepEqual(legacy.client, { age: 26, height_cm: 180, weight_kg: 80 });

  // A profile with no usable measurements repairs nothing.
  const nullProfile = {
    client: { age: 26, height_cm: 180, weight_kg: 80 },
    client_profile: { age: null, height_cm: null, weight_kg: null },
  };
  reconcileClientBlockFromProfile(nullProfile);
  assert.deepEqual(
    { age: nullProfile.client.age, height_cm: nullProfile.client.height_cm, weight_kg: nullProfile.client.weight_kg },
    { age: 26, height_cm: 180, weight_kg: 80 },
  );
});

test("B26-A P1: the protein-sparing check skips cleanly without a weight instead of scoring an invented 80 kg", () => {
  const skipped = evaluateProteinSparingRequirement({
    targetCalories: 1400, tdee: 2200, clientWeightKg: null, currentProteinG: 140,
  });
  assert.equal(skipped.is_deficient, false);
  assert.equal(skipped.status, "WEIGHT_UNKNOWN");
  assert.equal(skipped.recommended_protein_g, null);
  assert.match(skipped.message_ar, /الوزن غير مسجل/);

  // An explicit weight still evaluates exactly as before.
  const evaluated = evaluateProteinSparingRequirement({
    targetCalories: 1400, tdee: 2200, clientWeightKg: 80, currentProteinG: 140,
  });
  assert.equal(evaluated.recommended_multiplier, 2.3);
  assert.equal(evaluated.recommended_protein_g, 184);
  assert.equal(evaluated.is_deficient, true);
});

test("B26-A P1: the preflight shield blocks a plan with no recorded weight instead of scoring an invented 80 kg", () => {
  const base = {
    training_plan: { days: [{ exercises: [{ sets: 3, target_muscle: "chest" }, { sets: 3, target_muscle: "back" }, { sets: 3, target_muscle: "legs" }] }] },
    nutrition_plan: { target_calories: 2000, target_protein: 160, hydration_liters: 3.5, meals: [{}, {}] },
    supplements_plan: [],
  };
  const noWeight = auditPlanPreflightQuality({ program: { ...base, client: { medical_conditions: [] } } });
  assert.equal(noWeight.is_deployable, false);
  assert.equal(noWeight.status, "BLOCKED_CRITICAL_RISKS");
  assert.ok(noWeight.blockers.some((b) => b.includes("الوزن غير مسجل")), JSON.stringify(noWeight.blockers));

  const withWeight = auditPlanPreflightQuality({ program: { ...base, client: { weight_kg: 80, medical_conditions: [] } } });
  assert.ok(!withWeight.blockers.some((b) => b.includes("الوزن غير مسجل")));
  assert.equal(withWeight.is_deployable, true);
});

test("B26-A P1: the editor and the header carry no invented measurement constants anymore", () => {
  const editorSrc = fs.readFileSync(path.join(ROOT, "frontend/src/pages/CoachEditor/hooks/useCoachEditorData.js"), "utf8");
  assert.match(editorSrc, /realMeasurement\(clientProfile\?\.age/, "the editor resolves age from the intake-sourced profile");
  assert.doesNotMatch(editorSrc, /age: user\.age \|\| clientInfo\.age \|\| 26/, "the 26-year fallback is gone");
  assert.doesNotMatch(editorSrc, /height_cm: user\.height \|\| user\.height_cm \|\| clientInfo\.height_cm \|\| 180/, "the 180 cm fallback is gone");
  assert.doesNotMatch(editorSrc, /weight_kg: user\.weight \|\| user\.weight_kg \|\| clientInfo\.weight_kg \|\| 80/, "the 80 kg fallback is gone");

  const headerSrc = fs.readFileSync(path.join(ROOT, "frontend/src/pages/CoachEditor/components/CoachHeaderBar.jsx"), "utf8");
  assert.doesNotMatch(headerSrc, /\|\| 27\} سنة/, "the 27-year display fallback is gone");
  assert.doesNotMatch(headerSrc, /\|\| 84\.5\} كجم/, "the 84.5 kg display fallback is gone");
  assert.doesNotMatch(headerSrc, /\|\| 180\} سم/, "the 180 cm display fallback is gone");

  const drawerSrc = fs.readFileSync(path.join(ROOT, "frontend/src/components/customers/ClientSlideOverDrawer.jsx"), "utf8");
  assert.doesNotMatch(drawerSrc, /nutritionCalories \|\| 2150/, "the 2150 kcal template is gone");
  assert.doesNotMatch(drawerSrc, /nutritionProtein \|\| 160/, "the 160 g template protein is gone");
});

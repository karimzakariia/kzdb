import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import {
  CalorieDirection,
  Sex,
} from "../src/intake-decision-engine/index.js";
import {
  buildNutritionPlanningSnapshot,
  NUTRITION_PLANNING_SNAPSHOT_VERSION,
} from "z-coaching-intake-decision-engine/nutrition-planning-snapshot";
import {
  buildNutritionEnergyTarget,
  NUTRITION_ENERGY_TARGET_VERSION,
  NutritionEnergyCalculationMethod,
  NutritionEnergyTargetStatus,
  NutritionPalCategory,
} from "z-coaching-intake-decision-engine/nutrition-energy-target";
import * as nutritionMacroTargetsApi from "z-coaching-intake-decision-engine/nutrition-macro-targets";
import { completeIntake, ASSESSMENT_CONTEXT } from "./fixtures/complete-intake.js";

const { buildNutritionMacroTargets } = nutritionMacroTargetsApi;

const evaluationContext = Object.freeze({
  system_time: new Date(ASSESSMENT_CONTEXT.assessmentDate).toISOString(),
  assessmentDate: ASSESSMENT_CONTEXT.assessmentDate,
});
const nutritionFoodCatalog = JSON.parse(
  fs.readFileSync(new URL("../data/catalogs/core-global-food-batch-v1.json", import.meta.url), "utf8"),
);

/**
 * B23-08: the 1.6 g/kg elderly auto-cap is REMOVED (Karim, decided).
 * Protein is flagged for a kidney check, never capped by the system
 * (owner decision Q13) — the cap contradicted that, and it left an
 * 85-year-old at 154 g protein and 52 g carbs a day, near-ketogenic at
 * the 1200 kcal floor. The bloodwork cap (a lab protein_cap_g_per_kg)
 * still wins when it is lower — that is a different, measured cap, and
 * this package does not touch it.
 *
 * The auto-cap lived in TWO stages that had to agree, so both go:
 * - src/master-engine-v2/build-master-engine-v2.js (the served plan)
 * - src/nutrition-macro-targets/build-nutrition-macro-targets.js
 *   (the intake-decision stage targets; its own comment says it caps
 *   "so the two stages keep agreeing" — removing one side only would
 *   re-open the disagreement it was written to prevent)
 * - the diabetic top-up in src/adaptation-engine/build-adapted-plan.js
 *   no longer reads the removed guardrail cap.
 *
 * What stays: the ELDERLY_PROTEIN_KIDNEY_CHECK flag + coach review hold,
 * the 30% carbohydrate floor, and the guardrails keys (saved plans carry
 * them; they now report false/null on new plans).
 */
function buildElderlyDeficitProgram() {
  const intake = JSON.parse(JSON.stringify(completeIntake()));
  // 80 years old at the 2026-07-14 assessment date; male, 82 kg, 178 cm
  // (BMI 25.9, so the reference weight is the actual 82 kg).
  intake.personal = { ...intake.personal, dateOfBirth: "1946-01-15" };
  intake.goals = { ...(intake.goals || {}), primary: "FAT_LOSS" };
  intake.training = { ...(intake.training || {}), experience: "BEGINNER" };
  return buildMasterEngineV2({ intake, evaluationContext, nutritionFoodCatalog, options: {} });
}

function decisionFlagCodes(program) {
  return (program.intake_decision?.review_flags || []).map((f) => (typeof f === "string" ? f : f.code || f.type));
}

function kidneyCheckFlag(program) {
  return (program.intake_decision?.review_flags || []).find(
    (f) => (typeof f === "object" ? f.code : f) === "ELDERLY_PROTEIN_KIDNEY_CHECK",
  );
}

test("B23-08: an 80-year-old in deficit gets the standard 2.2 g/kg protein rate, not the 1.6 cap", () => {
  const program = buildElderlyDeficitProgram();
  const t = program.nutrition_program.targets;
  // 82 kg x 2.2 = 180.4 -> 180 g. On the capped base this was 82 x 1.6 = 131 g.
  assert.equal(t.protein_per_kg, 2.2, `protein rate must be the uncapped deficit rate, got ${t.protein_per_kg}`);
  assert.equal(t.protein_g, 180, `protein must be 180 g, got ${t.protein_g}`);
  assert.equal(t.clinical_guardrails.elderly_protein_capped, false, "no elderly cap is recorded");
  assert.equal(t.clinical_guardrails.elderly_protein_cap_per_kg, null, "no elderly cap value is recorded");
});

test("B23-08: the kidney-check flag and coach review stay, and carbs stay above the 30% floor", () => {
  const program = buildElderlyDeficitProgram();
  const t = program.nutrition_program.targets;
  assert.ok(
    decisionFlagCodes(program).includes("ELDERLY_PROTEIN_KIDNEY_CHECK"),
    `kidney-check flag must stay in the decision, got: ${JSON.stringify(decisionFlagCodes(program))}`,
  );
  const flag = kidneyCheckFlag(program);
  assert.ok(flag && typeof flag.message === "string", "the kidney-check flag carries a message");
  assert.ok(
    !/capped at 1\.6/i.test(flag.message),
    `the flag must no longer say protein is capped at 1.6, got: ${flag.message}`,
  );
  assert.equal(program.intake_decision.plan_status, "COACH_REVIEW_REQUIRED", "an elderly plan is not READY");
  const carbShare = (t.carbohydrate_g * 4) / t.target_calories;
  assert.ok(carbShare >= 0.3, `carbs must stay at/above 30% of calories, got ${(carbShare * 100).toFixed(0)}%`);
});

// The intake-decision stage targets (same builders as
// test/nutrition-macro-targets.test.js).
function makeSnapshot({ client = {}, body = {}, goal = {}, activity = {} } = {}) {
  return {
    snapshot_version: NUTRITION_PLANNING_SNAPSHOT_VERSION,
    client: { age_years: 32, sex: Sex.FEMALE, ...client },
    body: { height_cm: 165, weight_kg: 72, ...body },
    goal: { calorie_direction: CalorieDirection.MAINTENANCE, ...goal },
    activity: { recommended_resistance_days: 0, additional_sports: [], ...activity },
  };
}

function makeEnergyTarget(snapshot, { targetCalories = 2310, calorieDirection = snapshot.goal.calorie_direction } = {}) {
  return {
    energy_target_version: NUTRITION_ENERGY_TARGET_VERSION,
    source_snapshot_version: snapshot.snapshot_version,
    status: NutritionEnergyTargetStatus.READY,
    calculation_method: NutritionEnergyCalculationMethod.NASEM_DRI_2023_EER_ADULT,
    activity_assessment: { pal_category: NutritionPalCategory.INACTIVE, weighted_sport_minutes: 0 },
    calorie_direction: calorieDirection,
    target_calories: targetCalories,
    calibration_required: targetCalories !== null,
    constraints: [],
    reasons: [],
  };
}

test("B23-08: the macro-targets stage no longer caps protein at 1.6 for an 80-year-old", () => {
  const snapshot = makeSnapshot({
    client: { age_years: 80, sex: Sex.FEMALE },
    goal: { calorie_direction: CalorieDirection.DEFICIT },
  });
  const targets = buildNutritionMacroTargets({
    nutritionPlanningSnapshot: snapshot,
    nutritionEnergyTarget: makeEnergyTarget(snapshot),
  });
  // 72 kg x 2.2 = 158.4 -> 160 g (nearest 5), the same as a younger
  // client in deficit. On the capped base this was 72 x 1.6 = 115 g.
  assert.equal(targets.protein.factor_g_per_kg, 2.2);
  assert.equal(targets.protein.target_g, 160);
});

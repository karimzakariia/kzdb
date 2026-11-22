import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";

/**
 * B34-I — a first-time lifter's plan generation must not fail.
 *
 * The form's training-age question maps "never" to the canonical
 * experience NEVER_TRAINED (a designed fourth level: the decision
 * rules and the training-age volume policy branch on it). The
 * adapter's early experience map knew only the three older levels, so
 * the FIRST adaptation resolved NEVER_TRAINED fine — and the engine's
 * internal re-adaptation of the canonical intake then threw
 * INVALID_FIELD_VALUE, refusing generation with a 400 on every
 * production path. A client who never lifted weights could never get
 * a plan. The adapter now accepts its own canonical value, making
 * adaptation idempotent for this level.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));
const CTX = Object.freeze({ system_time: "2026-09-01T08:00:00.000Z", assessmentDate: "2026-09-01" });

const formAnswers = () => ({
  gender: "male", age: "24", height_cm: "176", weight_kg: "80",
  circumferences: { neck_cm: "38", waist_cm: "90", hips_cm: "100" },
  primary_goal: "muscle_gain", neat_level: "moderate", occupation_type: "DESK_OFFICE",
  dangerous_symptoms: ["NONE"],
  medical_conditions: {
    has_conditions: false, selected: [],
    bariatric: { is_operated: false, meal_capacity_grams: "150_200", dumping_syndrome: false },
    diabetes: { type: "type2", uses_insulin: false, icr_ratio: "", hba1c: "" },
    favism_g6pd: false, renal_hepatic_issue: false, thyroid: "none", gi_issues: [],
    female_cases: { is_pcos: false, is_lactating: false, is_postpartum: false },
    hypertension: false, gout: false, cholecystectomy: false, other_notes: "",
  },
  injuries_map: { has_injuries: false, selected_areas: [] },
  meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
  sleep_schedule: { pattern: "regular_night", average_hours: "7_8", bedtime_hour: "23:00" },
  training_environment: "commercial_gym",
  // Exactly what FullIntakeForm sends for "أول مرة أتمرن حديد".
  training_logistics: { days_per_week: 3, experience_level: "beginner", training_age: "never", has_other_sports: false },
});

test("B34-I: adapting a never-trained intake twice (the production sequence) does not throw", () => {
  const once = adaptIntakePayloadToCanonicalEngine(structuredClone(formAnswers()));
  assert.equal(once.training.experience, "NEVER_TRAINED");
  assert.equal(once.training.trainingAge, "never");
  let twice;
  assert.doesNotThrow(() => { twice = adaptIntakePayloadToCanonicalEngine(structuredClone(once)); });
  assert.equal(twice.training.experience, "NEVER_TRAINED");
  assert.equal(twice.training.trainingAge, "never");
});

test("B34-I: the engine builds a full plan for a never-trained client from the adapted intake", () => {
  const canonical = adaptIntakePayloadToCanonicalEngine(structuredClone(formAnswers()));
  const program = buildMasterEngineV2({ intake: canonical, evaluationContext: CTX, nutritionFoodCatalog: CATALOG, options: {} });
  assert.ok((program.training_program?.weeks || []).length > 0, "training weeks are built");
  assert.ok((program.nutrition_program?.culinary_meals || []).length >= 3, "meals are built");
  assert.notEqual(program.intake_decision.plan_status, "BLOCKED");
});

test("B34-I: a genuinely invalid experience value is still refused", () => {
  const answers = formAnswers();
  answers.training_logistics = { days_per_week: 3, experience_level: "world_champion", has_other_sports: false };
  assert.throws(() => adaptIntakePayloadToCanonicalEngine(structuredClone(answers)), /INVALID_FIELD_VALUE|قيمة غير صالحة/);
});

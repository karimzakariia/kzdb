import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";

/**
 * B36 (trial finding, client 1015, 2026-11-22): the coach-facing gout
 * guidance promises "water of no less than 3.5 L" for a gout diagnosis
 * (intakePreflightEngine), but the plan's water target was the plain
 * weight-based value (3.3 L for the 98 kg trial client) — the engine only
 * raised water when LAB uric acid was elevated (biomarker guardrail).
 * A diagnosed gout client without labs must still get the guidance's own
 * 3.5 L floor; everyone else's water must not move.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));
const CTX = Object.freeze({ system_time: "2026-09-01T08:00:00.000Z", assessmentDate: "2026-09-01" });

const formAnswers = (selected, extraMedical = {}) => ({
  gender: "male", age: "45", height_cm: "175", weight_kg: "98",
  circumferences: { neck_cm: "42", waist_cm: "106", hips_cm: "110" },
  primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE",
  dangerous_symptoms: ["NONE"],
  medical_conditions: {
    has_conditions: selected.length > 0, selected,
    bariatric: { is_operated: false, meal_capacity_grams: "150_200", dumping_syndrome: false },
    diabetes: { type: "", uses_insulin: false, icr_ratio: "", hba1c: "" },
    favism_g6pd: false, renal_hepatic_issue: false, thyroid: "none", gi_issues: [],
    female_cases: { is_pcos: false, is_lactating: false, is_postpartum: false },
    hypertension: false, gout: false, cholecystectomy: false, other_notes: "",
    ...extraMedical,
  },
  injuries_map: { has_injuries: false, selected_areas: [] },
  meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
  sleep_schedule: { pattern: "regular_night", average_hours: "7_8", bedtime_hour: "23:00" },
  training_environment: "commercial_gym",
  training_logistics: { days_per_week: 3, experience_level: "intermediate", has_other_sports: false },
});

const buildAdapted = (answers) => {
  const canonical = adaptIntakePayloadToCanonicalEngine(structuredClone(answers));
  return buildMasterEngineV2({ intake: canonical, evaluationContext: CTX, nutritionFoodCatalog: CATALOG, options: {} });
};

test("B36: a diagnosed gout client (no labs) gets the guidance's 3.5 L water floor", () => {
  const program = buildAdapted(formAnswers(["gout"], { gout: true }));
  const targets = program.nutrition_program.targets;
  assert.ok(targets.water_liters >= 3.5, `water_liters ${targets.water_liters} must be >= 3.5 for gout`);
  assert.ok(targets.hydration.rest_day_water_liters >= 3.5, `rest-day water ${targets.hydration.rest_day_water_liters} must be >= 3.5`);
  assert.ok(targets.hydration.training_day_water_liters >= 4.0, `training-day water ${targets.hydration.training_day_water_liters} must be >= 4.0 (floor + 0.5)`);
});

test("B36: the same client without gout keeps the plain weight-based water target", () => {
  const program = buildAdapted(formAnswers([]));
  const targets = program.nutrition_program.targets;
  assert.ok(targets.water_liters < 3.5, `water_liters ${targets.water_liters} must stay the weight-based value (< 3.5) without gout`);
  assert.equal(targets.hydration.rest_day_water_liters, targets.water_liters);
});

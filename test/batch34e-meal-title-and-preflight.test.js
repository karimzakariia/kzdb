import test from "node:test";
import assert from "node:assert/strict";

import { buildCulinaryRecipeMeals, titleFromServedItems } from "../src/nutrition-meal-context-v2/build-culinary-meals.js";
import { calculateUniversalNutritionTargets } from "../src/master-engine-v2/build-master-engine-v2.js";
import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";
import { auditIntakeClinicalAndBiomechanicalSafety } from "../frontend/src/utils/intakePreflightEngine.js";

/**
 * B34-E (retest-3 small parity items), engine/preflight half:
 *
 * (1) Dinner title mismatch. CASE D derives a meal's title from the protein
 * actually served, but the daily-variety pass (diversifyDailyProteins) then
 * swapped the dinner protein for an equivalent (chicken at lunch AND dinner
 * is a repeated plate) and left the derived title behind — the live re-test
 * served camel meat and white fish under a "grilled chicken breast" title
 * (clients 1007/1009/1010). Fix: a variety swap re-derives the title when
 * the title was itself derived from the pre-swap items.
 *
 * (2) Caution badge on clean intakes. The intake form stores a clean bill
 * of health as medical_conditions.selected: ["none"]; the preflight engine
 * counted that sentinel as a condition, so has_medical_conditions was true
 * and the coach's pre-check modal showed «يتطلب مراعاة محاذير» on
 * completely clean intakes (client 1008). Fix: the "none" sentinel is
 * filtered out of the selected-conditions list.
 */

const BASE_ANSWERS = {
  health_data_consent: { accepted: true, version: "PDPL-2026-09", accepted_at: "2026-09-01T10:00:00.000Z" },
  dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: ["none"], bariatric: { is_operated: false, meal_capacity_grams: "150_200", dumping_syndrome: false }, diabetes: { type: "", uses_insulin: false, icr_ratio: "", hba1c: "" }, favism_g6pd: false, renal_hepatic_issue: false, thyroid: "", gi_issues: [], female_cases: { is_pcos: false, is_lactating: false, is_postpartum: false }, hypertension: false, gout: false, cholecystectomy: false, other_notes: "" },
  injuries_map: { has_injuries: false, selected_areas: ["none"], knee: [], spine_back: [], shoulder: [], core: [], other_joints: [], injury_nature: "", pain_relieved_by_rest: false },
  smoking_status: "non_smoker", current_meds_supplements_list: [], current_meds_supplements: "",
  religion: "MUSLIM", christianFastingStyle: "PESCATARIAN_ALLOWED",
  strict_allergies: ["none"], other_allergies: "",
  cuisine_preference: "egyptian_traditional", food_budget: "MEDIUM", food_prep_ability: "FULL_KITCHEN",
  cravings_pattern: "controlled", beverage_sugar_intake: "zero_or_sweetener",
  sleep_schedule: { pattern: "regular_night", average_hours: "7_8", bedtime_hour: "00:30" },
  disliked_foods: [], disliked_foods_text: "",
  cardio: { walkingAbility: "EASY", maxSessionsPerWeek: 3, maxDurationMinutes: 30, additionalSports: [] },
  training_environment: "commercial_gym",
  recent_training: "ACTIVE", focus_muscles: [],
  media_uploads: { front_url: "", side_url: "", back_url: "", inbody_report_url: "", medical_reports_urls: [] },
};

const TRIAL_ANSWERS = {
  ...BASE_ANSWERS,
  gender: "male", age: "28", height_cm: "178", weight_kg: "92",
  circumferences: { neck_cm: "42", waist_cm: "100", hips_cm: "104" },
  primary_goal: "recomposition", neat_level: "moderate", occupation_type: "DESK_OFFICE",
  meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
  average_daily_steps: "6000_9000",
  training_logistics: { days_per_week: 3, experience_level: "intermediate", has_other_sports: false },
};

const CTX = { system_time: "2026-09-01T08:00:00.000Z", assessmentDate: "2026-09-01" };

test("B34-E: every CASE D meal title names the protein actually served, after the variety pass", () => {
  const canonical = adaptIntakePayloadToCanonicalEngine(TRIAL_ANSWERS);
  const targets = calculateUniversalNutritionTargets(canonical, CTX, TRIAL_ANSWERS);
  const meals = buildCulinaryRecipeMeals(targets, canonical, TRIAL_ANSWERS);
  assert.ok(meals.length >= 3, "expected at least 3 meals");
  for (const meal of meals) {
    const derived = titleFromServedItems(meal.meal_number, meal.items);
    if (!derived) continue;
    assert.equal(
      meal.recipe_title_ar,
      derived,
      `meal ${meal.meal_number} title "${meal.recipe_title_ar}" does not match its served items (derived: "${derived}")`,
    );
  }
  // The live defect specifically: dinner must not say chicken when the
  // plate's protein was diversified away from chicken.
  const dinner = meals.find((m) => m.meal_number === 3);
  const dinnerProteins = (dinner.items || [])
    .filter((i) => String(i.category).toUpperCase() === "PROTEIN")
    .map((i) => i.food_code);
  if (!dinnerProteins.includes("CHICKEN_BREAST")) {
    assert.ok(!dinner.recipe_title_ar.includes("صدور دجاج"), `dinner title still names chicken: ${dinner.recipe_title_ar}`);
  }
});

test("B34-E: a clean intake (selected: ['none']) carries no medical-conditions flag", () => {
  const result = auditIntakeClinicalAndBiomechanicalSafety({ answers: TRIAL_ANSWERS });
  assert.equal(result.has_medical_conditions, false);
  assert.equal(result.has_injuries, false);
});

test("B34-E: a real condition still raises the medical-conditions flag", () => {
  const withDiabetes = {
    ...TRIAL_ANSWERS,
    medical_conditions: { ...TRIAL_ANSWERS.medical_conditions, has_conditions: true, selected: ["diabetes"] },
  };
  const result = auditIntakeClinicalAndBiomechanicalSafety({ answers: withDiabetes });
  assert.equal(result.has_medical_conditions, true);
});

/* Step 2, section B: the raw answers reach the generators on the production path (canonical intake
   plus toEngineInput), and the clinical fixes that ride on them. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";
import { toEngineInput } from "../src/intake-decision-engine/adapters/engine-input.js";
import { evaluateIntake } from "z-coaching-intake-decision-engine";
import {
  buildAllergenContext, isFoodClinicallySafe, generateSmartSwaps,
} from "../src/nutrition-meal-context-v2/build-culinary-meals.js";
import { isAllowedForCooking } from "../src/nutrition-meal-context-v2/domain/cooking-ability.js";
import { foodAllergyFlags } from "../src/nutrition-plate-flags/derive-plate-flags.js";
import { generatePeriWorkoutNutrientTimingSchedule } from "../src/execution-engines/circadian-nutrient-timing-engine.js";
import { isLevothyroxineMedicationList } from "../src/execution-engines/drug-interaction-firewall.js";
import { isFoodClinicallySafe as webFoodSafe, FOOD_DATABASE } from "../frontend/src/utils/foodSwapEngine.js";

const CATALOG = JSON.parse(fs.readFileSync(new URL("../data/catalogs/core-global-food-batch-v1.json", import.meta.url), "utf8"));
const CONTEXT = { system_time: "2026-09-22T08:00:00.000Z", assessmentDate: "2026-09-22" };

const answers = (extra = {}) => ({
  gender: "male", age: "30", height_cm: "178", weight_kg: "92", circumferences: { neck_cm: "38", waist_cm: "99", hips_cm: "102" },
  primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE", dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: ["none"] }, injuries_map: { has_injuries: false, selected_areas: ["none"] },
  religion: "MUSLIM", strict_allergies: ["none"], meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
  training_environment: "commercial_gym", training_logistics: { days_per_week: 4, experience_level: "intermediate" }, recent_training: "ACTIVE",
  ...extra,
});
// The production call of every generator.
function generate(extra = {}, context = CONTEXT) {
  const raw = answers(extra);
  const canonical = adaptIntakePayloadToCanonicalEngine(structuredClone(raw));
  return buildMasterEngineV2({
    intake: toEngineInput(canonical, raw), evaluationContext: context, nutritionFoodCatalog: CATALOG, options: {},
  });
}
const items = (plan) => plan.nutrition_program.culinary_meals.flatMap((m) => m.items);
const conditions = (...selected) => ({ medical_conditions: { has_conditions: true, selected } });

test("tape measures reach the production path: US Navy body fat drives Katch-McArdle", () => {
  assert.equal(generate().nutrition_program.targets.bmr_formula, "KATCH_MCARDLE");
});

test("focus muscles, dislikes and bariatric fields reach the production path", () => {
  assert.deepEqual(generate({ focus_muscles: ["arms"] }).training_program.muscle_bias, ["BICEPS", "TRICEPS"]);
  const disliked = generate({ disliked_foods: ["كوسة", "زيت زيتون"] });
  for (const item of items(disliked)) {
    assert.ok(!/كوسة|زيت (ال)?زيتون/.test(item.name_ar.replace(/\(من غير[^)]*\)/g, "")), item.name_ar);
  }
  const bariatric = { has_conditions: true, selected: ["bariatric_surgery"], bariatric: { is_operated: true, meal_capacity_grams: "100_150", dumping_syndrome: true } };
  const raw = answers({ medical_conditions: bariatric });
  const context = buildAllergenContext(adaptIntakePayloadToCanonicalEngine(structuredClone(raw)), toEngineInput(adaptIntakePayloadToCanonicalEngine(structuredClone(raw)), raw));
  assert.equal(context.isDumpingSyndrome, true);
  assert.equal(toEngineInput(adaptIntakePayloadToCanonicalEngine(structuredClone(raw)), raw).medical_conditions.bariatric.meal_capacity_grams, "100_150");
  // A bariatric client's plan is still withheld for medical review.
  assert.equal(generate({ medical_conditions: bariatric }).nutrition_program.withheld, true);
});

test("Ramadan and a rotating shift arrive; meal timing is held for the coach in Ramadan", () => {
  const ramadan = generate({ meal_structure: { meals_count: "3_meals", intermittent_fasting: "16_8" } }, { system_time: "2027-02-15T08:00:00.000Z", assessmentDate: "2027-02-15" });
  assert.equal(ramadan.nutrition_program.targets.fasting_window?.protocol, "RAMADAN");
  assert.equal(ramadan.nutrition_program.circadian_timing.held_for_coach_review, true);
  const shift = generate({ sleep_schedule: { pattern: "rotating_shifts", average_hours: "7_8" } });
  assert.equal(shift.nutrition_program.circadian_timing.held_for_coach_review, true);
});

test("client_profile records gender, setting, injuries, conditions and allergies", () => {
  const plan = generate({
    gender: "female", strict_allergies: ["dairy_lactose"], ...conditions("diabetes"),
    injuries_map: { has_injuries: true, selected_areas: ["core", "knee"] },
  });
  const profile = plan.client_profile;
  assert.equal(profile.gender, "female");
  assert.equal(profile.training_environment, "commercial_gym");
  assert.deepEqual([...profile.injuries].sort(), ["core", "knee"]);
  assert.ok(profile.conditions.includes("diabetes"));
  assert.ok(profile.allergies.includes("dairy_lactose"));
  assert.equal(new Set(profile.conditions.map((c) => c.toLowerCase())).size, profile.conditions.length);
});

test("the second adaptation loses and duplicates nothing", () => {
  const raw = answers({ ...conditions("diabetes"), current_meds_supplements: ["diabetes_meds", "creatine"], injuries_map: { has_injuries: true, selected_areas: ["core"] } });
  const first = adaptIntakePayloadToCanonicalEngine(structuredClone(raw));
  const second = adaptIntakePayloadToCanonicalEngine(structuredClone(toEngineInput(first, raw)));
  assert.deepEqual(second.medical.conditions, first.medical.conditions);
  assert.deepEqual(second.medical.medications, first.medical.medications);
  assert.deepEqual(second.medical.supplements, first.medical.supplements);
  assert.deepEqual(second.training.injuries, first.training.injuries);
});

test("sleep bands and the core injury map", () => {
  const hours = (average_hours) => adaptIntakePayloadToCanonicalEngine(answers({ sleep_schedule: { average_hours } })).lifestyle.sleep.averageHours;
  assert.equal(hours("less_than_6"), 5.5);
  assert.equal(hours("more_than_8"), 8.5);
  const core = adaptIntakePayloadToCanonicalEngine(answers({ injuries_map: { has_injuries: true, selected_areas: ["core"] } }));
  assert.deepEqual(core.training.injuries.map((i) => i.area), ["ABDOMINAL_WALL"]);
  assert.equal(core.training.injuries[0].movementImpact, "LIMITS");
});

test("supplement ticks are not medications; a contraindicated one is flagged", () => {
  const canonical = adaptIntakePayloadToCanonicalEngine(answers({ current_meds_supplements: ["creatine", "vitamin_d"] }));
  assert.deepEqual(canonical.medical.medications, []);
  assert.deepEqual(canonical.medical.supplements, ["creatine", "vitamin_d"]);
  const codes = (extra) => {
    const c = adaptIntakePayloadToCanonicalEngine(answers(extra));
    return (evaluateIntake(c, CONTEXT).review_flags || []).map((f) => f.code);
  };
  assert.ok(!codes({ current_meds_supplements: ["creatine"] }).includes("MEDICATION_REPORTED_NO_AUTOMATIC_INTERPRETATION"));
  assert.ok(codes({ current_meds_supplements: ["blood_pressure_meds"] }).includes("MEDICATION_REPORTED_NO_AUTOMATIC_INTERPRETATION"));
  const plan = generate({ ...conditions("hypertension"), current_meds_supplements: ["pre_workout"] });
  assert.ok(plan.supplement_safety.withheld_supplements.some((s) => s.source === "CLIENT_DECLARED" && s.supplement === "PRE_WORKOUT"));
});

test("thyroid and diabetes medication ticks protect and ask the coach", () => {
  assert.equal(isLevothyroxineMedicationList(["THYROID_MEDS"]), true);
  const canonical = adaptIntakePayloadToCanonicalEngine(answers({ current_meds_supplements: ["diabetes_meds"] }));
  assert.ok(canonical.medical.conditions.some((c) => c.conditionCode === "DIABETES"));
  assert.ok(!canonical.medical.conditions.some((c) => c.conditionCode === "INSULIN_DEPENDENT_DIABETES"));
  const plan = generate({ current_meds_supplements: ["diabetes_meds"] });
  assert.ok(plan.nutrition_program.targets.carb_g >= 130);
  const flags = evaluateIntake(canonical, CONTEXT).review_flags.map((f) => f.code);
  assert.ok(flags.includes("DIABETES_MEDICATION_CONFIRM_INSULIN_OR_ORAL"));
});

test("lactose intolerance alone keeps low-lactose dairy; a milk allergy blocks it all", () => {
  const context = (list) => {
    const raw = answers({ strict_allergies: list });
    const canonical = adaptIntakePayloadToCanonicalEngine(structuredClone(raw));
    return buildAllergenContext(canonical, toEngineInput(canonical, raw));
  };
  const intolerant = context(["lactose_intolerance"]);
  for (const code of ["GREEK_YOGURT", "COTTAGE_CHEESE", "WHEY_PROTEIN"]) assert.equal(isFoodClinicallySafe(code, intolerant), true, code);
  for (const code of ["LABNEH_LIGHT", "SKIM_MILK", "LABAN_RAYEB_LOWFAT"]) assert.equal(isFoodClinicallySafe(code, intolerant), false, code);
  for (const list of [["milk_allergy"], ["dairy_lactose"]]) {
    for (const code of ["GREEK_YOGURT", "COTTAGE_CHEESE", "WHEY_PROTEIN"]) assert.equal(isFoodClinicallySafe(code, context(list)), false, `${list} ${code}`);
  }
  const web = (code, allergies) => webFoodSafe(FOOD_DATABASE[code], { allergies });
  assert.equal(web("GREEK_YOGURT_NONFAT", ["milk_allergy"]), false);
  assert.equal(web("LABNEH_LIGHT", ["lactose_intolerance"]), false);
});

test("boiled eggs and egg whites carry the egg flag", () => {
  for (const code of ["EGG_WHOLE_HARD_BOILED", "EGG_WHITE_COOKED"]) assert.ok(foodAllergyFlags(code).includes("EGG"), code);
});

test("circadian foods respect diabetes, allergies and the eating window", () => {
  const schedule = generatePeriWorkoutNutrientTimingSchedule({
    workout_time: "17:00",
    food_flags: { isDiabetic: true, isDairyExcluded: true, isNutsExcluded: true },
    eating_window: { start: "12:00", end: "20:00" },
  });
  const text = schedule.timeline.map((t) => t.recommended_foods_ar || "").join(" ").replace(/\(من غير[^)]*\)/g, "");
  assert.ok(!/تمر|موز|زبادي|جبن|واي|لوز|جوز/.test(text), text);
  for (const entry of schedule.timeline.filter((t) => t.timing_phase !== "INTRA_WORKOUT_HYDRATION")) {
    assert.ok(entry.time_24h >= "12:00" && entry.time_24h <= "20:00", `${entry.timing_phase} ${entry.time_24h}`);
  }
});

test("yogurt, laban and popcorn now have swaps that stay within the filters", () => {
  for (const code of ["GREEK_YOGURT", "LABAN_RAYEB_LOWFAT"]) {
    assert.ok(generateSmartSwaps("PROTEIN", 200, code, "SNACK").length > 0, code);
    assert.ok(generateSmartSwaps("PROTEIN", 200, code, "SNACK", 10, { isDairyExcluded: true }).every((s) => !/YOGURT|CHEESE|WHEY|LABAN/.test(s.food_code)));
  }
  for (const code of ["AIR_POPPED_POPCORN", "RICE_CAKES"]) assert.ok(generateSmartSwaps("CARBS", 30, code, "SNACK").length > 0, code);
});

test("cooking ability: nothing that needs heat without a kitchen, no stove when reheating only", () => {
  for (const [ability, code] of [["NO_KITCHEN", "CHICKEN_BREAST"], ["NO_KITCHEN", "BASMATI_RICE"], ["REHEAT_ONLY", "EGGS_OMELETTE"]]) {
    assert.equal(isAllowedForCooking(code, ability), false);
  }
  for (const ability of ["NO_KITCHEN", "REHEAT_ONLY"]) {
    const plan = generate({ food_prep_ability: ability });
    const blocked = items(plan).filter((i) => !isAllowedForCooking(i.food_code, ability));
    assert.ok(blocked.every((i) => i.cooking_note_ar), `${ability}: ${blocked.map((i) => i.food_code)}`);
  }
  assert.deepEqual(items(generate({ food_prep_ability: "FULL_KITCHEN" })), items(generate()));
});

test("carb cycling keeps finite targets for both days", () => {
  const plan = generate({ training_logistics: { days_per_week: 5, experience_level: "advanced" }, primary_goal: "muscle_gain" });
  const config = plan.nutrition_program.targets.carb_cycling ?? plan.nutrition_program.carb_cycling;
  assert.ok(config, "the advanced five-day trainee gets carb cycling");
  for (const day of [config.high_carb_targets, config.low_carb_targets]) {
    for (const value of Object.values(day)) assert.ok(Number.isFinite(value), JSON.stringify(day));
  }
});

test("answers nested under answers.answers are unwrapped at any depth; a filled outer value wins", () => {
  const raw = answers({ strict_allergies: ["peanut"], food_prep_ability: "NO_KITCHEN" });
  const nested = { answers: { answers: { answers: raw }, strict_allergies: [], food_prep_ability: "" } };
  assert.deepEqual(adaptIntakePayloadToCanonicalEngine(structuredClone(nested)), adaptIntakePayloadToCanonicalEngine(structuredClone(raw)));
  const input = toEngineInput(adaptIntakePayloadToCanonicalEngine(structuredClone(nested)), nested);
  assert.equal(input.food_prep_ability, "NO_KITCHEN");
  assert.deepEqual(input.strict_allergies, ["peanut"]);
});

test("intakes without or with the removed questions both adapt, evaluate and generate", () => {
  const without = generate({ circumferences: {} });
  assert.ok(without.nutrition_program.culinary_meals.length > 0);
  const withOld = generate({
    circumferences: { waist_cm: "99" }, cigarettes_per_day: "10", smoking_status: "current", intake_fatigue_baseline: "6",
    intake_fatigue_measured_at: "2026-09-01", beverage_sugar_intake: "2_spoons",
    injuries_map: { has_injuries: true, selected_areas: ["knee"], injury_nature: "chronic", severity: "mild" },
  });
  assert.ok(withOld.nutrition_program.culinary_meals.length > 0);
});

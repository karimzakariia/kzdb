import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  reconcileDayCaloriesToTarget,
  restoreMealFatAfterReconcile,
} from "../src/nutrition-meal-context-v2/culinary-portion-passes.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";

/**
 * Batch 10, B10-3 — mains oil-top-up: served fat systematically short
 * (re-hunt RH-5). Fail-first: the new pass does not exist on the base head,
 * so this file fails at import there and passes with the fix.
 *
 * The defect (re-probed on the 20-client matrix at base 74b9e392): served fat
 * is below target in 19/20 clients (median -3 g, worst C12 -6.1 g); only C13
 * is over (+5.4 g). Mechanism: each main meal is born +28/+37 kcal over its
 * own target while its macros are EXACT — the catalog kcal of a portion
 * exceeds the 4/4/9 sum of its listed macros (chicken +21 kcal, bread
 * +12 kcal per main) — and reconcile shaves the excess from oil first
 * (cheapest donor: pure fat, no protein/carbs). The fix restores the fat
 * AFTER reconcile with a starch<->oil swap inside the same meal.
 * Absorbing macro: CARBOHYDRATES (the meal's own starch pays for the oil,
 * calorie-neutrally). Protein never moves by design; the starch's own
 * incidental protein costs the day ~1-2 g, asserted below.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));

const mealSum = (meal, key) => (meal.items || []).reduce((s, item) => s + (Number(item[key]) || 0), 0);
const daySum = (meals, key) => meals.reduce((s, meal) => s + mealSum(meal, key), 0);
const findItem = (meal, code) => (meal.items || []).find((item) => item.food_code === code);

const rice = (grams) => ({
  food_code: "BASMATI_RICE", category: "CARBS", portion_g: grams,
  protein_g: +(grams * 0.028).toFixed(1), carb_g: +(grams * 0.28).toFixed(1),
  fat_g: +(grams * 0.004).toFixed(1), calories_kcal: Math.round(grams * 1.3), swaps: [],
});
const bread = (grams) => ({
  food_code: "BALADI_BREAD", category: "CARBS", portion_g: grams,
  protein_g: +(grams * 0.09).toFixed(1), carb_g: +(grams * 0.52).toFixed(1),
  fat_g: +(grams * 0.01).toFixed(1), calories_kcal: Math.round(grams * 2.6), swaps: [],
});
const oil = (grams) => ({
  food_code: "OLIVE_OIL", category: "FATS", portion_g: grams,
  protein_g: 0, carb_g: 0, fat_g: grams, calories_kcal: grams * 9, swaps: [],
});
const chicken = (grams) => ({
  food_code: "CHICKEN_BREAST", category: "PROTEIN", portion_g: grams,
  protein_g: +(grams * 0.31).toFixed(1), carb_g: 0,
  fat_g: +(grams * 0.03).toFixed(1), calories_kcal: Math.round(grams * 1.65), swaps: [],
});
const veggies = (grams) => ({
  food_code: "SAUTEED_VEGGIES", category: "VEGETABLES", portion_g: grams,
  protein_g: +(grams * 0.013).toFixed(1), carb_g: +(grams * 0.027).toFixed(1),
  fat_g: 0, calories_kcal: Math.round(grams * 0.17), swaps: [],
});

// Two mains born over their own kcal targets with exact macros (the C02
// shape): m2 rice-based (+27 kcal), m3 bread-based (+37 kcal). m1 is exact,
// so the day drift (+64) is entirely the mains' born overshoot.
const c02ShapeMeals = () => {
  const m1 = {
    meal_number: 1,
    target_macros: { protein_g: 42, carb_g: 87.2, fat_g: 4.4, calories_kcal: 581 },
    items: [chicken(100), rice(200), bread(60)],
  };
  const m2 = {
    meal_number: 2,
    target_macros: { protein_g: 59, carb_g: 70, fat_g: 18, calories_kcal: 678 },
    items: [rice(235), chicken(161), oil(12), veggies(150)],
  };
  const m3 = {
    meal_number: 3,
    target_macros: { protein_g: 59, carb_g: 69, fat_g: 18, calories_kcal: 674 },
    items: [bread(125), chicken(148), oil(13), veggies(150)],
  };
  return [m1, m2, m3];
};
const dayTargetOf = (meals) => meals.reduce((s, m) => s + Number(m.target_macros.calories_kcal), 0);

test("B10-3: reconcile's oil shave is restored from the same meal's starch (C02 shape)", () => {
  const meals = c02ShapeMeals();
  const dayTarget = dayTargetOf(meals);
  assert.ok(daySum(meals, "calories_kcal") - dayTarget > 30, "fixture day must be over target so reconcile fires");
  const reconciled = reconcileDayCaloriesToTarget(meals, dayTarget);
  // Defect reproduced: the day's fat is short after reconcile (oil took the shave).
  const fatTarget = meals.reduce((s, m) => s + Number(m.target_macros.fat_g), 0);
  const fatAfterReconcile = daySum(reconciled, "fat_g");
  assert.ok(fatTarget - fatAfterReconcile >= 2, `fat must be short after reconcile: ${fatAfterReconcile} vs target ${fatTarget}`);
  const proteinAfterReconcile = daySum(reconciled, "protein_g");
  const kcalAfterReconcile = daySum(reconciled, "calories_kcal");

  const restored = restoreMealFatAfterReconcile(reconciled, dayTarget);
  // Fat is restored to (within 1 g of) the day target, never over it.
  const fatAfterRestore = daySum(restored, "fat_g");
  assert.ok(fatAfterRestore >= fatTarget - 1, `fat must be restored: ${fatAfterRestore} vs target ${fatTarget}`);
  assert.ok(fatAfterRestore <= fatTarget + 0.01, `fat must never overshoot target: ${fatAfterRestore} vs ${fatTarget}`);
  // Each oil-bearing meal lands on its own fat target.
  for (const meal of restored) {
    const target = Number(meal.target_macros.fat_g);
    const served = mealSum(meal, "fat_g");
    assert.ok(served >= target - 1 && served <= target + 0.01,
      `meal ${meal.meal_number}: fat ${served} vs target ${target}`);
  }
  // The swap is calorie-neutral: the day stays within +/-30 of target.
  assert.ok(Math.abs(daySum(restored, "calories_kcal") - dayTarget) <= 30,
    `day kcal must stay within +/-30: ${daySum(restored, "calories_kcal")} vs ${dayTarget}`);
  // Carbs absorb the swap (the starch pays for the oil); protein moves only
  // by the starch's own incidental protein, at most 2 g for the day.
  assert.ok(daySum(restored, "carb_g") < daySum(reconciled, "carb_g"), "carbs must pay for the restored oil");
  assert.ok(Math.abs(daySum(restored, "protein_g") - proteinAfterReconcile) <= 2,
    `protein must move by at most 2 g: ${proteinAfterReconcile} -> ${daySum(restored, "protein_g")}`);
  // Guards: oil never exceeds the 20 g cap, starch never drops below 50 g.
  for (const meal of restored) {
    const oilItem = findItem(meal, "OLIVE_OIL");
    if (oilItem) assert.ok(oilItem.portion_g <= 20, `meal ${meal.meal_number}: oil ${oilItem.portion_g}g over the 20 g cap`);
    for (const item of meal.items) {
      if (item.food_code === "BASMATI_RICE" || item.food_code === "BALADI_BREAD") {
        assert.ok(item.portion_g >= 50, `meal ${meal.meal_number}: starch ${item.food_code} ${item.portion_g}g below the 50 g minimum`);
      }
    }
  }
  // The exact-kcal breakfast never moves.
  assert.equal(mealSum(restored[0], "calories_kcal"), mealSum(reconciled[0], "calories_kcal"),
    "the on-target breakfast must not move");
  assert.ok(Math.abs(kcalAfterReconcile - daySum(restored, "calories_kcal")) <= 4,
    "the restore must not move the day kcal by more than rounding");
});

test("B10-3: a meal with no oil on the plate is left alone (no invented food)", () => {
  const meals = [{
    meal_number: 1,
    target_macros: { protein_g: 59, carb_g: 70, fat_g: 18, calories_kcal: 678 },
    items: [rice(235), chicken(161), veggies(150)],
  }];
  const dayTarget = 678;
  const fixed = restoreMealFatAfterReconcile(meals, dayTarget);
  assert.equal(fixed[0], meals[0], "a fat-short meal with no oil must come back untouched");
});

test("B10-3: a meal already at or over its fat target is left alone", () => {
  const meals = [{
    meal_number: 1,
    target_macros: { protein_g: 59, carb_g: 70, fat_g: 18, calories_kcal: 678 },
    items: [rice(235), chicken(161), oil(12), veggies(150)],
  }];
  // Served fat 17.9 is 0.1 under target: rounding noise, not a restore.
  const fixed = restoreMealFatAfterReconcile(meals, 678);
  assert.equal(fixed[0], meals[0], "a sub-1 g shortfall must not trigger a restore");
  const overMeals = [{
    meal_number: 1,
    target_macros: { protein_g: 59, carb_g: 70, fat_g: 18, calories_kcal: 678 },
    items: [rice(235), chicken(161), oil(15), veggies(150)],
  }];
  const fixedOver = restoreMealFatAfterReconcile(overMeals, 678);
  assert.equal(fixedOver[0], overMeals[0], "a fat-over meal must come back untouched");
});

test("B10-3: the starch donor is never cut below its 50 g minimum", () => {
  // Starch at 55 g can only pay for ~0.7 g of oil: nothing is restored, and
  // the starch is left exactly where it was.
  const meals = [{
    meal_number: 2,
    target_macros: { protein_g: 59, carb_g: 70, fat_g: 18, calories_kcal: 678 },
    items: [rice(55), chicken(161), oil(9), veggies(150)],
  }];
  const fixed = restoreMealFatAfterReconcile(meals, 678);
  const riceAfter = findItem(fixed[0], "BASMATI_RICE");
  assert.ok(riceAfter.portion_g >= 50, `starch must never drop below 50 g: ${riceAfter.portion_g}g`);
  const oilAfter = findItem(fixed[0], "OLIVE_OIL");
  assert.ok(oilAfter.portion_g <= 20, `oil must never exceed the 20 g cap: ${oilAfter.portion_g}g`);
});

// Integration fix: the day-carb guard. B10-2's generation serves more
// protein, so reconcile cuts deeper and this pass shaves more starch to pay
// the oil back — on the union the C02-like day landed at 244.2 g carbs vs
// the 258 g target (-5.35%, past the 5% Alt 2 line), while B10-3 alone was
// 246.6 g (-4.4%, inside) and B10-2 alone 255.0 g (-3.0%, inside). The pass
// must not push the day below 95% of its summed meal carb target (exactly
// the 5% Alt 2 line, no extra margin — the guard verifies on the rounded
// rescaled actuals, so there is no rounding gap for a margin to cover): it
// steps the oil add down, and skips the meal when no amount fits.
test("B10-3 integration: the day-carb guard caps the restore so the day stays inside its 5% carb line", () => {
  // Two mains, each fat-short by ~3 g with a 9 g oil item and a 250 g rice
  // donor. Day carb target 140 g (70 g per meal); the 95% floor is 133.0 g.
  // Served day carbs are 140.0 g, so the carb budget for the restore is
  // 7.0 g: the first meal's full restore costs ~5.9 g and fits, the second
  // meal's restore would breach the floor at every oil amount and is
  // skipped. Without the guard both meals restore and the day lands at
  // 128.2 g carbs (-8.6%, past the 5% line).
  const meals = [1, 2].map((n) => ({
    meal_number: n,
    target_macros: { protein_g: 59, carb_g: 70, fat_g: 18, calories_kcal: 650 },
    items: [rice(250), chicken(161), oil(9)],
  }));
  const dayTarget = dayTargetOf(meals);
  const carbsBefore = daySum(meals, "carb_g");
  assert.ok(Math.abs(carbsBefore - 140) < 0.01, `fixture day carbs must be 140: ${carbsBefore}`);
  const fixed = restoreMealFatAfterReconcile(meals, dayTarget);
  const carbsAfter = daySum(fixed, "carb_g");
  const floor = 140 * 0.95;
  assert.ok(carbsAfter >= floor, `day carbs must stay at/above the 95% floor ${floor}: ${carbsAfter}`);
  // The first meal is fully restored; the second is left untouched — the
  // guard steps the oil add down and skips the meal when no amount fits.
  const oil1 = findItem(fixed[0], "OLIVE_OIL");
  const oil2 = findItem(fixed[1], "OLIVE_OIL");
  assert.equal(oil1.portion_g, 12, `meal 1 oil must be fully restored to 12 g: ${oil1.portion_g}`);
  assert.equal(oil2.portion_g, 9, `meal 2 oil must stay 9 g (guard blocked it): ${oil2.portion_g}`);
  assert.equal(fixed[1], meals[1], "the blocked meal must come back untouched (same object)");
  // The day's fat is partially restored — better than before, not fully.
  assert.ok(daySum(fixed, "fat_g") > daySum(meals, "fat_g"), "fat must still improve");
  assert.ok(daySum(fixed, "fat_g") < 36, "fat must not be fully restored past the carb budget");
});

// C02 as the matrix runner builds him (profiles.json): 28M, 178 cm, 95 kg,
// waist 102, fat loss, moderate NEAT, knee injury MODERATE pain 6, 4 meals,
// commercial gym, 5 days/week, INTERMEDIATE, 11000 steps.
const c02Plan = () => buildMasterEngineV2({
  intake: {
    gender: "male", age: "28", height_cm: "178", weight_kg: "95", waist_cm: "102",
    primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE",
    dangerous_symptoms: ["NONE"],
    medical_conditions: { has_conditions: false, selected: [] },
    injuries_map: { has_injuries: true, selected_areas: ["knee"], pain_level: 6, injury_severity: "MODERATE" },
    religion: "MUSLIM", strict_allergies: [],
    meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
    training_environment: "commercial_gym",
    training_logistics: { days_per_week: 5, experience_level: "INTERMEDIATE" },
    recent_training: "ACTIVE",
    cardio: { walkingAbility: "EASY", averageDailySteps: 11000, maxSessionsPerWeek: 2, maxDurationMinutes: 30 },
    sleep_hours: 7, sleep_schedule: { pattern: "regular_night", average_hours: 7 },
  },
  evaluationContext: { system_time: "2026-09-21T08:00:00.000Z", assessmentDate: "2026-09-21" },
  nutritionFoodCatalog: CATALOG,
  options: {},
}).nutrition_program;

const servedTotals = (program) => {
  const meals = program.culinary_meals || [];
  const items = meals.flatMap((meal) => meal.items || []);
  return {
    p: items.reduce((s, i) => s + (Number(i.protein_g) || 0), 0),
    c: items.reduce((s, i) => s + (Number(i.carb_g) || 0), 0),
    f: items.reduce((s, i) => s + (Number(i.fat_g) || 0), 0),
    kcal: items.reduce((s, i) => s + (Number(i.calories_kcal) || 0), 0),
  };
};

test("B10-3 end-to-end: C02 served fat is restored to target, kcal held (was 52.0/58)", () => {
  const program = c02Plan();
  const t = program.targets || {};
  const served = servedTotals(program);
  assert.ok(Math.abs(served.f - Number(t.fat_g)) <= 2,
    `C02 served fat ${served.f} vs target ${t.fat_g} (base head: 52.0, -6.0)`);
  assert.ok(Math.abs(served.kcal - Number(t.target_calories)) <= 29,
    `C02 day kcal ${served.kcal} vs target ${t.target_calories} must stay within +/-29`);
  // Carbs absorb the swap but must stay above the -10% line (base: 257.4/258).
  assert.ok(served.c >= Number(t.carbohydrate_g ?? t.carb_g) * 0.9,
    `C02 served carbs ${served.c} must stay above -10% of target`);
  // Protein moves only by the starch's own incidental protein (base: 204.7).
  assert.ok(served.p >= 200, `C02 served protein ${served.p} must not drop materially (base 204.7)`);
});

// C13 as the matrix runner builds her (profiles.json): 25F, 170 cm, 61 kg,
// waist 68, muscle gain, high NEAT, vegetarian via disliked foods, 4 meals,
// commercial gym, 4 days/week, INTERMEDIATE, 11000 steps. Her day is +13 kcal
// so reconcile never fires and her fat is OVER target (+3.4 g) — the control
// case: the top-up must leave her exactly alone. (B26-A P5-C8: the day-calorie
// reconciliation still never fires for her, but the GENERATION macro
// reconciliation does move her plate toward its protein/carb targets, inside
// the +15 kcal cap — the control case is about the fat top-up, which still
// leaves her alone because her fat stays over target.)
const c13Plan = () => buildMasterEngineV2({
  intake: {
    gender: "female", age: "25", height_cm: "170", weight_kg: "61", waist_cm: "68",
    primary_goal: "muscle_gain", neat_level: "high", occupation_type: "DESK_OFFICE",
    dangerous_symptoms: ["NONE"],
    medical_conditions: { has_conditions: false, selected: [] },
    injuries_map: { has_injuries: false, selected_areas: [] },
    religion: "MUSLIM", strict_allergies: [],
    disliked_foods: ["صدور دجاج", "لحم بقري مفروم", "تونة", "سمك سلمون", "سمك البلطي"],
    meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
    training_environment: "commercial_gym",
    training_logistics: { days_per_week: 4, experience_level: "INTERMEDIATE" },
    recent_training: "ACTIVE",
    cardio: { walkingAbility: "EASY", averageDailySteps: 11000, maxSessionsPerWeek: 2, maxDurationMinutes: 30 },
    sleep_hours: 8, sleep_schedule: { pattern: "regular_night", average_hours: 8 },
  },
  evaluationContext: { system_time: "2026-09-21T08:00:00.000Z", assessmentDate: "2026-09-21" },
  nutritionFoodCatalog: CATALOG,
  options: {},
}).nutrition_program;

test("B10-3 end-to-end: C13 is untouched (fat already over target, control case)", () => {
  const program = c13Plan();
  const served = servedTotals(program);
  // Union values (B10-2's generation changed her plate; the top-up still
  // leaves her alone — the union's C13 is byte-identical to B10-2-only):
  // fat 66.4 vs target 63 (+3.4, was 68.4 / +5.4 on the pre-B10-2 plate),
  // kcal 2607 vs 2594 (+13, was 2620 / +26). B10-2's egg-white bridge on
  // her vegetarian breakfast serves more protein (111.5 -> 114.0 g) and
  // less fat — the move is TOWARD target on both fat and kcal, so the pin
  // moves to the measured union values (pin-move rule).
  // B23-01 (pin move by design): the legume plate now runs BEFORE the
  // trims, so her lunch stew is bigger (178 -> 256 g) and the served
  // plate moves again — fat 66.4 -> 65.2 (target 63), kcal 2607 -> 2592
  // (target 2594), protein 114.0 -> 118.8 (target 122). The move is
  // TOWARD target on protein, fat, and kcal, so the pin moves to the
  // measured values (pin-move rule). The top-up still leaves her alone:
  // fat stays over target, so no restore fires.
  // B26-A (P5-C8, pin move by design): generation now closes the day's
  // macro residuals with the merge solver, so her plate moves toward its
  // protein/carb targets — protein 118.8 -> 120.0 (target 122), carbs
  // 380 (target 385) — and the added food spends the kcal headroom up to
  // the solver's target+15 cap: kcal 2592 -> 2608 (target 2594, +14),
  // measured while the reconciler still scaled snacks.
  // Round 2 snack guard: snack meals are restored byte-identical, so the
  // day now closes on the mains only — kcal 2592 -> 2605 (target 2594,
  // +11, still inside the target+15 cap of 2609 and the ±30 merge-guard
  // tolerance). Fat is unchanged (65.2, still over target 63), so the
  // top-up still leaves her alone and the control-case invariant holds;
  // only the measured kcal pin moves.
  // B28-F (plate redesign, pin move by design): the lunch rice split now
  // lands on potato (Karim 2026-11-10: rice never splits into pasta), so
  // her lunch starch carries less protein and the reconciler re-balances
  // the day — kcal 2605 -> 2610 (target 2594, +16; the +16 is the
  // builder's own overshoot, already there at reconciler entry, and the
  // reconciler adds nothing — headroom is -1 — still inside the ±30
  // merge-guard tolerance). Fat is unchanged (65.2, still over target
  // 63), so the top-up still leaves her alone and the control-case
  // invariant holds; only the measured kcal pin moves. (Measured 2610 in
  // every configuration with the filter on — swap off/clamp on, swap
  // off/clamp off, and the final gated swap — so the move is the
  // filter's, not the swap's.)
  assert.ok(Math.abs(served.f - 65.2) < 0.5, `C13 served fat must stay 65.2: ${served.f}`);
  assert.ok(Math.abs(served.kcal - 2610) <= 1, `C13 day kcal must stay 2610: ${served.kcal}`);
});

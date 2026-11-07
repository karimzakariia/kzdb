/* B10-4 (MX-2 reframed): fat distribution across meals — NOT a READY blocker.
 *
 * Re-measured on the union 74b9e392 (20-client matrix, builder-measured):
 * 15/20 plans carry a meal whose fat is more than 10% off its meal target;
 * lunch median -10.0%, dinner median -12.5%; the snack is exact (its fat
 * comes from yogurt/nuts, no oil slot) and breakfast is ~exact. The mains
 * end 2-4 g fat short because the day reconcile cuts added olive oil first
 * (cheapest donor) and the per-meal calorie pass never restores it.
 *
 * Fix: a per-meal fat-balance pass after reconcile — for each meal that
 * carries an olive-oil item and is more than max(10%, 1 g) short on fat,
 * add oil up to the shortfall and shave the meal's largest starch by the
 * calorie-equivalent carbs, bounded so meal carbs/protein stay >= 90% of
 * target, meal calories stay within min(30, 10%) of target, and day
 * calories stay within +/-30. No meal target or share changes (Q28 #22
 * untouched); the snack is never touched (no oil item).
 *
 * Fail-first: on the base, C02 lunch/dinner sit at -16.7% fat and C14
 * dinner at -15.0%, so the engine tests below fail; the unit tests fail
 * because the pass does not exist yet.
 *
 * Engine-only test: no DB, no user, no phone (B9-4 precedent).
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";

const nutritionFoodCatalog = JSON.parse(
  fs.readFileSync(new URL("../data/catalogs/core-global-food-batch-v1.json", import.meta.url), "utf8"),
);

const EVALUATION_CONTEXT = Object.freeze({
  system_time: "2026-09-21T08:00:00.000Z",
  assessmentDate: "2026-09-21",
});

/* Flat-form intakes for matrix clients C02 and C14, copied verbatim from
 * the 20-client matrix run (batch10-b4-matrix-base). */
const C02_INTAKE = {
  gender: "male", age: "28", height_cm: "178", weight_kg: "95", waist_cm: "102",
  primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE",
  dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: [] },
  injuries_map: { has_injuries: true, selected_areas: ["knee"], pain_level: 6 },
  injury_severity: "MODERATE", religion: "MUSLIM", strict_allergies: [],
  meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
  training_environment: "commercial_gym",
  training_logistics: { days_per_week: 5, experience_level: "INTERMEDIATE" },
  recent_training: "ACTIVE",
  cardio: { walkingAbility: "EASY", averageDailySteps: 11000, maxSessionsPerWeek: 2, maxDurationMinutes: 30 },
  sleep_hours: 7, sleep_schedule: { pattern: "regular_night", average_hours: 7 },
};

const C14_INTAKE = {
  gender: "male", age: "44", height_cm: "180", weight_kg: "98", waist_cm: "100",
  primary_goal: "fat_loss", neat_level: "light", occupation_type: "DESK_OFFICE",
  dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: [] },
  injuries_map: { has_injuries: false, selected_areas: [] },
  religion: "MUSLIM", strict_allergies: [],
  meal_structure: { meals_count: "3_meals", intermittent_fasting: "16_8" },
  training_environment: "commercial_gym",
  training_logistics: { days_per_week: 3, experience_level: "BEGINNER" },
  recent_training: "ACTIVE",
  cardio: { walkingAbility: "EASY", averageDailySteps: 6500, maxSessionsPerWeek: 2, maxDurationMinutes: 30 },
  sleep_hours: 6, sleep_schedule: { pattern: "night_shift", average_hours: 6 },
};

/* Real served items from the base matrix run, in pipeline shape
 * (portion_g + macro fields). Targets are the distribution's meal targets. */
const item = (food_code, category, portion_g, protein_g, carb_g, fat_g, calories_kcal) => ({
  food_code, category, portion_g, protein_g, carb_g, fat_g, calories_kcal, swaps: [],
});

const C02_LUNCH = {
  meal_number: 2,
  target_macros: { protein_g: 59, carb_g: 70, fat_g: 18, calories_kcal: 678 },
  items: [
    item("SAUTEED_VEGGIES", "VEGGIES", 150, 2, 4, 0, 25),
    item("BASMATI_RICE", "CARBS", 234, 6.9, 65.4, 1, 304),
    item("CHICKEN_BREAST", "PROTEIN", 161, 50, 0, 5, 266),
    item("OLIVE_OIL", "FATS", 9, 0, 0, 9, 81),
  ],
};

const C04_DINNER = {
  meal_number: 3,
  target_macros: { protein_g: 56, carb_g: 62, fat_g: 20, calories_kcal: 652 },
  items: [
    item("MEDITERRANEAN_SALAD", "VEGGIES", 150, 2, 4, 0, 25),
    item("BALADI_BREAD", "CARBS", 112, 10, 58, 1, 291),
    item("CHICKEN_BREAST", "PROTEIN", 142, 44, 0, 4, 234),
    item("OLIVE_OIL", "FATS", 11, 0, 0, 11, 99),
  ],
};

/* Small-carb main (C09 lunch): carb target 26 g, so the starch shave can
 * fund only part of the oil — the pass must restore what fits and never
 * push carbs below 90% of target. */
const C09_LUNCH = {
  meal_number: 2,
  target_macros: { protein_g: 43, carb_g: 26, fat_g: 17, calories_kcal: 429 },
  items: [
    item("SAUTEED_VEGGIES", "VEGGIES", 150, 2, 4, 0, 25),
    item("BASMATI_RICE", "CARBS", 75, 1.9, 20.9, 0, 98),
    item("CHICKEN_BREAST", "PROTEIN", 126, 39, 0, 4, 208),
    item("OLIVE_OIL", "FATS", 11, 0, 0, 11, 99),
  ],
};

/* Snack (C02 meal 4): no oil item, fat exact — must be untouched. */
const C02_SNACK = {
  meal_number: 4,
  target_macros: { protein_g: 32, carb_g: 49, fat_g: 4, calories_kcal: 360 },
  items: [
    item("SWEET_POTATO", "CARBS", 130, 3, 27, 0, 117),
    item("GREEK_YOGURT", "PROTEIN", 245, 25, 9, 1, 145),
    item("RAW_ALMONDS", "FATS", 16, 3, 3, 8, 96),
  ],
};

/* Meal already over its fat target (C13 lunch: fat +1 g) — never trimmed. */
const C13_LUNCH_OVER = {
  meal_number: 2,
  target_macros: { protein_g: 35, carb_g: 106, fat_g: 19, calories_kcal: 735 },
  items: [
    item("SAUTEED_VEGGIES", "VEGGIES", 150, 2, 4, 0, 25),
    item("BASMATI_RICE", "CARBS", 126, 3.5, 35.4, 0.5, 164),
    item("WHOLE_WHEAT_PASTA", "CARBS", 107, 6, 32, 2, 171),
    item("MIXED_LEGUMES_STEW", "PROTEIN", 178, 16, 35.6, 2.7, 231),
    item("OLIVE_OIL", "FATS", 15, 0, 0, 15, 135),
  ],
};

const clone = (meal) => JSON.parse(JSON.stringify(meal));

const totals = (meal) => {
  const sum = (key) => (meal.items || []).reduce((s, i) => s + (Number(i[key]) || 0), 0);
  return {
    protein_g: sum("protein_g"),
    carb_g: sum("carb_g"),
    fat_g: sum("fat_g"),
    calories_kcal: sum("calories_kcal"),
  };
};

const fatDevPct = (meal, actual) => {
  const target = Number(meal.target_macros?.fat_g) || 0;
  if (!(target > 0)) return 0;
  return (100 * ((actual?.fat_g ?? totals(meal).fat_g) - target)) / target;
};

/* The pass does not exist on the base: the dynamic import keeps this file
 * loadable there so the engine tests fail on their assertions (real
 * fail-first numbers) instead of on a load error. */
async function loadPass() {
  const mod = await import("../src/nutrition-meal-context-v2/culinary-portion-passes.js");
  assert.equal(
    typeof mod.balanceMealFatAfterReconcile,
    "function",
    "balanceMealFatAfterReconcile is not implemented yet",
  );
  return mod.balanceMealFatAfterReconcile;
}

function assertMealWithinBounds(meal, label) {
  const t = meal.target_macros;
  const a = totals(meal);
  const fatTarget = Number(t.fat_g);
  const fatDev = ((a.fat_g - fatTarget) / fatTarget) * 100;
  assert.ok(
    Math.abs(a.fat_g - fatTarget) <= Math.max(fatTarget * 0.1, 1),
    `${label}: fat ${a.fat_g}g vs target ${fatTarget}g (${fatDev.toFixed(1)}%) is outside max(10%, 1g)`,
  );
  assert.ok(a.carb_g >= Number(t.carb_g) * 0.9, `${label}: carbs ${a.carb_g}g fell below 90% of target ${t.carb_g}g`);
  assert.ok(a.carb_g <= Number(t.carb_g) * 1.1, `${label}: carbs ${a.carb_g}g rose above 110% of target ${t.carb_g}g`);
  assert.ok(a.protein_g >= Number(t.protein_g) * 0.9, `${label}: protein ${a.protein_g}g fell below 90% of target ${t.protein_g}g`);
  const kcalTol = Math.min(30, Number(t.calories_kcal) * 0.1);
  assert.ok(
    Math.abs(a.calories_kcal - Number(t.calories_kcal)) <= kcalTol,
    `${label}: kcal ${a.calories_kcal} vs target ${t.calories_kcal} (tolerance ${kcalTol})`,
  );
}

test("B10-4 unit: a fat-short main meal is restored within max(10%, 1g) without breaking carbs, protein or calories", async () => {
  const balanceMealFatAfterReconcile = await loadPass();
  const meal = clone(C02_LUNCH);
  assert.equal(fatDevPct(meal).toFixed(1), "-16.7");
  // The single meal stands in for the whole day here, so the day target is
  // the meal's own calorie total (the C04/C09 tests do the same).
  const out = balanceMealFatAfterReconcile([meal], 676);
  assertMealWithinBounds(out[0], "C02 lunch");
  const oil = out[0].items.find((i) => i.food_code === "OLIVE_OIL");
  assert.ok(oil.portion_g > 9, `oil should grow past 9g, got ${oil.portion_g}g`);
  assert.ok(oil.portion_g <= 20, `oil must stay within the 20g per-meal cap, got ${oil.portion_g}g`);
});

test("B10-4 unit: the worst shortfall (C04 dinner, -4g / -20%) is restored", async () => {
  const balanceMealFatAfterReconcile = await loadPass();
  const meal = clone(C04_DINNER);
  assert.equal(fatDevPct(meal).toFixed(1), "-20.0");
  const out = balanceMealFatAfterReconcile([meal], 652);
  assertMealWithinBounds(out[0], "C04 dinner");
});

test("B10-4 unit: a small-carb main restores what fits and never pushes carbs below 90%", async () => {
  const balanceMealFatAfterReconcile = await loadPass();
  const meal = clone(C09_LUNCH);
  assert.equal(fatDevPct(meal).toFixed(1), "-11.8");
  const out = balanceMealFatAfterReconcile([meal], 429);
  assertMealWithinBounds(out[0], "C09 lunch");
  // Fat must improve (strictly closer to target than the -2g it started with).
  assert.ok(totals(out[0]).fat_g > totals(meal).fat_g, "fat must increase, not stay short");
});

test("B10-4 unit: a snack without an oil item is untouched", async () => {
  const balanceMealFatAfterReconcile = await loadPass();
  const meal = clone(C02_SNACK);
  const out = balanceMealFatAfterReconcile([meal], 2390);
  assert.deepEqual(out[0], meal);
});

test("B10-4 unit: a meal already over its fat target is never trimmed", async () => {
  const balanceMealFatAfterReconcile = await loadPass();
  const meal = clone(C13_LUNCH_OVER);
  const out = balanceMealFatAfterReconcile([meal], 2594);
  assert.deepEqual(out[0], meal);
});

test("B10-4 unit: a fixed-portion meal is untouched", async () => {
  const balanceMealFatAfterReconcile = await loadPass();
  const meal = { ...clone(C02_LUNCH), fixed_portions: true };
  const out = balanceMealFatAfterReconcile([meal], 2390);
  assert.deepEqual(out[0], meal);
});

test("B10-4 unit: oil is never added past the 20g per-meal cap", async () => {
  const balanceMealFatAfterReconcile = await loadPass();
  // Oil already at 19g, meal still 3g short of its 28g fat target: only 1g
  // of headroom is left under the 20g cap.
  const short = {
    meal_number: 2,
    target_macros: { protein_g: 59, carb_g: 70, fat_g: 28, calories_kcal: 741 },
    items: [
      item("BASMATI_RICE", "CARBS", 234, 6.9, 65.4, 1, 304),
      item("CHICKEN_BREAST", "PROTEIN", 161, 50, 0, 5, 266),
      item("OLIVE_OIL", "FATS", 19, 0, 0, 19, 171),
    ],
  };
  assert.equal(fatDevPct(short).toFixed(1), "-10.7");
  // Day target is the meal's own total, so the restore is genuinely
  // attempted and the 20g cap — not the day-total check — is what limits it.
  const out = balanceMealFatAfterReconcile([short], 741);
  const outOil = out[0].items.find((i) => i.food_code === "OLIVE_OIL");
  assert.ok(outOil.portion_g <= 20, `oil must stay within the 20g cap, got ${outOil.portion_g}g`);
});

test("B10-4 unit: a full C02-like day restores both mains and stays inside every day bound", async () => {
  const balanceMealFatAfterReconcile = await loadPass();
  // The real C02 day from the matrix base run: breakfast and snack are
  // already exact on fat (no oil item) so the pass leaves them alone; the
  // two mains are each 3 g short. Day target 2390, day starts 2387 (-3).
  const breakfast = {
    meal_number: 1,
    target_macros: { protein_g: 59, carb_g: 70, fat_g: 18, calories_kcal: 678 },
    items: [
      item("EGGS_OMELETTE", "PROTEIN", 165, 20, 1, 15, 215),
      item("MEDITERRANEAN_SALAD", "VEGGIES", 150, 2, 4, 0, 25),
      item("COTTAGE_CHEESE", "PROTEIN", 150, 18, 5, 2, 113),
      item("BALADI_BREAD", "CARBS", 112, 9.7, 58.4, 1, 291),
      item("EGG_WHITE_COOKED", "PROTEIN", 66, 7.1, 1.6, 0, 34),
    ],
  };
  const lunch = clone(C02_LUNCH);
  const dinner = {
    meal_number: 3,
    target_macros: { protein_g: 59, carb_g: 69, fat_g: 18, calories_kcal: 674 },
    items: [
      item("MEDITERRANEAN_SALAD", "VEGGIES", 150, 2, 4, 0, 25),
      item("BALADI_BREAD", "CARBS", 125, 11, 65, 1, 325),
      item("CHICKEN_BREAST", "PROTEIN", 148, 46, 0, 4, 244),
      item("OLIVE_OIL", "FATS", 10, 0, 0, 10, 90),
    ],
  };
  const snack = {
    meal_number: 4,
    target_macros: { protein_g: 32, carb_g: 49, fat_g: 4, calories_kcal: 360 },
    items: [
      item("SWEET_POTATO", "CARBS", 188, 4, 39, 0, 169),
      item("GREEK_YOGURT", "PROTEIN", 245, 25, 9, 1, 145),
      item("RAW_ALMONDS", "FATS", 6, 1, 1, 3, 35),
    ],
  };
  const dayTarget = 2390;
  const before = [breakfast, lunch, dinner, snack].reduce((s, m) => s + totals(m).calories_kcal, 0);
  assert.equal(before, 2387);
  const out = balanceMealFatAfterReconcile([breakfast, lunch, dinner, snack], dayTarget);
  const after = out.reduce((s, m) => s + totals(m).calories_kcal, 0);
  // Pin-move bound: the day stays within +/-29 kcal of its target.
  assert.ok(Math.abs(after - dayTarget) <= 29, `day must stay within +/-29 after the pass (got ${after} vs ${dayTarget})`);
  for (const m of out) assertMealWithinBounds(m, `meal ${m.meal_number}`);
  // Day-macro landing (the Alt 2 day pins): protein within 5 g of the
  // summed meal targets (209), carbs within 5% of the summed targets (258).
  const dayProtein = out.reduce((s, m) => s + totals(m).protein_g, 0);
  const dayCarbs = out.reduce((s, m) => s + totals(m).carb_g, 0);
  assert.ok(Math.abs(dayProtein - 209) <= 5, `day protein ${dayProtein} for target 209`);
  assert.ok(Math.abs(dayCarbs - 258) <= 258 * 0.05, `day carbs ${dayCarbs} for target 258`);
  // Breakfast and snack are untouched (no oil item, fat already exact).
  assert.deepEqual(out[0], breakfast);
  assert.deepEqual(out[3], snack);
});

function assertEnginePlanBalanced(plan, dayTarget, label) {
  const meals = plan.nutrition_program?.culinary_meals || [];
  assert.ok(meals.length >= 3, `${label}: expected at least 3 meals, got ${meals.length}`);
  let dayKcal = 0;
  for (const meal of meals) {
    const t = meal.target_macros || meal.target || {};
    const a = meal.actual_macros || meal.actual || {};
    const fatTarget = Number(t.fat_g);
    if (fatTarget > 0) {
      assert.ok(
        Math.abs(Number(a.fat_g) - fatTarget) <= Math.max(fatTarget * 0.1, 1),
        `${label} meal ${meal.meal_number}: fat ${a.fat_g}g vs target ${fatTarget}g is outside max(10%, 1g)`,
      );
      assert.ok(Number(a.carb_g) >= Number(t.carb_g) * 0.9, `${label} meal ${meal.meal_number}: carbs broke -10%`);
      assert.ok(Number(a.carb_g) <= Number(t.carb_g) * 1.1, `${label} meal ${meal.meal_number}: carbs broke +10%`);
      assert.ok(Number(a.protein_g) >= Number(t.protein_g) * 0.9, `${label} meal ${meal.meal_number}: protein broke -10%`);
      const kcalTol = Math.min(30, Number(t.calories_kcal) * 0.1);
      assert.ok(
        Math.abs(Number(a.calories_kcal) - Number(t.calories_kcal)) <= kcalTol,
        `${label} meal ${meal.meal_number}: kcal ${a.calories_kcal} vs target ${t.calories_kcal}`,
      );
    }
    dayKcal += Number(a.calories_kcal) || 0;
  }
  assert.ok(Math.abs(dayKcal - dayTarget) <= 30, `${label}: day ${dayKcal} kcal vs target ${dayTarget} is outside +/-30`);
}

test("B10-4 engine: C02 (lunch/dinner -16.7% fat on the base) ends balanced", async () => {
  const plan = await buildMasterEngineV2({
    intake: C02_INTAKE,
    evaluationContext: EVALUATION_CONTEXT,
    nutritionFoodCatalog,
    options: {},
  });
  assertEnginePlanBalanced(plan, 2390, "C02");
});

test("B10-4 engine: C14 (dinner -15.0% fat on the base) ends balanced", async () => {
  const plan = await buildMasterEngineV2({
    intake: C14_INTAKE,
    evaluationContext: EVALUATION_CONTEXT,
    nutritionFoodCatalog,
    options: {},
  });
  assertEnginePlanBalanced(plan, 2042, "C14");
});

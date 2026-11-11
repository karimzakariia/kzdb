import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { closeMacroResiduals, reconcileGenerationDayMacros, trimFatToTarget } from "../src/api/utils/macroResidualSolver.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));

const dayTotals = (meals) => {
  const all = (meals || []).flatMap((m) => m.items || []);
  const sum = (k) => all.reduce((s, i) => s + (Number(i[k]) || 0), 0);
  return { p: sum("protein_g"), c: sum("carb_g"), f: sum("fat_g"), kcal: sum("calories_kcal") };
};

// B26-C8: the live re-test defect — the served meals on client 1002's
// published plan summed 2536 kcal / P178 / C302 against the plan targets
// 2533 / 180 / 314 / 62 (batch29 re-test report, C8). On the base engine
// the same intake reproduces targets 2533 / 180 / 314 / 62 with served
// 2545 / 178.5 / 310.8 / 63: kcal +12 and protein -1.5, both outside the
// C8 acceptance (kcal ±5, protein 0, carbs gap ≤ 8). The fix lands it at
// 2534 / 179.6 / 306.9 / 62: kcal +1, protein -0.4 (displays 180),
// carbs -7.1, fat 0.
const LIVE_INTAKE = {
  gender: "male", age: "28", height_cm: "178", weight_kg: "92",
  circumferences: { neck_cm: "42", waist_cm: "100", hips_cm: "104" },
  primary_goal: "recomposition", neat_level: "moderate", occupation_type: "DESK_OFFICE", dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: ["none"] }, injuries_map: { has_injuries: false, selected_areas: ["none"] },
  religion: "MUSLIM", strict_allergies: ["none"], meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
  training_environment: "commercial_gym", training_logistics: { days_per_week: 3, experience_level: "intermediate" }, recent_training: "ACTIVE",
};

function buildPlan(intake) {
  return buildMasterEngineV2({
    intake,
    evaluationContext: { system_time: "2026-10-01T08:00:00.000Z", assessmentDate: "2026-10-01" },
    nutritionFoodCatalog: CATALOG,
    options: {},
  });
}

test("B26-C8: the live plate (2533/180/314/62) reconciles inside the C8 acceptance", () => {
  const plan = buildPlan(LIVE_INTAKE);
  const t = plan.nutrition_program.macro_targets;
  const served = dayTotals(plan.nutrition_program.culinary_meals);
  assert.equal(t.calories_kcal, 2533, "the reproduction must keep the live targets");
  assert.equal(t.protein_g, 180);
  assert.equal(t.carbohydrate_g ?? t.carb_g, 314);
  assert.equal(t.fat_g, 62);
  // Measured after the fix: 2534 / 179.6 / 306.9 / 62. Base was
  // 2545 / 178.5 / 310.8 / 63 (kcal +12, protein -1.5).
  assert.ok(Math.abs(served.kcal - 2533) <= 5, `kcal must land within ±5 of target: ${served.kcal} vs 2533`);
  assert.ok(Math.abs(served.p - 180) <= 0.5, `protein must land within ±0.5 of target (displays 180): ${served.p} vs 180`);
  assert.ok(served.c >= 306, `carbs gap must be ≤ 8 g: ${served.c} vs 314`);
  assert.ok(Math.abs(served.f - 62) <= 1, `fat must stay within ±1: ${served.f} vs 62`);
});

// The repo's pinned trial plate (targets 2280 / 176 / 268 / 56). The fix
// moves it from 2294 / 176.5 / 259.8 / 57 (kcal +14, fat +1) to
// 2285 / 176.5 / 259.8 / 56 (kcal +5, fat 0). The carb gap stays -8.2 g,
// 0.2 g over the ≤ 8 aim — recorded, not hidden: the rice is already at
// its 250 g cap so it cannot grow, the 3%-a-round bound caps what the
// two saj breads and the potato can add, and the catalog's label kcal
// runs ~36 kcal above the 4/4/9 macro sum, so no scaling inside a ±5
// kcal cap can buy the last 0.2 g. Karim already accepted ~8 g as
// negligible (2026-11-11); the live plate above is inside the bound.
const TRIAL_INTAKE = {
  gender: "male", age: "28", height_cm: "178", weight_kg: "92",
  circumferences: { neck_cm: "38", waist_cm: "99", hips_cm: "102" },
  primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE", dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: ["none"] }, injuries_map: { has_injuries: false, selected_areas: ["none"] },
  religion: "MUSLIM", strict_allergies: ["none"], meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
  training_environment: "commercial_gym", training_logistics: { days_per_week: 4, experience_level: "intermediate" }, recent_training: "ACTIVE",
};

test("B26-C8: the trial plate (2280/176/268/56) lands kcal within ±5 and fat on target", () => {
  const plan = buildPlan(TRIAL_INTAKE);
  const t = plan.nutrition_program.macro_targets;
  const served = dayTotals(plan.nutrition_program.culinary_meals);
  assert.equal(t.calories_kcal, 2280);
  assert.ok(Math.abs(served.kcal - 2280) <= 5, `kcal must land within ±5 of target: ${served.kcal} vs 2280`);
  assert.ok(Math.abs(served.p - 176) <= 0.5, `protein must stay within ±0.5: ${served.p} vs 176`);
  assert.ok(Math.abs(served.f - 56) <= 1, `fat must stay within ±1: ${served.f} vs 56`);
  assert.ok(served.c > 259, `carbs must hold the B28-F landing (measured 259.8, gap -8.2): ${served.c}`);
});

// --- The generation cap, unit level ---------------------------------------
// Same shape as the B26-A "day already at its kcal target" fixture: the
// day totals 1750 with targets 1750 / 125 / 272 / 32.5, carb-short 12 g.
// The base solver (cap target+15) lands up to +18 over target; the
// generation cap (target+5) lands at most +5.
function makeDayAtTarget() {
  const item = ({ category, portion = 100, p = 0, c = 0, f = 0, kcal = 0 }) =>
    ({ food_code: `T_${category}_${portion}`, category, portion_g: portion, protein_g: p, carb_g: c, fat_g: f, calories_kcal: kcal });
  const carbs = Array.from({ length: 5 }, () => item({ category: "CARBS", portion: 200, p: 4, c: 50, f: 0, kcal: 200 }));
  const protein = Array.from({ length: 4 }, () => item({ category: "PROTEIN", portion: 100, p: 25, c: 0, f: 3, kcal: 130 }));
  const fats = Array.from({ length: 2 }, () => item({ category: "FATS", portion: 10, p: 0, c: 0, f: 10, kcal: 90 }));
  const veggies = Array.from({ length: 2 }, () => item({ category: "VEGGIES", portion: 100, p: 2, c: 5, f: 0, kcal: 25 }));
  const beverage = [item({ category: "BEVERAGE", portion: 200, p: 0, c: 0, f: 0, kcal: 0 })];
  return [
    { meal_number: 1, items: [...carbs.slice(0, 2), ...protein.slice(0, 2), fats[0], veggies[0]] },
    { meal_number: 2, items: [...carbs.slice(2, 4), ...protein.slice(2), fats[1], veggies[1]] },
    { meal_number: 3, items: [...carbs.slice(4), beverage[0]] },
  ];
}

test("B26-C8: a generation day never lands above target+5 kcal", () => {
  const meals = makeDayAtTarget();
  reconcileGenerationDayMacros(meals, { calories: 1750, protein: 125, carbs: 272, fat: 32.5 });
  const after = dayTotals(meals);
  assert.ok(after.kcal <= 1755, `generation kcal must never pass target+5: ${after.kcal} vs 1750`);
  assert.ok(after.c >= 260, `carbs must still move toward target: ${after.c} vs 260`);
});

test("B26-C8: the merge path keeps its target+15 cap (no options means no change)", () => {
  const meals = makeDayAtTarget();
  closeMacroResiduals(meals, { finalCalories: 1750, finalProtein: 125, finalCarbs: 272, finalFats: 32.5 });
  const after = dayTotals(meals);
  assert.ok(after.kcal > 1755, `the merge default must still reach past +5 (it uses +15): ${after.kcal}`);
  assert.ok(after.kcal <= 1768, `...but never past the documented +15+rounding bound: ${after.kcal}`);
});

// --- Protein-first ordering, unit level ------------------------------------
// A day 10 kcal under target, protein -3 g and carbs -12 g. Carbs first
// spends the headroom and starves the protein (base: P stays -3). Protein
// first closes the protein exactly and the carbs take what remains.
function makeProteinShortDay() {
  // Totals P122 / C260 / F32 / 1740 kcal against targets 1750 / 125 /
  // 272 / 32.5: protein -3 g and carbs -12 g with 10 kcal of headroom
  // under target (15 to the generation cap). Carbs first spends the
  // headroom and starves the protein; protein first closes it. The CARBS
  // items are 100 g portions (25 g carbs each) so the carb job's whole-
  // gram rounding cannot spend the headroom the protein job leaves —
  // the test isolates the ordering, it does not measure the carb job.
  const item = ({ category, portion = 100, p = 0, c = 0, f = 0, kcal = 0 }) =>
    ({ food_code: `T_${category}_${portion}`, category, portion_g: portion, protein_g: p, carb_g: c, fat_g: f, calories_kcal: kcal });
  const carbs = Array.from({ length: 10 }, () => item({ category: "CARBS", portion: 100, p: 2, c: 25, f: 0, kcal: 100 }));
  const protein = Array.from({ length: 4 }, () => item({ category: "PROTEIN", portion: 100, p: 24, c: 0, f: 3, kcal: 127 }));
  const fats = Array.from({ length: 2 }, () => item({ category: "FATS", portion: 10, p: 0, c: 0, f: 10, kcal: 90 }));
  const veggies = Array.from({ length: 2 }, () => item({ category: "VEGGIES", portion: 100, p: 3, c: 5, f: 0, kcal: 26 }));
  const beverage = [item({ category: "BEVERAGE", portion: 200, p: 0, c: 0, f: 0, kcal: 0 })];
  return [
    { meal_number: 1, items: [...carbs.slice(0, 4), ...protein.slice(0, 2), fats[0], veggies[0]] },
    { meal_number: 2, items: [...carbs.slice(4, 8), ...protein.slice(2), fats[1], veggies[1]] },
    { meal_number: 3, items: [...carbs.slice(8), beverage[0]] },
  ];
}

test("B26-C8: generation closes protein before carbs when headroom is scarce", () => {
  const meals = makeProteinShortDay();
  const before = dayTotals(meals);
  assert.deepEqual(before, { p: 122, c: 260, f: 32, kcal: 1740 });
  // The kcal target is 1755 (the day is 15 under it, 20 under the
  // generation cap): enough headroom for the protein job's ~15 label-kcal
  // to complete, so the ordering — not the headroom — is what is measured.
  // On the base solver (carbs first, cap +15) the carb job spends the
  // headroom and the protein stays 122; here it closes to 125-126.
  reconcileGenerationDayMacros(meals, { calories: 1755, protein: 125, carbs: 272, fat: 32.5 });
  const after = dayTotals(meals);
  assert.ok(Math.abs(after.p - 125) <= 1, `protein must close to target: ${after.p} vs 125`);
  assert.ok(after.kcal <= 1760, `kcal must stay inside target+5: ${after.kcal}`);
  assert.ok(after.c >= 260, `carbs must not move away from target: ${after.c}`);
});

// --- The exact-gram fat trim, unit level -----------------------------------
function oilMeal(mealNumber, grams) {
  return {
    meal_number: mealNumber,
    items: [
      { food_code: "OLIVE_OIL", category: "FATS", portion_g: grams, protein_g: 0, carb_g: 0, fat_g: grams, calories_kcal: grams * 9 },
      { food_code: "T_CARBS", category: "CARBS", portion_g: 100, protein_g: 2, carb_g: 25, fat_g: 0, calories_kcal: 100 },
    ],
  };
}

test("B26-C8: trimFatToTarget trims an over-target oil by exact grams", () => {
  const meals = [oilMeal(1, 13), oilMeal(2, 13)];
  trimFatToTarget(meals, 25);
  const after = dayTotals(meals);
  assert.equal(after.f, 25, `fat must land on target: ${after.f}`);
  assert.equal(after.kcal, 25 * 9 + 200, "kcal must fall by exactly the trimmed fat's 9 kcal/g");
  const oils = meals.flatMap((m) => m.items).filter((i) => i.food_code === "OLIVE_OIL");
  assert.ok(oils.some((o) => o.portion_g === 12), `one oil must drop a gram: ${oils.map((o) => o.portion_g)}`);
  assert.ok(oils.every((o) => o.portion_g >= 5), "no oil may drop below the 5 g floor");
});

test("B26-C8: trimFatToTarget never touches a snack or a non-oil fat", () => {
  const meals = [oilMeal(1, 13), oilMeal(2, 13)];
  meals.push({
    meal_number: 4,
    items: [
      { food_code: "OLIVE_OIL", category: "FATS", portion_g: 10, protein_g: 0, carb_g: 0, fat_g: 10, calories_kcal: 90 },
      { food_code: "RAW_ALMONDS", category: "FATS", portion_g: 10, protein_g: 2, carb_g: 1, fat_g: 5, calories_kcal: 60 },
    ],
  });
  const snackBefore = JSON.stringify(meals[2].items);
  const almondsBefore = JSON.stringify(meals[2].items[1]);
  trimFatToTarget(meals, 25);
  assert.equal(JSON.stringify(meals[2].items), snackBefore, "the snack must come back byte-identical");
  assert.equal(JSON.stringify(meals[2].items[1]), almondsBefore, "almonds (not pure oil) must never be trimmed");
  const mainsOil = meals.slice(0, 2).flatMap((m) => m.items).filter((i) => i.food_code === "OLIVE_OIL");
  assert.equal(mainsOil.reduce((s, o) => s + o.portion_g, 0), 23, "the mains trim is bounded to 3 g a day in total");
});

test("B26-C8: trimFatToTarget leaves an on-target day untouched", () => {
  const meals = [oilMeal(1, 13), oilMeal(2, 12)];
  const before = JSON.stringify(meals);
  trimFatToTarget(meals, 25);
  assert.equal(JSON.stringify(meals), before, "no excess means no change");
});

// --- The trim is per-meal floor-aware (B10-4) -----------------------------
// A meal carries a target_macros.fat_g in the real engine. The trim may
// only take a meal's fat down to its floor (target - max(10%, 1 g)) and
// corrects the meal carrying the excess first. The C02 shape: lunch sat
// AT its 18 g target and was trimmed 18 -> 16 by the old
// largest-oil-first order while the swap-added fat sat in another meal.
function targetMeal(mealNumber, oilGrams, mealFatTarget) {
  return {
    meal_number: mealNumber,
    target_macros: { protein_g: 20, carb_g: 25, fat_g: mealFatTarget, calories_kcal: 300 },
    items: [
      { food_code: "OLIVE_OIL", category: "FATS", portion_g: oilGrams, protein_g: 0, carb_g: 0, fat_g: oilGrams, calories_kcal: oilGrams * 9 },
      { food_code: "CHICKEN_BREAST", category: "PROTEIN", portion_g: 100, protein_g: 20, carb_g: 0, fat_g: 8, calories_kcal: 140 },
    ],
  };
}

test("B26-C8: trim takes fat from the meal carrying the excess, never from a meal at its target", () => {
  // Meal 2: fat 18, target 18 (at target, the C02 lunch shape). Meal 3:
  // fat 21, target 18 (3 g over — it carries the excess). Day fat 39,
  // target 36, swaps added 3 g. All 3 g must come out of meal 3.
  const meals = [targetMeal(2, 10, 18), targetMeal(3, 13, 18)];
  trimFatToTarget(meals, 36, 3);
  const mealFat = (m) => m.items.reduce((s, i) => s + i.fat_g, 0);
  assert.equal(mealFat(meals[0]), 18, "the on-target meal must keep its fat");
  assert.equal(mealFat(meals[1]), 18, "the over-target meal must be corrected to its target");
  assert.equal(dayTotals(meals).f, 36, "the day must land on its fat target");
});

test("B26-C8: trim takes nothing from a meal already at its per-meal floor", () => {
  // Meal fat 17, target 18: the B10-4 floor is 18 - 1.8 = 16.2, so only
  // 0 whole grams can come out (17 - 1 = 16 would break the floor).
  // The day is 1 g over, but the trim must leave it over rather than
  // break the meal's balance.
  const meals = [targetMeal(2, 10, 18)];
  meals[0].items[1].fat_g = 7;
  trimFatToTarget(meals, 16, 1);
  assert.equal(dayTotals(meals).f, 17, "the meal at its floor must keep its fat");
  assert.equal(meals[0].items[0].portion_g, 10, "its oil must be untouched");
});

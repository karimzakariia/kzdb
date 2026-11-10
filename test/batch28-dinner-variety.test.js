import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { diversifyDailyProteins } from "../src/nutrition-meal-context-v2/build-culinary-meals.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));

// B28 (C18): dinner must not repeat lunch's anchor protein. The two cooked
// mains (meal 2 lunch, meal 3 dinner) get different proteins; the swap is
// macro-equivalent, so the day's totals do not move.

const swap = (code, g, p, c, f, kcal) => ({
  food_code: code, name_ar: code, name_en: code, equivalent_grams: g,
  household_desc: `${g} جم`, protein_g: p, carb_g: c, fat_g: f, calories_kcal: kcal,
  oil_deduction_g: 0, oil_addition_g: 0,
});
const item = (code, meal, p, f, kcal, swaps = [], grams = 100) => ({
  food_code: code, name_ar: code, name_en: code, category: "PROTEIN",
  portion_g: grams, protein_g: p, carb_g: 0, fat_g: f, calories_kcal: kcal, swaps,
});
const dayTotals = (meals) => {
  const all = (meals || []).flatMap((m) => m.items || []);
  const sum = (k) => all.reduce((s, i) => s + (Number(i[k]) || 0), 0);
  return { p: sum("protein_g"), f: sum("fat_g"), kcal: sum("calories_kcal") };
};

test("B28 C18: chicken at lunch and dinner becomes a different protein at dinner", () => {
  const chickenSwaps = [
    swap("TILAPIA_FISH", 153, 40, 0, 4, 196),
    swap("CANNED_TUNA", 206, 40, 0, 2, 178),
  ];
  const meals = [
    { meal_number: 1, target_macros: { fat_g: 18 }, items: [item("EGGS_OMELETTE", 1, 20, 15, 215)] },
    { meal_number: 2, target_macros: { fat_g: 17 }, items: [item("CHICKEN_BREAST", 2, 50, 5, 266, chickenSwaps)] },
    { meal_number: 3, target_macros: { fat_g: 17 }, items: [item("CHICKEN_BREAST", 3, 40, 4, 213, chickenSwaps)] },
  ];
  const before = dayTotals(meals);
  const out = diversifyDailyProteins(meals);
  const lunchProtein = out[1].items.find((i) => i.category === "PROTEIN").food_code;
  const dinnerProtein = out[2].items.find((i) => i.category === "PROTEIN").food_code;
  assert.equal(lunchProtein, "CHICKEN_BREAST", "lunch keeps its chicken");
  assert.notEqual(dinnerProtein, "CHICKEN_BREAST", "dinner must not repeat lunch's chicken");
  assert.equal(dinnerProtein, "TILAPIA_FISH", "dinner takes the macro-equivalent fish, not the canned tuna");
  const after = dayTotals(out);
  assert.equal(after.p, before.p, "protein total does not move");
  assert.equal(after.f, before.f, "fat total does not move");
  assert.ok(after.kcal <= before.kcal, "kcal never grows from the swap");
  assert.equal(out[2].items[0].swaps[0].food_code, "CHICKEN_BREAST", "the client can switch back to chicken");
  assert.equal(out[2].items[0].replaced_for_variety_from, "CHICKEN_BREAST");
});

test("B28 C18: when no macro-equivalent swap qualifies, the repeat stays", () => {
  const meals = [
    { meal_number: 2, target_macros: { fat_g: 17 }, items: [item("CHICKEN_BREAST", 2, 50, 5, 266, [])] },
    { meal_number: 3, target_macros: { fat_g: 17 }, items: [item("CHICKEN_BREAST", 3, 40, 4, 213, [])] },
  ];
  const out = diversifyDailyProteins(meals);
  assert.equal(out[1].items[0].food_code, "CHICKEN_BREAST", "no swap available means no silent change");
});

test("B28 C18: a protein that differs between lunch and dinner is untouched", () => {
  const meals = [
    { meal_number: 2, target_macros: { fat_g: 17 }, items: [item("CHICKEN_BREAST", 2, 50, 5, 266, [])] },
    { meal_number: 3, target_macros: { fat_g: 17 }, items: [item("TILAPIA_FISH", 3, 40, 4, 196, [])] },
  ];
  const out = diversifyDailyProteins(meals);
  assert.equal(out[1].items[0].food_code, "TILAPIA_FISH", "an already-varied dinner is left alone");
});

test("B28 C18: a small dinner anchor (B23-32 50 g floor) is never swapped for variety", () => {
  // The tilapia swap below is macro-equivalent (protein and fat within 2 g),
  // so without the full-serving guard it WOULD be picked — the guard alone
  // must keep the 50 g anchor as chicken.
  const chickenSwaps = [
    swap("TILAPIA_FISH", 58, 15, 0, 2, 69),
  ];
  const meals = [
    { meal_number: 2, target_macros: { fat_g: 17 }, items: [item("CHICKEN_BREAST", 2, 50, 5, 266, [])] },
    { meal_number: 3, target_macros: { fat_g: 17 }, items: [item("CHICKEN_BREAST", 3, 15, 2, 82, chickenSwaps, 50)] },
  ];
  const out = diversifyDailyProteins(meals);
  assert.equal(out[1].items[0].food_code, "CHICKEN_BREAST", "a 50 g anchor keeps its food even when a macro-equivalent swap exists");
});

test("B28 C18: the trial persona plate serves chicken at lunch and fish at dinner", () => {
  const plan = buildMasterEngineV2({
    intake: {
      gender: "male", age: "28", height_cm: "178", weight_kg: "92",
      circumferences: { neck_cm: "38", waist_cm: "99", hips_cm: "102" },
      primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE", dangerous_symptoms: ["NONE"],
      medical_conditions: { has_conditions: false, selected: ["none"] },
      injuries_map: { has_injuries: false, selected_areas: ["none"] },
      religion: "MUSLIM", strict_allergies: ["none"],
      meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
      training_environment: "commercial_gym",
      training_logistics: { days_per_week: 4, experience_level: "intermediate" }, recent_training: "ACTIVE",
    },
    evaluationContext: { system_time: "2026-10-01T08:00:00.000Z", assessmentDate: "2026-10-01" },
    nutritionFoodCatalog: CATALOG,
    options: {},
  });
  const meals = plan.nutrition_program.culinary_meals;
  const proteinOf = (n) => (meals.find((m) => m.meal_number === n)?.items || [])
    .filter((i) => i.category === "PROTEIN").map((i) => i.food_code);
  const lunch = proteinOf(2);
  const dinner = proteinOf(3);
  assert.ok(lunch.includes("CHICKEN_BREAST"), `lunch keeps chicken: ${lunch}`);
  assert.ok(!dinner.includes("CHICKEN_BREAST"), `dinner must not repeat lunch's chicken: ${dinner}`);
  assert.ok(dinner.includes("TILAPIA_FISH"), `dinner takes tilapia: ${dinner}`);
  const t = plan.nutrition_program.macro_targets;
  const served = (meals.flatMap((m) => m.items || [])).reduce((acc, i) => ({
    p: acc.p + (Number(i.protein_g) || 0),
    c: acc.c + (Number(i.carb_g) || 0),
    f: acc.f + (Number(i.fat_g) || 0),
    kcal: acc.kcal + (Number(i.calories_kcal) || 0),
  }), { p: 0, c: 0, f: 0, kcal: 0 });
  assert.ok(served.kcal <= t.calories_kcal + 15, `kcal must stay inside target+15: ${served.kcal} vs ${t.calories_kcal}`);
  assert.ok(served.c > 254.1, `carbs must stay above the pre-fix 254.1: ${served.c}`);
  assert.ok(Math.abs(served.p - t.protein_g) <= 3, `protein must stay close: ${served.p} vs ${t.protein_g}`);
  assert.ok(Math.abs(served.f - t.fat_g) <= 2, `fat must stay close: ${served.f} vs ${t.fat_g}`);
});

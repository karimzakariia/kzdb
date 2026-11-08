import test from "node:test";
import assert from "node:assert/strict";

import { capBreakfastProteinAndRedistribute } from "../src/nutrition-meal-context-v2/build-culinary-meals.js";

/**
 * B23-31: breakfast takes only its planned protein amount; the excess is
 * redistributed to the other meals. The cap is PREVENTIVE: on the union
 * head the measured incidence is zero (0/20 matrix plans and 0/141 census
 * plans at >= +3 g over target; worst +1 g), because the template fitting
 * + the trim already hold breakfast at target. Three silent guard holes
 * make the cap necessary anyway: the trim's protein pass is bounded by
 * the per-donor third-cut (a large overshoot can survive it), trim notes
 * never flag protein over-target, and the culinary preflight checks
 * protein shortfall only. These tests pin the guard, not a live overshoot.
 */

const item = (food_code, category, portion_g, protein_g, carb_g, fat_g, calories_kcal) => ({
  food_code,
  name_ar: food_code,
  name_en: food_code,
  category,
  portion_g,
  household_measurement: `${portion_g} جم`,
  protein_g,
  carb_g,
  fat_g,
  calories_kcal,
  swaps: [],
});

const meal = (meal_number, target, items, extra = {}) => ({
  meal_number,
  meal_name_ar: meal_number === 1 ? "وجبة الإفطار" : "وجبة",
  target_macros: target,
  actual_macros: { protein_g: 0, carb_g: 0, fat_g: 0, calories_kcal: 0 },
  items,
  ...extra,
});

const proteinOf = (m) => (m.items || []).reduce((s, i) => s + (Number(i.protein_g) || 0), 0);
const dayProtein = (meals) => meals.reduce((s, m) => s + proteinOf(m), 0);
const findItem = (m, code) => (m.items || []).find((i) => i.food_code === code);

// Breakfast 8 g over target: omelette 20 + cottage 16 + counted whites 10
// + bread 2 = 48 against a 40 target. Lunch is 6 g under its own target
// (44 against 50), so it can take the whole 8 g (target + 2 slack).
function eightOverMeals() {
  const breakfast = meal(1,
    { protein_g: 40, carb_g: 70, fat_g: 18, calories_kcal: 678 },
    [
      item("EGGS_OMELETTE", "PROTEIN", 165, 20, 1, 15, 215),
      item("COTTAGE_CHEESE", "PROTEIN", 150, 16, 5, 2, 113),
      item("EGG_WHITE_COOKED", "PROTEIN", 99, 10, 2, 0, 51),
      item("BALADI_BREAD", "CARBS", 106, 2, 55, 1, 276),
    ]);
  const lunch = meal(2,
    { protein_g: 50, carb_g: 80, fat_g: 20, calories_kcal: 800 },
    [
      item("CHICKEN_BREAST", "PROTEIN", 129, 40, 0, 4, 165),
      item("COOKED_RICE", "CARBS", 200, 4, 56, 1, 250),
      item("OLIVE_OIL", "FATS", 10, 0, 0, 10, 90),
    ]);
  const dinner = meal(3,
    { protein_g: 45, carb_g: 70, fat_g: 18, calories_kcal: 650 },
    [
      item("CHICKEN_BREAST", "PROTEIN", 129, 40, 0, 4, 165),
      item("COOKED_RICE", "CARBS", 180, 5, 50, 1, 225),
    ]);
  return [breakfast, lunch, dinner];
}

test("B23-31: breakfast 8 g over target is capped to target and the 8 g move to lunch", () => {
  const meals = eightOverMeals();
  const before = dayProtein(meals);
  const result = capBreakfastProteinAndRedistribute(meals);
  const bf = result.find((m) => m.meal_number === 1);
  const lunch = result.find((m) => m.meal_number === 2);
  // Breakfast lands on its target (40 g).
  assert.equal(Math.round(proteinOf(bf)), 40, `breakfast must be capped to 40 g, got ${proteinOf(bf)}`);
  // Counted egg whites are never scaled.
  assert.equal(findItem(bf, "EGG_WHITE_COOKED").portion_g, 99, "counted egg whites must stay 99 g");
  assert.equal(findItem(bf, "EGG_WHITE_COOKED").protein_g, 10, "counted egg whites must stay 10 g protein");
  // The uncounted donors were scaled down, not removed.
  assert.ok(findItem(bf, "EGGS_OMELETTE").portion_g < 165, "omelette must shrink");
  assert.ok(findItem(bf, "COTTAGE_CHEESE").portion_g < 150, "cottage cheese must shrink");
  // Lunch took the whole 8 g (44 -> 52, target 50 + 2 rounding slack).
  assert.equal(Math.round(proteinOf(lunch)), 52, `lunch must take the 8 g (44 -> 52), got ${proteinOf(lunch)}`);
  // Day protein total is preserved.
  assert.ok(Math.abs(dayProtein(result) - before) <= 1, `day protein must be preserved (${before} -> ${dayProtein(result)})`);
  // A fully redistributed cap draws no note.
  assert.equal(bf.trim_notes_ar, undefined, "no note when everything was placed");
});

test("B23-31: breakfast at target is untouched (same meal objects back)", () => {
  const meals = eightOverMeals();
  // Bring breakfast exactly to target: whites 10 + omelette 20 + cottage 8 + bread 2 = 40.
  meals[0].items[1].protein_g = 8;
  meals[0].items[1].portion_g = 75;
  const result = capBreakfastProteinAndRedistribute(meals);
  assert.equal(result[0], meals[0], "breakfast at target must come back untouched");
  assert.equal(result[1], meals[1], "lunch must come back untouched");
  assert.equal(result[2], meals[2], "dinner must come back untouched");
});

test("B23-31: counted egg whites are never scaled even when they carry the excess", () => {
  const breakfast = meal(1,
    { protein_g: 40, carb_g: 70, fat_g: 18, calories_kcal: 678 },
    [
      item("EGGS_OMELETTE", "PROTEIN", 165, 20, 1, 15, 215),
      item("EGG_WHITE_COOKED", "PROTEIN", 198, 22, 4, 0, 102),
      item("BALADI_BREAD", "CARBS", 106, 2, 55, 1, 276),
    ]);
  // 44 against 40: 4 g over, carried mostly by the counted whites.
  const lunch = meal(2,
    { protein_g: 50, carb_g: 80, fat_g: 20, calories_kcal: 800 },
    [item("CHICKEN_BREAST", "PROTEIN", 129, 40, 0, 4, 165)]);
  const result = capBreakfastProteinAndRedistribute([breakfast, lunch]);
  const bf = result[0];
  assert.equal(Math.round(proteinOf(bf)), 40, `breakfast must be capped to 40 g, got ${proteinOf(bf)}`);
  assert.equal(findItem(bf, "EGG_WHITE_COOKED").portion_g, 198, "counted whites must stay 198 g");
  assert.equal(findItem(bf, "EGG_WHITE_COOKED").protein_g, 22, "counted whites must stay 22 g protein");
  assert.equal(findItem(bf, "EGGS_OMELETTE").protein_g, 16, "the omelette alone must give up the 4 g");
});

test("B23-31: an unplaceable remainder is noted on breakfast, never silent", () => {
  const meals = eightOverMeals();
  // Lunch and dinner are already over their targets + slack, so neither
  // can take a gram: lunch 55/50, dinner 52/45.
  meals[1].items[0].protein_g = 51;
  meals[1].items[0].portion_g = 164;
  meals[2].items[0].protein_g = 47;
  meals[2].items[0].portion_g = 151;
  const before = dayProtein(meals);
  const result = capBreakfastProteinAndRedistribute(meals);
  const bf = result.find((m) => m.meal_number === 1);
  assert.equal(Math.round(proteinOf(bf)), 40, "breakfast must still be capped to 40 g");
  assert.ok(Array.isArray(bf.trim_notes_ar) && bf.trim_notes_ar.length > 0, "an unplaceable remainder must be noted");
  assert.ok(bf.trim_notes_ar.join(" ").includes("8"), `the note must carry the 8 unplaced grams, got: ${bf.trim_notes_ar.join(" ")}`);
  assert.ok(bf.trim_notes_ar.join(" ").includes("راجع الطبق"), "the note must ask for a review");
  // Nothing was placed, so the day total drops by exactly the removed 8 g.
  assert.equal(Math.round(dayProtein(result)), Math.round(before) - 8, "day protein drops by the unplaced 8 g");
});

test("B23-31: a fixed-portions breakfast is never touched", () => {
  const meals = eightOverMeals();
  meals[0].fixed_portions = true;
  const result = capBreakfastProteinAndRedistribute(meals);
  assert.equal(result[0], meals[0], "a fixed breakfast must come back untouched");
  assert.equal(Math.round(proteinOf(result[0])), 48, "its 48 g stay as served");
});

test("B23-31: no breakfast meal means no change", () => {
  const lunch = meal(2,
    { protein_g: 50, carb_g: 80, fat_g: 20, calories_kcal: 800 },
    [item("CHICKEN_BREAST", "PROTEIN", 129, 40, 0, 4, 165)]);
  const result = capBreakfastProteinAndRedistribute([lunch]);
  assert.equal(result[0], lunch, "meals without a breakfast must come back untouched");
  assert.equal(capBreakfastProteinAndRedistribute([]).length, 0, "an empty list stays empty");
  assert.equal(capBreakfastProteinAndRedistribute(null).length, 0, "a null list stays empty");
});

test("B23-31: a chicken donor in breakfast never drops below the 50 g minimum", () => {
  const breakfast = meal(1,
    { protein_g: 40, carb_g: 70, fat_g: 18, calories_kcal: 678 },
    [
      item("CHICKEN_BREAST", "PROTEIN", 60, 19, 0, 2, 99),
      item("EGGS_OMELETTE", "PROTEIN", 165, 20, 1, 15, 215),
      item("BALADI_BREAD", "CARBS", 106, 2, 55, 1, 276),
    ]);
  // 41 against 40: 1 g over is rounding (under the 3 g slack) — untouched.
  let result = capBreakfastProteinAndRedistribute([breakfast]);
  assert.equal(result[0], breakfast, "1 g over is rounding, untouched");
  // Now 10 g over: chicken 19 + omelette 20 + bread 2 = 41... rebuild at 50.
  const breakfast2 = meal(1,
    { protein_g: 40, carb_g: 70, fat_g: 18, calories_kcal: 678 },
    [
      item("CHICKEN_BREAST", "PROTEIN", 60, 19, 0, 2, 99),
      item("EGGS_OMELETTE", "PROTEIN", 165, 29, 1, 22, 313),
      item("BALADI_BREAD", "CARBS", 106, 2, 55, 1, 276),
    ]);
  const lunch = meal(2,
    { protein_g: 60, carb_g: 80, fat_g: 20, calories_kcal: 800 },
    [item("CHICKEN_BREAST", "PROTEIN", 129, 40, 0, 4, 165)]);
  result = capBreakfastProteinAndRedistribute([breakfast2, lunch]);
  const bf = result[0];
  assert.equal(Math.round(proteinOf(bf)), 40, `breakfast must be capped to 40 g, got ${proteinOf(bf)}`);
  assert.ok(findItem(bf, "CHICKEN_BREAST").portion_g >= 50, `chicken must stay at or above 50 g, got ${findItem(bf, "CHICKEN_BREAST").portion_g}`);
});

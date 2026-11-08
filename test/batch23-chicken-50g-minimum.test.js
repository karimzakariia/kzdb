import test from "node:test";
import assert from "node:assert/strict";

import {
  buildCulinaryRecipeMeals,
  trimMealsToTarget,
} from "../src/nutrition-meal-context-v2/build-culinary-meals.js";
import { dropTokenPortions } from "../src/nutrition-meal-context-v2/culinary-portion-passes.js";

/**
 * B23-32 — 50 g chicken minimum anchors (cooked).
 * Decision (Karim, 2026-11-08 ~21:52): templates put 30 g chicken pieces —
 * nobody weighs 30 g of chicken. The minimum chicken piece in any plan is
 * 50 g (cooked, ~65-70 g raw), the rest rebalanced.
 *
 * Fail-first: the anchor tests fail on the base head (48 g lunch/dinner,
 * 32 g snack) and pass with the fix. The trim tests fail on the base head
 * (41 g / 40 g) and pass with the fix. The backstop, breakfast and bariatric
 * tests pin behaviour that must NOT change.
 */

const sum = (meals, key) => meals.reduce(
  (total, meal) => total + (meal.items || []).reduce((s, item) => s + (Number(item[key]) || 0), 0),
  0,
);
const mealOf = (meals, n) => meals.find((meal) => meal.meal_number === n);
const chickenOf = (meal) => (meal.items || []).find((item) => item.food_code === "CHICKEN_BREAST");

// Small-target day: lunch/dinner protein targets of 20 g leave a 15 g
// remainder, which the old code served as a 48 g chicken anchor.
const SMALL_DIST = [
  { meal_number: 1, meal_name: "وجبة 1", protein_g: 45, carb_g: 50, fat_g: 12, calories_kcal: 480 },
  { meal_number: 2, meal_name: "وجبة 2", protein_g: 20, carb_g: 40, fat_g: 10, calories_kcal: 330 },
  { meal_number: 3, meal_name: "وجبة 3", protein_g: 20, carb_g: 30, fat_g: 10, calories_kcal: 290 },
  { meal_number: 4, meal_name: "وجبة 4", protein_g: 15, carb_g: 20, fat_g: 8, calories_kcal: 212 },
];
const plainIntake = { nutrition: {}, medical: { conditions: [] }, training: { experience: "INTERMEDIATE" } };

// Low-budget + dairy-out day: lunch serves tilapia and breakfast serves no
// chicken, so the snack chicken is only the second chicken meal of the day
// and the daily-variety pass (max 2 meals per protein food) leaves it alone.
const SNACK_DIST = [
  { meal_number: 1, meal_name: "وجبة 1", protein_g: 30, carb_g: 40, fat_g: 10, calories_kcal: 370 },
  { meal_number: 2, meal_name: "وجبة 2", protein_g: 20, carb_g: 40, fat_g: 10, calories_kcal: 330 },
  { meal_number: 3, meal_name: "وجبة 3", protein_g: 20, carb_g: 30, fat_g: 10, calories_kcal: 290 },
  { meal_number: 4, meal_name: "وجبة 4", protein_g: 15, carb_g: 20, fat_g: 8, calories_kcal: 212 },
];
const dairyOutLowBudget = {
  nutrition: { budget: "LOW", allergies: ["DAIRY"] },
  medical: { conditions: [] },
  training: { experience: "INTERMEDIATE" },
};

test("B23-32: lunch anchor with a small remaining protein lands at exactly 50 g", () => {
  const meals = buildCulinaryRecipeMeals({ meal_distribution: SMALL_DIST }, plainIntake);
  const lunch = mealOf(meals, 2);
  const chicken = chickenOf(lunch);
  assert.ok(chicken, "lunch must serve a chicken anchor");
  assert.equal(chicken.portion_g, 50, `lunch chicken must be 50 g, got ${chicken.portion_g} g`);
  // Portion-driven label (grams x 0.31), like breakfast (B10-2) — not the
  // remainder the portion was sized from.
  assert.equal(chicken.protein_g, 16, `50 g chicken labels 16 g protein, got ${chicken.protein_g} g`);
});

test("B23-32: dinner anchor with a small remaining protein lands at exactly 50 g", () => {
  const meals = buildCulinaryRecipeMeals({ meal_distribution: SMALL_DIST }, plainIntake);
  const dinner = mealOf(meals, 3);
  const chicken = chickenOf(dinner);
  assert.ok(chicken, "dinner must serve a chicken anchor");
  assert.equal(chicken.portion_g, 50, `dinner chicken must be 50 g, got ${chicken.portion_g} g`);
  assert.equal(chicken.protein_g, 16, `50 g chicken labels 16 g protein, got ${chicken.protein_g} g`);
});

test("B23-32: the floor does not apply when a 50 g piece does not fit the meal (anchor gate)", () => {
  // X14's shape: lunch target 23 g protein (true remainder 14 g after rice
  // and veggies) fits a 50 g piece (16 g, overshoot 2 g, within the trim's
  // rounding slack), but dinner target 22 g (true remainder 8 g after bread
  // and salad) does not (overshoot 8 g). The dinner anchor stays unfloored
  // at 48 g so the trim -> token-drop -> rescue chain right-sizes the meal
  // with a different protein, exactly as on the base head — the rule is
  // about chicken pieces served, and a meal carrying no chicken at all does
  // not violate it. Without this gate the full suite's X14 test fails
  // (dinner 28 g vs a 22 g target, day 90 g vs an 80 g target).
  const x14Dist = [
    { meal_number: 1, meal_name: "وجبة 1", protein_g: 23, carb_g: 77, fat_g: 14, calories_kcal: 526 },
    { meal_number: 2, meal_name: "وجبة 2", protein_g: 23, carb_g: 77, fat_g: 14, calories_kcal: 526 },
    { meal_number: 3, meal_name: "وجبة 3", protein_g: 22, carb_g: 76, fat_g: 14, calories_kcal: 518 },
    { meal_number: 4, meal_name: "وجبة 4", protein_g: 12, carb_g: 51, fat_g: 3, calories_kcal: 279 },
  ];
  const meals = buildCulinaryRecipeMeals({ meal_distribution: x14Dist }, plainIntake);
  const lunchChicken = chickenOf(mealOf(meals, 2));
  assert.ok(lunchChicken, "lunch must serve a chicken anchor");
  assert.equal(lunchChicken.portion_g, 50, `lunch chicken fits and must be 50 g, got ${lunchChicken.portion_g} g`);
  const dinnerChicken = chickenOf(mealOf(meals, 3));
  assert.ok(dinnerChicken, "dinner must serve a chicken anchor at the builder");
  assert.equal(dinnerChicken.portion_g, 48, `dinner chicken does not fit and must stay 48 g, got ${dinnerChicken.portion_g} g`);
});

test("B23-32: snack anchor (dairy excluded) lands at exactly 50 g, protein rebalanced", () => {
  const meals = buildCulinaryRecipeMeals({ meal_distribution: SNACK_DIST }, dairyOutLowBudget);
  const snack = mealOf(meals, 4);
  const chicken = chickenOf(snack);
  assert.ok(chicken, "dairy-excluded snack must serve a chicken anchor");
  assert.equal(chicken.portion_g, 50, `snack chicken must be 50 g, got ${chicken.portion_g} g`);
  assert.equal(chicken.protein_g, 16, `50 g chicken labels 16 g protein, got ${chicken.protein_g} g`);
  // The extra protein is rebalanced out of the snack's other protein-bearing
  // item (the nuts): the snack stays within the trim's rounding slack of
  // its protein target instead of running 6 g over it.
  const snackP = (snack.items || []).reduce((s, i) => s + (Number(i.protein_g) || 0), 0);
  assert.ok(snackP <= 15 + 3, `snack protein ${snackP} g is more than 3 g over its 15 g target`);
  const snackKcal = (snack.items || []).reduce((s, i) => s + (Number(i.calories_kcal) || 0), 0);
  assert.ok(Math.abs(snackKcal - 212) <= 30, `snack kcal ${snackKcal} is more than 30 off its 212 target`);
});

test("B23-32: trim protein pass never cuts a chicken item below 50 g", () => {
  const meals = [{
    meal_number: 2,
    target_macros: { protein_g: 15, carb_g: 40, fat_g: 5, calories_kcal: 300 },
    items: [
      { food_code: "CHICKEN_BREAST", name_en: "Grilled Chicken Breast", category: "PROTEIN", portion_g: 60, household_measurement: "60 جم", protein_g: 19, carb_g: 0, fat_g: 2, calories_kcal: 99, swaps: [] },
      { food_code: "BASMATI_RICE", name_en: "Cooked Basmati Rice", category: "CARBS", portion_g: 143, household_measurement: "143 جم", protein_g: 4, carb_g: 40, fat_g: 0, calories_kcal: 186, swaps: [] },
      { food_code: "SAUTEED_VEGGIES", name_en: "Sautéed Garden Veggies", category: "VEGGIES", portion_g: 150, household_measurement: "150 جم", protein_g: 2, carb_g: 4, fat_g: 0, calories_kcal: 25, swaps: [] },
    ],
  }];
  const [trimmed] = trimMealsToTarget(meals);
  const chicken = chickenOf(trimmed);
  assert.ok(chicken, "trimmed meal must keep its chicken");
  assert.ok(chicken.portion_g >= 50, `protein pass cut chicken to ${chicken.portion_g} g (base: 41 g)`);
});

test("B23-32: trim fat pass never cuts a chicken item below 50 g", () => {
  // The chicken fat (3 g on 60 g) is at the fatty end for breast so the fat
  // pass actually engages it; the trim is macro-generic and this pins the
  // floor mechanics, not the density.
  const meals = [{
    meal_number: 2,
    target_macros: { protein_g: 25, carb_g: 40, fat_g: 2, calories_kcal: 300 },
    items: [
      { food_code: "CHICKEN_BREAST", name_en: "Grilled Chicken Breast", category: "PROTEIN", portion_g: 60, household_measurement: "60 جم", protein_g: 19, carb_g: 0, fat_g: 3, calories_kcal: 103, swaps: [] },
      { food_code: "OLIVE_OIL", name_en: "Extra Virgin Olive Oil", category: "FATS", portion_g: 5, household_measurement: "5 جم", protein_g: 0, carb_g: 0, fat_g: 5, calories_kcal: 45, swaps: [] },
      { food_code: "BASMATI_RICE", name_en: "Cooked Basmati Rice", category: "CARBS", portion_g: 143, household_measurement: "143 جم", protein_g: 4, carb_g: 40, fat_g: 0, calories_kcal: 186, swaps: [] },
      { food_code: "SAUTEED_VEGGIES", name_en: "Sautéed Garden Veggies", category: "VEGGIES", portion_g: 150, household_measurement: "150 جم", protein_g: 2, carb_g: 4, fat_g: 0, calories_kcal: 25, swaps: [] },
    ],
  }];
  const [trimmed] = trimMealsToTarget(meals);
  const chicken = chickenOf(trimmed);
  assert.ok(chicken, "trimmed meal must keep its chicken");
  assert.ok(chicken.portion_g >= 50, `fat pass cut chicken to ${chicken.portion_g} g (base: 40 g)`);
});

test("B23-32: dropTokenPortions still drops a sub-50 g chicken item (backstop preserved)", () => {
  const meals = [
    {
      meal_number: 2,
      items: [
        { food_code: "CHICKEN_BREAST", name_en: "Grilled Chicken Breast", category: "PROTEIN", portion_g: 30, protein_g: 9, carb_g: 0, fat_g: 1, calories_kcal: 50 },
        { food_code: "BASMATI_RICE", name_en: "Cooked Basmati Rice", category: "CARBS", portion_g: 150, protein_g: 4, carb_g: 42, fat_g: 1, calories_kcal: 195 },
      ],
    },
    {
      meal_number: 3,
      items: [
        { food_code: "CHICKEN_BREAST", name_en: "Grilled Chicken Breast", category: "PROTEIN", portion_g: 50, protein_g: 16, carb_g: 0, fat_g: 2, calories_kcal: 83 },
        { food_code: "BASMATI_RICE", name_en: "Cooked Basmati Rice", category: "CARBS", portion_g: 150, protein_g: 4, carb_g: 42, fat_g: 1, calories_kcal: 195 },
      ],
    },
  ];
  const [lunch, dinner] = dropTokenPortions(meals);
  assert.equal(chickenOf(lunch), undefined, "a 30 g chicken token must still be dropped");
  assert.ok(chickenOf(dinner), "a 50 g chicken portion must survive the token pass");
  assert.equal(chickenOf(dinner).portion_g, 50, "the kept chicken must still be 50 g");
});

test("B23-32: breakfast top-up still serves at least 52 g of chicken (regression pin)", () => {
  const eggsOut = {
    nutrition: { allergies: ["EGGS"] },
    medical: { conditions: [] },
    training: { experience: "INTERMEDIATE" },
  };
  const meals = buildCulinaryRecipeMeals({ meal_distribution: SMALL_DIST }, eggsOut);
  const breakfast = mealOf(meals, 1);
  const chicken = chickenOf(breakfast);
  assert.ok(chicken, "eggs-excluded breakfast must top up with chicken");
  assert.ok(chicken.portion_g >= 52, `breakfast chicken top-up must stay >= 52 g, got ${chicken.portion_g} g`);
});

test("B23-32: bariatric mini-meals are exempt — the 20 g bites stay 20 g at the builder", () => {
  // Case B plates are fixed at a 175-180 g total cap for an operated
  // stomach; the 20 g bite is a soft-food portion for a sleeve patient,
  // not a normal template piece. Coordinator decision: exempt, narrowly.
  const bariatricDist = [
    { meal_number: 1, meal_name: "وجبة 1", protein_g: 30, carb_g: 15, fat_g: 8, calories_kcal: 280 },
    { meal_number: 2, meal_name: "وجبة 2", protein_g: 36, carb_g: 15, fat_g: 8, calories_kcal: 290 },
    { meal_number: 3, meal_name: "وجبة 3", protein_g: 30, carb_g: 15, fat_g: 8, calories_kcal: 280 },
    { meal_number: 4, meal_name: "وجبة 4", protein_g: 30, carb_g: 15, fat_g: 8, calories_kcal: 280 },
    { meal_number: 5, meal_name: "وجبة 5", protein_g: 30, carb_g: 15, fat_g: 8, calories_kcal: 280 },
  ];
  const bariatricIntake = {
    nutrition: {},
    medical: { conditions: [{ conditionCode: "BARIATRIC_SURGERY" }] },
    training: { experience: "BEGINNER" },
  };
  const meals = buildCulinaryRecipeMeals({ meal_distribution: bariatricDist }, bariatricIntake);
  const meal2 = mealOf(meals, 2);
  assert.equal(meal2.fixed_portions, true, "Case B meal 2 must be a fixed-portions plate");
  const bites = chickenOf(meal2);
  assert.ok(bites, "Case B meal 2 must still carry its chicken bites");
  assert.equal(bites.portion_g, 20, `bariatric bites stay 20 g (exempt), got ${bites.portion_g} g`);
  // The other Case B chicken items were already real portions and stay so.
  for (const n of [1, 3, 5]) {
    const chicken = chickenOf(mealOf(meals, n));
    assert.ok(chicken && chicken.portion_g >= 50, `Case B meal ${n} chicken must stay >= 50 g`);
  }
  // Honest downstream note (pre-existing, unchanged by this package):
  // the token pass already removes a 20 g chicken item before the plate is
  // served, so the exemption changes nothing the client sees — the served
  // Case B meal 2 carries no chicken, exactly as on the base head.
  const [droppedMeal2] = dropTokenPortions([meal2]);
  assert.equal(chickenOf(droppedMeal2), undefined, "the 20 g bites are still removed downstream by the token pass");
});

test("B23-32: small-target day totals stay within tolerance after the floor", () => {
  const built = buildCulinaryRecipeMeals({ meal_distribution: SMALL_DIST }, plainIntake);
  const trimmed = trimMealsToTarget(built);
  const dayP = sum(trimmed, "protein_g");
  const dayKcal = sum(trimmed, "calories_kcal");
  assert.ok(Math.abs(dayP - 100) <= 5, `day protein ${dayP} g is more than 5 g off its 100 g target`);
  // The kcal bound is 60, not 30: this synthetic small-target distribution
  // already runs +44 kcal over on the base head at this layer (measured) —
  // the builder's own kcal accounting, which the master engine's day
  // reconciliation fixes downstream. The floor itself adds at most ~8 kcal
  // (two 48 g -> 50 g anchors), so the day stays within 60 of target.
  assert.ok(Math.abs(dayKcal - 1312) <= 60, `day kcal ${dayKcal} is more than 60 off its 1312 target`);
});

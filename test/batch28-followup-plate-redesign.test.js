import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { reconcileGenerationDayMacros, scaleMealItem } from "../src/api/utils/macroResidualSolver.js";
import {
  splitOversizedPortions,
  carbPortionLimit,
  diversifyDailyProteins,
} from "../src/nutrition-meal-context-v2/build-culinary-meals.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));

const TRIAL_INTAKE = {
  gender: "male", age: "28", height_cm: "178", weight_kg: "92",
  circumferences: { neck_cm: "38", waist_cm: "99", hips_cm: "102" },
  primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE", dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: ["none"] }, injuries_map: { has_injuries: false, selected_areas: ["none"] },
  religion: "MUSLIM", strict_allergies: ["none"], meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
  training_environment: "commercial_gym", training_logistics: { days_per_week: 4, experience_level: "intermediate" }, recent_training: "ACTIVE",
};

function trialPlan() {
  return buildMasterEngineV2({
    intake: TRIAL_INTAKE,
    evaluationContext: { system_time: "2026-10-01T08:00:00.000Z", assessmentDate: "2026-10-01" },
    nutritionFoodCatalog: CATALOG,
    options: {},
  });
}

const dayTotals = (meals) => {
  const all = (meals || []).flatMap((m) => m.items || []);
  const sum = (k) => all.reduce((s, i) => s + (Number(i[k]) || 0), 0);
  return { p: sum("protein_g"), c: sum("carb_g"), f: sum("fat_g"), kcal: sum("calories_kcal") };
};
const mealCodes = (meals, n) => (meals.find((m) => Number(m.meal_number) === n)?.items || []).map((i) => i.food_code);
const RICE_CODES = new Set(["BASMATI_RICE", "EGYPTIAN_RICE", "KABSA_SPICED_RICE"]);
const PASTA_CODES = new Set(["WHOLE_WHEAT_PASTA"]);

// --- The redesigned trial plate -------------------------------------------
test("B28-F: the trial lunch is rice plus roasted potato — never rice plus pasta", () => {
  const plan = trialPlan();
  const meals = plan.nutrition_program.culinary_meals;
  const lunch = mealCodes(meals, 2);
  assert.ok(lunch.some((c) => RICE_CODES.has(c)), `lunch must keep a rice: ${lunch}`);
  assert.ok(lunch.includes("ROASTED_POTATOES"), `lunch starch overflow must land on roasted potato: ${lunch}`);
  assert.ok(!lunch.some((c) => PASTA_CODES.has(c)), `no pasta in a rice meal: ${lunch}`);
  for (const meal of meals) {
    const codes = (meal.items || []).map((i) => i.food_code);
    assert.ok(!(codes.some((c) => RICE_CODES.has(c)) && codes.some((c) => PASTA_CODES.has(c))),
      `no meal may hold rice and pasta together (meal ${meal.meal_number}): ${codes}`);
  }
});

test("B28-F: the redesigned trial plate lands inside the test guards (2294 / 176.5 / 259.8 / 57)", () => {
  const plan = trialPlan();
  const t = plan.nutrition_program.macro_targets;
  const served = dayTotals(plan.nutrition_program.culinary_meals);
  assert.ok(served.kcal <= t.calories_kcal + 15, `kcal must stay inside target+15: ${served.kcal} vs ${t.calories_kcal}`);
  // Bread-only swaps (rice variety never changes): the plate improves on
  // the pre-redesign 257.8 g (measured 259.8), and the lunch keeps its
  // basmati — the full rice swap was dropped because it changed other
  // plates' pinned rice (see the step's header comment).
  assert.ok(served.c > 259, `carbs must improve on the pre-redesign 257.8 g (measured 259.8): ${served.c} vs ${t.carbohydrate_g ?? t.carb_g}`);
  assert.ok(Math.abs(served.p - t.protein_g) <= 3, `protein must stay close: ${served.p} vs ${t.protein_g}`);
  assert.ok(Math.abs(served.f - t.fat_g) <= 2, `fat must stay close: ${served.f} vs ${t.fat_g}`);
});

test("B28-F: dinner variety still holds, direction unchanged (chicken lunch, fish dinner)", () => {
  const plan = trialPlan();
  const meals = plan.nutrition_program.culinary_meals;
  const lunchProteins = mealCodes(meals, 2).filter((c) => /CHICKEN|TILAPIA|FISH|BEEF|CAMEL|TUNA/.test(c));
  const dinnerProteins = mealCodes(meals, 3).filter((c) => /CHICKEN|TILAPIA|FISH|BEEF|CAMEL|TUNA/.test(c));
  assert.ok(lunchProteins.includes("CHICKEN_BREAST"), `lunch keeps chicken: ${lunchProteins}`);
  assert.ok(dinnerProteins.includes("TILAPIA_FISH"), `dinner keeps fish: ${dinnerProteins}`);
  assert.ok(!dinnerProteins.some((c) => lunchProteins.includes(c)), "lunch and dinner proteins must differ");
});

// --- The split filter, unit level ------------------------------------------
function riceItem(portion = 368) {
  return {
    food_code: "BASMATI_RICE", name_ar: "رز بسمتي", category: "CARBS", portion_g: portion,
    protein_g: 10, carb_g: 103, fat_g: 1, calories_kcal: 478, household_measurement: `${portion} جم`,
    swaps: [
      { food_code: "WHOLE_WHEAT_PASTA", name_ar: "مكرونة", equivalent_grams: 218, protein_g: 13, carb_g: 66, fat_g: 4, calories_kcal: 351, household_desc: "218 جم" },
      { food_code: "ROASTED_POTATOES", name_ar: "بطاطس مشوية", equivalent_grams: 310, protein_g: 7, carb_g: 66, fat_g: 0, calories_kcal: 294, household_desc: "310 جم" },
      { food_code: "EGYPTIAN_RICE", name_ar: "رز مصري", equivalent_grams: 229, protein_g: 6, carb_g: 66, fat_g: 1, calories_kcal: 292, household_desc: "229 جم" },
      { food_code: "KABSA_SPICED_RICE", name_ar: "رز كبسة", equivalent_grams: 235, protein_g: 6, carb_g: 66, fat_g: 3, calories_kcal: 314, household_desc: "235 جم" },
    ],
  };
}

test("B28-F: splitOversizedPortions splits an oversized rice into rice plus potato, never pasta", () => {
  const out = splitOversizedPortions([{ meal_number: 2, items: [riceItem(368)] }], carbPortionLimit({}));
  const codes = out[0].items.map((i) => i.food_code);
  assert.ok(codes.includes("BASMATI_RICE"), `rice stays first: ${codes}`);
  assert.ok(codes.includes("ROASTED_POTATOES"), `overflow lands on roasted potato: ${codes}`);
  assert.ok(!codes.includes("WHOLE_WHEAT_PASTA"), `no pasta part: ${codes}`);
  assert.ok(!codes.includes("EGYPTIAN_RICE") && !codes.includes("KABSA_SPICED_RICE"), `no second rice: ${codes}`);
  const rice = out[0].items.find((i) => i.food_code === "BASMATI_RICE");
  assert.ok(rice.portion_g <= 250, `rice part stays at its cap: ${rice.portion_g}`);
});

test("B28-F: splitOversizedPortions never splits a pasta item into rice", () => {
  const pasta = {
    food_code: "WHOLE_WHEAT_PASTA", name_ar: "مكرونة", category: "CARBS", portion_g: 500,
    protein_g: 30, carb_g: 150, fat_g: 8, calories_kcal: 745, household_measurement: "500 جم",
    swaps: [
      { food_code: "BASMATI_RICE", name_ar: "رز بسمتي", equivalent_grams: 531, protein_g: 14, carb_g: 150, fat_g: 2, calories_kcal: 691, household_desc: "531 جم" },
      { food_code: "ROASTED_POTATOES", name_ar: "بطاطس مشوية", equivalent_grams: 704, protein_g: 16, carb_g: 150, fat_g: 0, calories_kcal: 668, household_desc: "704 جم" },
    ],
  };
  const out = splitOversizedPortions([{ meal_number: 2, items: [pasta] }], carbPortionLimit({}));
  const codes = out[0].items.map((i) => i.food_code);
  assert.ok(!codes.some((c) => RICE_CODES.has(c)), `no rice part for a pasta item: ${codes}`);
});

// --- The portion-cap clamp, unit level --------------------------------------
test("B28-F: scaleMealItem never scales a CARBS item past its portion cap", () => {
  const rice = { food_code: "BASMATI_RICE", category: "CARBS", portion_g: 250, protein_g: 7, carb_g: 70, fat_g: 1, calories_kcal: 325 };
  scaleMealItem(rice, 1.03);
  assert.equal(rice.portion_g, 250, "rice stays at its 250 g cap");
  const bread = { food_code: "BALADI_BREAD", category: "CARBS", portion_g: 180, protein_g: 16, carb_g: 94, fat_g: 2, calories_kcal: 468 };
  scaleMealItem(bread, 1.03);
  assert.equal(bread.portion_g, 180, "baladi stays at its 180 g cap");
  const potato = { food_code: "ROASTED_POTATOES", category: "CARBS", portion_g: 400, protein_g: 9, carb_g: 85, fat_g: 0, calories_kcal: 379 };
  scaleMealItem(potato, 1.03);
  assert.equal(potato.portion_g, 400, "other carbs stay at the 400 g cap");
  const protein = { food_code: "CHICKEN_BREAST", category: "PROTEIN", portion_g: 100, protein_g: 31, carb_g: 0, fat_g: 4, calories_kcal: 165 };
  scaleMealItem(protein, 1.03);
  assert.equal(protein.portion_g, 103, "proteins are not capped by this rule");
  const shrinking = { food_code: "BASMATI_RICE", category: "CARBS", portion_g: 250, protein_g: 7, carb_g: 70, fat_g: 1, calories_kcal: 325 };
  scaleMealItem(shrinking, 0.97);
  assert.equal(shrinking.portion_g, 243, "scaling down is unaffected by the cap");
});

test("B28-F: the solver caps match carbPortionLimit for the capped foods", () => {
  const limitOf = carbPortionLimit({});
  assert.equal(limitOf("BASMATI_RICE"), 250);
  assert.equal(limitOf("EGYPTIAN_RICE"), 250);
  assert.equal(limitOf("KABSA_SPICED_RICE"), 250);
  assert.equal(limitOf("BALADI_BREAD"), 180);
  assert.equal(limitOf("ROASTED_POTATOES"), 400);
  assert.equal(limitOf("WHOLE_WHEAT_PASTA"), 400);
});

// --- The calorie-neutral swap step, unit level -------------------------------
function swapDay() {
  const rice = {
    food_code: "BASMATI_RICE", name_ar: "رز بسمتي", category: "CARBS", portion_g: 230,
    protein_g: 6, carb_g: 64, fat_g: 1, calories_kcal: 299, household_measurement: "230 جم",
    swaps: [
      { food_code: "EGYPTIAN_RICE", name_ar: "رز مصري", name_en: "Egyptian rice", equivalent_grams: 226, protein_g: 6, carb_g: 65, fat_g: 1, calories_kcal: 285, household_desc: "226 جم" },
      { food_code: "ROASTED_POTATOES", name_ar: "بطاطس مشوية", name_en: "Roasted potatoes", equivalent_grams: 303, protein_g: 7, carb_g: 64, fat_g: 0, calories_kcal: 292, household_desc: "303 جم" },
      { food_code: "SWEET_POTATO", name_ar: "بطاطا", name_en: "Sweet potato", equivalent_grams: 310, protein_g: 6, carb_g: 65, fat_g: 1, calories_kcal: 293, household_desc: "310 جم" },
    ],
  };
  const bread1 = {
    food_code: "BALADI_BREAD", name_ar: "عيش بلدي", category: "CARBS", portion_g: 130,
    protein_g: 12, carb_g: 67, fat_g: 1, calories_kcal: 338, household_measurement: "130 جم",
    swaps: [
      { food_code: "SAJ_BREAD_WHOLEWHEAT", name_ar: "خبز صاج", name_en: "Saj bread", equivalent_grams: 121, protein_g: 12, carb_g: 68, fat_g: 2, calories_kcal: 334, household_desc: "121 جم" },
      { food_code: "TAMEES_BREAD_WHOLEWHEAT", name_ar: "خبز تميس", name_en: "Tamees bread", equivalent_grams: 121, protein_g: 12, carb_g: 68, fat_g: 2, calories_kcal: 334, household_desc: "121 جم" },
    ],
  };
  const bread3 = {
    food_code: "BALADI_BREAD", name_ar: "عيش بلدي", category: "CARBS", portion_g: 142,
    protein_g: 13, carb_g: 74, fat_g: 1, calories_kcal: 369, household_measurement: "142 جم",
    swaps: [
      { food_code: "SAJ_BREAD_WHOLEWHEAT", name_ar: "خبز صاج", name_en: "Saj bread", equivalent_grams: 132, protein_g: 13, carb_g: 74, fat_g: 2, calories_kcal: 365, household_desc: "132 جم" },
    ],
  };
  const chicken = {
    food_code: "CHICKEN_BREAST", name_ar: "فراخ", category: "PROTEIN", portion_g: 161,
    protein_g: 50, carb_g: 0, fat_g: 5, calories_kcal: 266, household_measurement: "161 جم",
    swaps: [
      { food_code: "TILAPIA_FISH", name_ar: "بلطي", name_en: "Tilapia", equivalent_grams: 191, protein_g: 50, carb_g: 0, fat_g: 5, calories_kcal: 242, household_desc: "191 جم" },
      { food_code: "CAMEL_MEAT_LEAN", name_ar: "حاشي", name_en: "Camel", equivalent_grams: 179, protein_g: 50, carb_g: 0, fat_g: 6, calories_kcal: 250, household_desc: "179 جم" },
    ],
  };
  const tilapia = {
    food_code: "TILAPIA_FISH", name_ar: "بلطي", category: "PROTEIN", portion_g: 153,
    protein_g: 40, carb_g: 0, fat_g: 4, calories_kcal: 196, household_measurement: "153 جم",
    swaps: [
      { food_code: "CHICKEN_BREAST", name_ar: "فراخ", name_en: "Chicken", equivalent_grams: 129, protein_g: 40, carb_g: 0, fat_g: 4, calories_kcal: 213, household_desc: "129 جم" },
    ],
  };
  return [
    { meal_number: 1, items: [bread1] },
    { meal_number: 2, items: [rice, chicken] },
    { meal_number: 3, items: [bread3, tilapia] },
  ];
}
const SWAP_TARGETS = { calories: 1750, protein: 141, carbs: 272, fat: 32 };

test("B28-F: the swap step frees headroom on a carb-short day with no room to scale", () => {
  const meals = swapDay();
  const before = dayTotals(meals);
  reconcileGenerationDayMacros(meals, SWAP_TARGETS);
  const after = dayTotals(meals);
  const lunch = meals.find((m) => Number(m.meal_number) === 2).items;
  // Bread-only: the rice variety never changes (the pinned plates track
  // their rice by name), and the headroom comes from the two breads.
  assert.equal(lunch.find((i) => i.category === "CARBS").food_code, "BASMATI_RICE", "the rice variety never changes");
  assert.ok(after.c > before.c, `carbs must move toward target: ${after.c} vs ${before.c}`);
  assert.ok(after.kcal <= SWAP_TARGETS.calories + 15, `kcal must stay inside target+15: ${after.kcal}`);
  const breads = meals.flatMap((m) => m.items).filter((i) => i.food_code === "SAJ_BREAD_WHOLEWHEAT");
  assert.ok(breads.length >= 1, "a bread swap must also fire");
});

test("B28-F: the swap step never swaps a protein, and swaps each item at most once", () => {
  const meals = swapDay();
  reconcileGenerationDayMacros(meals, SWAP_TARGETS);
  const lunch = meals.find((m) => Number(m.meal_number) === 2).items;
  assert.equal(lunch.find((i) => i.category === "PROTEIN").food_code, "CHICKEN_BREAST", "chicken must stay chicken");
  const dinner = meals.find((m) => Number(m.meal_number) === 3).items;
  assert.equal(dinner.find((i) => i.category === "PROTEIN").food_code, "TILAPIA_FISH", "tilapia must stay tilapia");
  const carbs = lunch.filter((i) => i.category === "CARBS");
  assert.equal(carbs.length, 1, "the rice item must be swapped exactly once, not re-swapped into a second food");
  assert.equal(carbs[0].food_code, "BASMATI_RICE", "the rice keeps its variety — only breads swap");
});

test("B28-F: a day that already closes by scaling is left untouched by the swap step", () => {
  const meals = swapDay();
  const before = JSON.stringify(meals.map((m) => m.items.map((i) => i.food_code)));
  reconcileGenerationDayMacros(meals, { calories: 1900, protein: 141, carbs: 272, fat: 32 });
  const after = JSON.stringify(meals.map((m) => m.items.map((i) => i.food_code)));
  assert.equal(after, before, "with 150 kcal of headroom the scaling closes the gap, so no swap may fire");
});

test("B28-F: the swap step never touches a snack", () => {
  const meals = swapDay();
  const snackRice = {
    food_code: "BASMATI_RICE", name_ar: "رز بسمتي", category: "CARBS", portion_g: 100,
    protein_g: 3, carb_g: 28, fat_g: 0, calories_kcal: 130, household_measurement: "100 جم",
    swaps: [{ food_code: "EGYPTIAN_RICE", name_ar: "رز مصري", name_en: "Egyptian rice", equivalent_grams: 98, protein_g: 3, carb_g: 28, fat_g: 0, calories_kcal: 124, household_desc: "98 جم" }],
  };
  meals.push({ meal_number: 4, items: [snackRice] });
  const snackBefore = JSON.stringify(meals[3].items);
  reconcileGenerationDayMacros(meals, SWAP_TARGETS);
  assert.equal(JSON.stringify(meals[3].items), snackBefore, "the snack must come back byte-identical");
});

// --- Hamour is never picked as a repeated daily protein ---------------------
test("B28-F: diversifyDailyProteins never picks hamour, even when it is the cheapest equivalent", () => {
  const lunch = {
    meal_number: 2,
    items: [{ food_code: "CHICKEN_BREAST", name_ar: "فراخ", category: "PROTEIN", portion_g: 161, protein_g: 50, carb_g: 0, fat_g: 5, calories_kcal: 266 }],
  };
  const dinner = {
    meal_number: 3,
    target_macros: { fat_g: 18 },
    items: [{
      food_code: "CHICKEN_BREAST", name_ar: "فراخ", category: "PROTEIN", portion_g: 129,
      protein_g: 40, carb_g: 0, fat_g: 4, calories_kcal: 213, household_measurement: "129 جم",
      swaps: [
        { food_code: "HAMOUR_FISH", name_ar: "هامور", name_en: "Hamour", equivalent_grams: 161, protein_g: 40, carb_g: 0, fat_g: 4, calories_kcal: 210, household_desc: "161 جم", oil_deduction_g: 0, oil_addition_g: 0 },
        { food_code: "TILAPIA_FISH", name_ar: "بلطي", name_en: "Tilapia", equivalent_grams: 153, protein_g: 40, carb_g: 0, fat_g: 4, calories_kcal: 196, household_desc: "153 جم", oil_deduction_g: 0, oil_addition_g: 0 },
      ],
    }],
  };
  const out = diversifyDailyProteins([lunch, dinner]);
  const dinnerProtein = out.find((m) => Number(m.meal_number) === 3).items.find((i) => i.category === "PROTEIN");
  assert.equal(dinnerProtein.food_code, "TILAPIA_FISH", "hamour must never be the daily dinner protein, even at the smallest calorie disturbance");
});

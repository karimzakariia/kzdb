import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  splitOversizedPortions,
  carbPortionLimit,
} from "../src/nutrition-meal-context-v2/build-culinary-meals.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));

// B28-C18 (Karim 2026-11-10): rice always alone, pasta always alone.
// Rice + potato is the eaten combination and stays allowed; rice + pasta
// (or pasta + rice, or two rices) must never share one meal. The split
// used to fall back to the raw swap list when the rule-filtered partners
// were empty, so a rice whose only partner was pasta came out as
// rice + pasta on one plate (client 1002's stored lunch: basmati 231 g +
// whole-wheat pasta 40 g). With no rule-compliant partner the item now
// stays whole with a coach warning instead of breaking the rule.

const RICE_CODES = new Set(["BASMATI_RICE", "EGYPTIAN_RICE", "KABSA_SPICED_RICE"]);
const PASTA_CODES = new Set(["WHOLE_WHEAT_PASTA"]);

function riceItem(swaps, portion = 368) {
  return {
    food_code: "BASMATI_RICE", name_ar: "رز بسمتي", category: "CARBS", portion_g: portion,
    protein_g: 10, carb_g: 103, fat_g: 1, calories_kcal: 478, household_measurement: `${portion} جم`,
    swaps,
  };
}
const pastaSwap = { food_code: "WHOLE_WHEAT_PASTA", name_ar: "مكرونة", equivalent_grams: 218, protein_g: 13, carb_g: 66, fat_g: 4, calories_kcal: 351, household_desc: "218 جم" };
const riceSwap = { food_code: "EGYPTIAN_RICE", name_ar: "رز مصري", equivalent_grams: 229, protein_g: 6, carb_g: 66, fat_g: 1, calories_kcal: 292, household_desc: "229 جم" };
const potatoSwap = { food_code: "ROASTED_POTATOES", name_ar: "بطاطس مشوية", equivalent_grams: 310, protein_g: 7, carb_g: 66, fat_g: 0, calories_kcal: 294, household_desc: "310 جم" };

test("B28-C18: a rice item whose only split partner is pasta is never split into pasta", () => {
  const [meal] = splitOversizedPortions([{ meal_number: 2, items: [riceItem([pastaSwap])] }], carbPortionLimit({}));
  const codes = meal.items.map((i) => i.food_code);
  assert.ok(!codes.some((c) => PASTA_CODES.has(c)), `no pasta part for a rice item: ${codes}`);
  assert.deepEqual(codes, ["BASMATI_RICE"], `the rice stays alone: ${codes}`);
  const rice = meal.items[0];
  assert.equal(rice.portion_g, 368, "the whole portion stays, uncut");
  assert.equal(rice.protein_g, 10, "macros stay with the item");
  assert.equal(rice.carb_g, 103, "macros stay with the item");
  assert.ok(typeof rice.portion_warning_ar === "string" && rice.portion_warning_ar.includes("لا يوجد بديل آمن"),
    `the coach gets a warning instead of a pasta part: ${rice.portion_warning_ar}`);
});

test("B28-C18: a rice item whose only split partners are other rices is never split into a second rice", () => {
  const [meal] = splitOversizedPortions([{ meal_number: 2, items: [riceItem([riceSwap])] }], carbPortionLimit({}));
  const codes = meal.items.map((i) => i.food_code);
  assert.deepEqual(codes, ["BASMATI_RICE"], `no second rice on the plate: ${codes}`);
  assert.ok(typeof meal.items[0].portion_warning_ar === "string" && meal.items[0].portion_warning_ar.includes("لا يوجد بديل آمن"),
    "the coach gets a warning instead of a second rice");
});

test("B28-C18: a pasta item whose only split partner is rice is never split into rice", () => {
  const pasta = {
    food_code: "WHOLE_WHEAT_PASTA", name_ar: "مكرونة", category: "CARBS", portion_g: 500,
    protein_g: 30, carb_g: 150, fat_g: 8, calories_kcal: 745, household_measurement: "500 جم",
    swaps: [{ food_code: "BASMATI_RICE", name_ar: "رز بسمتي", equivalent_grams: 531, protein_g: 14, carb_g: 150, fat_g: 2, calories_kcal: 691, household_desc: "531 جم" }],
  };
  const [meal] = splitOversizedPortions([{ meal_number: 2, items: [pasta] }], carbPortionLimit({}));
  const codes = meal.items.map((i) => i.food_code);
  assert.ok(!codes.some((c) => RICE_CODES.has(c)), `no rice part for a pasta item: ${codes}`);
  assert.deepEqual(codes, ["WHOLE_WHEAT_PASTA"], `the pasta stays alone: ${codes}`);
  assert.ok(typeof meal.items[0].portion_warning_ar === "string" && meal.items[0].portion_warning_ar.includes("لا يوجد بديل آمن"),
    "the coach gets a warning instead of a rice part");
});

test("B28-C18: rice still splits into potato when potato is available (rice+potato stays allowed)", () => {
  const [meal] = splitOversizedPortions([{ meal_number: 2, items: [riceItem([pastaSwap, potatoSwap, riceSwap])] }], carbPortionLimit({}));
  const codes = meal.items.map((i) => i.food_code);
  assert.ok(codes.includes("BASMATI_RICE"), `rice stays first: ${codes}`);
  assert.ok(codes.includes("ROASTED_POTATOES"), `overflow lands on roasted potato: ${codes}`);
  assert.ok(!codes.some((c) => PASTA_CODES.has(c)), `no pasta part: ${codes}`);
  const rice = meal.items.find((i) => i.food_code === "BASMATI_RICE");
  assert.ok(rice.portion_g <= 250, `rice part stays at its cap: ${rice.portion_g}`);
});

// --- Full trial plan: no meal may hold rice and pasta together -------------
const TRIAL_INTAKE = {
  gender: "male", age: "28", height_cm: "178", weight_kg: "92",
  circumferences: { neck_cm: "38", waist_cm: "99", hips_cm: "102" },
  primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE", dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: ["none"] }, injuries_map: { has_injuries: false, selected_areas: ["none"] },
  religion: "MUSLIM", strict_allergies: ["none"], meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
  training_environment: "commercial_gym", training_logistics: { days_per_week: 4, experience_level: "intermediate" }, recent_training: "ACTIVE",
};

test("B28-C18: a freshly generated trial plan never holds rice and pasta in one meal", () => {
  const plan = buildMasterEngineV2({
    intake: TRIAL_INTAKE,
    evaluationContext: { system_time: "2026-10-01T08:00:00.000Z", assessmentDate: "2026-10-01" },
    nutritionFoodCatalog: CATALOG,
    options: {},
  });
  const meals = plan.nutrition_program.culinary_meals;
  for (const meal of meals) {
    const codes = (meal.items || []).map((i) => i.food_code);
    assert.ok(!(codes.some((c) => RICE_CODES.has(c)) && codes.some((c) => PASTA_CODES.has(c))),
      `no meal may hold rice and pasta together (meal ${meal.meal_number}): ${codes}`);
  }
  const lunch = (meals.find((m) => Number(m.meal_number) === 2)?.items || []).map((i) => i.food_code);
  assert.ok(lunch.some((c) => RICE_CODES.has(c)), `lunch keeps a rice: ${lunch}`);
  assert.ok(lunch.includes("ROASTED_POTATOES"), `lunch starch overflow lands on roasted potato: ${lunch}`);
});

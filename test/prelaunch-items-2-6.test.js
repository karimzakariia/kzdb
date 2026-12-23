import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMasterEngineV2, calculateUniversalNutritionTargets } from "../src/master-engine-v2/index.js";
import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";
import { buildAllergenContext, enforceClinicalSafety } from "../src/nutrition-meal-context-v2/build-culinary-meals.js";
import { adaptProgramToInteractiveMeals } from "../frontend/src/pages/ClientInteractiveApp/utils/programAdapters.js";

/**
 * Pre-launch E2E items 2 and 6.
 *
 * Item 2 (16/8 fasting): the client picked 16/8, the meals were spread
 * 08:30–21:00 (the non-fasting default table) and the system flagged a
 * fasting conflict against its own plan. Meal times must be distributed
 * inside the chosen eating window, with zero self-conflict.
 *
 * Item 6 (plan self-contradiction): a dinner title named chicken while
 * the plate served fish, and the plan note said 205 g carbohydrate
 * while the meals actually totalled 177 g. Every meal title must name
 * the protein actually served, and the note's numbers must match the
 * meals' actual totals.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));
const CTX = { system_time: "2026-09-01T08:00:00.000Z", assessmentDate: "2026-09-01" };

function answers(overrides = {}) {
  return {
    gender: "male", age: "30", height_cm: "176", weight_kg: "85",
    circumferences: { neck_cm: "40", waist_cm: "94", hips_cm: "100" },
    primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE",
    dangerous_symptoms: ["NONE"],
    medical_conditions: { has_conditions: false, selected: ["none"] },
    injuries_map: { has_injuries: false, selected_areas: ["none"] },
    religion: "MUSLIM", strict_allergies: ["none"],
    meal_structure: { meals_count: "3_meals", intermittent_fasting: "16_8" },
    average_daily_steps: "6000_9000",
    training_environment: "commercial_gym",
    training_logistics: { days_per_week: 3, experience_level: "intermediate" },
    recent_training: "ACTIVE",
    ...overrides,
  };
}
const build = (intake) => buildMasterEngineV2({ intake, evaluationContext: CTX, nutritionFoodCatalog: CATALOG, options: {} });

// "12:30 م" / "08:30 ص" / "12:00" -> minutes since midnight.
function timeToMinutes(value) {
  const match = String(value || "").match(/(\d{1,2}):(\d{2})\s*(ص|م|AM|PM)?/i);
  assert.ok(match, `meal time "${value}" must be a clock time`);
  let hour = Number(match[1]);
  const suffix = (match[3] || "").toUpperCase();
  if ((suffix === "م" || suffix === "PM") && hour < 12) hour += 12;
  if ((suffix === "ص" || suffix === "AM") && hour === 12) hour = 0;
  return hour * 60 + Number(match[2]);
}

function assertTimesInsideWindow(times, startMin, endMin, label) {
  assert.ok(times.length >= 2, `${label}: expected at least 2 meal times, got ${JSON.stringify(times)}`);
  const minutes = times.map(timeToMinutes);
  for (const [index, minute] of minutes.entries()) {
    assert.ok(
      minute >= startMin && minute <= endMin,
      `${label}: meal ${index + 1} at ${times[index]} is outside the eating window`,
    );
  }
  assert.ok(
    Math.max(...minutes) - Math.min(...minutes) <= endMin - startMin,
    `${label}: meal span ${JSON.stringify(times)} exceeds the eating window`,
  );
  return minutes;
}

// --- Item 2: fasting meal-time distribution -------------------------------

test("prelaunch-2: a 16/8 plan distributes its meal times inside the 12:00-20:00 eating window, zero self-conflict", () => {
  const program = build(answers());
  const targets = program.nutrition_program.targets;
  assert.equal(targets.fasting_window?.protocol, "16_8");
  assert.equal(targets.fasting_conflict ?? null, null, "a healthy 16/8 client carries no fasting conflict");
  const meals = program.nutrition_program.culinary_meals;
  assertTimesInsideWindow(meals.map((m) => m.timing), 12 * 60, 20 * 60, "16/8 culinary meals");
});

test("prelaunch-2: a 14/10 plan distributes its meal times inside the 10:00-20:00 eating window", () => {
  const program = build(answers({
    meal_structure: { meals_count: "4_meals", intermittent_fasting: "14_10" },
  }));
  const targets = program.nutrition_program.targets;
  assert.equal(targets.fasting_window?.protocol, "14_10");
  const meals = program.nutrition_program.culinary_meals;
  assertTimesInsideWindow(meals.map((m) => m.timing), 10 * 60, 20 * 60, "14/10 culinary meals");
});

test("prelaunch-2: fasting + PCOS keeps the clinical conflict flag but the meal times still sit inside the window", () => {
  const program = build(answers({
    gender: "female", height_cm: "160", weight_kg: "70",
    medical_conditions: {
      has_conditions: true, selected: ["thyroid"], thyroid: "hypothyroid",
      female_cases: { is_pcos: true, is_lactating: false, is_postpartum: false },
    },
  }));
  const targets = program.nutrition_program.targets;
  assert.ok(targets.fasting_conflict, "the clinical fasting conflict stays flagged for the coach");
  const meals = program.nutrition_program.culinary_meals;
  assertTimesInsideWindow(meals.map((m) => m.timing), 12 * 60, 20 * 60, "16/8 + PCOS culinary meals");
});

test("prelaunch-2: the client app shows fasting-window times for a stored 16/8 plan whose meals carry no timing", () => {
  const program = {
    nutrition_program: {
      targets: {
        fasting_window: {
          protocol: "16_8", fasting_hours: 16, eating_window_hours: 8,
          eating_window_schedule_ar: "نافذة تناول الطعام: 12:00 ظهراً إلى 8:00 مساءً",
        },
      },
      culinary_meals: [1, 2, 3, 4].map((n) => ({
        meal_number: n,
        recipe_title_ar: `وجبة ${n}`,
        items: [{ food_code: "EGGS_OMELETTE", name_ar: "بيض", portion_g: 100, protein_g: 12, carb_g: 1, fat_g: 10, calories_kcal: 143, category: "PROTEIN" }],
      })),
    },
  };
  const meals = adaptProgramToInteractiveMeals(program);
  assertTimesInsideWindow(meals.map((m) => m.time), 12 * 60, 20 * 60, "client app 16/8 meals");
});

// --- Item 6a: meal title names the served protein -------------------------

test("prelaunch-6: a safety swap that replaces the dinner protein re-titles the meal (no chicken title over fish)", () => {
  const allergenContext = buildAllergenContext({}, { strict_allergies: ["POULTRY"] });
  const meals = [{
    meal_number: 3,
    meal_name_ar: "وجبة العشاء",
    recipe_title_ar: "وجبة العشاء (صدور دجاج مشوية مع بطاطس مشوية وسلطة)",
    items: [
      {
        food_code: "CHICKEN_BREAST", name_ar: "صدور دجاج مشوية", name_en: "Grilled Chicken Breast",
        category: "PROTEIN", portion_g: 180, household_measurement: "180 جم مطبوخ",
        protein_g: 56, carb_g: 0, fat_g: 6, calories_kcal: 297, swaps: [],
      },
      {
        food_code: "ROASTED_POTATOES", name_ar: "بطاطس مشوية", name_en: "Roasted Potatoes",
        category: "CARBS", portion_g: 200, household_measurement: "200 جم",
        protein_g: 4, carb_g: 40, fat_g: 0, calories_kcal: 180, swaps: [],
      },
    ],
  }];
  const [dinner] = enforceClinicalSafety(meals, allergenContext);
  const servedProteins = dinner.items
    .filter((i) => String(i.category).toUpperCase() === "PROTEIN")
    .map((i) => i.food_code);
  assert.ok(!servedProteins.includes("CHICKEN_BREAST"), `chicken must be swapped out, served: ${servedProteins}`);
  assert.ok(
    !/دجاج|فراخ/.test(dinner.recipe_title_ar),
    `dinner title still names chicken over ${servedProteins}: ${dinner.recipe_title_ar}`,
  );
});

test("prelaunch-6: every meal title in a built plan names a protein the meal actually serves", () => {
  const TITLE_PROTEINS = [
    [/صدور دجاج|دجاج|فراخ/, ["CHICKEN_BREAST"]],
    [/سمك بلطي/, ["TILAPIA_FISH"]],
    [/تونة/, ["CANNED_TUNA"]],
    [/لحم جملي/, ["CAMEL_MEAT_LEAN"]],
    [/لحم بقري/, ["LEAN_BEEF"]],
    [/جبن قريش/, ["COTTAGE_CHEESE"]],
    [/زبادي يوناني/, ["GREEK_YOGURT"]],
  ];
  const intakes = [
    answers(),
    answers({ meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" }, disliked_foods: ["chicken"] }),
    answers({
      gender: "female", height_cm: "160", weight_kg: "70",
      medical_conditions: {
        has_conditions: true, selected: ["thyroid"], thyroid: "hypothyroid",
        female_cases: { is_pcos: true, is_lactating: false, is_postpartum: false },
      },
    }),
  ];
  for (const intake of intakes) {
    const program = build(intake);
    for (const meal of program.nutrition_program.culinary_meals) {
      const served = new Set(meal.items.map((i) => i.food_code));
      for (const [phrase, codes] of TITLE_PROTEINS) {
        if (phrase.test(meal.recipe_title_ar || "")) {
          assert.ok(
            codes.some((code) => served.has(code)),
            `meal ${meal.meal_number} title "${meal.recipe_title_ar}" names ${phrase} but serves ${[...served].join(",")}`,
          );
        }
      }
    }
  }
});

// --- Item 6b: plan note numbers match the meals ---------------------------

const PCOS_ANSWERS = () => answers({
  gender: "female", height_cm: "160", weight_kg: "70",
  medical_conditions: {
    has_conditions: true, selected: ["thyroid"], thyroid: "hypothyroid",
    female_cases: { is_pcos: true, is_lactating: false, is_postpartum: false },
  },
});

test("prelaunch-6: the low-carb note is regenerated after the PCOS carb cap (note == net target == carb target)", () => {
  const intake = PCOS_ANSWERS();
  const canonical = adaptIntakePayloadToCanonicalEngine(intake);
  const targets = calculateUniversalNutritionTargets(canonical, CTX, intake);
  const lowCarb = targets.targeted_low_carb;
  assert.ok(lowCarb, "PCOS plan carries the low-carb config");
  const noteCarb = Number(String(lowCarb.carb_timing_ar).match(/(\d+)\s*جم كاربوهيدرات/)?.[1]);
  assert.equal(noteCarb, targets.carb_g, `note says ${noteCarb} g but the carb target is ${targets.carb_g} g`);
  assert.equal(lowCarb.net_carbs_target_g, targets.carb_g);
});

test("prelaunch-6: the plan note's carbohydrate number equals the meals' actual carbohydrate total", () => {
  const program = build(PCOS_ANSWERS());
  const targets = program.nutrition_program.targets;
  const servedCarb = Math.round(
    program.nutrition_program.culinary_meals
      .reduce((sum, meal) => sum + meal.items.reduce((s, i) => s + (Number(i.carb_g) || 0), 0), 0),
  );
  const noteCarb = Number(String(targets.targeted_low_carb?.carb_timing_ar).match(/(\d+)\s*جم كاربوهيدرات/)?.[1]);
  assert.equal(
    noteCarb,
    servedCarb,
    `note says ${noteCarb} g carbohydrate but the meals actually total ${servedCarb} g`,
  );
});

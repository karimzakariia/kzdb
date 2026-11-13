import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { splitOversizedPortions, MAX_CARB_PORTION_G } from "../src/nutrition-meal-context-v2/build-culinary-meals.js";

/**
 * A bulking plan on three meals put 864 g of rice on one plate. Large carbohydrate items are now
 * split over the same food and its own safe swaps, without changing the meal's macros.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));

test("a 95 kg client bulking on three meals never gets a carbohydrate item over the cap, and the meals still hold the target", () => {
  const program = buildMasterEngineV2({
    intake: {
      gender: "male", age: "20", height_cm: "190", weight_kg: "95", circumferences: { neck_cm: "38", waist_cm: "80", hips_cm: "95" },
      primary_goal: "lean_bulk", neat_level: "very_active", occupation_type: "DESK_OFFICE", dangerous_symptoms: ["NONE"],
      medical_conditions: { has_conditions: false, selected: ["none"] }, injuries_map: { has_injuries: false, selected_areas: ["none"] },
      religion: "MUSLIM", strict_allergies: ["none"], meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
      training_environment: "commercial_gym", training_logistics: { days_per_week: 4, experience_level: "intermediate" }, recent_training: "ACTIVE",
    },
    evaluationContext: { system_time: "2026-09-21T08:00:00.000Z", assessmentDate: "2026-09-21" },
    nutritionFoodCatalog: CATALOG,
    options: {},
  });
  const items = program.nutrition_program.culinary_meals.flatMap((meal) => meal.items || []);
  const oversized = items.filter((item) => item.category === "CARBS" && item.portion_g > MAX_CARB_PORTION_G);
  assert.deepEqual(oversized.map((item) => `${item.food_code} ${item.portion_g}`), []);
  const carbs = items.reduce((sum, item) => sum + (Number(item.carb_g) || 0), 0);
  const target = program.nutrition_program.macro_targets.carbohydrate_g;
  assert.ok(Math.abs(carbs - target) / target < 0.05, `${carbs} g in the meals for a ${target} g target`);
});

test("the split keeps the item's macros and uses its own swaps; with no swap it is flagged, not changed", () => {
  // B28-C18: pasta is never a split partner for rice, so the pasta swap
  // stays in the list and is ignored; the split lands on the compliant
  // potato partner instead. A pasta-only swap list leaves the item whole
  // with a warning — that case is covered in
  // test/batch28-c18-rice-pasta-never-together.test.js.
  const rice = { food_code: "BASMATI_RICE", category: "CARBS", portion_g: 500, protein_g: 13, carb_g: 140, fat_g: 2, calories_kcal: 650,
    swaps: [{ food_code: "WHOLE_WHEAT_PASTA", equivalent_grams: 333, protein_g: 22, carb_g: 140, fat_g: 3, calories_kcal: 655 },
            { food_code: "ROASTED_POTATOES", equivalent_grams: 657, protein_g: 15, carb_g: 140, fat_g: 0, calories_kcal: 624 }] };
  const [meal] = splitOversizedPortions([{ items: [rice] }]);
  assert.deepEqual(meal.items.map((i) => i.food_code), ["BASMATI_RICE", "ROASTED_POTATOES"]);
  assert.ok(meal.items.every((i) => i.portion_g <= MAX_CARB_PORTION_G));
  assert.ok(Math.abs(meal.items.reduce((s, i) => s + i.carb_g, 0) - 140) <= 1);

  const [alone] = splitOversizedPortions([{ items: [{ ...rice, swaps: [] }] }]);
  assert.equal(alone.items.length, 1);
  assert.equal(alone.items[0].portion_g, 500);
  assert.match(alone.items[0].portion_warning_ar, /راجع/);
});

test("a check-in that scales the meals up does not bring back an oversized plate", async () => {
  const { mergeAdaptedPlanIntoProgram } = await import("../src/api/utils/planMergeEngine.js");
  const program = {
    nutrition_program: {
      macro_targets: { calories_kcal: 837, protein_g: 73, carbohydrate_g: 109, fat_g: 8 },
      culinary_meals: [{ meal_type: "LUNCH", items: [
        { food_code: "BASMATI_RICE", category: "CARBS", portion_g: 390, protein_g: 11, carb_g: 109, fat_g: 1, calories_kcal: 507,
          swaps: [{ food_code: "WHOLE_WHEAT_PASTA", equivalent_grams: 350, protein_g: 18, carb_g: 109, fat_g: 3, calories_kcal: 520 }] },
        { food_code: "CHICKEN_BREAST", category: "PROTEIN", portion_g: 200, protein_g: 62, carb_g: 0, fat_g: 7, calories_kcal: 330, swaps: [] },
      ] }],
    },
  };
  const merged = mergeAdaptedPlanIntoProgram(program, {
    adapted_nutrition: { target_calories_kcal: 1010, protein_g: 73, carbohydrate_g: 152, fat_g: 8 },
  });
  const carbItems = merged.nutrition_program.culinary_meals[0].items.filter((i) => i.category === "CARBS");
  assert.ok(carbItems.every((i) => i.portion_g <= MAX_CARB_PORTION_G), carbItems.map((i) => `${i.food_code} ${i.portion_g}`).join(", "));
});

// EGG-01: grilled eggplant (one food, plain — no oil, no sauce).
// Values verified live against USDA FoodData Central on 2026-11-09
// (FDC 169229). Runs under plain node.
//
// COOKED EQUIVALENCE (stated plainly, as the vermicelli precedent in B23):
// no grilled- or roasted-specific eggplant entry exists in USDA FoodData
// Central — SR Legacy carries exactly four eggplant entries (raw 169228,
// cooked boiled drained without salt 169229, cooked boiled drained with
// salt 169352, pickled 169892), and the top "roasted" search hit is the
// FNDDS eggplant-dip composite (baba ghanoush, 183 kcal — tahini and oil,
// not the vegetable itself). Grilled eggplant, plain, uses the plain
// cooked-eggplant entry 169229: same vegetable, same water loss on
// cooking, no added fat. The reference names that entry, so the
// equivalence is visible in the data, not hidden in a comment.
import test from "node:test";
import assert from "node:assert/strict";

import { loadCanonicalTable } from "../src/nutrition-food-catalog/canonical-food-table.js";
import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";
import {
  buildNutritionFoodCatalog,
} from "z-coaching-intake-decision-engine/nutrition-food-catalog";
import * as foodSelectionApi from
  "z-coaching-intake-decision-engine/nutrition-food-selection";

const { buildNutritionFoodSelection } = foodSelectionApi;

const FDC_PATTERN = /^FDC:(\d+) \| DATA_TYPE:(SR_LEGACY) \| DESCRIPTION:(.+) \| ENERGY_NUTRIENT_ID:1008 \| FIBER_NUTRIENT_ID:1079$/u;
const ANY_FDC_PATTERN = /^FDC:(\d+) \| DATA_TYPE:(?:FOUNDATION_FOOD|SR_LEGACY|FNDDS) \| DESCRIPTION:.+ \| ENERGY_NUTRIENT_ID:\d+ \| FIBER_NUTRIENT_ID:\d+$/u;

function row() {
  const table = loadCanonicalTable();
  const item = table.items.find((entry) => entry.food_code === "EGGPLANT_GRILLED");
  assert.ok(item, "EGGPLANT_GRILLED must be a selection item");
  return item;
}

test("EGG-01: grilled eggplant carries the verified USDA cooked-eggplant values", () => {
  const table = loadCanonicalTable();
  assert.equal(table.items.length, 78);
  assert.equal(table.items_count, 78);
  assert.equal(table.active_items_count, 78);
  const item = row();
  assert.deepEqual(
    [
      item.nutrition_per_100g.calories_kcal,
      item.nutrition_per_100g.protein_g,
      item.nutrition_per_100g.fat_g,
      item.nutrition_per_100g.carbohydrate_g,
      item.nutrition_per_100g.fiber_g,
    ],
    [35, 0.83, 0.23, 8.73, 2.5],
  );
  assert.equal(item.source.type, "FOOD_COMPOSITION_DATABASE");
  assert.equal(item.source.name, "USDA FoodData Central");
  assert.equal(item.source.checked_date, "2026-11-09");
  const match = FDC_PATTERN.exec(item.source.reference);
  assert.ok(match, item.source.reference);
  assert.deepEqual(
    [Number(match[1]), match[3]],
    [169229, "Eggplant, cooked, boiled, drained, without salt"],
  );
  // The reference names the cooked entry, so the equivalence is in the data.
  assert.ok(
    item.source.reference.includes("Eggplant, cooked, boiled, drained, without salt"),
    "the source names the plain cooked entry, not a grilled one",
  );
  // All 76 FDC IDs stay unique (karish and kefir keep their non-FDC sources).
  const ids = table.items
    .filter((entry) => !["KARISH_CHEESE", "KEFIR"].includes(entry.food_code))
    .map((entry) => Number(ANY_FDC_PATTERN.exec(entry.source.reference)[1]));
  assert.equal(new Set(ids).size, 76);
});

test("EGG-01: grilled eggplant is a cooked non-starch vegetable in the meals it suits", () => {
  const item = row();
  assert.equal(item.food_class, "NON_STARCH_VEGETABLE");
  assert.equal(item.food_state, "COOKED");
  assert.equal(item.is_active, true);
  assert.equal(item.name_ar, "باذنجان مشوي");
  assert.equal(item.name_en, "Grilled Eggplant");
  assert.equal(item.selection_priority, 140);
  assert.equal(item.budget_level, "LOW");
  assert.deepEqual(item.available_markets, ["EG", "SA", "KW", "BH", "QA", "AE"]);
  // Cooked and served warm: stored, reheated — like boiled potato.
  assert.deepEqual(item.logistics, { requires_storage: true, requires_reheating: true });
  assert.deepEqual(
    item.portion_rule_g,
    { minimum_g: 50, maximum_g: 400, step_g: 25, default_g: 150 },
  );
  // The full non-starch-vegetable pattern list: a grilled vegetable side is
  // coherent in savory breakfasts, mains and light evening meals.
  assert.deepEqual(item.compatible_pattern_codes, [
    "BREAKFAST_SAVORY",
    "BREAKFAST_LEGUME",
    "MAIN_CLASSIC",
    "MAIN_LEGUME",
    "EVENING_CLASSIC",
    "EVENING_LIGHT_SAVORY",
  ]);
  assert.deepEqual(item.tags, {
    identity_tags: ["EGGPLANT"],
    allergen_tags: ["EGGPLANT"],
    intolerance_tags: [],
  });
  assert.equal(item.culinary_code, null);
  assert.equal(item.plan_registry_twin, null);
  assert.deepEqual(item.value_for_registry_codes, []);
  assert.equal(item.plan_food_code, null);
});

test("EGG-01: grilled eggplant swaps with the non-starch-vegetable pool", () => {
  const table = loadCanonicalTable();
  assert.deepEqual(row().swap, { is_swappable: true, group_code: "RAW_VEGETABLES" });
  // The group is the non-starch-vegetable swap pool (its food_class), not a
  // raw-only pool: a cooked vegetable swaps with zucchini and green beans,
  // the same role in the meal. A one-member COOKED_VEGETABLES group would
  // leave it with nothing to swap to.
  const group = table.swap_groups.find((g) => g.group_code === "RAW_VEGETABLES");
  assert.equal(group.food_class, "NON_STARCH_VEGETABLE");
  assert.deepEqual(group.active_item_codes, [
    "BROCCOLI_RAW",
    "CABBAGE_RAW",
    "CARROT_RAW",
    "CAULIFLOWER_RAW",
    "CUCUMBER_WITH_PEEL_RAW",
    "EGGPLANT_GRILLED",
    "GREEN_BEANS_RAW",
    "LETTUCE_GREEN_LEAF_RAW",
    "MUSHROOMS_WHITE_RAW",
    "PEAS_GREEN_RAW",
    "SPINACH_RAW",
    "TOMATO_RED_RAW",
    "ZUCCHINI_RAW",
  ]);
  assert.equal(table.swap_groups.length, 10);
});

test("EGG-01: raw eggplant is still not in the catalog", () => {
  const table = loadCanonicalTable();
  assert.equal(table.items.some((item) => item.food_code === "EGGPLANT_RAW"), false);
  assert.equal(table.items.some((item) => item.food_code === "EGGPLAN_RAW"), false);
});

// ---------- Allergy half: the form pill reaches the selection stage ----------

function rawIntake(overrides = {}) {
  return {
    gender: "male", age: "30", height_cm: "178", weight_kg: "80",
    circumferences: { neck_cm: "40", waist_cm: "90", hips_cm: "" },
    primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE",
    dangerous_symptoms: ["NONE"],
    medical_conditions: {
      has_conditions: false, selected: [],
      bariatric: { is_operated: false, meal_capacity_grams: "150_200", dumping_syndrome: false },
      diabetes: { type: "type2", uses_insulin: false, hba1c: "" },
      favism_g6pd: false,
      female_cases: { is_pcos: false, is_lactating: false, is_postpartum: false },
      hypertension: false, gout: false,
    },
    injuries_map: { has_injuries: false, selected_areas: [] },
    religion: "MUSLIM",
    strict_allergies: [],
    meal_structure: { meals_count: "3_meals_snack", intermittent_fasting: "none" },
    sleep_schedule: { pattern: "regular_night", average_hours: "7_8", bedtime_hour: "23:00" },
    training_environment: "commercial_gym",
    training_logistics: { days_per_week: 3, experience_level: "intermediate", has_other_sports: false },
    recent_training: "ACTIVE",
    ...overrides,
  };
}

const canonical = (raw) => adaptIntakePayloadToCanonicalEngine(structuredClone(raw));
const substances = (canon) => (canon.nutrition.allergies || []).map((a) => a.substance);

test("EGG-01: every eggplant pill spelling normalizes to the EGGPLANT substance", () => {
  // The flat form offers EGGPLANT ("الباذنجان") and EGGPLANT_VEG
  // ("الباذنجان والخضار المطبوخ"); the adapter also accepts the
  // EGGPLANT_COOKED_VEG spelling it already handled as a dislike.
  for (const pill of ["eggplant", "eggplant_veg", "eggplant_cooked_veg"]) {
    const canon = canonical(rawIntake({ strict_allergies: [pill] }));
    assert.ok(substances(canon).includes("EGGPLANT"), `${pill} normalizes to EGGPLANT`);
  }
  const clean = canonical(rawIntake({ strict_allergies: [] }));
  assert.ok(!substances(clean).includes("EGGPLANT"), "no eggplant allergy without the pill");
});

// ---------- Selection half: the substance excludes the row ----------

const ALL_MARKETS = Object.freeze(["EG", "SA", "KW", "BH", "QA", "AE"]);

function selectionResult(allergies) {
  const snapshot = {
    snapshot_version: "nutrition-planning-snapshot-v1",
    client: { residence_country: "EG" },
    meal_preferences: { budget: "MEDIUM", food_storage_available: true, food_reheating_available: true },
    food_restrictions: {
      allergies,
      medical_exclusions: [],
      intolerances: [],
      digestive_issues: [],
      disliked_foods: [],
    },
  };
  const blueprint = {
    assembly_blueprint_version: "nutrition-meal-assembly-blueprint-v1",
    source_snapshot_version: snapshot.snapshot_version,
    source_meal_distribution_version: "nutrition-meal-distribution-v1",
    source_distribution_status: "READY",
    status: "READY",
    assembly_policy: "Z_COACHING_MEAL_ASSEMBLY_V1",
    meal_count: 1,
    logistics: {
      budget: snapshot.meal_preferences.budget,
      food_storage_available: true,
      food_reheating_available: true,
    },
    food_restrictions: structuredClone(snapshot.food_restrictions),
    meals: [
      {
        sequence: 1,
        role: "MAIN_MEAL",
        target: {
          planned_calories: 150,
          protein_g: 2,
          fat_g: 1,
          carbohydrate_g: 13,
          fiber_g: 3,
        },
        allowed_patterns: [
          {
            code: "MAIN_CLASSIC",
            meal_role: "MAIN_MEAL",
            added_fat_policy: "OPTIONAL_ONLY_IF_NEEDED_AFTER_BASE_COMPONENTS",
            slots: [
              {
                sequence: 1,
                slot: "VEGETABLE",
                requirement: "REQUIRED",
                min_items: 1,
                max_items: 1,
                allowed_food_classes: ["NON_STARCH_VEGETABLE"],
              },
            ],
          },
        ],
      },
    ],
    constraints: [],
    reasons: [],
  };
  // The selection catalog contract carries the row without the four
  // canonical-only mapping fields (culinary_code, plan_registry_twin,
  // value_for_registry_codes, plan_food_code) — the shape the selection
  // builder accepts. A second vegetable from the same swap pool rides
  // along so the RAW_VEGETABLES group keeps its two-member minimum.
  const stripMappingFields = (item) => {
    const copy = structuredClone(item);
    delete copy.culinary_code;
    delete copy.plan_registry_twin;
    delete copy.value_for_registry_codes;
    delete copy.plan_food_code;
    return copy;
  };
  const zucchini = loadCanonicalTable().items.find((entry) => entry.food_code === "ZUCCHINI_RAW");
  return buildNutritionFoodSelection({
    nutritionPlanningSnapshot: snapshot,
    nutritionMealAssemblyBlueprint: blueprint,
    nutritionFoodCatalog: buildNutritionFoodCatalog([
      stripMappingFields(row()),
      stripMappingFields(zucchini),
    ]),
  });
}

test("EGG-01: an eggplant-allergic client never gets grilled eggplant served", () => {
  const allergic = selectionResult([{ substance: "EGGPLANT", medicallyConfirmed: false }]);
  const slot = allergic.meals[0].slots[0];
  const rejected = slot.rejected_foods.find((food) => food.food_code === "EGGPLANT_GRILLED");
  assert.ok(rejected, "grilled eggplant must be rejected for the allergic client");
  assert.deepEqual(rejected.reason_codes, ["ALLERGY_EXCLUDED"]);
  assert.ok(!slot.candidate_food_codes.includes("EGGPLANT_GRILLED"), "never a candidate");
  assert.ok(!slot.selected_food_codes.includes("EGGPLANT_GRILLED"), "never selected");

  // Control: the same row, no allergy, is a candidate — the tag, not the
  // identity, does the excluding (the identity tag alone never rejects).
  const clean = selectionResult([]);
  const cleanSlot = clean.meals[0].slots[0];
  assert.equal(
    cleanSlot.rejected_foods.find((food) => food.food_code === "EGGPLANT_GRILLED"),
    undefined,
  );
  assert.ok(cleanSlot.candidate_food_codes.includes("EGGPLANT_GRILLED"), "a candidate without the allergy");
});

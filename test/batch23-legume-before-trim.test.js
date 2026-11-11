import test from "node:test";
import assert from "node:assert/strict";

import { servedMealsFor } from "./culinary-pipeline-helper.js";

/**
 * B23-01: the legume plate runs BEFORE the fat trim, not after it.
 * The helper mirrors the master engine's 1991 culinary chain
 * (buildCulinaryRecipeMeals -> diabetic carb choice -> split oversized
 * portions -> diversify fat sources -> legume plate -> trim #1 ->
 * clinical safety -> trim #2 -> refreshActualMacros -> protein fallback).
 *
 * Why the order matters (batch-17 probe): the trim's fat pass used to cut
 * the lunch omelette (-7 g protein) and the protein re-add could only
 * restore ~1-2 g, because the fat-headroom cap binds; the legume pass
 * running after the trims then swapped the already-trimmed omelette and
 * its rice carb-payback cost another ~3.5 g. C13 served 114 g against a
 * 122 g target. With the legume pass first, the trims scale the stew
 * plate instead of the omelette.
 *
 * Baseline (helper chain, C13-like plate, base code): lunch carries a
 * trimmed EGGS_OMELETTE at 154 g and the day serves P117.5 against the
 * 122 g target. Production on the same base served P114.0 (the H8 legume
 * pass after the trims cost the extra grams).
 */
const CTX = { system_time: "2026-09-21T08:00:00.000Z", assessmentDate: "2026-09-21" };

// C13 verbatim (matrix profile): 25y woman, 61 kg, muscle gain, vegetarian
// encoded via disliked foods (no dedicated vegetarian field exists).
function c13Intake(overrides = {}) {
  const base = {
    gender: "female", age: "25", height_cm: "170", weight_kg: "61", waist_cm: "68",
    primary_goal: "muscle_gain", neat_level: "high", occupation_type: "DESK_OFFICE",
    dangerous_symptoms: ["NONE"],
    medical_conditions: { has_conditions: false, selected: [] },
    injuries_map: { has_injuries: false, selected_areas: [] },
    religion: "MUSLIM", strict_allergies: [],
    disliked_foods: ["صدور دجاج", "لحم بقري مفروم", "تونة", "سمك سلمون", "سمك بلطي"],
    meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
    training_environment: "commercial_gym",
    training_logistics: { days_per_week: 4, experience_level: "INTERMEDIATE" },
    recent_training: "ACTIVE",
    cardio: { walkingAbility: "EASY", averageDailySteps: 11000, maxSessionsPerWeek: 2, maxDurationMinutes: 30 },
    sleep_hours: 8, sleep_schedule: { pattern: "regular_night", average_hours: 8 },
  };
  return { ...base, ...overrides };
}

function servedProtein(meals) {
  return meals.reduce(
    (total, meal) => total + (meal.items || []).reduce((s, i) => s + (Number(i.protein_g) || 0), 0),
    0,
  );
}

function mealCodes(meals, mealNumber) {
  const meal = meals.find((m) => m.meal_number === mealNumber);
  return (meal?.items || []).map((i) => i.food_code);
}

test("B23-01: a no-animal-protein plate gets the legume stew BEFORE the trim (not a trimmed omelette)", () => {
  const { targets, meals } = servedMealsFor(c13Intake(), CTX);
  assert.equal(targets.protein_g, 122, "C13 target protein is 122 g");
  // Lunch is the main meal: the stew replaces the omelette there.
  assert.ok(
    mealCodes(meals, 2).includes("MIXED_LEGUMES_STEW"),
    `lunch must carry the stew before the trim, got: ${mealCodes(meals, 2).join(", ")}`,
  );
  assert.ok(
    !mealCodes(meals, 2).includes("EGGS_OMELETTE"),
    "the lunch omelette is replaced by the stew, not trimmed and kept",
  );
  // The day's served protein rises from the base helper value (117.5 g)
  // toward the 122 g target — the trims now scale the stew plate.
  // Measured after the reorder: 119.5 g through this helper chain
  // (production, with the H8 reconciliation after it, is measured by the
  // matrix re-run against the 114.0 g production baseline).
  // B28-F (plate redesign, pin move by design): the lunch rice split now
  // lands on potato (Karim 2026-11-10: rice never splits into pasta),
  // and the potato part carries ~2 g less protein than the pasta part it
  // replaces, so the measured value moves 119.5 -> 117.5 g through this
  // helper chain. The order invariant is unchanged (the stew is still
  // there, the omelette is still gone); only the measured pin moves.
  const served = servedProtein(meals);
  assert.ok(served >= 117, `served protein must rise toward 122 g (B28-F potato split: 117.5 g), got ${served.toFixed(1)} g`);
});

test("B23-01: an animal-protein plate is untouched by the legume pass", () => {
  const intake = c13Intake({ disliked_foods: [] });
  const { meals } = servedMealsFor(intake, CTX);
  const allCodes = meals.flatMap((m) => (m.items || []).map((i) => i.food_code));
  assert.ok(!allCodes.includes("MIXED_LEGUMES_STEW"), "a plate with meat/fish gets no stew");
  assert.ok(
    allCodes.some((c) => /CHICKEN|BEEF|TUNA|SALMON|TILAPIA/.test(c)),
    `the plate must still carry animal protein, got: ${allCodes.join(", ")}`,
  );
});

test("B23-01: gout keeps the stew off the plate", () => {
  const intake = c13Intake({
    medical_conditions: { has_conditions: true, selected: ["gout"] },
  });
  const { meals } = servedMealsFor(intake, CTX);
  const allCodes = meals.flatMap((m) => (m.items || []).map((i) => i.food_code));
  assert.ok(
    !allCodes.includes("MIXED_LEGUMES_STEW"),
    "a gout client never gets the high-purine stew, even with no animal protein",
  );
});

test("B23-01: high cholesterol + vegetarian still gets the stew from the legume pass itself", () => {
  // Documented edge (scope interaction 1): the legume pass has no
  // cholesterol interaction of its own. The cholesterol yolk cap stays in
  // the H8 block AFTER the trims in production, so for a high-cholesterol
  // vegetarian the cap's egg/dairy replacement survives unswapped in that
  // meal — the matrix re-run measures whether any such client exists.
  // This test pins the helper side only: the pass still fires.
  const intake = c13Intake({
    medical_conditions: { has_conditions: true, selected: ["HIGH_CHOLESTEROL"] },
  });
  const { meals } = servedMealsFor(intake, CTX);
  assert.ok(
    mealCodes(meals, 2).includes("MIXED_LEGUMES_STEW"),
    `high-cholesterol vegetarian lunch must still get the stew, got: ${mealCodes(meals, 2).join(", ")}`,
  );
});

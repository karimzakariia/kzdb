import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { getExerciseV2ByCode } from "../src/exercise-catalog-v2/index.js";
import { MASTER_EXERCISE_DICTIONARY } from "../src/exercise-catalog-v2/master-exercise-translations.js";
import { CANONICAL_SWAP_ALIASES } from "../src/exercise-swap-engine/smart-exercise-swap-registry.js";

/**
 * B10-1 (HO-1): a no-equipment home client held the lateral-raise and biceps-curl
 * slots for the coach — the equipment-fallback pool had no bodyweight exercise for
 * either slot, so the mesocycle served HELD_SLOT placeholders with null dose.
 * Two new BODYWEIGHT V2 records fill them (R1 single-leg-glute-bridge precedent):
 * SIDE_LYING_LATERAL_RAISE for SHOULDER_ABDUCTION, SUPINATED_INVERTED_ROW for
 * ELBOW_FLEXION. Engine-only test: no DB, no phone.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));

const planFor = ({ days = 3, env = "home_bodyweight", experience = "BEGINNER", sleepHours = 8, gender = "male", goal = "muscle_gain" } = {}) =>
  buildMasterEngineV2({
    intake: {
      gender, age: "22", height_cm: "175", weight_kg: "78",
      primary_goal: goal, neat_level: "moderate", occupation_type: "DESK_OFFICE",
      dangerous_symptoms: ["NONE"],
      medical_conditions: { has_conditions: false, selected: ["none"] },
      injuries_map: { has_injuries: false, selected_areas: ["none"] },
      religion: "MUSLIM", strict_allergies: ["none"],
      meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
      training_environment: env,
      training_logistics: { days_per_week: days, experience_level: experience },
      recent_training: "ACTIVE",
      cardio: { walkingAbility: "EASY", averageDailySteps: 8000, maxSessionsPerWeek: 2, maxDurationMinutes: 30 },
      sleep_hours: sleepHours,
      sleep_schedule: { pattern: "regular_night", average_hours: sleepHours },
    },
    evaluationContext: { system_time: "2026-09-21T08:00:00.000Z", assessmentDate: "2026-09-21" },
    nutritionFoodCatalog: CATALOG, options: {},
  });

const allExercises = (plan) =>
  plan.training_program.weeks.flatMap((w) => w.sessions.flatMap((s) => s.exercises || []));

const heldSlots = (plan) =>
  allExercises(plan).filter((e) => String(e.exercise_code || "").startsWith("HELD_SLOT"));

const slotsFor = (plan, slotCode) =>
  allExercises(plan).filter((e) => e.slot_code === slotCode);

test("the two bodyweight substitutes exist in the V2 catalog with the right slot and muscle", () => {
  const raise = getExerciseV2ByCode("SIDE_LYING_LATERAL_RAISE");
  assert.ok(raise, "SIDE_LYING_LATERAL_RAISE must be a V2 catalog record");
  assert.equal(raise.slot_code, "SHOULDER_ABDUCTION");
  assert.equal(raise.primary_muscle, "SIDE_DELTS");
  assert.deepEqual(raise.equipment_requirements.map((r) => r.equipment_code), ["BODYWEIGHT"]);

  const row = getExerciseV2ByCode("SUPINATED_INVERTED_ROW");
  assert.ok(row, "SUPINATED_INVERTED_ROW must be a V2 catalog record");
  assert.equal(row.slot_code, "ELBOW_FLEXION");
  assert.equal(row.primary_muscle, "BICEPS");
  assert.deepEqual(row.equipment_requirements.map((r) => r.equipment_code), ["BODYWEIGHT"]);

  assert.ok(MASTER_EXERCISE_DICTIONARY.SIDE_LYING_LATERAL_RAISE, "translation entry for the lateral raise");
  assert.ok(MASTER_EXERCISE_DICTIONARY.SUPINATED_INVERTED_ROW, "translation entry for the supinated row");
  assert.equal(CANONICAL_SWAP_ALIASES.SIDE_LYING_LATERAL_RAISE, "DUMBBELL_LATERAL_RAISE");
  assert.equal(CANONICAL_SWAP_ALIASES.SUPINATED_INVERTED_ROW, "INCLINE_DUMBBELL_CURL");
});

test("a 3-day no-equipment home beginner (C06 shape) fills every held slot", () => {
  const plan = planFor({ days: 3, env: "home_bodyweight", experience: "BEGINNER" });
  assert.deepEqual(heldSlots(plan).map((e) => e.exercise_code), [], "no HELD_SLOT placeholder in any week");

  const raises = slotsFor(plan, "SHOULDER_ABDUCTION");
  assert.ok(raises.length >= 10, `expected 10 lateral-raise slots over 5 weeks, got ${raises.length}`);
  for (const ex of raises) {
    assert.equal(ex.exercise_code, "SIDE_LYING_LATERAL_RAISE");
    assert.ok(ex.sets >= 2, "real sets prescribed");
    assert.equal(ex.target_reps, "12-15");
    assert.ok(ex.rir >= 1, "real RIR prescribed");
    assert.ok(ex.prescription, "a real prescription, not null");
  }

  const curls = slotsFor(plan, "ELBOW_FLEXION");
  assert.ok(curls.length >= 5, `expected 5 curl slots over 5 weeks, got ${curls.length}`);
  for (const ex of curls) {
    assert.equal(ex.exercise_code, "SUPINATED_INVERTED_ROW");
    assert.ok(ex.sets >= 2, "real sets prescribed");
    assert.equal(ex.target_reps, "10-12");
    assert.ok(ex.rir >= 1, "real RIR prescribed");
    assert.ok(ex.prescription, "a real prescription, not null");
  }

  const flags = (plan.intake_decision?.review_flags || []).map((f) => f.code);
  assert.ok(!flags.includes("EQUIPMENT_SLOT_HELD_FOR_REVIEW"), "no equipment-held flag once the slots are filled");
});

test("a 2-day no-equipment home beginner (C15 shape) fills every held slot and keeps only the sleep flag", () => {
  const plan = planFor({ days: 2, env: "home_bodyweight", experience: "BEGINNER", sleepHours: 5, gender: "female", goal: "fat_loss" });
  assert.deepEqual(heldSlots(plan).map((e) => e.exercise_code), [], "no HELD_SLOT placeholder in any week");

  const raises = slotsFor(plan, "SHOULDER_ABDUCTION");
  assert.ok(raises.length >= 5, `expected 5 lateral-raise slots over 5 weeks, got ${raises.length}`);
  assert.ok(raises.every((e) => e.exercise_code === "SIDE_LYING_LATERAL_RAISE"));

  const curls = slotsFor(plan, "ELBOW_FLEXION");
  assert.ok(curls.length >= 5, `expected 5 curl slots over 5 weeks, got ${curls.length}`);
  assert.ok(curls.every((e) => e.exercise_code === "SUPINATED_INVERTED_ROW"));

  const flags = (plan.intake_decision?.review_flags || []).map((f) => f.code);
  assert.ok(!flags.includes("EQUIPMENT_SLOT_HELD_FOR_REVIEW"), "no equipment-held flag once the slots are filled");
  assert.ok(flags.includes("SHORT_SLEEP_REQUIRES_COACH_REVIEW"), "the unrelated sleep flag stays");
});

test("a home client with dumbbells still gets the loaded lateral raise, not the bodyweight substitute", () => {
  const plan = planFor({ days: 3, env: "minimal_equipment", experience: "BEGINNER" });
  assert.deepEqual(heldSlots(plan).map((e) => e.exercise_code), [], "no HELD_SLOT placeholder in any week");

  const raises = slotsFor(plan, "SHOULDER_ABDUCTION");
  assert.ok(raises.length > 0, "shoulder-abduction slots exist");
  assert.ok(raises.every((e) => e.exercise_code === "DUMBBELL_LATERAL_RAISE"), "loaded raise kept when dumbbells are owned");
  assert.ok(!allExercises(plan).some((e) => e.exercise_code === "SIDE_LYING_LATERAL_RAISE"), "bodyweight substitute not used when dumbbells are owned");

  const curls = slotsFor(plan, "ELBOW_FLEXION");
  assert.ok(curls.length > 0, "curl slots exist");
  assert.ok(curls.every((e) => e.exercise_code === "DUMBBELL_HAMMER_CURL" || e.exercise_code === "INCLINE_DUMBBELL_CURL"), "loaded curl kept when dumbbells are owned");
  assert.ok(!allExercises(plan).some((e) => e.exercise_code === "SUPINATED_INVERTED_ROW"), "bodyweight substitute not used when dumbbells are owned");
});

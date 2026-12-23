import test from "node:test";
import assert from "node:assert/strict";

import { updateCustomProgram } from "../src/api/controllers/program.controller.js";
import { User, Program } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

// Pre-launch E2E item 1: the coach edits food grams and exercise sets in
// the editor, saves the draft ("تم حفظ المسودة بنجاح"), refreshes — and
// the grams/sets are back to the pre-edit values, while cardio/steps
// edits survive.
//
// Root cause under test: the editor loads meals from
// nutrition_program.culinary_meals and training from
// training_program.weeks (the canonical v2 objects, carried through the
// editor untouched), but its gram/set edits land only on the flat editor
// views (nutrition.meals / training.weeks). The save stored both copies
// as-is, so on reload the mapper re-derived the editor from the stale
// canonical objects and the edits vanished. Cardio/steps survived only
// because they already had explicit syncs into their canonical objects
// (syncCoachCardioSessionsIntoProgram on the server,
// mirrorEditedStepsIntoProgram in the editor). The fix gives meals and
// training the same save-time sync into the canonical objects.

const CODE_CLIENT = "PRELAUNCH_E1_CLIENT";
const CODE_COACH = "PRELAUNCH_E1_COACH";
const PHONE_CLIENT = "01099003701";
const PHONE_COACH = "01099003702";

function mockRes() {
  const out = { status: 200, body: null };
  const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; return res; } };
  return { res, out };
}

async function cleanupAll() {
  for (const code of [CODE_CLIENT, CODE_COACH]) {
    const user = await User.findOne({ where: { client_code: code } }).catch(() => null);
    if (!user) continue;
    await Program.destroy({ where: { user_id: user.id } }).catch(() => {});
    await user.destroy().catch(() => {});
  }
}

// The stored plan as generation leaves it: canonical culinary meals +
// training_program weeks, with the flat editor views beside them.
function storedProgram() {
  return {
    client: { full_name: "Prelaunch E1 Client", age: 28, height_cm: 178, weight_kg: 92 },
    client_profile: { age: 28, height_cm: 178, weight_kg: 92 },
    nutrition: {
      targets: { calories: 2000, protein: 150, carbs: 200, fats: 60 },
      meals: [
        { id: "m1", name: "فطار", time: "08:30 ص", macros: { calories: 375, protein: 21, carbs: 41, fats: 15 },
          items: [
            { id: "it_0_0", code: "EGGS", name: "بيض", amount: 100, unit: "جم", p: 13, c: 1, f: 11, cal: 155, category: "PROTEIN" },
            { id: "it_0_1", code: "OATS", name: "شوفان", amount: 60, unit: "جم", p: 8, c: 40, f: 4, cal: 220, category: "CARBS" },
          ] },
        { id: "m2", name: "غدا", time: "02:00 م", macros: { calories: 248, protein: 46.5, carbs: 0, fats: 5.4 },
          items: [
            { id: "it_1_0", code: "CHICKEN_BREAST", name: "صدور دجاج", amount: 150, unit: "جم", p: 46.5, c: 0, f: 5.4, cal: 248, category: "PROTEIN" },
          ] },
      ],
    },
    nutrition_program: {
      macro_targets: { calories_kcal: 2000, protein_g: 150, carbohydrate_g: 200, fat_g: 60 },
      culinary_meals: [
        { meal_number: 1, meal_name_ar: "فطار", recipe_title_ar: "فطار بيض وشوفان",
          target_macros: { protein_g: 25, carb_g: 45, fat_g: 15, calories_kcal: 420 },
          actual_macros: { protein_g: 21, carb_g: 41, fat_g: 15, calories_kcal: 375 },
          items: [
            { food_code: "EGGS", name_ar: "بيض", category: "PROTEIN", portion_g: 100, protein_g: 13, carb_g: 1, fat_g: 11, calories_kcal: 155, allergy_flags: ["EGG"], logistics: { prep_minutes: 10 } },
            { food_code: "OATS", name_ar: "شوفان", category: "CARBS", portion_g: 60, protein_g: 8, carb_g: 40, fat_g: 4, calories_kcal: 220, allergy_flags: [], logistics: null },
          ] },
        { meal_number: 2, meal_name_ar: "غدا", recipe_title_ar: "صدور دجاج",
          target_macros: { protein_g: 45, carb_g: 0, fat_g: 6, calories_kcal: 250 },
          actual_macros: { protein_g: 47, carb_g: 0, fat_g: 5, calories_kcal: 248 },
          items: [
            { food_code: "CHICKEN_BREAST", name_ar: "صدور دجاج", category: "PROTEIN", portion_g: 150, protein_g: 46.5, carb_g: 0, fat_g: 5.4, calories_kcal: 248, allergy_flags: [], logistics: null },
          ] },
      ],
    },
    training: {
      split: "FULL_BODY",
      sessions: [
        { id: "sess_1_0", name: "اليوم الأول", target_muscles: "جسم كامل",
          exercises: [
            { id: "BARBELL_BENCH_PRESS", code: "BARBELL_BENCH_PRESS", name_ar: "بنش برس", name_en: "Bench Press", sets: 3, reps: "10 - 12", rir: 2, restSec: 90 },
          ] },
      ],
      weeks: [
        { week_number: 1, phase: "ACCUMULATION", target_rir: 2, sessions: [
          { id: "sess_1_0", name: "اليوم الأول", target_muscles: "جسم كامل",
            exercises: [
              { id: "BARBELL_BENCH_PRESS", code: "BARBELL_BENCH_PRESS", name_ar: "بنش برس", name_en: "Bench Press", sets: 3, reps: "10 - 12", rir: 2, restSec: 90 },
            ] },
        ] },
        { week_number: 2, phase: "ACCUMULATION", target_rir: 2, sessions: [
          { id: "sess_2_0", name: "اليوم الأول", target_muscles: "جسم كامل",
            exercises: [
              { id: "BARBELL_BENCH_PRESS", code: "BARBELL_BENCH_PRESS", name_ar: "بنش برس", name_en: "Bench Press", sets: 4, reps: "10 - 12", rir: 2, restSec: 90 },
            ] },
        ] },
      ],
    },
    training_program: {
      split_code: "FULL_BODY",
      rest_days: [2, 4, 6, 7],
      weeks: [
        { week_number: 1, phase: "ACCUMULATION", target_rir: 2, sessions: [
          { session_id: "sess_1_0", session_name_ar: "اليوم الأول", target_muscles: "جسم كامل",
            exercises: [
              { exercise_code: "BARBELL_BENCH_PRESS", code: "BARBELL_BENCH_PRESS", name_ar: "بنش برس", name_en: "Bench Press",
                primary_muscle: "CHEST", sets: 3, target_sets: 3, reps: "10 - 12", rir: 2, rest_seconds: 90,
                prescription: { sets: 3, target_min: 10, target_max: 12, target_rir: 2, rest_seconds: 90 } },
            ] },
        ] },
        { week_number: 2, phase: "ACCUMULATION", target_rir: 2, sessions: [
          { session_id: "sess_2_0", session_name_ar: "اليوم الأول", target_muscles: "جسم كامل",
            exercises: [
              { exercise_code: "BARBELL_BENCH_PRESS", code: "BARBELL_BENCH_PRESS", name_ar: "بنش برس", name_en: "Bench Press",
                primary_muscle: "CHEST", sets: 4, target_sets: 4, reps: "10 - 12", rir: 2, rest_seconds: 90,
                prescription: { sets: 4, target_min: 10, target_max: 12, target_rir: 2, rest_seconds: 90 } },
            ] },
        ] },
      ],
    },
    cardio: { weekly_sessions: 2, session_duration_min: 30, modality: "مشي مائل", neat_target_steps: 8000, supplements: [] },
  };
}

async function seed() {
  await cleanupAll();
  const client = await User.create({ client_code: CODE_CLIENT, phone_number: PHONE_CLIENT, full_name: "Prelaunch E1 Client", role: "CLIENT", subscription_package: "MAX" });
  const coach = await User.create({ client_code: CODE_COACH, phone_number: PHONE_COACH, full_name: "Prelaunch E1 Coach", role: "COACH" });
  await Program.create({ user_id: client.id, status: "DRAFT", program_data: storedProgram() });
  return { client, coach };
}

test("pre-launch item 1: coach gram + set edits survive a draft save and a reload from the database", async () => {
  const { client, coach } = await seed();
  try {
    // The editor payload after the coach's edits: eggs 100g -> 150g,
    // oats deleted from breakfast, bench week 1 sets 3 -> 5 (reps
    // 10-12 -> 8-10). Exactly like the real editor, the canonical
    // nutrition_program / training_program ride through UNEDITED —
    // only the flat views carry the edits.
    const editorPayload = storedProgram();
    const breakfast = editorPayload.nutrition.meals[0];
    breakfast.items = [
      { ...breakfast.items[0], amount: 150, p: 19.5, c: 1.5, f: 16.5, cal: 233 },
    ];
    breakfast.macros = { calories: 233, protein: 19.5, carbs: 1.5, fats: 16.5 };
    const bench = editorPayload.training.weeks[0].sessions[0].exercises[0];
    bench.sets = 5;
    bench.reps = "8 - 10";
    editorPayload.training.sessions[0].exercises[0].sets = 5;
    editorPayload.training.sessions[0].exercises[0].reps = "8 - 10";

    const save = mockRes();
    await updateCustomProgram(
      { user: { id: coach.id }, body: { client_code: CODE_CLIENT, program_data: editorPayload, publish: false } },
      save.res
    );
    assert.equal(save.out.status, 200, JSON.stringify(save.out.body));

    // Reload from the database, the way a refresh re-reads the plan.
    const reloaded = await Program.findOne({ where: { user_id: client.id }, order: [["id", "DESC"]] });
    const data = reloaded.program_data;

    // The editor mapper re-derives meals from culinary_meals
    // (amount = portion_g), so the edited grams must be THERE.
    const culinaryBreakfast = data.nutrition_program.culinary_meals[0];
    assert.equal(culinaryBreakfast.items.length, 1, "the deleted oats stay deleted after reload");
    assert.equal(culinaryBreakfast.items[0].food_code, "EGGS");
    assert.equal(culinaryBreakfast.items[0].portion_g, 150, "edited grams persist in the canonical plate");
    assert.equal(culinaryBreakfast.items[0].protein_g, 19.5, "edited item macros persist with the grams");
    assert.deepEqual(culinaryBreakfast.items[0].allergy_flags, ["EGG"], "canonical item metadata survives the sync");
    assert.deepEqual(culinaryBreakfast.items[0].logistics, { prep_minutes: 10 }, "logistics survive the sync");
    assert.equal(culinaryBreakfast.actual_macros.protein_g, 19.5, "meal actual macros follow the edited plate");
    assert.equal(data.nutrition_program.culinary_meals[1].items[0].portion_g, 150, "the untouched lunch is unchanged");

    // The editor mapper re-derives training from training_program.weeks
    // (sets = prescription.sets), so the edited sets must be THERE.
    const canonicalBench = data.training_program.weeks[0].sessions[0].exercises[0];
    assert.equal(canonicalBench.prescription.sets, 5, "edited sets persist in the canonical prescription");
    assert.equal(canonicalBench.sets, 5, "the flat sets mirror agrees");
    assert.equal(canonicalBench.prescription.target_min, 8, "edited reps persist (min)");
    assert.equal(canonicalBench.prescription.target_max, 10, "edited reps persist (max)");
    assert.equal(canonicalBench.primary_muscle, "CHEST", "canonical exercise metadata survives the sync");
    assert.equal(data.training_program.weeks[1].sessions[0].exercises[0].prescription.sets, 4, "week 2 keeps its own dose — only the edited week changed");
    assert.deepEqual(data.training_program.rest_days, [2, 4, 6, 7], "rest days survive the save");
  } finally {
    await cleanupAll();
  }
});

test("pre-launch item 1 guard: a macro-calculator save (master_program) never rewrites the plate from the stale flat meals", async () => {
  const { client, coach } = await seed();
  try {
    // The macro calculator posts the stored master object (both keys)
    // with new targets; its flat nutrition.meals copy can be stale
    // against the canonical plate and must not win.
    const master = storedProgram();
    master.nutrition.meals[0].items[0].amount = 999;
    master.nutrition.targets = { calories: 2100, protein: 160, carbs: 210, fats: 62 };

    const save = mockRes();
    await updateCustomProgram(
      { user: { id: coach.id }, body: { client_code: CODE_CLIENT, program_data: master, master_program: master } },
      save.res
    );
    assert.equal(save.out.status, 200, JSON.stringify(save.out.body));

    const reloaded = await Program.findOne({ where: { user_id: client.id }, order: [["id", "DESC"]] });
    assert.equal(
      reloaded.program_data.nutrition_program.culinary_meals[0].items[0].portion_g,
      100,
      "the canonical plate is untouched by a master-object save"
    );
  } finally {
    await cleanupAll();
    await sequelize.close().catch(() => {});
  }
});

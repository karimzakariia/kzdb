import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { collectCoachAlerts } from "../frontend/src/utils/coachAlerts.js";
import { mergeAdaptedPlanIntoProgram } from "../src/api/utils/planMergeEngine.js";

/**
 * Batch 37 item 2 — intermittent fasting, the four remaining gaps:
 * 1. Old plans (fasting intake, ordinary framework) are repaired by a
 *    one-time migration script with a dry-run report — no permanent
 *    patch code in the engine, no calorie/meal changes.
 * 2. Fasting + IBS/PCOS: the condition decides the food composition,
 *    the eating window stays saved as timing info, and a clear
 *    conflict marker reaches the coach alerts / plan data.
 * 3. The eating window shows in the client app and the coach editor
 *    as clear guidance, and the print page reads it from the plan,
 *    not the intake form.
 * 4. The dead manual diet-framework path is removed entirely.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));
const CTX = { system_time: "2026-09-01T08:00:00.000Z", assessmentDate: "2026-09-01" };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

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
const targetsOf = (program) => program.nutrition_program.targets;

// --- 2. Conflict: IBS / PCOS ---------------------------------------------

test("B37-2: fasting + IBS keeps the Low-FODMAP composition, preserves the window, and marks the conflict for the coach", () => {
  const program = build(answers({
    medical_conditions: { has_conditions: true, selected: ["gi_tract"] },
  }));
  const targets = targetsOf(program);
  assert.equal(targets.diet_framework, "LOW_FODMAP", "the condition decides the food composition");
  assert.equal(targets.fasting_window?.protocol, "16_8", "the eating window stays saved as timing info");
  assert.equal(targets.fasting_window?.eating_window_hours, 8);
  assert.ok(targets.fasting_conflict, "a conflict marker must be saved on the plan");
  assert.equal(targets.fasting_conflict.protocol, "16_8");
  assert.equal(targets.fasting_conflict.applied_framework, "LOW_FODMAP");
  assert.equal(targets.fasting_conflict.coach_review_required, true);
  assert.match(targets.fasting_conflict.reason_ar, /القولون/);
  const alerts = collectCoachAlerts(JSON.parse(JSON.stringify(program)));
  assert.ok(alerts.some((a) => a.includes("تعارض") && a.includes("الصيام")), `coach alerts must carry the conflict, got: ${JSON.stringify(alerts)}`);
});

test("B37-2: fasting + PCOS keeps the moderate low-carb composition, preserves the window, and marks the conflict", () => {
  const program = build(answers({
    gender: "female", height_cm: "160", weight_kg: "70",
    medical_conditions: {
      has_conditions: true, selected: ["thyroid"], thyroid: "hypothyroid",
      female_cases: { is_pcos: true, is_lactating: false, is_postpartum: false },
    },
    meal_structure: { meals_count: "3_meals", intermittent_fasting: "14_10" },
  }));
  const targets = targetsOf(program);
  assert.equal(targets.diet_framework, "TARGETED_LOW_CARB", "the condition decides the food composition");
  assert.equal(targets.fasting_window?.protocol, "14_10", "the eating window stays saved as timing info");
  assert.equal(targets.fasting_window?.eating_window_hours, 10);
  assert.ok(targets.fasting_conflict, "a conflict marker must be saved on the plan");
  assert.equal(targets.fasting_conflict.applied_framework, "TARGETED_LOW_CARB");
  assert.match(targets.fasting_conflict.reason_ar, /تكيس/);
  const alerts = collectCoachAlerts(JSON.parse(JSON.stringify(program)));
  assert.ok(alerts.some((a) => a.includes("تعارض") && a.includes("الصيام")), `coach alerts must carry the conflict, got: ${JSON.stringify(alerts)}`);
});

test("B37-2: a healthy fasting client has no conflict marker", () => {
  const targets = targetsOf(build(answers()));
  assert.equal(targets.diet_framework, "INTERMITTENT_FASTING");
  assert.equal(targets.fasting_window?.protocol, "16_8");
  assert.equal(targets.fasting_conflict ?? null, null);
});

// --- Healthy fasting survives edit/save (check-in merge) ------------------

test("B37-2: a healthy fasting plan keeps its framework and window through a check-in adaptation merge", () => {
  const program = build(answers());
  const merged = mergeAdaptedPlanIntoProgram(JSON.parse(JSON.stringify(program)), { suggested_calorie_delta: -100 });
  assert.equal(merged.nutrition_program.targets.diet_framework, "INTERMITTENT_FASTING");
  assert.equal(merged.nutrition_program.targets.fasting_window?.protocol, "16_8");
  assert.equal(merged.nutrition_program.targets.fasting_window?.eating_window_hours, 8);
});

// --- 1. One-time migration script ------------------------------------------

const SCRIPT = "scripts/maintenance/restore-fasting-framework.mjs";

function oldOrdinaryPlan() {
  return {
    nutrition_program: {
      targets: {
        diet_framework: "BALANCED_HIGH_PROTEIN",
        fasting_window: null,
        target_calories_kcal: 2100, protein_g: 180, carbohydrate_g: 200, fat_g: 62,
      },
      culinary_meals: [{ meal_number: 1, items: [{ food_code: "EGG", portion_g: 100 }] }],
    },
  };
}

test("B37-2: the migration dry-run reports the old fasting plan and changes nothing", async () => {
  const mod = await import(`../${SCRIPT}`);
  const rows = [{ id: 1, user_id: 10, answers: answers(), program_data: oldOrdinaryPlan() }];
  const before = JSON.stringify(rows[0].program_data);
  let saves = 0;
  const report = await mod.runFastingRestore({ rows, dryRun: true, save: async () => { saves += 1; } });
  assert.equal(saves, 0, "dry-run must not save");
  assert.equal(JSON.stringify(rows[0].program_data), before, "dry-run must not mutate the plan");
  assert.equal(report.dry_run, true);
  assert.equal(report.restored.length, 1);
  assert.equal(report.restored[0].protocol, "16_8");
});

test("B37-2: the migration restores only the framework and window — calories and meals untouched", async () => {
  const mod = await import(`../${SCRIPT}`);
  const plan = oldOrdinaryPlan();
  const mealsBefore = JSON.stringify(plan.nutrition_program.culinary_meals);
  const rows = [{ id: 1, user_id: 10, answers: answers(), program_data: plan }];
  const saved = [];
  const report = await mod.runFastingRestore({ rows, dryRun: false, save: async (row, data) => saved.push({ row, data }) });
  assert.equal(report.restored.length, 1);
  assert.equal(saved.length, 1);
  const targets = saved[0].data.nutrition_program.targets;
  assert.equal(targets.diet_framework, "INTERMITTENT_FASTING");
  assert.equal(targets.fasting_window?.protocol, "16_8");
  assert.equal(targets.fasting_window?.eating_window_hours, 8);
  assert.equal(targets.target_calories_kcal, 2100, "calories unchanged");
  assert.equal(targets.protein_g, 180);
  assert.equal(targets.carbohydrate_g, 200);
  assert.equal(targets.fat_g, 62);
  assert.equal(JSON.stringify(saved[0].data.nutrition_program.culinary_meals), mealsBefore, "meals unchanged");
});

test("B37-2: the migration skips non-fasting intakes, already-fasting plans, and clinical-framework plans", async () => {
  const mod = await import(`../${SCRIPT}`);
  const clinical = oldOrdinaryPlan();
  clinical.nutrition_program.targets.diet_framework = "LOW_FODMAP";
  const already = oldOrdinaryPlan();
  already.nutrition_program.targets.diet_framework = "INTERMITTENT_FASTING";
  const rows = [
    { id: 1, user_id: 10, answers: answers({ meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" } }), program_data: oldOrdinaryPlan() },
    { id: 2, user_id: 11, answers: answers(), program_data: already },
    { id: 3, user_id: 12, answers: answers(), program_data: clinical },
  ];
  let saves = 0;
  const report = await mod.runFastingRestore({ rows, dryRun: false, save: async () => { saves += 1; } });
  assert.equal(saves, 0);
  assert.equal(report.restored.length, 0);
  assert.equal(report.skipped.length, 3);
});

// --- 3. Window display: client response, client app, editor, print --------

test("B37-2: the client plan response carries the eating window from the stored plan (reader and preview)", () => {
  const src = read("src/api/controllers/program.controller.js");
  const occurrences = src.match(/eating_window:/g) || [];
  assert.ok(occurrences.length >= 2, `client_view must carry eating_window in reader and preview, found ${occurrences.length}`);
  assert.match(src, /readPlanEatingWindow\(program\.program_data\)/);
  assert.match(src, /readPlanEatingWindow\(masterProgram\)/);
});

test("B37-2: the client app shows the eating window as clear guidance in the meals tab", () => {
  const hook = read("frontend/src/pages/ClientInteractiveApp/hooks/useClientInteractiveData.js");
  assert.match(hook, /eating_window/, "the hook must read the window from the plan response");
  const app = read("frontend/src/pages/ClientInteractiveApp.jsx");
  assert.match(app, /eatingWindow=\{eatingWindow\}/);
  const meals = read("frontend/src/pages/ClientInteractiveApp/components/MealsTab.jsx");
  assert.match(meals, /eatingWindow/, "the meals tab must render the window");
  assert.match(meals, /نافذة الأكل/, "the window is labelled for the client");
  assert.match(meals, /استرشادية/, "the window is guidance, not a binding rule");
});

test("B37-2: the coach editor shows the framework and eating window from the plan", () => {
  const hook = read("frontend/src/pages/CoachEditor/hooks/useCoachEditorData.js");
  assert.match(hook, /diet_framework:/, "the editor mapping must carry the framework");
  assert.match(hook, /fasting_window:/, "the editor mapping must carry the window");
  const tab = read("frontend/src/features/coach/components/CoachEditorNutritionTab.jsx");
  assert.match(tab, /fasting_window/, "the nutrition tab must render the window");
  assert.match(tab, /نافذة الأكل/);
});

test("B37-2: the print page reads the intermittent-fasting window from the plan, not the intake form", () => {
  const print = read("frontend/src/pages/ProgramPdfView.jsx");
  assert.match(print, /readPlanFastingWindow/, "print must resolve the window from the stored plan");
  assert.doesNotMatch(print, /fastingProfile\.isIntermittent/, "print must not take intermittent fasting from the intake profile");
});

// --- 4. Dead manual path removed -------------------------------------------

test("B37-2: the dead manual diet-framework path is gone from the engine", () => {
  const engine = read("src/master-engine-v2/build-master-engine-v2.js");
  assert.doesNotMatch(engine, /rawDietChoice/, "no manual-choice reader may remain");
  assert.doesNotMatch(engine, /nutrition\.dietFramework/, "the adapter never carries a manual choice; the reader was dead");
  assert.doesNotMatch(engine, /effectiveRaw\?\.dietFramework/);
});

test("B37-2: a manual dietFramework in the raw intake no longer overrides the resolved framework", () => {
  const intake = answers({
    meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
    nutrition: { dietFramework: "KETOGENIC" },
  });
  const targets = targetsOf(build(intake));
  assert.notEqual(targets.diet_framework, "KETOGENIC");
});

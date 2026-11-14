import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { resolveClientCardioSummary } from "../src/api/controllers/client.controller.js";
import {
  resolvePlanStepsTarget,
  mirrorEditedStepsIntoProgram,
} from "../frontend/src/utils/planStepsTarget.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));

// The trial persona: man, 28y, 92 kg, 178 cm, fat loss + shape, gym 3x/week
// intermediate, ~8000 steps/day (same intake as batch26b-cardio-derivation).
const PERSONA_INTAKE = {
  gender: "male", age: "28", height_cm: "178", weight_kg: "92",
  circumferences: { neck_cm: "38", waist_cm: "100", hips_cm: "102" },
  primary_goal: "recomposition", neat_level: "moderate", occupation_type: "DESK_OFFICE", dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: ["none"] }, injuries_map: { has_injuries: false, selected_areas: ["none"] },
  religion: "MUSLIM", strict_allergies: ["none"], meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
  training_environment: "commercial_gym", training_logistics: { days_per_week: 3, experience_level: "intermediate" }, recent_training: "ACTIVE",
  cardio: { walkingAbility: "EASY", averageDailySteps: 8000 },
};

function enginePlan() {
  return JSON.parse(JSON.stringify(buildMasterEngineV2({
    intake: PERSONA_INTAKE,
    evaluationContext: { system_time: "2026-10-01T08:00:00.000Z", assessmentDate: "2026-10-01" },
    nutritionFoodCatalog: CATALOG,
    options: {},
  })));
}

test("B31-P8: the engine plan's own step target is 8000 for the trial persona", () => {
  const plan = enginePlan();
  assert.equal(plan.cardio_program.prescription.daily_step_target, 8000);
});

test("B31-P8: editor, board and PDF all resolve the same 8000 from the engine plan", () => {
  const plan = enginePlan();
  // Editor shape: the master program (prescription) + the flat cardio view.
  const editorSteps = resolvePlanStepsTarget({
    prescription: plan.cardio_program?.prescription,
    flat: plan.cardio || {},
  });
  // Board shape: the served client_view.cardio + the master prescription.
  const servedCardio = { daily_steps_target: plan.cardio_program?.prescription?.daily_step_target };
  const boardSteps = resolvePlanStepsTarget({
    served: servedCardio,
    prescription: plan.cardio_program?.prescription,
  });
  // PDF shape: served client_view.cardio + master prescription + flat cardio.
  const pdfSteps = resolvePlanStepsTarget({
    served: servedCardio,
    prescription: plan.cardio_program?.prescription,
    flat: plan.cardio || {},
  });
  assert.equal(editorSteps, 8000, "editor shows the plan's own 8000, not the invented 8500");
  assert.equal(boardSteps, 8000, "client board shows 8000");
  assert.equal(pdfSteps, 8000, "PDF shows the single number 8000, not the 8000-10000 band");
  assert.equal(editorSteps, boardSteps, "editor == board");
  assert.equal(boardSteps, pdfSteps, "board == PDF");
  // The backend summary agrees (same field, same priority).
  assert.equal(resolveClientCardioSummary(plan).stepsTarget, 8000);
});

test("B31-P8: an editor-saved plan still resolves 8000, not the stale flat 8500", () => {
  const plan = enginePlan();
  // What update-custom stores after the coach opens and saves the plan:
  // the v2 prescription plus the editor's flat cardio (the old editor
  // fallback baked 8500 into stored plans).
  const saved = { ...plan, cardio: { weekly_sessions: 3, neat_target_steps: 8500 } };
  assert.equal(resolveClientCardioSummary(saved).stepsTarget, 8000);
  assert.equal(resolvePlanStepsTarget({
    prescription: saved.cardio_program?.prescription,
    flat: saved.cardio,
  }), 8000);
  assert.equal(resolvePlanStepsTarget({
    served: { daily_steps_target: 8000, neat_target: { range_display: "8,000 - 10,000 خطوة/اليوم" } },
    prescription: saved.cardio_program?.prescription,
    flat: saved.cardio,
  }), 8000);
});

test("B31-P8: a coach edit in the editor survives the save into the canonical field", () => {
  const plan = enginePlan();
  // The editor's program object: flat cardio view + untouched master objects.
  const editorProgram = {
    ...plan,
    cardio: { ...(plan.cardio || {}), neat_target_steps: 9000 },
  };
  const saved = mirrorEditedStepsIntoProgram(editorProgram);
  assert.equal(saved.cardio_program.prescription.daily_step_target, 9000);
  assert.equal(saved.cardio.neat_target_steps, 9000);
  // Every view then shows the edited 9000.
  assert.equal(resolvePlanStepsTarget({ prescription: saved.cardio_program?.prescription, flat: saved.cardio }), 9000);
  assert.equal(resolveClientCardioSummary(saved).stepsTarget, 9000);
});

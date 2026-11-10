import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { resolveClientCardioSummary } from "../src/api/controllers/client.controller.js";
import { resolveCardioSessionsLabel } from "../frontend/src/utils/clientCardioLabel.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));

const PERSONA_INTAKE = {
  gender: "male", age: "28", height_cm: "178", weight_kg: "92",
  circumferences: { neck_cm: "38", waist_cm: "100", hips_cm: "102" },
  // The real trial client is recomp (fat loss + shape): the engine then
  // prescribes NO_ADDITIONAL_CARDIO (0 sessions, steps do the work). A
  // plain fat_loss goal prescribes 2 LISS sessions instead.
  primary_goal: "recomposition", neat_level: "moderate", occupation_type: "DESK_OFFICE", dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: ["none"] }, injuries_map: { has_injuries: false, selected_areas: ["none"] },
  religion: "MUSLIM", strict_allergies: ["none"], meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
  training_environment: "commercial_gym", training_logistics: { days_per_week: 3, experience_level: "intermediate" }, recent_training: "ACTIVE",
  // The real trial client reports ~8000 steps/day in the intake; without
  // it the engine falls back to its 5000 minimum (by design — unknown
  // steps take the minimum, never an invented number).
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

test("B26-B K9: the engine plan prescribes 0 cardio sessions but a real step target", () => {
  const plan = enginePlan();
  assert.equal(plan.cardio_program.prescription.recommended_sessions, 0);
  assert.equal(plan.cardio_program.prescription.daily_step_target, 8000);
  const sum = resolveClientCardioSummary(plan);
  assert.equal(sum.sessions, 0, "the engine really prescribes no sessions");
  assert.equal(sum.stepsTarget, 8000);
  assert.equal(sum.strategy, "NO_ADDITIONAL_CARDIO");
  assert.equal(sum.hasPlan, true);
});

test("B26-B K9: an editor-saved plan shows the flat 3 sessions, not 0 — a 0 never blocks a positive value", () => {
  const plan = enginePlan();
  // What update-custom stores after the coach opens and saves the plan:
  // the v2 cardio_program (prescription 0 sessions) plus the editor's flat cardio.
  const saved = { ...plan, cardio: { weekly_sessions: 3, neat_target_steps: 8500 } };
  const sum = resolveClientCardioSummary(saved);
  assert.equal(sum.sessions, 3, "flat weekly_sessions 3 wins over the engine's 0");
  assert.equal(sum.stepsTarget, 8000, "the prescription step target wins over the flat 8500");
});

test("B26-B K9: a prescription with real sessions wins over the flat cardio", () => {
  const sum = resolveClientCardioSummary({
    cardio_program: { prescription: { recommended_sessions: 2, daily_step_target: 9000 }, plan_specification: { strategy: "LISS" } },
    cardio: { weekly_sessions: 3, neat_target_steps: 8500 },
  });
  assert.equal(sum.sessions, 2);
  assert.equal(sum.stepsTarget, 9000);
  const fromSchedule = resolveClientCardioSummary({
    cardio_program: { weekly_schedule: { sessions: [{}, {}, {}] }, prescription: { recommended_sessions: 0 } },
    cardio: { weekly_sessions: 0 },
  });
  assert.equal(fromSchedule.sessions, 3, "a 3-session weekly schedule is a real prescription");
});

test("B26-B K9: no plan at all keeps the old 3-session default", () => {
  const sum = resolveClientCardioSummary(null);
  assert.equal(sum.sessions, 3);
  assert.equal(sum.stepsTarget, null);
  assert.equal(sum.hasPlan, false);
});

test("B26-B K9: the customers list never says 'مُعلق' about cardio", () => {
  assert.equal(resolveCardioSessionsLabel({ sessions: 3, stepsTarget: 8000, strategy: "NO_ADDITIONAL_CARDIO", hasPlan: true }), "3 جلسات / أسبوع");
  assert.equal(resolveCardioSessionsLabel({ sessions: 0, stepsTarget: 8000, strategy: "NO_ADDITIONAL_CARDIO", hasPlan: true }), "خطوات فقط");
  assert.equal(resolveCardioSessionsLabel({ sessions: 0, stepsTarget: null, strategy: "STEPS_ONLY", hasPlan: true }), "خطوات فقط");
  assert.equal(resolveCardioSessionsLabel({ sessions: 0, stepsTarget: null, strategy: null, hasPlan: true }), "بدون كارديو");
  assert.equal(resolveCardioSessionsLabel({ sessions: 0, stepsTarget: null, strategy: null, hasPlan: false }), "لم يحدد بعد");
  for (const label of [
    resolveCardioSessionsLabel({ sessions: 0, stepsTarget: 8000, strategy: "NO_ADDITIONAL_CARDIO", hasPlan: true }),
    resolveCardioSessionsLabel({ sessions: 0, stepsTarget: null, strategy: null, hasPlan: true }),
    resolveCardioSessionsLabel({ sessions: 0, stepsTarget: null, strategy: null, hasPlan: false }),
  ]) {
    assert.doesNotMatch(label, /مُعلق/, "no pending label anywhere");
  }
});

test("B26-B K9: the customers list and the drawer share the label helper", () => {
  const customers = fs.readFileSync(path.join(ROOT, "frontend/src/pages/Customers.jsx"), "utf8");
  const drawer = fs.readFileSync(path.join(ROOT, "frontend/src/components/customers/ClientSlideOverDrawer.jsx"), "utf8");
  assert.ok(!customers.includes("مُعلق"), "Customers.jsx must not contain the pending cardio label");
  assert.ok(!drawer.includes("مُعلق"), "ClientSlideOverDrawer.jsx must not contain the pending cardio label");
  assert.ok(customers.includes("resolveCardioSessionsLabel"), "Customers.jsx uses the shared label");
  assert.ok(drawer.includes("resolveCardioSessionsLabel"), "the drawer uses the shared label");
});

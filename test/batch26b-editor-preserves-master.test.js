import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { resolveSessionDayInfo } from "../frontend/src/pages/ClientInteractiveApp/utils/sessionDayInfo.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));

const HOOK = path.join(ROOT, "frontend/src/pages/CoachEditor/hooks/useCoachEditorData.js");

// The 28y / 178cm / 92kg trial persona (3 gym days, 8000 steps/day).
const PERSONA_INTAKE = {
  gender: "male", age: "28", height_cm: "178", weight_kg: "92",
  circumferences: { neck_cm: "38", waist_cm: "100", hips_cm: "102" },
  primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE", dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: ["none"] }, injuries_map: { has_injuries: false, selected_areas: ["none"] },
  religion: "MUSLIM", strict_allergies: ["none"], meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
  training_environment: "commercial_gym", training_logistics: { days_per_week: 3, experience_level: "intermediate" }, recent_training: "ACTIVE",
};

function enginePlan() {
  return JSON.parse(JSON.stringify(buildMasterEngineV2({
    intake: PERSONA_INTAKE,
    evaluationContext: { system_time: "2026-10-01T08:00:00.000Z", assessmentDate: "2026-10-01" },
    nutritionFoodCatalog: CATALOG,
    options: {},
  })));
}

test("B26-B shared root cause: the engine plan carries rest days and a cardio prescription for the editor to keep", () => {
  const plan = enginePlan();
  // 3 training days -> the complement is the rest pattern (C11's input).
  assert.ok(Array.isArray(plan.training_program.rest_days), "training_program.rest_days");
  assert.equal(plan.training_program.rest_days.length, 4);
  assert.equal(plan.training_program.schedule_mode, "FIXED_DAYS");
  assert.equal(plan.training_program.split_code, "FULL_BODY");
  // The v2 cardio prescription the customers list and the client card read (K9/C12's input).
  assert.equal(typeof plan.cardio_program.prescription.daily_step_target, "number");
  assert.ok(plan.cardio_program.prescription.daily_step_target > 0);
  assert.equal(typeof plan.cardio_program.plan_specification.strategy, "string");
});

test("B26-B: the editor mapper returns the master v2 objects, so a coach save cannot drop them", () => {
  const src = fs.readFileSync(HOOK, "utf8");
  // The mapper's return object must carry the three master programs through
  // (the editor's flat training/cardio/nutrition views are built from them,
  // and the sync handlers already merge edits back into them when present).
  for (const key of ["training_program", "cardio_program", "nutrition_program"]) {
    assert.ok(
      new RegExp(`\\b${key}:\\s*master\\.${key}\\b`).test(src),
      `mapMasterToEditor must return ${key}: master.${key}`
    );
  }
  // The save still sends the whole editor program object (the passthrough
  // rides inside program_data to update-custom, which stores it wholesale).
  // B31-P8: the payload spreads the program through
  // mirrorEditedStepsIntoProgram, which returns the same object when there
  // is nothing to mirror and otherwise a shallow copy — the master v2
  // objects still ride through untouched, and a coach's edited flat steps
  // land in prescription.daily_step_target (the plan's single steps truth)
  // instead of living only in the editor.
  assert.ok(src.includes("program_data: { ...mirrorEditedStepsIntoProgram(program), coach_notes: coachNotes }"), "save sends the editor program object as program_data");
  // The sync handlers already preserve the passthrough when it is present.
  assert.ok(src.includes("if (prev.training_program)"), "training sync keeps prev.training_program");
});

test("B26-B: with the rest pattern present, a rest day shows the rest card, never a repeated session (C11)", () => {
  const plan = enginePlan();
  const sessions = plan.training_program.weeks[0].sessions;
  assert.equal(sessions.length, 3);
  // Saturday-first buttons: 1 Sat, 2 Sun, 3 Mon, 4 Tue, 5 Wed, 6 Thu, 7 Fri.
  // The plan trains Mon/Wed/Fri, so Tue(4)/Thu(6)/Sat(1)/Sun(2) are rest.
  for (const day of [1, 2, 4, 6]) {
    const info = resolveSessionDayInfo({ sessions, restDays: plan.training_program.rest_days, selectedDay: day });
    assert.equal(info.isRestDay, true, `day ${day} must be a rest day`);
    assert.equal(info.sessionIndex, null);
  }
  for (const day of [3, 5, 7]) {
    const info = resolveSessionDayInfo({ sessions, restDays: plan.training_program.rest_days, selectedDay: day });
    assert.equal(info.isRestDay, false, `day ${day} must train`);
    assert.notEqual(info.sessionIndex, null, `day ${day} must show a session`);
    // The modulo map itself is pinned elsewhere (day 7 repeats session 1);
    // this test only pins that rest days never show a session.
  }
  // Only 3 training days exist: no day may show a 4th/5th/6th "session".
  const infos = [1, 2, 3, 4, 5, 6, 7].map((d) => resolveSessionDayInfo({ sessions, restDays: plan.training_program.rest_days, selectedDay: d }));
  assert.equal(infos.filter((i) => !i.isRestDay).length, 3, "exactly 3 training days in the week");
});

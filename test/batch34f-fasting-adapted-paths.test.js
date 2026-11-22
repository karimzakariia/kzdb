import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";
import { auditIntakeClinicalAndBiomechanicalSafety } from "../frontend/src/utils/intakePreflightEngine.js";

/**
 * B34-F: the fasting protocol must survive adaptation.
 *
 * The engine reads the intermittent-fasting protocol from the raw form
 * answers (meal_structure.intermittent_fasting) — a field the canonical
 * contract never carried. Every published path (generateProgram,
 * preview, generateAndSaveProgram, generateDraftFromIntake) hands the
 * engine the ADAPTED intake, so the protocol vanished there: a 14/10
 * fasting client got INTERMITTENT_FASTING only when the engine was fed
 * the raw answers, and BALANCED_HIGH_PROTEIN with no fasting window on
 * every adapted path, including the published plan (probe-confirmed
 * 2026-11-14). Fix: the adapter carries the protocol into the canonical
 * nutrition (nutrition.intermittentFasting), and the engine's protocol
 * reader consults that carry when the raw field is absent.
 *
 * Also in this batch: the intake preflight's invented 75 kg weight
 * fallback is gone — a missing weight stays unknown and the audit no
 * longer reports a fictional client as ready for a draft.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));
const CTX = { system_time: "2026-09-01T08:00:00.000Z", assessmentDate: "2026-09-01" };

const FASTING_ANSWERS = {
  gender: "male", age: "30", height_cm: "176", weight_kg: "85",
  circumferences: { neck_cm: "40", waist_cm: "94", hips_cm: "100" },
  primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE",
  dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: ["none"] },
  injuries_map: { has_injuries: false, selected_areas: ["none"] },
  religion: "MUSLIM", strict_allergies: ["none"],
  meal_structure: { meals_count: "3_meals", intermittent_fasting: "14_10" },
  average_daily_steps: "6000_9000",
  training_environment: "commercial_gym",
  training_logistics: { days_per_week: 3, experience_level: "intermediate" },
  recent_training: "ACTIVE",
};

function frameworkOf(program) {
  return program.nutrition_program?.targets?.diet_framework
    || program.nutrition_program?.diet_framework
    || program.diet_framework;
}

function fastingWindowOf(program) {
  return program.nutrition_program?.targets?.fasting_window
    || program.nutrition_program?.fasting_window
    || null;
}

test("B34-F: a 14/10 fasting client keeps INTERMITTENT_FASTING on the adapted (published) path", () => {
  const canonical = adaptIntakePayloadToCanonicalEngine(FASTING_ANSWERS);
  assert.equal(canonical.nutrition?.intermittentFasting, "14_10", "the adapter must carry the fasting protocol into the canonical nutrition");
  const program = buildMasterEngineV2({ intake: canonical, evaluationContext: CTX, nutritionFoodCatalog: CATALOG, options: {} });
  assert.equal(frameworkOf(program), "INTERMITTENT_FASTING");
  const win = fastingWindowOf(program);
  assert.ok(win, "the adapted plan must carry a fasting window");
  assert.equal(win.protocol, "14_10");
  assert.equal(win.fasting_hours, 14);
  assert.equal(win.eating_window_hours, 10);
});

test("B34-F: the raw path still yields the same fasting plan (parity)", () => {
  const program = buildMasterEngineV2({ intake: FASTING_ANSWERS, evaluationContext: CTX, nutritionFoodCatalog: CATALOG, options: {} });
  assert.equal(frameworkOf(program), "INTERMITTENT_FASTING");
  assert.equal(fastingWindowOf(program)?.protocol, "14_10");
});

test("B34-F: the intake preflight invents no 75 kg weight for a weightless intake", () => {
  const weightless = { ...FASTING_ANSWERS };
  delete weightless.weight_kg;
  const audit = auditIntakeClinicalAndBiomechanicalSafety({ answers: weightless });
  assert.equal(audit.biometrics.weight_kg, 0);
  assert.equal(audit.biometrics.bmi, null);
  assert.equal(audit.is_ready_for_draft, false);
  const weighed = auditIntakeClinicalAndBiomechanicalSafety({ answers: FASTING_ANSWERS });
  assert.equal(weighed.biometrics.weight_kg, 85);
  assert.equal(weighed.is_ready_for_draft, true);
});

test("B34-F: a non-fasting client on the adapted path is not put on a fasting framework", () => {
  const answers = { ...FASTING_ANSWERS, meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" } };
  const canonical = adaptIntakePayloadToCanonicalEngine(answers);
  assert.ok(!canonical.nutrition?.intermittentFasting, "no protocol may be invented for a non-fasting client");
  const program = buildMasterEngineV2({ intake: canonical, evaluationContext: CTX, nutritionFoodCatalog: CATALOG, options: {} });
  assert.notEqual(frameworkOf(program), "INTERMITTENT_FASTING");
  assert.equal(fastingWindowOf(program), null);
});

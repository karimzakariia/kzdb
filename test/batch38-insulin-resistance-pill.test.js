import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";
import { evaluateIntake } from "../src/intake-decision-engine/index.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { deriveClinicalConstraints } from "../src/api/controllers/program.controller.js";
import { collectCoachAlerts } from "../frontend/src/utils/coachAlerts.js";
import { pcosProtocolCard } from "../frontend/src/features/coach/components/pcosProtocol.js";
import { MEDICAL_CONDITION_OPTIONS } from "../frontend/src/pages/FullIntakeForm.constants.js";
import { auditIntakeClinicalAndBiomechanicalSafety } from "../frontend/src/utils/intakePreflightEngine.js";

/**
 * B38 item 1 (Karim, 2026-12-17): the intake form's combined
 * "سكري / مقاومة أنسولين" pill is split. Diabetes and insulin
 * resistance are separate pills; insulin resistance on its own reaches
 * the engine as its own condition and raises the B37 coach-review flag,
 * card and alerts. An old saved intake carrying the combined pill's
 * value ("diabetes") is ambiguous, so it keeps being read exactly as
 * before the split — as diabetes, with no insulin resistance invented
 * and no silent change to an existing client's plan.
 *
 * Insulin resistance on its own is not diabetes: the shared handling is
 * the decided one (moderate low-carb framework, 30% carb cap, high-GI
 * exclusion), while the diabetes hypoglycemia protocol (rescue carbs,
 * glucose checks) must not fire for it alone.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));
const SETTINGS = JSON.parse(fs.readFileSync(path.join(ROOT, "data/settings/intake_questions.json"), "utf8"));
const CTX = Object.freeze({ system_time: "2026-09-21T08:00:00.000Z", assessmentDate: "2026-09-21" });
const FLAG_CODE = "PCOS_OR_INSULIN_RESISTANCE_REQUIRES_COACH_REVIEW";

const formAnswers = ({ selected = [], usesInsulin = false } = {}) => ({
  gender: "female", age: "33", height_cm: "160", weight_kg: "82",
  circumferences: { neck_cm: "36", waist_cm: "92", hips_cm: "112" },
  primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE",
  dangerous_symptoms: ["NONE"],
  medical_conditions: {
    has_conditions: selected.length > 0,
    selected,
    diabetes: { type: "", uses_insulin: usesInsulin },
    female_cases: { is_pcos: false, is_lactating: false, is_postpartum: false, answered: true },
  },
  injuries_map: { has_injuries: false, selected_areas: ["none"] },
  religion: "MUSLIM", strict_allergies: ["none"],
  meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
  training_environment: "home_gym",
  training_logistics: { days_per_week: 4, experience_level: "intermediate" },
  recent_training: "ACTIVE",
  cardio: { walkingAbility: "EASY" },
});

const codes = (answers) =>
  adaptIntakePayloadToCanonicalEngine(structuredClone(answers)).medical.conditions.map((c) => c.conditionCode);
const decide = (answers) =>
  evaluateIntake(adaptIntakePayloadToCanonicalEngine(structuredClone(answers)), { assessmentDate: "2026-09-21" });
const build = (answers) =>
  buildMasterEngineV2({ intake: structuredClone(answers), evaluationContext: CTX, nutritionFoodCatalog: CATALOG, options: {} });
const guardrailsOf = (program) => program.nutrition_program?.targets?.clinical_guardrails || {};

test("B38-1: the form offers diabetes and insulin resistance as separate pills", () => {
  const byKey = new Map(MEDICAL_CONDITION_OPTIONS.map((o) => [o.key, o.label]));
  assert.equal(byKey.get("diabetes"), "سكري", "the diabetes pill no longer claims insulin resistance");
  assert.equal(byKey.get("insulin_resistance"), "مقاومة أنسولين", "insulin resistance is its own pill");
  assert.equal(MEDICAL_CONDITION_OPTIONS.length, 17, "17 condition pills after the split");

  const question = SETTINGS.find((item) => item.id === "medical_conditions");
  const settingsByValue = new Map((question.options || []).map((o) => [o.value, o.label]));
  assert.equal(settingsByValue.get("diabetes"), "سكري", "the settings list carries the split diabetes label");
  assert.equal(settingsByValue.get("insulin_resistance"), "مقاومة أنسولين", "the settings list carries the new pill");
});

test("B38-1: insulin resistance alone reaches the engine as its own condition, with flag, card and alert", () => {
  const answers = formAnswers({ selected: ["insulin_resistance"] });
  assert.deepEqual(codes(answers), ["INSULIN_RESISTANCE"], "no diabetes is invented for insulin resistance");

  const decision = decide(answers);
  assert.equal(decision.review_flags.filter((f) => f.code === FLAG_CODE && f.level === "COACH").length, 1);
  assert.equal(decision.plan_status, "COACH_REVIEW_REQUIRED");
  assert.ok(!decision.review_flags.some((f) => f.level === "MEDICAL" || f.level === "BLOCKING"));

  const program = build(answers);
  const guardrails = guardrailsOf(program);
  assert.equal(guardrails.has_insulin_resistance, true);
  assert.equal(guardrails.has_pcos, false);
  assert.equal(guardrails.pcos_or_ir_review_required, true);
  assert.match(guardrails.pcos_guidance_ar || "", /مقاومة الإنسولين/);
  assert.equal(program.nutrition_program.targets.diet_framework, "TARGETED_LOW_CARB");
  assert.ok(collectCoachAlerts(JSON.parse(JSON.stringify(program))).some((a) => /مقاومة الإنسولين/.test(a)));
  const card = pcosProtocolCard(JSON.parse(JSON.stringify(program)));
  assert.ok(card, "the editor card shows for insulin resistance alone");
  assert.match(card.titleAr, /مقاومة الإنسولين/);
  assert.deepEqual(program.client_profile.conditions, ["insulin_resistance"]);

  // Not diabetes: no hypoglycemia protocol, no rescue carbs, no
  // medical-coordination notice for insulin resistance on its own.
  assert.equal(guardrails.hypoglycemia_guard_active, false, "the diabetes hypoglycemia guard stays off");
  assert.equal(guardrails.hypoglycemia_risk, "NONE");
  assert.equal(guardrails.hypoglycemia_rescue_carbs_grams, null);
  assert.equal(guardrails.hypoglycemia_guidance_ar, null);
  assert.equal(program.hypoglycemia_guard, null);
  assert.equal(guardrails.diabetes_type, "INSULIN_RESISTANCE");
  assert.equal(guardrails.medical_coordination_required, false);

  const constraints = deriveClinicalConstraints(answers);
  assert.equal(constraints.is_diabetic, false, "the swap constraints do not call her diabetic");
  assert.equal(constraints.is_insulin_resistant, true, "the swap constraints carry insulin resistance itself");
});

test("B38-1: diabetes alone raises no PCOS / insulin-resistance flag, card or alert", () => {
  const answers = formAnswers({ selected: ["diabetes"] });
  assert.deepEqual(codes(answers), ["DIABETES"]);

  const decision = decide(answers);
  assert.ok(!decision.review_flags.some((f) => f.code === FLAG_CODE), "diabetes alone is not the B37 flag");
  assert.equal(decision.plan_status, "READY_FOR_DRAFT");

  const program = build(answers);
  const guardrails = guardrailsOf(program);
  assert.equal(guardrails.has_insulin_resistance, false);
  assert.equal(guardrails.pcos_or_ir_review_required, false);
  assert.equal(guardrails.pcos_guidance_ar, null);
  assert.equal(pcosProtocolCard(JSON.parse(JSON.stringify(program))), null);
  assert.ok(!collectCoachAlerts(JSON.parse(JSON.stringify(program))).some((a) => /تكيس|مقاومة الإنسولين/.test(a)));
  assert.deepEqual(program.client_profile.conditions, ["diabetes"]);
  // Diabetes keeps its own safety handling.
  assert.equal(guardrails.hypoglycemia_guard_active, true);
  assert.equal(guardrails.hypoglycemia_rescue_carbs_grams, 15);

  const constraints = deriveClinicalConstraints(answers);
  assert.equal(constraints.is_diabetic, true);
  assert.equal(constraints.is_insulin_resistant, false);
});

test("B38-1: diabetes and insulin resistance together work, flag once, diabetes safety stays", () => {
  const answers = formAnswers({ selected: ["diabetes", "insulin_resistance"] });
  assert.deepEqual(codes(answers), ["DIABETES", "INSULIN_RESISTANCE"]);

  const decision = decide(answers);
  assert.equal(decision.review_flags.filter((f) => f.code === FLAG_CODE).length, 1, "one flag per intake");

  const program = build(answers);
  const guardrails = guardrailsOf(program);
  assert.equal(guardrails.has_insulin_resistance, true);
  assert.equal(guardrails.pcos_or_ir_review_required, true);
  assert.ok(pcosProtocolCard(JSON.parse(JSON.stringify(program))), "the card shows when both are selected");
  assert.ok(collectCoachAlerts(JSON.parse(JSON.stringify(program))).some((a) => /مقاومة الإنسولين/.test(a)));
  assert.deepEqual(program.client_profile.conditions, ["diabetes", "insulin_resistance"]);
  assert.equal(guardrails.hypoglycemia_guard_active, true, "diabetes present: the hypoglycemia guard stays on");
});

test("B38-1: an old saved intake with the combined pill keeps its exact pre-split reading", () => {
  // The combined pill stored "diabetes"; whether that client meant
  // diabetes or insulin resistance is unknowable from the saved value,
  // so the safe reading is the one she already had: diabetes, nothing
  // added, nothing removed. Numbers pinned from the pre-split engine
  // for this persona (1709 kcal, 180 g carbs, balanced framework).
  const legacy = formAnswers({ selected: ["diabetes"] });
  legacy.medical_conditions.diabetes = { type: "type2", uses_insulin: false, hba1c: "" };
  assert.deepEqual(codes(legacy), ["DIABETES"], "no insulin resistance is invented for a legacy intake");

  const decision = decide(legacy);
  assert.ok(!decision.review_flags.some((f) => f.code === FLAG_CODE), "no new flag appears on a legacy plan");
  assert.equal(decision.plan_status, "READY_FOR_DRAFT");

  const program = build(legacy);
  const guardrails = guardrailsOf(program);
  assert.equal(guardrails.has_insulin_resistance, false);
  assert.equal(guardrails.hypoglycemia_guard_active, true, "the safety handling she had stays");
  assert.equal(program.nutrition_program.targets.diet_framework, "BALANCED_HIGH_PROTEIN");
  assert.equal(program.nutrition_program.macro_targets.calories_kcal, 1709, "legacy calories unchanged");
  assert.equal(program.nutrition_program.macro_targets.carbohydrate_g, 180, "legacy carbs unchanged");
  assert.deepEqual(program.client_profile.conditions, ["diabetes"]);
});

test("B38-1: insulin resistance with insulin use is still read as insulin-treated diabetes", () => {
  const answers = formAnswers({ selected: ["insulin_resistance"], usesInsulin: true });
  const conditionCodes = codes(answers);
  assert.ok(conditionCodes.includes("INSULIN_RESISTANCE"));
  assert.ok(conditionCodes.includes("INSULIN_DEPENDENT_DIABETES"));
  assert.ok(conditionCodes.includes("DIABETES"));
  const program = build(answers);
  assert.equal(guardrailsOf(program).hypoglycemia_guard_active, true, "insulin use keeps the hypoglycemia guard");
});

test("B38-1: the intake preflight names each condition separately", () => {
  const preflight = (selected) => auditIntakeClinicalAndBiomechanicalSafety(formAnswers({ selected }));

  const ir = preflight(["insulin_resistance"]);
  assert.ok(ir.clinical_alerts.some((a) => /مقاومة أنسولين/.test(a)), `IR alert expected, got: ${ir.clinical_alerts.join(" | ") || "none"}`);
  assert.ok(
    ir.targets.carbs_g * 4 <= ir.targets.calories * 0.3 + 4,
    `IR preflight carbs stay at the 30% cap, got ${ir.targets.carbs_g} g of ${ir.targets.calories} kcal`,
  );

  const diabetes = preflight(["diabetes"]);
  assert.ok(diabetes.clinical_alerts.some((a) => /سكري/.test(a) && !/مقاومة/.test(a)), "the diabetes alert no longer claims insulin resistance");
});

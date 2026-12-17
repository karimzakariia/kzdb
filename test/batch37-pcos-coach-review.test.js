import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";
import { evaluateIntake } from "../src/intake-decision-engine/index.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { collectCoachAlerts } from "../frontend/src/utils/coachAlerts.js";
import { pcosProtocolCard } from "../frontend/src/features/coach/components/pcosProtocol.js";

/**
 * B37 item 3 (Karim, 2026-12-17): PCOS gets a coach-review flag and the
 * plan still completes and publishes with the flag — no hold. Insulin
 * resistance on its own gets the same flag. The editor's PCOS card must
 * read the draft plan's real shape (nutrition_program.targets) and show
 * whenever the condition is present, even when the carb cap did not need
 * to apply because the carbs were already under it, with text that tells
 * the two cases apart. Coach alerts and the client conditions summary
 * (client_profile) must carry PCOS too.
 *
 * Fail-first on the base: PCOS / IR raise no decision flag at all, the
 * card returns null on the master/draft shape, the alerts never mention
 * PCOS, and client_profile.conditions is empty for a PCOS client (the
 * condition lives in female_cases.is_pcos, not in selected).
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));
const CTX = Object.freeze({ system_time: "2026-09-21T08:00:00.000Z", assessmentDate: "2026-09-21" });
const FLAG_CODE = "PCOS_OR_INSULIN_RESISTANCE_REQUIRES_COACH_REVIEW";

// Form-shape answers, as the intake form sends them. PCOS arrives through
// the women's-cases question; insulin resistance on its own through the
// selected conditions.
const formAnswers = ({ selected = [], isPcos = false, weightKg = "82", daysPerWeek = 4, age = "33", heightCm = "160", waistCm = "92", hipsCm = "112", neckCm = "36", trainingEnvironment = "home_gym" } = {}) => ({
  gender: "female", age, height_cm: heightCm, weight_kg: weightKg,
  circumferences: { neck_cm: neckCm, waist_cm: waistCm, hips_cm: hipsCm },
  primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE",
  dangerous_symptoms: ["NONE"],
  medical_conditions: {
    has_conditions: selected.length > 0 || isPcos,
    selected,
    diabetes: { type: "", uses_insulin: false, icr_ratio: "", hba1c: "" },
    female_cases: { is_pcos: isPcos, is_lactating: false, is_postpartum: false, answered: true },
  },
  injuries_map: { has_injuries: false, selected_areas: ["none"] },
  religion: "MUSLIM", strict_allergies: ["none"],
  meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
  training_environment: trainingEnvironment,
  training_logistics: { days_per_week: daysPerWeek, experience_level: "intermediate" },
  recent_training: "ACTIVE",
  cardio: { walkingAbility: "EASY" },
});

const decide = (answers) =>
  evaluateIntake(adaptIntakePayloadToCanonicalEngine(structuredClone(answers)), { assessmentDate: "2026-09-21" });

const build = (answers) =>
  buildMasterEngineV2({ intake: structuredClone(answers), evaluationContext: CTX, nutritionFoodCatalog: CATALOG, options: {} });

const guardrailsOf = (program) => program.nutrition_program?.targets?.clinical_guardrails || {};

test("B37-3: a PCOS intake decision carries the coach-review flag and no publish-blocking status", () => {
  const decision = decide(formAnswers({ isPcos: true }));
  const flag = decision.review_flags.find((f) => f.code === FLAG_CODE);
  assert.ok(flag, `expected ${FLAG_CODE}, got ${decision.review_flags.map((f) => f.code).join(", ") || "no flags"}`);
  assert.equal(flag.level, "COACH", "the flag is coach-level: B23-09 publishes COACH flags without confirmation");
  assert.equal(decision.plan_status, "COACH_REVIEW_REQUIRED");
  assert.ok(
    !decision.review_flags.some((f) => f.level === "MEDICAL" || f.level === "BLOCKING"),
    "nothing medical or blocking may hold this plan",
  );
});

test("B37-3: insulin resistance on its own carries the same coach-review flag", () => {
  const decision = decide(formAnswers({ selected: ["insulin_resistance"] }));
  const flag = decision.review_flags.find((f) => f.code === FLAG_CODE);
  assert.ok(flag, `expected ${FLAG_CODE}, got ${decision.review_flags.map((f) => f.code).join(", ") || "no flags"}`);
  assert.equal(flag.level, "COACH");
  assert.equal(decision.plan_status, "COACH_REVIEW_REQUIRED");
  assert.ok(!decision.review_flags.some((f) => f.level === "MEDICAL" || f.level === "BLOCKING"));
});

test("B37-3: PCOS and insulin resistance together raise the flag once, and a healthy intake raises none", () => {
  const both = decide(formAnswers({ selected: ["insulin_resistance"], isPcos: true }));
  assert.equal(both.review_flags.filter((f) => f.code === FLAG_CODE).length, 1, "one flag per intake");
  const healthy = decide(formAnswers({}));
  assert.equal(healthy.plan_status, "READY_FOR_DRAFT", "the control intake stays ready");
  assert.ok(!healthy.review_flags.some((f) => f.code === FLAG_CODE));
});

test("B37-3: the PCOS program carries the flag, the guidance, the coach alert and the conditions summary", () => {
  const program = build(formAnswers({ isPcos: true }));
  assert.equal(program.intake_decision.plan_status, "COACH_REVIEW_REQUIRED");
  assert.ok(program.intake_decision.review_flags.some((f) => f.code === FLAG_CODE && f.level === "COACH"));
  // The plan itself is served in full — the flag never withholds it.
  assert.ok(program.nutrition_program.macro_targets.calories_kcal > 0, "targets are built");
  assert.ok(program.nutrition_program.culinary_meals.length > 0, "meals are built");

  const guardrails = guardrailsOf(program);
  assert.equal(guardrails.has_pcos, true);
  assert.equal(guardrails.pcos_or_ir_review_required, true);
  assert.match(guardrails.pcos_guidance_ar || "", /تكيس المبايض/);
  assert.match(guardrails.pcos_guidance_ar || "", /مراجعة كوتش/);
  assert.match(guardrails.pcos_guidance_ar || "", /من غير وقف/);

  const alerts = collectCoachAlerts(JSON.parse(JSON.stringify(program)));
  assert.ok(alerts.some((a) => /تكيس المبايض/.test(a)), `coach alerts must name PCOS, got: ${alerts.join(" | ") || "none"}`);

  assert.ok(
    (program.client_profile.conditions || []).some((c) => String(c).toLowerCase() === "pcos"),
    `client_profile.conditions must carry pcos, got: ${JSON.stringify(program.client_profile.conditions)}`,
  );
  assert.equal(program.client_profile.is_pcos, true);
});

test("B37-3: the insulin-resistance-only program carries the same guidance, alert and summary entry", () => {
  const program = build(formAnswers({ selected: ["insulin_resistance"] }));
  const guardrails = guardrailsOf(program);
  assert.equal(guardrails.has_insulin_resistance, true);
  assert.equal(guardrails.pcos_or_ir_review_required, true);
  assert.match(guardrails.pcos_guidance_ar || "", /مقاومة الإنسولين/);
  const alerts = collectCoachAlerts(JSON.parse(JSON.stringify(program)));
  assert.ok(alerts.some((a) => /مقاومة الإنسولين/.test(a)), `coach alerts must name insulin resistance, got: ${alerts.join(" | ") || "none"}`);
  assert.ok(
    (program.client_profile.conditions || []).some((c) => String(c).toLowerCase() === "insulin_resistance"),
    `client_profile.conditions must carry insulin_resistance, got: ${JSON.stringify(program.client_profile.conditions)}`,
  );
});

test("B37-3: the card reads the draft (master) shape and tells cap-applied from cap-not-needed", () => {
  // Cap applied: the standard PCOS persona above.
  const appliedProgram = build(formAnswers({ isPcos: true }));
  assert.equal(guardrailsOf(appliedProgram).pcos_carb_cap_applied, true, "precondition: the cap applied here");
  const appliedCard = pcosProtocolCard(JSON.parse(JSON.stringify(appliedProgram)));
  assert.ok(appliedCard, "the card must read nutrition_program.targets on the draft shape");
  assert.equal(appliedCard.carbCapApplied, true);
  assert.match(appliedCard.capStatusAr || "", /اتطبق/);
  assert.equal(appliedCard.carbCapSharePercent, 30);
  assert.ok(appliedCard.netCarbsTargetG > 0, "the low-carb target is read from the draft shape too");

  // Cap not needed: 90 kg, 165 cm, 30 y, fat loss, 2 training days — her
  // carbs already sit under the 30% cap, so the guardrail never fires
  // (verified by probe on the base code: 2045 kcal, 153 g carbs,
  // pcos_carb_cap_applied false). The card, the guidance and the alert
  // must still show, saying the cap was not needed.
  const underProgram = build(formAnswers({
    isPcos: true, weightKg: "90", daysPerWeek: 2, age: "30", heightCm: "165",
    waistCm: "80", hipsCm: "100", neckCm: "34", trainingEnvironment: "commercial_gym",
  }));
  const underGuardrails = guardrailsOf(underProgram);
  assert.equal(underGuardrails.pcos_carb_cap_applied, false, "precondition: carbs already under the cap");
  assert.match(underGuardrails.pcos_guidance_ar || "", /تكيس المبايض/);
  assert.match(underGuardrails.pcos_guidance_ar || "", /تحت السقف/);
  const underCard = pcosProtocolCard(JSON.parse(JSON.stringify(underProgram)));
  assert.ok(underCard, "the card shows for the condition itself, cap or no cap");
  assert.equal(underCard.carbCapApplied, false);
  assert.match(underCard.capStatusAr || "", /تحت السقف/);
  assert.equal(underCard.carbCapSharePercent, 30, "the cap share is still named when it did not need to apply");
  const alerts = collectCoachAlerts(JSON.parse(JSON.stringify(underProgram)));
  assert.ok(alerts.some((a) => /تكيس المبايض/.test(a)), "the coach alert shows even when the cap did not apply");
});

test("B37-3: a healthy program carries no PCOS guidance, alert, card or summary entry", () => {
  const program = build(formAnswers({}));
  const guardrails = guardrailsOf(program);
  assert.equal(guardrails.has_pcos, false);
  assert.equal(guardrails.pcos_or_ir_review_required, false);
  assert.equal(guardrails.pcos_guidance_ar, null);
  assert.ok(!collectCoachAlerts(JSON.parse(JSON.stringify(program))).some((a) => /تكيس|مقاومة الإنسولين/.test(a)));
  assert.equal(pcosProtocolCard(JSON.parse(JSON.stringify(program))), null);
  assert.ok(!(program.client_profile.conditions || []).some((c) => String(c).toLowerCase() === "pcos"));
  assert.equal(program.client_profile.is_pcos, false);
});

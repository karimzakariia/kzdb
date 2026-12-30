import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { evaluateCheckin } from "../src/checkin-engine/evaluate-checkin.js";
import { classifyFollowUp } from "../src/execution-engines/coach-triage-engine.js";
import { evaluateExercise, normalizeLoggedExercise, PROGRESSION_DECISIONS } from "../frontend/src/utils/progressionEngine.js";
import { EMPTY_MASTER_INTAKE, LEGACY_TEMPLATE_DEFAULTS, stripLegacyTemplateDefaults } from "../frontend/src/pages/FullIntakeForm.template.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

// Plateau-shaped input: weight 80 -> 80, waist 90 -> 90, 4/4 workouts.
// Under known-high adherence this earns the plateau cut with no review.
function plateauInput(overrides = {}) {
  return {
    weight_kg: 80,
    previous_weight_kg: 80,
    waist_circumference_cm: 90,
    previous_waist_circumference_cm: 90,
    workouts_completed: 4,
    workouts_scheduled: 4,
    biofeedback: { hunger_level: 3, energy_level: 3, sleep_quality: 3, stress_level: 2 },
    ...overrides,
  };
}

function triageOf(engineResult, adherencePercent) {
  return classifyFollowUp({
    analysis_status: engineResult.analysis_status,
    analysis: engineResult,
    adherence_percent: adherencePercent,
    weight_change_percent: engineResult.weight_change_percent,
    max_pain_level: 0,
    flagged_pains: [],
    clinical_lockout: { locked: false },
    medical_review_required: false,
    clinical_alert: null,
    previous_analysis_status: null,
    deficit_locked: false,
    safety_signals_unknown: false,
    withheld_stage: false,
    proposed: {
      calorie_delta: engineResult.suggested_calorie_delta,
      steps_delta: engineResult.suggested_steps_delta,
    },
  });
}

function codes(result) {
  return result.reasons.map((r) => r.code);
}

function setPath(obj, dotPath, value) {
  const keys = dotPath.split(".");
  const last = keys.pop();
  let node = obj;
  for (const key of keys) node = (node[key] ??= {});
  node[last] = value;
}

function getPath(obj, dotPath) {
  return dotPath.split(".").reduce((acc, key) => (acc && typeof acc === "object" ? acc[key] : undefined), obj);
}

// ---------------------------------------------------------------------------
// Engine: an unanswered safety question is unknown, never "No" (B26-A P3)
// ---------------------------------------------------------------------------

test("B26-A P3: an explicit-null safety answer forces coach review, never GREEN", () => {
  const result = evaluateCheckin(plateauInput({
    nutrition_adherence_percent: 95,
    exertional_chest_pain: null,
    syncope: false,
    concerning_dizziness: false,
  }));
  assert.equal(result.safety_without_answer, true);
  assert.equal(result.requires_coach_review, true);
  const triage = triageOf(result, 95);
  assert.equal(triage.tier, "YELLOW");
  assert.ok(codes(triage).includes("SAFETY_WITHOUT_ANSWER"), JSON.stringify(codes(triage)));
});

test("B26-A P3: answered safety questions (all No) keep the known plateau path", () => {
  const result = evaluateCheckin(plateauInput({
    nutrition_adherence_percent: 95,
    exertional_chest_pain: false,
    syncope: false,
    concerning_dizziness: false,
  }));
  assert.equal(result.safety_without_answer, false);
  assert.equal(result.requires_coach_review, false);
  // The plateau cut itself is unchanged: -125 kcal, no safety flag.
  assert.equal(result.suggested_calorie_delta, -125);
  const triage = triageOf(result, 95);
  assert.ok(!codes(triage).includes("SAFETY_WITHOUT_ANSWER"));
});

test("B26-A P3: omitted safety answers keep the engine default (direct engine callers unaffected)", () => {
  const result = evaluateCheckin(plateauInput({ nutrition_adherence_percent: 95 }));
  assert.equal(result.safety_without_answer, false);
  assert.equal(result.requires_coach_review, false);
});

// ---------------------------------------------------------------------------
// Engine: the false-plateau triad scores nothing from unanswered legs
// ---------------------------------------------------------------------------

test("B26-A P3: null bowel/sleep legs do not count as a false plateau (null <= 2 used to be true)", () => {
  const explicit = evaluateCheckin(plateauInput({
    nutrition_adherence_percent: 95,
    bowel_regularity: "IRREGULAR",
    sleep_stress_composite: 2,
    menstrual_phase: "NOT_APPLICABLE",
  }));
  assert.equal(explicit.false_plateau_triad.score, 2);
  assert.equal(explicit.false_plateau_triad.is_false_plateau, true);

  const unanswered = evaluateCheckin(plateauInput({
    nutrition_adherence_percent: 95,
    bowel_regularity: null,
    sleep_stress_composite: null,
    menstrual_phase: null,
  }));
  assert.equal(unanswered.false_plateau_triad.score, 0);
  assert.equal(unanswered.false_plateau_triad.is_false_plateau, false);
  assert.equal(unanswered.false_plateau_triad.bowel_regularity, null);
  assert.equal(unanswered.false_plateau_triad.sleep_stress_composite, null);
});

// ---------------------------------------------------------------------------
// Progression: an unchosen effort never earns a progression (B26-A P3)
// ---------------------------------------------------------------------------

test("B26-A P3: a top-of-range log with a null effort holds, never progresses", () => {
  const held = evaluateExercise({ exercise_code: "BARBELL_BENCH_PRESS", rep_min: 8, rep_max: 10, weight_kg: 60, last_set_reps: 10, effort: null });
  assert.equal(held.decision, PROGRESSION_DECISIONS.HOLD_CONSOLIDATE);
  assert.equal(held.next_weight_kg, 60);
  assert.equal(held.requires_coach_review, true);

  const bodyweight = evaluateExercise({ exercise_code: "PUSH_UPS_STANDARD", rep_min: 10, rep_max: 15, weight_kg: 0, last_set_reps: 15, effort: null });
  assert.equal(bodyweight.decision, PROGRESSION_DECISIONS.HOLD_CONSOLIDATE);

  const chosen = evaluateExercise({ exercise_code: "BARBELL_BENCH_PRESS", rep_min: 8, rep_max: 10, weight_kg: 60, last_set_reps: 10, effort: "OK" });
  assert.notEqual(chosen.decision, PROGRESSION_DECISIONS.HOLD_CONSOLIDATE);
  assert.equal(normalizeLoggedExercise({ exercise_code: "X", weight_kg: 50, last_set_reps: 8 }).effort, null);
});

// ---------------------------------------------------------------------------
// Intake template: the form opens empty; old drafts are stripped (B26-A P3)
// ---------------------------------------------------------------------------

test("B26-A P3: the empty intake template pre-selects nothing", () => {
  assert.equal(EMPTY_MASTER_INTAKE.gender, "");
  assert.equal(EMPTY_MASTER_INTAKE.primary_goal, "");
  assert.equal(EMPTY_MASTER_INTAKE.neat_level, "");
  assert.equal(EMPTY_MASTER_INTAKE.average_daily_steps, "");
  assert.equal(EMPTY_MASTER_INTAKE.occupation_type, "");
  assert.deepEqual(EMPTY_MASTER_INTAKE.dangerous_symptoms, []);
  assert.equal(EMPTY_MASTER_INTAKE.medical_conditions.has_conditions, null);
  assert.deepEqual(EMPTY_MASTER_INTAKE.medical_conditions.selected, []);
  assert.equal(EMPTY_MASTER_INTAKE.medical_conditions.diabetes.type, "");
  assert.equal(EMPTY_MASTER_INTAKE.medical_conditions.diabetes.uses_insulin, null);
  assert.equal(EMPTY_MASTER_INTAKE.injuries_map.has_injuries, null);
  // Step 2: the injury-nature question was removed from the form and the template.
  assert.equal(EMPTY_MASTER_INTAKE.injuries_map.injury_nature, undefined);
  assert.equal(EMPTY_MASTER_INTAKE.injuries_map.pain_relieved_by_rest, null);
  // Batch 35 (owner decision, 2026-11-22): religion is the ONE exception to
  // the no-preselection rule — it pre-selects OTHER (regular, no religious
  // fasting) so the form never blocks on it; every other field stays empty.
  assert.equal(EMPTY_MASTER_INTAKE.religion, "OTHER");
  assert.equal(EMPTY_MASTER_INTAKE.christianFastingStyle, "");
  assert.equal(EMPTY_MASTER_INTAKE.food_budget, "");
  assert.equal(EMPTY_MASTER_INTAKE.meal_structure.meals_count, "");
  assert.equal(EMPTY_MASTER_INTAKE.meal_structure.intermittent_fasting, "");
  assert.equal(EMPTY_MASTER_INTAKE.sleep_schedule.pattern, "");
  assert.equal(EMPTY_MASTER_INTAKE.sleep_schedule.bedtime_hour, "");
  assert.equal(EMPTY_MASTER_INTAKE.training_environment, "");
  assert.equal(EMPTY_MASTER_INTAKE.training_logistics.days_per_week, "");
  assert.equal(EMPTY_MASTER_INTAKE.training_logistics.experience_level, "");
  assert.equal(EMPTY_MASTER_INTAKE.training_logistics.has_other_sports, null);
  assert.equal(EMPTY_MASTER_INTAKE.recent_training, "");
  // The non-answers that stay: consent must be actively given, and an
  // unanswered walking-ability question fails closed to UNKNOWN.
  assert.equal(EMPTY_MASTER_INTAKE.health_data_consent.accepted, false);
  assert.equal(EMPTY_MASTER_INTAKE.cardio.walkingAbility, "UNKNOWN");
});

test("B26-A P3: every legacy default in the list matches the empty template's empty value", () => {
  assert.ok(LEGACY_TEMPLATE_DEFAULTS.length >= 30, `expected the full old-template list, got ${LEGACY_TEMPLATE_DEFAULTS.length}`);
  for (const { path: p, emptyValue } of LEGACY_TEMPLATE_DEFAULTS) {
    assert.deepEqual(getPath(EMPTY_MASTER_INTAKE, p), emptyValue, p);
  }
});

test("B26-A P3: stripping a pre-fix draft resets template values and keeps real answers", () => {
  const preFixDraft = {
    gender: "male",
    primary_goal: "recomposition",
    neat_level: "moderate",
    average_daily_steps: "unknown",
    occupation_type: "DESK_OFFICE",
    dangerous_symptoms: ["NONE"],
    medical_conditions: { has_conditions: false, selected: ["none"], diabetes: { type: "type2", uses_insulin: false }, hypertension: false },
    injuries_map: { has_injuries: false, selected_areas: ["none"], injury_nature: "chronic", pain_relieved_by_rest: true },
    religion: "MUSLIM",
    christianFastingStyle: "PESCATARIAN_ALLOWED",
    food_budget: "MEDIUM",
    meal_structure: { meals_count: "3_meals_snack", intermittent_fasting: "none" },
    sleep_schedule: { pattern: "regular_night", average_hours: "7_8", bedtime_hour: "23:00" },
    dietary_preference: "none",
    training_environment: "commercial_gym",
    training_logistics: { days_per_week: 4, experience_level: "intermediate", has_other_sports: false },
    recent_training: "ACTIVE",
    // A genuinely different answer sits next to template values.
    age: "28",
    medical_conditions_extra: undefined,
  };
  const stripped = stripLegacyTemplateDefaults(preFixDraft);
  assert.equal(stripped.gender, "");
  assert.equal(stripped.primary_goal, "");
  assert.deepEqual(stripped.dangerous_symptoms, []);
  assert.equal(stripped.medical_conditions.has_conditions, null);
  assert.deepEqual(stripped.medical_conditions.selected, []);
  assert.equal(stripped.medical_conditions.diabetes.type, "");
  assert.equal(stripped.injuries_map.has_injuries, null);
  assert.equal(stripped.injuries_map.injury_nature, undefined, "removed question: the template value is dropped");
  assert.equal(stripped.injuries_map.pain_relieved_by_rest, null);
  // Batch 35: the fabricated legacy 'MUSLIM' now resets to the resting
  // value 'OTHER' (religion always rests at a real answer; see template).
  assert.equal(stripped.religion, "OTHER");
  assert.equal(stripped.training_logistics.days_per_week, "");
  assert.equal(stripped.training_logistics.experience_level, "");
  assert.equal(stripped.age, "28", "a real answer survives the strip");
  // The input is not mutated, and stripping twice strips nothing more.
  assert.equal(preFixDraft.gender, "male");
  assert.deepEqual(stripLegacyTemplateDefaults(stripped), stripped);
});

test("B26-A P3: a real answer that happens to equal an old default is reset (re-answer is cheap, a fabricated answer is not)", () => {
  const draft = { gender: "male", training_logistics: { days_per_week: 4 } };
  const stripped = stripLegacyTemplateDefaults(draft);
  assert.equal(stripped.gender, "");
  assert.equal(stripped.training_logistics.days_per_week, "");
});

// ---------------------------------------------------------------------------
// Source guards: no pre-selected value may re-enter through a fallback
// ---------------------------------------------------------------------------

test("B26-A P3 source guard: the intake form has no template defaults left", () => {
  const form = read("frontend/src/pages/FullIntakeForm.jsx");
  assert.ok(!form.includes("DEFAULT_MASTER_INTAKE"), "old template name is gone");
  assert.ok(form.includes("EMPTY_MASTER_INTAKE"), "form opens on the empty template");
  assert.ok(form.includes("stripLegacyTemplateDefaults(deepMerge(EMPTY_MASTER_INTAKE"), "draft loads are stripped");
  for (const literal of [
    "|| 'male'", "|| 'recomposition'", "|| 'moderate'", "|| 'unknown'",
    "|| 'DESK_OFFICE'", "|| 'MUSLIM'", "|| 'PESCATARIAN_ALLOWED'",
    "|| 'MEDIUM'", "|| 'FULL_KITCHEN'", "|| '3_meals_snack'", "|| 'none'",
    "|| 'zero_or_sweetener'", "|| 'regular_night'", "|| '7_8'", "|| '23:00'",
    "|| 'commercial_gym'", "|| 'intermediate'", "|| 'ACTIVE'", "|| 'chronic'",
    "|| '150_200'", "|| 'type2'", "|| 4) === days", "?? true",
  ]) {
    assert.ok(!form.includes(literal), `fallback still present: ${literal}`);
  }
});

test("B26-A P3 source guard: a restored intake draft is labelled as a draft", () => {
  const form = read("frontend/src/pages/FullIntakeForm.jsx");
  assert.ok(form.includes("draftRestored"), "restored-draft state exists");
  assert.ok(form.includes("setDraftRestored({ source: 'server'"), "server draft marks itself restored");
  assert.ok(form.includes("setDraftRestored({ source: 'local'"), "local draft marks itself restored");
  assert.ok(form.includes("دي مسودة مسترجعة من آخر مرة مليت فيها الاستمارة"), "banner says the answers are a restored draft");
  assert.ok(form.includes("JSON.stringify(merged) !== JSON.stringify(EMPTY_MASTER_INTAKE)"), "banner shows only when the draft actually holds answers");
  assert.ok(form.includes("onClick={() => setDraftRestored(null)}"), "banner is dismissible");
});

test("B26-A P3 source guard: the check-in form starts unanswered and sends nulls", () => {
  const form = read("frontend/src/pages/WeeklyCheckinForm.jsx");
  assert.ok(!form.includes("'84.2'"), "hardcoded 84.2 last weight is gone");
  // (next_week_travel / next_week_gym_available / fasting_transition
  // appear as the Yes/No buttons' setters below; the initial state is
  // pinned positively.)
  for (const literal of [
    "has_joint_pain: false", "exertional_chest_pain: false", "syncope: false",
    "workouts_completed: 4", "lifestyle_variance: 'NORMAL_WORK'",
    "bowel_regularity: 'REGULAR'", "sleep_stress_composite: 3",
    "menstrual_phase: 'NOT_APPLICABLE'", "next_week_realistic_days: 4",
  ]) {
    assert.ok(!form.includes(literal), `pre-selected value still present: ${literal}`);
  }
  for (const initial of [
    "has_joint_pain: null", "exertional_chest_pain: null", "syncope: null",
    "workouts_completed: null", "lifestyle_variance: null",
    "bowel_regularity: null", "sleep_stress_composite: null",
    "menstrual_phase: null", "next_week_travel: null",
    "next_week_gym_available: null", "next_week_realistic_days: null",
    "fasting_transition: null",
  ]) {
    assert.ok(form.includes(initial), `unanswered initial state missing: ${initial}`);
  }
  assert.ok(form.includes("exertional_chest_pain: formData.exertional_chest_pain == null ? null : Boolean(formData.exertional_chest_pain)"));
  assert.ok(form.includes("syncope: formData.syncope == null ? null : Boolean(formData.syncope)"));
  assert.ok(form.includes("sleep_stress_composite: formData.sleep_stress_composite == null ? null : Number(formData.sleep_stress_composite)"));
  assert.ok(form.includes("next_week_travel: formData.next_week_travel == null ? null : Boolean(formData.next_week_travel)"));
  assert.ok(form.includes("next_week_gym_available: formData.next_week_gym_available == null ? null : Boolean(formData.next_week_gym_available)"));
});

test("B26-A P3 source guard: the server never invents check-in answers", () => {
  const controller = read("src/api/controllers/checkin.controller.js");
  assert.ok(controller.includes("exertional_chest_pain = null"));
  assert.ok(controller.includes("lifestyle_variance = null"));
  assert.ok(controller.includes("sleep_stress_composite: nullableNumber(sleep_stress_composite)"));
  assert.ok(!controller.includes("sleep_stress_composite: Number(sleep_stress_composite) || 3"));
  assert.ok(!controller.includes("next_week_gym_available: next_week_gym_available !== false"));
  const engine = read("src/checkin-engine/evaluate-checkin.js");
  assert.ok(engine.includes("safetyWithoutAnswer"));
  assert.ok(engine.includes('typeof sleep_stress_composite === "number" && sleep_stress_composite <= 2'));
});

test("B26-A P3 source guard: exercise logging starts empty", () => {
  const hook = read("frontend/src/pages/ClientInteractiveApp/hooks/useClientInteractiveData.js");
  assert.ok(!hook.includes("|| 'OPTIMAL'"), "readiness no longer defaults to OPTIMAL");
  assert.ok(!hook.includes("effort: EFFORT_LEVELS.OK"), "log draft no longer pre-selects OK");
  assert.ok(!hook.includes("last_set_reps: entry?.target?.rep_target"), "reps no longer pre-fill to the target");
  assert.ok(hook.includes("effort: null"), "log draft starts with a null effort");
  const card = read("frontend/src/pages/ClientInteractiveApp/components/ExerciseLogCard.jsx");
  assert.ok(!card.includes("draft?.effort || EFFORT_LEVELS.OK"));
  assert.ok(card.includes("draft?.effort ?? null"));
  const progression = read("frontend/src/utils/progressionEngine.js");
  assert.ok(!progression.includes("raw.effort || 'OK'"));
});

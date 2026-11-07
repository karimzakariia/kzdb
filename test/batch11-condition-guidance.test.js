import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { CLINICAL_GUIDELINES } from "../src/config/clinical-guidelines.js";
import { collectCoachAlerts } from "../frontend/src/utils/coachAlerts.js";
import { buildClientTargets } from "../src/api/utils/calculateClientTargets.js";

/**
 * B11-3 (HO-5): guidance for the four conditions with no code.
 * Fail-first: on the base, L19/L21/L23 carry no guidance text anywhere in
 * the served plan (guardrails, coach alerts, targets notes) — only a
 * coach-review hold. L17 cholesterol guidance already exists in the
 * guardrails (H8) but never reaches the coach-facing lists.
 * The fix adds the three missing guidance texts (same pattern as the
 * cholesterol / heart / hypertension notes) and surfaces all four in the
 * coach alerts + targets notes. Guidance text only: no macro, meal,
 * training or status change.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));
const CTX = Object.freeze({ system_time: "2026-09-21T08:00:00.000Z", assessmentDate: "2026-09-21" });

const PROFILES = {
  L21: { sex: "female", age: 70, height_cm: 160, weight_kg: 65, waist_cm: 84, goal: "fat_loss", neat_level: "light", experience: "beginner", days_per_week: 2, training_environment: "commercial_gym", injuries: [], medical: ["OSTEOPOROSIS"], meds: [], allergies: [], disliked_foods: [], intolerances: [], meals_count: "4_meals", fasting: "none", sleep_hours: 7, sleep_pattern: "regular_night", steps: 5000, walking: "EASY" },
  L17: { sex: "male", age: 48, height_cm: 178, weight_kg: 95, waist_cm: 104, goal: "fat_loss", neat_level: "moderate", experience: "intermediate", days_per_week: 4, training_environment: "commercial_gym", injuries: [], medical: ["HIGH_CHOLESTEROL"], meds: [], allergies: [], disliked_foods: [], intolerances: [], meals_count: "4_meals", fasting: "none", sleep_hours: 7, sleep_pattern: "regular_night", steps: 8000, walking: "EASY" },
  L19: { sex: "male", age: 33, height_cm: 176, weight_kg: 85, waist_cm: 94, goal: "fat_loss", neat_level: "moderate", experience: "intermediate", days_per_week: 4, training_environment: "commercial_gym", injuries: [], medical: ["epilepsy"], meds: [], allergies: [], disliked_foods: [], intolerances: [], meals_count: "4_meals", fasting: "none", sleep_hours: 7.5, sleep_pattern: "regular_night", steps: 9000, walking: "EASY" },
  L23: { sex: "female", age: 27, height_cm: 164, weight_kg: 75, waist_cm: 88, goal: "fat_loss", neat_level: "moderate", experience: "beginner", days_per_week: 3, training_environment: "commercial_gym", injuries: [], medical: ["depression_anxiety"], meds: [], allergies: [], disliked_foods: [], intolerances: [], meals_count: "4_meals", fasting: "none", sleep_hours: 6.5, sleep_pattern: "regular_night", steps: 7000, walking: "EASY" },
  // Control: same shape, no condition — must get no guidance anywhere.
  C00: { sex: "male", age: 30, height_cm: 178, weight_kg: 80, waist_cm: 84, goal: "fat_loss", neat_level: "moderate", experience: "intermediate", days_per_week: 3, training_environment: "commercial_gym", injuries: [], medical: [], meds: [], allergies: [], disliked_foods: [], intolerances: [], meals_count: "4_meals", fasting: "none", sleep_hours: 7, sleep_pattern: "regular_night", steps: 8000, walking: "EASY" },
};

function flatIntake(p) {
  return {
    gender: p.sex, age: String(p.age), height_cm: String(p.height_cm),
    weight_kg: String(p.weight_kg),
    ...(p.waist_cm ? { waist_cm: String(p.waist_cm) } : {}),
    primary_goal: p.goal, neat_level: p.neat_level, occupation_type: "DESK_OFFICE",
    dangerous_symptoms: ["NONE"],
    medical_conditions: { has_conditions: p.medical.length > 0, selected: p.medical },
    injuries_map: {
      has_injuries: p.injuries.length > 0,
      selected_areas: p.injuries.map((i) => i.area),
      ...(p.injuries[0]?.pain_level != null ? { pain_level: p.injuries[0].pain_level } : {}),
    },
    ...(p.injuries[0]?.severity ? { injury_severity: p.injuries[0].severity } : {}),
    religion: "MUSLIM",
    strict_allergies: p.allergies,
    ...(p.disliked_foods.length ? { disliked_foods: p.disliked_foods } : {}),
    meal_structure: { meals_count: p.meals_count, intermittent_fasting: p.fasting },
    training_environment: p.training_environment,
    training_logistics: { days_per_week: p.days_per_week, experience_level: p.experience },
    recent_training: "ACTIVE",
    cardio: { walkingAbility: p.walking, averageDailySteps: p.steps, maxSessionsPerWeek: 2, maxDurationMinutes: 30 },
    sleep_hours: p.sleep_hours,
    sleep_schedule: { pattern: p.sleep_pattern, average_hours: p.sleep_hours },
    ...(p.meds.length ? { current_meds_supplements_list: p.meds } : {}),
  };
}

function build(id) {
  return buildMasterEngineV2({
    intake: flatIntake(PROFILES[id]),
    evaluationContext: CTX,
    nutritionFoodCatalog: CATALOG,
    options: {},
  });
}

function guardrails(program) {
  return program.nutrition_program?.targets?.clinical_guardrails || {};
}

function decisionFlagCodes(program) {
  return (program.intake_decision?.review_flags || []).map((f) => (typeof f === "string" ? f : f.code || f.type));
}

function notesFor(id) {
  const p = PROFILES[id];
  return buildClientTargets({
    answers: flatIntake(p),
    measurements: { weight_kg: p.weight_kg, height_cm: p.height_cm },
    assessmentDate: "2026-09-21",
  }).notes_ar;
}

// The four guidance texts, keyed by guardrail field. Cholesterol's text is
// the pre-existing H8 wording, pinned verbatim; the other three are the
// §0 design texts, sourced in src/config/clinical-guidelines.js.
const EXPECTED = {
  cholesterol_guidance_ar: "كوليسترول عالي: بيضة كاملة واحدة في اليوم كحد أقصى (بيضتين في اليوم كله لو مفيش بديل)، والدهون المشبعة أقل من 7% من السعرات (من غير سمن وزبدة ولحوم دسمة)، والألياف من الشوفان والبقوليات والخضار كل يوم.",
  epilepsy_guidance_ar: CLINICAL_GUIDELINES.EPILEPSY?.GUIDANCE_AR,
  osteoporosis_guidance_ar: CLINICAL_GUIDELINES.OSTEOPOROSIS?.GUIDANCE_AR,
  depression_anxiety_guidance_ar: CLINICAL_GUIDELINES.DEPRESSION_ANXIETY?.GUIDANCE_AR,
};

const CLIENT_FIELD = {
  L17: "cholesterol_guidance_ar",
  L19: "epilepsy_guidance_ar",
  L21: "osteoporosis_guidance_ar",
  L23: "depression_anxiety_guidance_ar",
};

test("B11-3: each of the four conditions carries its guidance in the served plan guardrails", () => {
  for (const [id, field] of Object.entries(CLIENT_FIELD)) {
    const program = build(id);
    const g = guardrails(program);
    assert.ok(g[field], `${id}: ${field} must be present in clinical_guardrails`);
    assert.equal(g[field], EXPECTED[field], `${id}: guidance text must be the designed text`);
    // The other three fields stay null for this client — guidance is gated
    // on the declared condition, never sprayed across plans.
    for (const other of Object.keys(CLIENT_FIELD).map((k) => CLIENT_FIELD[k])) {
      if (other !== field) assert.equal(g[other] ?? null, null, `${id}: ${other} must stay null`);
    }
  }
});

test("B11-3: the guidance reaches the coach — coach alerts above the nutrition plan", () => {
  for (const [id, field] of Object.entries(CLIENT_FIELD)) {
    const program = build(id);
    const alerts = collectCoachAlerts(JSON.parse(JSON.stringify(program)));
    assert.ok(alerts.includes(EXPECTED[field]), `${id}: coach alerts must carry the ${field} text`);
  }
  // Control: a client with no condition gets no condition guidance in alerts.
  const controlAlerts = collectCoachAlerts(JSON.parse(JSON.stringify(build("C00"))));
  for (const text of Object.values(EXPECTED)) {
    assert.ok(!controlAlerts.includes(text), `control client must not get condition guidance in alerts`);
  }
});

test("B11-3: the guidance reaches the targets notes the coach reads", () => {
  for (const [id, field] of Object.entries(CLIENT_FIELD)) {
    const notes = notesFor(id);
    assert.ok(notes.includes(EXPECTED[field]), `${id}: targets notes_ar must carry the ${field} text`);
  }
  const controlNotes = notesFor("C00");
  for (const text of Object.values(EXPECTED)) {
    assert.ok(!controlNotes.includes(text), `control client must not get condition guidance in notes_ar`);
  }
});

test("B11-3: guidance changes nothing else — the four plans stay held, numbers unmoved", () => {
  const FLAGS = {
    L17: "HIGH_CHOLESTEROL_REQUIRES_COACH_REVIEW",
    L19: "EPILEPSY_REQUIRES_COACH_REVIEW",
    L21: "OSTEOPOROSIS_REQUIRES_COACH_REVIEW",
    L23: "DEPRESSION_ANXIETY_REQUIRES_COACH_REVIEW",
  };
  for (const [id, flag] of Object.entries(FLAGS)) {
    const program = build(id);
    assert.equal(program.intake_decision.plan_status, "COACH_REVIEW_REQUIRED", `${id}: guidance must not change the held status`);
    assert.ok(decisionFlagCodes(program).includes(flag), `${id}: the named hold flag must stay`);
    const target = program.nutrition_program.targets.target_calories;
    const served = (program.nutrition_program.culinary_meals || []).reduce((s, m) => s + (m.actual_macros?.calories_kcal || 0), 0);
    assert.ok(Math.abs(served - target) <= 30, `${id}: served day ${served} kcal vs target ${target} kcal — guidance must not move numbers`);
  }
  // L17 whole eggs stay at the 100 g/day cap.
  const l17 = build("L17");
  const eggGrams = (l17.nutrition_program.culinary_meals || [])
    .flatMap((m) => (m.items || []))
    .filter((i) => i.food_code === "EGGS_OMELETTE" || i.food_code === "SHAKSHOUKA_EGGS")
    .reduce((s, i) => s + (i.portion_g || 0), 0);
  assert.ok(eggGrams <= 100, `L17 whole eggs ${eggGrams} g/day over the 100 g cap`);
  // L21 training guards are untouched: no axial barbell squat or loaded
  // spinal hinge, hip thrust kept.
  const l21 = build("L21");
  const l21Codes = (l21.training_program?.weeks || []).flatMap((w) => (w.sessions || []).flatMap((s) => (s.exercises || []).map((e) => e.exercise_code)));
  assert.ok(!l21Codes.includes("BARBELL_BACK_SQUAT"), "L21: no barbell on the back");
  assert.ok(!l21Codes.includes("DUMBBELL_ROMANIAN_DEADLIFT"), "L21: no loaded spinal hinge");
  assert.ok(l21Codes.some((c) => /HIP_THRUST/.test(c)), "L21: hip thrust stays — spine-neutral hip load is the point for bone health");
});

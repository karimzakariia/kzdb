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
 * B23 clinical group (B23-03..07): guidance for the five conditions that
 * had a hold and no guidance text anywhere in the served plan.
 * Fail-first: on the base, arthritis / celiac have no condition code at all
 * (they fall through to unclassified free text), the pump has no concept
 * anywhere, the T1-athlete and bariatric holds carry no guidance text, and
 * a held hip slot carries no replacement rule in writing.
 * The fix adds the two codes + COACH holds, the pump flag + guidance, the
 * T1-athlete and bariatric guidance, and the held-slot note_ar — same
 * B11-3 pattern as the cholesterol / heart / hypertension notes.
 * Guidance text only: no macro, meal, training or status change, except
 * the two new COACH holds (arthritis, celiac) which the decision requires.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));
const CTX = Object.freeze({ system_time: "2026-09-21T08:00:00.000Z", assessmentDate: "2026-09-21" });

const PROFILES = {
  // L22-shaped: arthritis declared (knee), beginner.
  ART: { sex: "female", age: 58, height_cm: 162, weight_kg: 88, waist_cm: 98, goal: "fat_loss", neat_level: "light", experience: "beginner", days_per_week: 3, training_environment: "commercial_gym", injuries: [{ area: "knee", pain_level: 4 }], medical: ["arthritis"], meds: [], allergies: [], disliked_foods: [], intolerances: [], meals_count: "4_meals", fasting: "none", sleep_hours: 7, sleep_pattern: "regular_night", steps: 6000, walking: "EASY" },
  // X02-shaped: T1D on insulin + celiac declared, gluten allergy.
  CEL: { sex: "female", age: 26, height_cm: 165, weight_kg: 64, waist_cm: 74, goal: "fat_loss", neat_level: "moderate", experience: "intermediate", days_per_week: 4, training_environment: "commercial_gym", injuries: [], medical: ["TYPE_1_DIABETES", "celiac"], meds: ["INSULIN"], allergies: ["GLUTEN"], disliked_foods: [], intolerances: [], meals_count: "4_meals", fasting: "none", sleep_hours: 7.5, sleep_pattern: "regular_night", steps: 9000, walking: "EASY" },
  // X10-shaped: T1D on an insulin pump.
  PUMP: { sex: "female", age: 26, height_cm: 165, weight_kg: 64, waist_cm: 74, goal: "fat_loss", neat_level: "moderate", experience: "intermediate", days_per_week: 4, training_environment: "commercial_gym", injuries: [], medical: ["TYPE_1_DIABETES"], meds: ["INSULIN_PUMP"], allergies: [], disliked_foods: [], intolerances: [], meals_count: "4_meals", fasting: "none", sleep_hours: 7.5, sleep_pattern: "regular_night", steps: 9000, walking: "EASY" },
  // T1 athlete: T1D on insulin, advanced trainee, 5 days.
  T1A: { sex: "male", age: 28, height_cm: 178, weight_kg: 80, waist_cm: 84, goal: "fat_loss", neat_level: "moderate", experience: "advanced", days_per_week: 5, training_environment: "commercial_gym", injuries: [], medical: ["TYPE_1_DIABETES"], meds: ["INSULIN"], allergies: [], disliked_foods: [], intolerances: [], meals_count: "4_meals", fasting: "none", sleep_hours: 7.5, sleep_pattern: "regular_night", steps: 9000, walking: "EASY" },
  // T1 non-athlete: T1D on insulin, beginner, 3 days — athlete guidance must stay absent.
  T1N: { sex: "male", age: 28, height_cm: 178, weight_kg: 80, waist_cm: 84, goal: "fat_loss", neat_level: "moderate", experience: "beginner", days_per_week: 3, training_environment: "commercial_gym", injuries: [], medical: ["TYPE_1_DIABETES"], meds: ["INSULIN"], allergies: [], disliked_foods: [], intolerances: [], meals_count: "4_meals", fasting: "none", sleep_hours: 7.5, sleep_pattern: "regular_night", steps: 9000, walking: "EASY" },
  // Bariatric: sleeve history, chooses intermittent fasting on the form
  // (meal_structure.intermittent_fasting) — must stay rejected by the
  // framework resolver, which is the path a form client actually reaches.
  BAR: { sex: "female", age: 45, height_cm: 165, weight_kg: 95, waist_cm: 102, goal: "fat_loss", neat_level: "light", experience: "beginner", days_per_week: 3, training_environment: "commercial_gym", injuries: [], medical: ["bariatric"], meds: [], allergies: [], disliked_foods: [], intolerances: [], meals_count: "4_meals", fasting: "16_8", sleep_hours: 7, sleep_pattern: "regular_night", steps: 5000, walking: "EASY" },
  // Hip injury, pain 5 — the hip-loaded slots are held, not substituted.
  HIP: { sex: "male", age: 35, height_cm: 178, weight_kg: 85, waist_cm: 94, goal: "fat_loss", neat_level: "moderate", experience: "intermediate", days_per_week: 4, training_environment: "commercial_gym", injuries: [{ area: "hip", pain_level: 5 }], medical: [], meds: [], allergies: [], disliked_foods: [], intolerances: [], meals_count: "4_meals", fasting: "none", sleep_hours: 7, sleep_pattern: "regular_night", steps: 8000, walking: "EASY" },
  // Hip injury, pain 3 — mild ache regresses instead of holding.
  HIPMILD: { sex: "male", age: 35, height_cm: 178, weight_kg: 85, waist_cm: 94, goal: "fat_loss", neat_level: "moderate", experience: "intermediate", days_per_week: 4, training_environment: "commercial_gym", injuries: [{ area: "hip", pain_level: 3 }], medical: [], meds: [], allergies: [], disliked_foods: [], intolerances: [], meals_count: "4_meals", fasting: "none", sleep_hours: 7, sleep_pattern: "regular_night", steps: 8000, walking: "EASY" },
  // Control: same shape, no condition, no injury — must get no new guidance anywhere.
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

// The five guidance texts, keyed by guardrail field. Each is the designed
// text from src/config/clinical-guidelines.js, pinned verbatim.
const EXPECTED = {
  arthritis_guidance_ar: CLINICAL_GUIDELINES.ARTHRITIS?.GUIDANCE_AR,
  celiac_guidance_ar: CLINICAL_GUIDELINES.CELIAC?.GUIDANCE_AR,
  insulin_pump_guidance_ar: CLINICAL_GUIDELINES.INSULIN_PUMP?.GUIDANCE_AR,
  t1_athlete_guidance_ar: CLINICAL_GUIDELINES.T1_ATHLETE?.GUIDANCE_AR,
  bariatric_guidance_ar: CLINICAL_GUIDELINES.BARIATRIC?.GUIDANCE_AR,
};

const CLIENT_FIELD = {
  ART: "arthritis_guidance_ar",
  CEL: "celiac_guidance_ar",
  PUMP: "insulin_pump_guidance_ar",
  T1A: "t1_athlete_guidance_ar",
  BAR: "bariatric_guidance_ar",
};

test("B23-03: arthritis carries its code, COACH hold and guidance in the served plan", () => {
  const program = build("ART");
  const g = guardrails(program);
  assert.ok(g.arthritis_guidance_ar, "arthritis_guidance_ar must be present in clinical_guardrails");
  assert.equal(g.arthritis_guidance_ar, EXPECTED.arthritis_guidance_ar, "arthritis guidance text must be the designed text");
  assert.equal(program.intake_decision.plan_status, "COACH_REVIEW_REQUIRED", "arthritis holds for coach review");
  assert.ok(decisionFlagCodes(program).includes("ARTHRITIS_REQUIRES_COACH_REVIEW"), "arthritis hold flag must be present");
  // The other four new fields stay null for this client.
  for (const other of ["celiac_guidance_ar", "insulin_pump_guidance_ar", "t1_athlete_guidance_ar", "bariatric_guidance_ar"]) {
    assert.equal(g[other] ?? null, null, `ART: ${other} must stay null`);
  }
  // Numbers unmoved: served day within 30 kcal of target.
  const target = program.nutrition_program.targets.target_calories;
  const served = (program.nutrition_program.culinary_meals || []).reduce((s, m) => s + (m.actual_macros?.calories_kcal || 0), 0);
  assert.ok(Math.abs(served - target) <= 30, `ART: served day ${served} kcal vs target ${target} kcal — guidance must not move numbers`);
});

test("B23-04: celiac carries its code, COACH hold and guidance; gluten exclusion still holds", () => {
  const program = build("CEL");
  const g = guardrails(program);
  assert.ok(g.celiac_guidance_ar, "celiac_guidance_ar must be present in clinical_guardrails");
  assert.equal(g.celiac_guidance_ar, EXPECTED.celiac_guidance_ar, "celiac guidance text must be the designed text");
  assert.ok(decisionFlagCodes(program).includes("CELIAC_DISEASE_REQUIRES_COACH_REVIEW"), "celiac hold flag must be present");
  // T1D dominates the status (MEDICAL); the celiac hold still rides along.
  assert.equal(program.intake_decision.plan_status, "MEDICAL_REVIEW_REQUIRED", "T1D + celiac plan stays medically held");
  // Gluten exclusion: no gluten item anywhere in the served meals or swaps.
  const servedCodes = (program.nutrition_program.culinary_meals || [])
    .flatMap((m) => (m.items || []).flatMap((i) => [i.food_code, ...((i.swaps || []).map((s) => s.food_code || s.code || s.id))]));
  const glutenCodes = servedCodes.filter((c) => /WHEAT|GLUTEN|BREAD|PASTA|BARLEY|RYE|COUSCOUS|BULGUR|VERMICELLI|TOAST|FLOUR/i.test(String(c || "")));
  assert.deepEqual(glutenCodes, [], `celiac plan must serve no gluten food, got ${glutenCodes.join(", ")}`);
  for (const other of ["arthritis_guidance_ar", "insulin_pump_guidance_ar", "bariatric_guidance_ar"]) {
    assert.equal(g[other] ?? null, null, `CEL: ${other} must stay null`);
  }
});

test("B23-05: pump carries its guidance and its own flag; insulin flag exactly once; no dose logic", () => {
  const program = build("PUMP");
  const g = guardrails(program);
  assert.ok(g.insulin_pump_guidance_ar, "insulin_pump_guidance_ar must be present in clinical_guardrails");
  assert.equal(g.insulin_pump_guidance_ar, EXPECTED.insulin_pump_guidance_ar, "pump guidance text must be the designed text");
  assert.ok(decisionFlagCodes(program).includes("INSULIN_PUMP_REQUIRES_COACH_REVIEW"), "pump flag must be present");
  // H5 lock-in: the insulin flag fires exactly once (pump meds match INSULIN),
  // and the pump flag is a separate flag — it must not duplicate it.
  assert.equal(decisionFlagCodes(program).filter((c) => c === "INSULIN_SAFETY_REVIEW_REQUIRED").length, 1, "insulin flag exactly once");
  // No insulin-dose logic anywhere in the pump guidance: no basal rate,
  // no units, no meal-relative insulin timing instruction.
  const text = g.insulin_pump_guidance_ar;
  assert.ok(!/قاعدي|معدل أساسي|وحدة أنسولين|units/i.test(text), "pump guidance must not carry dose or basal-rate language");
  assert.ok(!/قبل الأكل بـ|بعد الأكل بـ|توقيت الأنسولين/i.test(text), "pump guidance must not carry insulin-timing instructions");
  for (const other of ["arthritis_guidance_ar", "celiac_guidance_ar", "bariatric_guidance_ar"]) {
    assert.equal(g[other] ?? null, null, `PUMP: ${other} must stay null`);
  }
});

test("B23-06: T1-athlete guidance only for athletes; never any insulin-timing language", () => {
  const athlete = build("T1A");
  const ag = guardrails(athlete);
  assert.ok(ag.t1_athlete_guidance_ar, "T1 athlete must carry t1_athlete_guidance_ar");
  assert.equal(ag.t1_athlete_guidance_ar, EXPECTED.t1_athlete_guidance_ar, "T1-athlete guidance text must be the designed text");
  const text = ag.t1_athlete_guidance_ar;
  assert.ok(!/توقيت|جرعة|وحدة/i.test(text), "T1-athlete guidance must never mention insulin timing or doses");
  // A T1 client who is not an athlete gets the insulin hold + hypo guidance, not the athlete guidance.
  const nonAthlete = build("T1N");
  assert.equal(guardrails(nonAthlete).t1_athlete_guidance_ar ?? null, null, "T1 non-athlete must not carry athlete guidance");
  assert.ok(decisionFlagCodes(nonAthlete).includes("INSULIN_SAFETY_REVIEW_REQUIRED"), "T1 non-athlete keeps the insulin hold");
});

test("B23-07: bariatric carries its guidance; MEDICAL hold unchanged; fasting still rejected", () => {
  const program = build("BAR");
  const g = guardrails(program);
  assert.ok(g.bariatric_guidance_ar, "bariatric_guidance_ar must be present in clinical_guardrails");
  assert.equal(g.bariatric_guidance_ar, EXPECTED.bariatric_guidance_ar, "bariatric guidance text must be the designed text");
  assert.equal(program.intake_decision.plan_status, "MEDICAL_REVIEW_REQUIRED", "bariatric plan stays medically held");
  // The form's intermittent-fasting choice is still rejected for a sleeve client.
  assert.notEqual(program.nutrition_program?.targets?.diet_framework, "INTERMITTENT_FASTING", "fasting must stay rejected for bariatric clients");
  // (The 5-small-meals rule is pinned in the linkage test via the targets
  // layer; a medically held master build ships no meal count to check here.)
  for (const other of ["arthritis_guidance_ar", "celiac_guidance_ar", "insulin_pump_guidance_ar", "t1_athlete_guidance_ar"]) {
    assert.equal(g[other] ?? null, null, `BAR: ${other} must stay null`);
  }
});

test("B23-07: a held hip slot carries the replacement rule in writing; a mild ache regresses instead", () => {
  const held = build("HIP");
  const flags = held.training_program?.coach_review_flags || [];
  const hipHeld = flags.filter((f) => f.joint === "HIP");
  assert.ok(hipHeld.length > 0, "hip pain 5 must hold at least one hip slot");
  for (const f of hipHeld) {
    assert.ok(f.note_ar, "held hip slot must carry note_ar");
    assert.match(f.note_ar, /حماية الحوض/, "held hip note_ar must be the hip replacement rule");
  }
  // Mild ache (pain 3): no hip hold — the slot regresses and carries the mild cue.
  const mild = build("HIPMILD");
  const mildFlags = mild.training_program?.coach_review_flags || [];
  assert.equal(mildFlags.filter((f) => f.joint === "HIP").length, 0, "mild hip ache must not hold a slot");
  const cues = (mild.training_program?.weeks || [])
    .flatMap((w) => (w.sessions || []).flatMap((s) => (s.exercises || []).flatMap((e) => e.prescription?.injury_safety_cues_ar || e.injury_safety_cues_ar || [])));
  assert.ok(cues.some((c) => /ألم خفيف في الحوض/.test(c)), "mild hip regression must carry the HIP_MILD cue");
});

test("B23 clinical: the guidance reaches the coach — alerts and targets notes", () => {
  for (const [id, field] of Object.entries(CLIENT_FIELD)) {
    const program = build(id);
    const alerts = collectCoachAlerts(JSON.parse(JSON.stringify(program)));
    assert.ok(alerts.includes(EXPECTED[field]), `${id}: coach alerts must carry the ${field} text`);
  }
  // Targets notes: the COACH-held arthritis client gets its guidance in notes_ar.
  assert.ok(notesFor("ART").includes(EXPECTED.arthritis_guidance_ar), "ART: targets notes_ar must carry the arthritis guidance text");
  // Medically held clients (celiac+T1D, pump, T1 athlete, bariatric) refuse
  // new target calculation by design — the notes surface stays refused, not
  // silently served. That refusal is pre-existing, not a B23 change.
  for (const id of ["CEL", "PUMP", "T1A", "BAR"]) {
    assert.throws(() => notesFor(id), (e) => e.code === "MEDICAL_REVIEW_REQUIRED", `${id}: medically held client must refuse target calculation`);
  }
  // Control: a client with no condition gets no new guidance in either list.
  const controlAlerts = collectCoachAlerts(JSON.parse(JSON.stringify(build("C00"))));
  const controlNotes = notesFor("C00");
  for (const text of Object.values(EXPECTED)) {
    assert.ok(!controlAlerts.includes(text), "control client must not get new guidance in alerts");
    assert.ok(!controlNotes.includes(text), "control client must not get new guidance in notes_ar");
  }
});

test("B23 clinical: control client carries none of the new guidance anywhere", () => {
  const program = build("C00");
  const g = guardrails(program);
  for (const field of Object.keys(EXPECTED)) {
    assert.equal(g[field] ?? null, null, `control: ${field} must stay null`);
  }
  assert.ok(!decisionFlagCodes(program).includes("ARTHRITIS_REQUIRES_COACH_REVIEW"), "control: no arthritis flag");
  assert.ok(!decisionFlagCodes(program).includes("CELIAC_DISEASE_REQUIRES_COACH_REVIEW"), "control: no celiac flag");
  assert.ok(!decisionFlagCodes(program).includes("INSULIN_PUMP_REQUIRES_COACH_REVIEW"), "control: no pump flag");
});

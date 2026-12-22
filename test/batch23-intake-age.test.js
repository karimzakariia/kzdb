// B23 intake + age group: B23-18 milk/lactose split, B23-21 intake form
// package, B23-22 teen tier 16-17, B23-23 age gate 14-55, B23-24 smoking
// handling. Written fail-first: every new behaviour below fails on the
// union head (9bf7519) until the package lands.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";
import { evaluateIntake } from "../src/intake-decision-engine/index.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { assessServiceScope, MIN_TRAINEE_AGE } from "../src/api/services/serviceScope.js";
import { resolveHiitAtRisk, evaluateHiitSave } from "../src/api/utils/hiitSaveGuard.js";
import { MEDICAL_CONDITION_OPTIONS, DIETARY_PREFERENCE_OPTIONS } from "../frontend/src/pages/FullIntakeForm.constants.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "catalogs", "core-global-food-batch-v1.json"), "utf8"));
const CTX = Object.freeze({ system_time: "2026-10-21T00:00:00.000Z", assessmentDate: "2026-10-21" });
const FORM = fs.readFileSync(path.join(ROOT, "frontend", "src", "pages", "FullIntakeForm.jsx"), "utf8");
const SETTINGS = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "settings", "intake_questions.json"), "utf8"));

// DOB for a whole age on the assessment date (2026-10-21): 2012-06-15 is 14.
const dobFor = (age) => `${2026 - age}-06-15`;

function rawIntake(overrides = {}) {
  return {
    gender: "male", age: "30", height_cm: "178", weight_kg: "80",
    circumferences: { neck_cm: "40", waist_cm: "90", hips_cm: "" },
    primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE",
    dangerous_symptoms: ["NONE"],
    medical_conditions: {
      has_conditions: false, selected: [],
      bariatric: { is_operated: false, meal_capacity_grams: "150_200", dumping_syndrome: false },
      diabetes: { type: "type2", uses_insulin: false, hba1c: "" },
      favism_g6pd: false,
      female_cases: { is_pcos: false, is_lactating: false, is_postpartum: false },
      hypertension: false, gout: false,
    },
    injuries_map: { has_injuries: false, selected_areas: [] },
    religion: "MUSLIM",
    strict_allergies: [],
    meal_structure: { meals_count: "3_meals_snack", intermittent_fasting: "none" },
    sleep_schedule: { pattern: "regular_night", average_hours: "7_8", bedtime_hour: "23:00" },
    training_environment: "commercial_gym",
    training_logistics: { days_per_week: 3, experience_level: "intermediate", has_other_sports: false },
    recent_training: "ACTIVE",
    ...overrides,
  };
}

function withAge(age, consent) {
  return rawIntake({
    age: String(age),
    personal: { dateOfBirth: dobFor(age) },
    ...(consent
      ? { guardian: { consent: true, name: "Parent", phone: "01000000000" } }
      : { guardian: { consent: false, name: "", phone: "" } }),
  });
}

const canonical = (raw) => adaptIntakePayloadToCanonicalEngine(structuredClone(raw));
const decide = (raw) => evaluateIntake(canonical(raw), CTX);
const buildPlan = (raw) => buildMasterEngineV2({ intake: raw, evaluationContext: CTX, nutritionFoodCatalog: CATALOG, options: {} });
const flagCodes = (decision) => (decision.review_flags || []).map((f) => f.code);
const substances = (canon) => (canon.nutrition.allergies || []).map((a) => a.substance);
const intoleranceSubstances = (canon) => (canon.nutrition.intolerances || []).map((i) => i.substance);
const plannedFoodCodes = (program) => (program.nutrition_program.culinary_meals || [])
  .flatMap((m) => m.items.flatMap((it) => [it.food_code, ...(it.swaps || []).map((s) => s.food_code || s.code || s.id)]));

// ---------- B23-18: milk / lactose split ----------

test("B23-18: milk_allergy excludes all dairy and adds NO lactose intolerance", () => {
  const canon = canonical(rawIntake({ strict_allergies: ["milk_allergy"] }));
  assert.ok(substances(canon).includes("MILK"), "milk allergy carries MILK");
  assert.ok(substances(canon).includes("DAIRY"), "milk allergy carries DAIRY");
  assert.ok(!intoleranceSubstances(canon).includes("LACTOSE"), "a milk allergy is not a lactose intolerance");
  assert.ok((canon.nutrition.dislikedFoods || []).some((d) => /DAIRY|MILK|CHEESE|YOGURT/.test(d)), "dairy foods are disliked for a milk allergy");
});

test("B23-18: lactose_intolerance is a lactose intolerance only — dairy is NOT excluded", () => {
  const canon = canonical(rawIntake({ strict_allergies: ["lactose_intolerance"] }));
  assert.ok(intoleranceSubstances(canon).includes("LACTOSE"), "lactose intolerance carries LACTOSE");
  assert.ok(!substances(canon).includes("MILK"), "lactose-only must not exclude milk");
  assert.ok(!substances(canon).includes("DAIRY"), "lactose-only must not exclude dairy");
  assert.ok(!(canon.nutrition.dislikedFoods || []).some((d) => /^(DAIRY|MILK|CHEESE|YOGURT)/.test(d)), "no dairy food is disliked for lactose-only");
});

test("B23-18: legacy DAIRY_LACTOSE stays fail-closed — treated as a milk allergy, not as lactose-only", () => {
  // A legacy intake ticked the old combined pill. It must keep full dairy
  // exclusion (never regain dairy by being re-read as lactose-only).
  const canon = canonical(rawIntake({ strict_allergies: ["dairy_lactose"] }));
  assert.ok(substances(canon).includes("MILK"), "legacy dairy_lactose still carries MILK");
  assert.ok(substances(canon).includes("DAIRY"), "legacy dairy_lactose still carries DAIRY");
  assert.ok(intoleranceSubstances(canon).includes("LACTOSE"), "legacy dairy_lactose keeps its LACTOSE intolerance");
});

test("B23-18: a milk-allergic client gets no dairy on the served plate", () => {
  const program = buildPlan(rawIntake({ strict_allergies: ["milk_allergy"] }));
  const dairy = plannedFoodCodes(program).filter((c) => /MILK|DAIRY|CHEESE|YOGURT/.test(String(c)));
  assert.deepEqual(dairy, [], "no dairy food code on the plate for a milk allergy");
});

// ---------- B23-21: intake form package ----------

test("B23-21: condition pills are the 17-option list — arthritis and celiac in, renal out, insulin resistance split from diabetes (B38-1)", () => {
  const keys = MEDICAL_CONDITION_OPTIONS.map((c) => c.key);
  assert.equal(keys.length, 17, "17 condition pills");
  assert.ok(keys.includes("arthritis"), "arthritis pill present");
  assert.ok(keys.includes("celiac"), "celiac pill present");
  assert.ok(!keys.includes("renal"), "renal pill removed — kidney is out of scope as an offered choice");
  assert.equal(MEDICAL_CONDITION_OPTIONS.find((c) => c.key === "arthritis").label, "التهاب مفاصل");
  assert.equal(MEDICAL_CONDITION_OPTIONS.find((c) => c.key === "celiac").label, "سيلياك / حساسية القمح");
});

test("B23-21: no vegan option, no drug-allergy question", () => {
  assert.deepEqual(DIETARY_PREFERENCE_OPTIONS.map((o) => o.key), ["none", "vegetarian"]);
  assert.ok(!/drug.?allergy|حساسية دواء/i.test(FORM), "no drug-allergy question in the deep form");
  assert.ok(!SETTINGS.some((q) => /drug.?allergy|حساسية دواء/i.test(q.title_ar || "")), "no drug-allergy question in the settings JSON");
});

test("B23-21: women's cases have no pregnant / lactating pills — postpartum and PCOS stay", () => {
  assert.ok(!FORM.includes("{ key: 'pregnant'"), "pregnant pill removed from the form");
  assert.ok(!FORM.includes("{ key: 'is_lactating'"), "lactating pill removed from the form");
  assert.ok(FORM.includes("{ key: 'is_postpartum'"), "postpartum pill stays");
  assert.ok(FORM.includes("{ key: 'is_pcos'"), "PCOS pill stays");
});

test("B23-21: ankle is an injury area in the deep form", () => {
  assert.ok(FORM.includes("{ key: 'ankle'"), "ankle pill present in the injury areas");
});

test("B23-21: the deep form has a free-text 'other condition' field after the pills", () => {
  assert.ok(FORM.includes("other_condition_text"), "other-condition free-text field exists in the form");
});

test("B23-21: an unlisted condition in the free-text field holds for coach review, never auto-serves", () => {
  const raw = rawIntake({
    medical_conditions: {
      has_conditions: true, selected: [],
      bariatric: { is_operated: false, meal_capacity_grams: "150_200", dumping_syndrome: false },
      diabetes: { type: "type2", uses_insulin: false, hba1c: "" },
      favism_g6pd: false,
      female_cases: { is_pcos: false, is_lactating: false, is_postpartum: false },
      hypertension: false, gout: false,
      other_condition_text: "حالة جلدية غير مذكورة",
    },
  });
  const canon = canonical(raw);
  assert.ok((canon.medical.unclassifiedText || []).some((t) => /جلدية/.test(t)), "the free text reaches unclassifiedText");
  const decision = decide(raw);
  assert.equal(decision.plan_status, "COACH_REVIEW_REQUIRED", "an unlisted condition waits for the coach");
  assert.ok(flagCodes(decision).includes("UNCLASSIFIED_FREE_TEXT"), "unclassified free-text flag present");
});

test("B23-21: settings JSON medical_conditions is the 17-option deep-form list, OTHER stays, pregnancy question dropped", () => {
  const q = SETTINGS.find((item) => item.id === "medical_conditions");
  assert.ok(q, "medical_conditions question exists in the settings JSON");
  const values = (q.options || []).map((o) => o.value);
  for (const key of MEDICAL_CONDITION_OPTIONS.map((c) => c.key)) {
    assert.ok(values.includes(key), `settings list carries the deep-form key ${key}`);
  }
  assert.ok(!values.includes("renal"), "settings list has no renal");
  assert.ok(!values.includes("KIDNEY_CONDITION"), "settings list has no legacy KIDNEY_CONDITION");
  assert.ok(values.includes("OTHER"), "OTHER stays in the settings JSON");
  assert.ok(values.includes("NONE"), "NONE stays in the settings JSON");
  assert.ok(!SETTINGS.some((item) => item.id === "female_pregnancy"), "female_pregnancy question dropped entirely");
  const allergyQ = SETTINGS.find((item) => item.id === "allergies_and_dislikes");
  assert.ok((allergyQ.options || []).some((o) => o.value === "LACTOSE_INTOLERANCE"), "settings allergies offer a lactose-intolerance option");
  assert.ok((allergyQ.options || []).some((o) => o.value === "DAIRY"), "settings allergies keep DAIRY (milk allergy, fail-closed)");
});

test("B23-21: the adapter still accepts the old UPPER_SNAKE keys for legacy intakes", () => {
  const canon = canonical(rawIntake({
    medical_conditions: { has_conditions: true, selected: ["HYPERTENSION", "DIABETES", "KIDNEY_CONDITION"] },
  }));
  const codes = (canon.medical.conditions || []).map((c) => c.conditionCode);
  assert.ok(codes.includes("HYPERTENSION"), "legacy HYPERTENSION still maps");
  assert.ok(codes.includes("DIABETES"), "legacy DIABETES still maps");
  assert.ok(codes.includes("KIDNEY_CONDITION"), "legacy KIDNEY_CONDITION still maps (engine backstop)");
});

test("B23-21: sesame, mango and strawberry get normalized allergy substances", () => {
  const sesame = canonical(rawIntake({ strict_allergies: ["sesame_seeds"] }));
  assert.ok(substances(sesame).includes("SESAME"), "sesame_seeds normalizes to SESAME");
  const mango = canonical(rawIntake({ strict_allergies: ["tropical_fruits_mango"] }));
  assert.ok(substances(mango).includes("MANGO"), "tropical_fruits_mango normalizes to MANGO");
  const berries = canonical(rawIntake({ strict_allergies: ["strawberries_berries"] }));
  assert.ok(substances(berries).includes("STRAWBERRY"), "strawberries_berries normalizes to STRAWBERRY");
  assert.ok(substances(berries).includes("BERRIES"), "strawberries_berries normalizes to BERRIES");
});

// ---------- B23-22: teen tier 16-17 ----------

test("B23-22: a 16-year-old with guardian consent gets the teen tier and coach review", () => {
  const decision = decide(withAge(16, true));
  assert.equal(decision.plan_status, "COACH_REVIEW_REQUIRED", "first teen plan waits for the coach");
  assert.ok(flagCodes(decision).includes("TEEN_TIER"), "TEEN_TIER flag present");
});

test("B23-22: a 17-year-old with guardian consent is in the teen tier too", () => {
  const decision = decide(withAge(17, true));
  assert.equal(decision.plan_status, "COACH_REVIEW_REQUIRED");
  assert.ok(flagCodes(decision).includes("TEEN_TIER"), "TEEN_TIER flag present at 17");
});

test("B23-22: a 16-year-old without guardian consent is blocked", () => {
  const decision = decide(withAge(16, false));
  assert.equal(decision.plan_status, "BLOCKED");
  assert.ok(flagCodes(decision).includes("MINOR_WITHOUT_GUARDIAN_CONSENT"));
});

test("B23-22: the teen tier changes no load — an intermediate 16-year-old gets no forced intro week", () => {
  const program = buildPlan(withAge(16, true));
  assert.equal(program.intake_decision.plan_status, "COACH_REVIEW_REQUIRED");
  assert.ok(flagCodes(program.intake_decision).includes("TEEN_TIER"));
  assert.equal(program.training_program.weeks.length > 0, true, "a teen plan is served");
  assert.equal(program.intake_decision.training_decision.intro_week_required, false, "no forced intro week for an intermediate teen");
});

// ---------- B23-23: age gate 14-55 ----------

test("B23-23: the service starts at 14 — MIN_TRAINEE_AGE is 14", () => {
  assert.equal(MIN_TRAINEE_AGE, 14, "service starts at 14, not 12");
  assert.equal(assessServiceScope({ age: "13" }).supported, false, "13 is too young");
  assert.ok(assessServiceScope({ age: "13" }).cases.includes("TOO_YOUNG"), "13 carries TOO_YOUNG");
  assert.equal(assessServiceScope({ age: "14" }).supported, true, "14 is in scope");
});

test("B23-23: the service ends at 55 — 56 is out of scope", () => {
  assert.equal(assessServiceScope({ age: "55" }).supported, true, "55 is in scope");
  assert.equal(assessServiceScope({ age: "56" }).supported, false, "56 is out of scope");
  assert.ok(assessServiceScope({ age: "56" }).cases.includes("OUT_OF_SCOPE_AGE"), "56 carries OUT_OF_SCOPE_AGE");
});

test("B23-23: 13 with guardian consent is blocked TOO_YOUNG, not coach-reviewed", () => {
  const decision = decide(withAge(13, true));
  assert.equal(decision.plan_status, "BLOCKED", "under 14 is blocked even with consent");
  assert.ok(flagCodes(decision).includes("TOO_YOUNG"), "TOO_YOUNG flag present");
});

test("B23-23: 14 and 15 with consent are the supervised tier — guardian consent plus coach review", () => {
  for (const age of [14, 15]) {
    const decision = decide(withAge(age, true));
    assert.equal(decision.plan_status, "COACH_REVIEW_REQUIRED", `${age} waits for the coach`);
    assert.ok(flagCodes(decision).includes("SUPERVISED_MINOR"), `${age} carries SUPERVISED_MINOR`);
    assert.ok(flagCodes(decision).includes("MINOR_REQUIRES_SEPARATE_PATH"), `${age} keeps the separate minor path`);
  }
});

test("B23-23: 55 is an adult — no age flag, no age block", () => {
  const decision = decide(withAge(55, true));
  assert.ok(!["BLOCKED"].includes(decision.plan_status), "55 is not blocked");
  assert.ok(!flagCodes(decision).includes("TOO_YOUNG"), "no TOO_YOUNG at 55");
  assert.ok(!flagCodes(decision).includes("OUT_OF_SCOPE_AGE"), "no OUT_OF_SCOPE_AGE at 55");
  assert.ok(!flagCodes(decision).includes("TEEN_TIER"), "no teen tier at 55");
  assert.ok(!flagCodes(decision).includes("SUPERVISED_MINOR"), "no supervised tier at 55");
});

test("B23-23: over 55 is gated at the service scope, not in the engine", () => {
  // The 55 cap is an intake gate (serviceScope), not an engine block: the
  // engine still serves legacy over-55 clients already in the system (with
  // the Q13 elderly guard). A block in the safety rules would stop RC1 (75)
  // and the elderly census clients engine-direct.
  const scope56 = assessServiceScope({ age: "56" });
  assert.equal(scope56.supported, false, "56 is out of scope at intake");
  assert.ok(scope56.cases.includes("OUT_OF_SCOPE_AGE"), "56 carries OUT_OF_SCOPE_AGE at intake");
  const decision = decide(withAge(56, true));
  assert.ok(!flagCodes(decision).includes("OUT_OF_SCOPE_AGE"), "the engine does not block a 56-year-old");
  assert.ok(!["BLOCKED"].includes(decision.plan_status), "a 56-year-old is not blocked by the engine");
});

test("B23-23: a 75-year-old through the engine directly is unaffected by the gate", () => {
  // The gate fires at intake / service-scope time. A direct engine run
  // (the RC1 path) still builds — the elderly guards apply, the age gate does not block.
  const program = buildPlan(withAge(75, true));
  assert.ok(program.nutrition_program, "a 75-year-old plan still builds");
  assert.ok(!flagCodes(program.intake_decision).includes("OUT_OF_SCOPE_AGE"), "no age-gate block on a direct engine run");
});

// ---------- B23-24: smoking handling ----------

test("B23-24: the form asks about smoking and the fatigue baseline near sleep", () => {
  assert.ok(FORM.includes("smoking_status"), "smoking question exists in the deep form");
  assert.ok(FORM.includes("cigarettes_per_day"), "cigarettes-per-day field exists in the deep form");
  assert.ok(FORM.includes("قيّم مستوى تعبك وتعافيك اليوم من ٠ لـ ١٠"), "fatigue question uses the exact agreed text");
  const smokingQ = SETTINGS.find((item) => item.id === "smoking_status");
  assert.ok(smokingQ, "smoking question exists in the settings JSON");
  assert.deepEqual((smokingQ.options || []).map((o) => o.value), ["no", "ex-smoker", "current"]);
});

test("B23-24: a current smoker gets the coach-review flag and the Zone 2 cap", () => {
  const raw = rawIntake({ smoking_status: "current", cigarettes_per_day: 20 });
  const canon = canonical(raw);
  assert.equal(canon.medical.smokingStatus, "CURRENT", "smoking status carried as CURRENT");
  assert.equal(canon.medical.cigarettesPerDay, 20, "cigarettes per day recorded");
  const decision = decide(raw);
  assert.equal(decision.plan_status, "COACH_REVIEW_REQUIRED", "a current smoker waits for the coach");
  assert.ok(flagCodes(decision).includes("CURRENT_SMOKER_COACH_REVIEW"), "smoker coach-review flag present");
  const program = buildPlan(raw);
  const guards = program.cardio_program.clinical_guardrails;
  assert.equal(guards.hiit_banned, true, "HIIT banned for a current smoker");
  assert.equal(guards.preferred_modality, "LISS_ZONE_2", "cardio capped at Zone 2");
  assert.equal(guards.smoking_guard_active, true, "smoking guard active");
  assert.ok(/التدخين/.test(guards.guidance_ar || ""), "guidance names smoking as the reason");
});

test("B23-24: an ex-smoker is recorded only — no flag, no cap", () => {
  const raw = rawIntake({ smoking_status: "ex-smoker", cigarettes_per_day: 0 });
  const canon = canonical(raw);
  assert.equal(canon.medical.smokingStatus, "EX_SMOKER", "ex-smoker carried as EX_SMOKER");
  const decision = decide(raw);
  assert.ok(!flagCodes(decision).includes("CURRENT_SMOKER_COACH_REVIEW"), "no smoker flag for an ex-smoker");
  const program = buildPlan(raw);
  assert.equal(program.cardio_program.clinical_guardrails.smoking_guard_active, false, "no smoking guard for an ex-smoker");
  assert.equal(program.cardio_program.clinical_guardrails.hiit_banned, false, "no HIIT ban for an ex-smoker");
});

test("B23-24: a non-smoker is clean", () => {
  const decision = decide(rawIntake({ smoking_status: "no" }));
  assert.ok(!flagCodes(decision).includes("CURRENT_SMOKER_COACH_REVIEW"), "no smoker flag for a non-smoker");
});

test("B23-24: cigarettes per day is recorded and drives nothing by itself", () => {
  const light = decide(rawIntake({ smoking_status: "current", cigarettes_per_day: 1 }));
  const heavy = decide(rawIntake({ smoking_status: "current", cigarettes_per_day: 40 }));
  assert.equal(flagCodes(light).includes("CURRENT_SMOKER_COACH_REVIEW"), true);
  assert.equal(flagCodes(heavy).includes("CURRENT_SMOKER_COACH_REVIEW"), true);
  assert.equal(canonical(rawIntake({ smoking_status: "current", cigarettes_per_day: 1 })).medical.cigarettesPerDay, 1);
  assert.equal(canonical(rawIntake({ smoking_status: "current", cigarettes_per_day: 40 })).medical.cigarettesPerDay, 40);
});

test("B23-24: the HIIT save guard blocks HIIT for a current smoker", () => {
  const risk = resolveHiitAtRisk({ smokingStatus: "current" });
  assert.equal(risk.atRisk, true, "a current smoker is at risk for HIIT");
  assert.ok(risk.reasons.includes("CURRENT_SMOKER"), "CURRENT_SMOKER reason present");
  const blocked = evaluateHiitSave({ cardio: { modality: "HIIT" }, smokingStatus: "current" });
  assert.equal(blocked.blocked, true, "a HIIT save is refused for a current smoker");
  assert.equal(blocked.reason_code, "HIIT_NOT_ALLOWED_FOR_AT_RISK");
  const exSmoker = resolveHiitAtRisk({ smokingStatus: "ex-smoker" });
  assert.equal(exSmoker.atRisk, false, "an ex-smoker is not at risk for HIIT");
  const healthy = evaluateHiitSave({ cardio: { modality: "HIIT" } });
  assert.equal(healthy.blocked, false, "a healthy client keeps HIIT");
});

// ---------- B23-21 (fatigue baseline): coach-visible, never fed to adaptation ----------

test("B23-21: the intake fatigue baseline is carried with its measured date", () => {
  const raw = rawIntake({ intake_fatigue_baseline: 3, intake_fatigue_measured_at: "2026-10-21" });
  const canon = canonical(raw);
  assert.equal(canon.lifestyle.intake_fatigue_baseline, 3, "baseline carried");
  assert.equal(canon.lifestyle.intake_fatigue_measured_at, "2026-10-21", "measured date carried");
});

test("B23-21: the intake fatigue baseline never feeds the adaptation fatigue score", () => {
  // B23-11: the live fatigue score comes from check-ins only and expires
  // after 7 days. An intake-time baseline of 0 (worst recovery) must not
  // change the training weeks at all.
  const withBaseline = buildPlan(rawIntake({ intake_fatigue_baseline: 0, intake_fatigue_measured_at: "2026-10-21" }));
  const withoutBaseline = buildPlan(rawIntake({}));
  assert.deepEqual(withBaseline.training_program, withoutBaseline.training_program, "training weeks identical with a 0 baseline");
  assert.deepEqual(withBaseline.cardio_program, withoutBaseline.cardio_program, "cardio identical with a 0 baseline");
});

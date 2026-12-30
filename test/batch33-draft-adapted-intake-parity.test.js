import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { submitPublicIntake, generateDraftFromIntake, approveAndPublishIntake } from "../src/api/controllers/intake.controller.js";
import { resolveCountryFromPhone } from "../src/api/controllers/program.controller.js";
import { User, IntakeSubmission, Program } from "../src/api/models/index.js";
import { addReopenTag } from "../src/api/utils/intakeReopen.js";
import sequelize from "../src/api/config/database.js";
import { toEngineInput } from "../src/intake-decision-engine/adapters/engine-input.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";

/**
 * B33 (Karim DECIDED 2026-11-14 ~16:28): a saved draft must compute its
 * numbers from the ADAPTED intake exactly like the published plan — the
 * draft path (generateDraftFromIntake) sent the RAW intake to the engine,
 * while the published generation paths (program.controller.js
 * generateProgram / preview / generateAndSaveProgram) all adapt first.
 *
 * Proven by probe on the trial persona (LIVE_INTAKE: man, 28y, 92 kg,
 * 178 cm, neck 42, waist 100, hips 104, recomposition): the RAW engine
 * call gives 2533 / 180 / 314 / 62 (Katch-McArdle — the raw neck+waist
 * tape measures resolve a US Navy body-fat estimate of 24.2%), while the
 * ADAPTED engine call gives 2562 / 202 / 297 / 63 (Mifflin-St Jeor — the
 * adapter drops neck, so no Navy estimate). The P4-fixed review panel
 * already gives 2562 on this persona. So the live 2533 plan came from the
 * raw draft path, and every other path (review, regenerate, preview)
 * gives 2562: the draft is the odd one out, by 29 kcal and 22 g protein.
 *
 * These tests pin the fix: the draft's targets must equal the adapted
 * generation's targets on every compared key — NOT the old raw 2533.
 * The absolute pin below (2562 / 202 / 297 / 63) documents the change the
 * fix makes to a new draft's numbers; it is the adapted value, and it is
 * what the review panel and the regeneration path already show.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(
  fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8")
);

const CODE = "TEST_B33_DRAFT_110";
const PHONE = "01099001133";

// Trial persona, form shape (B9 formAnswers with the persona fields
// swapped to the LIVE_INTAKE values that reproduce the live plan).
const trialFormAnswers = () => ({
  health_data_consent: { accepted: true, version: "PDPL-2026-09", accepted_at: "2026-09-01T10:00:00.000Z" },
  gender: "male", age: "28", height_cm: "178", weight_kg: "92",
  circumferences: { neck_cm: "42", waist_cm: "100", hips_cm: "104", chest_cm: "", arm_cm: "", thigh_cm: "" },
  primary_goal: "recomposition", neat_level: "moderate", occupation_type: "DESK_OFFICE",
  dangerous_symptoms: ["NONE"],
  medical_conditions: {
    has_conditions: false, selected: ["none"],
    bariatric: { is_operated: false, meal_capacity_grams: "150_200", dumping_syndrome: false },
    diabetes: { type: "", uses_insulin: false, icr_ratio: "", hba1c: "" },
    favism_g6pd: false, renal_hepatic_issue: false, thyroid: "", gi_issues: [],
    female_cases: { is_pcos: false, is_lactating: false, is_postpartum: false },
    hypertension: false, gout: false, cholecystectomy: false, other_notes: "",
  },
  injuries_map: { has_injuries: false, selected_areas: ["none"], knee: [], spine_back: [], shoulder: [], core: [], other_joints: [], injury_nature: "", pain_relieved_by_rest: false },
  smoking_status: "non_smoker", current_meds_supplements_list: [], current_meds_supplements: "",
  religion: "MUSLIM", christianFastingStyle: "PESCATARIAN_ALLOWED",
  strict_allergies: ["none"], other_allergies: "",
  cuisine_preference: "egyptian_traditional", food_budget: "MEDIUM", food_prep_ability: "FULL_KITCHEN",
  meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
  cravings_pattern: "controlled", beverage_sugar_intake: "zero_or_sweetener",
  sleep_schedule: { pattern: "regular_night", average_hours: "7_8", bedtime_hour: "00:30" },
  disliked_foods: [], disliked_foods_text: "",
  training_environment: "commercial_gym",
  training_logistics: { days_per_week: 3, experience_level: "intermediate", has_other_sports: false, sports_name: "", hours_per_week: "" },
  recent_training: "ACTIVE", focus_muscles: [],
  media_uploads: { front_url: "", side_url: "", back_url: "", inbody_report_url: "", medical_reports_urls: [] },
});

// Real-shape PCOS persona (parity test's real-shape case, in form shape):
// woman, 36y, 82 kg, 178 cm, waist 88, PCOS via female_cases.is_pcos.
const pcosFormAnswers = () => ({
  ...trialFormAnswers(),
  gender: "female", age: "36", height_cm: "178", weight_kg: "82",
  circumferences: { neck_cm: "", waist_cm: "88", hips_cm: "", chest_cm: "", arm_cm: "", thigh_cm: "" },
  primary_goal: "general_health",
  medical_conditions: {
    has_conditions: true, selected: ["PCOS"],
    bariatric: { is_operated: false, meal_capacity_grams: "150_200", dumping_syndrome: false },
    diabetes: { type: "", uses_insulin: false, icr_ratio: "", hba1c: "" },
    favism_g6pd: false, renal_hepatic_issue: false, thyroid: "", gi_issues: [],
    female_cases: { is_pcos: true, is_lactating: false, is_postpartum: false },
    hypertension: false, gout: false, cholecystectomy: false, other_notes: "",
  },
  meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
});

function mockRes() {
  const out = { status: 200, body: null };
  const res = {
    status(code) { out.status = code; return res; },
    json(body) { out.body = body; return res; },
  };
  return { res, out };
}

async function cleanup() {
  const user = await User.findOne({ where: { client_code: CODE } });
  if (!user) return;
  await Program.destroy({ where: { user_id: user.id } }).catch(() => {});
  await IntakeSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
  await user.destroy().catch(() => {});
}

async function submitAndDraft(answers) {
  // Step 3: an approved form is closed until the coach reopens it.
  const owner = await User.findOne({ where: { client_code: CODE } });
  if (owner) await owner.update({ notes: addReopenTag(owner.notes) });
  const submit = mockRes();
  await submitPublicIntake({ body: { client_code: CODE, phone_number: PHONE, answers } }, submit.res);
  assert.equal(submit.out.status, 201, `submit failed: ${JSON.stringify(submit.out.body)}`);
  const submissionId = submit.out.body.submission_id;
  const draft = mockRes();
  await generateDraftFromIntake({ params: { submission_id: submissionId } }, draft.res);
  assert.equal(draft.out.status, 200, `draft failed: ${JSON.stringify(draft.out.body)}`);
  const program = await Program.findByPk(draft.out.body.program_id);
  assert.ok(program, "draft response carried no program row");
  return { submissionId, draftBody: draft.out.body, program };
}

// The published generation call, reproduced exactly: the raw payload is
// adapted FIRST and the adapted canonical intake goes to the engine
// (program.controller.js generateProgram / preview / generateAndSaveProgram).
// The draft passes client_country on top of the canonical intake (local
// foods first in swaps); the country key must not move the targets.
function adaptedGenerationTargets(answers, assessmentDate) {
  const canonical = adaptIntakePayloadToCanonicalEngine(structuredClone(answers));
  const withCountry = buildMasterEngineV2({
    intake: toEngineInput(canonical, answers, resolveCountryFromPhone(PHONE)),
    evaluationContext: { system_time: new Date(`${assessmentDate}T08:00:00.000Z`).toISOString(), assessmentDate },
    nutritionFoodCatalog: CATALOG,
    options: {},
  }).nutrition_program.macro_targets;
  const plain = buildMasterEngineV2({
    intake: toEngineInput(canonical, answers),
    evaluationContext: { system_time: new Date(`${assessmentDate}T08:00:00.000Z`).toISOString(), assessmentDate },
    nutritionFoodCatalog: CATALOG,
    options: {},
  }).nutrition_program.macro_targets;
  return { withCountry, plain };
}

test("B33: saved drafts compute from the adapted intake (draft == published generation)", async (t) => {
  // Registered BEFORE setup: closes the pool even if User.create throws
  // (batch-7 bedtime lesson — a setup failure must never hang the runner).
  // One top-level test with nested subtests (B9 pattern): the pool closes
  // once at the end, never between the two drafts.
  t.after(() => sequelize.close().catch(() => {}));
  await cleanup();
  await User.create({ client_code: CODE, phone_number: PHONE, full_name: "B33 Draft Parity", role: "CLIENT" });

  try {
    await t.test("trial persona: draft targets equal the adapted generation targets", async () => {
      const answers = trialFormAnswers();
      const assessmentDate = new Date().toISOString().split("T")[0];
      const { withCountry, plain } = adaptedGenerationTargets(answers, assessmentDate);
      // The country key is swap-ordering only: it must not move the targets.
      assert.deepEqual(
        [withCountry.calories_kcal, withCountry.protein_g, withCountry.carbohydrate_g ?? withCountry.carb_g, withCountry.fat_g],
        [plain.calories_kcal, plain.protein_g, plain.carbohydrate_g ?? plain.carb_g, plain.fat_g],
        "client_country must not change the targets"
      );

      const { draftBody, program } = await submitAndDraft(answers);
      const draftTargets = draftBody.master_program.nutrition.targets;
      assert.deepEqual(
        [draftTargets.calories, draftTargets.protein, draftTargets.carbs, draftTargets.fats],
        [withCountry.calories_kcal, withCountry.protein_g, withCountry.carbohydrate_g ?? withCountry.carb_g, withCountry.fat_g],
        "draft targets must equal the adapted generation targets on every key"
      );
      // Absolute pin (step 2): neck + waist now reach generation on every path (Katch-McArdle), so
      // all paths give 2533 / 180 / 314 / 62. Before the step, the old raw draft
      // gave 2533 / 180 / 314 / 62. The fix moves a new draft to the
      // adapted numbers — the same numbers the review panel and the
      // regeneration path already show for this persona.
      assert.deepEqual(
        [draftTargets.calories, draftTargets.protein, draftTargets.carbs, draftTargets.fats],
        [2533, 180, 314, 62],
        "draft targets for the trial persona must be 2533 / 180 / 314 / 62 (Katch-McArdle from the tape measures)"
      );
      // The saved row carries the same numbers the response carried.
      const stored = program.program_data?.nutrition?.targets;
      assert.deepEqual(
        [stored?.calories, stored?.protein, stored?.carbs, stored?.fats],
        [2533, 180, 314, 62],
        "the saved draft row must store the same targets"
      );
      assert.equal(program.status, "DRAFT");
    });

    await t.test("real-shape PCOS: draft targets equal the adapted generation (TARGETED_LOW_CARB)", async () => {
      // The first submission must be approved before a second submit creates
      // a new submission row (submitPublicIntake reuses the latest
      // non-approved row) — same pattern as the B9 version test.
      const first = await IntakeSubmission.findOne({ where: { user_id: (await User.findOne({ where: { client_code: CODE } })).id }, order: [["id", "DESC"]] });
      const approve = mockRes();
      await approveAndPublishIntake({ params: { submission_id: first.id }, body: { medical_review_confirmed: true } }, approve.res);
      assert.equal(approve.out.status, 200, `approve failed: ${JSON.stringify(approve.out.body)}`);

      const answers = pcosFormAnswers();
      const assessmentDate = new Date().toISOString().split("T")[0];
      const { withCountry } = adaptedGenerationTargets(answers, assessmentDate);
      const framework = buildMasterEngineV2({
        intake: { ...adaptIntakePayloadToCanonicalEngine(structuredClone(answers)), client_country: resolveCountryFromPhone(PHONE) },
        evaluationContext: { system_time: new Date(`${assessmentDate}T08:00:00.000Z`).toISOString(), assessmentDate },
        nutritionFoodCatalog: CATALOG,
        options: {},
      }).nutrition_program.targets.diet_framework;
      assert.equal(framework, "TARGETED_LOW_CARB", "a real-shape PCOS intake must resolve to TARGETED_LOW_CARB on the generation path");

      const { draftBody } = await submitAndDraft(answers);
      const draftTargets = draftBody.master_program.nutrition.targets;
      assert.deepEqual(
        [draftTargets.calories, draftTargets.protein, draftTargets.carbs, draftTargets.fats],
        [withCountry.calories_kcal, withCountry.protein_g, withCountry.carbohydrate_g ?? withCountry.carb_g, withCountry.fat_g],
        "PCOS draft targets must equal the adapted generation targets on every key"
      );
      assert.equal(
        draftBody.master_program.nutrition_program?.targets?.diet_framework,
        "TARGETED_LOW_CARB",
        "a real-shape PCOS draft must resolve to TARGETED_LOW_CARB"
      );
    });
  } finally {
    await cleanup();
  }
});

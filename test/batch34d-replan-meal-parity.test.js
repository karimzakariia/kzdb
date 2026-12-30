import test from "node:test";
import assert from "node:assert/strict";

import { submitPublicIntake, generateDraftFromIntake } from "../src/api/controllers/intake.controller.js";
import { getActiveProgramByUserId, updateCustomProgram } from "../src/api/controllers/program.controller.js";
import { mergeAdaptedPlanIntoProgram } from "../src/api/utils/planMergeEngine.js";
import { mealTotalsFromItems } from "../frontend/src/utils/mealTotals.js";
import { User, IntakeSubmission, Program, CheckinSubmission, Notification } from "../src/api/models/index.js";
import { addReopenTag } from "../src/api/utils/intakeReopen.js";
import sequelize from "../src/api/config/database.js";

/**
 * B34-D (retest-3 fix batch D): on the RE-PLAN path the client app served
 * a meal generation that did not belong to the published targets (live
 * case, client 1002: app meals summed 2301 kcal against a 2533 kcal
 * target, while the editor showed 2536). Fresh first plans matched
 * exactly. The generations crossed because the editor loaded one row
 * (the ACTIVE plan) while publish overwrote another (the fresh DRAFT),
 * and the stored row ended up with one generation's targets and another
 * generation's meals.
 *
 * Batch A made the editor load the pending draft; this suite pins the
 * end-to-end invariant on the real controller sequence — intake, draft,
 * editor load, publish, client read, then a SECOND intake and re-plan —
 * plus the check-in adaptation merge: at every step the meals the client
 * is served must sum to the targets they are served with (within the
 * small rounding the generator itself produces, never a generation gap).
 */

const CODE = "B34D_CLIENT";
const CODE_COACH = "B34D_COACH";
const PHONE = "01099003441";
const PHONE_COACH = "01099003442";
const TOLERANCE_KCAL = 75;

function mockRes() {
  const out = { status: 200, body: null };
  const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; return res; } };
  return { res, out };
}

async function cleanupUser(user) {
  if (!user) return;
  await CheckinSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
  await Notification.destroy({ where: { user_id: user.id } }).catch(() => {});
  await Program.destroy({ where: { user_id: user.id } }).catch(() => {});
  await IntakeSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
  await user.destroy().catch(() => {});
}

async function cleanupAll() {
  for (const code of [CODE, CODE_COACH]) {
    await cleanupUser(await User.findOne({ where: { client_code: code } }).catch(() => null));
  }
  for (const phone of [PHONE, PHONE_COACH]) {
    await cleanupUser(await User.findOne({ where: { phone_number: phone } }).catch(() => null));
  }
}

test.beforeEach(async () => { await cleanupAll(); });
test.after(async () => { await cleanupAll(); await sequelize.close().catch(() => {}); });

// Trial persona, form shape (the B33 fixture) plus the cardio section.
const trialFormAnswers = (overrides = {}) => ({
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
  cardio: { walkingAbility: "EASY", maxSessionsPerWeek: 3, maxDurationMinutes: 30, additionalSports: [] },
  average_daily_steps: "6000_9000",
  training_environment: "commercial_gym",
  training_logistics: { days_per_week: 3, experience_level: "intermediate", has_other_sports: false, sports_name: "", hours_per_week: "" },
  recent_training: "ACTIVE", focus_muscles: [],
  media_uploads: { front_url: "", side_url: "", back_url: "", inbody_report_url: "", medical_reports_urls: [] },
  ...overrides,
});

function sumServedMeals(body) {
  const meals = body.master_program?.nutrition_program?.culinary_meals || [];
  return meals.reduce((acc, m) => {
    const t = mealTotalsFromItems(m.items || []);
    return acc + t.calories;
  }, 0);
}

async function submitAndDraft(answers) {
  // Step 3: an approved form is closed until the coach reopens it.
  const owner = await User.findOne({ where: { client_code: CODE } });
  if (owner) await owner.update({ notes: addReopenTag(owner.notes) });
  const submit = mockRes();
  await submitPublicIntake({ body: { client_code: CODE, phone_number: PHONE, answers } }, submit.res);
  assert.equal(submit.out.status, 201, `submit failed: ${JSON.stringify(submit.out.body)}`);
  const draft = mockRes();
  await generateDraftFromIntake({ params: { submission_id: submit.out.body.submission_id } }, draft.res);
  assert.equal(draft.out.status, 200, `draft failed: ${JSON.stringify(draft.out.body)}`);
  return { submissionId: submit.out.body.submission_id, programId: draft.out.body.program_id };
}

async function staffRead(coach) {
  const res = mockRes();
  await getActiveProgramByUserId(
    { user: { id: coach.id, role: "COACH" }, dbUser: { id: coach.id, role: "COACH" }, params: { user_id: CODE } },
    res.res
  );
  assert.equal(res.out.status, 200, JSON.stringify(res.out.body));
  return res.out.body;
}

async function clientRead(client) {
  const res = mockRes();
  await getActiveProgramByUserId(
    { user: { id: client.id, role: "CLIENT" }, dbUser: { id: client.id, role: "CLIENT" }, params: { user_id: CODE } },
    res.res
  );
  assert.equal(res.out.status, 200, JSON.stringify(res.out.body));
  return res.out.body;
}

async function publishEditorData(coach, programData) {
  const res = mockRes();
  await updateCustomProgram(
    {
      user: { id: coach.id, role: "COACH" }, dbUser: { id: coach.id, role: "COACH" },
      body: { client_code: CODE, program_data: programData, publish: true, is_published: true, medical_review_confirmed: true },
    },
    res.res
  );
  assert.equal(res.out.status, 200, `publish failed: ${JSON.stringify(res.out.body)}`);
  return res.out.body;
}

test("B34-D: first publish and re-plan publish both serve meals that sum to the served targets", async () => {
  const coach = await User.create({ client_code: CODE_COACH, phone_number: PHONE_COACH, full_name: "كوتش تجريبي", role: "COACH", subscription_package: "MAX" });
  const client = await User.create({ client_code: CODE, phone_number: PHONE, full_name: "عميل تجريبي", role: "CLIENT", subscription_package: "MAX" });

  // First plan: intake -> draft -> the editor loads the draft through the
  // reader (batch A) -> publish exactly what the editor holds. With no
  // ACTIVE plan yet, the reader serves the draft itself as master_program.
  const first = await submitAndDraft(trialFormAnswers());
  const staffFirst = await staffRead(coach);
  const editorFirst = staffFirst.pending_draft_program || staffFirst.master_program;
  assert.ok(editorFirst, "the editor must receive the draft data");
  await publishEditorData(coach, editorFirst);

  const clientFirst = await clientRead(client);
  const targetFirst = clientFirst.master_program?.nutrition?.targets?.calories;
  const mealsFirst = sumServedMeals(clientFirst);
  assert.ok(Math.abs(mealsFirst - targetFirst) <= TOLERANCE_KCAL,
    `first plan: served meals ${mealsFirst} must sum to the served target ${targetFirst}`);

  // Re-plan: the client submits a new intake (the first is approved, as
  // in production) -> new draft -> editor loads THAT draft -> publish.
  await IntakeSubmission.update({ status: "APPROVED" }, { where: { id: first.submissionId } });
  const second = await submitAndDraft(trialFormAnswers({ weight_kg: "89" }));
  const staffSecond = await staffRead(coach);
  assert.ok(staffSecond.pending_draft_program, "the editor must receive the re-plan draft");
  assert.equal(staffSecond.pending_draft_id, second.programId, "the pending draft is the NEW draft row");
  await publishEditorData(coach, staffSecond.pending_draft_program);

  const clientSecond = await clientRead(client);
  const targetSecond = clientSecond.master_program?.nutrition?.targets?.calories;
  const mealsSecond = sumServedMeals(clientSecond);
  assert.ok(Math.abs(mealsSecond - targetSecond) <= TOLERANCE_KCAL,
    `re-plan: served meals ${mealsSecond} must sum to the served target ${targetSecond} (the live defect served 2301 against 2533)`);
});

test("B34-D: the check-in adaptation merge keeps the stored meals on the adapted targets", async () => {
  const client = await User.create({ client_code: CODE, phone_number: PHONE, full_name: "عميل تجريبي", role: "CLIENT", subscription_package: "MAX" });
  const { programId } = await submitAndDraft(trialFormAnswers());
  const program = await Program.findByPk(programId);
  const stored = typeof program.program_data === "string" ? JSON.parse(program.program_data) : program.program_data;
  const t0 = stored.nutrition_program.macro_targets;

  // The plateau branch's own output shape: -125 kcal, protein held.
  const merged = mergeAdaptedPlanIntoProgram(stored, {
    adapted_nutrition: {
      target_calories_kcal: t0.calories_kcal - 125,
      protein_g: t0.protein_g,
      carbohydrate_g: t0.carbohydrate_g - 31,
      fat_g: t0.fat_g,
    },
  });
  const mergedMeals = (merged.nutrition_program.culinary_meals || []).reduce((acc, m) => acc + mealTotalsFromItems(m.items || []).calories, 0);
  const mergedTarget = merged.nutrition_program.macro_targets.calories_kcal;
  assert.equal(mergedTarget, t0.calories_kcal - 125);
  assert.ok(Math.abs(mergedMeals - mergedTarget) <= TOLERANCE_KCAL,
    `merged meals ${mergedMeals} must track the adapted target ${mergedTarget}`);
  void client;
});

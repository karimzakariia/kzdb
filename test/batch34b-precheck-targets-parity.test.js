import test from "node:test";
import assert from "node:assert/strict";

import { submitPublicIntake, generateDraftFromIntake } from "../src/api/controllers/intake.controller.js";
import { calculateTargetsHandler } from "../src/api/controllers/program.controller.js";
import { User, IntakeSubmission, Program, CheckinSubmission, Notification } from "../src/api/models/index.js";
import { addReopenTag } from "../src/api/utils/intakeReopen.js";
import sequelize from "../src/api/config/database.js";

/**
 * B34-B (retest-3 fix batch B): the coach's pre-check panel showed targets
 * from a standalone FRONTEND engine (intakePreflightEngine) whose formulas
 * (BMR inputs, activity ladder, goal adjustments, protein basis, fat
 * share) all differ from the server generator — so the pre-check disagreed
 * with the draft on essentially every client (live: gain case pre-check
 * 2501 vs draft 2211; female fat-loss carbs 205 vs the plan's ~80-221).
 *
 * Fix: the panel now displays the SERVER's targets for the exact
 * submission under review, via POST /api/v1/programs/calculate-targets
 * (buildClientTargets — identical to the generator by construction since
 * B30-K2). To make that exact, calculate-targets accepts an optional
 * submission_id and computes from THAT submission's answers instead of
 * the client's latest intake. Without submission_id the behaviour is
 * unchanged (the macro calculator keeps working as before).
 */

const CODE = "B34B_CLIENT";
const CODE_COACH = "B34B_COACH";
const PHONE = "01099003411";
const PHONE_COACH = "01099003412";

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

// Trial persona, form shape — the same fixture as the B33 parity test
// (man, 28y, 92 kg, 178 cm, neck 42, waist 100, recomposition).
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
  training_environment: "commercial_gym",
  training_logistics: { days_per_week: 3, experience_level: "intermediate", has_other_sports: false, sports_name: "", hours_per_week: "" },
  recent_training: "ACTIVE", focus_muscles: [],
  media_uploads: { front_url: "", side_url: "", back_url: "", inbody_report_url: "", medical_reports_urls: [] },
  ...overrides,
});

async function createClient() {
  // Production flow (K4): the coach creates the client code first; the
  // client's public submits then attach to that account.
  return User.create({ client_code: CODE, phone_number: PHONE, full_name: "عميل تجريبي", role: "CLIENT", subscription_package: "MAX" });
}

async function submitAnswers(answers) {
  // Step 3: an approved form is closed until the coach reopens it.
  const owner = await User.findOne({ where: { client_code: CODE } });
  if (owner) await owner.update({ notes: addReopenTag(owner.notes) });
  const submit = mockRes();
  await submitPublicIntake({ body: { client_code: CODE, phone_number: PHONE, answers } }, submit.res);
  assert.equal(submit.out.status, 201, `submit failed: ${JSON.stringify(submit.out.body)}`);
  return submit.out.body.submission_id;
}

// buildClientTargets deliberately requires the measurements in the call
// (it refuses to silently reuse a stored weight), so — exactly like the
// macro calculator — the caller sends the measurements of the submission
// under review.
async function calculateTargets(coach, body) {
  const res = mockRes();
  await calculateTargetsHandler({ user: { id: coach.id, role: "COACH" }, dbUser: { id: coach.id, role: "COACH" }, body }, res.res);
  return res.out;
}

const MEAS_FIRST = { weight_kg: 92, height_cm: 178, age: 28 };
const MEAS_SECOND = { weight_kg: 70, height_cm: 178, age: 28 };
const SECOND_OVERRIDES = {
  weight_kg: "70",
  primary_goal: "fat_loss",
  circumferences: { neck_cm: "38", waist_cm: "82", hips_cm: "95", chest_cm: "", arm_cm: "", thigh_cm: "" },
};

test("B34-B: calculate-targets with submission_id computes from THAT submission and matches its draft exactly", async () => {
  const coach = await User.create({ client_code: CODE_COACH, phone_number: PHONE_COACH, full_name: "كوتش تجريبي", role: "COACH", subscription_package: "MAX" });
  await createClient();

  // First submission: the 92 kg trial persona. It is then approved (the
  // state in which a client may submit again), and the client submits a
  // second intake at 70 kg — the "latest intake" a submission-blind
  // calculation would silently use instead.
  const firstSubmissionId = await submitAnswers(trialFormAnswers());
  await IntakeSubmission.update({ status: "APPROVED" }, { where: { id: firstSubmissionId } });
  await submitAnswers(trialFormAnswers(SECOND_OVERRIDES));

  // The draft generated from the FIRST submission is the ground truth.
  const draft = mockRes();
  await generateDraftFromIntake({ params: { submission_id: firstSubmissionId } }, draft.res);
  assert.equal(draft.out.status, 200, `draft failed: ${JSON.stringify(draft.out.body)}`);
  const program = await Program.findByPk(draft.out.body.program_id);
  const draftTargets = program.program_data?.nutrition?.targets;
  assert.deepEqual([draftTargets?.calories, draftTargets?.protein, draftTargets?.carbs, draftTargets?.fats], [2533, 180, 314, 62]);

  const out = await calculateTargets(coach, { client_code: CODE, submission_id: firstSubmissionId, ...MEAS_FIRST });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  const t = out.body.targets;
  assert.deepEqual(
    [t.target_calories_kcal ?? t.calories_kcal, t.protein_g, t.carbohydrate_g ?? t.carb_g, t.fat_g],
    [draftTargets.calories, draftTargets.protein, draftTargets.carbs, draftTargets.fats],
    "the pre-check numbers for a submission must equal the numbers its draft is generated with"
  );
});

test("B34-B: without submission_id, calculate-targets still uses the latest intake (macro calculator unchanged)", async () => {
  const coach = await User.create({ client_code: CODE_COACH, phone_number: PHONE_COACH, full_name: "كوتش تجريبي", role: "COACH", subscription_package: "MAX" });
  await createClient();
  const firstSubmissionId = await submitAnswers(trialFormAnswers());
  await IntakeSubmission.update({ status: "APPROVED" }, { where: { id: firstSubmissionId } });
  const secondSubmissionId = await submitAnswers(trialFormAnswers(SECOND_OVERRIDES));

  const latest = await calculateTargets(coach, { client_code: CODE, ...MEAS_SECOND });
  const pinned = await calculateTargets(coach, { client_code: CODE, submission_id: secondSubmissionId, ...MEAS_SECOND });
  assert.equal(latest.status, 200, JSON.stringify(latest.body));
  assert.equal(pinned.status, 200, JSON.stringify(pinned.body));
  assert.deepEqual(latest.body.targets, pinned.body.targets, "the latest intake IS the second submission, so both calls must agree");
});

test("B34-B: a submission_id that belongs to another client is refused, never computed from", async () => {
  const coach = await User.create({ client_code: CODE_COACH, phone_number: PHONE_COACH, full_name: "كوتش تجريبي", role: "COACH", subscription_package: "MAX" });
  await createClient();
  const mine = await submitAnswers(trialFormAnswers());

  const other = await User.create({ client_code: "B34B_OTHER", phone_number: "01099003413", full_name: "عميل آخر", role: "CLIENT", subscription_package: "MAX" });
  try {
    // The other client has his own intake, so a submission-blind handler
    // would happily answer 200 here — the pinned submission is not his.
    const otherSubmit = mockRes();
    await submitPublicIntake({ body: { client_code: "B34B_OTHER", phone_number: "01099003413", answers: trialFormAnswers({ weight_kg: "70" }) } }, otherSubmit.res);
    assert.equal(otherSubmit.out.status, 201, `other submit failed: ${JSON.stringify(otherSubmit.out.body)}`);

    const out = await calculateTargets(coach, { client_code: "B34B_OTHER", submission_id: mine, ...MEAS_SECOND });
    assert.notEqual(out.status, 200, "a foreign submission_id must not be served");
  } finally {
    await cleanupUser(other);
  }
});

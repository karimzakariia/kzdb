import test from "node:test";
import assert from "node:assert/strict";

import { submitPublicIntake, getAllIntakeSubmissions, generateDraftFromIntake, approveAndPublishIntake } from "../src/api/controllers/intake.controller.js";
import { getActiveProgramByUserId, updateCustomProgram } from "../src/api/controllers/program.controller.js";
import { User, Program, IntakeSubmission, CheckinSubmission, WorkoutLog } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

/**
 * B34-G — a medical-review client's plan can never be published empty.
 *
 * The engine withholds a MEDICAL_REVIEW_REQUIRED plan by design (a stub:
 * no meals, no training). Before this fix, both publish paths flipped
 * the stub ACTIVE once the coach confirmed the medical review, and the
 * client was served an empty plan forever — no path ever rebuilt the
 * full plan. After the fix, a confirmed publish rebuilds the full plan
 * from the intake (the decision engine lifts MEDICAL_REVIEW_REQUIRED to
 * COACH_REVIEW_REQUIRED for a trusted confirmed-review context), and a
 * confirmation still never unblocks an intake carrying a BLOCKED
 * candidate (a minor without guardian consent hides under the medical
 * status because BLOCKED has lower priority).
 */

function call(fn, req) {
  if (req && req.user && !req.dbUser) req.dbUser = { id: req.user.id, role: req.user.role };
  const out = { status: 200, body: null };
  const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; return res; } };
  return fn(req, res).then(() => out);
}

const baseAnswers = (over = {}) => ({
  health_data_consent: { accepted: true, version: "PDPL-2026-09", accepted_at: new Date().toISOString() },
  gender: "female", age: "36", height_cm: "165", weight_kg: "90",
  circumferences: { neck_cm: "36", waist_cm: "104", hips_cm: "112" },
  primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE", dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: [], bariatric: { is_operated: false, meal_capacity_grams: "150_200", dumping_syndrome: false },
    diabetes: { type: "type2", uses_insulin: false, icr_ratio: "", hba1c: "" }, favism_g6pd: false, renal_hepatic_issue: false, thyroid: "none",
    gi_issues: [], female_cases: { is_pcos: false, is_lactating: false, is_postpartum: false }, hypertension: false, gout: false, cholecystectomy: false, other_notes: "" },
  injuries_map: { has_injuries: false, selected_areas: [], knee: [], spine_back: [], shoulder: [], core: [], other_joints: [], injury_nature: "chronic", pain_relieved_by_rest: true },
  smoking_status: "non_smoker", current_meds_supplements_list: [], current_meds_supplements: "", religion: "MUSLIM", christianFastingStyle: "PESCATARIAN_ALLOWED",
  strict_allergies: [], other_allergies: "", cuisine_preference: "egyptian_traditional", food_budget: "MEDIUM", food_prep_ability: "FULL_KITCHEN",
  meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" }, cravings_pattern: "controlled", beverage_sugar_intake: "zero_or_sweetener",
  sleep_schedule: { pattern: "regular_night", average_hours: "7_8", bedtime_hour: "23:30" }, disliked_foods: [], disliked_foods_text: "",
  training_environment: "commercial_gym", training_logistics: { days_per_week: 3, experience_level: "beginner", has_other_sports: false, sports_name: "none", hours_per_week: 0 },
  recent_training: "ACTIVE", focus_muscles: [], media_uploads: { front_url: "", side_url: "", back_url: "", inbody_report_url: "", medical_reports_urls: [] },
  ...over,
});

let coach;
let COACH;

async function makeClient(code, phone, answers) {
  const old = await User.findOne({ where: { client_code: code } });
  if (old) {
    for (const M of [WorkoutLog, CheckinSubmission, Program, IntakeSubmission]) await M.destroy({ where: { user_id: old.id } });
    await old.destroy();
  }
  const user = await User.create({ client_code: code, phone_number: phone, full_name: `فحص ${code}`, role: "CLIENT", gender: "female",
    subscription_package: "ELITE", subscription_status: "ACTIVE", subscription_start_date: new Date(), subscription_end_date: new Date(Date.now() + 120 * 86400000) });
  const sub = await call(submitPublicIntake, { body: { client_code: code, phone_number: phone, full_name: user.full_name, answers } });
  assert.equal(sub.status, 201, JSON.stringify(sub.body).slice(0, 200));
  const list = await call(getAllIntakeSubmissions, { user: COACH });
  const s = (list.body?.submissions || []).find((x) => x.user_id === user.id);
  assert.ok(s, "submission visible to the coach");
  const draft = await call(generateDraftFromIntake, { params: { submission_id: s.id }, user: COACH });
  assert.equal(draft.status, 200, JSON.stringify(draft.body).slice(0, 200));
  return { user, submission: s };
}

test.before(async () => {
  coach = await User.findOne({ where: { client_code: "T34G_COACH" } })
    || await User.create({ client_code: "T34G_COACH", phone_number: "01097776655", full_name: "كوتش فحص ز", role: "ADMIN" });
  COACH = { id: coach.id, role: "ADMIN" };
});

test.after(async () => { await sequelize.close(); });

test("B34-G: a bariatric client's confirmed approve-publish serves a full plan, not the withheld stub", async () => {
  const answers = baseAnswers({
    medical_conditions: { has_conditions: true, selected: ["bariatric_surgery"],
      bariatric: { is_operated: true, meal_capacity_grams: "150_200", dumping_syndrome: true } },
    meal_structure: { meals_count: "5_meals", intermittent_fasting: "none" },
  });
  const { user, submission } = await makeClient("T34G_05", "01097776601", answers);

  const draftRow = await Program.findOne({ where: { user_id: user.id }, order: [["id", "DESC"]] });
  assert.equal(draftRow.program_data.nutrition_program.withheld, true, "the draft is the withheld stub by design");

  const refused = await call(approveAndPublishIntake, { params: { submission_id: submission.id }, body: {}, user: COACH });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, "MEDICAL_REVIEW_CONFIRMATION_REQUIRED");

  const published = await call(approveAndPublishIntake, { params: { submission_id: submission.id }, body: { medical_review_confirmed: true }, user: COACH });
  assert.equal(published.status, 200, JSON.stringify(published.body).slice(0, 200));

  const active = await Program.findOne({ where: { user_id: user.id, status: "ACTIVE" }, order: [["id", "DESC"]] });
  assert.ok(active, "an ACTIVE program exists");
  assert.notEqual(active.program_data.nutrition_program.withheld, true, "the published plan is not the stub");
  assert.ok((active.program_data.nutrition_program.culinary_meals || []).length >= 5, "the bariatric plan carries its 5 meals");
  assert.ok(active.program_data.medical_review_confirmation?.confirmed === true, "the confirmation is recorded on the plan");

  const view = await call(getActiveProgramByUserId, { user: { id: user.id, role: "CLIENT" }, params: { user_id: "T34G_05" } });
  assert.ok((view.body?.client_view?.meals || []).length >= 5, "the client app serves the meals");
});

test("B34-G: the editor publish path rebuilds a withheld stub the same way", async () => {
  const answers = baseAnswers({
    gender: "male", age: "44", height_cm: "176", weight_kg: "98",
    medical_conditions: { has_conditions: true, selected: ["liver"] },
  });
  const { user } = await makeClient("T34G_06", "01097776602", answers);

  const draftRow = await Program.findOne({ where: { user_id: user.id }, order: [["id", "DESC"]] });
  const stub = draftRow.program_data;
  assert.equal(stub.nutrition_program.withheld, true);

  const refused = await call(updateCustomProgram, { user: COACH, body: { client_code: "T34G_06", program_data: stub, publish: true } });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, "MEDICAL_REVIEW_CONFIRMATION_REQUIRED");

  const published = await call(updateCustomProgram, { user: COACH, body: { client_code: "T34G_06", program_data: stub, publish: true, medical_review_confirmed: true } });
  assert.equal(published.status, 200, JSON.stringify(published.body).slice(0, 200));

  const active = await Program.findOne({ where: { user_id: user.id, status: "ACTIVE" }, order: [["id", "DESC"]] });
  assert.ok(active, "an ACTIVE program exists");
  assert.notEqual(active.program_data.nutrition_program.withheld, true, "the published plan is not the stub");
  assert.ok((active.program_data.nutrition_program.culinary_meals || []).length >= 3, "the liver client's plan carries meals");
});

test("B34-G: a confirmation never unblocks a refused intake hiding under the medical status", async () => {
  const answers = baseAnswers({
    gender: "male", age: "16", height_cm: "170", weight_kg: "80",
    medical_conditions: { has_conditions: true, selected: ["liver"] },
  });
  const { user, submission } = await makeClient("T34G_07", "01097776603", answers);

  const published = await call(approveAndPublishIntake, { params: { submission_id: submission.id }, body: { medical_review_confirmed: true }, user: COACH });
  assert.equal(published.status, 409, JSON.stringify(published.body).slice(0, 200));
  assert.equal(published.body.code, "PLAN_BLOCKED");
  const activeCount = await Program.count({ where: { user_id: user.id, status: "ACTIVE" } });
  assert.equal(activeCount, 0, "nothing was published for the refused intake");
});

import test from "node:test";
import { addReopenTag } from "../src/api/utils/intakeReopen.js";
import assert from "node:assert/strict";

import { submitPublicIntake, generateDraftFromIntake, approveAndPublishIntake } from "../src/api/controllers/intake.controller.js";
import { User, IntakeSubmission, Program } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

/**
 * B9-2 (B8-1 residual): intake draft generation creates a program directly
 * with a hardcoded `version: 1` (intake.controller.js generateDraftFromIntake)
 * — a second creation site that B8-1 did not cover. A second intake
 * submission for the same client still stamps version 1, so the
 * monotonically increasing version B8-1 established is broken by the
 * intake path: two rows for one client can again share version 1.
 * The fix routes this site through the shared createProgramRow helper
 * (max(existing versions for the user) + 1, all statuses count).
 */

// Exact request body sent by frontend/src/pages/FullIntakeForm.jsx on submit
// (same payload as test/intake-to-client-app-e2e.test.js).
const CODE = "TEST_B9_INTAKE_110";
const PHONE = "01099001110";
const formAnswers = () => ({
  health_data_consent: { accepted: true, version: "PDPL-2026-09", accepted_at: "2026-09-01T10:00:00.000Z" },
  gender: "male", age: "34", height_cm: "176", weight_kg: "91",
  circumferences: { neck_cm: "", waist_cm: "99", hips_cm: "", chest_cm: "", arm_cm: "", thigh_cm: "" },
  primary_goal: "general_fitness", neat_level: "sedentary", occupation_type: "DESK_OFFICE",
  dangerous_symptoms: ["NONE"],
  medical_conditions: {
    has_conditions: true, selected: ["favism_g6pd"],
    bariatric: { is_operated: false, meal_capacity_grams: "150_200", dumping_syndrome: false },
    diabetes: { type: "type2", uses_insulin: false, icr_ratio: "", hba1c: "" },
    favism_g6pd: false, renal_hepatic_issue: false, thyroid: "hypo", gi_issues: [],
    female_cases: { is_pcos: false, is_lactating: false, is_postpartum: false },
    hypertension: false, gout: false, cholecystectomy: false, other_notes: "",
  },
  injuries_map: { has_injuries: true, selected_areas: ["knee"], knee: [], spine_back: [], shoulder: [], core: [], other_joints: [], injury_nature: "chronic", pain_relieved_by_rest: true },
  smoking_status: "non_smoker", current_meds_supplements_list: [], current_meds_supplements: "",
  religion: "MUSLIM", christianFastingStyle: "PESCATARIAN_ALLOWED",
  strict_allergies: ["gluten_celiac"], other_allergies: "",
  cuisine_preference: "egyptian_traditional", food_budget: "MEDIUM", food_prep_ability: "FULL_KITCHEN",
  meal_structure: { meals_count: "4_to_5_meals", intermittent_fasting: "14_10" },
  cravings_pattern: "controlled", beverage_sugar_intake: "zero_or_sweetener",
  sleep_schedule: { pattern: "regular_night", average_hours: "7_8", bedtime_hour: "00:30" },
  disliked_foods: [], disliked_foods_text: "",
  training_environment: "home_gym",
  training_logistics: { days_per_week: 3, experience_level: "beginner", has_other_sports: true, sports_name: "football_padel", hours_per_week: "4" },
  recent_training: "ACTIVE", focus_muscles: [],
  media_uploads: { front_url: "", side_url: "", back_url: "", inbody_report_url: "", medical_reports_urls: [] },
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

async function submitAndDraft() {
  const submit = mockRes();
  await submitPublicIntake({ body: { client_code: CODE, phone_number: PHONE, answers: formAnswers() } }, submit.res);
  assert.equal(submit.out.status, 201, `submit failed: ${JSON.stringify(submit.out.body)}`);
  const submissionId = submit.out.body.submission_id;
  const draft = mockRes();
  await generateDraftFromIntake({ params: { submission_id: submissionId } }, draft.res);
  assert.equal(draft.out.status, 200, `draft failed: ${JSON.stringify(draft.out.body)}`);
  const program = await Program.findByPk(draft.out.body.program_id);
  assert.ok(program, "draft response carried no program row");
  return { submissionId, program };
}

test("intake drafts inherit a monotonically increasing version per client", async (t) => {
  // Registered BEFORE setup: closes the pool even if User.create throws
  // (batch-7 bedtime lesson — a setup failure must never hang the runner).
  t.after(() => sequelize.close().catch(() => {}));
  await cleanup();
  await User.create({ client_code: CODE, phone_number: PHONE, full_name: "B9 Intake Version", role: "CLIENT" });

  try {
    await t.test("first intake draft for a client gets version 1", async () => {
      const { program } = await submitAndDraft();
      assert.equal(program.version, 1);
      assert.equal(program.status, "DRAFT");
    });

    await t.test("second intake draft for the same client gets version 2, not version 1 again", async () => {
      // The first submission must be approved before a second submit creates
      // a new submission row (submitPublicIntake reuses the latest
      // non-approved row). The intake is flagged (celiac + favism + T2D),
      // so the coach confirms the review explicitly, as in the e2e test.
      const first = await IntakeSubmission.findOne({ where: { user_id: (await User.findOne({ where: { client_code: CODE } })).id }, order: [["id", "DESC"]] });
      const approve = mockRes();
      await approveAndPublishIntake({ params: { submission_id: first.id }, body: { medical_review_confirmed: true } }, approve.res);
      assert.equal(approve.out.status, 200, `approve failed: ${JSON.stringify(approve.out.body)}`);
      // Step 3: an approved form is closed until the coach reopens it.
      const owner = await User.findByPk(first.user_id);
      await owner.update({ notes: addReopenTag(owner.notes) });

      const { program } = await submitAndDraft();
      assert.equal(program.version, 2);
      assert.equal(program.status, "DRAFT");

      const rows = await Program.findAll({ where: { user_id: first.user_id }, order: [["version", "ASC"]] });
      assert.deepEqual(rows.map((r) => r.version), [1, 2]);
    });
  } finally {
    await cleanup();
  }
});

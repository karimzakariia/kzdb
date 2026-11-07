import test from "node:test";
import assert from "node:assert/strict";

import {
  generateProgramPreview,
  generateAndSaveProgram,
  getActiveProgramByUserId,
} from "../src/api/controllers/program.controller.js";
import { User, Program, CheckinSubmission, IntakeSubmission } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

/**
 * B9-1 (gap #8 + #4): the preview the coach sees is not the plan the
 * client sees, and it leaks full programs for medical-review cases.
 *
 * Fail-first proof, three parts:
 * 1. Role: any logged-in user can call the preview on base (no role check).
 *    After the fix only COACH/ADMIN may preview; a client gets 403.
 * 2. Shaping: the preview returns the RAW master_program on base — no
 *    client_view at all — while the display reader serves the fully shaped
 *    plan (targets read V2-aware, meals normalised + fasting applied +
 *    annotated, cardio prescription + engine sessions with the Q48/beta-blocker
 *    BPM nulling, first training session with the mobility protocol).
 *    After the fix the preview's client_view equals the reader's.
 * 3. Medical review: the preview serves the FULL program for a
 *    MEDICAL_REVIEW_REQUIRED intake on base, where normal generation holds
 *    the case as a draft. After the fix the preview holds it too
 *    (no master_program, no client_view, reasons named).
 *
 * The reader comparison uses a real saved program: generateAndSaveProgram
 * stores the intake + program, getActiveProgramByUserId (as staff) serves
 * the shaped plan, and the preview is called with the same intake body.
 * Both responses are JSON-normalised before comparing (the stored program
 * round-trips through JSON, so `undefined` keys vanish there).
 */
test.after(async () => {
  await sequelize.close().catch(() => {});
});

const CLIENT_CODE = "TEST_B9_PREVIEW_107";
const CLIENT_PHONE = "01099001107";
const COACH_PHONE = "01099001108";

// Healthy flat-form intake (matrix buildIntake shape): no medical flags,
// no injuries, no allergies — the engine builds a READY plan.
const HEALTHY_INTAKE = {
  gender: "male", age: "34", height_cm: "180", weight_kg: "85", waist_cm: "90",
  primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE",
  dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: [] },
  injuries_map: { has_injuries: false, selected_areas: ["none"] },
  strict_allergies: ["none"],
  meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
  training_environment: "commercial_gym",
  training_logistics: { days_per_week: 3, experience_level: "BEGINNER" },
  recent_training: "ACTIVE",
  cardio: { walkingAbility: "EASY", averageDailySteps: 8000, maxSessionsPerWeek: 2, maxDurationMinutes: 30 },
  sleep_hours: 7.5,
  sleep_schedule: { pattern: "regular", average_hours: 7.5 },
};

// In scope but held for medical review: type 2 diabetes on insulin maps to
// INSULIN_DEPENDENT_DIABETES (adapter) -> INSULIN_SAFETY_REVIEW_REQUIRED
// (safety rules), while assessServiceScope keeps diabetes + insulin inside
// the service. Proven by scratch probe: plan_status MEDICAL_REVIEW_REQUIRED.
const INSULIN_INTAKE = {
  ...HEALTHY_INTAKE,
  medical_conditions: { has_conditions: true, selected: ["diabetes"], diabetes: { type: "type2", uses_insulin: true } },
};

const PREVIEW_BODY = {
  client_code: CLIENT_CODE,
  phone_number: CLIENT_PHONE,
  full_name: "TEST_B9_PREVIEW_107",
  personal: { firstName: "Test", lastName: "B9" },
  ...HEALTHY_INTAKE,
};

function mockRes() {
  const out = { status: 200, body: null };
  const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; return res; } };
  return { res, out };
}

async function fresh(code, phone, role) {
  const existing = await User.findOne({ where: { client_code: code } });
  if (existing) {
    await CheckinSubmission.destroy({ where: { user_id: existing.id } }).catch(() => {});
    await Program.destroy({ where: { user_id: existing.id } });
    await IntakeSubmission.destroy({ where: { user_id: existing.id } }).catch(() => {});
    await existing.destroy();
  }
  return User.create({ client_code: code, phone_number: phone, full_name: code, role });
}

async function cleanup(user) {
  if (!user) return;
  await CheckinSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
  await Program.destroy({ where: { user_id: user.id } }).catch(() => {});
  await IntakeSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
  await user.destroy().catch(() => {});
}

const wire = (value) => JSON.parse(JSON.stringify(value));

test("a signed-in client cannot preview — the preview is a coach tool", async () => {
  const client = await fresh(CLIENT_CODE, CLIENT_PHONE, "CLIENT");
  try {
    const r = mockRes();
    await generateProgramPreview({ user: { id: client.id }, body: { ...PREVIEW_BODY } }, r.res);
    assert.equal(r.out.status, 403, `a client preview must be refused, got ${r.out.status}: ${JSON.stringify(r.out.body)?.slice(0, 300)}`);
  } finally {
    await cleanup(client);
  }
});

test("a coach preview of a healthy intake matches the display reader's client_view", async () => {
  const client = await fresh(CLIENT_CODE, CLIENT_PHONE, "CLIENT");
  const coach = await fresh("TEST_B9_PREVIEW_COACH", COACH_PHONE, "ADMIN");
  try {
    // The preview must not need a saved program: no row exists yet.
    const early = mockRes();
    await generateProgramPreview({ user: { id: coach.id }, body: { ...PREVIEW_BODY } }, early.res);
    assert.equal(early.out.status, 200, JSON.stringify(early.out.body)?.slice(0, 300));
    assert.ok(early.out.body.client_view, "preview must carry the shaped client_view, not only the raw master program");
    assert.equal(await Program.count({ where: { user_id: client.id } }), 0, "a preview saves nothing");

    // Save the same intake through the normal path, then read it back
    // through the display reader (staff sees the full shaped plan).
    const saved = mockRes();
    await generateAndSaveProgram({ user: { id: coach.id }, body: { ...PREVIEW_BODY } }, saved.res);
    assert.equal(saved.out.status, 201, JSON.stringify(saved.out.body)?.slice(0, 300));
    assert.equal(saved.out.body.program_status, "ACTIVE", "precondition: a healthy intake saves ACTIVE");

    const reader = mockRes();
    await getActiveProgramByUserId({ user: { id: coach.id }, params: { user_id: CLIENT_CODE } }, reader.res);
    assert.equal(reader.out.status, 200, JSON.stringify(reader.out.body)?.slice(0, 300));
    assert.equal(reader.out.body.has_program, true, "precondition: the reader serves the plan to staff");

    // The preview of the same intake must now match the reader exactly.
    const preview = mockRes();
    await generateProgramPreview({ user: { id: coach.id }, body: { ...PREVIEW_BODY } }, preview.res);
    assert.equal(preview.out.status, 200, JSON.stringify(preview.out.body)?.slice(0, 300));
    assert.equal(preview.out.body.medical_review_required, false);
    assert.equal(preview.out.body.would_save_as_draft, false, "a healthy intake would save ACTIVE, not DRAFT");
    assert.deepEqual(
      wire(preview.out.body.client_view),
      wire(reader.out.body.client_view),
      "the preview's client_view must equal the display reader's client_view",
    );
    assert.deepEqual(
      wire(preview.out.body.master_program?.nutrition_program?.culinary_meals),
      wire(reader.out.body.master_program?.nutrition_program?.culinary_meals),
      "the preview's served meals must equal the reader's served meals",
    );
    assert.deepEqual(preview.out.body.allergy_violations, [], "no allergy violations on a healthy plate");
    assert.equal(await Program.count({ where: { user_id: client.id } }), 1, "the preview still saves nothing");
  } finally {
    await cleanup(client);
    await cleanup(coach);
  }
});

test("a MEDICAL_REVIEW_REQUIRED intake is held in the preview, not served full", async () => {
  const coach = await fresh("TEST_B9_PREVIEW_COACH", COACH_PHONE, "ADMIN");
  try {
    const r = mockRes();
    await generateProgramPreview(
      { user: { id: coach.id }, body: { ...PREVIEW_BODY, ...INSULIN_INTAKE } },
      r.res,
    );
    assert.equal(r.out.status, 200, JSON.stringify(r.out.body)?.slice(0, 300));
    assert.equal(r.out.body.plan_status, "MEDICAL_REVIEW_REQUIRED");
    assert.equal(r.out.body.medical_review_required, true);
    assert.equal(r.out.body.has_program, false, "a held case is not served");
    assert.equal(r.out.body.is_pending_review, true);
    assert.equal(r.out.body.master_program, null, "a held case serves no program content");
    assert.equal(r.out.body.client_view, null, "a held case serves no client view");
    const reasonCodes = (r.out.body.decision_reasons || []).map((reason) => reason.code || reason);
    assert.ok(
      reasonCodes.includes("INSULIN_SAFETY_REVIEW_REQUIRED"),
      `the hold must name its reason, got: ${JSON.stringify(reasonCodes)}`,
    );
  } finally {
    await cleanup(coach);
  }
});

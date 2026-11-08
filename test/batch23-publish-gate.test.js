import test from "node:test";
import assert from "node:assert/strict";

import { updateCustomProgram, prepareNextCycle } from "../src/api/controllers/program.controller.js";
import { approveAndPublishIntake } from "../src/api/controllers/intake.controller.js";
import { evaluateAutoPublish } from "../src/api/services/nextCycleService.js";
import { User, Program, IntakeSubmission } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

/**
 * B23-09 — publish gate narrowed to clinical flags only; BLOCKED plans
 * are never publishable.
 *
 * The gate used to fire for ANY flagged intake decision, so a medication
 * flag or an unconfirmed allergy needed the same explicit confirmation as
 * a medical flag, while a BLOCKED plan (a minor without guardian consent,
 * an unknown pregnancy status) slipped through and published with one
 * click. After the narrowing: COACH-level flags publish without
 * confirmation, MEDICAL-level flags still gate, and BLOCKED refuses
 * outright (409 PLAN_BLOCKED) in the editor, the approve path, and
 * auto-publish (next cycle saved as DRAFT).
 *
 * Payloads verified by a probe against the engine before this test was
 * written: meds -> COACH flag; unconfirmed peanut allergy -> COACH flag;
 * liver condition -> MEDICAL flag; age 16 without guardian -> BLOCKED;
 * female with pregnancy status UNKNOWN -> BLOCKED (no flag codes at all,
 * so the refusal keys on plan_status, not on flags). A dangerous-symptom
 * UNKNOWN cannot reach the engine through the flat form (the adapter maps
 * it to NO), so it is not a case here. Kidney is NOT the MEDICAL case:
 * the service-scope layer refuses kidney with 422 before any gate runs,
 * so liver stands in for it.
 *
 * One user only, phone 01099001169 (this package's test phone): the user
 * is ADMIN so it can act as the coach requester for the editor and
 * next-cycle paths and as the client whose intake is gated. No other
 * phone is used anywhere in this file.
 */
const CODE = "TEST_B23_PUBLISH_169";
const PHONE = "01099001169";

const baseAnswers = (over = {}) => ({
  gender: "male", age: "34", height_cm: "175", weight_kg: "82", primary_goal: "fat_loss",
  dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: [] },
  injuries_map: { has_injuries: false, selected_areas: ["none"] },
  strict_allergies: ["none"],
  cardio: { walkingAbility: "EASY" },
  training_logistics: { days_per_week: 3, experience_level: "beginner" },
  ...over,
});

let user;

test.before(async () => {
  const existing = await User.findOne({ where: { client_code: CODE } });
  if (existing) {
    await Program.destroy({ where: { user_id: existing.id } }).catch(() => {});
    await IntakeSubmission.destroy({ where: { user_id: existing.id } }).catch(() => {});
    await existing.destroy();
  }
  user = await User.create({ client_code: CODE, phone_number: PHONE, full_name: "B23-09 publish gate", role: "ADMIN" });
});

test.after(async () => {
  await Program.destroy({ where: { user_id: user.id } }).catch(() => {});
  await IntakeSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
  await user?.destroy().catch(() => {});
  await sequelize.close().catch(() => {});
});

function mockRes() {
  const out = { status: 200, body: null };
  const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; return res; } };
  return { res, out };
}

async function setIntake(answers) {
  await IntakeSubmission.destroy({ where: { user_id: user.id } });
  return IntakeSubmission.create({ user_id: user.id, answers: { answers }, status: "PENDING_COACH_REVIEW" });
}

async function clearPrograms() {
  await Program.destroy({ where: { user_id: user.id } });
}

async function editorPublish(extra = {}) {
  const r = mockRes();
  await updateCustomProgram(
    { body: { client_code: CODE, program_data: { nutrition: {} }, publish: true, ...extra }, user: { id: user.id } },
    r.res,
  );
  return r.out;
}

async function approvePublish(submissionId, extra = {}) {
  const r = mockRes();
  await approveAndPublishIntake({ params: { submission_id: submissionId }, body: { ...extra } }, r.res);
  return r.out;
}

async function activeCount() {
  return Program.count({ where: { user_id: user.id, status: "ACTIVE" } });
}

// --- COACH-only flags: publish without confirmation ---

test("medication reported (COACH flag) publishes from the editor without confirmation", async () => {
  await setIntake(baseAnswers({ current_meds_supplements_list: ["metformin"] }));
  await clearPrograms();
  const out = await editorPublish();
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.equal(await activeCount(), 1, "the plan is ACTIVE — no confirmation click needed for a COACH flag");
});

test("unconfirmed food allergy (COACH flag) publishes from the editor without confirmation", async () => {
  await setIntake(baseAnswers({ strict_allergies: ["PEANUT"] }));
  await clearPrograms();
  const out = await editorPublish();
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.equal(await activeCount(), 1);
});

test("medication reported (COACH flag) publishes from the approve path without confirmation", async () => {
  const submission = await setIntake(baseAnswers({ current_meds_supplements_list: ["metformin"] }));
  await clearPrograms();
  await Program.create({ user_id: user.id, program_data: { cycle_number: 1, nutrition: {} }, status: "DRAFT" });
  const out = await approvePublish(submission.id);
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.equal(await activeCount(), 1);
});

// --- MEDICAL flag: still gated, publishes with confirmation ---

test("liver condition (MEDICAL flag) is refused from the editor without confirmation, and publishes with it", async () => {
  await setIntake(baseAnswers({ medical_conditions: { has_conditions: true, selected: ["liver"] } }));
  await clearPrograms();
  const refused = await editorPublish();
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.code, "MEDICAL_REVIEW_CONFIRMATION_REQUIRED");
  assert.equal(await activeCount(), 0, "nothing published before the coach confirms the medical review");
  const confirmed = await editorPublish({ medical_review_confirmed: true });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  assert.equal(await activeCount(), 1);
});

test("liver condition (MEDICAL flag) is refused from the approve path without confirmation, and publishes with it", async () => {
  const submission = await setIntake(baseAnswers({ medical_conditions: { has_conditions: true, selected: ["liver"] } }));
  await clearPrograms();
  await Program.create({ user_id: user.id, program_data: { cycle_number: 1, nutrition: {} }, status: "DRAFT" });
  const refused = await approvePublish(submission.id);
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.code, "MEDICAL_REVIEW_CONFIRMATION_REQUIRED");
  assert.equal(await activeCount(), 0);
  const confirmed = await approvePublish(submission.id, { medical_review_confirmed: true });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  assert.equal(await activeCount(), 1);
});

// --- BLOCKED: refused outright, even with confirmation ---

test("minor without guardian consent (BLOCKED) is refused from the editor even with confirmation", async () => {
  await setIntake(baseAnswers({ age: "16" }));
  await clearPrograms();
  const out = await editorPublish({ medical_review_confirmed: true });
  assert.equal(out.status, 409, JSON.stringify(out.body));
  assert.equal(out.body.code, "PLAN_BLOCKED");
  assert.equal(await activeCount(), 0, "a BLOCKED plan never publishes, confirmation or not");
});

test("minor without guardian consent (BLOCKED) is refused from the approve path even with confirmation", async () => {
  const submission = await setIntake(baseAnswers({ age: "16" }));
  await clearPrograms();
  await Program.create({ user_id: user.id, program_data: { cycle_number: 1, nutrition: {} }, status: "DRAFT" });
  const out = await approvePublish(submission.id, { medical_review_confirmed: true });
  assert.equal(out.status, 409, JSON.stringify(out.body));
  assert.equal(out.body.code, "PLAN_BLOCKED");
  assert.equal(await activeCount(), 0);
});

test("pregnancy status unknown (BLOCKED) is refused from the editor even with confirmation", async () => {
  await setIntake(baseAnswers({ gender: "female", female_pregnancy: "UNKNOWN" }));
  await clearPrograms();
  const out = await editorPublish({ medical_review_confirmed: true });
  assert.equal(out.status, 409, JSON.stringify(out.body));
  assert.equal(out.body.code, "PLAN_BLOCKED");
  assert.equal(await activeCount(), 0);
});

test("pregnancy status unknown (BLOCKED) is refused from the approve path even with confirmation", async () => {
  const submission = await setIntake(baseAnswers({ gender: "female", female_pregnancy: "UNKNOWN" }));
  await clearPrograms();
  await Program.create({ user_id: user.id, program_data: { cycle_number: 1, nutrition: {} }, status: "DRAFT" });
  const out = await approvePublish(submission.id, { medical_review_confirmed: true });
  assert.equal(out.status, 409, JSON.stringify(out.body));
  assert.equal(out.body.code, "PLAN_BLOCKED");
  assert.equal(await activeCount(), 0);
});

// --- READY: no regression ---

test("a healthy intake (READY) still publishes from the editor without confirmation", async () => {
  await setIntake(baseAnswers());
  await clearPrograms();
  const out = await editorPublish();
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.equal(await activeCount(), 1);
});

// --- Auto-publish: BLOCKED becomes DRAFT ---

test("evaluateAutoPublish refuses a BLOCKED client with the confirmed Arabic reason", () => {
  const blocked = evaluateAutoPublish({ blocked: true, last_checkin_at: new Date().toISOString() });
  assert.equal(blocked.allowed, false);
  assert.deepEqual(blocked.reasons_ar, ["الاستمارة مرفوضة ويجب استكمالها أولاً، فلا تُنشر دورة جديدة."]);

  const clean = evaluateAutoPublish({ blocked: false, last_checkin_at: new Date().toISOString() });
  assert.equal(clean.allowed, true, "a non-blocked client with a fresh check-in still auto-publishes");
});

test("prepareNextCycle saves a BLOCKED client's next cycle as DRAFT, not ACTIVE", async () => {
  await setIntake(baseAnswers({ age: "16" }));
  await clearPrograms();
  const sixWeeksAgo = new Date(Date.now() - 42 * 24 * 60 * 60 * 1000).toISOString();
  await Program.create({
    user_id: user.id,
    program_data: { cycle_number: 1, nutrition: {}, cycle_started_at: sixWeeksAgo },
    status: "ACTIVE",
  });
  const r = mockRes();
  await prepareNextCycle({ body: { client_code: CODE }, user: { id: user.id } }, r.res);
  assert.equal(r.out.status, 201, JSON.stringify(r.out.body));
  assert.equal(r.out.body.published, false, "a BLOCKED client never auto-publishes");
  assert.ok(
    (r.out.body.waiting_reasons_ar || []).includes("الاستمارة مرفوضة ويجب استكمالها أولاً، فلا تُنشر دورة جديدة."),
    JSON.stringify(r.out.body.waiting_reasons_ar),
  );
  const created = await Program.findByPk(r.out.body.program_id);
  assert.equal(created.status, "DRAFT");
  assert.equal(await activeCount(), 1, "the old ACTIVE plan stays the only live one");
});

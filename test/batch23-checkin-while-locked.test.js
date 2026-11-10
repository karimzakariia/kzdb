/* B23-12: check-in while clinically locked. The check-in is accepted and
 * stored while the client is locked, but no adaptation may merge into the
 * locked program: approval is review-only and the stored triage names the
 * locked plan (YELLOW PLAN_CLINICALLY_LOCKED). Two locks exist: Lock A is
 * the check-in clinical lockout (a prior check-in with training_locked),
 * Lock B is a withheld plan (the H4 signals on the active program).
 * The preview stays read-only by design (coordinator Q3). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import sequelize from "../src/api/config/database.js";
import User from "../src/api/models/User.js";
import Program from "../src/api/models/Program.js";
import CheckinSubmission from "../src/api/models/CheckinSubmission.js";
import IntakeSubmission from "../src/api/models/IntakeSubmission.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import {
  submitCheckin,
  approveCheckin,
  bulkApproveCheckins,
  updateCheckinMeasurements,
  previewAdaptation,
} from "../src/api/controllers/checkin.controller.js";
import { getActiveClinicalLockout } from "../src/api/services/clinicalSafetyService.js";

test.after(async () => {
  await sequelize.close().catch(() => {});
});

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));

const TEST_PHONE = "01099001181";
const CLIENT_CODE = "TEST_B12_001";
// The coach is a synthetic req.user (role short-circuits the DB lookup in
// the handlers); only the client needs a real row. No second phone is used.
const COACH_REQ_USER = { id: 999999, role: "COACH" };

function mockRes() {
  return {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function createSamplePlan() {
  // Same sample plan shape as test/api-checkin-gates.test.js.
  return JSON.parse(JSON.stringify(buildMasterEngineV2({
    intake: {
      gender: "male", age: "28", height_cm: "178", weight_kg: "85",
      circumferences: { neck_cm: "38", waist_cm: "92", hips_cm: "102" },
      primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE", dangerous_symptoms: ["NONE"],
      medical_conditions: { has_conditions: false, selected: ["none"] }, injuries_map: { has_injuries: false, selected_areas: ["none"] },
      religion: "MUSLIM", strict_allergies: ["none"], meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
      training_environment: "commercial_gym", training_logistics: { days_per_week: 4, experience_level: "intermediate" }, recent_training: "ACTIVE",
    },
    evaluationContext: { system_time: "2026-10-01T08:00:00.000Z", assessmentDate: "2026-10-01" },
    nutritionFoodCatalog: CATALOG,
    options: {},
  })));
}

function kcalOf(program) {
  const data = typeof program.program_data === "string"
    ? JSON.parse(program.program_data)
    : program.program_data;
  return Number(data?.nutrition?.targets?.calories ?? data?.nutrition_program?.macro_targets?.calories_kcal);
}

async function cleanup() {
  await CheckinSubmission.destroy({ where: { user_id: 0 } }).catch(() => {});
  const user = await User.findOne({ where: { client_code: CLIENT_CODE } }).catch(() => null);
  if (user) {
    await CheckinSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
    await Program.destroy({ where: { user_id: user.id } }).catch(() => {});
    await IntakeSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
    await user.destroy().catch(() => {});
  }
}

async function createClient({ withholdPlan = false } = {}) {
  await cleanup();
  const client = await User.create({
    client_code: CLIENT_CODE,
    phone_number: TEST_PHONE,
    full_name: "B12 Locked Check-in",
    role: "CLIENT",
  });
  const programData = createSamplePlan();
  if (withholdPlan) {
    // Lock B: the H4 withheld-plan signals. The stages stay non-WITHHELD
    // so the flag names the locked plan, not a withheld stage.
    programData.intake_decision = {
      ...(programData.intake_decision || {}),
      plan_status: "MEDICAL_REVIEW_REQUIRED",
    };
    if (programData.nutrition_program?.stages) {
      for (const stage of Object.values(programData.nutrition_program.stages)) {
        if (stage && typeof stage === "object") stage.status = "READY";
      }
    }
    if (programData.training_program?.stages) {
      for (const stage of Object.values(programData.training_program.stages)) {
        if (stage && typeof stage === "object") stage.status = "READY";
      }
    }
  }
  const program = await Program.create({
    user_id: client.id,
    client_code: CLIENT_CODE,
    version: 1,
    status: "ACTIVE",
    cycle_started_at: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
    program_data: programData,
  });
  return { client, program };
}

async function createLockedCheckin(clientId, weekNumber) {
  return CheckinSubmission.create({
    user_id: clientId,
    week_number: weekNumber,
    submission_time: new Date(),
    average_weight_kg: 85,
    daily_weights_kg: [85],
    weight_change_kg: 0,
    nutrition_adherence_percent: 95,
    workouts_completed: 4,
    workouts_scheduled: 4,
    biofeedback: { sleep_hours: 7, energy_level: 7, hunger_level: 5, stress_level: 4, recovery_score: 7, sleep_quality: 7, digestion: "normal", soreness_level: 3, mood_score: 7 },
    pain_reports: [],
    status: "PENDING_REVIEW",
    analysis_output: {
      analysis_status: "CRITICAL_CARDIAC_FLAG",
      training_locked: true,
      biofeedback_alerts: ["CARDIAC_RED_FLAG"],
      suggested_calorie_delta: 0,
      suggested_steps_delta: 0,
    },
  });
}

async function createPendingCheckin(clientId, weekNumber, calorieDelta = 150) {
  // RAPID_LOSS_WARNING with a 2 kg drop, so an approval WITH adaptation
  // genuinely moves calories by the suggested delta (the FIX-09 shape):
  // a review-only block on this check-in proves the block, not a no-op.
  return CheckinSubmission.create({
    user_id: clientId,
    week_number: weekNumber,
    submission_time: new Date(),
    average_weight_kg: 83.0,
    daily_weights_kg: [83.0],
    weight_change_kg: -2.0,
    nutrition_adherence_percent: 95,
    workouts_completed: 4,
    workouts_scheduled: 4,
    biofeedback: { sleep_hours: 7, energy_level: 7, hunger_level: 5, stress_level: 4, recovery_score: 7, sleep_quality: 7, digestion: "normal", soreness_level: 3, mood_score: 7 },
    pain_reports: [],
    status: "PENDING_REVIEW",
    analysis_status: "RAPID_LOSS_WARNING",
    analysis_output: {
      analysis_status: "RAPID_LOSS_WARNING",
      training_locked: false,
      biofeedback_alerts: [],
      suggested_calorie_delta: calorieDelta,
      suggested_steps_delta: 0,
    },
  });
}

function submitBody(client, weekNumber) {
  return {
    user_id: CLIENT_CODE,
    week_number: weekNumber,
    weight_kg: 84.9,
    nutrition_adherence_percent: 95,
    workouts_completed: 4,
    workouts_scheduled: 4,
    biofeedback: { sleep_hours: 7, energy_level: 7, hunger_level: 5, stress_level: 4, recovery_score: 7, sleep_quality: 7, digestion: "normal", soreness_level: 3, mood_score: 7 },
    pain_reports: [],
    // B26-A (P3): the client form always sends the safety answers.
    exertional_chest_pain: false, syncope: false, concerning_dizziness: false,
  };
}

test("submit: locked client check-in is accepted (201) and triaged RED CLINICAL_LOCKOUT_ACTIVE, program untouched", async () => {
  const { client, program } = await createClient();
  try {
    await createLockedCheckin(client.id, 1);
    const baseKcal = kcalOf(program);
    const req = { user: { id: client.id, role: "CLIENT" }, body: submitBody(client, 2) };
    const res = mockRes();
    await submitCheckin(req, res);
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.success, true);
    const stored = await CheckinSubmission.findOne({ where: { user_id: client.id, week_number: 2 } });
    assert.ok(stored);
    assert.equal(stored.status, "PENDING_REVIEW");
    assert.equal(stored.analysis_output.triage.tier, "RED");
    assert.ok(stored.analysis_output.triage.reasons.map((r) => r.code).includes("CLINICAL_LOCKOUT_ACTIVE"));
    const after = await Program.findByPk(program.id);
    assert.equal(after.version, 1);
    assert.equal(kcalOf(after), baseKcal);
  } finally {
    await cleanup();
  }
});

test("submit: plan-locked client check-in is accepted (201) and triaged YELLOW PLAN_CLINICALLY_LOCKED, program untouched", async () => {
  const { client, program } = await createClient({ withholdPlan: true });
  try {
    const baseKcal = kcalOf(program);
    const req = { user: { id: client.id, role: "CLIENT" }, body: submitBody(client, 1) };
    const res = mockRes();
    await submitCheckin(req, res);
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.success, true);
    const stored = await CheckinSubmission.findOne({ where: { user_id: client.id, week_number: 1 } });
    assert.ok(stored);
    assert.equal(stored.status, "PENDING_REVIEW");
    assert.equal(stored.analysis_output.triage.tier, "YELLOW");
    assert.ok(stored.analysis_output.triage.reasons.map((r) => r.code).includes("PLAN_CLINICALLY_LOCKED"));
    const after = await Program.findByPk(program.id);
    assert.equal(after.version, 1);
    assert.equal(kcalOf(after), baseKcal);
  } finally {
    await cleanup();
  }
});

test("approve: locked client with apply_program_adaptation is review-only, program untouched", async () => {
  const { client, program } = await createClient();
  try {
    await createLockedCheckin(client.id, 1);
    const pending = await createPendingCheckin(client.id, 2, 150);
    const baseKcal = kcalOf(program);
    const req = {
      user: COACH_REQ_USER,
      params: { checkinId: pending.id },
      body: { apply_program_adaptation: true, coach_notes: "reviewed while locked" },
    };
    const res = mockRes();
    await approveCheckin(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.program_adapted, false);
    assert.equal(res.body.lock_blocked_review_only, true);
    const stored = await CheckinSubmission.findByPk(pending.id);
    assert.equal(stored.status, "APPROVED");
    assert.equal(stored.coach_notes, "reviewed while locked");
    const after = await Program.findByPk(program.id);
    assert.equal(after.version, 1);
    assert.equal(kcalOf(after), baseKcal);
  } finally {
    await cleanup();
  }
});

test("approve: locked client with custom macros and no explicit apply flag is review-only, program untouched", async () => {
  const { client, program } = await createClient();
  try {
    await createLockedCheckin(client.id, 1);
    const pending = await createPendingCheckin(client.id, 2, 150);
    const baseKcal = kcalOf(program);
    const req = {
      user: COACH_REQ_USER,
      params: { checkinId: pending.id },
      body: {
        custom_macros: { calories: 2200, protein: 180, carbs: 200, fats: 70 },
        coach_notes: "macros held while locked",
      },
    };
    const res = mockRes();
    await approveCheckin(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.program_adapted, false);
    assert.equal(res.body.lock_blocked_review_only, true);
    const after = await Program.findByPk(program.id);
    assert.equal(after.version, 1);
    assert.equal(kcalOf(after), baseKcal);
  } finally {
    await cleanup();
  }
});

test("approve: unlocked client with apply_program_adaptation still merges (no regression)", async () => {
  const { client, program } = await createClient();
  try {
    const pending = await createPendingCheckin(client.id, 1, 150);
    const baseKcal = kcalOf(program);
    const req = {
      user: COACH_REQ_USER,
      params: { checkinId: pending.id },
      body: { apply_program_adaptation: true, coach_notes: "approved" },
    };
    const res = mockRes();
    await approveCheckin(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.program_adapted, true);
    const after = await Program.findByPk(program.id);
    assert.equal(kcalOf(after), baseKcal + 150);
    assert.ok(after.version > 1);
  } finally {
    await cleanup();
  }
});

test("submit: unlocked on-track client still auto-applies GREEN (no regression)", async () => {
  const { client, program } = await createClient();
  try {
    const req = { user: { id: client.id, role: "CLIENT" }, body: submitBody(client, 1) };
    const res = mockRes();
    await submitCheckin(req, res);
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.success, true);
    const stored = await CheckinSubmission.findOne({ where: { user_id: client.id, week_number: 1 } });
    assert.ok(stored);
    assert.equal(stored.status, "AUTO_APPLIED");
    assert.equal(stored.analysis_output.triage.tier, "GREEN");
    const after = await Program.findByPk(program.id);
    assert.ok(after.version > 1);
  } finally {
    await cleanup();
  }
});

test("bulk approve: locked client YELLOW check-in approves review-only, lock stays, program untouched", async () => {
  const { client, program } = await createClient();
  try {
    await createLockedCheckin(client.id, 1);
    const yellow = await CheckinSubmission.create({
      user_id: client.id,
      week_number: 2,
      submission_time: new Date(),
      average_weight_kg: 84.5,
      daily_weights_kg: [84.5],
      weight_change_kg: -0.5,
      nutrition_adherence_percent: 95,
      workouts_completed: 4,
      workouts_scheduled: 4,
      biofeedback: { sleep_hours: 7, energy_level: 7, hunger_level: 5, stress_level: 4, recovery_score: 7, sleep_quality: 7, digestion: "normal", soreness_level: 3, mood_score: 7 },
      pain_reports: [],
      status: "PENDING_REVIEW",
      analysis_output: {
        analysis_status: "ON_TRACK",
        training_locked: false,
        triage: {
          tier: "YELLOW",
          reasons: [{ code: "PLAN_CLINICALLY_LOCKED", message_ar: "البرنامج موقوف مؤقتاً لحين مراجعة الكوتش" }],
        },
      },
    });
    const baseKcal = kcalOf(program);
    const req = { user: COACH_REQ_USER, body: { checkin_ids: [yellow.id], coach_notes: "bulk reviewed" } };
    const res = mockRes();
    await bulkApproveCheckins(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.ok(res.body.approved.includes(yellow.id));
    const stored = await CheckinSubmission.findByPk(yellow.id);
    assert.equal(stored.status, "APPROVED");
    const lock = await getActiveClinicalLockout(client.id);
    assert.equal(lock.locked, true);
    const after = await Program.findByPk(program.id);
    assert.equal(after.version, 1);
    assert.equal(kcalOf(after), baseKcal);
  } finally {
    await cleanup();
  }
});

test("correction: locked check-in measurement correction preserves the lock, program untouched", async () => {
  const { client, program } = await createClient();
  try {
    const locked = await createLockedCheckin(client.id, 1);
    const baseKcal = kcalOf(program);
    const req = {
      user: COACH_REQ_USER,
      params: { checkinId: locked.id },
      body: { average_weight_kg: 84.5, correction_reason: "typo fix" },
    };
    const res = mockRes();
    await updateCheckinMeasurements(req, res);
    assert.equal(res.statusCode, 200);
    const stored = await CheckinSubmission.findByPk(locked.id);
    assert.equal(stored.analysis_output.training_locked, true);
    assert.ok(Array.isArray(stored.analysis_output.measurement_corrections));
    assert.equal(stored.analysis_output.measurement_corrections.length, 1);
    const after = await Program.findByPk(program.id);
    assert.equal(after.version, 1);
    assert.equal(kcalOf(after), baseKcal);
  } finally {
    await cleanup();
  }
});

test("preview: locked client preview stays read-only, program untouched", async () => {
  const { client, program } = await createClient();
  try {
    await createLockedCheckin(client.id, 1);
    const pending = await createPendingCheckin(client.id, 2, 150);
    const baseKcal = kcalOf(program);
    const req = { user: COACH_REQ_USER, params: { checkinId: pending.id }, body: {} };
    const res = mockRes();
    await previewAdaptation(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.ok(res.body.adapted);
    assert.ok(res.body.base_targets);
    const after = await Program.findByPk(program.id);
    assert.equal(after.version, 1);
    assert.equal(kcalOf(after), baseKcal);
  } finally {
    await cleanup();
  }
});

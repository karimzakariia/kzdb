import test from "node:test";
import assert from "node:assert/strict";

import { getClientCheckins } from "../src/api/controllers/checkin.controller.js";
import { User, CheckinSubmission } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

// C46 (batch 29): the client history list reads the existing
// GET /api/v1/checkin/client/:code endpoint. This test pins the contract
// the list depends on: the endpoint returns every check-in the client
// submitted, newest week first, with the values the list shows (weight,
// waist, adherence, training days, the sent 1-10 energy/sleep, status).
// The endpoint itself already existed; the defect was that no client-side
// surface ever read it. Every assertion below FAILS on a shape that drops
// a field or reorders the rows.

let phoneSeq = 500;
const nextPhone = () => `01098${String(phoneSeq++).padStart(5, "0")}`;

async function cleanupClient(code) {
  const existing = await User.findOne({ where: { client_code: code } });
  if (!existing) return;
  await CheckinSubmission.destroy({ where: { user_id: existing.id } });
  await existing.destroy();
}

async function makeClient(code) {
  await cleanupClient(code);
  return User.create({
    client_code: code,
    phone_number: nextPhone(),
    full_name: `C46 Trainee ${code}`,
    role: "CLIENT",
    gender: "male",
    plan_approval_status: "APPROVED",
  });
}

async function makeCheckin(userId, week, weight, waist, adherence, workouts, energy10, sleep10, status) {
  return CheckinSubmission.create({
    user_id: userId,
    week_number: week,
    daily_weights_kg: [weight],
    average_weight_kg: weight,
    waist_circumference_cm: waist,
    nutrition_adherence_percent: adherence,
    workouts_completed: workouts,
    workouts_scheduled: 3,
    biofeedback: {
      hunger_level: 3,
      energy_level: 4,
      sleep_quality: 4,
      energy_10: energy10,
      sleep_10: sleep10,
      sleep_hours: 7,
      stress_level: 2,
    },
    pain_reports: [],
    analysis_status: "ON_TRACK",
    analysis_output: { analysis_status: "ON_TRACK" },
    status,
  });
}

const callController = async (fn, req) => {
  const out = {};
  await fn(req, {
    status(c) { out.status = c; return this; },
    json(b) { out.body = b; return this; },
  });
  return out;
};

test.after(async () => {
  await sequelize.close().catch(() => {});
});

test("C46: getClientCheckins returns every submitted check-in, newest week first, with the history values", async () => {
  const code = "TEST_C46_001";
  const client = await makeClient(code);
  try {
    // The real Batch 27 re-test values for client 1001: week 1 submitted
    // (92 / 100 / 85% / 7 / 7 / 3 days, still pending) and week 2 approved
    // (91.0 / 98 / 90% / 8 / 8 / 1 day).
    await makeCheckin(client.id, 1, 92, 100, 85, 3, 7, 7, "PENDING_REVIEW");
    await makeCheckin(client.id, 2, 91.0, 98, 90, 1, 8, 8, "APPROVED");

    const out = await callController(getClientCheckins, {
      user: { id: client.id, role: "CLIENT" },
      params: { userId: code },
    });
    assert.equal(out.status, 200, "the client must read their own history");
    assert.equal(out.body.success, true);
    assert.equal(out.body.checkins.length, 2, "both submitted check-ins must be listed");

    const [newest, older] = out.body.checkins;
    assert.equal(newest.week_number, 2, "newest week first");
    assert.equal(newest.average_weight_kg, 91.0);
    assert.equal(newest.waist_circumference_cm, 98);
    assert.equal(newest.nutrition_adherence_percent, 90);
    assert.equal(newest.workouts_completed, 1);
    assert.equal(newest.biofeedback.energy_10, 8, "the sent 1-10 energy must survive");
    assert.equal(newest.biofeedback.sleep_10, 8);
    assert.equal(newest.status, "APPROVED");

    assert.equal(older.week_number, 1);
    assert.equal(older.average_weight_kg, 92);
    assert.equal(older.waist_circumference_cm, 100);
    assert.equal(older.nutrition_adherence_percent, 85);
    assert.equal(older.workouts_completed, 3);
    assert.equal(older.biofeedback.energy_10, 7);
    assert.equal(older.biofeedback.sleep_10, 7);
    assert.equal(older.status, "PENDING_REVIEW");
  } finally {
    await cleanupClient(code);
  }
});

test("C46: a second cycle adds a second entry to the same history", async () => {
  const code = "TEST_C46_002";
  const client = await makeClient(code);
  try {
    await makeCheckin(client.id, 1, 92, 100, 85, 3, 7, 7, "APPROVED");
    const first = await callController(getClientCheckins, {
      user: { id: client.id, role: "CLIENT" },
      params: { userId: code },
    });
    assert.equal(first.body.checkins.length, 1);

    await makeCheckin(client.id, 2, 91.0, 98, 90, 1, 8, 8, "APPROVED");
    const second = await callController(getClientCheckins, {
      user: { id: client.id, role: "CLIENT" },
      params: { userId: code },
    });
    assert.equal(second.body.checkins.length, 2, "the second cycle must add a second entry");
    assert.equal(second.body.checkins[0].week_number, 2);
    assert.equal(second.body.checkins[1].week_number, 1);
  } finally {
    await cleanupClient(code);
  }
});

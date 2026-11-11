/**
 * C37 (batch 25): energy 8/10 and sleep 8/10 sent in a check-in must reach
 * the coach review page as 8/10 and 8/10.
 *
 * Root cause (proven by this test failing on the base): the web form sends
 * 1-10 values with biofeedback_scale 10, the controller maps them to the
 * engine's 1-5 scale and stores ONLY the engine trio (energy_level /
 * sleep_quality), and the review page renders safeBio.energy / safeBio.sleep
 * — keys that never exist in the stored biofeedback — so it shows "/10"
 * empty for both.
 *
 * The fix stores the sent 1-10 values alongside the engine trio, under
 * explicit energy_10 / sleep_10 keys (NOT under `energy` / `sleep`: the
 * mesocycle debrief, retention radar and milestone metrics already read
 * biofeedback.energy / .sleep as engine-scale 1-5 fallbacks — storing 8
 * there would corrupt their averages).
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { submitCheckin } from "../src/api/controllers/checkin.controller.js";
import { getPendingCheckins } from "../src/api/controllers/program.controller.js";
import { User, IntakeSubmission, Program, CheckinSubmission } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));

const CODE_MAIN = "TEST_C37_ENERGY_SLEEP";
const CODE_NULLS = "TEST_C37_ENERGY_SLEEP_N";
const CODE_NOSCALE = "TEST_C37_ENERGY_SLEEP_S";

function mockRes() {
  const out = { status: 200, body: null };
  const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; return res; } };
  return { res, out };
}

// A live-like request: headers present, so the schedule guard is enforced
// exactly as over HTTP.
const liveReq = (user, body) => ({ user, headers: {}, body });

const createSamplePlan = () => JSON.parse(JSON.stringify(buildMasterEngineV2({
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

async function cleanup(code) {
  const user = await User.findOne({ where: { client_code: code } });
  if (!user) return;
  await CheckinSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
  await Program.destroy({ where: { user_id: user.id } }).catch(() => {});
  await IntakeSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
  await user.destroy().catch(() => {});
}

// Activation 8 days ago: week 1 was due yesterday, its window is open.
async function setupClient(code) {
  await cleanup(code);
  const user = await User.create({ client_code: code, phone_number: "01099000925", full_name: "C37 Test", role: "CLIENT", subscription_package: "MAX" });
  const activation = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  const planData = createSamplePlan();
  planData.cycle_started_at = activation.toISOString();
  await Program.create({ user_id: user.id, status: "ACTIVE", program_data: planData });
  const week1At = new Date(activation.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  return { user, week1At };
}

test.after(async () => {
  await sequelize.close().catch(() => {});
});

test("C37: energy 8/10 + sleep 8/10 sent by the form are stored and reach the review queue as 8/10", async () => {
  const { user, week1At } = await setupClient(CODE_MAIN);
  try {
    const r = mockRes();
    // Exactly what WeeklyCheckinForm sends: 1-10 sliders, scale 10.
    await submitCheckin(liveReq({ id: user.id, role: "CLIENT" }, {
      user_id: CODE_MAIN, weight_kg: 84.5, nutrition_adherence_percent: 50,
      workouts_completed: 3, workouts_scheduled: 3,
      exertional_chest_pain: false, syncope: false, concerning_dizziness: false,
      biofeedback_scale: 10,
      biofeedback: { energy_level: 8, sleep_quality: 8, hunger_level: 5, sleep_hours: 7, stress_level: 3 },
      submission_time: week1At,
    }), r.res);
    assert.equal(r.out.status, 201, JSON.stringify(r.out.body));

    const row = await CheckinSubmission.findOne({ where: { user_id: user.id } });
    assert.ok(row, "check-in row must exist");
    // What the review page renders (safeBio.energy_10 / safeBio.sleep_10).
    assert.equal(row.biofeedback.energy_10, 8, `stored biofeedback must keep the sent 8/10 energy, got ${JSON.stringify(row.biofeedback)}`);
    assert.equal(row.biofeedback.sleep_10, 8, `stored biofeedback must keep the sent 8/10 sleep, got ${JSON.stringify(row.biofeedback)}`);
    // The engine trio is untouched: 8/10 -> engine 4, 5/10 -> engine 3.
    assert.equal(row.biofeedback.energy_level, 4);
    assert.equal(row.biofeedback.sleep_quality, 4);
    assert.equal(row.biofeedback.hunger_level, 3);

    // The review queue endpoint (what CheckinReviewDashboard fetches)
    // carries the same keys to the page. Poor adherence alone is GREEN
    // per the triage classifier, so this row auto-applied at submit;
    // put it back in the queue to prove the endpoint passthrough.
    await row.update({ status: "PENDING_REVIEW" });
    const q = mockRes();
    await getPendingCheckins({}, q.res);
    assert.equal(q.out.status, 200, JSON.stringify(q.out.body));
    const queued = (q.out.body.checkins || []).find((c) => c.user_id === user.id);
    assert.ok(queued, "the check-in must be in the coach review queue");
    assert.equal(queued.biofeedback.energy_10, 8);
    assert.equal(queued.biofeedback.sleep_10, 8);
  } finally {
    await cleanup(CODE_MAIN);
  }
});

test("C37: energy/sleep not chosen stay absent — never a fabricated /10 value", async () => {
  const { user, week1At } = await setupClient(CODE_NULLS);
  try {
    const r = mockRes();
    await submitCheckin(liveReq({ id: user.id, role: "CLIENT" }, {
      user_id: CODE_NULLS, weight_kg: 84.5, nutrition_adherence_percent: 50,
      workouts_completed: 3, workouts_scheduled: 3,
      exertional_chest_pain: false, syncope: false, concerning_dizziness: false,
      biofeedback_scale: 10,
      biofeedback: { energy_level: null, sleep_quality: null, hunger_level: null, sleep_hours: 7, stress_level: 2 },
      submission_time: week1At,
    }), r.res);
    assert.equal(r.out.status, 201, JSON.stringify(r.out.body));
    const row = await CheckinSubmission.findOne({ where: { user_id: user.id } });
    assert.ok(row);
    assert.ok(!("energy_10" in (row.biofeedback || {})), `energy_10 must be absent, got ${JSON.stringify(row.biofeedback)}`);
    assert.ok(!("sleep_10" in (row.biofeedback || {})), `sleep_10 must be absent, got ${JSON.stringify(row.biofeedback)}`);
    assert.equal(row.biofeedback.energy_level, null);
    assert.equal(row.biofeedback.sleep_quality, null);
  } finally {
    await cleanup(CODE_NULLS);
  }
});

test("C37: engine-scale submissions (no scale flag) claim no /10 value", async () => {
  const { user, week1At } = await setupClient(CODE_NOSCALE);
  try {
    const r = mockRes();
    await submitCheckin(liveReq({ id: user.id, role: "CLIENT" }, {
      user_id: CODE_NOSCALE, weight_kg: 84.5, nutrition_adherence_percent: 50,
      workouts_completed: 3, workouts_scheduled: 3,
      exertional_chest_pain: false, syncope: false, concerning_dizziness: false,
      biofeedback: { energy_level: 4, sleep_quality: 4, hunger_level: 3, sleep_hours: 7, stress_level: 2 },
      submission_time: week1At,
    }), r.res);
    assert.equal(r.out.status, 201, JSON.stringify(r.out.body));
    const row = await CheckinSubmission.findOne({ where: { user_id: user.id } });
    assert.ok(row);
    assert.ok(!("energy_10" in (row.biofeedback || {})), `energy_10 must be absent for engine-scale input, got ${JSON.stringify(row.biofeedback)}`);
    assert.ok(!("sleep_10" in (row.biofeedback || {})), `sleep_10 must be absent for engine-scale input, got ${JSON.stringify(row.biofeedback)}`);
    assert.equal(row.biofeedback.energy_level, 4);
    assert.equal(row.biofeedback.sleep_quality, 4);
  } finally {
    await cleanup(CODE_NOSCALE);
  }
});

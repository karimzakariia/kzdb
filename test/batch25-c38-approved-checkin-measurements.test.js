import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { approveCheckin, bulkApproveCheckins } from "../src/api/controllers/checkin.controller.js";
import { getActiveProgramByUserId } from "../src/api/controllers/program.controller.js";
import { User, Program, CheckinSubmission, IntakeSubmission } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));

// C38 (batch 25): an approved check-in's measurements must reach the
// client file and the client panel — weight 92 -> 91.5, waist (intake 100)
// -> 99 — and empty circumferences in the file must fall back to intake.
// Every assertion below FAILS on the 2e70914 base and passes after the fix.
const INTAKE_ANSWERS = {
  gender: "male",
  age: 28,
  height_cm: 178,
  weight_kg: 92,
  circumferences: { neck_cm: 42, waist_cm: 100, hips_cm: 104 },
  primary_goal: "fat_loss",
  neat_level: "moderate",
  occupation_type: "DESK_OFFICE",
  dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: ["none"] },
  injuries_map: { has_injuries: false, selected_areas: ["none"] },
  religion: "MUSLIM",
  strict_allergies: ["none"],
  meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
  training_environment: "commercial_gym",
  training_logistics: { days_per_week: 3, experience_level: "intermediate" },
  recent_training: "ACTIVE",
};

const buildPlan = () => JSON.parse(JSON.stringify(buildMasterEngineV2({
  intake: INTAKE_ANSWERS,
  evaluationContext: { system_time: "2026-10-01T08:00:00.000Z", assessmentDate: "2026-10-01" },
  nutritionFoodCatalog: CATALOG,
  options: {},
})));

let phoneSeq = 100;
const nextPhone = () => `01099${String(phoneSeq++).padStart(5, "0")}`;

async function cleanupClient(code) {
  const existing = await User.findOne({ where: { client_code: code } });
  if (!existing) return;
  await CheckinSubmission.destroy({ where: { user_id: existing.id } });
  await Program.destroy({ where: { user_id: existing.id } });
  await IntakeSubmission.destroy({ where: { user_id: existing.id } });
  await existing.destroy();
}

async function makeClient(code) {
  await cleanupClient(code);
  const client = await User.create({
    client_code: code,
    phone_number: nextPhone(),
    full_name: `C38 Trainee ${code}`,
    role: "CLIENT",
    gender: "male",
    plan_approval_status: "APPROVED",
  });
  await IntakeSubmission.create({ user_id: client.id, answers: INTAKE_ANSWERS, status: "APPROVED" });
  const program = await Program.create({ user_id: client.id, status: "ACTIVE", program_data: buildPlan() });
  return { client, program };
}

async function makeCheckin(userId, week, weight, waist, extraAnalysis = {}) {
  return CheckinSubmission.create({
    user_id: userId,
    week_number: week,
    daily_weights_kg: [weight],
    average_weight_kg: weight,
    waist_circumference_cm: waist,
    nutrition_adherence_percent: 90,
    workouts_completed: 0,
    workouts_scheduled: 3,
    biofeedback: {},
    pain_reports: [],
    analysis_status: "ON_TRACK",
    analysis_output: { analysis_status: "ON_TRACK", ...extraAnalysis },
    status: "PENDING_REVIEW",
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

let coach = null;

test.before(async () => {
  const existing = await User.findOne({ where: { client_code: "COACH_C38_001" } });
  if (existing) await existing.destroy();
  coach = await User.create({
    client_code: "COACH_C38_001",
    phone_number: nextPhone(),
    full_name: "C38 Coach",
    role: "ADMIN",
    gender: "male",
  });
});

test.after(async () => {
  if (coach) await coach.destroy().catch(() => {});
  await sequelize.close().catch(() => {});
});

test("C38: approving a check-in writes its weight and waist into the active program profile", async () => {
  const code = "TEST_C38_001";
  const { client, program } = await makeClient(code);
  try {
    // Sanity on the base shape: the generated profile carries the intake
    // weight (92) and no waist at all — the engine never stored it.
    assert.equal(program.program_data.client_profile.weight_kg, 92);
    assert.equal(program.program_data.client_profile.waist_cm, undefined);

    const checkin = await makeCheckin(client.id, 1, 91.5, 99);
    const out = await callController(approveCheckin, {
      user: { id: coach.id, role: "COACH" },
      params: { checkinId: checkin.id },
      body: {},
    });
    assert.equal(out.status, 200, "approval must succeed");
    assert.equal(out.body.success, true);

    await program.reload();
    const profile = program.program_data.client_profile;
    assert.equal(profile.weight_kg, 91.5, "approved weight must reach the client profile");
    assert.equal(profile.weight, 91.5);
    assert.equal(profile.latest_checkin_weight, 91.5);
    assert.equal(profile.waist_cm, 99, "approved waist must reach the client profile");
    assert.equal(profile.measurement_source?.source, "CHECKIN");
    assert.equal(profile.measurement_source?.week_number, 1);
    assert.equal(profile.measurement_source?.checkin_id, checkin.id);
    // The editor-written client block is what the panel and the plan file
    // read first — it must carry the approved numbers too.
    assert.equal(program.program_data.client?.weight_kg, 91.5, "approved weight must reach the client block the panel and file read first");
    assert.equal(program.program_data.client?.waist_cm, 99);
  } finally {
    await cleanupClient(code);
  }
});

test("C38: the served client program shows the approved weight/waist, and intake fills the other circumferences", async () => {
  const code = "TEST_C38_002";
  const { client } = await makeClient(code);
  try {
    const checkin = await makeCheckin(client.id, 1, 91.5, 99);
    const approved = await callController(approveCheckin, {
      user: { id: coach.id, role: "COACH" },
      params: { checkinId: checkin.id },
      body: {},
    });
    assert.equal(approved.status, 200);

    const out = await callController(getActiveProgramByUserId, {
      user: { id: client.id, role: "CLIENT" },
      params: { user_id: code },
    });
    assert.equal(out.status, 200);
    assert.equal(out.body.user.weight_kg, 91.5, "client panel must show the approved weight, not the frozen 92");
    assert.equal(out.body.user.waist_cm, 99, "client panel must show the approved waist");
    assert.equal(out.body.user.hips_cm, 104, "hips fall back to the intake when no check-in carries them");
    assert.equal(out.body.user.neck_cm, 42, "neck falls back to the intake when no check-in carries it");
  } finally {
    await cleanupClient(code);
  }
});

test("C38: with no check-in at all, the served measurements come from the intake", async () => {
  const code = "TEST_C38_003";
  const { client } = await makeClient(code);
  try {
    const out = await callController(getActiveProgramByUserId, {
      user: { id: client.id, role: "CLIENT" },
      params: { user_id: code },
    });
    assert.equal(out.status, 200);
    assert.equal(out.body.user.weight_kg, 92);
    assert.equal(out.body.user.waist_cm, 100, "waist must come from the intake, never stay empty");
    assert.equal(out.body.user.hips_cm, 104);
    assert.equal(out.body.user.neck_cm, 42);
  } finally {
    await cleanupClient(code);
  }
});

test("C38: a late approval of an older week never regresses newer measurements", async () => {
  const code = "TEST_C38_004";
  const { client, program } = await makeClient(code);
  try {
    const week1 = await makeCheckin(client.id, 1, 91.5, 99);
    const week2 = await makeCheckin(client.id, 2, 90.5, 98);
    const approved2 = await callController(approveCheckin, {
      user: { id: coach.id, role: "COACH" },
      params: { checkinId: week2.id },
      body: {},
    });
    assert.equal(approved2.status, 200);
    await program.reload();
    assert.equal(program.program_data.client_profile.weight_kg, 90.5);
    assert.equal(program.program_data.client_profile.waist_cm, 98);

    // The older week is approved afterwards; its numbers are history, not current.
    const approved1 = await callController(approveCheckin, {
      user: { id: coach.id, role: "COACH" },
      params: { checkinId: week1.id },
      body: {},
    });
    assert.equal(approved1.status, 200);
    await program.reload();
    assert.equal(program.program_data.client_profile.weight_kg, 90.5, "older approval must not overwrite the newer weight");
    assert.equal(program.program_data.client_profile.waist_cm, 98, "older approval must not overwrite the newer waist");

    const out = await callController(getActiveProgramByUserId, {
      user: { id: client.id, role: "CLIENT" },
      params: { user_id: code },
    });
    assert.equal(out.body.user.weight_kg, 90.5);
    assert.equal(out.body.user.waist_cm, 98);
  } finally {
    await cleanupClient(code);
  }
});

test("C38: bulk approval syncs the approved measurements too", async () => {
  const code = "TEST_C38_005";
  const { client, program } = await makeClient(code);
  try {
    const checkin = await makeCheckin(client.id, 1, 91.0, 97, { triage: { tier: "YELLOW" } });
    const out = await callController(bulkApproveCheckins, {
      user: { id: coach.id, role: "COACH" },
      body: { checkin_ids: [checkin.id] },
    });
    assert.equal(out.status, 200);
    assert.deepEqual(out.body.approved, [checkin.id]);
    await program.reload();
    assert.equal(program.program_data.client_profile.weight_kg, 91.0);
    assert.equal(program.program_data.client_profile.waist_cm, 97);
  } finally {
    await cleanupClient(code);
  }
});

test("C38: a check-in without a waist keeps the intake waist instead of blanking it", async () => {
  const code = "TEST_C38_006";
  const { client, program } = await makeClient(code);
  try {
    const checkin = await makeCheckin(client.id, 1, 90.0, null);
    const out = await callController(approveCheckin, {
      user: { id: coach.id, role: "COACH" },
      params: { checkinId: checkin.id },
      body: {},
    });
    assert.equal(out.status, 200);
    await program.reload();
    assert.equal(program.program_data.client_profile.weight_kg, 90.0);
    assert.equal(program.program_data.client_profile.waist_cm, undefined, "no waist in the check-in means no waist overwrite");

    const served = await callController(getActiveProgramByUserId, {
      user: { id: client.id, role: "CLIENT" },
      params: { user_id: code },
    });
    assert.equal(served.body.user.weight_kg, 90.0);
    assert.equal(served.body.user.waist_cm, 100, "served waist falls back to the intake, never to empty");
  } finally {
    await cleanupClient(code);
  }
});

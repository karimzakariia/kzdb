import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { submitCheckin } from "../src/api/controllers/checkin.controller.js";
import { submitPublicIntake } from "../src/api/controllers/intake.controller.js";
import { evaluateClientCheckinSchedule } from "../src/api/services/checkinScheduleService.js";
import { getClientNotifications } from "../src/api/services/notification.service.js";
import { canAccessClientNotifications } from "../src/notifications/notification-access.js";
import { normalizeClientCode } from "../src/api/utils/normalizeClientCode.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { User, IntakeSubmission, Program, CheckinSubmission, Notification } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));

const CODE_A = "B26A_CLIENT_A";
const CODE_B = "B26A_CLIENT_B";
const CODE_COACH = "B26A_COACH";
const CODE_N = "B26AN1002";
const PHONE = "01099002601";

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

const checkinBody = (userId) => ({
  user_id: userId, weight_kg: 84.5, nutrition_adherence_percent: 95,
  workouts_completed: 4, workouts_scheduled: 4,
  exertional_chest_pain: false, syncope: false, concerning_dizziness: false,
  biofeedback: { hunger_level: 2, energy_level: 4, sleep_quality: 4, sleep_hours: 7, stress_level: 2 },
});

const TEST_PHONES = ["01099002601", "01099002602", "01099002603", "01099002604", "01099002605"];
const TEST_CODES = [CODE_A, CODE_B, CODE_COACH, CODE_N];

async function cleanupUser(user) {
  if (!user) return;
  await CheckinSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
  await Notification.destroy({ where: { user_id: user.id } }).catch(() => {});
  await Program.destroy({ where: { user_id: user.id } }).catch(() => {});
  await IntakeSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
  await user.destroy().catch(() => {});
}

async function cleanup(code) {
  const user = await User.findOne({ where: { client_code: code } });
  await cleanupUser(user);
}

// Every test in this file shares one pool of fixture phones/codes, and
// the intake creates users under GENERATED sequential codes — so a
// per-test finally is not enough on its own: sweep every fixture
// identity (by code and by phone) before each test, so a failure in one
// test can never poison the next through the unique phone constraint.
async function cleanupAll() {
  const byCode = await User.findAll({ where: { client_code: TEST_CODES } }).catch(() => []);
  const byPhone = await User.findAll({ where: { phone_number: TEST_PHONES } }).catch(() => []);
  const seen = new Set();
  for (const user of [...byCode, ...byPhone]) {
    if (seen.has(user.id)) continue;
    seen.add(user.id);
    await cleanupUser(user);
  }
}

test.beforeEach(async () => {
  await cleanupAll();
});

test.after(async () => {
  await sequelize.close().catch(() => {});
});

// Exact request body shape sent by frontend/src/pages/FullIntakeForm.jsx
// on submit — with NO personal name anywhere in it.
const formAnswers = () => ({
  health_data_consent: { accepted: true, version: "PDPL-2026-09", accepted_at: "2026-09-01T10:00:00.000Z" },
  gender: "male", age: "28", height_cm: "178", weight_kg: "92",
  circumferences: { neck_cm: "38", waist_cm: "99", hips_cm: "", chest_cm: "", arm_cm: "", thigh_cm: "" },
  primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE",
  dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: ["none"], diabetes: { type: "", uses_insulin: false, icr_ratio: "", hba1c: "" }, female_cases: { is_pcos: false, is_lactating: false, is_postpartum: false } },
  injuries_map: { has_injuries: false, selected_areas: ["none"] },
  smoking_status: "non_smoker", current_meds_supplements_list: [],
  religion: "MUSLIM", strict_allergies: ["none"],
  meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
  sleep_schedule: { pattern: "regular_night", average_hours: "7_8", bedtime_hour: "23:00" },
  training_environment: "commercial_gym",
  training_logistics: { days_per_week: 3, experience_level: "intermediate" },
  recent_training: "ACTIVE",
});

test("normalizeClientCode strips only leading '#' characters", () => {
  assert.equal(normalizeClientCode("#1002"), "1002");
  assert.equal(normalizeClientCode("##1002"), "1002");
  assert.equal(normalizeClientCode("1002"), "1002");
  assert.equal(normalizeClientCode("  #1002 "), "1002");
  assert.equal(normalizeClientCode("10#02"), "10#02");
  assert.equal(normalizeClientCode(null), "");
  assert.equal(normalizeClientCode(undefined), "");
});

test("B26-A P2: the first check-in cycle opens at activation, not at its due date", async () => {
  await cleanup(CODE_A);
  const user = await User.create({ client_code: CODE_A, phone_number: PHONE, full_name: "B26A First Cycle", role: "CLIENT", subscription_package: "MAX" });
  try {
    const planData = createSamplePlan();
    planData.cycle_started_at = new Date().toISOString();
    await Program.create({ user_id: user.id, status: "ACTIVE", program_data: planData });

    const schedule = await evaluateClientCheckinSchedule(user.id, new Date());
    assert.equal(schedule.allowed, true, JSON.stringify(schedule));
    assert.equal(schedule.code, "CHECKIN_WINDOW_OPEN");
    assert.equal(schedule.expected_week_number, 1);
    assert.equal(schedule.first_cycle_open, true);
    assert.ok(new Date(schedule.window_opens_at).getTime() <= Date.now(), "window opens at activation, not in 7 days");
  } finally {
    await cleanup(CODE_A);
  }
});

test("B26-A P2: the first cycle still closes 72h after its due date, and cycle 2 keeps its due-date window", async () => {
  await cleanup(CODE_A);
  const user = await User.create({ client_code: CODE_A, phone_number: PHONE, full_name: "B26A Cycle Close", role: "CLIENT", subscription_package: "MAX" });
  try {
    // Activation 11 days ago, nothing submitted: due day 7 + 72h passed.
    const planData = createSamplePlan();
    planData.cycle_started_at = new Date(Date.now() - 11 * 24 * 60 * 60 * 1000).toISOString();
    await Program.create({ user_id: user.id, status: "ACTIVE", program_data: planData });
    const expired = await evaluateClientCheckinSchedule(user.id, new Date());
    assert.equal(expired.allowed, false, JSON.stringify(expired));
    assert.equal(expired.code, "CHECKIN_WINDOW_EXPIRED");

    // Week 1 submitted, activation 15 days ago: cycle 2 due day 14, open now.
    await CheckinSubmission.create({ user_id: user.id, week_number: 1, daily_weights_kg: [85], average_weight_kg: 85, nutrition_adherence_percent: 95, workouts_completed: 4, workouts_scheduled: 4, biofeedback: {}, pain_reports: [], analysis_output: {} });
    const planData2 = createSamplePlan();
    planData2.cycle_started_at = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000).toISOString();
    const program = await Program.findOne({ where: { user_id: user.id } });
    await program.update({ program_data: planData2 });
    const cycle2 = await evaluateClientCheckinSchedule(user.id, new Date());
    assert.equal(cycle2.allowed, true, JSON.stringify(cycle2));
    assert.equal(cycle2.expected_week_number, 2);
    assert.equal(cycle2.first_cycle_open, false);
  } finally {
    await cleanup(CODE_A);
  }
});

test("B26-A P2: a client submits on activation day; another client's code is refused with CHECKIN_WRONG_OWNER; the coach may submit for the client", async () => {
  // B26-A (P2): the requester is the token, never the body. The old blind
  // body lookup resolved ANY submitted code/phone to that row regardless
  // of who was signed in. (Two accounts cannot share one phone at all —
  // phone_number is unique — so the phone step proves lookup-by-phone
  // resolves to the requester, not to another row.)
  const other = await User.create({ client_code: CODE_B, phone_number: "01099002605", full_name: "B26A Other", role: "CLIENT", subscription_package: "MAX" });
  const user = await User.create({ client_code: CODE_A, phone_number: PHONE, full_name: "B26A Requester", role: "CLIENT", subscription_package: "MAX" });
  const coach = await User.create({ client_code: CODE_COACH, phone_number: "01099002602", full_name: "B26A Coach", role: "ADMIN" });
  try {
    const planData = createSamplePlan();
    planData.cycle_started_at = new Date().toISOString();
    await Program.create({ user_id: user.id, status: "ACTIVE", program_data: planData });

    // Own code on activation day: accepted, week 1, on the requester's row.
    const ok = mockRes();
    await submitCheckin(liveReq({ id: user.id, role: "CLIENT" }, checkinBody(CODE_A)), ok.res);
    assert.equal(ok.out.status, 201, JSON.stringify(ok.out.body));
    assert.equal(ok.out.body.checkin.user_id, user.id);
    assert.equal(ok.out.body.checkin.week_number, 1);

    // Another client's code: refused with the distinct ownership code, nothing stored.
    const wrong = mockRes();
    await submitCheckin(liveReq({ id: user.id, role: "CLIENT" }, checkinBody(CODE_B)), wrong.res);
    assert.equal(wrong.out.status, 403, JSON.stringify(wrong.out.body));
    assert.equal(wrong.out.body.code, "CHECKIN_WRONG_OWNER");
    assert.equal(await CheckinSubmission.count({ where: { user_id: other.id } }), 0);

    // Own phone: resolves to the requester, not to the other row.
    await CheckinSubmission.destroy({ where: { user_id: user.id } });
    const byPhone = mockRes();
    await submitCheckin(liveReq({ id: user.id, role: "CLIENT" }, checkinBody(PHONE)), byPhone.res);
    assert.equal(byPhone.out.status, 201, JSON.stringify(byPhone.out.body));
    assert.equal(byPhone.out.body.checkin.user_id, user.id);
    assert.equal(await CheckinSubmission.count({ where: { user_id: other.id } }), 0);

    // Staff may still submit for the client by code.
    await CheckinSubmission.destroy({ where: { user_id: user.id } });
    const staff = mockRes();
    await submitCheckin(liveReq({ id: coach.id, role: "ADMIN" }, checkinBody(CODE_A)), staff.res);
    assert.equal(staff.out.status, 201, JSON.stringify(staff.out.body));
    assert.equal(staff.out.body.checkin.user_id, user.id);
  } finally {
    await cleanup(CODE_A);
    await cleanup(CODE_B);
    await cleanup(CODE_COACH);
  }
});

test("B26-A P2/P4: a '#'-prefixed code reaches the owning client's inbox and never another's", async () => {
  await cleanup(CODE_N);
  const user = await User.create({ client_code: CODE_N, phone_number: "01099002603", full_name: "B26A Inbox", role: "CLIENT", subscription_package: "MAX" });
  try {
    await Notification.create({ user_id: user.id, client_code: CODE_N, title: "Test", body: "hello", type: "GENERAL", is_read: false });
    assert.equal(canAccessClientNotifications({ userId: user.id, clientCode: CODE_N, role: "CLIENT" }, `#${CODE_N}`), true);
    assert.equal(canAccessClientNotifications({ userId: user.id, clientCode: CODE_N, role: "CLIENT" }, CODE_N), true);
    assert.equal(canAccessClientNotifications({ userId: user.id, clientCode: CODE_N, role: "CLIENT" }, String(user.id)), true);
    assert.equal(canAccessClientNotifications({ userId: user.id, clientCode: CODE_N, role: "CLIENT" }, "#B26A_OTHER"), false);
    assert.equal(canAccessClientNotifications({ userId: 999999, clientCode: "B26A_OTHER", role: "CLIENT" }, `#${CODE_N}`), false);

    const rows = await getClientNotifications(`#${CODE_N}`);
    assert.equal(rows.length, 1, "display-prefixed lookup must find the stored row");
    assert.equal(rows[0].client_code, CODE_N);
  } finally {
    await cleanup(CODE_N);
  }
});

test("B26-A P2: submitting the intake without a name never overwrites the stored client name", async () => {
  const user = await User.create({ client_code: CODE_A, phone_number: PHONE, full_name: "عميل تجريبي", role: "CLIENT", subscription_package: "MAX" });
  try {
    const submit = mockRes();
    await submitPublicIntake({ body: { client_code: CODE_A, phone_number: PHONE, answers: formAnswers() } }, submit.res);
    assert.equal(submit.out.status, 201, JSON.stringify(submit.out.body));
    await user.reload();
    assert.equal(user.full_name, "عميل تجريبي", "the intake fallback must not erase the coach-entered name");
  } finally {
    await cleanup(CODE_A);
  }
});

test("B26-C5: a brand-new client created by intake stores no name — never the generic placeholder", async () => {
  try {
    const submit = mockRes();
    await submitPublicIntake({ body: { client_code: CODE_B, phone_number: "01099002604", answers: formAnswers() } }, submit.res);
    assert.equal(submit.out.status, 201, JSON.stringify(submit.out.body));
    // Client codes are sequential (1001, 1002, ...): a brand-new intake
    // creates the user under the NEXT generated code, not the submitted
    // one — so the created row is found by phone, not by CODE_B.
    const created = await User.findOne({ where: { phone_number: "01099002604" } });
    assert.ok(created, "intake must create the client row");
    assert.match(created.client_code, /^\d+$/, "the new client gets a generated sequential code");
    assert.equal(created.full_name, null, "no name supplied means no name stored — the placeholder must never become the client's name");
  } finally {
    await cleanupAll();
  }
});

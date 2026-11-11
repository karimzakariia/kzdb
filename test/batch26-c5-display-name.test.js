import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { submitPublicIntake, saveDraftIntake, getAllIntakeSubmissions } from "../src/api/controllers/intake.controller.js";
import { generateAndSaveProgram, getActiveProgramByUserId, getPendingCheckins } from "../src/api/controllers/program.controller.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { User, IntakeSubmission, Program, CheckinSubmission, Notification } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));

// B26-C5: the display name must come from the account/intake name — the
// generic placeholder "متدرب جديد" must never be stored as a name and
// must never be served as one, on any surface (dashboard, editor,
// review queue, intake list, notifications).
const CODE_EXIST = "B26C5_EXIST";
const CODE_POISON = "B26C5_POISON";
const CODE_POISON_PAREN = "B26C5_POISON_PAREN";
const CODE_COACH = "B26C5_COACH";
const PHONE_SUBMIT_NEW = "01099002701";
const PHONE_DRAFT_NEW = "01099002702";
const PHONE_EXIST = "01099002703";
const PHONE_GENERATE_NEW = "01099002704";
const PHONE_POISON = "01099002705";
const PHONE_POISON_PAREN = "01099002706";

const TEST_PHONES = [PHONE_SUBMIT_NEW, PHONE_DRAFT_NEW, PHONE_EXIST, PHONE_GENERATE_NEW, PHONE_POISON, PHONE_POISON_PAREN];
const TEST_CODES = [CODE_EXIST, CODE_POISON, CODE_POISON_PAREN, CODE_COACH];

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

// Exact request body shape sent by the intake form on submit — with NO
// personal name anywhere in it (same as B26-A).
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

// Healthy flat-form intake for plan generation (same shape as B5).
// personal is present but EMPTY — the generate endpoint requires the
// key to exist, and an empty one supplies no name (the point of the test).
const HEALTHY_INTAKE = {
  personal: {},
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

const assertNeverPlaceholder = (value, where) => {
  assert.ok(value !== "متدرب جديد" && value !== "متدرب جديد (قيد التعبئة)", `${where} must never show the generic placeholder, got: ${JSON.stringify(value)}`);
};

test("B26-C5: a stored generic placeholder never reads back as a name", async () => {
  const poisoned = await User.create({ client_code: CODE_POISON, phone_number: PHONE_POISON, full_name: "متدرب جديد", role: "CLIENT", subscription_package: "MAX" });
  const poisonedParen = await User.create({ client_code: CODE_POISON_PAREN, phone_number: PHONE_POISON_PAREN, full_name: "متدرب جديد (قيد التعبئة)", role: "CLIENT", subscription_package: "MAX" });
  const real = await User.create({ client_code: CODE_EXIST, phone_number: PHONE_EXIST, full_name: "عميل تجريبي", role: "CLIENT", subscription_package: "MAX" });
  try {
    // The poison stays in storage (history is not rewritten), but no read
    // may present it as the client's name.
    assert.equal(poisoned.getDataValue("full_name"), "متدرب جديد");
    assert.equal(poisoned.full_name, null, "a stored placeholder must read back as no name");
    assert.equal(poisoned.toJSON().full_name, null, "serialized user must not carry the placeholder either");
    assert.equal(poisonedParen.full_name, null, "the draft variant is the same placeholder");
    assert.equal(real.full_name, "عميل تجريبي", "a real stored name is untouched");
  } finally {
    await cleanupUser(poisoned);
    await cleanupUser(poisonedParen);
    await cleanupUser(real);
  }
});

test("B26-C5: intake submit for a brand-new client without a name stores no name", async () => {
  const submit = mockRes();
  await submitPublicIntake({ body: { phone_number: PHONE_SUBMIT_NEW, ...formAnswers() } }, submit.res);
  assert.equal(submit.out.status, 201, JSON.stringify(submit.out.body));
  const created = await User.findOne({ where: { phone_number: PHONE_SUBMIT_NEW } });
  assert.ok(created, "intake must create the client row");
  assertNeverPlaceholder(created.full_name, "created user");
  assert.equal(created.full_name, null, "no name supplied means no name stored — never the placeholder");
  assert.ok(!JSON.stringify(submit.out.body).includes("متدرب جديد"), "the submit response must not leak the placeholder");
});

test("B26-C5: draft save for a brand-new client without a name stores no name", async () => {
  const draft = mockRes();
  await saveDraftIntake({ body: { phone_number: PHONE_DRAFT_NEW, ...formAnswers() } }, draft.res);
  assert.equal(draft.out.status, 200, JSON.stringify(draft.out.body));
  const created = await User.findOne({ where: { phone_number: PHONE_DRAFT_NEW } });
  assert.ok(created, "draft save must create the client row");
  assertNeverPlaceholder(created.full_name, "created user");
  assert.equal(created.full_name, null, "no name supplied means no name stored — never the placeholder");
});

test("B26-C5: plan generation for a brand-new client without a name stores no name", async () => {
  const coach = await User.create({ client_code: CODE_COACH, phone_number: "01099002709", full_name: "B26C5 Coach", role: "ADMIN" });
  try {
    const gen = mockRes();
    await generateAndSaveProgram(
      { user: { id: coach.id, role: "ADMIN" }, body: { phone_number: PHONE_GENERATE_NEW, ...HEALTHY_INTAKE } },
      gen.res,
    );
    assert.equal(gen.out.status, 201, JSON.stringify(gen.out.body));
    const created = await User.findOne({ where: { phone_number: PHONE_GENERATE_NEW } });
    assert.ok(created, "generation must create the client row");
    assertNeverPlaceholder(created.full_name, "created user");
    assert.equal(created.full_name, null, "no name supplied means no name stored — never the placeholder");
    assertNeverPlaceholder(gen.out.body.user?.full_name, "generate response");
  } finally {
    await cleanupUser(await User.findOne({ where: { phone_number: PHONE_GENERATE_NEW } }).catch(() => null));
    await cleanupUser(coach);
  }
});

test("B26-C5: the account name 'عميل تجريبي' survives an intake submit and a plan generation with no name", async () => {
  const user = await User.create({ client_code: CODE_EXIST, phone_number: PHONE_EXIST, full_name: "عميل تجريبي", role: "CLIENT", subscription_package: "MAX" });
  const coach = await User.create({ client_code: CODE_COACH, phone_number: "01099002709", full_name: "B26C5 Coach", role: "ADMIN" });
  try {
    const submit = mockRes();
    await submitPublicIntake({ body: { client_code: CODE_EXIST, phone_number: PHONE_EXIST, ...formAnswers() } }, submit.res);
    assert.equal(submit.out.status, 201, JSON.stringify(submit.out.body));
    await user.reload();
    assert.equal(user.full_name, "عميل تجريبي", "the intake fallback must not erase the coach-entered name");

    const gen = mockRes();
    await generateAndSaveProgram(
      { user: { id: coach.id, role: "ADMIN" }, body: { client_code: CODE_EXIST, phone_number: PHONE_EXIST, ...HEALTHY_INTAKE } },
      gen.res,
    );
    assert.equal(gen.out.status, 201, JSON.stringify(gen.out.body));
    await user.reload();
    assert.equal(user.full_name, "عميل تجريبي", "plan generation must not erase the coach-entered name either");
    assert.equal(gen.out.body.user?.full_name, "عميل تجريبي", "the generate response carries the account name");
  } finally {
    await cleanupUser(user);
    await cleanupUser(coach);
  }
});

test("B26-C5: the active-program endpoint never serves the placeholder (dashboard + editor source)", async () => {
  const user = await User.create({ client_code: CODE_POISON, phone_number: PHONE_POISON, full_name: "متدرب جديد", role: "CLIENT", subscription_package: "MAX", plan_approval_status: "PUBLISHED" });
  try {
    const planData = createSamplePlan();
    planData.cycle_started_at = new Date().toISOString();
    await Program.create({ user_id: user.id, status: "ACTIVE", program_data: planData });

    const res = mockRes();
    await getActiveProgramByUserId({ user: { id: user.id, role: "CLIENT" }, params: { user_id: CODE_POISON } }, res.res);
    assert.equal(res.out.status, 200, JSON.stringify(res.out.body));
    assertNeverPlaceholder(res.out.body.user?.full_name, "active-program user");
    assert.equal(res.out.body.user?.full_name, `متدرب #${CODE_POISON}`, "a nameless client is shown by code, never by a fake name");
  } finally {
    await cleanupUser(user);
  }
});

test("B26-C5: the review queue never serves the placeholder for a poisoned row", async () => {
  const user = await User.create({ client_code: CODE_POISON, phone_number: PHONE_POISON, full_name: "متدرب جديد", role: "CLIENT", subscription_package: "MAX" });
  try {
    await CheckinSubmission.create({ user_id: user.id, week_number: 1, status: "PENDING_REVIEW", daily_weights_kg: [90], average_weight_kg: 90, nutrition_adherence_percent: 90, workouts_completed: 3, workouts_scheduled: 3, biofeedback: {}, pain_reports: [], analysis_output: {} });
    const res = mockRes();
    await getPendingCheckins({}, res.res);
    assert.equal(res.out.status, 200, JSON.stringify(res.out.body));
    const row = (res.out.body.checkins || []).find((c) => c.user?.client_code === CODE_POISON);
    assert.ok(row, "the pending check-in must be listed");
    assertNeverPlaceholder(row.user?.full_name, "review queue user");
  } finally {
    await cleanupUser(user);
  }
});

test("B26-C5: the intake-submissions list never serves the placeholder for a poisoned row", async () => {
  const user = await User.create({ client_code: CODE_POISON, phone_number: PHONE_POISON, full_name: "متدرب جديد", role: "CLIENT", subscription_package: "MAX" });
  try {
    await IntakeSubmission.create({ user_id: user.id, answers: {}, status: "PENDING_COACH_REVIEW", progress_percent: 100 });
    const res = mockRes();
    await getAllIntakeSubmissions({ dbUser: { role: "ADMIN" } }, res.res);
    assert.equal(res.out.status, 200, JSON.stringify(res.out.body));
    const row = (res.out.body.submissions || []).find((s) => s.user?.client_code === CODE_POISON);
    assert.ok(row, "the intake submission must be listed");
    assertNeverPlaceholder(row.user?.full_name, "intake list user");
  } finally {
    await cleanupUser(user);
  }
});

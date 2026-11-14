import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { getActiveProgramByUserId } from "../src/api/controllers/program.controller.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { User, IntakeSubmission, Program, CheckinSubmission, Notification } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));

// B31 (C41): the coach's client-app preview needs the real subscription
// dates to replace its demo "1 أكتوبر 2026 — 1 يناير 2027 / متبقي 81 يوم"
// row. The mobile endpoint (the preview's data source) serves the user
// from a limited-attribute include, so the dates never reach the preview
// even though the user row stores them. The fix serves
// subscription_start_date / subscription_end_date on the served user.
const CODE = "B31C41_DATES";
const PHONE = "01099003101";
const START = new Date("2026-11-10T00:00:00.000Z");
const END = new Date("2027-03-10T00:00:00.000Z");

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

const createSamplePlan = () => JSON.parse(JSON.stringify(buildMasterEngineV2({
  intake: {
    gender: "male", age: "28", height_cm: "178", weight_kg: "92",
    circumferences: { neck_cm: "38", waist_cm: "100", hips_cm: "102" },
    primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE", dangerous_symptoms: ["NONE"],
    medical_conditions: { has_conditions: false, selected: ["none"] }, injuries_map: { has_injuries: false, selected_areas: ["none"] },
    religion: "MUSLIM", strict_allergies: ["none"], meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
    training_environment: "commercial_gym", training_logistics: { days_per_week: 3, experience_level: "intermediate" }, recent_training: "ACTIVE",
  },
  evaluationContext: { system_time: "2026-10-01T08:00:00.000Z", assessmentDate: "2026-10-01" },
  nutritionFoodCatalog: CATALOG,
  options: {},
})));

test.beforeEach(async () => {
  const existing = await User.findOne({ where: { client_code: CODE } }).catch(() => null);
  await cleanupUser(existing);
});

test.after(async () => {
  await sequelize.close().catch(() => {});
});

test("B31-C41: the mobile endpoint serves the real subscription dates on the user", async () => {
  const user = await User.create({
    client_code: CODE,
    phone_number: PHONE,
    full_name: "عميل تجريبي",
    role: "CLIENT",
    subscription_package: "MAX",
    subscription_start_date: START,
    subscription_end_date: END,
    plan_approval_status: "PUBLISHED",
  });
  try {
    const planData = createSamplePlan();
    planData.cycle_started_at = new Date().toISOString();
    await Program.create({ user_id: user.id, status: "ACTIVE", program_data: planData });

    const res = mockRes();
    await getActiveProgramByUserId({ user: { id: user.id, role: "CLIENT" }, params: { user_id: CODE } }, res.res);
    assert.equal(res.out.status, 200, JSON.stringify(res.out.body));
    assert.ok(res.out.body.has_program, "the client must have a program");
    const served = res.out.body.user || {};
    assert.ok(served.subscription_start_date, "subscription_start_date must be served");
    assert.ok(served.subscription_end_date, "subscription_end_date must be served");
    assert.equal(new Date(served.subscription_start_date).toISOString().slice(0, 10), "2026-11-10");
    assert.equal(new Date(served.subscription_end_date).toISOString().slice(0, 10), "2027-03-10");
  } finally {
    await cleanupUser(user);
  }
});

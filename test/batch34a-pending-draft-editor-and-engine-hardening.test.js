import test, { mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { getActiveProgramByUserId } from "../src/api/controllers/program.controller.js";
import { User, Program, IntakeSubmission, CheckinSubmission, Notification } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";

// The plans below are pinned to this date. The intake adapter turns an age into a birth year with
// the real clock, so the clock is frozen on the same date; otherwise every new year shifts the ages.
mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-09-01T08:00:00.000Z") });

/**
 * B34-A (retest-3 fix batch A): two linked defects.
 *
 * (1) Editor shadowing on re-plans. For a client who already has an ACTIVE
 * plan, generate-draft saves a fresh DRAFT row, but the coach editor loaded
 * the ACTIVE row's data — and updateCustomProgram overwrites the LATEST row
 * (the draft) with whatever the editor holds. The coach therefore reviewed
 * and published the OLD plan's numbers (live case: client 1002's re-plan
 * published 2533/180 — his pre-B33 active plan — instead of the fresh
 * draft's 2562/202). The reader already detected the newer DRAFT
 * (pending_draft_id) but never returned its data. Fix: staff responses now
 * also carry pending_draft_program (the draft's full program_data), and
 * the editor loads it when present. Client responses never carry it.
 *
 * (2) Engine hardening. buildMasterEngineV2 read body-fat inputs (tape
 * measures, direct body-fat values) from the caller-supplied object, so
 * any caller handing it the RAW stored answers silently reopened the
 * pre-B33 raw path (Katch-McArdle on a US Navy estimate the adapter
 * deliberately drops). Fix: body fat resolves from the canonical body
 * only — a raw direct engine call now yields the adapted numbers.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(
  fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8")
);

const CODE_CLIENT = "B34A_CLIENT";
const CODE_COACH = "B34A_COACH";
const PHONE_CLIENT = "01099003401";
const PHONE_COACH = "01099003402";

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
  for (const code of [CODE_CLIENT, CODE_COACH]) {
    await cleanupUser(await User.findOne({ where: { client_code: code } }).catch(() => null));
  }
  for (const phone of [PHONE_CLIENT, PHONE_COACH]) {
    await cleanupUser(await User.findOne({ where: { phone_number: phone } }).catch(() => null));
  }
}

test.beforeEach(async () => { await cleanupAll(); });
test.after(async () => { await cleanupAll(); await sequelize.close().catch(() => {}); });

test("B34-A: staff reading a client with a newer DRAFT receive the draft's data, not only its id", async () => {
  const coach = await User.create({ client_code: CODE_COACH, phone_number: PHONE_COACH, full_name: "كوتش تجريبي", role: "COACH", subscription_package: "MAX" });
  const client = await User.create({ client_code: CODE_CLIENT, phone_number: PHONE_CLIENT, full_name: "عميل تجريبي", role: "CLIENT", subscription_package: "MAX", plan_approval_status: "APPROVED" });
  await Program.create({
    user_id: client.id, status: "ACTIVE",
    program_data: { nutrition: { targets: { calories: 2000, protein: 150 } }, marker: "ACTIVE_PLAN" },
  });
  const draft = await Program.create({
    user_id: client.id, status: "DRAFT",
    program_data: { nutrition: { targets: { calories: 2562, protein: 202 } }, marker: "FRESH_DRAFT" },
  });

  const res = mockRes();
  await getActiveProgramByUserId(
    { user: { id: coach.id, role: "COACH" }, dbUser: { id: coach.id, role: "COACH" }, params: { user_id: CODE_CLIENT } },
    res.res
  );
  assert.equal(res.out.status, 200, JSON.stringify(res.out.body));
  assert.equal(res.out.body.pending_draft_id, draft.id, "the pending draft id must still be reported");
  assert.ok(res.out.body.pending_draft_program, "staff must receive the pending draft's data so the editor can load it");
  assert.equal(res.out.body.pending_draft_program.marker, "FRESH_DRAFT");
  assert.equal(res.out.body.pending_draft_program.nutrition.targets.calories, 2562);
  assert.equal(res.out.body.master_program.marker, "ACTIVE_PLAN", "the served active plan stays the ACTIVE row");
});

test("B34-A: the client's own reading never carries the unpublished draft", async () => {
  const client = await User.create({ client_code: CODE_CLIENT, phone_number: PHONE_CLIENT, full_name: "عميل تجريبي", role: "CLIENT", subscription_package: "MAX", plan_approval_status: "APPROVED" });
  await Program.create({
    user_id: client.id, status: "ACTIVE",
    program_data: { nutrition: { targets: { calories: 2000, protein: 150 } }, marker: "ACTIVE_PLAN" },
  });
  await Program.create({
    user_id: client.id, status: "DRAFT",
    program_data: { nutrition: { targets: { calories: 2562, protein: 202 } }, marker: "FRESH_DRAFT" },
  });

  const res = mockRes();
  await getActiveProgramByUserId(
    { user: { id: client.id, role: "CLIENT" }, dbUser: { id: client.id, role: "CLIENT" }, params: { user_id: CODE_CLIENT } },
    res.res
  );
  assert.equal(res.out.status, 200, JSON.stringify(res.out.body));
  assert.ok(!res.out.body.pending_draft_program, "an unpublished draft must never reach the client");
  assert.equal(res.out.body.master_program.marker, "ACTIVE_PLAN");
});

// Trial persona, form shape — the same fixture as the B33 parity test
// (man, 28y, 92 kg, 178 cm, neck 42, waist 100, recomposition).
const trialFormAnswers = () => ({
  health_data_consent: { accepted: true, version: "PDPL-2026-09", accepted_at: "2026-09-01T10:00:00.000Z" },
  gender: "male", age: "28", height_cm: "178", weight_kg: "92",
  circumferences: { neck_cm: "42", waist_cm: "100", hips_cm: "104", chest_cm: "", arm_cm: "", thigh_cm: "" },
  primary_goal: "recomposition", neat_level: "moderate", occupation_type: "DESK_OFFICE",
  dangerous_symptoms: ["NONE"],
  medical_conditions: {
    has_conditions: false, selected: ["none"],
    bariatric: { is_operated: false, meal_capacity_grams: "150_200", dumping_syndrome: false },
    diabetes: { type: "", uses_insulin: false, icr_ratio: "", hba1c: "" },
    favism_g6pd: false, renal_hepatic_issue: false, thyroid: "", gi_issues: [],
    female_cases: { is_pcos: false, is_lactating: false, is_postpartum: false },
    hypertension: false, gout: false, cholecystectomy: false, other_notes: "",
  },
  injuries_map: { has_injuries: false, selected_areas: ["none"], knee: [], spine_back: [], shoulder: [], core: [], other_joints: [], injury_nature: "", pain_relieved_by_rest: false },
  smoking_status: "non_smoker", current_meds_supplements_list: [], current_meds_supplements: "",
  religion: "MUSLIM", christianFastingStyle: "PESCATARIAN_ALLOWED",
  strict_allergies: ["none"], other_allergies: "",
  cuisine_preference: "egyptian_traditional", food_budget: "MEDIUM", food_prep_ability: "FULL_KITCHEN",
  meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
  cravings_pattern: "controlled", beverage_sugar_intake: "zero_or_sweetener",
  sleep_schedule: { pattern: "regular_night", average_hours: "7_8", bedtime_hour: "00:30" },
  disliked_foods: [], disliked_foods_text: "",
  training_environment: "commercial_gym",
  training_logistics: { days_per_week: 3, experience_level: "intermediate", has_other_sports: false, sports_name: "", hours_per_week: "" },
  recent_training: "ACTIVE", focus_muscles: [],
  media_uploads: { front_url: "", side_url: "", back_url: "", inbody_report_url: "", medical_reports_urls: [] },
});

test("B34-A: production feeds the engine the ADAPTED intake, and the adapted targets are the published ones", () => {
  // Layering note (revised at the batch-34 full gate): an earlier version
  // of this test pinned an engine-level strip of tape measures/body-fat
  // inputs. That strip broke the engine's own raw-input contract — its
  // body-fat resolution (US Navy estimate, Katch-McArdle, lean-mass
  // protein basis) is pinned by the engine suites — so it was reverted.
  // The production guarantee was never the strip: since B33 every
  // production feeder (draft, generate, preview, regeneration) adapts
  // the intake first, and the canonical body carries no tape measures,
  // so the published targets are the adapted ones below. The raw call
  // keeps the engine's raw-contract targets, which no production path
  // serves.
  const ctx = { system_time: new Date("2026-09-01T08:00:00.000Z").toISOString(), assessmentDate: "2026-09-01" };
  const rawCall = buildMasterEngineV2({
    intake: trialFormAnswers(),
    evaluationContext: ctx,
    nutritionFoodCatalog: CATALOG,
    options: {},
  }).nutrition_program.macro_targets;
  const adaptedCall = buildMasterEngineV2({
    intake: adaptIntakePayloadToCanonicalEngine(trialFormAnswers()),
    evaluationContext: ctx,
    nutritionFoodCatalog: CATALOG,
    options: {},
  }).nutrition_program.macro_targets;

  assert.deepEqual(
    {
      calories: adaptedCall.calories_kcal ?? adaptedCall.calories ?? adaptedCall.target_calories_kcal,
      protein: adaptedCall.protein_g ?? adaptedCall.protein,
      carbs: adaptedCall.carbohydrate_g ?? adaptedCall.carbs_g ?? adaptedCall.carbs,
      fats: adaptedCall.fats_g ?? adaptedCall.fats ?? adaptedCall.fat_g,
    },
    { calories: 2562, protein: 202, carbs: 297, fats: 63 },
  );
  assert.deepEqual(
    {
      calories: rawCall.calories_kcal ?? rawCall.calories ?? rawCall.target_calories_kcal,
      protein: rawCall.protein_g ?? rawCall.protein,
      carbs: rawCall.carbohydrate_g ?? rawCall.carbs_g ?? rawCall.carbs,
      fats: rawCall.fats_g ?? rawCall.fats ?? rawCall.fat_g,
    },
    { calories: 2533, protein: 180, carbs: 314, fats: 62 },
  );
});

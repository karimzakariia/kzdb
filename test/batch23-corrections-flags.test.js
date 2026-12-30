// B23-13 — corrections as flags only.
// A corrected intake over an ACTIVE plan must NOT silently replace the
// served plan: the rebuild goes into a NEW DRAFT row with a correction
// flag (old vs new values per changed field + the headline target move),
// and the ACTIVE row keeps serving byte-identical until the coach
// publishes. Regeneration over a DRAFT overwrites in place (no flag);
// an identical regeneration proceeds as today (no flag). Regeneration
// over an existing program is COACH/ADMIN only; first generation is
// unchanged. The check-in side is untouched (already flag-only).
import assert from "node:assert/strict";
import test from "node:test";

import {
  diffPlanDrivingIntakeFields,
  buildCorrectionFlags,
} from "../src/intake-correction-diff.js";
import { collectCoachAlerts } from "../frontend/src/utils/coachAlerts.js";
import {
  generateProgram,
  generateAndSaveProgram,
} from "../src/api/controllers/program.controller.js";
import { User, Program, IntakeSubmission } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

// One phone for the merged Wave-4 agent (coordinator): 01099001182.
// Same shared-user note as the B14 file: find-or-created, never destroyed
// in test.after (the sibling file runs in parallel); the agent deletes the
// user at close-out and verifies zero test users remain with this phone.
const PHONE = "01099001182";
const CODE = "TEST_B23_WAVE4_182";

function mockRes() {
  const out = { status: 200, body: null };
  const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; return res; } };
  return { res, out };
}

// Minimal canonical intakes (the shape adaptIntakePayloadToCanonicalEngine
// produces) for the pure diff tests.
function canon(over = {}) {
  const base = {
    personal: { dateOfBirth: "1992-01-01", sex: "MALE" },
    goals: { primary: "FAT_LOSS" },
    body: { weightKg: 80, heightCm: 175, waistCm: 84 },
    lifestyle: { dailyActivity: "MODERATE" },
    medical: { conditions: [], smokingStatus: "NEVER" },
    nutrition: { allergies: [], intolerances: [], medicalExclusions: [], preferredMealCount: 4, dietType: null },
    training: {
      experience: "INTERMEDIATE",
      maxDaysPerWeek: 3,
      location: "commercial_gym",
      equipment: [],
      injuries: [],
      availableTrainingDays: ["MONDAY", "WEDNESDAY", "FRIDAY"],
    },
    cardio: { maxDurationMinutes: 30, maxSessionsPerWeek: 3, walkingAbility: "EASY", averageDailySteps: 8000 },
  };
  return { ...base, ...over };
}

// --- Pure diff (no DB) ---

test("B23-13: diff detects a weight correction with old/new values and the Arabic label", () => {
  const changes = diffPlanDrivingIntakeFields(canon(), canon({ body: { weightKg: 85, heightCm: 175, waistCm: 84 } }));
  assert.equal(changes.length, 1, JSON.stringify(changes));
  assert.equal(changes[0].field, "body.weightKg");
  assert.equal(changes[0].label_ar, "الوزن");
  assert.equal(changes[0].old_value, 80);
  assert.equal(changes[0].new_value, 85);
  assert.ok(changes[0].message_ar.includes("80") && changes[0].message_ar.includes("85"));
});

test("B23-13: diff ignores free-text notes, name, phone, email and payment fields", () => {
  const before = canon();
  const after = canon();
  after.unclassifiedNotes = ["prefers morning training"];
  after.personal = { ...after.personal, firstName: "Different", lastName: "Name" };
  after.phone_number = "01000000001";
  after.email = "other@example.com";
  after.payment = { method: "card", last4: "4242" };
  assert.deepEqual(diffPlanDrivingIntakeFields(before, after), [], "none of these drives the plan");
});

test("B23-13: diff detects condition, goal and training-day changes; identical intakes diff empty", () => {
  const before = canon();
  const after = canon({
    goals: { primary: "MUSCLE_GAIN" },
    medical: { conditions: [{ conditionCode: "HYPERTENSION", stability: "STABLE" }], smokingStatus: "NEVER" },
    training: {
      experience: "INTERMEDIATE",
      maxDaysPerWeek: 4,
      location: "commercial_gym",
      equipment: [],
      injuries: [],
      availableTrainingDays: ["MONDAY", "TUESDAY", "THURSDAY", "SATURDAY"],
    },
  });
  const fields = diffPlanDrivingIntakeFields(before, after).map((c) => c.field);
  assert.ok(fields.includes("goals.primary"), `goal change detected, got ${fields.join(",")}`);
  assert.ok(fields.includes("medical.conditions"), `condition change detected, got ${fields.join(",")}`);
  assert.ok(fields.includes("training.maxDaysPerWeek"), `training-days change detected, got ${fields.join(",")}`);
  assert.deepEqual(diffPlanDrivingIntakeFields(before, canon()), [], "identical intakes diff empty");
});

test("B23-13: correction flag records the headline target move in Arabic", () => {
  const changes = diffPlanDrivingIntakeFields(canon(), canon({ body: { weightKg: 85, heightCm: 175, waistCm: 84 } }));
  const flags = buildCorrectionFlags({
    changes,
    oldTargets: { calories: 1953, protein: 180, carbs: 160, fat: 66 },
    newTargets: { calories: 2100, protein: 190, carbs: 175, fat: 70 },
  });
  assert.ok(flags.corrected_at, "the flag is timestamped");
  assert.equal(flags.changes.length, 1);
  assert.ok(flags.headline_ar.includes("1953") && flags.headline_ar.includes("2100"), `headline carries the calorie move: ${flags.headline_ar}`);
  assert.ok(flags.message_ar.includes("1953") && flags.message_ar.includes("2100"));
  const noMove = buildCorrectionFlags({ changes, oldTargets: { calories: 1953 }, newTargets: { calories: 1953 } });
  assert.equal(noMove.headline_ar, null, "no target move means no headline");
});

// --- DB: generate handlers ---

// The B13 and B14 files share one test user (phone 01099001182) and run
// in parallel under node:test. A MySQL advisory lock serializes the two
// files' DB tests: without it, one file's per-test clearPrograms() can
// delete the other's fixture mid-test — a real full-suite failure on
// 2026-11-09 (the collectCoachAlerts test lost its DRAFT row that way).
// The lock is held on one dedicated connection for the whole file and
// released in test.after; MySQL releases it automatically if this
// process dies. Timeout 600 s — far above either file's runtime. The
// lock is never bypassed: test.before fails loudly if it is not held.
let sharedUserLockConn = null;
async function acquireSharedUserLock() {
  sharedUserLockConn = await sequelize.connectionManager.getConnection();
  const rows = await sequelize.query(
    "SELECT GET_LOCK('b23_wave4_shared_user', 600) AS got",
    { connection: sharedUserLockConn, type: sequelize.QueryTypes.SELECT },
  );
  if (rows?.[0]?.got !== 1) {
    throw new Error("could not acquire the b23_wave4_shared_user lock");
  }
}
async function releaseSharedUserLock() {
  if (!sharedUserLockConn) return;
  try {
    await sequelize.query("SELECT RELEASE_LOCK('b23_wave4_shared_user')", {
      connection: sharedUserLockConn,
      type: sequelize.QueryTypes.SELECT,
    });
  } catch { /* best effort on teardown */ }
  try {
    sequelize.connectionManager.releaseConnection(sharedUserLockConn);
  } catch { /* best effort on teardown */ }
  sharedUserLockConn = null;
}

let user;
// generate-and-save targets CLIENT accounts only and is run by staff.
let coach;
const COACH_CODE = "TEST_B23_13_COACH";

test.before(async () => {
  await acquireSharedUserLock();
  user = await User.findOne({ where: { phone_number: PHONE } });
  if (!user) {
    user = await User.create({
      client_code: CODE,
      phone_number: PHONE,
      full_name: "B23-13 wave-4 merged",
      role: "CLIENT",
    });
  }
  if (user.role !== "CLIENT") await user.update({ role: "CLIENT" });
  await User.destroy({ where: { client_code: COACH_CODE } });
  coach = await User.create({ client_code: COACH_CODE, phone_number: "01098000013", full_name: "B23-13 coach", role: "COACH" });
});

test.after(async () => {
  await coach?.destroy().catch(() => {});
  await Program.destroy({ where: { user_id: user.id } }).catch(() => {});
  await IntakeSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
  await releaseSharedUserLock();
  await sequelize.close().catch(() => {});
});

async function clearPrograms() {
  await Program.destroy({ where: { user_id: user.id } });
  await IntakeSubmission.destroy({ where: { user_id: user.id } });
}

// Flat-form payload (the shape generateAndSaveProgram receives).
function flatPayload(weightKg) {
  return {
    gender: "male",
    age: "34",
    height_cm: "175",
    weight_kg: String(weightKg),
    primary_goal: "fat_loss",
    dangerous_symptoms: ["NONE"],
    medical_conditions: { has_conditions: false, selected: [] },
    injuries_map: { has_injuries: false, selected_areas: ["none"] },
    strict_allergies: ["none"],
    cardio: { walkingAbility: "EASY", averageDailySteps: 8000, maxSessionsPerWeek: 3, maxDurationMinutes: 30 },
    training_logistics: { days_per_week: 3, experience_level: "intermediate" },
    neat_level: "moderate",
  };
}

async function generateSave(weightKg, requesterId = coach.id) {
  const { res, out } = mockRes();
  await generateAndSaveProgram(
    {
      body: {
        client_code: CODE,
        phone_number: PHONE,
        full_name: "B23-13 wave-4 merged",
        ...flatPayload(weightKg),
        personal: { firstName: "Wave", lastName: "Four" },
      },
      user: { id: requesterId },
    },
    res,
  );
  return out;
}

async function programsForUser() {
  return Program.findAll({ where: { user_id: user.id }, order: [["id", "ASC"]] });
}

test("B23-13: corrected weight over an ACTIVE program leaves the ACTIVE row byte-identical and puts the rebuild in a new DRAFT row with the flag", async () => {
  await clearPrograms();
  const first = await generateSave(80);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const rowsBefore = await programsForUser();
  assert.equal(rowsBefore.length, 1, "one program row after the first generation");
  const activeBefore = rowsBefore[0];
  assert.equal(activeBefore.status, "ACTIVE");
  const activeSnapshot = JSON.parse(JSON.stringify(activeBefore.program_data));
  const oldKcal = activeBefore.program_data.nutrition_program?.targets?.target_calories;

  const corrected = await generateSave(85);
  assert.equal(corrected.status, 201, JSON.stringify(corrected.body));
  const rowsAfter = await programsForUser();
  assert.equal(rowsAfter.length, 2, "the correction adds a row instead of overwriting");
  const activeAfter = rowsAfter.find((r) => r.id === activeBefore.id);
  assert.equal(activeAfter.status, "ACTIVE", "the served row stays ACTIVE");
  assert.deepEqual(
    JSON.parse(JSON.stringify(activeAfter.program_data)),
    activeSnapshot,
    "the ACTIVE program is byte-identical — the served plan did not move",
  );
  const draft = rowsAfter.find((r) => r.id !== activeBefore.id);
  assert.equal(draft.status, "DRAFT", "the rebuilt plan waits as a DRAFT for the coach to publish");
  const flags = draft.program_data.correction_flags;
  assert.ok(flags, "the DRAFT row carries the correction flag");
  assert.equal(flags.changes.length, 1, JSON.stringify(flags.changes));
  assert.equal(flags.changes[0].field, "body.weightKg");
  assert.equal(flags.changes[0].old_value, 80);
  assert.equal(flags.changes[0].new_value, 85);
  const newKcal = draft.program_data.nutrition_program?.targets?.target_calories;
  assert.notEqual(newKcal, oldKcal, "the rebuild actually moved the target");
  assert.ok(
    String(flags.headline_ar || "").includes(String(oldKcal)) && String(flags.headline_ar || "").includes(String(newKcal)),
    `headline carries the calorie move ${oldKcal} -> ${newKcal}: ${flags.headline_ar}`,
  );
  const activeCount = rowsAfter.filter((r) => r.status === "ACTIVE").length;
  assert.equal(activeCount, 1, "exactly one ACTIVE row still serves the client");
});

test("B23-13: regeneration over a DRAFT overwrites in place — no new row, no flag", async () => {
  await clearPrograms();
  await generateSave(80);
  await generateSave(85); // correction -> new DRAFT row
  const rowsAfterCorrection = await programsForUser();
  assert.equal(rowsAfterCorrection.length, 2);
  const draftBefore = rowsAfterCorrection.find((r) => r.status === "DRAFT");
  assert.ok(draftBefore);

  const again = await generateSave(88); // another correction, over the DRAFT
  assert.equal(again.status, 201, JSON.stringify(again.body));
  const rowsAfter = await programsForUser();
  assert.equal(rowsAfter.length, 2, "no new row: the DRAFT is overwritten in place");
  const draftAfter = rowsAfter.find((r) => r.id === draftBefore.id);
  assert.equal(draftAfter.status, "DRAFT");
  assert.equal(draftAfter.program_data.correction_flags ?? null, null, "no flag on a DRAFT overwrite");
  assert.equal(
    draftAfter.program_data.nutrition_program?.targets?.target_calories,
    again.body.master_program.nutrition_program?.targets?.target_calories,
    "the DRAFT row holds the newest rebuild",
  );
});

test("B23-13: identical regeneration over ACTIVE proceeds as today — no flag, no new row", async () => {
  await clearPrograms();
  await generateSave(80);
  const again = await generateSave(80);
  assert.equal(again.status, 201, JSON.stringify(again.body));
  const rows = await programsForUser();
  assert.equal(rows.length, 1, "identical regeneration adds no row");
  assert.equal(rows[0].status, "ACTIVE");
  assert.equal(rows[0].program_data.correction_flags ?? null, null, "no flag for an identical regeneration");
});

test("B23-13: generateProgram correction over ACTIVE makes a new DRAFT with the flag; a non-coach regeneration is refused", async () => {
  await clearPrograms();
  await user.update({ role: "COACH" }); // /generate regenerates for the caller's own account
  const { res, out } = mockRes();
  await generateProgram(
    { body: { ...flatPayload(80), personal: { firstName: "Wave", lastName: "Four" } }, user: { id: user.id } },
    res,
  );
  assert.equal(out.status, 201, JSON.stringify(out.body));
  const rowsBefore = await programsForUser();
  assert.equal(rowsBefore.length, 1);
  const activeBefore = rowsBefore[0];
  assert.equal(activeBefore.status, "ACTIVE");
  const activeSnapshot = JSON.parse(JSON.stringify(activeBefore.program_data));

  const { res: res2, out: corrected } = mockRes();
  await generateProgram(
    { body: { ...flatPayload(85), personal: { firstName: "Wave", lastName: "Four" } }, user: { id: user.id } },
    res2,
  );
  assert.equal(corrected.status, 201, JSON.stringify(corrected.body));
  const rowsAfter = await programsForUser();
  assert.equal(rowsAfter.length, 2, "the correction adds a DRAFT row instead of overwriting");
  const activeAfter = rowsAfter.find((r) => r.id === activeBefore.id);
  assert.deepEqual(JSON.parse(JSON.stringify(activeAfter.program_data)), activeSnapshot, "the ACTIVE row is untouched");
  const draft = rowsAfter.find((r) => r.id !== activeBefore.id);
  assert.equal(draft.status, "DRAFT");
  assert.equal(draft.program_data.correction_flags?.changes?.[0]?.field, "body.weightKg");

  await user.update({ role: "CLIENT" });

  // Regeneration over an existing program is COACH/ADMIN only. The
  // requester here does not exist in the DB, so the role re-read finds
  // nobody — the same refusal a CLIENT account gets.
  const { res: res3, out: refused } = mockRes();
  await generateAndSaveProgram(
    {
      body: {
        client_code: CODE,
        phone_number: PHONE,
        full_name: "B23-13 wave-4 merged",
        ...flatPayload(88),
        personal: { firstName: "Wave", lastName: "Four" },
      },
      user: { id: 999999999 },
    },
    res3,
  );
  assert.equal(refused.status, 403, `a non-coach regeneration must be refused, got ${refused.status}`);
});

test("B23-13: collectCoachAlerts surfaces the correction flag for the coach editor", async () => {
  await clearPrograms();
  await generateSave(80);
  await generateSave(85);
  const rows = await programsForUser();
  const draft = rows.find((r) => r.status === "DRAFT");
  assert.ok(draft);
  const alerts = collectCoachAlerts(draft.program_data);
  assert.ok(
    alerts.some((a) => a.includes("80") && a.includes("85")),
    `the weight correction is surfaced: ${JSON.stringify(alerts)}`,
  );
  assert.ok(
    alerts.some((a) => a.includes("السعرات")),
    `the headline target move is surfaced: ${JSON.stringify(alerts)}`,
  );
  const active = rows.find((r) => r.status === "ACTIVE");
  assert.ok(
    !collectCoachAlerts(active.program_data).some((a) => a.includes("80") && a.includes("85")),
    "the served ACTIVE row carries no correction alert",
  );
});

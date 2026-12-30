// B23-14 — hypertension intensity threading + coach clearance.
// The cardio LOW cap: the decision layer used to promise MODERATE to an
// experienced HTN/asthma/smoker client (conditions never reached it);
// the engine then forced LOW. After this package the decision itself caps
// at LOW, the engine enforces the cap, and only a recorded coach
// clearance raises it — to MODERATE steady cardio only. HIIT stays
// blocked even with the clearance (that guard invokes a medical/doctor's
// clearance, not the coach's). The clearance stands until revoked.
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";

import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";
import { evaluateIntake } from "../src/intake-decision-engine/index.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import {
  generateAndSaveProgram,
  setIntensityCapClearance,
  updateCustomProgram,
} from "../src/api/controllers/program.controller.js";
import { User, Program, IntakeSubmission } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";
import { ASSESSMENT_CONTEXT } from "./fixtures/complete-intake.js";

// One phone for the merged Wave-4 agent (coordinator): 01099001182.
// The user is find-or-created (shared with the B13 file, which uses the
// same phone and code) and is NOT destroyed in test.after — the two files
// run in parallel and destroying it from one would pull the rug from the
// other mid-run. The agent deletes the user at close-out and verifies
// zero test users remain with this phone.
const PHONE = "01099001182";
const CODE = "TEST_B23_WAVE4_182";

const evaluationContext = Object.freeze({
  system_time: new Date(ASSESSMENT_CONTEXT.assessmentDate).toISOString(),
  assessmentDate: ASSESSMENT_CONTEXT.assessmentDate,
});

const nutritionFoodCatalog = JSON.parse(
  fs.readFileSync(new URL("../data/catalogs/core-global-food-batch-v1.json", import.meta.url), "utf8"),
);

// Flat-form payload (the shape generateAndSaveProgram receives). An
// experienced fat-loss client with easy walking, 9000 steps and real
// cardio capacity — the profile that used to start at MODERATE.
const basePayload = (over = {}) => ({
  gender: "male",
  age: "34",
  height_cm: "175",
  weight_kg: "82",
  primary_goal: "fat_loss",
  dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: [] },
  injuries_map: { has_injuries: false, selected_areas: ["none"] },
  strict_allergies: ["none"],
  cardio: { walkingAbility: "EASY", averageDailySteps: 9000, maxSessionsPerWeek: 3, maxDurationMinutes: 45 },
  training_logistics: { days_per_week: 3, experience_level: "advanced" },
  neat_level: "moderate",
  ...over,
});

const htnPayload = () => basePayload({
  medical_conditions: { has_conditions: true, selected: ["HYPERTENSION"] },
});
const asthmaPayload = () => basePayload({
  medical_conditions: { has_conditions: true, selected: ["ASTHMA"] },
});
const smokerPayload = () => basePayload({ smoking_status: "current" });

function decide(payload) {
  const canonical = adaptIntakePayloadToCanonicalEngine(payload);
  return evaluateIntake(canonical, evaluationContext);
}

function buildProgram(payload, options = {}) {
  const canonical = adaptIntakePayloadToCanonicalEngine(payload);
  return buildMasterEngineV2({
    intake: canonical,
    evaluationContext,
    nutritionFoodCatalog,
    options,
  });
}

function cardioSessionIntensities(program) {
  return (program.cardio_program?.weekly_schedule?.sessions || []).map((s) => s.intensity);
}
function cardioPrescriptionIntensities(program) {
  return (program.cardio_program?.prescription?.sessions || []).map((s) => s.intensity);
}
function guardrails(program) {
  return program.cardio_program?.clinical_guardrails || {};
}

// --- Decision layer (no DB) ---

test("B23-14: decision caps an experienced HTN client at LOW (was MODERATE)", () => {
  const d = decide(htnPayload());
  assert.equal(d.plan_status, "READY_FOR_DRAFT");
  assert.equal(d.cardio_decision.strategy, "CARDIO_SESSIONS");
  assert.equal(
    d.cardio_decision.intensity_start,
    "LOW",
    "hypertension caps the start at LOW — the decision must not promise MODERATE",
  );
  assert.ok(
    (d.cardio_decision.reasons || []).some((r) => r.code === "CARDIO_LOW_INTENSITY_CLINICAL_CAP"),
    "the decision names the clinical cap as the reason",
  );
});

test("B23-14: decision still starts an experienced healthy client at MODERATE", () => {
  const d = decide(basePayload());
  assert.equal(d.cardio_decision.intensity_start, "MODERATE");
  assert.ok(
    (d.cardio_decision.reasons || []).some((r) => r.code === "CARDIO_MODERATE_INTENSITY_SAFE_START"),
  );
});

test("B23-14: decision caps experienced asthma and current-smoker clients at LOW", () => {
  assert.equal(decide(asthmaPayload()).cardio_decision.intensity_start, "LOW");
  assert.equal(decide(smokerPayload()).cardio_decision.intensity_start, "LOW");
});

// --- Master engine (no DB) ---

test("B23-14: engine enforces the LOW cap without a clearance (sessions + prescription LOW, HIIT banned)", () => {
  const program = buildProgram(htnPayload());
  const g = guardrails(program);
  assert.equal(g.htn_asthma_low_cap_active, true, "the cap flag is on");
  assert.equal(g.hiit_banned, true, "HIIT is banned for the capped client");
  assert.ok(cardioSessionIntensities(program).length > 0, "the plan has cardio sessions");
  assert.ok(
    cardioSessionIntensities(program).every((i) => i === "LOW"),
    `every served session is LOW, got ${cardioSessionIntensities(program).join(",")}`,
  );
  assert.ok(
    cardioPrescriptionIntensities(program).every((i) => i === "LOW"),
    "the prescription dose is LOW too",
  );
  assert.equal(g.coach_intensity_clearance ?? null, null, "no clearance is recorded");
});

test("B23-14: engine raises a cleared client to MODERATE — but HIIT stays banned", () => {
  const clearance = {
    cleared_by: 1,
    cleared_by_name: "Coach Test",
    cleared_at: "2026-11-09T00:00:00.000Z",
    notes: "ضغط مضبوط بالأدوية، الطبيب سمح بالمعتدل",
    level: "MODERATE",
  };
  const program = buildProgram(htnPayload(), { coach_intensity_clearance: clearance });
  const g = guardrails(program);
  assert.equal(g.htn_asthma_low_cap_active, false, "the cap is off once cleared");
  assert.equal(g.hiit_banned, true, "the clearance does NOT unblock HIIT — that needs a doctor, not the coach");
  assert.ok(
    cardioSessionIntensities(program).every((i) => i === "MODERATE"),
    `every served session is MODERATE, got ${cardioSessionIntensities(program).join(",")}`,
  );
  assert.ok(
    cardioPrescriptionIntensities(program).every((i) => i === "MODERATE"),
    "the prescription dose is MODERATE too",
  );
  assert.equal(g.coach_intensity_clearance.level, "MODERATE", "a clearance never raises above MODERATE");
  assert.equal(g.coach_intensity_clearance.cleared_by_name, "Coach Test");
  assert.ok(
    !cardioSessionIntensities(program).includes("HIGH") && !cardioPrescriptionIntensities(program).includes("HIGH"),
    "HIGH is not a decision-layer value and never appears",
  );
});

test("B23-14: engine leaves a healthy experienced client untouched (no cap, no clearance slot)", () => {
  const program = buildProgram(basePayload());
  const g = guardrails(program);
  assert.equal(g.htn_asthma_low_cap_active, false);
  assert.equal(g.hiit_banned, false);
  assert.ok(cardioSessionIntensities(program).every((i) => i === "MODERATE"));
});

// --- DB: clearance endpoint, regeneration, editor check ---

function mockRes() {
  const out = { status: 200, body: null };
  const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; return res; } };
  return { res, out };
}

// The B13 and B14 files share one test user (phone 01099001182) and run
// in parallel under node:test. A MySQL advisory lock serializes the two
// files' DB tests: without it, one file's per-test clearPrograms() can
// delete the other's fixture mid-test — a real full-suite failure on
// 2026-11-09 (the B13 collectCoachAlerts test lost its DRAFT row that
// way). The lock is held on one dedicated connection for the whole file
// and released in test.after; MySQL releases it automatically if this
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
const COACH_CODE = "TEST_B23_14_COACH";

test.before(async () => {
  await acquireSharedUserLock();
  user = await User.findOne({ where: { phone_number: PHONE } });
  if (!user) {
    user = await User.create({
      client_code: CODE,
      phone_number: PHONE,
      full_name: "B23-14 wave-4 merged",
      role: "CLIENT",
    });
  }
  if (user.role !== "CLIENT") await user.update({ role: "CLIENT" });
  await User.destroy({ where: { client_code: COACH_CODE } });
  coach = await User.create({ client_code: COACH_CODE, phone_number: "01098000014", full_name: "B23-14 coach", role: "COACH" });
});

test.after(async () => {
  await coach?.destroy().catch(() => {});
  // Programs + submissions are this file's own rows; the shared user row
  // stays for the sibling B13 file and is deleted by the agent at close-out.
  await Program.destroy({ where: { user_id: user.id } }).catch(() => {});
  await IntakeSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
  await releaseSharedUserLock();
  await sequelize.close().catch(() => {});
});

async function clearPrograms() {
  await Program.destroy({ where: { user_id: user.id } });
  await IntakeSubmission.destroy({ where: { user_id: user.id } });
}

async function generateHtn() {
  const { res, out } = mockRes();
  await generateAndSaveProgram(
    {
      body: {
        client_code: CODE,
        phone_number: PHONE,
        full_name: "B23-14 wave-4 merged",
        ...htnPayload(),
        personal: { firstName: "Wave", lastName: "Four" },
      },
      user: { id: coach.id },
    },
    res,
  );
  return out;
}

async function latestProgram() {
  return Program.findOne({ where: { user_id: user.id }, order: [["id", "DESC"]] });
}

test("B23-14: clearance endpoint guards — non-coach 403, missing confirmation/notes 400, no program 404", async () => {
  await clearPrograms();
  const noProgram = mockRes();
  await setIntensityCapClearance(
    { params: { user_id: String(user.id) }, body: { confirmed: true, notes: "x" }, user: { id: coach.id } },
    noProgram.res,
  );
  assert.equal(noProgram.out.status, 404, "nothing to clear without a program");

  await generateHtn();
  const nonCoach = mockRes();
  await setIntensityCapClearance(
    { params: { user_id: String(user.id) }, body: { confirmed: true, notes: "x" }, user: { id: 999999999 } },
    nonCoach.res,
  );
  assert.equal(nonCoach.out.status, 403, "a non-coach requester cannot clear the cap");

  const unconfirmed = mockRes();
  await setIntensityCapClearance(
    { params: { user_id: String(user.id) }, body: { confirmed: false, notes: "سمحنا" }, user: { id: coach.id } },
    unconfirmed.res,
  );
  // confirmed:false is the REVOKE shape, not a missing confirmation — with
  // no clearance recorded there is nothing to revoke, so it fails.
  assert.equal(unconfirmed.out.status, 400, `revoke-without-clearance must fail, got ${unconfirmed.out.status}`);

  const noNotes = mockRes();
  await setIntensityCapClearance(
    { params: { user_id: String(user.id) }, body: { confirmed: true, notes: "   " }, user: { id: coach.id } },
    noNotes.res,
  );
  assert.equal(noNotes.out.status, 400, "empty notes cannot clear the cap");
});

test("B23-14: clearance endpoint records the clearance and audits it; the cap cannot rise without one", async () => {
  await clearPrograms();
  const gen = await generateHtn();
  assert.equal(gen.status, 201, JSON.stringify(gen.body));
  const before = await latestProgram();
  assert.equal(before.program_data.cardio_program.clinical_guardrails.htn_asthma_low_cap_active, true);
  assert.ok(
    cardioSessionIntensities(before.program_data).every((i) => i === "LOW"),
    "the served plan is LOW before any clearance",
  );

  const { res, out } = mockRes();
  await setIntensityCapClearance(
    {
      params: { user_id: String(user.id) },
      body: { confirmed: true, notes: "ضغط مضبوط بالأدوية، الطبيب سمح بالمعتدل" },
      user: { id: coach.id },
      headers: {},
    },
    res,
  );
  assert.equal(out.status, 200, JSON.stringify(out.body));
  const after = await latestProgram();
  const clearance = after.program_data.cardio_program.clinical_guardrails.coach_intensity_clearance;
  assert.ok(clearance, "the clearance is stored on the program's guardrails");
  assert.equal(clearance.cleared_by, coach.id);
  assert.equal(clearance.level, "MODERATE");
  assert.equal(clearance.notes, "ضغط مضبوط بالأدوية، الطبيب سمح بالمعتدل");
  assert.ok(clearance.cleared_at, "the clearance is timestamped");

  const auditPath = new URL(
    `../backups/audit/audit-${new Date().toISOString().split("T")[0]}.log`,
    import.meta.url,
  );
  const auditText = fs.readFileSync(auditPath, "utf8");
  assert.ok(
    auditText.includes("COACH_INTENSITY_CAP_CLEARANCE") && auditText.includes(String(coach.id)),
    "the clearance is audited with the coach's id",
  );
});

test("B23-14: the clearance survives a regeneration and the served sessions rise to MODERATE", async () => {
  await clearPrograms();
  await generateHtn();
  const { res, out } = mockRes();
  await setIntensityCapClearance(
    {
      params: { user_id: String(user.id) },
      body: { confirmed: true, notes: "ضغط مضبوط، سمحنا بالمعتدل" },
      user: { id: coach.id },
      headers: {},
    },
    res,
  );
  assert.equal(out.status, 200, JSON.stringify(out.body));

  const regen = await generateHtn();
  assert.equal(regen.status, 201, JSON.stringify(regen.body));
  const program = await latestProgram();
  const g = program.program_data.cardio_program.clinical_guardrails;
  assert.ok(g.coach_intensity_clearance, "the clearance survives the fresh generation (new program row)");
  assert.equal(g.coach_intensity_clearance.level, "MODERATE");
  assert.equal(g.htn_asthma_low_cap_active, false, "the cap is off in the regenerated plan");
  assert.equal(g.hiit_banned, true, "HIIT is still banned after the clearance");
  assert.ok(
    cardioSessionIntensities(program.program_data).every((i) => i === "MODERATE"),
    "the regenerated served sessions are MODERATE",
  );
});

test("B23-14: editor save warns (not blocks) a Zone 3 raise while the cap is active; silent once cleared", async () => {
  await clearPrograms();
  await generateHtn();
  const stored = await latestProgram();
  assert.equal(stored.program_data.cardio_program.clinical_guardrails.htn_asthma_low_cap_active, true);

  async function editorSaveWithZone(zone) {
    // The editor always saves the CURRENT program (reloaded after any
    // change, e.g. a clearance recorded in the cardio tab) — never a
    // snapshot from before the clearance.
    const current = await latestProgram();
    const edited = JSON.parse(JSON.stringify(current.program_data));
    edited.cardio = { ...(edited.cardio || {}), target_heart_rate_zone: zone, modality: "مشي" };
    const { res, out } = mockRes();
    await updateCustomProgram(
      { body: { user_id: String(user.id), program_data: edited }, user: { id: coach.id } },
      res,
    );
    return out;
  }

  const warned = await editorSaveWithZone("Zone 3");
  assert.equal(warned.status, 200, `a cap raise warns, it never 409s: ${JSON.stringify(warned.body)}`);
  assert.ok(
    String(warned.body?.clinical_warning || "").includes("سقف شدة الكارديو"),
    "the save warns about the cardio intensity cap",
  );
  const savedWarned = await latestProgram();
  assert.equal(
    savedWarned.program_data.clinical_guardrails.coach_override_cardio_intensity,
    true,
    "the override flag is recorded",
  );

  // With a clearance recorded, the same edit is expected and silent.
  const { res, out } = mockRes();
  await setIntensityCapClearance(
    {
      params: { user_id: String(user.id) },
      body: { confirmed: true, notes: "ضغط مضبوط، سمحنا بالمعتدل" },
      user: { id: coach.id },
      headers: {},
    },
    res,
  );
  assert.equal(out.status, 200, JSON.stringify(out.body));
  const cleared = await editorSaveWithZone("Zone 3");
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  assert.ok(
    !String(cleared.body?.clinical_warning || "").includes("سقف شدة الكارديو"),
    "no cap warning once the clearance is recorded",
  );
});

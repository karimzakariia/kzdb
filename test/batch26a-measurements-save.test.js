import test from "node:test";
import assert from "node:assert/strict";

import { updateCustomProgram, getActiveProgramByUserId } from "../src/api/controllers/program.controller.js";
import { User, Program, CheckinSubmission, IntakeSubmission } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

// B26-A P1 (DB-backed): an editor save must never bake the old invented
// constants (26y / 180cm / 80kg) into the stored plan. The server rewrites
// the client block from the plan's own client_profile on every save, and
// the active-program reader serves the real measurements.
// NOTE: needs the local test database (same as test/batch5-save-path-active.test.js).
const CLIENT = "B26A_MEAS_SAVE_100";
const COACH = "B26A_MEAS_SAVE_COACH";
const weeks = [1, 2, 3, 4, 5].map((n) => ({ week_number: n, sessions: [{ exercises: [{ exercise_code: "GOBLET_SQUAT", sets: 3 }] }] }));

// Editor-shaped plan: the stored client block carries the OLD invented
// constants, while client_profile (engine output from the intake) is real.
const bakedPlan = () => ({
  cycle_number: 1,
  client: { full_name: "عميل تجريبي", client_code: CLIENT, age: 26, height_cm: 180, weight_kg: 80, gender: "male" },
  client_profile: { gender: "male", age: 28, weight_kg: 92, height_cm: 178, bmi: 29, training_environment: "commercial_gym", experience_level: "INTERMEDIATE", injuries: [], conditions: [], allergies: [] },
  nutrition: { targets: { calories: 2280, protein: 176, carbs: 268, fats: 56 }, meals: [] },
  training_program: { weeks },
});

function mockRes() {
  const out = { status: 200, body: null };
  const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; return res; } };
  return { res, out };
}

async function fresh(code, phone, role) {
  const existing = await User.findOne({ where: { client_code: code } });
  if (existing) {
    await CheckinSubmission.destroy({ where: { user_id: existing.id } }).catch(() => {});
    await Program.destroy({ where: { user_id: existing.id } }).catch(() => {});
    await IntakeSubmission.destroy({ where: { user_id: existing.id } }).catch(() => {});
    await existing.destroy();
  }
  return User.create({ client_code: code, phone_number: phone, full_name: code, role });
}

test.after(async () => {
  await sequelize.close().catch(() => {});
});

test("B26-A P1: saving a draft repairs the baked wrong client block from the plan's own profile", async () => {
  const client = await fresh(CLIENT, "01099002610", "CLIENT");
  const coach = await fresh(COACH, "01099002611", "ADMIN");
  try {
    await Program.create({ user_id: client.id, status: "ACTIVE", program_data: bakedPlan() });

    const save = mockRes();
    await updateCustomProgram(
      { user: { id: coach.id }, body: { client_code: CLIENT, program_data: bakedPlan() } },
      save.res,
    );
    assert.equal(save.out.status, 200, JSON.stringify(save.out.body));

    const stored = await Program.findOne({ where: { user_id: client.id }, order: [["id", "DESC"]] });
    assert.deepEqual(
      { age: stored.program_data.client.age, height_cm: stored.program_data.client.height_cm, weight_kg: stored.program_data.client.weight_kg },
      { age: 28, height_cm: 178, weight_kg: 92 },
      "the stored block must carry the intake measurements, not 26 / 180 / 80",
    );
    assert.equal(stored.program_data.client.full_name, "عميل تجريبي");
  } finally {
    await Program.destroy({ where: { user_id: client.id } }).catch(() => {});
    await IntakeSubmission.destroy({ where: { user_id: client.id } }).catch(() => {});
    await client.destroy().catch(() => {});
    await coach.destroy().catch(() => {});
  }
});

test("B26-A P1: a first save (no stored program yet) stores the repaired block, and the active reader serves the real measurements", async () => {
  const client = await fresh(CLIENT, "01099002610", "CLIENT");
  const coach = await fresh(COACH, "01099002611", "ADMIN");
  try {
    const save = mockRes();
    await updateCustomProgram(
      { user: { id: coach.id }, body: { client_code: CLIENT, program_data: bakedPlan() } },
      save.res,
    );
    assert.equal(save.out.status, 200, JSON.stringify(save.out.body));

    const stored = await Program.findOne({ where: { user_id: client.id }, order: [["id", "DESC"]] });
    assert.equal(stored.status, "DRAFT");
    assert.deepEqual(
      { age: stored.program_data.client.age, height_cm: stored.program_data.client.height_cm, weight_kg: stored.program_data.client.weight_kg },
      { age: 28, height_cm: 178, weight_kg: 92 },
    );

    // The reader serves the profile measurements in the user object.
    const read = mockRes();
    await getActiveProgramByUserId({ user: { id: coach.id }, params: { user_id: CLIENT } }, read.res);
    assert.equal(read.out.status, 200, JSON.stringify(read.out.body));
    assert.equal(read.out.body.user.age, 28);
    assert.equal(read.out.body.user.height_cm, 178);
    assert.equal(read.out.body.user.weight_kg, 92);
  } finally {
    await Program.destroy({ where: { user_id: client.id } }).catch(() => {});
    await IntakeSubmission.destroy({ where: { user_id: client.id } }).catch(() => {});
    await client.destroy().catch(() => {});
    await coach.destroy().catch(() => {});
  }
});

test("B26-A P1: a plan with no client_profile keeps the editor's values as sent (no invention, no deletion)", async () => {
  const client = await fresh(CLIENT, "01099002610", "CLIENT");
  const coach = await fresh(COACH, "01099002611", "ADMIN");
  try {
    await Program.create({ user_id: client.id, status: "ACTIVE", program_data: bakedPlan() });

    const planNoProfile = bakedPlan();
    delete planNoProfile.client_profile;
    const save = mockRes();
    await updateCustomProgram(
      { user: { id: coach.id }, body: { client_code: CLIENT, program_data: planNoProfile } },
      save.res,
    );
    assert.equal(save.out.status, 200, JSON.stringify(save.out.body));

    const stored = await Program.findOne({ where: { user_id: client.id }, order: [["id", "DESC"]] });
    assert.deepEqual(
      { age: stored.program_data.client.age, height_cm: stored.program_data.client.height_cm, weight_kg: stored.program_data.client.weight_kg },
      { age: 26, height_cm: 180, weight_kg: 80 },
      "without a profile there is nothing to repair from — the sent values stand",
    );
  } finally {
    await Program.destroy({ where: { user_id: client.id } }).catch(() => {});
    await IntakeSubmission.destroy({ where: { user_id: client.id } }).catch(() => {});
    await client.destroy().catch(() => {});
    await coach.destroy().catch(() => {});
  }
});

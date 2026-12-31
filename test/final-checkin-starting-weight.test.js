// A check-in correction changes that check-in and the current weight, never the client's starting weight.
import test from "node:test";
import assert from "node:assert/strict";

import { approveCheckin, updateCheckinMeasurements } from "../src/api/controllers/checkin.controller.js";
import { getClients } from "../src/api/controllers/client.controller.js";
import { getPendingCheckins } from "../src/api/controllers/program.controller.js";
import { User, Program, CheckinSubmission, IntakeSubmission } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";
import { resolveAuthoritativeMeasurements } from "../frontend/src/utils/measurementSyncEngine.js";

let phoneSeq = 100;
const nextPhone = () => `01097${String(phoneSeq++).padStart(5, "0")}`;

async function removeUser(code) {
  const user = await User.findOne({ where: { client_code: code } });
  if (!user) return;
  await CheckinSubmission.destroy({ where: { user_id: user.id } });
  await Program.destroy({ where: { user_id: user.id } });
  await IntakeSubmission.destroy({ where: { user_id: user.id } });
  await user.destroy();
}

async function makeClient(code, { intake = { weight_kg: 90 }, profile = { weight_kg: 90 } } = {}) {
  await removeUser(code);
  const client = await User.create({ client_code: code, phone_number: nextPhone(), full_name: code, role: "CLIENT", gender: "male" });
  if (intake) await IntakeSubmission.create({ user_id: client.id, answers: intake, status: "APPROVED" });
  const program = await Program.create({ user_id: client.id, status: "ACTIVE", program_data: { client_profile: profile } });
  return { client, program };
}

const makeCheckin = (userId, week, weight) => CheckinSubmission.create({
  user_id: userId, week_number: week, daily_weights_kg: [weight], average_weight_kg: weight,
  nutrition_adherence_percent: 90, workouts_completed: 0, workouts_scheduled: 3, biofeedback: {}, pain_reports: [],
  analysis_status: "ON_TRACK", analysis_output: { analysis_status: "ON_TRACK" }, status: "PENDING_REVIEW",
});

let coach;
const call = async (fn, checkinId, body) => {
  const out = {};
  await fn({ user: { id: coach.id, role: "ADMIN" }, params: { checkinId }, body },
    { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } });
  assert.equal(out.status, 200, JSON.stringify(out.body));
};
const correct = (checkin, weight) => call(updateCheckinMeasurements, checkin.id, { average_weight_kg: weight, correction_reason: "scale" });
const profileOf = async (program) => (await program.reload()).program_data.client_profile;
/** The starting weight as a reader without the intake sees it. */
const startOf = (program) => resolveAuthoritativeMeasurements({ program }).starting_weight_kg;

test.before(async () => {
  await removeUser("COACH_FSW");
  coach = await User.create({ client_code: "COACH_FSW", phone_number: nextPhone(), full_name: "coach", role: "ADMIN", gender: "male" });
});
test.after(async () => {
  for (const code of ["FSW_1", "FSW_2", "FSW_3", "FSW_4", "FSW_5", "FSW_6"]) await removeUser(code).catch(() => {});
  await coach?.destroy().catch(() => {});
  await sequelize.close().catch(() => {});
});

test("correcting the only check-in (week 1) keeps the starting weight", async () => {
  const { client, program } = await makeClient("FSW_1");
  const checkin = await makeCheckin(client.id, 1, 82.5);
  await correct(checkin, 82.4);
  const profile = await profileOf(program);
  assert.equal(startOf(program), 90);
  assert.equal(profile.starting_weight, 90);
  assert.equal(profile.weight_kg, 82.4, "weight_kg still means the current weight");
  assert.equal((await checkin.reload()).average_weight_kg, 82.4);
});

test("correcting a later check-in touches that week only", async () => {
  const { client, program } = await makeClient("FSW_2");
  const first = await makeCheckin(client.id, 1, 86);
  const second = await makeCheckin(client.id, 2, 82.5);
  await correct(second, 82.4);
  await program.reload();
  assert.equal(startOf(program), 90);
  assert.equal((await first.reload()).average_weight_kg, 86);
});

test("approval then correction keeps the starting weight", async () => {
  const { client, program } = await makeClient("FSW_3");
  const checkin = await makeCheckin(client.id, 1, 82.5);
  await call(approveCheckin, checkin.id, {});
  assert.equal((await profileOf(program)).weight_kg, 82.5);
  assert.equal(startOf(program), 90);
  await correct(checkin, 82.4);
  assert.equal((await profileOf(program)).weight_kg, 82.4);
  assert.equal(startOf(program), 90);
});

test("two corrections keep the first stored starting weight; the intake wins over the profile", async () => {
  const { client, program } = await makeClient("FSW_4", { profile: { weight_kg: 89 } });
  const checkin = await makeCheckin(client.id, 1, 82.5);
  await correct(checkin, 82.4);
  await IntakeSubmission.update({ answers: { weight_kg: 70 } }, { where: { user_id: client.id } });
  await correct(checkin, 82.3);
  assert.equal((await profileOf(program)).starting_weight, 90);
  assert.equal(startOf(program), 90);
});

test("an already overwritten profile weight is repaired from the intake weight", async () => {
  const { client, program } = await makeClient("FSW_5", {
    profile: { weight_kg: 82.5, latest_checkin_weight: 82.5, measurement_source: { source: "CHECKIN" } },
  });
  await correct(await makeCheckin(client.id, 1, 82.5), 82.4);
  await program.reload();
  assert.equal(startOf(program), 90);
});

test("without an intake a check-in weight is never stored as the starting weight", async () => {
  const fresh = await makeClient("FSW_6", { intake: null });
  const checkin = await makeCheckin(fresh.client.id, 1, 82.5);
  await correct(checkin, 82.4);
  assert.equal((await profileOf(fresh.program)).starting_weight, 90, "the pre-overwrite profile weight");

  await fresh.program.update({ program_data: { client_profile: { weight_kg: 82.4, latest_checkin_weight: 82.4 } } });
  await correct(checkin, 82.3);
  assert.equal((await profileOf(fresh.program)).starting_weight, undefined);
});

test("the coach lists carry the starting weight, not the corrected first check-in", async () => {
  const { client } = await makeClient("FSW_1", { profile: { weight_kg: 90 } });
  await correct(await makeCheckin(client.id, 1, 82.5), 82.4);
  const out = {};
  const res = { status() { return this; }, json(b) { out.body = b; return this; } };
  await getClients({ user: { id: coach.id, role: "ADMIN" }, query: {} }, res);
  const listed = out.body.clients.find((c) => c.client_code === "FSW_1");
  assert.equal(listed.starting_weight, 90);
  assert.equal(listed.weight_kg, 82.4);
  await getPendingCheckins({ user: { id: coach.id, role: "ADMIN" } }, res);
  const pending = JSON.parse(JSON.stringify(out.body.checkins)).find((c) => c.user_id === client.id);
  assert.equal(pending.user.starting_weight, 90);
});

// Step 3, section C: the CSV export, account erasure, sequential client codes and TEMP_ drafts.
import test from "node:test";
import assert from "node:assert/strict";
import { Op } from "sequelize";

import { removeUsers, call } from "./step1-helpers.js";
import { User, IntakeSubmission, Program, MealLog, Notification, CheckinSubmission } from "../src/api/models/index.js";
import { buildClientsCsv, csvCell } from "../src/api/services/clientsCsv.service.js";
import { purgeExpiredDeletedAccounts } from "../src/api/services/deletionLifecycle.service.js";
import { createClientWithNextCode } from "../src/api/services/clientCode.service.js";
import { deleteClient, addClient } from "../src/api/controllers/client.controller.js";
import { saveDraftIntake, submitPublicIntake, getClientIntakeDraft } from "../src/api/controllers/intake.controller.js";
import { buildHealthDataConsent } from "../frontend/src/config/healthDataConsent.js";
import sequelize from "../src/api/config/database.js";
import { encryptMedicalData, decryptMedicalData } from "../src/utils/crypto.js";

const NAME = "S3C_DATA";
const made = () => removeUsers({ [Op.or]: [{ full_name: { [Op.like]: `%${NAME}%` } }, { phone_number: { [Op.like]: "0109944%" } }] });

test.before(made);
test.after(async () => {
  await made();
  await sequelize.close();
});

const intake = (extra) => ({ _isEncrypted: true, data: encryptMedicalData({ answers: { gender: "female", primary_goal: "fat_loss", weight_kg: "70", ...extra } }) });

test("CSV cells are quoted and never start a formula", () => {
  for (const start of ["=", "+", "-", "@", "\t", "\r"]) {
    assert.equal(csvCell(`${start}1`), `"'${start}1"`);
  }
  assert.equal(csvCell('a "b", c'), '"a ""b"", c"');
  assert.equal(csvCell(null), '""');
});

test("the export lists clients only, with goal, weight, calories and gender from their intake and plan", async () => {
  const known = await User.create({ client_code: "S3CD_1", phone_number: "+201099440001", full_name: `=cmd() ${NAME}`, role: "CLIENT" });
  const bare = await User.create({ client_code: "S3CD_2", phone_number: "01099440002", full_name: `${NAME} bare`, role: "CLIENT" });
  await User.create({ client_code: "S3CD_3", phone_number: "01099440003", full_name: `${NAME} coach`, role: "COACH" });
  await IntakeSubmission.create({ user_id: known.id, answers: intake(), status: "APPROVED" });
  await Program.create({ user_id: known.id, status: "ACTIVE", program_data: { nutrition_program: { targets: { target_calories: 1777 } } } });

  const { content } = await buildClientsCsv();
  const lines = content.split("\r\n");
  const row = lines.find((l) => l.includes("S3CD_1"));
  assert.ok(row.includes(`"'=cmd() ${NAME}"`), row);
  assert.ok(row.includes(`"'+201099440001"`), row);
  for (const cell of ['"أنثى"', '"نزول دهون ووزن"', '"70"', '"1777"']) assert.ok(row.includes(cell), `${cell} in ${row}`);
  const empty = lines.find((l) => l.includes("S3CD_2"));
  assert.ok(empty.includes('"01099440002","","","",""'), empty);
  assert.ok(!content.includes("S3CD_3"), "staff accounts are not exported");
  await bare.destroy();
});

const mealLog = (userId) => MealLog.create({ user_id: userId, action_id: `act_${userId}_${Date.now()}` });
const deactivated = (suffix) => User.create({
  client_code: `S3CD_${suffix}`, phone_number: `0109944${suffix}`, full_name: `${NAME} ${suffix}`, role: "CLIENT",
  subscription_status: "DEACTIVATED", notes: `[DELETION_REQUESTED:${new Date(Date.now() - 100 * 24 * 60 * 60 * 1000).toISOString()}]`,
});

test("a purge that fails half way leaves the account untouched; the next run erases it, meal logs included", async () => {
  const user = await deactivated("0010");
  await mealLog(user.id);
  await Program.create({ user_id: user.id, status: "ACTIVE", program_data: {} });

  const destroy = Notification.destroy;
  Notification.destroy = async () => { throw new Error("database went away"); };
  try {
    await purgeExpiredDeletedAccounts(90);
  } finally {
    Notification.destroy = destroy;
  }
  await user.reload();
  assert.equal(user.subscription_status, "DEACTIVATED");
  assert.equal(user.full_name, `${NAME} 0010`);
  assert.equal(await MealLog.count({ where: { user_id: user.id } }), 1);
  assert.equal(await Program.count({ where: { user_id: user.id } }), 1);

  await purgeExpiredDeletedAccounts(90);
  await user.reload();
  assert.equal(user.subscription_status, "PERMANENTLY_PURGED");
  assert.equal(await MealLog.count({ where: { user_id: user.id } }), 0);
  assert.equal(await Program.count({ where: { user_id: user.id } }), 0);
  await user.destroy();
});

test("deleting a client deletes their meal logs", async () => {
  const user = await User.create({ client_code: "S3CD_20", phone_number: "01099440020", full_name: `${NAME} delete`, role: "CLIENT" });
  await mealLog(user.id);
  const out = await call(deleteClient, { params: { id: String(user.id) }, headers: {} });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.equal(await MealLog.count({ where: { user_id: user.id } }), 0);
});

test("clients created at the same moment all get their own sequential code", async () => {
  const users = await Promise.all(Array.from({ length: 8 }, (_, i) =>
    createClientWithNextCode({ phone_number: `0109944003${i}`, full_name: `${NAME} c${i}` })));
  const added = await Promise.all(Array.from({ length: 4 }, (_, i) =>
    call(addClient, { body: { phone_number: `0109944004${i}`, full_name: `${NAME} a${i}` }, headers: {} })));
  for (const out of added) assert.equal(out.status, 201, JSON.stringify(out.body));
  const codes = [...users.map((u) => u.client_code), ...added.map((o) => o.body.user.client_code)];
  assert.equal(new Set(codes).size, 12, codes.join());
  assert.ok(codes.every((c) => Number(c) > 1000), codes.join());
});

const answers = (weight) => ({ health_data_consent: buildHealthDataConsent(new Date("2026-09-22T10:00:00Z")), gender: "male", age: "30", height_cm: "175", weight_kg: String(weight) });
const storedWeight = async (userId) => {
  const row = await IntakeSubmission.findOne({ where: { user_id: userId }, order: [["id", "DESC"]] });
  const payload = decryptMedicalData(row.answers.data);
  return (payload.answers || payload).weight_kg;
};

test("a TEMP_ draft is written and read only with its token; anyone else is a new visitor", async () => {
  const started = await call(saveDraftIntake, { headers: {}, body: { full_name: `${NAME} visitor`, answers: answers(80) } });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const { client_code: code, draft_token: token } = started.body;
  assert.ok(token);
  const owner = await User.findOne({ where: { client_code: code } });
  assert.match(owner.phone_number, /^TEMP_/);

  // Resume and keep writing with the token.
  const resumed = await call(saveDraftIntake, { headers: {}, body: { client_code: code, draft_token: token, answers: answers(81) } });
  assert.equal(resumed.body.client_code, code);
  assert.equal(await storedWeight(owner.id), "81");

  // The code alone, or with a wrong token, creates a separate account and leaves this one as it was.
  for (const draft_token of [undefined, "x".repeat(token.length)]) {
    const other = await call(saveDraftIntake, { headers: {}, body: { client_code: code, draft_token, full_name: `${NAME} other`, answers: answers(150) } });
    assert.equal(other.status, 200, JSON.stringify(other.body));
    assert.notEqual(other.body.client_code, code);
  }
  const submitted = await call(submitPublicIntake, { headers: {}, body: { client_code: code, full_name: `${NAME} other`, answers: answers(150) } });
  assert.equal(submitted.status, 201);
  assert.notEqual(submitted.body.client_code, code);
  assert.equal(await storedWeight(owner.id), "81");
  await owner.reload();
  assert.equal(owner.full_name, `${NAME} visitor`);

  const digits = owner.phone_number.replace(/\D/g, "");
  const read = (headers) => call(getClientIntakeDraft, { headers, query: { client_code: code, phone_number: digits } });
  assert.equal((await read({})).body.submission, null);
  assert.ok((await read({ "x-intake-draft-token": token })).body.submission);

  // The owner submits, adding their phone.
  const done = await call(submitPublicIntake, { headers: {}, body: { client_code: code, draft_token: token, phone_number: "01099440099", answers: answers(82) } });
  assert.equal(done.status, 201, JSON.stringify(done.body));
  assert.equal(done.body.client_code, code);
  assert.equal(await storedWeight(owner.id), "82");
  assert.equal(await CheckinSubmission.count({ where: { user_id: owner.id } }), 0);
});

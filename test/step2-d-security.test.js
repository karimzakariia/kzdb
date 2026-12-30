// PDF export ownership, /generate intake encryption, purged-account 410s and the submit lock.
import test from "node:test";
import assert from "node:assert/strict";

import { resetPasswordRateLimiter } from "../src/api/middlewares/rateLimiter.js";
import { User, IntakeSubmission, Program } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";
import { decryptMedicalData } from "../src/utils/crypto.js";
import { buildHealthDataConsent } from "../frontend/src/config/healthDataConsent.js";
import { loadLatestIntakeAnswers } from "../src/api/controllers/program.controller.js";
import { removeUsers, tokenFor, startApp } from "./step1-helpers.js";

const CODES = ["S2D_OWNER", "S2D_OTHER", "S2D_COACH", "S2D_COACH2", "S2D_PURGED", "S2D_LOCK", "S2D_GEN"];
let owner, other, coach, coach2, purged, locked, gen, ownProgram, app;

test.before(async () => {
  await removeUsers({ client_code: CODES });
  const make = (i, extra) => User.create({ client_code: CODES[i], phone_number: `0109820006${i}`, role: "CLIENT", subscription_status: "ACTIVE", ...extra });
  owner = await make(0);
  other = await make(1);
  coach = await make(2, { role: "COACH" });
  coach2 = await make(3, { role: "COACH" });
  purged = await make(4, { subscription_status: "PERMANENTLY_PURGED" });
  locked = await make(5);
  gen = await make(6);
  ownProgram = await Program.create({ user_id: owner.id, status: "ACTIVE", version: 1, program_data: {} });
  app = await startApp();
  resetPasswordRateLimiter.getStore().clear();
});
test.after(async () => {
  await app?.close();
  await removeUsers({ client_code: CODES });
  await sequelize.close().catch(() => {});
});

/** The export route answers HTML, so only the status is read. */
const exportStatus = async (user, body) =>
  (await app.request("POST", "/api/v1/pdf/export", { token: user ? tokenFor(user) : undefined, body })).status;

test("pdf export needs a session", async () => {
  assert.equal(await exportStatus(null, { client: {}, plan: {} }), 401);
});

test("pdf export: a client names only itself and its own programs", async () => {
  const bodies = [
    { client: { id: owner.id }, plan: {} },
    { client: { client_code: owner.client_code }, plan: {} },
    { client: {}, plan: { id: ownProgram.id } },
    { client: {}, plan: {}, program_id: ownProgram.id },
  ];
  for (const body of bodies) {
    assert.equal(await exportStatus(owner, body), 200, JSON.stringify(body));
    assert.equal(await exportStatus(other, body), 403, JSON.stringify(body));
  }
  assert.equal(await exportStatus(other, { client: {}, plan: {} }), 200);
  assert.equal(await exportStatus(owner, { client: { id: owner.id }, plan: {}, client_id: other.id }), 403);
  assert.equal(await exportStatus(owner, { client: {}, plan: { id: 99999999 } }), 404);
});

test("pdf export: any coach may export (staff purview, no per-coach assignment)", async () => {
  for (const staff of [coach, coach2]) {
    assert.equal(await exportStatus(staff, { client: { id: owner.id }, plan: { id: ownProgram.id } }), 200);
  }
});

const intake = () => ({
  age: 30, gender: "male", height_cm: 178, weight_kg: 82, primary_goal: "fat_loss",
  training_environment: "gym", training_logistics: { days_per_week: 4 },
  health_data_consent: buildHealthDataConsent(),
});

test("/generate stores the intake encrypted and readers still get the answers", async () => {
  const out = await app.request("POST", "/api/v1/programs/generate", { token: tokenFor(gen), body: intake() });
  assert.ok(out.status < 300, `${out.status} ${JSON.stringify(out.body)}`);
  const row = await IntakeSubmission.findOne({ where: { user_id: gen.id } });
  const stored = typeof row.answers === "string" ? JSON.parse(row.answers) : row.answers;
  assert.equal(stored._isEncrypted, true);
  assert.equal(stored.weight_kg, undefined);
  assert.equal(decryptMedicalData(stored.data).weight_kg, 82);
  assert.equal((await loadLatestIntakeAnswers(gen.id)).weight_kg, 82);

  // Rows saved in plain text before this change still read.
  await IntakeSubmission.create({ user_id: gen.id, answers: intake(), status: "PROCESSED" });
  assert.equal((await loadLatestIntakeAnswers(gen.id)).weight_kg, 82);
});

test("payment confirmation and gift days refuse a purged account with 410", async () => {
  const sub = await IntakeSubmission.create({ user_id: purged.id, answers: {}, status: "PENDING_COACH_REVIEW" });
  const before = JSON.stringify((await purged.reload()).get({ plain: true }));
  const pay = await app.request("POST", `/api/v1/intake/${sub.id}/verify-payment`, { token: tokenFor(coach), body: {} });
  const gift = await app.request("POST", "/api/v1/coach/add-gift-days", { token: tokenFor(coach), body: { client_id: purged.id, days: 7 } });
  assert.equal(pay.status, 410, JSON.stringify(pay.body));
  assert.equal(gift.status, 410, JSON.stringify(gift.body));
  assert.equal(JSON.stringify((await purged.reload()).get({ plain: true })), before);
  assert.equal((await sub.reload()).status, "PENDING_COACH_REVIEW");
});

test("a stale tab cannot resubmit over a confirmed or drafted intake", async () => {
  const submit = () => app.request("POST", "/api/v1/intake/submit", {
    body: { client_code: locked.client_code, phone_number: locked.phone_number, full_name: "Stale Tab", answers: intake() },
  });
  const sub = await IntakeSubmission.create({ user_id: locked.id, answers: { marker: 1 }, status: "PAYMENT_CONFIRMED" });
  for (const status of ["PAYMENT_CONFIRMED", "DRAFT_GENERATED"]) {
    await sub.update({ status });
    const out = await submit();
    assert.equal(out.status, 409, `${status} ${JSON.stringify(out.body)}`);
    assert.equal(out.body.code, "INTAKE_ALREADY_IN_PROCESS");
    await sub.reload();
    assert.equal(sub.status, status);
    assert.match(JSON.stringify(sub.answers), /marker/);
    assert.notEqual((await locked.reload()).full_name, "Stale Tab");
  }
  for (const status of ["IN_PROGRESS", "PENDING_COACH_REVIEW"]) {
    await sub.update({ status });
    await IntakeSubmission.destroy({ where: { user_id: locked.id, id: { [sequelize.Sequelize.Op.ne]: sub.id } } });
    const out = await submit();
    assert.equal(out.status, 201, `${status} ${JSON.stringify(out.body)}`);
  }
  // Step 3: an approved form is closed until the coach reopens it.
  await sub.update({ status: "APPROVED" });
  await IntakeSubmission.destroy({ where: { user_id: locked.id, id: { [sequelize.Sequelize.Op.ne]: sub.id } } });
  const closed = await submit();
  assert.equal(closed.status, 409, JSON.stringify(closed.body));
  assert.equal(closed.body.code, "INTAKE_LOCKED");
});

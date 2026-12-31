// Step 3: the coach reopens an approved intake; the published plan stays visible meanwhile.
import test from "node:test";
import assert from "node:assert/strict";

import sequelize from "../src/api/config/database.js";
import { User, IntakeSubmission, Program, AppSetting } from "../src/api/models/index.js";
import { removeUsers, tokenFor, startApp } from "./step1-helpers.js";
import { buildHealthDataConsent } from "../frontend/src/config/healthDataConsent.js";
import { loadLatestIntakeAnswers } from "../src/api/controllers/program.controller.js";
import { intakeRateLimiter } from "../src/api/middlewares/rateLimiter.js";

const CODES = ["S3A_RE_COACH", "S3A_RE_CLIENT"];
const PHONE = "01055550002";
const answers = (weight_kg) => ({
  age: 30, gender: "male", height_cm: 178, weight_kg, primary_goal: "fat_loss",
  training_environment: "gym", training_logistics: { days_per_week: 4 },
  health_data_consent: buildHealthDataConsent(),
});
let app, coach, client, approved;

const submit = (weight) => app.request("POST", "/api/v1/intake/submit", {
  body: { client_code: client.client_code, phone_number: PHONE, ...answers(weight) },
});
// The answers are served to the account's own session only.
const draftOf = () => app.request("GET", `/api/v1/intake/client-draft?client_code=${client.client_code}&phone_number=${PHONE}`, { token: tokenFor(client) });

test.before(async () => {
  await AppSetting.sync();
  await removeUsers({ client_code: CODES });
  coach = await User.create({ client_code: CODES[0], phone_number: "01055550001", role: "ADMIN" });
  client = await User.create({
    client_code: CODES[1], phone_number: PHONE, role: "CLIENT", plan_approval_status: "APPROVED",
    notes: "ملاحظة", subscription_end_date: new Date(Date.now() + 30 * 86400000),
  });
  approved = await IntakeSubmission.create({ user_id: client.id, answers: answers(90), status: "APPROVED" });
  await Program.create({ user_id: client.id, status: "ACTIVE", program_data: {} });
  app = await startApp();
});

test.after(async () => {
  await removeUsers({ client_code: CODES });
  await app.close();
  await sequelize.close();
});

test.beforeEach(() => intakeRateLimiter.getStore().clear());

test("an approved form is closed until the coach reopens it", async () => {
  const closed = await submit(80);
  assert.equal(closed.status, 409, JSON.stringify(closed.body));
  assert.equal(closed.body.code, "INTAKE_LOCKED");
  assert.equal((await draftOf()).body.isSubmitted, true);

  const refused = await app.request("POST", "/api/v1/coach/reopen-intake", { token: tokenFor(client), body: { client_id: client.id } });
  assert.equal(refused.status, 403);
  const opened = await app.request("POST", "/api/v1/coach/reopen-intake", { token: tokenFor(coach), body: { client_id: client.id } });
  assert.equal(opened.status, 200, JSON.stringify(opened.body));

  const form = await draftOf();
  assert.equal(form.body.reopened, true);
  assert.equal(form.body.isSubmitted, false);
  assert.equal(form.body.submission.answers.weight_kg, 90);
});

test("a half-filled update neither replaces the approved answers nor hides the plan", async () => {
  const saved = await app.request("POST", "/api/v1/intake/save-draft", {
    body: { client_code: client.client_code, phone_number: PHONE, answers: answers(70) },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.notEqual(saved.body.submission_id, approved.id);
  assert.equal((await approved.reload()).status, "APPROVED");
  assert.equal((await loadLatestIntakeAnswers(client.id)).weight_kg, 90);
});

test("submitting closes the form again and the current plan stays visible", async () => {
  const out = await submit(78);
  assert.equal(out.status, 201, JSON.stringify(out.body));
  await client.reload();
  assert.equal(client.plan_approval_status, "APPROVED");
  assert.equal(client.notes, "ملاحظة");
  const plan = await app.request("GET", "/api/v1/programs/active", { token: tokenFor(client) });
  assert.equal(plan.status, 200, JSON.stringify(plan.body));
  assert.equal(plan.body.has_program, true, JSON.stringify(plan.body));
  assert.equal((await IntakeSubmission.findByPk(out.body.submission_id)).status, "PENDING_COACH_REVIEW");
  assert.equal((await approved.reload()).status, "APPROVED");
});

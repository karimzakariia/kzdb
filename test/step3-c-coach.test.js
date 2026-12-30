// Step 3, section C: coach logout, the waiting-intakes badge, reading one intake, MAX-first queues,
// the publish notification and the client's own check-in note.
import test from "node:test";
import assert from "node:assert/strict";

import { startApp, removeUsers, tokenFor, call } from "./step1-helpers.js";
import { User, IntakeSubmission, Program, CheckinSubmission, Notification } from "../src/api/models/index.js";
import { updateCustomProgram, getPendingCheckins } from "../src/api/controllers/program.controller.js";
import { submitCheckin } from "../src/api/controllers/checkin.controller.js";
import { getActiveProgramByUserId } from "../src/api/controllers/program.controller.js";
import sequelize from "../src/api/config/database.js";
import { encryptMedicalData } from "../src/utils/crypto.js";

const CODES = ["S3C_COACH", "S3C_ELITE", "S3C_MAX_NEW", "S3C_MAX_OLD", "S3C_PUB"];
const DAY = 24 * 60 * 60 * 1000;
let app, coach, elite, maxNew, maxOld, publishee;

const intakeAnswers = () => ({
  _isEncrypted: true,
  data: encryptMedicalData({
    answers: {
      gender: "male", age: "35", height_cm: "175", weight_kg: "82", primary_goal: "fat_loss",
      dangerous_symptoms: ["NONE"],
      medical_conditions: { has_conditions: false, selected: [] },
      training_logistics: { days_per_week: 3, experience_level: "beginner" },
    },
  }),
});

const make = (code, extra) => User.create({ client_code: code, phone_number: `0109933${CODES.indexOf(code)}00`, full_name: code, role: "CLIENT", ...extra });

test.before(async () => {
  await removeUsers({ client_code: CODES });
  coach = await make("S3C_COACH", { role: "COACH" });
  elite = await make("S3C_ELITE", { subscription_package: "ELITE_3_PLUS_1" });
  maxNew = await make("S3C_MAX_NEW", { subscription_package: "MAX_3_PLUS_1" });
  maxOld = await make("S3C_MAX_OLD", { subscription_package: "MAX_3_PLUS_1" });
  publishee = await make("S3C_PUB", { subscription_package: "ELITE_3_PLUS_1" });
  app = await startApp();
});

test.after(async () => {
  await app?.close();
  await removeUsers({ client_code: CODES });
  await sequelize.close();
});

test("the waiting-intakes route answers staff only, MAX first then longest waiting", async () => {
  // Inserted oldest-first for ELITE, so plain age order would put ELITE on top.
  for (const [user, age] of [[elite, 5], [maxOld, 3], [maxNew, 1]]) {
    await IntakeSubmission.create({ user_id: user.id, answers: intakeAnswers(), status: "PENDING_COACH_REVIEW", createdAt: new Date(Date.now() - age * DAY) });
  }
  await IntakeSubmission.create({ user_id: publishee.id, answers: intakeAnswers(), status: "IN_PROGRESS" });

  const res = await app.request("GET", "/api/v1/intake/submissions/pending", { token: tokenFor(coach) });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const mine = res.body.submissions.filter((s) => CODES.includes(s.user.client_code)).map((s) => s.user.client_code);
  assert.deepEqual(mine, ["S3C_MAX_OLD", "S3C_MAX_NEW", "S3C_ELITE"]);

  const refused = await app.request("GET", "/api/v1/intake/submissions/pending", { token: tokenFor(elite) });
  assert.equal(refused.status, 403);
});

test("one intake is readable by staff whose token carries no role; another client is refused", async () => {
  const submission = await IntakeSubmission.findOne({ where: { user_id: elite.id } });
  const asCoach = await app.request("GET", `/api/v1/intake/${submission.id}`, { token: tokenFor(coach) });
  assert.equal(asCoach.status, 200, JSON.stringify(asCoach.body));
  const asOther = await app.request("GET", `/api/v1/intake/${submission.id}`, { token: tokenFor(maxNew), headers: { "X-User-Role": "ADMIN" } });
  assert.equal(asOther.status, 403, JSON.stringify(asOther.body));
});

test("the pending check-in queue puts MAX first, then the longest waiting", async () => {
  const base = { week_number: 1, daily_weights_kg: [80], average_weight_kg: 80, nutrition_adherence_percent: 90, workouts_completed: 3, workouts_scheduled: 3, biofeedback: {}, pain_reports: [], analysis_output: {}, status: "PENDING_REVIEW", analysis_status: "ON_TRACK" };
  for (const [user, age] of [[elite, 5], [maxNew, 1], [maxOld, 3]]) {
    await CheckinSubmission.create({ ...base, user_id: user.id, createdAt: new Date(Date.now() - age * DAY) });
  }
  const out = await call(getPendingCheckins, { user: { id: coach.id } });
  const mine = out.body.checkins.map((c) => c.user.client_code).filter((c) => CODES.includes(c));
  assert.deepEqual(mine, ["S3C_MAX_OLD", "S3C_MAX_NEW", "S3C_ELITE"]);
});

const notices = () => Notification.count({ where: { user_id: publishee.id } });
const settle = () => new Promise((resolve) => setTimeout(resolve, 400));
const save = (publish) => call(updateCustomProgram, {
  body: { client_code: "S3C_PUB", program_data: { nutrition: {} }, publish, medical_review_confirmed: true },
  user: { id: coach.id },
});

test("a draft save notifies nobody, a publish notifies once, and a broken inbox never fails the publish", async () => {
  await IntakeSubmission.destroy({ where: { user_id: publishee.id } });
  await IntakeSubmission.create({ user_id: publishee.id, answers: intakeAnswers(), status: "PENDING_COACH_REVIEW" });

  const draft = await save(false);
  assert.equal(draft.status, 200, JSON.stringify(draft.body));
  await settle();
  assert.equal(await notices(), 0);

  const published = await save(true);
  assert.equal(published.status, 200, JSON.stringify(published.body));
  await settle();
  assert.equal(await notices(), 1);

  const create = Notification.create;
  Notification.create = async () => { throw new Error("inbox down"); };
  try {
    const again = await save(true);
    assert.equal(again.status, 200, JSON.stringify(again.body));
    await settle();
  } finally {
    Notification.create = create;
  }
});

test("only staff get the staff view and the waiting draft of a plan", async () => {
  const read = (user) => call(getActiveProgramByUserId, { params: { user_id: "S3C_PUB" }, query: {}, user: { id: user.id }, dbUser: user });
  await Program.create({ user_id: publishee.id, status: "DRAFT", program_data: { nutrition: {}, coach_notes: "DRAFT_ONLY" } });

  const asCoach = await read(coach);
  assert.equal(asCoach.status, 200, JSON.stringify(asCoach.body));
  assert.equal(asCoach.body.staff_view, true);
  assert.ok(asCoach.body.pending_draft_program);

  const asClient = await read(publishee);
  assert.equal(asClient.body.staff_view, false);
  assert.equal(asClient.body.pending_draft_program, null);
  assert.ok(!JSON.stringify(asClient.body).includes("DRAFT_ONLY"));
});

test("the client's own words are stored with the check-in, apart from the coach's notes", async () => {
  await CheckinSubmission.destroy({ where: { user_id: publishee.id } });
  const req = {
    user: { id: publishee.id, role: "CLIENT" },
    dbUser: publishee,
    headers: {},
    body: {
      user_id: "S3C_PUB", weight_kg: 82, nutrition_adherence_percent: 90, workouts_completed: 3, workouts_scheduled: 3,
      biofeedback: { hunger_level: 2, energy_level: 4, sleep_quality: 4, sleep_hours: 7, stress_level: 2, average_daily_steps: 7400 },
      client_notes: "  كان الأسبوع مزدحم  ",
    },
  };
  const out = await call(submitCheckin, req);
  assert.equal(out.status, 201, JSON.stringify(out.body));
  const row = await CheckinSubmission.findOne({ where: { user_id: publishee.id } });
  assert.equal(row.biofeedback.client_notes, "كان الأسبوع مزدحم");
  assert.equal(Number(row.biofeedback.average_daily_steps), 7400);
  assert.ok(!String(row.coach_notes || "").includes("مزدحم"));
});

test("coach logout revokes the token on the server and clears the cookies", async () => {
  const token = tokenFor(coach);
  const url = "/api/v1/intake/submissions/pending";
  assert.equal((await app.request("GET", url, { token })).status, 200);

  const out = await app.request("POST", "/api/v1/auth/logout", { token });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.equal((await app.request("GET", url, { token })).status, 401, "the old token is dead");

  await coach.reload();
  const { logout } = await import("../src/api/controllers/auth.controller.js");
  const cleared = [];
  const res = { status() { return res; }, json() { return res; }, cookie() { return res; }, clearCookie(name) { cleared.push(name); return res; } };
  const before = coach.token_version;
  await logout({ headers: { cookie: `coach_token=${tokenFor(coach)}` }, cookies: { coach_token: tokenFor(coach) } }, res);
  assert.ok(cleared.includes("coach_token"), cleared.join());
  await coach.reload();
  assert.equal(coach.token_version, before + 1, "a cookie-only session is revoked too");
});

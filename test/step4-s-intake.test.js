// Step 4: the public intake routes, the attachment rules and intake_status.
import test from "node:test";
import assert from "node:assert/strict";

import sequelize from "../src/api/config/database.js";
import { User, IntakeSubmission, AppSetting } from "../src/api/models/index.js";
import { intakeRateLimiter, authRateLimiter } from "../src/api/middlewares/rateLimiter.js";
import { buildHealthDataConsent } from "../frontend/src/config/healthDataConsent.js";
import { issueIntakeDraftToken } from "../src/api/utils/intakeDraftToken.js";
import { addReopenTag } from "../src/api/utils/intakeReopen.js";
import { removeUsers, tokenFor, startApp } from "./step1-helpers.js";

const CODES = ["S4I_CLIENT", "S4I_OTHER", "S4I_COACH", "S4I_FRESH"];
const PHONE = "01055540001";
const answers = (extra = {}) => ({
  age: 30, gender: "male", height_cm: 178, weight_kg: 80, primary_goal: "fat_loss",
  training_environment: "gym", training_logistics: { days_per_week: 4 },
  health_data_consent: buildHealthDataConsent(), ...extra,
});
const dataUrl = (mime, bytes) => `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
let app, client, other, coach, fresh, draft;

const read = (user, options) => app.request("GET",
  `/api/v1/intake/client-draft?client_code=${user.client_code}&phone_number=${user.phone_number}`, options);
const write = (path, extra, options = {}) => app.request("POST", `/api/v1/intake/${path}`, {
  ...options, body: { client_code: client.client_code, phone_number: PHONE, answers: answers(extra) },
});

test.before(async () => {
  await AppSetting.sync();
  await removeUsers({ client_code: CODES });
  client = await User.create({ client_code: CODES[0], phone_number: PHONE, role: "CLIENT", password: "hash" });
  other = await User.create({ client_code: CODES[1], phone_number: "01055540002", role: "CLIENT", password: "hash" });
  coach = await User.create({ client_code: CODES[2], phone_number: "01055540003", role: "COACH" });
  fresh = await User.create({ client_code: CODES[3], phone_number: "01055540004", role: "CLIENT" });
  await client.reload(); // the draft token is bound to the stored creation time
  draft = await IntakeSubmission.create({ user_id: client.id, answers: answers(), status: "IN_PROGRESS" });
  app = await startApp();
});
test.beforeEach(() => { intakeRateLimiter.getStore().clear(); authRateLimiter.getStore?.().clear(); });
test.after(async () => {
  await app?.close();
  await removeUsers({ client_code: CODES });
  await sequelize.close();
});

test("code and phone alone never return a client's answers or personal data", async () => {
  for (const options of [undefined, { token: tokenFor(other) }, { headers: { "X-Intake-Draft-Token": "x" } }]) {
    const out = await read(client, options);
    assert.equal(out.status, 200);
    assert.deepEqual(out.body, { user: null, submission: null, isSubmitted: false, isApproved: false, reopened: false, login_required: true });
  }
  for (const options of [{ token: tokenFor(client) }, { token: tokenFor(coach) }, { headers: { "X-Intake-Draft-Token": issueIntakeDraftToken(client) } }]) {
    const out = await read(client, options);
    assert.equal(out.body.submission?.answers.weight_kg, 80, `${JSON.stringify(options)} ${out.status} ${JSON.stringify(out.body)}`);
    assert.equal(out.body.user.client_code, client.client_code);
  }
});

test("an account with a password is written only with its session, staff or the draft token", async () => {
  for (const path of ["save-draft", "submit"]) {
    for (const token of [undefined, tokenFor(other)]) {
      const out = await write(path, { weight_kg: 150 }, { token });
      assert.equal(out.status, 401, `${path} ${JSON.stringify(out.body)}`);
      assert.equal(out.body.code, "LOGIN_REQUIRED");
    }
  }
  await draft.reload();
  assert.equal(await IntakeSubmission.count({ where: { user_id: client.id } }), 1);
  for (const token of [tokenFor(client), tokenFor(coach)]) {
    const out = await write("save-draft", {}, { token });
    assert.equal(out.status, 200, JSON.stringify(out.body));
  }
});

test("only real images and PDFs up to 10 MB are accepted", async () => {
  const token = tokenFor(client);
  const refused = [
    dataUrl("text/plain", "hello"),
    dataUrl("image/png", "not a png"),
    dataUrl("application/pdf", Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(10 * 1024 * 1024)])),
  ];
  for (const url of refused) {
    for (const path of ["save-draft", "submit"]) {
      const out = await write(path, { media_uploads: { lab_reports: [url] } }, { token });
      assert.equal(out.status, 400, `${url.slice(0, 40)} ${JSON.stringify(out.body)}`);
      assert.equal(out.body.code, "INVALID_ATTACHMENT");
    }
  }
  const ok = await write("save-draft", {
    media_uploads: { front: dataUrl("image/jpeg", [0xff, 0xd8, 0xff, 0]), labs: [dataUrl("application/pdf", "%PDF-1.4")] },
  }, { token });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
});

test("an impossible measurement names the field and the allowed range", async () => {
  const out = await write("save-draft", { height_cm: 17 }, { token: tokenFor(client) });
  assert.equal(out.status, 400);
  assert.equal(out.body.code, "INVALID_BIOMETRICS");
  assert.equal(out.body.field, "height_cm");
  assert.match(out.body.error, /120.*250/);
});

test("a body over the limit is answered in JSON", async () => {
  const out = await app.request("POST", "/api/v1/intake/save-draft", { body: { big: "a".repeat(51 * 1024 * 1024) } });
  assert.equal(out.status, 413);
  assert.equal(out.body.code, "PAYLOAD_TOO_LARGE");
});

test("the client's intake_status is served with the profile and the plan", async () => {
  const status = async () => {
    const profile = await app.request("GET", "/api/v1/auth/me", { token: tokenFor(fresh) });
    const plan = await app.request("GET", "/api/v1/programs/active", { token: tokenFor(fresh) });
    assert.equal(plan.body.intake_status, profile.body.user.intake_status);
    return profile.body.user.intake_status;
  };
  assert.equal(await status(), "NOT_SUBMITTED");
  const row = await IntakeSubmission.create({ user_id: fresh.id, answers: answers(), status: "IN_PROGRESS" });
  assert.equal(await status(), "NOT_SUBMITTED");
  await row.update({ status: "PENDING_COACH_REVIEW" });
  assert.equal(await status(), "SUBMITTED");
  await fresh.update({ notes: addReopenTag(fresh.notes) });
  assert.equal(await status(), "REOPENED");
});

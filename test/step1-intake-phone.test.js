// A phone number alone never attaches an intake to an existing client.
import test from "node:test";
import assert from "node:assert/strict";

import { User, IntakeSubmission, RateLimitLog } from "../src/api/models/index.js";
import { intakeRateLimiter } from "../src/api/middlewares/rateLimiter.js";
import sequelize from "../src/api/config/database.js";
import { buildHealthDataConsent } from "../frontend/src/config/healthDataConsent.js";
import { removeUsers, tokenFor, startApp } from "./step1-helpers.js";

const CODES = ["S1_INTAKE_CLIENT", "S1_INTAKE_OTHER", "S1_INTAKE_COACH"];
const PHONE = "01098100021";
const NEW_PHONES = ["01098100025", "01098100026", "01098100027", "01098100028"];
const PATHS = ["/api/v1/intake/save-draft", "/api/v1/intake/submit"];
let client, other, coach, app;

const answers = (weight) => ({ health_data_consent: buildHealthDataConsent(new Date("2026-09-22T10:00:00Z")), gender: "male", age: "30", height_cm: "175", weight_kg: String(weight) });
const post = (url, body, options = {}) => app.request("POST", url, { body: { answers: answers(80), ...body }, ...options });
const snapshot = async () => {
  await client.reload();
  return [client.full_name, client.plan_approval_status, await IntakeSubmission.count({ where: { user_id: client.id } })];
};

async function cleanup() {
  await removeUsers({ client_code: CODES });
  await removeUsers({ phone_number: [PHONE, ...NEW_PHONES] });
}
test.before(async () => {
  await cleanup();
  client = await User.create({ client_code: CODES[0], phone_number: PHONE, full_name: "Real Client", role: "CLIENT", plan_approval_status: "APPROVED" });
  other = await User.create({ client_code: CODES[1], phone_number: "01098100022", role: "CLIENT" });
  coach = await User.create({ client_code: CODES[2], phone_number: "01098100023", role: "COACH" });
  app = await startApp();
});
test.beforeEach(() => intakeRateLimiter.getStore().clear());
test.after(async () => {
  await app?.close();
  await cleanup();
  await sequelize.close().catch(() => {});
});

test("without a session for that account, the phone alone is refused and nothing changes", async () => {
  const before = await snapshot();
  const revoked = tokenFor({ id: client.id, token_version: 99 });
  for (const url of PATHS) {
    for (const code of [undefined, "S1_NO_SUCH_CODE"]) {
      for (const token of [undefined, "not-a-token", revoked, tokenFor(other)]) {
        intakeRateLimiter.getStore().clear();
        const out = await post(url, { client_code: code, phone_number: PHONE, full_name: "Someone Else" }, { token });
        assert.equal(out.status, 403, `${url} ${code} ${JSON.stringify(out.body)}`);
        assert.deepEqual(Object.keys(out.body).sort(), ["code", "error"]);
        assert.equal(out.body.code, "INTAKE_LINK_REQUIRED");
      }
    }
  }
  assert.deepEqual(await snapshot(), before);
});

test("each refusal counts as one failed attempt", async () => {
  for (const url of PATHS) {
    intakeRateLimiter.getStore().clear();
    const before = await RateLimitLog.count();
    await post(url, { phone_number: PHONE });
    assert.equal(await RateLimitLog.count(), before + 1, url);
    for (let i = 0; i < 4; i += 1) await post(url, { phone_number: PHONE });
    assert.equal((await post(url, { phone_number: PHONE })).status, 429, url);
  }
});

test("a new phone, an unknown code with a new phone, and a blank intake still work", async () => {
  const cases = [
    [PATHS[0], { phone_number: NEW_PHONES[0] }, 200],
    [PATHS[0], { client_code: "S1_NO_SUCH_CODE", phone_number: NEW_PHONES[1] }, 200],
    [PATHS[1], { phone_number: NEW_PHONES[2] }, 201],
    [PATHS[1], { client_code: "S1_NO_SUCH_CODE", phone_number: NEW_PHONES[3] }, 201],
    [PATHS[1], {}, 201],
  ];
  for (const [url, body, status] of cases) {
    const out = await post(url, body);
    assert.equal(out.status, status, `${url} ${JSON.stringify(out.body)}`);
    const created = await User.findOne({ where: { client_code: out.body.client_code } });
    if (!body.phone_number) {
      assert.ok(created.phone_number.startsWith("TEMP_"));
      await removeUsers({ id: created.id });
    }
  }
});

test("code with the matching phone, the client's own session and a staff session still attach", async () => {
  const cases = [
    [{ client_code: CODES[0], phone_number: PHONE }, undefined],
    [{ phone_number: PHONE }, client],
    [{ client_code: "S1_NO_SUCH_CODE", phone_number: PHONE }, coach],
  ];
  for (const [body, user] of cases) {
    for (const [url, status] of [[PATHS[0], 200], [PATHS[1], 201]]) {
      intakeRateLimiter.getStore().clear();
      const out = await post(url, body, { token: user ? tokenFor(user) : undefined });
      assert.equal(out.status, status, `${url} ${JSON.stringify(out.body)}`);
      assert.equal(out.body.client_code, CODES[0]);
    }
  }
});

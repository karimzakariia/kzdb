// Every refused email login answers the same 401, does one hash comparison and counts as a failure.
import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcrypt";

import { loginEmail } from "../src/api/controllers/auth.controller.js";
import { authRateLimiter } from "../src/api/middlewares/rateLimiter.js";
import { COACH_ENTRY_COOKIE, coachEntryCookieValue } from "../src/api/utils/coachEntry.js";
import { readRecentAuditEvents } from "../src/api/services/auditLog.service.js";
import { User } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";
import { call, removeUsers } from "./step1-helpers.js";

const CODES = ["S1_LOGIN_COACH", "S1_LOGIN_CLIENT", "S1_LOGIN_NOPW"];
const PASSWORD = "Step1-Test-Pass!";
const COOKIE = `${COACH_ENTRY_COOKIE}=${coachEntryCookieValue()}`;
const email = (i) => `${CODES[i].toLowerCase()}@example.test`;

test.before(async () => {
  await removeUsers({ client_code: CODES });
  const password = await bcrypt.hash(PASSWORD, 10);
  await User.create({ client_code: CODES[0], phone_number: "01098100031", email: email(0), password, role: "COACH" });
  await User.create({ client_code: CODES[1], phone_number: "01098100032", email: email(1), password, role: "CLIENT" });
  await User.create({ client_code: CODES[2], phone_number: "01098100033", email: email(2), role: "CLIENT" });
});
test.after(async () => {
  await removeUsers({ client_code: CODES });
  await sequelize.close().catch(() => {});
});

let ip = 0;
const login = (mail, password, cookie) => {
  ip += 1;
  return call(loginEmail, { body: { email: mail, password }, headers: cookie ? { cookie } : {}, clientIp: `10.98.1.${ip}` });
};

test("the refusals are identical, each with one comparison and one counted failure", async (t) => {
  const spy = t.mock.method(bcrypt, "compare");
  const cases = [
    ["unknown email", "nobody.s1@example.test", PASSWORD, null],
    ["no password on the account", email(2), PASSWORD, null],
    ["staff without the entry cookie, right password", email(0), PASSWORD, null],
    ["staff without the entry cookie, wrong password", email(0), "wrong-pass", null],
    ["staff with the cookie, wrong password", email(0), "wrong-pass", COOKIE],
    ["client, wrong password", email(1), "wrong-pass", null],
  ];
  for (const [name, mail, password, cookie] of cases) {
    const calls = spy.mock.callCount();
    const out = await login(mail, password, cookie);
    assert.equal(out.status, 401, name);
    assert.deepEqual(out.body, { error: "Invalid email or password" }, name);
    assert.equal(spy.mock.callCount(), calls + 1, `${name}: one comparison`);
    const hash = spy.mock.calls[calls].arguments[1];
    assert.match(hash, /^\$2b\$10\$.{53}$/, `${name}: a full hash at the real cost`);
    assert.equal(authRateLimiter.getStore().get(`auth:10.98.1.${ip}`)?.count, 1, `${name}: counted`);
  }
});

test("the audit trail keeps the coach entry reason", async () => {
  await login(email(0), PASSWORD);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const events = await readRecentAuditEvents(20);
  assert.ok(JSON.stringify(events).includes("coach_entry_gate"));
});

test("staff with the cookie and every client with the right password still get a session", async () => {
  const staff = await login(email(0), PASSWORD, COOKIE);
  assert.equal(staff.status, 200, JSON.stringify(staff.body));
  assert.ok(staff.body.token && staff.cookies.coach_token);
  const client = await login(email(1), PASSWORD);
  assert.equal(client.status, 200, JSON.stringify(client.body));
  assert.ok(client.body.token);
});

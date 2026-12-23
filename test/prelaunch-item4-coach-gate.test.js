import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcrypt";

process.env.JWT_SECRET = process.env.JWT_SECRET || "prelaunch-item4-test-secret";

import { loginFast, setClientPassword, logout, logoutAll } from "../src/api/controllers/auth.controller.js";
import { COACH_ENTRY_COOKIE, coachEntryCookieValue } from "../src/api/utils/coachEntry.js";
import { User } from "../src/api/models/index.js";
import "./db-teardown.js";

// Pre-launch item 4: after one /zc visit the coach form stayed visible on
// the client page even after coach logout, and the public client form
// accepted the coach code and advanced to the password step. Logout must
// clear the gate cookie immediately, and the client form must refuse a
// staff code (without the /zc gate) with a neutral generic message —
// never advancing, never revealing that the code belongs to the coach.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const COACH_CODE = "COACH-PRE4";
const COACH_PHONE = "01099000401";
const WRONG_PHONE = "01099000499";

function mockRes() {
  const out = { status: 200, body: null, cleared: [], cookies: [] };
  const res = {
    status(c) { out.status = c; return res; },
    json(b) { out.body = b; return res; },
    clearCookie(name, options) { out.cleared.push({ name, options }); return res; },
    cookie(name, value, options) { out.cookies.push({ name, value, options }); return res; },
  };
  return { res, out };
}

async function makeCoach() {
  await User.destroy({ where: { client_code: COACH_CODE } }).catch(() => {});
  return User.create({
    client_code: COACH_CODE,
    phone_number: COACH_PHONE,
    full_name: "Prelaunch Coach",
    email: "pre4-coach@example.com",
    role: "COACH",
    password: await bcrypt.hash("coach-password-123", 4),
    subscription_package: "MAX",
  });
}

const NEUTRAL = /بيانات الدخول غير صحيحة/;
const REVEALING = /كوتش|إدارة|الكابتن|COACH/;

test("item4: coach logout clears the /zc gate cookie immediately (and the session cookie)", async () => {
  const r = mockRes();
  await logout({ headers: {} }, r.res);
  assert.equal(r.out.status, 200);
  const names = r.out.cleared.map((c) => c.name);
  assert.ok(names.includes("coach_token"), `coach_token cleared, got ${names}`);
  assert.ok(names.includes(COACH_ENTRY_COOKIE), `gate cookie cleared, got ${names}`);
  const gate = r.out.cleared.find((c) => c.name === COACH_ENTRY_COOKIE);
  assert.equal(gate.options.path, "/");
  assert.equal(gate.options.httpOnly, true);
});

test("item4: logout-all also clears the /zc gate cookie", async () => {
  const coach = await makeCoach();
  try {
    const r = mockRes();
    await logoutAll({ user: { id: coach.id }, headers: {} }, r.res);
    assert.equal(r.out.status, 200, JSON.stringify(r.out.body));
    assert.ok(r.out.cleared.map((c) => c.name).includes(COACH_ENTRY_COOKIE));
  } finally {
    await coach.destroy().catch(() => {});
  }
});

test("item4: client form refuses the coach code with a wrong phone — no advance, neutral message", async () => {
  const coach = await makeCoach();
  try {
    const r = mockRes();
    // Step-1 probe shape: code + phone + empty password, no /zc cookie.
    await loginFast({ headers: {}, body: { client_code: COACH_CODE, phone_number: WRONG_PHONE, password: "" } }, r.res);
    // 401 is what makes the client form advance to the password step.
    assert.notEqual(r.out.status, 401, JSON.stringify(r.out.body));
    assert.equal(r.out.body.token, undefined);
    assert.match(r.out.body.error, NEUTRAL);
    assert.doesNotMatch(r.out.body.error, REVEALING);
  } finally {
    await coach.destroy().catch(() => {});
  }
});

test("item4: client form refuses the coach code with the right phone — neutral, nothing revealed", async () => {
  const coach = await makeCoach();
  try {
    const r = mockRes();
    await loginFast({ headers: {}, body: { client_code: COACH_CODE, phone_number: COACH_PHONE, password: "" } }, r.res);
    assert.notEqual(r.out.status, 401, JSON.stringify(r.out.body));
    assert.equal(r.out.body.token, undefined);
    assert.match(r.out.body.error, NEUTRAL);
    assert.doesNotMatch(r.out.body.error, REVEALING);
  } finally {
    await coach.destroy().catch(() => {});
  }
});

test("item4: set-password (client form step) refuses the coach code the same neutral way", async () => {
  const coach = await makeCoach();
  try {
    const r = mockRes();
    await setClientPassword(
      { headers: {}, body: { client_code: COACH_CODE, phone_number: WRONG_PHONE, new_password: "whatever-123" } },
      r.res,
    );
    assert.notEqual(r.out.status, 401, JSON.stringify(r.out.body));
    assert.match(r.out.body.error, NEUTRAL);
    assert.doesNotMatch(r.out.body.error, REVEALING);
  } finally {
    await coach.destroy().catch(() => {});
  }
});

test("item4: with the /zc gate cookie the client form still never logs staff in", async () => {
  const coach = await makeCoach();
  try {
    const r = mockRes();
    await loginFast({
      headers: { cookie: `${COACH_ENTRY_COOKIE}=${coachEntryCookieValue()}` },
      body: { client_code: COACH_CODE, phone_number: COACH_PHONE, password: "coach-password-123" },
    }, r.res);
    assert.notEqual(r.out.status, 200, JSON.stringify(r.out.body));
    assert.equal(r.out.body.token, undefined);
  } finally {
    await coach.destroy().catch(() => {});
  }
});

test("item4: the coach logout button actually calls the server logout before leaving", () => {
  const src = fs.readFileSync(path.join(ROOT, "frontend/src/components/layout/CoachAccountDropdown.jsx"), "utf8");
  assert.match(src, /\/api\/v1\/auth\/logout/);
  assert.match(src, /credentials:\s*'include'/);
  // The server call must be awaited (or finally-chained) before navigating
  // to /login, otherwise the login page can render while the gate cookie
  // is still alive and show the coach form again.
  const logoutAt = src.indexOf("/api/v1/auth/logout");
  const navigateAt = src.indexOf("navigate('/login')", logoutAt);
  assert.ok(navigateAt > logoutAt);
  assert.match(src.slice(Math.max(0, logoutAt - 200), navigateAt), /await|finally/);
});

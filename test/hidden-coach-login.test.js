import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  getCoachLoginSecretPath,
  isCoachEntryPath,
  isCoachEntryAllowed,
  coachEntryCookieValue,
  COACH_ENTRY_COOKIE,
} from "../src/api/utils/coachEntry.js";

const SECRET = "test-secret-path-123456";
const env = { COACH_LOGIN_SECRET_PATH: SECRET, NODE_ENV: "test" };
const reqWithCookie = (value) => ({ headers: { cookie: `${COACH_ENTRY_COOKIE}=${value}` } });

test("hidden coach entry: secret path matches only the configured segment", () => {
  assert.equal(getCoachLoginSecretPath(env), SECRET);
  assert.equal(isCoachEntryPath(SECRET, env), true);
  assert.equal(isCoachEntryPath("coach", env), false);
  assert.equal(isCoachEntryPath("", env), false);
  assert.equal(isCoachEntryPath(undefined, env), false);
});

test("hidden coach entry: unset or invalid variable disables the gate (no lockout)", () => {
  assert.equal(getCoachLoginSecretPath({}), null);
  assert.equal(getCoachLoginSecretPath({ COACH_LOGIN_SECRET_PATH: "short" }), null);
  assert.equal(getCoachLoginSecretPath({ COACH_LOGIN_SECRET_PATH: "has/slash-and spaces-123456" }), null);
  assert.equal(isCoachEntryAllowed({ headers: {} }, {}), true);
  assert.equal(isCoachEntryPath(SECRET, {}), false);
});

test("hidden coach entry: entry cookie gates the coach form and staff login", () => {
  assert.equal(isCoachEntryAllowed({ headers: {} }, env), false);
  assert.equal(isCoachEntryAllowed(reqWithCookie("forged-value"), env), false);
  assert.equal(isCoachEntryAllowed(reqWithCookie(coachEntryCookieValue(env)), env), true);
  // Rotating the secret invalidates cookies issued under the old one.
  const rotated = { COACH_LOGIN_SECRET_PATH: "rotated-secret-path-654321", NODE_ENV: "test" };
  assert.equal(isCoachEntryAllowed(reqWithCookie(coachEntryCookieValue(env)), rotated), false);
});

test("hidden coach entry: client login page has no coach button, form is server-gated", () => {
  const page = fs.readFileSync(new URL("../frontend/src/pages/ClientLogin.jsx", import.meta.url), "utf8");
  assert.equal(page.includes("setShowCoachForm(true); setError"), false);
  assert.match(page, /coach-entry\/status/);
  assert.match(page, /\{showCoachForm && \(/);
  // The secret itself must never be written in frontend or backend code.
  assert.equal(page.includes("COACH_LOGIN_SECRET_PATH"), false);
});

test("hidden coach entry: staff email login checks the gate, rate limiter untouched", () => {
  const controller = fs.readFileSync(new URL("../src/api/controllers/auth.controller.js", import.meta.url), "utf8");
  assert.match(controller, /coach_entry_gate/);
  const routes = fs.readFileSync(new URL("../src/api/routes/auth.routes.js", import.meta.url), "utf8");
  assert.match(routes, /router\.post\("\/login-email", authRateLimiter, loginEmail\)/);
  assert.match(routes, /coach-entry\/status/);
});

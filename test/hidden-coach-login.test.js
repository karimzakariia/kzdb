import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  COACH_ENTRY_PATH,
  isCoachEntryPath,
  isCoachEntryAllowed,
  coachEntryCookieValue,
  COACH_ENTRY_COOKIE,
} from "../src/api/utils/coachEntry.js";

const reqWithCookie = (value) => ({ headers: { cookie: `${COACH_ENTRY_COOKIE}=${value}` } });

test("coach entry: fixed /zc path only, no environment setting needed", () => {
  assert.equal(COACH_ENTRY_PATH, "zc");
  assert.equal(isCoachEntryPath("zc"), true);
  assert.equal(isCoachEntryPath("coach"), false);
  assert.equal(isCoachEntryPath("karim"), false);
  assert.equal(isCoachEntryPath(""), false);
  assert.equal(isCoachEntryPath(undefined), false);
});

test("coach entry: entry cookie gates the coach form and staff login", () => {
  assert.equal(isCoachEntryAllowed({ headers: {} }), false);
  assert.equal(isCoachEntryAllowed(reqWithCookie("forged-value")), false);
  assert.equal(isCoachEntryAllowed(reqWithCookie(coachEntryCookieValue())), true);
});

test("coach entry: client login page has no coach button, form is server-gated", () => {
  const page = fs.readFileSync(new URL("../frontend/src/pages/ClientLogin.jsx", import.meta.url), "utf8");
  assert.equal(page.includes("setShowCoachForm(true); setError"), false);
  assert.match(page, /coach-entry\/status/);
  assert.match(page, /\{showCoachForm && \(/);
  assert.equal(page.includes("COACH_LOGIN_SECRET_PATH"), false);
});

test("coach entry: staff email login checks the gate, rate limiter untouched", () => {
  const controller = fs.readFileSync(new URL("../src/api/controllers/auth.controller.js", import.meta.url), "utf8");
  assert.match(controller, /coach_entry_gate/);
  assert.equal(controller.includes("COACH_LOGIN_SECRET_PATH"), false);
  const routes = fs.readFileSync(new URL("../src/api/routes/auth.routes.js", import.meta.url), "utf8");
  assert.match(routes, /router\.post\("\/login-email", authRateLimiter, loginEmail\)/);
  assert.match(routes, /coach-entry\/status/);
  const server = fs.readFileSync(new URL("../src/api/server.js", import.meta.url), "utf8");
  assert.match(server, /isCoachEntryPath\(req\.params\.segment\)/);
  assert.equal(server.includes("COACH_LOGIN_SECRET_PATH"), false);
});

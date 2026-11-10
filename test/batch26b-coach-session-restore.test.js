import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  readCoachSession,
  hasCoachSession,
  restoreCoachSession,
  decideStaffRoute,
} from "../frontend/src/utils/coachSession.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function memStorage(entries = {}) {
  const map = new Map(Object.entries(entries));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    _map: map,
  };
}

const COACH_USER = JSON.stringify({ id: 1, full_name: "كابتن كريم زكريا", role: "ADMIN", client_code: null });

test("B26-B K8: a preserved coach session is read, and restoring it puts the coach identity back", () => {
  const storage = memStorage({ z_coach_user: COACH_USER, z_auth_token: "coach-token-123" });
  assert.equal(hasCoachSession(storage), true);
  const session = readCoachSession(storage);
  assert.equal(session.token, "coach-token-123");
  assert.equal(session.user.role, "ADMIN");

  // The state after the coach previewed client 1002: token/user hold the
  // CLIENT, the coach keys are untouched.
  storage.setItem("token", "client-token-1002");
  storage.setItem("user", JSON.stringify({ id: 1002, full_name: "عميل تجريبي", role: "CLIENT", client_code: "1002" }));
  assert.equal(restoreCoachSession(storage), true);
  assert.equal(storage.getItem("token"), "coach-token-123");
  assert.equal(JSON.parse(storage.getItem("user")).role, "ADMIN");
  // The client keys survive the restore, so the client view still knows 1002.
  assert.equal(storage.getItem("z_coach_user"), COACH_USER);
  assert.equal(storage.getItem("z_auth_token"), "coach-token-123");
});

test("B26-B K8: restore refuses a half-preserved or foreign session", () => {
  assert.equal(restoreCoachSession(memStorage({ z_coach_user: COACH_USER })), false, "no coach token");
  assert.equal(restoreCoachSession(memStorage({ z_auth_token: "x" })), false, "no coach user");
  assert.equal(restoreCoachSession(memStorage({ z_coach_user: "not-json", z_auth_token: "x" })), false, "unparseable");
  assert.equal(
    restoreCoachSession(memStorage({ z_coach_user: JSON.stringify({ role: "CLIENT" }), z_auth_token: "x" })),
    false,
    "a stored CLIENT is not a coach session"
  );
  assert.equal(hasCoachSession(memStorage({})), false);
});

test("B26-B K8: a staff route never sends a coach with a preserved session to the client app", () => {
  const staff = ["ADMIN", "COACH"];
  assert.equal(
    decideStaffRoute({ token: "client-token", user: { role: "CLIENT" }, allowedRoles: staff, coachSession: { user: { role: "ADMIN" }, token: "t" } }),
    "restore-coach"
  );
  assert.equal(
    decideStaffRoute({ token: "client-token", user: { role: "CLIENT" }, allowedRoles: staff, coachSession: null }),
    "client-today",
    "no preserved coach session: the client really goes to their own app"
  );
  assert.equal(
    decideStaffRoute({ token: "coach-token", user: { role: "ADMIN" }, allowedRoles: staff, coachSession: null }),
    "render"
  );
  assert.equal(
    decideStaffRoute({ token: null, user: null, allowedRoles: staff, coachSession: null }),
    "login"
  );
  assert.equal(
    decideStaffRoute({ token: "client-token", user: { role: "CLIENT" }, allowedRoles: [], coachSession: null }),
    "render",
    "client routes (no staff roles) render as before"
  );
  assert.equal(
    decideStaffRoute({ token: "x", user: { role: "SUPERADMIN" }, allowedRoles: staff, coachSession: null }),
    "home",
    "a non-client role outside the allowed list goes home, as before"
  );
});

test("B26-B K8: the guard, the interceptor and the client header are wired to the restore", () => {
  const app = fs.readFileSync(path.join(ROOT, "frontend/src/App.jsx"), "utf8");
  assert.ok(app.includes("restoreCoachSession"), "RequireAuth restores a preserved coach session");
  assert.ok(app.includes("decideStaffRoute"), "RequireAuth uses the shared staff-route decision");

  const api = fs.readFileSync(path.join(ROOT, "frontend/src/config/api.js"), "utf8");
  assert.ok(api.includes("kz_client_token"), "the interceptor knows the client token");
  assert.ok(
    /\/client/.test(api) && api.includes("startsWith('/client')"),
    "the interceptor prefers the client token on /client pages"
  );

  const header = fs.readFileSync(path.join(ROOT, "frontend/src/pages/ClientInteractiveApp/components/ClientHeader.jsx"), "utf8");
  assert.ok(header.includes("z_coach_user"), "the client header knows about the preserved coach session");
  assert.ok(header.includes("رجوع للكوتش"), "the client header offers a back-to-coach button");
});

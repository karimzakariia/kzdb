/* Batch 37 item 1: coach reset of a client password.
 * Owner decisions: server-generated 16-char unambiguous temporary password,
 * shown to the coach once, valid 48 hours, client forced to change it
 * before any session opens, confirmation by typing the client code, device
 * notification tokens wiped, and a real per-coach hourly reset cap (the old
 * auth limiter on the reset route counted nothing). */
import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcrypt";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import jwt from "jsonwebtoken";

import * as auth from "../src/api/controllers/auth.controller.js";
import * as rateLimiter from "../src/api/middlewares/rateLimiter.js";
import { requireAuth, requireAdmin } from "../src/api/middlewares/auth.middleware.js";
import { User, DeviceToken, RateLimitLog } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OLD_PW = "OldDummyPass-37a";
const NEW_PW = "NewDummyPass-37b";
const WRONG_PW = "WrongDummyPass-37c";
const UNAMBIGUOUS_16 = /^[ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789]{16}$/;

const call = async (fn, req) => {
  assert.equal(typeof fn, "function", "handler must exist");
  const out = { headers: {} };
  await fn(req, {
    status(c) { out.status = c; return this; },
    json(b) { out.body = b; return this; },
    cookie() { return this; },
    clearCookie() { return this; },
    setHeader(k, v) { out.headers[k] = v; },
  });
  return out;
};
const reqFor = (ip, body, userId) => ({
  user: userId ? { id: userId } : undefined,
  headers: { "x-forwarded-for": ip },
  socket: { remoteAddress: ip },
  body,
});

const stamp = Date.now().toString().slice(-6);
const mk = async (suffix, role = "CLIENT") => {
  const code = `TEST_B37_${suffix}_${stamp}`;
  const old = await User.findOne({ where: { client_code: code } });
  if (old) await old.destroy();
  return User.create({
    client_code: code,
    phone_number: `01037${suffix}${stamp}`.slice(0, 11),
    full_name: `B37 ${suffix}`,
    role,
    password: await bcrypt.hash(OLD_PW, 10),
    subscription_status: "ACTIVE",
  });
};

let coach; let client; let client2; let client3;
const IPS = ["203.0.113.37", "203.0.113.38", "203.0.113.39", "203.0.113.40", "203.0.113.41"];

test.before(async () => {
  // Apply the item-1 migration when it exists (post-fix); pre-fix there is
  // no migration module and the schema simply lacks the new columns.
  try {
    const mig = await import("../src/api/migrations/add-temp-password-columns.js");
    await sequelize.sync();
    await mig.ensureTempPasswordColumns(sequelize);
  } catch {
    await sequelize.sync();
  }
  coach = await mk("91", "COACH");
  client = await mk("01");
  client2 = await mk("02");
  client3 = await mk("03");
  for (const ip of IPS) {
    rateLimiter.resetAuthAttempts(ip);
    await RateLimitLog.destroy({ where: { ip_address: ip } }).catch(() => {});
  }
});
test.after(async () => {
  for (const ip of IPS) {
    rateLimiter.resetAuthAttempts(ip);
    await RateLimitLog.destroy({ where: { ip_address: ip } }).catch(() => {});
  }
  for (const u of [coach, client, client2, client3]) {
    if (u) {
      await DeviceToken.destroy({ where: { user_id: u.id } }).catch(() => {});
      await u.destroy().catch(() => {});
    }
  }
  await sequelize.close().catch(() => {});
});

const resetReq = (target, confirmation, ip = IPS[0], extra = {}) =>
  reqFor(ip, { user_id: target.id, confirmation_client_code: confirmation, ...extra }, coach.id);
const loginReq = (target, password, ip = IPS[1]) =>
  reqFor(ip, { client_code: target.client_code, phone_number: target.phone_number, password });
const completeReq = (target, temporary, next, ip = IPS[2]) =>
  reqFor(ip, {
    client_code: target.client_code,
    phone_number: target.phone_number,
    temporary_password: temporary,
    new_password: next,
  });

let temp1 = null;

test("reset with wrong confirmation code is refused and changes nothing", async () => {
  const before = await User.findByPk(client.id);
  const out = await call(auth.resetClientPassword, resetReq(client, "WRONG-CODE"));
  assert.ok(out.status >= 400, "wrong confirmation must be refused");
  const after = await User.findByPk(client.id);
  assert.equal(after.password, before.password, "password hash must be untouched");
  assert.equal(after.token_version, before.token_version, "sessions must be untouched");
});

test("reset generates a 16-char unambiguous temporary, shown once in the response", async () => {
  await DeviceToken.create({ user_id: client.id, client_code: client.client_code, token: `b37-device-${stamp}`, platform: "web" });
  const before = await User.findByPk(client.id);
  const out = await call(auth.resetClientPassword, resetReq(client, client.client_code));
  assert.equal(out.status, 200, "reset must succeed");
  temp1 = out.body?.temporary_password;
  assert.ok(typeof temp1 === "string" && UNAMBIGUOUS_16.test(temp1), "temporary must be 16 unambiguous chars");
  const after = await User.findByPk(client.id);
  assert.ok(after.password !== temp1, "temporary must never be stored in plaintext");
  assert.equal(await bcrypt.compare(temp1, after.password), true, "stored hash must match the temporary");
  assert.equal(after.must_change_password, true, "client must be forced to change it");
  const expires = new Date(after.temp_password_expires_at).getTime();
  const hours = (expires - Date.now()) / 3600000;
  assert.ok(hours > 47 && hours <= 48, "temporary must expire in 48 hours");
  assert.equal(after.token_version, (before.token_version || 1) + 1, "old sessions must be revoked");
  assert.ok(!JSON.stringify(after).includes(temp1), "user serialization must not carry the temporary");
  assert.equal(await DeviceToken.count({ where: { user_id: client.id } }), 0, "device tokens must be wiped");
});

test("temporary is absent from the audit log and there is no retrieval route", async () => {
  const auditFile = path.join(ROOT, "backups/audit", `audit-${new Date().toISOString().split("T")[0]}.log`);
  const content = fs.existsSync(auditFile) ? fs.readFileSync(auditFile, "utf8") : "";
  assert.ok(temp1 && !content.includes(temp1), "temporary must not appear in the audit log");
  const routes = fs.readFileSync(path.join(ROOT, "src/api/routes/auth.routes.js"), "utf8");
  assert.ok(!/router\.get\([^)]*temporary/i.test(routes), "no GET route may retrieve the temporary");
  assert.ok(!/router\.get\([^)]*reset/i.test(routes), "no GET route may retrieve a reset secret");
});

test("old session token is dead after reset", async () => {
  const secret = process.env.JWT_SECRET;
  assert.ok(secret, "JWT_SECRET must be set for the test run");
  const before = await User.findByPk(client.id);
  const stale = jwt.sign({ id: client.id, token_version: (before.token_version || 1) - 1 }, secret, { expiresIn: "1h" });
  let passed = false;
  const out = await call((r, s) => requireAuth(r, s, () => { passed = true; }),
    { headers: { authorization: `Bearer ${stale}` } });
  assert.equal(passed, false, "pre-reset session must not pass requireAuth");
  assert.equal(out.status, 401);
});

test("login with the temporary opens no session and forces a change", async () => {
  const out = await call(auth.loginFast, loginReq(client, temp1));
  assert.equal(out.body?.code, "MUST_CHANGE_PASSWORD", "login must demand the forced change");
  assert.ok(!out.body?.token, "no session token may be issued before the change");
});

test("wrong temporary is refused generically at login and at completion", async () => {
  const login = await call(auth.loginFast, loginReq(client, WRONG_PW, IPS[3]));
  assert.equal(login.status, 401);
  assert.ok(!login.body?.token);
  const done = await call(auth.completeTempPasswordChange, completeReq(client, WRONG_PW, NEW_PW, IPS[3]));
  assert.equal(done.status, 401, "wrong temporary must not complete the change");
  assert.ok(!done.body?.token);
});

test("weak new password is refused and the temporary stays usable", async () => {
  const out = await call(auth.completeTempPasswordChange, completeReq(client, temp1, "short"));
  assert.equal(out.status, 400, "weak new password must be refused");
  const after = await User.findByPk(client.id);
  assert.equal(after.must_change_password, true, "forced change must still be pending");
});

test("completing the change opens a normal session and kills the temporary", async () => {
  const out = await call(auth.completeTempPasswordChange, completeReq(client, temp1, NEW_PW));
  assert.equal(out.status, 200, "forced change must succeed");
  assert.ok(out.body?.token, "a normal session token must be issued after the change");
  const after = await User.findByPk(client.id);
  assert.equal(after.must_change_password, false, "forced flag must clear");
  assert.equal(after.temp_password_expires_at, null, "expiry must clear");
  const login = await call(auth.loginFast, loginReq(client, NEW_PW));
  assert.equal(login.status, 200, "new password must log in normally");
  assert.ok(login.body?.token);
  const tempLogin = await call(auth.loginFast, loginReq(client, temp1, IPS[4]));
  assert.equal(tempLogin.status, 401, "temporary must be dead after the change");
});

test("a second reset invalidates the first temporary", async () => {
  const first = await call(auth.resetClientPassword, resetReq(client2, client2.client_code));
  assert.equal(first.status, 200);
  const second = await call(auth.resetClientPassword, resetReq(client2, client2.client_code));
  assert.equal(second.status, 200);
  const t1 = first.body?.temporary_password;
  const t2 = second.body?.temporary_password;
  assert.ok(t1 && t2 && t1 !== t2, "each reset must mint a fresh temporary");
  const stale = await call(auth.loginFast, loginReq(client2, t1, IPS[3]));
  assert.equal(stale.status, 401, "first temporary must be invalid after the second reset");
  const fresh = await call(auth.loginFast, loginReq(client2, t2, IPS[3]));
  assert.equal(fresh.body?.code, "MUST_CHANGE_PASSWORD");
  assert.ok(!fresh.body?.token);
});

test("expired temporary is refused with a request-a-new-reset signal", async () => {
  const out = await call(auth.resetClientPassword, resetReq(client3, client3.client_code));
  assert.equal(out.status, 200);
  const temp = out.body?.temporary_password;
  await User.update(
    { temp_password_expires_at: new Date(Date.now() - 60000) },
    { where: { id: client3.id } }
  );
  const login = await call(auth.loginFast, loginReq(client3, temp, IPS[4]));
  assert.equal(login.body?.code, "TEMP_PASSWORD_EXPIRED", "expired temporary must be signalled");
  assert.ok(!login.body?.token, "expired temporary must open no session");
  const done = await call(auth.completeTempPasswordChange, completeReq(client3, temp, NEW_PW, IPS[4]));
  assert.equal(done.body?.code, "TEMP_PASSWORD_EXPIRED");
  assert.ok(!done.body?.token);
});

test("a client cannot reset passwords (admin guard)", async () => {
  let passed = false;
  const out = await call((r, s) => requireAdmin(r, s, () => { passed = true; }),
    { user: { id: client.id }, headers: {} });
  assert.equal(passed, false, "client must not pass the admin guard");
  assert.equal(out.status, 403);
  const routes = fs.readFileSync(path.join(ROOT, "src/api/routes/auth.routes.js"), "utf8");
  assert.match(routes, /router\.post\("\/reset-client-password",\s*requireAuth,\s*requireAdmin/);
});

test("reset limiter actually counts: per-coach hourly cap, other coach unaffected", async () => {
  const limiter = rateLimiter.resetPasswordRateLimiter;
  assert.equal(typeof limiter, "function", "a counting reset limiter must exist");
  const coachA = 900000 + Number(stamp);
  const coachB = coachA + 1;
  const attempt = async (coachId) => {
    let passed = false;
    const out = await call((r, s) => limiter(r, s, () => { passed = true; }),
      { user: { id: coachId }, headers: { "x-forwarded-for": IPS[0] }, socket: { remoteAddress: IPS[0] } });
    return { passed, status: out.status };
  };
  let allowed = 0;
  for (let i = 0; i < 30; i += 1) {
    const r = await attempt(coachA);
    if (r.passed) allowed += 1;
    else { assert.equal(r.status, 429, "cap must answer 429"); break; }
  }
  assert.ok(allowed >= 1 && allowed <= 20, "hourly cap must be a real, sane bound");
  const other = await attempt(coachB);
  assert.equal(other.passed, true, "cap is per coach, not global");
  const routes = fs.readFileSync(path.join(ROOT, "src/api/routes/auth.routes.js"), "utf8");
  assert.match(routes, /reset-client-password"[^)]*resetPasswordRateLimiter/, "reset route must use the counting limiter");
});

test("coach UI: reset modal confirms by client code, shows temporary once, stores nothing", () => {
  const modalPath = path.join(ROOT, "frontend/src/components/customers/ResetClientPasswordModal.jsx");
  assert.ok(fs.existsSync(modalPath), "reset modal component must exist");
  const modal = fs.readFileSync(modalPath, "utf8");
  assert.match(modal, /confirmation_client_code/, "modal must send the typed confirmation code");
  assert.match(modal, /temporary_password/, "modal must display the one-time temporary");
  // Reading the coach session token is the app pattern; WRITING anything
  // (above all the temporary) to browser storage is forbidden.
  assert.ok(!/localStorage\.setItem|sessionStorage/.test(modal), "temporary must never be written to browser storage");
  const drawer = fs.readFileSync(path.join(ROOT, "frontend/src/components/customers/ClientSlideOverDrawer.jsx"), "utf8");
  assert.match(drawer, /ResetClientPasswordModal/, "drawer must offer the reset action");
});

test("client UI: forced-change step only, no optional change screen", () => {
  const login = fs.readFileSync(path.join(ROOT, "frontend/src/pages/ClientLogin.jsx"), "utf8");
  assert.match(login, /MUST_CHANGE_PASSWORD/, "login page must handle the forced change");
  assert.match(login, /complete-temp-password-change/, "login page must complete the forced change");
  assert.ok(!/change-password/.test(login), "no optional change-password screen may be added");
});

test("migration is explicit and safe to run twice", async () => {
  const mig = await import("../src/api/migrations/add-temp-password-columns.js");
  assert.equal(typeof mig.ensureTempPasswordColumns, "function", "migration must export its ensure step");
  const qi = sequelize.getQueryInterface();
  const cols = await qi.describeTable("users");
  for (const col of ["must_change_password", "temp_password_expires_at"]) {
    if (cols[col]) await qi.removeColumn("users", col);
  }
  const first = await mig.ensureTempPasswordColumns(sequelize);
  assert.ok(first.added.includes("must_change_password"), "first run must add must_change_password");
  assert.ok(first.added.includes("temp_password_expires_at"), "first run must add temp_password_expires_at");
  const second = await mig.ensureTempPasswordColumns(sequelize);
  assert.deepEqual(second.added, [], "second run must add nothing and not throw");
  const after = await qi.describeTable("users");
  assert.ok(after.must_change_password && after.temp_password_expires_at, "both columns must exist");
});

/* B11-1 (#5, re-hunt RH-2, DECIDED by Karim 2026-11-07): a no-password
 * account can change its password with the session token alone — no
 * current-password check, no coach review.
 *
 * Defect on base: changePassword requires current_password non-empty but
 * only verifies it inside `if (user.password)`, so for a no-password
 * account ANY non-empty text passes, while a token-only request (no
 * current_password at all) is rejected with 400. The token alone is
 * practically enough, and Karim decided that is the intended behaviour.
 *
 * After the fix: on a no-password account current_password is neither
 * required nor checked (any supplied value is ignored, including one equal
 * to the new password); on a password account the correct current password
 * is still required, a wrong one is still rejected (401 + rate-limit
 * record, B3-2), and new == current is still rejected. Strength rules
 * (min 8 chars, common-password blocklist) still apply to both. */
import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcrypt";

import { changePassword } from "../src/api/controllers/auth.controller.js";
import { resetAuthAttempts } from "../src/api/middlewares/rateLimiter.js";
import { User, RateLimitLog } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

const CODE = "TEST_B11_PW_001";
const PHONE = "01099001122"; // B11-1's only allocated phone
const IP = "203.0.113.96";
const NEW = "NewStrongPass456";
const NEW2 = "AnotherStrong789";
const SAME = "SamePass789";
const CURRENT = "CorrectPass123";
const WRONG = "WrongPass000";
const BOGUS = "WhateverText999";
const WEAK = "12345678";

const call = async (fn, req) => {
  const out = {};
  await fn(req, {
    status(c) { out.status = c; return this; },
    json(b) { out.body = b; return this; },
    setHeader() {},
  });
  return out;
};
const changeReq = (userId, body) => ({
  user: { id: userId },
  headers: { "x-forwarded-for": IP },
  socket: { remoteAddress: IP },
  body,
});

async function cleanup() {
  resetAuthAttempts(IP);
  await RateLimitLog.destroy({ where: { ip_address: IP } }).catch(() => {});
  const old = await User.findOne({ where: { client_code: CODE } });
  if (old) await old.destroy().catch(() => {});
}

// Fixture reset via the STATIC update: the held instance goes stale after
// the handler updates the same row, and instance.update({ password: null })
// is a no-op when the stale instance already holds null — the DB row keeps
// its hash. The static update always issues the query.
const resetToNoPassword = (userId) => User.update({ password: null }, { where: { id: userId } });
const setPassword = (userId, hash) => User.update({ password: hash }, { where: { id: userId } });

test("password change on a no-password account works with the token alone", async (t) => {
  // Registered BEFORE setup: closes the pool even if setup throws
  // (batch-7 bedtime lesson — a setup failure must never hang the runner).
  t.after(() => sequelize.close().catch(() => {}));
  await cleanup();
  const user = await User.create({
    client_code: CODE,
    phone_number: PHONE,
    full_name: "B11-1 no-password user",
    role: "CLIENT",
    password: null,
  });

  try {
    await t.test("token alone, no current_password, sets the password", async () => {
      // FAIL-FIRST on base: the combined !current_password check 400s.
      await resetToNoPassword(user.id);
      const before = await User.findByPk(user.id);
      const out = await call(changePassword, changeReq(user.id, { new_password: NEW }));
      assert.equal(out.status, 200, `token-alone change must succeed: ${JSON.stringify(out.body)}`);
      assert.equal(out.body.success, true, "the success flag must be set");
      assert.ok(out.body.token, "a fresh token must be issued for the current session");
      const after = await User.findByPk(user.id);
      assert.equal(await bcrypt.compare(NEW, after.password), true, "the stored hash must match the new password");
      assert.equal(after.token_version, (before.token_version || 1) + 1, "token_version must bump so old sessions die");
    });

    await t.test("a bogus current_password is ignored on a no-password account", async () => {
      // Guard: on base this already passed (the value was never verified);
      // after the fix it must still pass — the value is ignored, not checked.
      await resetToNoPassword(user.id);
      const out = await call(changePassword, changeReq(user.id, { current_password: BOGUS, new_password: NEW2 }));
      assert.equal(out.status, 200, `bogus current must be ignored: ${JSON.stringify(out.body)}`);
      const after = await User.findByPk(user.id);
      assert.equal(await bcrypt.compare(NEW2, after.password), true, "the stored hash must match the new password");
    });

    await t.test("bogus current_password equal to the new password is not rejected on a no-password account", async () => {
      // FAIL-FIRST on base: the new==current check fires on the supplied
      // fake value and 400s. After the fix there is no current password to
      // compare against, so the check must not run at all.
      await resetToNoPassword(user.id);
      const out = await call(changePassword, changeReq(user.id, { current_password: SAME, new_password: SAME }));
      assert.equal(out.status, 200, `no-password account must not compare against a fake current: ${JSON.stringify(out.body)}`);
      const after = await User.findByPk(user.id);
      assert.equal(await bcrypt.compare(SAME, after.password), true, "the stored hash must match the new password");
    });

    await t.test("password-account guards still hold", async () => {
      await setPassword(user.id, await bcrypt.hash(CURRENT, 10));
      const missing = await call(changePassword, changeReq(user.id, { new_password: NEW }));
      assert.equal(missing.status, 400, "a password account without current_password must be refused");
      const wrong = await call(changePassword, changeReq(user.id, { current_password: WRONG, new_password: NEW }));
      assert.equal(wrong.status, 401, "a wrong current password must be refused");
      const same = await call(changePassword, changeReq(user.id, { current_password: CURRENT, new_password: CURRENT }));
      assert.equal(same.status, 400, "new == current must be refused on a password account");
      const before = await User.findByPk(user.id);
      const ok = await call(changePassword, changeReq(user.id, { current_password: CURRENT, new_password: NEW }));
      assert.equal(ok.status, 200, `the correct current password must succeed: ${JSON.stringify(ok.body)}`);
      const after = await User.findByPk(user.id);
      assert.equal(await bcrypt.compare(NEW, after.password), true, "the stored hash must match the new password");
      assert.equal(after.token_version, (before.token_version || 1) + 1, "token_version must bump so old sessions die");
    });

    await t.test("new_password is still required and still strength-checked on a no-password account", async () => {
      await resetToNoPassword(user.id);
      const missing = await call(changePassword, changeReq(user.id, {}));
      assert.equal(missing.status, 400, "a missing new password must be refused");
      const weak = await call(changePassword, changeReq(user.id, { new_password: WEAK }));
      assert.equal(weak.status, 400, "a common weak new password must be refused");
      const short = await call(changePassword, changeReq(user.id, { new_password: "short" }));
      assert.equal(short.status, 400, "a new password under 8 chars must be refused");
      const after = await User.findByPk(user.id);
      assert.equal(after.password, null, "no failed attempt may set a password");
    });
  } finally {
    await cleanup();
  }
});

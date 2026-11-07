import test from "node:test";
import assert from "node:assert/strict";

import { getAllIntakeSubmissions } from "../src/api/controllers/intake.controller.js";
import { User, IntakeSubmission } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

/**
 * Gap #38: getAllIntakeSubmissions reads the role from the token
 * (req.user.role), but the JWT carries no role — jwt.sign signs only
 * { id, token_version } — so req.user.role is undefined for everyone
 * and the check 403s even for the coach. requireAuth already loads
 * the role from the DB into req.dbUser; the handler must read it there.
 * Tokens stay id + token_version by design; no token change.
 */
const COACH_CODE = "TEST_B9_LIST_COACH";
const COACH_PHONE = "01099001107";
const ADMIN_CODE = "TEST_B9_LIST_ADMIN";
const ADMIN_PHONE = "01099001109";
const CLIENT_CODE = "TEST_B9_LIST_CLIENT";
const CLIENT_PHONE = "01099001108";

const call = async (fn, req) => {
  const out = {};
  await fn(req, {
    status(c) { out.status = c; return this; },
    json(b) { out.body = b; return this; },
  });
  return out;
};

// Mirrors what requireAuth sets: req.user is the decoded JWT
// ({ id, token_version } — no role) and req.dbUser is the DB row.
const asCaller = (user) => ({ user: { id: user.id, token_version: 1 }, dbUser: user });

let coach;
let admin;
let client;

async function cleanup() {
  for (const code of [COACH_CODE, ADMIN_CODE, CLIENT_CODE]) {
    const user = await User.findOne({ where: { client_code: code } }).catch(() => null);
    if (user) {
      await IntakeSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
      await user.destroy().catch(() => {});
    }
  }
}

test.before(async () => {
  try {
    await cleanup();
    coach = await User.create({ client_code: COACH_CODE, phone_number: COACH_PHONE, full_name: "List Coach", role: "COACH" });
    admin = await User.create({ client_code: ADMIN_CODE, phone_number: ADMIN_PHONE, full_name: "List Admin", role: "ADMIN" });
    client = await User.create({ client_code: CLIENT_CODE, phone_number: CLIENT_PHONE, full_name: "List Client", role: "CLIENT" });
    await IntakeSubmission.create({ user_id: client.id, answers: { gender: "male", age: "30" } });
    await IntakeSubmission.create({ user_id: coach.id, answers: { gender: "female", age: "40" } });
  } catch (e) {
    // Batch-7 pool-close rule: a setup failure must never hang the runner.
    await sequelize.close().catch(() => {});
    throw e;
  }
});

test.after(async () => {
  await cleanup();
  await sequelize.close().catch(() => {});
});

test("a coach caller gets the submissions list (200), not 403", async () => {
  const out = await call(getAllIntakeSubmissions, asCaller(coach));
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.ok(Array.isArray(out.body.submissions), "submissions must be an array");
  const codes = out.body.submissions.map((s) => s.user && s.user.client_code);
  assert.ok(codes.includes(CLIENT_CODE), "the client's submission must be listed");
  assert.ok(codes.includes(COACH_CODE), "the coach's own submission must be listed");
});

test("an admin caller gets the submissions list (200)", async () => {
  const out = await call(getAllIntakeSubmissions, asCaller(admin));
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.ok(Array.isArray(out.body.submissions), "submissions must be an array");
});

test("a client caller still gets 403", async () => {
  const out = await call(getAllIntakeSubmissions, asCaller(client));
  assert.equal(out.status, 403, JSON.stringify(out.body));
});

test("a caller with no DB role is refused (fail-closed)", async () => {
  // requireAuth only sets req.dbUser when the token carries an id;
  // a request with no DB user must never see the list.
  const out = await call(getAllIntakeSubmissions, { user: { id: coach.id, token_version: 1 } });
  assert.equal(out.status, 403, JSON.stringify(out.body));
});

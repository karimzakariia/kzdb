import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { submitCheckin, getClientCheckins } from "../src/api/controllers/checkin.controller.js";
import { User, CheckinSubmission } from "../src/api/models/index.js";
import "./db-teardown.js";

// Pre-launch item 3: an empty adherence field reached the database and the
// client saw a raw DB error. Adherence is now REQUIRED: the form marks it
// and validates before submit, the server answers a clear Arabic 400 for
// empty/invalid values, and no raw database error may surface anywhere in
// the check-in path.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CODE = "TEST_PRE3_ADH";
const PHONE = "01099000301";

function mockRes() {
  const out = { status: 200, body: null };
  const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; return res; } };
  return { res, out };
}

async function makeClient() {
  await User.destroy({ where: { client_code: CODE } }).catch(() => {});
  return User.create({
    client_code: CODE,
    phone_number: PHONE,
    full_name: "Prelaunch Item3",
    role: "CLIENT",
    subscription_package: "MAX",
  });
}

async function cleanup(user) {
  if (!user) return;
  await CheckinSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
  await user.destroy().catch(() => {});
}

const baseBody = (user, overrides = {}) => ({
  user_id: CODE,
  weight_kg: 80,
  workouts_completed: 4,
  workouts_scheduled: 4,
  biofeedback: { hunger_level: 3, energy_level: 3, sleep_quality: 3 },
  ...overrides,
});

for (const [label, value] of [
  ["missing", undefined],
  ["null", null],
  ["empty string", ""],
  ["blank string", "   "],
  ["non-numeric", "abc"],
  ["above 100", 101],
  ["below 0", -1],
  ["fractional", 85.5],
  ["boolean", true],
]) {
  test(`item3: submitCheckin rejects ${label} adherence with a clear Arabic 400 and writes nothing`, async () => {
    const user = await makeClient();
    try {
      const body = baseBody(user);
      if (value !== undefined) body.nutrition_adherence_percent = value;
      const r = mockRes();
      await submitCheckin({ user: { id: user.id, role: "CLIENT" }, body }, r.res);
      assert.equal(r.out.status, 400, JSON.stringify(r.out.body));
      assert.equal(r.out.body.code, "ADHERENCE_REQUIRED");
      assert.match(r.out.body.error, /الالتزام/);
      assert.doesNotMatch(r.out.body.error, /Sequelize|ER_|SQL|column|Cannot be null/i);
      assert.equal(await CheckinSubmission.count({ where: { user_id: user.id } }), 0);
    } finally {
      await cleanup(user);
    }
  });
}

test("item3: a stated adherence (0 and 100 included) is still accepted", async () => {
  const user = await makeClient();
  try {
    for (const [week, adherence] of [[1, 0], [2, 100]]) {
      const r = mockRes();
      await submitCheckin({
        user: { id: user.id, role: "CLIENT" },
        body: baseBody(user, { week_number: week, nutrition_adherence_percent: adherence }),
      }, r.res);
      assert.equal(r.out.status, 201, JSON.stringify(r.out.body));
    }
    const rows = await CheckinSubmission.findAll({ where: { user_id: user.id }, order: [["week_number", "ASC"]] });
    assert.deepEqual(rows.map((row) => row.nutrition_adherence_percent), [0, 100]);
  } finally {
    await cleanup(user);
  }
});

test("item3: a raw database error in the check-in path never reaches the client", async () => {
  const original = CheckinSubmission.findAll;
  const raw = new Error("SequelizeDatabaseError: ER_BAD_FIELD_ERROR Unknown column 'x' in 'field list' SELECT * FROM checkin_submissions");
  raw.name = "SequelizeDatabaseError";
  CheckinSubmission.findAll = async () => { throw raw; };
  try {
    const r = mockRes();
    await getClientCheckins(
      { user: { id: 999001, role: "COACH" }, dbUser: { role: "COACH" }, params: { userId: "999002" } },
      r.res,
    );
    // Either the handler resolves the client first (404) or it hits the DB
    // error — in no case may the raw message leak.
    assert.doesNotMatch(JSON.stringify(r.out.body), /Sequelize|ER_BAD_FIELD|SELECT|checkin_submissions/);
  } finally {
    CheckinSubmission.findAll = original;
  }
});

test("item3: submitCheckin itself answers a generic Arabic 500 when the DB blows up", async () => {
  const original = User.findOne;
  const raw = new Error("SequelizeConnectionError: ER_ACCESS_DENIED_ERROR Access denied for user 'root'@'localhost'");
  raw.name = "SequelizeConnectionError";
  User.findOne = async () => { throw raw; };
  try {
    const r = mockRes();
    await submitCheckin({
      user: { id: 999003, role: "CLIENT" },
      body: { user_id: CODE, weight_kg: 80, nutrition_adherence_percent: 90 },
    }, r.res);
    assert.equal(r.out.status, 500);
    assert.match(r.out.body.error, /[\u0600-\u06FF]/);
    assert.doesNotMatch(r.out.body.error, /Sequelize|ER_ACCESS|Access denied|root/);
  } finally {
    User.findOne = original;
  }
});

test("item3: no check-in handler returns a raw error.message to the client", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/api/controllers/checkin.controller.js"), "utf8");
  assert.doesNotMatch(src, /error:\s*(error|err|e|overrideError)\.message/);
});

test("item3: the weekly form marks adherence required and validates it before submit", () => {
  const src = fs.readFileSync(path.join(ROOT, "frontend/src/pages/WeeklyCheckinForm.jsx"), "utf8");
  const labelAt = src.indexOf("نسبة الالتزام بالدايت والماكروز");
  assert.ok(labelAt > -1);
  assert.match(src.slice(labelAt, labelAt + 300), /مطلوب/);
  // Pre-submit validation refuses an unchosen/invalid adherence.
  assert.match(src, /formData\.nutrition_adherence_percent == null/);
  assert.match(src, /يرجى إدخال نسبة الالتزام بالدايت/);
});

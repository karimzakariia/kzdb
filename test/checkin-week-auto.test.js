import test from "node:test";
import assert from "node:assert/strict";

import { submitCheckin } from "../src/api/controllers/checkin.controller.js";
import { User, CheckinSubmission } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

const CODE = "TEST_WEEK_AUTO_919";

function mockRes() {
  const out = { status: 200, body: null };
  const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; return res; } };
  return { res, out };
}

// The web form and the mobile app send no week_number: consecutive check-ins must land on consecutive weeks.
test("check-ins without week_number go to the next week instead of colliding with week 1", async () => {
  let user = await User.findOne({ where: { client_code: CODE } });
  if (user) { await CheckinSubmission.destroy({ where: { user_id: user.id } }); await user.destroy(); }
  user = await User.create({ client_code: CODE, phone_number: "01099000919", full_name: "Weeks", role: "CLIENT" });
  try {
    const weeks = [];
    for (const weight of [90, 89.4]) {
      const r = mockRes();
      await submitCheckin({ user: { id: user.id, role: "CLIENT" }, body: { user_id: CODE, weight_kg: weight, nutrition_adherence_percent: 90 } }, r.res);
      assert.equal(r.out.status, 201, JSON.stringify(r.out.body));
      weeks.push(r.out.body.checkin.week_number);
    }
    assert.deepEqual(weeks, [1, 2]);

    // B29-P2 (Karim's decision 2026-11-12): an explicit week that already
    // exists is a duplicate ONLY once it is approved. While it is still
    // PENDING_REVIEW the same submission is an edit/resubmit of that row.
    const explicit = mockRes();
    await submitCheckin({ user: { id: user.id, role: "CLIENT" }, body: { user_id: CODE, week_number: 2, weight_kg: 89, nutrition_adherence_percent: 90 } }, explicit.res);
    assert.equal(explicit.out.status, 201, "an explicit resubmit of a still-pending week is an edit, not a duplicate");
    assert.equal(explicit.out.body.resubmitted, true);
    assert.equal(explicit.out.body.checkin.week_number, 2);
    assert.equal(explicit.out.body.checkin.average_weight_kg, 89);
    const stillOneRow = await CheckinSubmission.count({ where: { user_id: user.id } });
    assert.equal(stillOneRow, 2, "resubmit must not create a second row for the week");

    // Once the coach approves it, the same explicit week is locked.
    await CheckinSubmission.update({ status: "APPROVED" }, { where: { user_id: user.id, week_number: 2 } });
    const locked = mockRes();
    await submitCheckin({ user: { id: user.id, role: "CLIENT" }, body: { user_id: CODE, week_number: 2, weight_kg: 88.5, nutrition_adherence_percent: 90 } }, locked.res);
    assert.equal(locked.out.status, 409, "an explicit week that is already approved is still a duplicate");
    assert.equal(locked.out.body.code, "CHECKIN_ALREADY_APPROVED");
  } finally {
    await CheckinSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
    await user.destroy().catch(() => {});
    await sequelize.close().catch(() => {});
  }
});

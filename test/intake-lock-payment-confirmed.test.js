import test from "node:test";
import assert from "node:assert/strict";

import { getClientIntakeDraft, saveDraftIntake } from "../src/api/controllers/intake.controller.js";
import { User, IntakeSubmission } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

const CODE = "TEST_STEP2_LOCK";
const PHONE = "01099002222";
const answers = (weight) => ({
  health_data_consent: { accepted: true, version: "PDPL-2026-09", accepted_at: "2026-09-01T10:00:00.000Z" },
  form_version: 2, gender: "male", age: "34", height_cm: "176", weight_kg: weight,
});

function mockRes() {
  const out = { status: 200, body: null };
  const res = { status(code) { out.status = code; return res; }, json(body) { out.body = body; return res; } };
  return { res, out };
}

async function cleanup() {
  const user = await User.findOne({ where: { client_code: CODE } });
  if (!user) return;
  await IntakeSubmission.destroy({ where: { user_id: user.id } });
  await user.destroy();
}

test("every submitted status locks the draft, PAYMENT_CONFIRMED included", async (t) => {
  t.after(() => sequelize.close().catch(() => {}));
  await cleanup();
  const user = await User.create({ client_code: CODE, phone_number: PHONE, full_name: "Step 2 Lock", role: "CLIENT" });
  const submission = await IntakeSubmission.create({ user_id: user.id, answers: { answers: answers("80") }, status: "IN_PROGRESS" });
  const read = async () => {
    const { res, out } = mockRes();
    await getClientIntakeDraft({ query: { client_code: CODE, phone_number: PHONE }, headers: {} }, res);
    return out.body;
  };

  try {
    assert.equal(Boolean((await read()).isSubmitted), false);
    for (const status of ["PENDING_COACH_REVIEW", "PAYMENT_CONFIRMED", "DRAFT_GENERATED", "APPROVED"]) {
      await submission.update({ status });
      assert.equal((await read()).isSubmitted, true, status);

      const { res, out } = mockRes();
      await saveDraftIntake({ body: { client_code: CODE, phone_number: PHONE, answers: answers("99") }, headers: {} }, res);
      assert.equal(out.body.isLocked, true, status);
      await submission.reload();
      const stored = typeof submission.answers === "string" ? JSON.parse(submission.answers) : submission.answers;
      assert.equal(stored.answers.weight_kg, "80", `${status}: auto-save must not overwrite`);
      assert.equal(submission.status, status);
    }
  } finally {
    await cleanup();
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { saveDraftIntake, submitPublicIntake, getClientIntakeDraft } from "../src/api/controllers/intake.controller.js";
import { User, IntakeSubmission } from "../src/api/models/index.js";
import "./db-teardown.js";

// Pre-launch item 5: the public intake form, opened without a client code
// while a coach session was active, came up filled with / linked to the
// coach identity. The form must never be filled from, or bound to, a
// staff identity: not via stored browser keys, and not via the public
// intake endpoints accepting a staff code or staff phone.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const COACH_CODE = "COACH-PRE5";
const COACH_PHONE = "01099000501";

function mockRes() {
  const out = { status: 200, body: null };
  const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; return res; } };
  return { res, out };
}

const answers = () => ({
  health_data_consent: { accepted: true, version: "PDPL-2026-09", accepted_at: "2026-09-01T10:00:00.000Z" },
  gender: "male", age: "28", height_cm: "178", weight_kg: "92",
  primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE",
  dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: ["none"] },
  injuries_map: { has_injuries: false, selected_areas: ["none"] },
  strict_allergies: ["none"],
  meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
  training_environment: "commercial_gym",
  training_logistics: { days_per_week: 3, experience_level: "intermediate" },
  recent_training: "ACTIVE",
});

async function makeCoach() {
  const existing = await User.findAll({ where: { phone_number: COACH_PHONE } }).catch(() => []);
  for (const u of existing) {
    await IntakeSubmission.destroy({ where: { user_id: u.id } }).catch(() => {});
    await u.destroy().catch(() => {});
  }
  await User.destroy({ where: { client_code: COACH_CODE } }).catch(() => {});
  return User.create({
    client_code: COACH_CODE,
    phone_number: COACH_PHONE,
    full_name: "Prelaunch Coach Five",
    email: "pre5-coach@example.com",
    role: "COACH",
    subscription_package: "MAX",
  });
}

async function cleanupCoach(coach) {
  const all = await User.findAll({ where: { phone_number: COACH_PHONE } }).catch(() => []);
  for (const u of all) {
    await IntakeSubmission.destroy({ where: { user_id: u.id } }).catch(() => {});
    await u.destroy().catch(() => {});
  }
  if (coach) await coach.destroy().catch(() => {});
}

for (const [label, handler] of [["save-draft", saveDraftIntake], ["submit", submitPublicIntake]]) {
  test(`item5: public intake ${label} with the coach code+phone is refused and creates/links nothing`, async () => {
    const coach = await makeCoach();
    try {
      const r = mockRes();
      await handler({ headers: {}, body: { client_code: COACH_CODE, phone_number: COACH_PHONE, answers: answers() } }, r.res);
      assert.equal(r.out.status, 403, `expected a clean refusal, got ${r.out.status}: ${JSON.stringify(r.out.body)}`);
      assert.doesNotMatch(JSON.stringify(r.out.body), /Prelaunch Coach Five|Sequelize|Validation|unique|details/);
      // No duplicate CLIENT row carrying the coach phone, no submission
      // bound to the coach (or to anyone with the coach phone).
      const withPhone = await User.findAll({ where: { phone_number: COACH_PHONE } });
      assert.deepEqual(withPhone.map((u) => u.id), [coach.id]);
      assert.equal(await IntakeSubmission.count({ where: { user_id: coach.id } }), 0);
    } finally {
      await cleanupCoach(coach);
    }
  });

  test(`item5: public intake ${label} with only the coach phone (no code) is refused too`, async () => {
    const coach = await makeCoach();
    try {
      const r = mockRes();
      await handler({ headers: {}, body: { phone_number: COACH_PHONE, answers: answers() } }, r.res);
      assert.equal(r.out.status, 403, `expected a clean refusal, got ${r.out.status}: ${JSON.stringify(r.out.body)}`);
      assert.doesNotMatch(JSON.stringify(r.out.body), /Sequelize|Validation|unique|details/);
      const withPhone = await User.findAll({ where: { phone_number: COACH_PHONE } });
      assert.deepEqual(withPhone.map((u) => u.id), [coach.id]);
      assert.equal(await IntakeSubmission.count({ where: { user_id: coach.id } }), 0);
    } finally {
      await cleanupCoach(coach);
    }
  });
}

test("item5: client-draft lookup never returns the coach identity", async () => {
  const coach = await makeCoach();
  try {
    const r = mockRes();
    await getClientIntakeDraft(
      { headers: {}, query: { client_code: COACH_CODE, phone_number: COACH_PHONE } },
      r.res,
    );
    assert.equal(r.out.body.user, null);
    assert.equal(r.out.body.submission, null);
  } finally {
    await cleanupCoach(coach);
  }
});

test("item5: the intake form ignores a stored staff identity when no client code is given", () => {
  const src = fs.readFileSync(path.join(ROOT, "frontend/src/pages/FullIntakeForm.jsx"), "utf8");
  // It must recognise an active staff session and refuse to adopt the
  // stored client code/phone when they belong to that staff identity.
  assert.match(src, /z_coach_user/);
  assert.match(src, /ADMIN|COACH/);
  // No invented identity fallback: a form without a code must not submit
  // as code '1' / phone '01000000000'.
  assert.doesNotMatch(src, /\|\|\s*'1'/);
  assert.doesNotMatch(src, /01000000000/);
});

test("item5: the client login probe never persists an unverified code/phone as the client identity", () => {
  const src = fs.readFileSync(path.join(ROOT, "frontend/src/pages/ClientLogin.jsx"), "utf8");
  const probeStart = src.indexOf("const handlePhoneCodeSubmit");
  const probeEnd = src.indexOf("const handleSetPassword", probeStart);
  assert.ok(probeStart > -1 && probeEnd > probeStart);
  const probe = src.slice(probeStart, probeEnd);
  // Writing kz_client_code before the server verifies the pair is how the
  // coach code leaked into the intake form's identity.
  assert.doesNotMatch(probe, /setItem\('kz_client_code'/);
  assert.doesNotMatch(probe, /setItem\('z_client_code'/);
});

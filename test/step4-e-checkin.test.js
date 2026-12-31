// Step 4, group E: the weekly check-in on the server (T3-10, T3-12, T3-13, T3-14).
import test from "node:test";
import assert from "node:assert/strict";

import { submitCheckin } from "../src/api/controllers/checkin.controller.js";
import { evaluateClientCheckinSchedule } from "../src/api/services/checkinScheduleService.js";
import { notifyCheckinReviewed } from "../src/api/services/notification.service.js";
import { User, Program, CheckinSubmission, Notification } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

const CODE = "S4E_CHECKIN";
const DAY = 24 * 60 * 60 * 1000;

async function cleanup() {
  const user = await User.findOne({ where: { client_code: CODE } });
  if (!user) return;
  await CheckinSubmission.destroy({ where: { user_id: user.id } });
  await Program.destroy({ where: { user_id: user.id } });
  await user.destroy();
}

async function setup(daysActive = 8) {
  await cleanup();
  const user = await User.create({ client_code: CODE, phone_number: "01099000941", full_name: "S4E", role: "CLIENT", subscription_package: "MAX" });
  await Program.create({ user_id: user.id, status: "ACTIVE", program_data: { cycle_started_at: new Date(Date.now() - daysActive * DAY).toISOString() } });
  return user;
}

async function submit(user, body) {
  const out = { status: 200, body: null };
  const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; return res; } };
  await submitCheckin({ user: { id: user.id, role: "CLIENT" }, headers: {}, body: { user_id: CODE, ...body } }, res);
  assert.equal(out.status, 201, JSON.stringify(out.body));
  return CheckinSubmission.findOne({ where: { user_id: user.id } });
}

const base = { weight_kg: 80.4, nutrition_adherence_percent: 90, workouts_completed: 3 };

test.after(async () => {
  await cleanup();
  await Notification.destroy({ where: { client_code: CODE } }).catch(() => {});
  await sequelize.close().catch(() => {});
});

test("T3-10: the web form's answers to the safety questions are no longer read as unanswered", async () => {
  const user = await setup();
  const web = {
    ...base, exertional_chest_pain: false, syncope: false, biofeedback_scale: 10,
    biofeedback: { energy_level: 8, sleep_quality: 8, hunger_level: 4 },
  };
  // What the form sent before: no dizziness answer.
  let row = await submit(user, web);
  assert.equal(row.analysis_output.safety_without_answer, true);
  assert.ok(row.analysis_output.triage.reasons.some((r) => JSON.stringify(r).includes("SAFETY_WITHOUT_ANSWER")));

  await CheckinSubmission.destroy({ where: { user_id: user.id } });
  row = await submit(user, { ...web, concerning_dizziness: false });
  assert.equal(row.analysis_output.safety_without_answer, false);
  assert.ok(!JSON.stringify(row.analysis_output.triage).includes("SAFETY_WITHOUT_ANSWER"));

  await CheckinSubmission.destroy({ where: { user_id: user.id } });
  row = await submit(user, { ...web, syncope: true, concerning_dizziness: true });
  assert.equal(row.analysis_status, "CRITICAL_CARDIAC_FLAG");

  // A client that sends no safety answer at all (mobile) is unchanged: still not a "no".
  await CheckinSubmission.destroy({ where: { user_id: user.id } });
  row = await submit(user, base);
  assert.equal(row.analysis_output.safety_without_answer, true);
});

test("T3-13: resending keeps what was not sent and empties what was sent empty", async () => {
  const user = await setup();
  await submit(user, {
    ...base, waist_circumference_cm: 85, client_notes: "رسالة", biofeedback_scale: 10,
    biofeedback: { energy_level: 8, sleep_quality: 7, hunger_level: 9 },
    average_daily_steps: 6000, average_daily_calories: 2100,
    pain_reports: [{ area: "KNEE", pain_level: 5 }],
    lifestyle_variance: "TRAVEL_AWAY", next_week_travel: true, next_week_notes: "امتحانات",
  });
  let row = await submit(user, { weight_kg: 80, nutrition_adherence_percent: 80 });
  assert.equal(row.waist_circumference_cm, 85);
  assert.equal(row.workouts_completed, 3);
  assert.equal(row.lifestyle_variance, "TRAVEL_AWAY");
  assert.equal(row.next_week_travel, true);
  assert.equal(row.next_week_notes, "امتحانات");
  assert.equal(row.pain_reports.length, 1);
  assert.equal(row.analysis_status, "INJURY_FLAGGED");
  assert.equal(row.analysis_output.reported_intake_kcal, 2100);
  assert.equal(row.biofeedback.client_notes, "رسالة");
  assert.equal(row.biofeedback.average_daily_steps, 6000);
  assert.deepEqual(
    [row.biofeedback.energy_level, row.biofeedback.energy_10, row.biofeedback.hunger_level, row.biofeedback.hunger_10],
    [4, 8, 5, 9],
  );

  row = await submit(user, { ...base, waist_circumference_cm: null, client_notes: "", next_week_notes: "" });
  assert.equal(row.waist_circumference_cm, null);
  assert.equal(row.biofeedback.client_notes, undefined);
  assert.equal(row.next_week_notes, "");
});

test("T3-14: nothing the client did not answer is stored as an answer", async () => {
  const user = await setup();
  const row = await submit(user, base);
  for (const key of ["stress_level", "sleep_hours", "energy_level", "sleep_quality", "hunger_level"]) {
    assert.equal(row.biofeedback[key], undefined, key);
  }
  assert.equal(row.sleep_stress_composite, null);
  assert.equal(row.next_week_gym_available, null);
});

test("T3-12: the first open window does not count down a 72 hour grace period from before the due date", async () => {
  const user = await setup(0);
  const schedule = await evaluateClientCheckinSchedule(user.id);
  assert.equal(schedule.code, "CHECKIN_WINDOW_OPEN");
  assert.ok(!schedule.message_ar.includes("متبقي"), schedule.message_ar);
  assert.ok(schedule.message_ar.includes(schedule.scheduled_due_date));
});

test("review notification: claims a change only when the plan changed; no false ellipsis", async () => {
  const only = await notifyCheckinReviewed(CODE, "ممتاز");
  assert.ok(!only.notification.body.includes("التعديلات"));
  assert.ok(!only.notification.body.includes("برنامجك"));
  assert.ok(only.notification.body.endsWith("ممتاز"));
  const adapted = await notifyCheckinReviewed(CODE, "س".repeat(120), { programAdapted: true });
  assert.ok(adapted.notification.body.includes("برنامجك"));
  assert.ok(adapted.notification.body.endsWith("..."));
});

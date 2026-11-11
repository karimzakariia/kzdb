// B25-C11 — the weekly training table must show exactly the plan's
// training days (3) and 4 rest days; a day's session must be THE session
// scheduled on that weekday, never a modulo repeat; and the scheduled
// count must read 3 in every view (plan tab, PDF, review page).
//
// Fail-first: every behavioral test below FAILS on the 2e70914 base and
// passes after the fix. The live re-test saw 7 training days with no rest
// day at all (Sat day 1 .. Fri day 7), although the profile says
// "3 حصص أسبوعية" — the tab mapped the 7 day buttons onto 3 sessions by
// modulo and showed a session on every day.
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { submitCheckin } from "../src/api/controllers/checkin.controller.js";
import { User, Program, CheckinSubmission, IntakeSubmission } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";
import {
  completeIntake,
  ASSESSMENT_CONTEXT,
} from "./fixtures/complete-intake.js";
import {
  resolveSessionDayInfo,
} from "../frontend/src/pages/ClientInteractiveApp/utils/sessionDayInfo.js";

const evaluationContext = Object.freeze({
  system_time: new Date(ASSESSMENT_CONTEXT.assessmentDate).toISOString(),
  assessmentDate: ASSESSMENT_CONTEXT.assessmentDate,
});

const nutritionFoodCatalog = JSON.parse(
  fs.readFileSync(new URL("../data/catalogs/core-global-food-batch-v1.json", import.meta.url), "utf8"),
);

// Client day buttons run Saturday-first: 1 Sat, 2 Sun, 3 Mon, 4 Tue,
// 5 Wed, 6 Thu, 7 Fri.
const FIXED_SESSIONS = [
  { sequence: 1, session_code: "FULL_BODY_A", scheduled_day: "MONDAY" },
  { sequence: 2, session_code: "FULL_BODY_B", scheduled_day: "WEDNESDAY" },
  { sequence: 3, session_code: "FULL_BODY_C", scheduled_day: "FRIDAY" },
];
const FIXED_REST_DAYS = ["TUESDAY", "THURSDAY", "SATURDAY", "SUNDAY"];

function weekTotals(sessions, restDays) {
  let training = 0;
  let rest = 0;
  for (let day = 1; day <= 7; day++) {
    const info = resolveSessionDayInfo({ sessions, restDays, selectedDay: day });
    if (info.isRestDay) rest++;
    else training++;
  }
  return { training, rest };
}

test("B25-C11: a training day shows THE session scheduled on that weekday, never a modulo repeat", () => {
  const monday = resolveSessionDayInfo({ sessions: FIXED_SESSIONS, restDays: FIXED_REST_DAYS, selectedDay: 3 });
  assert.equal(monday.isRestDay, false, "Monday is a training day");
  assert.equal(monday.sessionIndex, 0, "Monday shows session 1 (scheduled on Monday)");
  assert.equal(monday.isRepeat, false, "Monday is a real training day, not a repeat");
  assert.equal(monday.sessionCount, 3);

  const wednesday = resolveSessionDayInfo({ sessions: FIXED_SESSIONS, restDays: FIXED_REST_DAYS, selectedDay: 5 });
  assert.equal(wednesday.isRestDay, false, "Wednesday is a training day");
  assert.equal(wednesday.sessionIndex, 1, "Wednesday shows session 2 (scheduled on Wednesday)");
  assert.equal(wednesday.isRepeat, false);

  const friday = resolveSessionDayInfo({ sessions: FIXED_SESSIONS, restDays: FIXED_REST_DAYS, selectedDay: 7 });
  assert.equal(friday.isRestDay, false, "Friday is a training day");
  assert.equal(friday.sessionIndex, 2, "Friday shows session 3 (scheduled on Friday)");
  assert.equal(friday.isRepeat, false, "Friday is a real training day, never a repeat of session 1");

  for (const day of [1, 2, 4, 6]) {
    const info = resolveSessionDayInfo({ sessions: FIXED_SESSIONS, restDays: FIXED_REST_DAYS, selectedDay: day });
    assert.equal(info.isRestDay, true, `client day ${day} is a rest day`);
    assert.equal(info.sessionIndex, null, `no session is shown on rest day ${day}`);
    assert.equal(info.sessionCount, 3, "the session count stays 3 on every day");
  }

  assert.deepEqual(
    weekTotals(FIXED_SESSIONS, FIXED_REST_DAYS),
    { training: 3, rest: 4 },
    "the week shows exactly 3 training days and 4 rest days",
  );
});

test("B25-C11: when rest_days is missing, the week is derived from the sessions' own scheduled days (stored pre-B23-26 plan)", () => {
  // The live defect: a stored plan without rest_days showed a session on
  // all 7 days. The sessions still carry their weekdays, so the week is
  // the complement of the scheduled days — derived, never invented.
  const saturday = resolveSessionDayInfo({ sessions: FIXED_SESSIONS, restDays: null, selectedDay: 1 });
  assert.equal(saturday.isRestDay, true, "Saturday is a rest day even without a stored rest_days field");
  assert.equal(saturday.sessionIndex, null, "no session is shown on a rest day");

  const monday = resolveSessionDayInfo({ sessions: FIXED_SESSIONS, restDays: null, selectedDay: 3 });
  assert.equal(monday.isRestDay, false);
  assert.equal(monday.sessionIndex, 0, "Monday still shows session 1");

  const friday = resolveSessionDayInfo({ sessions: FIXED_SESSIONS, restDays: null, selectedDay: 7 });
  assert.equal(friday.isRestDay, false);
  assert.equal(friday.sessionIndex, 2, "Friday still shows session 3, not a repeat");

  assert.deepEqual(
    weekTotals(FIXED_SESSIONS, null),
    { training: 3, rest: 4 },
    "a plan without rest_days still shows 3 training days and 4 rest days",
  );
});

test("B25-C11: end to end — the fixture master program shows 3 training days and 4 rest days with matching sessions", () => {
  const program = buildMasterEngineV2({
    intake: completeIntake(),
    evaluationContext,
    nutritionFoodCatalog,
  });
  const week1 = program.training_program.weeks[0];
  assert.equal(week1.sessions.length, 3, "the fixture client trains 3 days a week");
  const totals = weekTotals(week1.sessions, program.training_program.rest_days);
  assert.deepEqual(totals, { training: 3, rest: 4 });

  const monday = resolveSessionDayInfo({ sessions: week1.sessions, restDays: program.training_program.rest_days, selectedDay: 3 });
  assert.equal(monday.sessionIndex, 0, "Monday shows the session scheduled on Monday");
  const friday = resolveSessionDayInfo({ sessions: week1.sessions, restDays: program.training_program.rest_days, selectedDay: 7 });
  assert.equal(friday.sessionIndex, 2, "Friday shows the session scheduled on Friday");
  assert.equal(friday.isRepeat, false);
});

test("B25-C11: sequence mode keeps the honest modulo map — no rest day is invented", () => {
  const sequenceSessions = [
    { sequence: 1, session_code: "FULL_BODY_A", scheduled_day: null },
    { sequence: 2, session_code: "FULL_BODY_B", scheduled_day: null },
    { sequence: 3, session_code: "FULL_BODY_C", scheduled_day: null },
  ];
  const day1 = resolveSessionDayInfo({ sessions: sequenceSessions, restDays: null, selectedDay: 1 });
  assert.equal(day1.isRestDay, false, "an unknown pattern never invents a rest day");
  assert.equal(day1.sessionIndex, 0);
  const day4 = resolveSessionDayInfo({ sessions: sequenceSessions, restDays: null, selectedDay: 4 });
  assert.equal(day4.sessionIndex, 0, "days past the split still repeat a session in sequence mode");
  assert.equal(day4.isRepeat, true);
});

test("B25-C11: deriveRestDays returns the stored field, else the complement of the scheduled days, else null", async () => {
  const { deriveRestDays } = await import(
    "../frontend/src/pages/ClientInteractiveApp/utils/sessionDayInfo.js"
  );
  assert.equal(typeof deriveRestDays, "function", "the shared derivation helper must exist");

  assert.deepEqual(
    deriveRestDays({ sessions: FIXED_SESSIONS, restDays: FIXED_REST_DAYS }),
    FIXED_REST_DAYS,
    "a stored rest_days field is returned as-is",
  );
  assert.deepEqual(
    deriveRestDays({ sessions: FIXED_SESSIONS, restDays: null }),
    FIXED_REST_DAYS,
    "a missing rest_days is derived as the complement of the scheduled days, Monday-first",
  );
  assert.equal(
    deriveRestDays({
      sessions: FIXED_SESSIONS.map((s) => ({ ...s, scheduled_day: null })),
      restDays: null,
    }),
    null,
    "no weekday pattern at all means null, never an invented rest day",
  );
});

// --- Review page: the scheduled count comes from the plan, not the hardcoded 4 ---

const CODE = "TEST_C11_WEEK_909";

function mockRes() {
  const out = { status: 200, body: null };
  const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; return res; } };
  return { res, out };
}

const liveReq = (user, body) => ({ user, headers: {}, body });

function createThreeDayPlan() {
  return JSON.parse(JSON.stringify(buildMasterEngineV2({
    intake: {
      gender: "male", age: "28", height_cm: "178", weight_kg: "92",
      circumferences: { neck_cm: "42", waist_cm: "100", hips_cm: "104" },
      primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE", dangerous_symptoms: ["NONE"],
      medical_conditions: { has_conditions: false, selected: ["none"] }, injuries_map: { has_injuries: false, selected_areas: ["none"] },
      religion: "MUSLIM", strict_allergies: ["none"], meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
      training_environment: "commercial_gym", training_logistics: { days_per_week: 3, experience_level: "intermediate" }, recent_training: "ACTIVE",
    },
    evaluationContext: { system_time: "2026-10-01T08:00:00.000Z", assessmentDate: "2026-10-01" },
    nutritionFoodCatalog,
    options: {},
  })));
}

async function cleanup(code) {
  const user = await User.findOne({ where: { client_code: code } });
  if (!user) return;
  await CheckinSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
  await Program.destroy({ where: { user_id: user.id } }).catch(() => {});
  await IntakeSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
  await user.destroy().catch(() => {});
}

test.after(async () => {
  await sequelize.close().catch(() => {});
});

test("B25-C11: a check-in that omits workouts_scheduled stores the plan's own weekly session count (3), not the hardcoded 4", async () => {
  await cleanup(CODE);
  const user = await User.create({ client_code: CODE, phone_number: "01099000909", full_name: "C11 Test", role: "CLIENT", subscription_package: "MAX" });
  try {
    const activation = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    const planData = createThreeDayPlan();
    assert.equal(
      planData.training_program.weeks[0].sessions.length,
      3,
      "the test plan itself must schedule 3 sessions a week",
    );
    planData.cycle_started_at = activation.toISOString();
    await Program.create({ user_id: user.id, status: "ACTIVE", program_data: planData });

    const week1At = new Date(activation.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const r = mockRes();
    // The client form never sends workouts_scheduled — only completed.
    await submitCheckin(liveReq({ id: user.id, role: "CLIENT" }, {
      user_id: CODE, weight_kg: 91.5, nutrition_adherence_percent: 90,
      workouts_completed: 3,
      exertional_chest_pain: false, syncope: false, concerning_dizziness: false,
      biofeedback: { hunger_level: 2, energy_level: 4, sleep_quality: 4, sleep_hours: 7, stress_level: 2 },
      submission_time: week1At,
    }), r.res);
    assert.equal(r.out.status, 201, JSON.stringify(r.out.body));

    const stored = await CheckinSubmission.findByPk(r.out.body.checkin.id);
    assert.equal(
      stored.workouts_scheduled,
      3,
      "the review page reads workouts_scheduled — a 3-session plan must store 3, not the old default 4",
    );
  } finally {
    await cleanup(CODE);
  }
});

import test from "node:test";
import assert from "node:assert/strict";

import { getActiveProgramByUserId } from "../src/api/controllers/program.controller.js";
import { User, Program, IntakeSubmission } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

/**
 * B7-1 (#10): the display reader rebuilt the cardio card from intake
 * answers and never served the engine's weekly sessions (modality,
 * duration, day, gated heart-rate target). The card must now carry
 * `sessions` = the engine's enriched weekly_schedule.sessions, with one
 * serve-time transform (Q48): a session whose zones were computed on an
 * estimated age has its BPM numbers nulled instead of being served raw.
 */

const CODE = "TEST_B7_CARDIO_992";
let client; let original;
test.before(async () => {
  const u = await User.findOne({ where: { client_code: CODE } });
  if (u) { await Program.destroy({ where: { user_id: u.id } }); await u.destroy(); }
  client = await User.create({ client_code: CODE, phone_number: "01099000992", full_name: "Cardio B7", role: "CLIENT", plan_approval_status: "APPROVED" });
  original = IntakeSubmission.findOne;
});
test.after(async () => {
  IntakeSubmission.findOne = original;
  await Program.destroy({ where: { user_id: client.id } }).catch(() => {});
  await client?.destroy().catch(() => {});
  await sequelize.close().catch(() => {});
});

async function viewFor(answers, programData) {
  await Program.destroy({ where: { user_id: client.id } });
  await Program.create({ user_id: client.id, status: "ACTIVE", program_data: programData });
  IntakeSubmission.findOne = async () => ({ answers: { answers } });
  const out = {};
  await getActiveProgramByUserId({ user: { id: client.id }, params: { user_id: CODE } }, { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } });
  assert.equal(out.status, 200, JSON.stringify(out.body).slice(0, 300));
  return out.body.client_view.cardio;
}

const BASE_ANSWERS = {
  weight_kg: "80", height_cm: "175", age: "35",
  training_environment: "commercial_gym", religion: "OTHER",
};

// Engine-enriched sessions as the master engine stores them: HIIT->LISS
// overlay and LOW cap already applied at generation; the heart-rate target
// carries the confirmed-age Zone 2 numbers.
const NORMAL_SESSIONS = [
  {
    modality_type: "LISS",
    intensity: "LOW",
    duration_minutes: 30,
    scheduled_day: "MONDAY",
    heart_rate_target: {
      estimated_hr_max: 185,
      zone: "ZONE_2",
      target_range_bpm: "120 - 140 BPM",
      target_low_bpm: 120,
      target_high_bpm: 140,
      is_age_estimated: false,
      age_source: "CLIENT_PROVIDED",
      talk_test_only: false,
      guidance_ar: "معدل نبضات القلب المستهدف أثناء جلسة الكارديو: بين 120 و 140 نبضة/دقيقة لحرق الدهون بكفاءة.",
    },
    clinical_guidance_ar: null,
  },
  {
    modality_type: "LISS",
    intensity: "LOW",
    duration_minutes: 25,
    scheduled_day: "THURSDAY",
    heart_rate_target: {
      estimated_hr_max: 185,
      zone: "ZONE_2",
      target_range_bpm: "120 - 140 BPM",
      target_low_bpm: 120,
      target_high_bpm: 140,
      is_age_estimated: false,
      age_source: "CLIENT_PROVIDED",
      talk_test_only: false,
      guidance_ar: "معدل نبضات القلب المستهدف أثناء جلسة الكارديو: بين 120 و 140 نبضة/دقيقة لحرق الدهون بكفاءة.",
    },
    clinical_guidance_ar: null,
  },
];

const PROGRESSION = [
  { week: 1, duration_minutes: 24, sessions_per_week: 2 },
  { week: 2, duration_minutes: 27, sessions_per_week: 2 },
  { week: 3, duration_minutes: 30, sessions_per_week: 2 },
];
const WEEKLY_LOAD = {
  cardio_sessions: 2, cardio_minutes_total: 55, training_sessions: 3,
  training_days: 3, days_with_both: 1, cardio_minutes_on_training_days: 30,
};

function programWithSessions(sessions, extra = {}) {
  return {
    cardio_program: {
      plan_specification: { strategy: "CARDIO_SESSIONS" },
      prescription: { daily_step_target: 8000 },
      weekly_schedule: { sessions, progression: PROGRESSION, weekly_load: WEEKLY_LOAD, ...extra },
    },
  };
}

test("a normal client sees the engine sessions on the card, byte-equal to the stored sessions", async () => {
  const cardio = await viewFor(BASE_ANSWERS, programWithSessions(NORMAL_SESSIONS));
  assert.deepEqual(cardio.sessions, NORMAL_SESSIONS, "sessions must be the engine's enriched sessions, unchanged");
  // Every existing recomputed / pass-through field stays untouched.
  assert.deepEqual(cardio.progression, PROGRESSION);
  assert.deepEqual(cardio.weekly_load, WEEKLY_LOAD);
  assert.equal(cardio.daily_steps_target, 8000);
  assert.equal(cardio.heart_rate_zones_held_for_review, undefined);
});

test("a beta-blocker client gets the sessions with null BPMs and talk-test-only, as the engine stored them", async () => {
  // Engine enrichment for a beta-blocker client: BPMs already nulled at
  // generation, talk_test_only true, confirmed age.
  const betaSessions = NORMAL_SESSIONS.map((s) => ({
    ...s,
    heart_rate_target: {
      estimated_hr_max: null,
      zone: "ZONE_2",
      target_range_bpm: null,
      target_low_bpm: null,
      target_high_bpm: null,
      is_age_estimated: false,
      age_source: "CLIENT_PROVIDED",
      talk_test_only: true,
      guidance_ar: "إرشاد اختبار الكلام فقط: أدوية حاصرات بيتا بتغيّر نبض القلب، فأرقام النبض مش موثوقة — اعتمد على قدرتك على الكلام بجمل كاملة أثناء الكارديو.",
    },
  }));
  const cardio = await viewFor(
    { ...BASE_ANSWERS, current_meds_supplements_list: ["Metoprolol 50mg"] },
    programWithSessions(betaSessions),
  );
  assert.equal(cardio.sessions.length, 2);
  for (const session of cardio.sessions) {
    assert.equal(session.heart_rate_target.target_range_bpm, null);
    assert.equal(session.heart_rate_target.target_low_bpm, null);
    assert.equal(session.heart_rate_target.target_high_bpm, null);
    assert.equal(session.heart_rate_target.estimated_hr_max, null);
    assert.equal(session.heart_rate_target.talk_test_only, true);
    assert.match(session.heart_rate_target.guidance_ar, /حاصرات بيتا/);
  }
  assert.equal(cardio.sessions[0].modality_type, "LISS");
  assert.equal(cardio.sessions[0].duration_minutes, 30);
  assert.equal(cardio.sessions[0].scheduled_day, "MONDAY");
});

test("an age-estimated client gets the sessions with null BPMs and the card-level hold flag set", async () => {
  // Non-beta-blocker sessions whose zones were computed on an estimated
  // age still carry the estimated BPM numbers (including inside the
  // guidance text) — serving them raw would leak guessed numbers (Q48).
  const estimatedSessions = NORMAL_SESSIONS.map((s) => ({
    ...s,
    heart_rate_target: {
      ...s.heart_rate_target,
      is_age_estimated: true,
      age_source: "ESTIMATED",
      guidance_ar: "معدل نبضات القلب المستهدف تقريبي (بين 120 و 140 نبضة/دقيقة) لعدم تحديد العمر بدقة.",
    },
  }));
  const { age: _age, ...noAgeAnswers } = BASE_ANSWERS;
  const cardio = await viewFor(noAgeAnswers, programWithSessions(estimatedSessions));
  assert.equal(cardio.sessions.length, 2);
  for (let i = 0; i < cardio.sessions.length; i++) {
    const session = cardio.sessions[i];
    assert.equal(session.heart_rate_target.target_range_bpm, null);
    assert.equal(session.heart_rate_target.target_low_bpm, null);
    assert.equal(session.heart_rate_target.target_high_bpm, null);
    assert.equal(session.heart_rate_target.estimated_hr_max, null);
    assert.equal(session.heart_rate_target.talk_test_only, true);
    // No estimated BPM number may leak through the guidance text either.
    assert.doesNotMatch(session.heart_rate_target.guidance_ar, /\d/);
    // Identity fields survive the nulling.
    assert.equal(session.heart_rate_target.zone, "ZONE_2");
    assert.equal(session.heart_rate_target.is_age_estimated, true);
    assert.equal(session.heart_rate_target.age_source, "ESTIMATED");
    assert.equal(session.modality_type, NORMAL_SESSIONS[i].modality_type);
    assert.equal(session.duration_minutes, NORMAL_SESSIONS[i].duration_minutes);
    assert.equal(session.scheduled_day, NORMAL_SESSIONS[i].scheduled_day);
  }
  assert.equal(cardio.heart_rate_zones_held_for_review, true);
  assert.equal(typeof cardio.zones_hold_notice_ar, "string");
});

test("a STEPS_ONLY client keeps the walking card with no invented sessions", async () => {
  const cardio = await viewFor(
    { weight_kg: "80", height_cm: "175", training_environment: "commercial_gym", religion: "OTHER" },
    { cardio_program: { plan_specification: { strategy: "STEPS_ONLY" } } },
  );
  assert.equal(cardio.type, "RECOVERY_WALK");
  assert.equal(cardio.sessions, undefined);
});

test("a NO_ADDITIONAL_CARDIO client gets no sessions on the card", async () => {
  const cardio = await viewFor(
    BASE_ANSWERS,
    { cardio_program: { plan_specification: { strategy: "NO_ADDITIONAL_CARDIO" } } },
  );
  assert.equal(cardio.sessions, undefined);
});

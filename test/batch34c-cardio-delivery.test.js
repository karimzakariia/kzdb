import test from "node:test";
import assert from "node:assert/strict";

import { submitPublicIntake, generateDraftFromIntake } from "../src/api/controllers/intake.controller.js";
import { getActiveProgramByUserId } from "../src/api/controllers/program.controller.js";
import { User, IntakeSubmission, Program, CheckinSubmission, Notification } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

/**
 * B34-C (retest-3 fix batch C): prescribed cardio never reached the
 * client as prescribed, in BOTH directions (9/9 live journeys):
 *
 * - A plan whose engine prescribed formal sessions (e.g. 3 x 24-minute
 *   LISS sessions on set days) was served to the app with the practical
 *   rebuild's generic defaults ("25 minutes | 3 sessions", generic
 *   protocol text) because the reader rebuilt the card from the flat
 *   editor field — which generation never writes — and the app card
 *   never rendered the served weekly sessions at all.
 * - The coach editor displayed invented defaults (incline treadmill,
 *   3 x 30) for every generated plan, because it read top-level fields
 *   the engine never writes; and the app hid the card entirely whenever
 *   the generation-time strategy was NO_ADDITIONAL_CARDIO, even when
 *   the coach had prescribed cardio in the editor and published it.
 *
 * Fix: the reader translates the editor's flat key names
 * (weekly_sessions / session_duration_min) into the practical engine's
 * inputs, and fills the served card's headline duration/session count
 * from the plan's own stored weekly sessions (a coach's explicit flat
 * edit outranks them). The editor mapper reads the plan's real
 * prescription before defaulting. The app renders the served sessions
 * and no longer hides coach-prescribed cardio behind the stale
 * generation-time strategy.
 */

const CODE = "B34C_CLIENT";
const PHONE = "01099003431";

function mockRes() {
  const out = { status: 200, body: null };
  const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; return res; } };
  return { res, out };
}

async function cleanupAll() {
  const user = await User.findOne({ where: { client_code: CODE } }).catch(() => null)
    || await User.findOne({ where: { phone_number: PHONE } }).catch(() => null);
  if (!user) return;
  await CheckinSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
  await Notification.destroy({ where: { user_id: user.id } }).catch(() => {});
  await Program.destroy({ where: { user_id: user.id } }).catch(() => {});
  await IntakeSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
  await user.destroy().catch(() => {});
}

test.beforeEach(async () => { await cleanupAll(); });
test.after(async () => { await cleanupAll(); await sequelize.close().catch(() => {}); });

// Fat-loss persona WITH the cardio section answered (walking EASY,
// 6000-9000 steps) — the shape that makes the engine prescribe formal
// sessions (strategy CARDIO_SESSIONS).
const fatLossAnswers = () => ({
  health_data_consent: { accepted: true, version: "PDPL-2026-09", accepted_at: "2026-09-01T10:00:00.000Z" },
  gender: "male", age: "24", height_cm: "175", weight_kg: "60",
  circumferences: { neck_cm: "36", waist_cm: "74", hips_cm: "90", chest_cm: "", arm_cm: "", thigh_cm: "" },
  primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE",
  dangerous_symptoms: ["NONE"],
  medical_conditions: {
    has_conditions: false, selected: ["none"],
    bariatric: { is_operated: false, meal_capacity_grams: "150_200", dumping_syndrome: false },
    diabetes: { type: "", uses_insulin: false, icr_ratio: "", hba1c: "" },
    favism_g6pd: false, renal_hepatic_issue: false, thyroid: "", gi_issues: [],
    female_cases: { is_pcos: false, is_lactating: false, is_postpartum: false },
    hypertension: false, gout: false, cholecystectomy: false, other_notes: "",
  },
  injuries_map: { has_injuries: false, selected_areas: ["none"], knee: [], spine_back: [], shoulder: [], core: [], other_joints: [], injury_nature: "", pain_relieved_by_rest: false },
  smoking_status: "non_smoker", current_meds_supplements_list: [], current_meds_supplements: "",
  religion: "MUSLIM", christianFastingStyle: "PESCATARIAN_ALLOWED",
  strict_allergies: ["none"], other_allergies: "",
  cuisine_preference: "egyptian_traditional", food_budget: "MEDIUM", food_prep_ability: "FULL_KITCHEN",
  meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
  cravings_pattern: "controlled", beverage_sugar_intake: "zero_or_sweetener",
  sleep_schedule: { pattern: "regular_night", average_hours: "7_8", bedtime_hour: "00:30" },
  disliked_foods: [], disliked_foods_text: "",
  cardio: { walkingAbility: "EASY", maxSessionsPerWeek: 3, maxDurationMinutes: 30, additionalSports: [] },
  average_daily_steps: "6000_9000",
  training_environment: "commercial_gym",
  training_logistics: { days_per_week: 3, experience_level: "beginner", has_other_sports: false, sports_name: "", hours_per_week: "" },
  recent_training: "ACTIVE", focus_muscles: [],
  media_uploads: { front_url: "", side_url: "", back_url: "", inbody_report_url: "", medical_reports_urls: [] },
});

async function readAsClient(user) {
  const res = mockRes();
  await getActiveProgramByUserId(
    { user: { id: user.id, role: "CLIENT" }, dbUser: { id: user.id, role: "CLIENT" }, params: { user_id: CODE } },
    res.res
  );
  assert.equal(res.out.status, 200, JSON.stringify(res.out.body));
  return res.out.body;
}

test("B34-C: the served cardio card carries the plan's own session numbers, not the generic defaults", async () => {
  const client = await User.create({ client_code: CODE, phone_number: PHONE, full_name: "عميل تجريبي", role: "CLIENT", subscription_package: "MAX" });
  const submit = mockRes();
  await submitPublicIntake({ body: { client_code: CODE, phone_number: PHONE, answers: fatLossAnswers() } }, submit.res);
  assert.equal(submit.out.status, 201, `submit failed: ${JSON.stringify(submit.out.body)}`);
  const draft = mockRes();
  await generateDraftFromIntake({ params: { submission_id: submit.out.body.submission_id } }, draft.res);
  assert.equal(draft.out.status, 200, `draft failed: ${JSON.stringify(draft.out.body)}`);
  const program = await Program.findByPk(draft.out.body.program_id);
  const storedSessions = program.program_data?.cardio_program?.weekly_schedule?.sessions || [];
  assert.ok(storedSessions.length > 0, "the engine must have prescribed formal sessions for this persona");
  await program.update({ status: "ACTIVE" });
  await User.update({ plan_approval_status: "APPROVED" }, { where: { id: client.id } });

  const body = await readAsClient(client);
  const cardio = body.client_view?.cardio;
  assert.ok(cardio, "client_view.cardio must exist for an approved plan with prescribed cardio");
  assert.equal(cardio.sessions?.length, storedSessions.length, "the served sessions are the plan's sessions");
  assert.equal(cardio.sessions_per_week, storedSessions.length, "the headline session count is the plan's, not a default");
  assert.equal(
    cardio.duration_minutes,
    Number(storedSessions[0].duration_minutes),
    `the headline duration is the plan's session duration (${storedSessions[0].duration_minutes}), not the generic 25`
  );
});

test("B34-C: a coach-prescribed flat cardio (editor key names) is served with the coach's numbers", async () => {
  const client = await User.create({ client_code: CODE, phone_number: PHONE, full_name: "عميل تجريبي", role: "CLIENT", subscription_package: "MAX", plan_approval_status: "APPROVED" });
  await Program.create({
    user_id: client.id,
    status: "ACTIVE",
    program_data: {
      nutrition: { targets: { calories: 2200, protein: 150, carbs: 250, fats: 60 }, meals: [] },
      cardio: { weekly_sessions: 2, session_duration_min: 40, modality: "دراجة ثابتة" },
      cardio_program: {
        plan_specification: { strategy: "NO_ADDITIONAL_CARDIO" },
        prescription: { daily_step_target: 7000 },
        weekly_schedule: { sessions: [] },
      },
    },
  });

  const body = await readAsClient(client);
  const cardio = body.client_view?.cardio;
  assert.ok(cardio, "client_view.cardio must exist");
  assert.equal(cardio.sessions_per_week, 2, "the coach's session count reaches the card");
  assert.equal(cardio.duration_minutes, 40, "the coach's session duration reaches the card");
});

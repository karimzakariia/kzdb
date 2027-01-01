// The plan gate fails closed: unreadable intake, corrupt numbers, the knee rule, and every door onto a live plan.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import sequelize from "../src/api/config/database.js";
import { User, IntakeSubmission, Program, AppSetting, CheckinSubmission } from "../src/api/models/index.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { evaluateCulinaryPreflight } from "../src/nutrition-plan-preflight/evaluate-culinary-preflight.js";
import { listForbiddenExercises } from "../src/api/utils/planSafetyRules.js";
import { buildHealthDataConsent } from "../frontend/src/config/healthDataConsent.js";
import { removeUsers, tokenFor, startApp } from "./step1-helpers.js";

const CATALOG = JSON.parse(fs.readFileSync(new URL("../data/catalogs/core-global-food-batch-v1.json", import.meta.url), "utf8"));
const CODES = ["PLG_CLIENT", "PLG_COACH"];
let app, client, coach;

const item = (extra = {}) => ({ food_code: "CHICKEN_BREAST", name_ar: "فراخ", category: "PROTEIN", portion_g: 150, protein_g: 45, carb_g: 40, fat_g: 14, calories_kcal: 600, ...extra });
const meal = (extra) => ({ meal_number: 1, meal_name_ar: "الغداء", target_macros: { protein_g: 40, carb_g: 40, fat_g: 15, calories_kcal: 600 }, items: [item(extra)] });
const row = (code) => ({ exercise_code: code, name_ar: code, sets: 3 });
const plan = (codes = ["GOBLET_SQUAT"], meals = [meal()], extra = {}) => ({
  nutrition_program: { culinary_meals: meals, ...extra },
  training_program: { weeks: [{ week_number: 1, sessions: [{ session_code: "A", exercises: codes.map(row) }] }] },
});

const BASE = {
  age: 30, gender: "male", height_cm: 178, weight_kg: 80, primary_goal: "fat_loss",
  training_environment: "commercial_gym", training_logistics: { days_per_week: 4 }, health_data_consent: buildHealthDataConsent(),
};
const knee = (pain) => ({ ...BASE, injuries_map: { has_injuries: true, selected_areas: ["knee"], ...(pain === undefined ? {} : { pain_level: pain }) } });
const UNREADABLE = { _isEncrypted: true, data: "00:00:00" };

async function setIntake(answers) {
  await IntakeSubmission.destroy({ where: { user_id: client.id } });
  if (answers) await IntakeSubmission.create({ user_id: client.id, status: "PENDING_COACH_REVIEW", answers });
}
async function restart(program_data, status = "DRAFT") {
  await CheckinSubmission.destroy({ where: { user_id: client.id } });
  await Program.destroy({ where: { user_id: client.id } });
  return Program.create({ user_id: client.id, status, program_data });
}
const as = (user, method, url, body) => app.request(method, url, { token: tokenFor(user), body });
const publish = (program_data) => as(coach, "PUT", "/api/v1/programs/update-custom", { user_id: client.client_code, program_data, publish: true, medical_review_confirmed: true });
const clientRead = async () => (await as(client, "GET", "/api/v1/programs/active")).body;

test.before(async () => {
  await AppSetting.sync();
  await removeUsers({ client_code: CODES });
  client = await User.create({
    client_code: CODES[0], phone_number: "01055542001", role: "CLIENT", plan_approval_status: "APPROVED",
    subscription_end_date: new Date(Date.now() + 30 * 86400000), subscription_package: "MAX",
  });
  coach = await User.create({ client_code: CODES[1], phone_number: "01055542002", role: "COACH" });
  app = await startApp();
});
test.after(async () => {
  await app?.close();
  await removeUsers({ client_code: CODES });
  await sequelize.close();
});

const saveLive = (program_data) => as(coach, "PUT", "/api/v1/programs/update-custom", { user_id: client.client_code, program_data, medical_review_confirmed: true });

test("an unreadable intake refuses a live save and a publish, holds a next cycle and withholds the client's read", async () => {
  for (const answers of [UNREADABLE, { answers: null }]) {
    await setIntake(answers);
    const live = await restart(plan(), "ACTIVE");
    const out = await saveLive(plan(["GOBLET_SQUAT", "HIP_THRUST"]));
    assert.equal(out.status, 503, JSON.stringify(out.body));
    assert.equal(out.body.code, "SAFETY_CHECK_UNAVAILABLE");
    await live.reload();
    assert.equal(live.program_data.training_program.weeks[0].sessions[0].exercises.length, 1);
    const draft = await restart(plan());
    assert.ok((await publish(plan())).status >= 500);
    await draft.reload();
    assert.equal(draft.status, "DRAFT");
  }

  await restart(plan(), "ACTIVE");
  const mine = await clientRead();
  assert.equal(mine.safety_check_unavailable, true, JSON.stringify(mine));
  assert.equal(mine.is_pending_review, true);
  assert.equal(mine.master_program, null);
  assert.deepEqual((await as(client, "GET", "/api/v1/programs")).body.programs, []);
  const staff = await as(coach, "GET", `/api/v1/programs/active/${client.client_code}`);
  assert.ok(staff.body.master_program, JSON.stringify(staff.body));

  const next = await as(coach, "POST", "/api/v1/programs/next-cycle", { client_code: client.client_code, force: true });
  assert.equal(next.status, 201, JSON.stringify(next.body));
  assert.equal(next.body.published, false);
  assert.match(next.body.waiting_reasons_ar.join(" "), /استمارة/);
});

test("a client with no intake on file still saves onto the live plan and reads it", async () => {
  await setIntake(null);
  await restart(plan(), "ACTIVE");
  const out = await saveLive(plan());
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.equal((await clientRead()).has_program, true);
});

test("a corrupt portion, macro or calorie target is never published", async () => {
  await setIntake(BASE);
  for (const extra of [{ portion_g: null }, { portion_g: 0 }, { portion_g: "abc" }, { portion_g: undefined }, { protein_g: null }, { calories_kcal: "x" }]) {
    await restart(plan());
    const out = await publish(plan(["GOBLET_SQUAT"], [meal(extra)]));
    assert.equal(out.status, 422, JSON.stringify([extra, out.body]));
    assert.ok(out.body.issues.some((i) => i.code === "CULINARY_MEAL_CORRUPT_VALUE" && /فراخ/.test(i.message_ar)), JSON.stringify(out.body.issues));
  }
  assert.equal(evaluateCulinaryPreflight([meal({ portion_g: "150", protein_g: "45" })]).status, "READY");

  for (const calories_kcal of [null, 0, "abc"]) {
    await restart(plan());
    const out = await publish(plan(["GOBLET_SQUAT"], [meal()], { macro_targets: { calories_kcal } }));
    assert.equal(out.status, 422, JSON.stringify([calories_kcal, out.body]));
    assert.ok(out.body.issues.some((i) => i.code === "CALORIE_TARGET_INVALID"), JSON.stringify(out.body.issues));
  }
});

test("the knee rule is enforced on save", async () => {
  const cases = [
    [knee(3), ["LEG_PRESS_MACHINE"], 422],
    [knee(3), ["NORDIC_HAMSTRING_CURL"], 422],
    [knee(5), ["LEG_EXTENSION_MACHINE"], 200],
    [knee(8), ["LEG_EXTENSION_MACHINE"], 422],
    [knee(undefined), ["LEG_EXTENSION_MACHINE"], 422],
    [BASE, ["LEG_PRESS_MACHINE", "NORDIC_HAMSTRING_CURL", "LEG_EXTENSION_MACHINE"], 200],
  ];
  for (const [answers, codes, status] of cases) {
    await setIntake(answers);
    await restart(plan());
    const out = await publish(plan(codes));
    assert.equal(out.status, status, JSON.stringify([codes, answers.injuries_map, out.body]));
    if (status === 422) assert.equal(out.body.issues[0].code, "FORBIDDEN_EXERCISE");
  }
  // The plan still says 5 while the updated intake says 8: the higher pain decides.
  await setIntake(knee(8));
  await restart(plan());
  const stale = await publish({ ...plan(["LEG_EXTENSION_MACHINE"]), client_profile: { knee_pain_level: 5 } });
  assert.equal(stale.status, 422, JSON.stringify(stale.body));
  // A saved plan is not hidden from the client by this rule: it is a save check only.
  await setIntake(knee(3));
  await restart(plan(["LEG_PRESS_MACHINE"]), "ACTIVE");
  assert.equal((await clientRead()).has_program, true);
});

test("the engine never generates a plan the knee rule would refuse", () => {
  for (const [training_environment, pain] of [["commercial_gym", undefined], ["commercial_gym", 5], ["home_gym", 8], ["machines_only", undefined]]) {
    // medical_review_confirmed: a severe pain level is only built in full after the coach confirms.
    const built = buildMasterEngineV2({
      intake: { ...knee(pain), training_environment, dangerous_symptoms: ["NONE"] },
      evaluationContext: { system_time: "2026-10-01T08:00:00.000Z", assessmentDate: "2026-10-01", medical_review_confirmed: true },
      nutritionFoodCatalog: CATALOG,
      options: {},
    });
    assert.ok(built.training_program.weeks.length > 0);
    assert.deepEqual(listForbiddenExercises(built, { injuries: ["knee"], kneePain: pain ?? null }), [], training_environment);
  }
});

test("a swap onto the live plan runs the gate", async () => {
  await setIntake(knee(3));
  const live = await restart(plan(), "ACTIVE");
  const out = await as(coach, "POST", `/api/v1/exercises/swap-in-program/${live.id}`, { sessionIndex: 0, exerciseIndex: 0, newExerciseCode: "LEG_PRESS_MACHINE" });
  assert.equal(out.status, 422, JSON.stringify(out.body));
  await live.reload();
  assert.equal(live.program_data.training_program.weeks[0].sessions[0].exercises[0].exercise_code, "GOBLET_SQUAT");
});

const enginePlan = () => JSON.parse(JSON.stringify(buildMasterEngineV2({
  intake: { ...BASE, age: "28", neat_level: "moderate", dangerous_symptoms: ["NONE"], strict_allergies: ["none"], training_logistics: { days_per_week: 4, experience_level: "intermediate" } },
  evaluationContext: { system_time: "2026-10-01T08:00:00.000Z", assessmentDate: "2026-10-01" },
  nutritionFoodCatalog: CATALOG,
  options: {},
})));
const withLegPress = () => {
  const data = enginePlan();
  for (const week of data.training_program.weeks) week.sessions[0].exercises.push(row("LEG_PRESS_MACHINE"));
  return data;
};
const startedWeekAgo = (data) => ({ ...data, cycle_started_at: new Date(Date.now() - 8 * 86400000).toISOString() });

async function submitGreen() {
  const out = await as(client, "POST", "/api/v1/checkin", {
    user_id: client.client_code, weight_kg: 79.5, nutrition_adherence_percent: 95, workouts_completed: 4, workouts_scheduled: 4,
    exertional_chest_pain: false, syncope: false, concerning_dizziness: false,
    biofeedback: { hunger_level: 2, energy_level: 4, sleep_quality: 4, sleep_hours: 7, stress_level: 2 },
  });
  assert.equal(out.status, 201, JSON.stringify(out.body));
  return CheckinSubmission.findByPk(out.body.checkin.id);
}

test("automatic apply leaves a failing plan untouched and the check-in pending with the reason", async () => {
  await setIntake(knee(3));
  const live = await restart(startedWeekAgo(withLegPress()), "ACTIVE");
  // A check-in also syncs the client's measurements; the plan itself must not move.
  const planOf = ({ version, program_data }) => JSON.stringify([version, program_data.nutrition_program, program_data.training_program]);
  const before = planOf(await live.reload());
  const checkin = await submitGreen();
  assert.equal(checkin.status, "PENDING_REVIEW");
  assert.ok(checkin.analysis_output.triage.auto_apply_blocked_reasons.includes("PLAN_NOT_SERVABLE"), JSON.stringify(checkin.analysis_output.triage));
  await live.reload();
  assert.equal(planOf(live), before);

  // Coach approval of the same check-in: refused, nothing written; notes-only still works.
  const approve = (body) => as(coach, "POST", `/api/v1/checkin/${checkin.id}/approve`, body);
  const refused = await approve({ apply_program_adaptation: true, coach_notes: "x" });
  assert.equal(refused.status, 422, JSON.stringify(refused.body));
  assert.equal(refused.body.code, "PLAN_NOT_SERVABLE");
  assert.match(refused.body.error, /المحرر/);
  assert.match(refused.body.error, /ملاحظات/);
  assert.match(refused.body.error, /ركبة/);
  await checkin.reload();
  await live.reload();
  assert.equal(checkin.status, "PENDING_REVIEW");
  assert.equal(checkin.coach_notes, null);
  assert.equal(planOf(live), before);

  const notes = await approve({ apply_program_adaptation: false, coach_notes: "ملاحظات" });
  assert.equal(notes.status, 200, JSON.stringify(notes.body));
  await checkin.reload();
  await live.reload();
  assert.equal(checkin.status, "APPROVED");
  assert.equal(planOf(live), before);
});

test("a healthy approval still merges", async () => {
  await setIntake(BASE);
  const live = await restart(startedWeekAgo(enginePlan()), "ACTIVE");
  const version = live.version;
  const checkin = await CheckinSubmission.create({
    user_id: client.id, week_number: 1, check_in_date: new Date(), average_weight_kg: 80, daily_weights_kg: [80], biofeedback: {},
    analysis_output: { analysis_status: "ON_TRACK", suggested_calorie_delta: -100 }, analysis_status: "ON_TRACK", status: "PENDING_REVIEW",
  });
  const out = await as(coach, "POST", `/api/v1/checkin/${checkin.id}/approve`, { apply_program_adaptation: true });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  await live.reload();
  assert.equal(live.version, version + 1);
});

// Step 4: what goes live passes the client's own checks; held slots; versions; staff-only swaps.
import test from "node:test";
import assert from "node:assert/strict";

import sequelize from "../src/api/config/database.js";
import { User, IntakeSubmission, Program, AppSetting, CheckinSubmission } from "../src/api/models/index.js";
import { buildHealthDataConsent } from "../frontend/src/config/healthDataConsent.js";
import { removeUsers, tokenFor, startApp } from "./step1-helpers.js";

const CODES = ["S4P_CLIENT", "S4P_COACH"];
let app, client, coach;

const meal = (kcal, code = "CHICKEN_BREAST") => ({
  meal_number: 1, meal_name_ar: "الغداء",
  target_macros: { protein_g: 40, carb_g: 40, fat_g: 15, calories_kcal: 600 },
  items: [{ food_code: code, name_ar: "صنف", category: "PROTEIN", portion_g: 150, protein_g: 45, carb_g: 40, fat_g: 14, calories_kcal: kcal }],
});
const held = {
  exercise_code: "HELD_SLOT_HORIZONTAL_PUSH", code: "HELD_SLOT_HORIZONTAL_PUSH", name_ar: "خانة محجوزة",
  held_for_review: true, held_note_ar: "لازم المدرب يختار بديل", sets: null, reps: null,
};
const plan = (meals, exercises) => ({
  nutrition_program: { culinary_meals: meals },
  training_program: { weeks: [{ week_number: 1, sessions: [{ session_code: "A", exercises }] }] },
});
const goblet = { exercise_code: "GOBLET_SQUAT", sets: 3 };
const save = (program_data, extra = {}) => app.request("PUT", "/api/v1/programs/update-custom", {
  token: tokenFor(coach), body: { user_id: client.client_code, program_data, medical_review_confirmed: true, ...extra },
});
const latest = () => Program.findOne({ where: { user_id: client.id }, order: [["id", "DESC"]] });
const clientRead = async () => (await app.request("GET", "/api/v1/programs/active", { token: tokenFor(client) })).body;

test.before(async () => {
  await AppSetting.sync();
  await removeUsers({ client_code: CODES });
  client = await User.create({
    client_code: CODES[0], phone_number: "01055541001", role: "CLIENT",
    subscription_end_date: new Date(Date.now() + 30 * 86400000),
  });
  coach = await User.create({ client_code: CODES[1], phone_number: "01055541002", role: "COACH" });
  await IntakeSubmission.create({
    user_id: client.id, status: "PENDING_COACH_REVIEW",
    answers: {
      age: 30, gender: "male", height_cm: 178, weight_kg: 80, primary_goal: "fat_loss", strict_allergies: ["fish"],
      training_environment: "gym", training_logistics: { days_per_week: 4 }, health_data_consent: buildHealthDataConsent(),
    },
  });
  await Program.create({ user_id: client.id, status: "DRAFT", program_data: plan([meal(600)], [goblet]) });
  app = await startApp();
});
test.after(async () => {
  await app?.close();
  await removeUsers({ client_code: CODES });
  await sequelize.close();
});

test("publishing a plan the client would be refused answers 422 and saves nothing", async () => {
  const before = JSON.stringify((await latest()).program_data);
  for (const [meals, code] of [[[meal(892)], "CULINARY_MEAL_KCAL_OUTSIDE_TOLERANCE"], [[meal(600, "CANNED_TUNA")], "ALLERGY_VIOLATION"]]) {
    const out = await save(plan(meals, [goblet]), { publish: true });
    assert.equal(out.status, 422, JSON.stringify(out.body));
    assert.equal(out.body.code, "PLAN_NOT_SERVABLE");
    assert.equal(out.body.issues[0].code, code);
    assert.equal(out.body.issues[0].meal, 1);
    assert.ok(out.body.issues[0].message_ar);
  }
  const row = await latest();
  assert.equal(row.status, "DRAFT");
  assert.equal(JSON.stringify(row.program_data), before);
});

test("held slots need an acknowledgement, and the client never receives the empty rows", async () => {
  const data = () => plan([meal(600)], [goblet, held]);
  const warned = await save(data(), { publish: true });
  assert.equal(warned.status, 409, JSON.stringify(warned.body));
  assert.equal(warned.body.code, "HELD_SLOTS_UNFILLED");
  assert.deepEqual(warned.body.held_slots, [{ day: 1, name: "خانة محجوزة", reason_ar: "لازم المدرب يختار بديل" }]);
  assert.equal((await latest()).status, "DRAFT");

  const published = await save(data(), { publish: true, acknowledge_held_slots: true });
  assert.equal(published.status, 200, JSON.stringify(published.body));

  const mine = await clientRead();
  assert.equal(mine.has_program, true, JSON.stringify(mine));
  assert.ok(!JSON.stringify([mine.master_program.training_program, mine.client_view]).includes("HELD_SLOT"));
  assert.equal(mine.master_program.training_program.weeks[0].sessions[0].exercises.length, 1);
  const list = await app.request("GET", "/api/v1/programs", { token: tokenFor(client) });
  assert.ok(!JSON.stringify(list.body.programs[0].program_data.training_program.weeks).includes("HELD_SLOT"));
  const staff = await app.request("GET", `/api/v1/programs/active/${client.client_code}`, { token: tokenFor(coach) });
  assert.ok(JSON.stringify(staff.body.master_program.training_program).includes("HELD_SLOT"));
});

test("a save onto the live plan runs the same checks and moves the version", async () => {
  const { version } = await latest();
  const refused = await save(plan([meal(892)], [goblet]));
  assert.equal(refused.status, 422, JSON.stringify(refused.body));
  assert.equal((await latest()).version, version);

  // No acknowledgement asked: the save is not a publish.
  const saved = await save(plan([meal(620)], [goblet, held]));
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal((await latest()).version, version + 1);
  assert.equal((await clientRead()).version, version + 1);
});

test("a changed fasting override moves the live plan's version", async () => {
  const { version } = await latest();
  const set = (override) => app.request("PUT", "/api/v1/programs/fasting-override", {
    token: tokenFor(coach), body: { client_code: client.client_code, override },
  });
  assert.equal((await set("OFF")).status, 200);
  assert.equal((await latest()).version, version + 1);
  assert.equal((await set("OFF")).status, 200);
  assert.equal((await latest()).version, version + 1);
});

test("the client cannot rewrite the coach's program through the swap routes", async () => {
  const row = await latest();
  for (const url of [`/api/v1/exercises/swap-in-program/${row.id}`, `/api/v1/exercises/gym-rush/swap/${row.id}`]) {
    const out = await app.request("POST", url, { token: tokenFor(client), body: { sessionIndex: 0, exerciseIndex: 0, newExerciseCode: "LEG_PRESS" } });
    assert.equal(out.status, 403, `${url} ${JSON.stringify(out.body)}`);
  }
  assert.deepEqual((await latest()).program_data, row.program_data);
});

test("a next cycle the client could not be served, or with held slots, waits as a draft", async () => {
  const weekAgo = new Date(Date.now() - 7 * 86400000);
  await CheckinSubmission.create({ user_id: client.id, week_number: 1, check_in_date: weekAgo, analysis_output: {}, daily_weights_kg: [80], average_weight_kg: 80, biofeedback: {} });
  const nextCycle = () => app.request("POST", "/api/v1/programs/next-cycle", {
    token: tokenFor(coach), body: { client_code: client.client_code, force: true },
  });
  const restart = async (data) => {
    await Program.destroy({ where: { user_id: client.id } });
    return Program.create({ user_id: client.id, status: "ACTIVE", program_data: data });
  };

  await restart(plan([meal(600)], [goblet]));
  const clean = await nextCycle();
  assert.equal(clean.status, 201, JSON.stringify(clean.body));
  assert.equal(clean.body.published, true, JSON.stringify(clean.body.waiting_reasons_ar));

  for (const [data, reason] of [[plan([meal(600)], [goblet, held]), /خانة تمرين فاضية/], [plan([meal(892)], [goblet]), /892|سعر/]]) {
    const current = await restart(data);
    const out = await nextCycle();
    assert.equal(out.status, 201, JSON.stringify(out.body));
    assert.equal(out.body.published, false);
    assert.match(out.body.waiting_reasons_ar.join(" "), reason);
    assert.equal((await current.reload()).status, "ACTIVE");
    assert.equal((await Program.findByPk(out.body.program_id)).status, "DRAFT");
  }

  const current = await restart(plan([meal(600)], [goblet]));
  await Program.create({ user_id: client.id, status: "DRAFT", program_data: plan([meal(600)], [goblet]) });
  await Program.create({ user_id: client.id, status: "ARCHIVED", program_data: plan([meal(892)], [goblet]) });
  assert.equal((await clientRead()).program_id, current.id);
  const list = async (user) => (await app.request("GET", "/api/v1/programs", { token: tokenFor(user) })).body.programs;
  assert.deepEqual((await list(client)).map((p) => p.id), [current.id]);
});

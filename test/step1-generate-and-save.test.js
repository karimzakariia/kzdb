// generate-and-save is a staff route, resolves only CLIENT accounts and stores answers encrypted.
import test from "node:test";
import assert from "node:assert/strict";

import { generateAndSaveProgram, loadLatestIntakeAnswers } from "../src/api/controllers/program.controller.js";
import { User, IntakeSubmission, Program } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";
import { call, removeUsers, tokenFor, startApp } from "./step1-helpers.js";

const CODES = ["S1_GEN_CLIENT", "S1_GEN_COACH", "S1_GEN_NEW"];
let client, coach, app;

const intake = (weight) => ({
  personal: { firstName: "Test", lastName: "Gen" },
  gender: "male", age: "30", height_cm: "178", weight_kg: String(weight), primary_goal: "fat_loss",
  neat_level: "moderate", occupation_type: "DESK_OFFICE", dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: ["none"] },
  injuries_map: { has_injuries: false, selected_areas: ["none"] },
  religion: "MUSLIM", strict_allergies: ["none"], meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
  training_environment: "commercial_gym", training_logistics: { days_per_week: 4, experience_level: "intermediate" }, recent_training: "ACTIVE",
});

test.before(async () => {
  await removeUsers({ client_code: CODES });
  client = await User.create({ client_code: CODES[0], phone_number: "01098100011", role: "CLIENT" });
  coach = await User.create({ client_code: CODES[1], phone_number: "01098100012", full_name: "S1 Coach", role: "COACH" });
  app = await startApp();
});
test.after(async () => {
  await app?.close();
  await removeUsers({ client_code: CODES });
  await sequelize.close().catch(() => {});
});

test("a client session is refused by the route", async () => {
  const out = await app.request("POST", "/api/v1/programs/generate-and-save", {
    token: tokenFor(client), body: { client_code: client.client_code, ...intake(80) },
  });
  assert.equal(out.status, 403, JSON.stringify(out.body));
  assert.equal(await IntakeSubmission.count({ where: { user_id: client.id } }), 0);
  assert.equal(await Program.count({ where: { user_id: client.id } }), 0);
});

test("a coach generates through the route; answers are stored encrypted and read back", async () => {
  const out = await app.request("POST", "/api/v1/programs/generate-and-save", {
    token: tokenFor(coach), body: { client_code: client.client_code, ...intake(80) },
  });
  assert.equal(out.status, 201, JSON.stringify(out.body));
  const row = await IntakeSubmission.findOne({ where: { user_id: client.id }, order: [["id", "DESC"]] });
  const stored = typeof row.answers === "string" ? JSON.parse(row.answers) : row.answers;
  assert.deepEqual(Object.keys(stored).sort(), ["_isEncrypted", "data"]);
  assert.ok(!JSON.stringify(stored).includes("weight_kg"));
  assert.equal((await loadLatestIntakeAnswers(client.id)).weight_kg, "80");
});

test("the correction diff reads the encrypted previous submission", async () => {
  const out = await app.request("POST", "/api/v1/programs/generate-and-save", {
    token: tokenFor(coach), body: { client_code: client.client_code, ...intake(95) },
  });
  assert.equal(out.status, 201, JSON.stringify(out.body));
  assert.ok(out.body.correction_flags, "the change from the stored answers is flagged");
});

test("a staff account is never picked up by phone or code", async () => {
  const before = { phone: coach.phone_number, name: coach.full_name };
  for (const body of [{ phone_number: coach.phone_number }, { client_code: coach.client_code }]) {
    const out = await call(generateAndSaveProgram, { user: { id: coach.id }, body: { ...body, ...intake(80) } });
    assert.notEqual(out.status, 201, JSON.stringify(out.body));
  }
  await coach.reload();
  assert.deepEqual({ phone: coach.phone_number, name: coach.full_name }, before);
  assert.equal(await IntakeSubmission.count({ where: { user_id: coach.id } }), 0);
  assert.equal(await Program.count({ where: { user_id: coach.id } }), 0);
});

test("a new client code still creates a CLIENT account", async () => {
  const out = await call(generateAndSaveProgram, {
    user: { id: coach.id }, body: { client_code: CODES[2], phone_number: "01098100013", ...intake(80) },
  });
  assert.equal(out.status, 201, JSON.stringify(out.body));
  assert.equal((await User.findOne({ where: { client_code: CODES[2] } })).role, "CLIENT");
});

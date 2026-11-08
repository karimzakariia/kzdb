import test from "node:test";
import assert from "node:assert/strict";

import {
  calculateSwapHandler,
  getSwapCandidatesHandler,
  loadLatestIntakeAnswers,
} from "../src/api/controllers/program.controller.js";
import { User, IntakeSubmission, Program } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";
import { isSwapFoodSafe, resolveSwapContext } from "../src/api/services/liveFoodSwapSafety.js";

/**
 * B23-29: the Euthyrox (levothyroxine) breakfast dairy lock in the server
 * swap endpoints. The lock itself already works when the meal is named
 * BREAKFAST; what was broken is the meal resolution — the app names no
 * meal, and the plan lookup only ran in one handler. The source meal from
 * the client's plan now wins over what the request names, and a locked
 * client swapping to dairy with no known meal is refused (fail closed).
 *
 * Source choice: LABNEH_LIGHT is the probe-proven source — its candidate
 * list carries real dairy (cottage cheese, halloumi) that survives the
 * equivalence filter, so the locked/unlocked lists actually differ.
 * CHICKEN_BREAST carries no dairy at all (equivalence drops it), so it
 * cannot prove anything about the lock.
 */
const CODE = "TEST_B23_EUTHYROX_177";
const DAIRY = ["CHEESE_COTTAGE_LOW_FAT", "YOGURT_GREEK_PLAIN_NONFAT", "WHEY_PROTEIN_POWDER", "LABNEH_LIGHT", "SKIM_MILK", "LACTOSE_FREE_MILK", "LABAN_RAYEB_LOWFAT", "HALLOUMI_LIGHT"];
const hasDairy = (codes) => codes.some((c) => DAIRY.includes(c));

const answers = (meds) => ({ answers: {
  gender: "female", age: "40", height_cm: "165", weight_kg: "80", primary_goal: "fat_loss", dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: true, selected: [], diabetes: { type: "type2", uses_insulin: false } },
  injuries_map: { has_injuries: false, selected_areas: ["none"] }, strict_allergies: ["none"],
  training_logistics: { days_per_week: 3, experience_level: "beginner" },
  ...(meds ? { current_meds_supplements_list: meds } : {}),
} });
const lockedIntake = answers(["Euthyrox 50"]);
const unlockedIntake = answers(null);
const call = async (fn, req) => { const out = {}; await fn(req, { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } }); return out; };

let client;
test.before(async () => {
  const existing = await User.findOne({ where: { client_code: CODE } });
  if (existing) await existing.destroy();
  client = await User.create({ client_code: CODE, phone_number: "01099001177", full_name: "B23 Euthyrox", role: "CLIENT" });
});
test.after(async () => {
  await Program.destroy({ where: { user_id: client?.id } }).catch(() => {});
  await client?.destroy().catch(() => {});
  await sequelize.close().catch(() => {});
});

async function withIntake(intake, fn) {
  const original = IntakeSubmission.findOne;
  IntakeSubmission.findOne = async () => ({ answers: intake });
  try { return await fn(); } finally { IntakeSubmission.findOne = original; }
}

async function setActiveProgram(meals) {
  await Program.destroy({ where: { user_id: client.id } });
  if (!meals) return;
  await Program.create({ user_id: client.id, status: "ACTIVE", program_data: { nutrition: { meals } } });
}

async function candidatesFor(foodCode, intake, extraBody = {}) {
  return withIntake(intake, async () => {
    const out = await call(getSwapCandidatesHandler, { user: { id: client.id }, body: { food_code: foodCode, source_grams: 150, ...extraBody } });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    return out.body.candidates.map((c) => c.food_code);
  });
}

const breakfastProgram = [{ meal_name_ar: "الفطار", items: [{ food_code: "LABNEH_LIGHT", portion_g: 150 }] }];
const lunchProgram = [{ meal_name_ar: "الغداء", items: [{ food_code: "LABNEH_LIGHT", portion_g: 150 }] }];

test("B23-29: a locked client swapping to dairy with no known meal is refused", () => {
  const locked = { isLevothyroxineBreakfastDairyLocked: true };
  for (const dairy of ["SKIM_MILK", "CHEESE_COTTAGE_LOW_FAT", "YOGURT_GREEK_PLAIN_NONFAT"]) {
    assert.equal(isSwapFoodSafe(dairy, locked, 100, null), false, `${dairy} with no known meal must be refused when locked`);
    assert.equal(isSwapFoodSafe(dairy, locked, 100, undefined), false, `${dairy} with no known meal must be refused when locked`);
  }
  assert.equal(isSwapFoodSafe("CHICKEN_BREAST_COOKED", locked, 100, null), true, "non-dairy is untouched by the fail-closed rule");
  assert.equal(isSwapFoodSafe("SKIM_MILK", {}, 100, null), true, "no lock: an unknown meal stays allowed");
});

test("B23-29: the swap context carries the lock for a Euthyrox client", async () => {
  const locked = await withIntake(lockedIntake, () =>
    resolveSwapContext({ requester: client, loadAnswers: loadLatestIntakeAnswers }));
  assert.equal(locked.isLevothyroxineBreakfastDairyLocked, true, "the med chain must reach the swap path");
  const unlocked = await withIntake(unlockedIntake, () =>
    resolveSwapContext({ requester: client, loadAnswers: loadLatestIntakeAnswers }));
  assert.equal(unlocked.isLevothyroxineBreakfastDairyLocked, false, "no drug: no lock");
});

test("B23-29 (a): with an ACTIVE program, a locked client's breakfast swaps offer no dairy", async () => {
  await setActiveProgram(breakfastProgram);
  const locked = await candidatesFor("LABNEH_LIGHT", lockedIntake);
  assert.ok(locked.length > 0, "some safe swap must still be offered");
  assert.equal(hasDairy(locked), false, `locked breakfast swaps must offer no dairy, got: ${locked.join(", ")}`);
  // The control proves the test discriminates: the same breakfast meal
  // without the drug IS offered dairy.
  const unlocked = await candidatesFor("LABNEH_LIGHT", unlockedIntake);
  assert.equal(hasDairy(unlocked), true, `unlocked breakfast swaps must offer dairy, got: ${unlocked.join(", ")}`);
});

test("B23-29 (b): with NO active program, a locked client is still offered no dairy (fail closed)", async () => {
  await setActiveProgram(null);
  const locked = await candidatesFor("LABNEH_LIGHT", lockedIntake);
  assert.ok(locked.length > 0, "some safe swap must still be offered");
  assert.equal(hasDairy(locked), false, `locked swaps with no known meal must offer no dairy, got: ${locked.join(", ")}`);
  const unlocked = await candidatesFor("LABNEH_LIGHT", unlockedIntake);
  assert.equal(hasDairy(unlocked), true, `unlocked swaps with no known meal must offer dairy, got: ${unlocked.join(", ")}`);
  // Cottage cheese has exactly one equivalent candidate (halloumi), so the
  // fail-closed rule empties the whole list for a locked client.
  const lockedCottage = await candidatesFor("CHEESE_COTTAGE_LOW_FAT", lockedIntake);
  assert.deepEqual(lockedCottage, [], "locked cottage swaps with no known meal must be empty");
  const unlockedCottage = await candidatesFor("CHEESE_COTTAGE_LOW_FAT", unlockedIntake);
  assert.ok(unlockedCottage.includes("HALLOUMI_LIGHT"), `unlocked cottage swaps must offer halloumi, got: ${unlockedCottage.join(", ")}`);
});

test("B23-29 (c): swap-food refuses a dairy target when the source sits in a breakfast meal, even when the request names MAIN_MEAL", async () => {
  await setActiveProgram(breakfastProgram);
  const lockedOut = await withIntake(lockedIntake, () => call(calculateSwapHandler, { user: { id: client.id }, body: {
    current_food_code: "LABNEH_LIGHT", current_portion_g: 150, target_food_code: "HALLOUMI_LIGHT", meal_category: "MAIN_MEAL",
  } }));
  assert.equal(lockedOut.status, 409, JSON.stringify(lockedOut.body));
  assert.equal(lockedOut.body.code, "SWAP_NOT_CLINICALLY_SAFE", JSON.stringify(lockedOut.body));
  // The control proves the pair itself is swappable: the same call without
  // the drug succeeds, so the refusal is the lock, not the meal check.
  const unlockedOut = await withIntake(unlockedIntake, () => call(calculateSwapHandler, { user: { id: client.id }, body: {
    current_food_code: "LABNEH_LIGHT", current_portion_g: 150, target_food_code: "HALLOUMI_LIGHT", meal_category: "MAIN_MEAL",
  } }));
  assert.equal(unlockedOut.status, 200, JSON.stringify(unlockedOut.body));
});

test("B23-29 (d): a breakfast pattern code and the Arabic breakfast name both count as breakfast", async () => {
  await setActiveProgram(null);
  for (const mealContext of ["BREAKFAST_SAVORY", "BREAKFAST_DAIRY_FRUIT", "الفطار"]) {
    const locked = await candidatesFor("LABNEH_LIGHT", lockedIntake, { meal_context: mealContext });
    assert.ok(locked.length > 0, `${mealContext}: some safe swap must still be offered`);
    assert.equal(hasDairy(locked), false, `${mealContext}: locked swaps must offer no dairy, got: ${locked.join(", ")}`);
  }
  const unlocked = await candidatesFor("LABNEH_LIGHT", unlockedIntake, { meal_context: "BREAKFAST_SAVORY" });
  assert.equal(hasDairy(unlocked), true, `unlocked BREAKFAST_SAVORY swaps must offer dairy, got: ${unlocked.join(", ")}`);
});

test("B23-29 (e): a locked client's LUNCH dairy swap is still allowed", async () => {
  await setActiveProgram(lunchProgram);
  const locked = await candidatesFor("LABNEH_LIGHT", lockedIntake);
  assert.ok(locked.length > 0, "some safe swap must still be offered");
  assert.equal(hasDairy(locked), true, `locked lunch swaps must still offer dairy, got: ${locked.join(", ")}`);
});

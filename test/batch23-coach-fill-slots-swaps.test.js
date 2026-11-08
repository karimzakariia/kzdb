import test from "node:test";
import assert from "node:assert/strict";

import { trainingProfileFromAnswers } from "../src/api/services/clientTrainingProfile.js";
import { getSmartExerciseSwaps } from "../src/exercise-swap-engine/index.js";
import {
  getGymRushEquivalentSwap,
  applyGymRushSwapToProgram,
} from "../src/execution-engines/biomechanics-firewall-engine.js";
import { getExerciseV2ByCode } from "../src/exercise-catalog-v2/exercise-catalog-v2.js";
import {
  getExerciseSwapsHandler,
  swapProgramExerciseHandler,
  gymRushSwapHandler,
} from "../src/api/controllers/exercise.controller.js";
import { User, Program, IntakeSubmission } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

/**
 * B23-27 coach-fill slots (swap/fill side): a swap is offered only when the client actually owns
 * what it needs. The generation half already serves zero wrong-equipment exercises; this file
 * pins the swap list, the Gym Rush gate and the editor warning to the same owned-equipment set.
 * Test phone: 01099001180 only.
 */

const TEST_PHONE = "01099001180";
const CLIENT_CODE = "TEST_B27_A_801";
const NO_WRONG_EQUIPMENT = /DUMBBELL|BARBELL|CABLE|MACHINE|KETTLEBELL|GOBLET/;
const FORBIDDEN_LABELS = new Set([
  "DUMBBELL", "BARBELL", "CABLE", "MACHINE", "KETTLEBELL", "GOBLET",
  "RESISTANCE_BAND", "RESISTANCE_BANDS",
]);

function assertNoWrongEquipment(swaps, forbiddenLabels = FORBIDDEN_LABELS) {
  assert.ok(swaps.length > 0, "expected at least one offered swap");
  for (const swap of swaps) {
    assert.doesNotMatch(String(swap.exercise_code), NO_WRONG_EQUIPMENT, "equipment the client does not own");
    assert.ok(!forbiddenLabels.has(String(swap.equipment || "").toUpperCase()), `label ${swap.equipment} needs equipment the client does not own`);
  }
}

// ---- F1: the profile carries the adapter-resolved equipment set ----

test("trainingProfileFromAnswers returns the adapter-resolved equipment set for every setup", () => {
  const cases = [
    [{ training_environment: "home_bodyweight" }, ["BODYWEIGHT"]],
    [{ training_environment: "calisthenics_bands" }, ["BODYWEIGHT", "RESISTANCE_BANDS"]],
    [{ training_environment: "minimal_equipment" }, ["BODYWEIGHT", "RESISTANCE_BANDS", "DUMBBELLS"]],
    [{ training_environment: "home_gym" }, ["BODYWEIGHT", "RESISTANCE_BANDS", "DUMBBELLS", "ADJUSTABLE_BENCH"]],
    // B23-27 Q1: machines-only narrows to selectorized machines + bodyweight for swaps (H7 override).
    [{ training_environment: "machines_only" }, ["SELECTORIZED_MACHINES", "BODYWEIGHT"]],
    [{ training_environment: "commercial_gym" }, ["DUMBBELLS", "BARBELL_AND_PLATES", "CABLE_STATION", "SELECTORIZED_MACHINES", "ROMAN_CHAIR", "BODYWEIGHT"]],
  ];
  for (const [answers, expected] of cases) {
    const profile = trainingProfileFromAnswers(answers);
    assert.deepEqual([...profile.equipment].sort(), [...expected].sort(), answers.training_environment);
    assert.ok(profile.equipment.includes("BODYWEIGHT"), "every owned set includes bodyweight");
  }
});

test("trainingProfileFromAnswers honours an explicitly declared equipment list, even an empty one", () => {
  const explicit = trainingProfileFromAnswers({
    training_environment: "commercial_gym",
    training: { equipment: ["DUMBBELLS", "BARBELL_AND_PLATES"] },
  });
  assert.deepEqual([...explicit.equipment].sort(), ["BARBELL_AND_PLATES", "BODYWEIGHT", "DUMBBELLS"]);

  // An explicitly empty list is the client's own answer: it fails closed on bodyweight only,
  // never silently inherits the full room (same rule as the intake adapter).
  const empty = trainingProfileFromAnswers({
    training_environment: "commercial_gym",
    training: { equipment: [] },
  });
  assert.deepEqual(empty.equipment, ["BODYWEIGHT"]);
});

// ---- F1: the swap list is filtered by the owned set ----

test("a bodyweight-only client is offered no dumbbell/barbell/cable/machine swaps", () => {
  // The handler passes environment GYM for this client (no setup maps home_bodyweight);
  // the owned set must govern anyway.
  for (const code of ["BARBELL_BENCH_PRESS", "BARBELL_BACK_SQUAT", "SEATED_CABLE_ROW"]) {
    const swaps = getSmartExerciseSwaps(code, { environment: "GYM", injuryFlags: [], ownedEquipment: ["BODYWEIGHT"] });
    assertNoWrongEquipment(swaps);
  }
});

test("a minimal-equipment client keeps dumbbell swaps, and a bands-only client keeps the pinned behaviour", () => {
  const minimal = getSmartExerciseSwaps("BARBELL_BENCH_PRESS", {
    environment: "HOME", injuryFlags: [], ownedEquipment: ["BODYWEIGHT", "RESISTANCE_BANDS", "DUMBBELLS"],
  });
  assert.ok(minimal.some((s) => s.exercise_code === "DUMBBELL_BENCH_PRESS"), "dumbbell swaps stay for a client who owns dumbbells");

  const bands = getSmartExerciseSwaps("BARBELL_BACK_SQUAT", {
    environment: "BANDS", injuryFlags: [], ownedEquipment: ["BODYWEIGHT", "RESISTANCE_BANDS"],
  });
  assertNoWrongEquipment(bands, new Set(["DUMBBELL", "BARBELL", "CABLE", "MACHINE", "KETTLEBELL", "GOBLET"]));
});

test("a machines-only client is offered no dumbbell/barbell/cable swaps (H7 override, swap list only)", () => {
  const swaps = getSmartExerciseSwaps("BARBELL_BENCH_PRESS", {
    environment: "GYM", injuryFlags: [], ownedEquipment: ["SELECTORIZED_MACHINES", "BODYWEIGHT"],
  });
  assert.ok(swaps.length > 0, "expected at least one offered swap");
  for (const swap of swaps) {
    assert.doesNotMatch(String(swap.exercise_code), /DUMBBELL|BARBELL|CABLE/, "equipment the client does not own");
    assert.ok(!["DUMBBELL", "BARBELL", "CABLE"].includes(String(swap.equipment || "").toUpperCase()), `label ${swap.equipment} needs equipment the client does not own`);
  }
});

test("without an owned set the swap list keeps its old coarse-environment behaviour", () => {
  const swaps = getSmartExerciseSwaps("BARBELL_BENCH_PRESS", { environment: "HOME", injuryFlags: [] });
  assert.ok(swaps.some((s) => s.exercise_code === "DUMBBELL_BENCH_PRESS"));
});

// ---- Q4 rider: the rotator-cuff record aligns to its ANY_OF set ----

test("ROTATOR_CUFF_EXTERNAL_ROTATION is labelled DUMBBELLS (B23-27 Q4: aligns to the ANY_OF set, fixes the home-client location block)", () => {
  const record = getExerciseV2ByCode("ROTATOR_CUFF_EXTERNAL_ROTATION");
  assert.equal(record.equipment_requirements[0].equipment_code, "DUMBBELLS");
  assert.ok(record.allowed_locations.includes("HOME"));
});

// ---- F2: Gym Rush refuses when the equivalent needs equipment the client does not own ----

test("Gym Rush refuses a dumbbell equivalent for a machines-only client, and a band equivalent for a bodyweight-only client", () => {
  const hack = getGymRushEquivalentSwap("HACK_SQUAT", ["SELECTORIZED_MACHINES", "BODYWEIGHT"]);
  assert.equal(hack.found, false);
  assert.ok(hack.message_ar.includes("غير مسجل"), "refused with the existing not-registered message");

  const legExt = getGymRushEquivalentSwap("LEG_EXTENSION", ["BODYWEIGHT"]);
  assert.equal(legExt.found, false);
  assert.ok(legExt.message_ar.includes("غير مسجل"));

  const lat = getGymRushEquivalentSwap("LAT_PULLDOWN", ["SELECTORIZED_MACHINES", "BODYWEIGHT"]);
  assert.equal(lat.found, false);
});

test("Gym Rush keeps the equivalent when the client owns what it needs, and when no owned set is given", () => {
  assert.equal(getGymRushEquivalentSwap("HACK_SQUAT").found, true);
  const legExt = getGymRushEquivalentSwap("LEG_EXTENSION", ["BODYWEIGHT", "RESISTANCE_BANDS"]);
  assert.equal(legExt.found, true);
  assert.equal(legExt.swap_id, "spanish_squat_banded");
});

function hackSquatProgram() {
  return {
    training_program: {
      weeks: [{ week_number: 1, sessions: [{ exercises: [{ id: "x1", code: "HACK_SQUAT", exercise_code: "HACK_SQUAT", name_ar: "جهاز الهاك سكوات", name_en: "Hack Squat", sets: 3, reps: "10-12", rir: 2 }] }] }],
    },
  };
}

test("applyGymRushSwapToProgram refuses a machines-only client and swaps a full-room client", () => {
  const refused = applyGymRushSwapToProgram(hackSquatProgram(), {
    weekNumber: 1, sessionIndex: 0, exerciseIndex: 0, equipmentKey: "HACK_SQUAT",
    ownedEquipment: ["SELECTORIZED_MACHINES", "BODYWEIGHT"],
  });
  assert.equal(refused.success, false);
  assert.ok(refused.message_ar.includes("غير مسجل"));

  const swapped = applyGymRushSwapToProgram(hackSquatProgram(), {
    weekNumber: 1, sessionIndex: 0, exerciseIndex: 0, equipmentKey: "HACK_SQUAT",
    ownedEquipment: ["DUMBBELLS", "BARBELL_AND_PLATES", "CABLE_STATION", "SELECTORIZED_MACHINES", "ROMAN_CHAIR", "BODYWEIGHT"],
  });
  assert.equal(swapped.success, true);
  assert.equal(swapped.swapped_exercise.code, "BULGARIAN_SPLIT_SQUAT");
});

// ---- Handler cases (DB): the swap endpoints follow the client's owned set ----

const call = async (fn, req) => {
  const out = {};
  await fn(req, { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } });
  return out;
};

let client;
let program;
let mockIntake = { answers: { training_environment: "home_bodyweight" } };
const originalFindOne = IntakeSubmission.findOne;

test.before(async () => {
  const leftovers = await User.findAll({ where: { phone_number: TEST_PHONE } });
  for (const u of leftovers) {
    await Program.destroy({ where: { user_id: u.id } }).catch(() => {});
    await u.destroy().catch(() => {});
  }
  client = await User.create({ client_code: CLIENT_CODE, phone_number: TEST_PHONE, full_name: "B27", role: "CLIENT" });
  program = await Program.create({
    user_id: client.id,
    status: "ACTIVE",
    program_data: { training_program: { weeks: [{ week_number: 1, sessions: [{ exercises: [{ exercise_code: "BARBELL_BENCH_PRESS", sets: 3, reps: "8-12" }] }] }] } },
  });
  IntakeSubmission.findOne = async () => ({ answers: mockIntake });
});

test.after(async () => {
  IntakeSubmission.findOne = originalFindOne;
  await Program.destroy({ where: { user_id: client.id } }).catch(() => {});
  await client?.destroy().catch(() => {});
  await sequelize.close().catch(() => {});
});

test("a bodyweight-only client gets no dumbbell swaps from the swap endpoint", async () => {
  const out = await call(getExerciseSwapsHandler, { user: { id: client.id }, params: { exercise_code: "BARBELL_BENCH_PRESS" }, query: {} });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assertNoWrongEquipment(out.body.swaps);
});

test("the bodyweight-only client cannot pick an unoffered dumbbell swap, but can pick an offered one", async () => {
  const refused = await call(swapProgramExerciseHandler, {
    user: { id: client.id }, params: { programId: program.id },
    body: { sessionIndex: 0, exerciseIndex: 0, newExerciseCode: "DUMBBELL_BENCH_PRESS" },
  });
  assert.equal(refused.status, 409, JSON.stringify(refused.body));

  const offered = await call(getExerciseSwapsHandler, { user: { id: client.id }, params: { exercise_code: "BARBELL_BENCH_PRESS" }, query: {} });
  assert.equal(offered.status, 200, JSON.stringify(offered.body));
  const pick = offered.body.swaps[0].exercise_code;
  const mine = await call(swapProgramExerciseHandler, {
    user: { id: client.id }, params: { programId: program.id },
    body: { sessionIndex: 0, exerciseIndex: 0, newExerciseCode: pick },
  });
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
});

test("the coach can still set any exercise, and Gym Rush follows the program owner's owned set", async () => {
  await client.update({ role: "COACH" });
  const back = await call(swapProgramExerciseHandler, {
    user: { id: client.id }, params: { programId: program.id },
    body: { sessionIndex: 0, exerciseIndex: 0, newExerciseCode: "BARBELL_BENCH_PRESS" },
  });
  assert.equal(back.status, 200, JSON.stringify(back.body));

  const toHack = await call(swapProgramExerciseHandler, {
    user: { id: client.id }, params: { programId: program.id },
    body: { sessionIndex: 0, exerciseIndex: 0, newExerciseCode: "HACK_SQUAT" },
  });
  assert.equal(toHack.status, 200, JSON.stringify(toHack.body));

  mockIntake = { answers: { training_environment: "machines_only" } };
  const refused = await call(gymRushSwapHandler, {
    user: { id: client.id }, params: { programId: program.id },
    body: { weekNumber: 1, sessionIndex: 0, exerciseIndex: 0, equipmentKey: "HACK_SQUAT" },
  });
  assert.equal(refused.status, 400, JSON.stringify(refused.body));

  mockIntake = { answers: { training_environment: "commercial_gym" } };
  const swapped = await call(gymRushSwapHandler, {
    user: { id: client.id }, params: { programId: program.id },
    body: { weekNumber: 1, sessionIndex: 0, exerciseIndex: 0, equipmentKey: "HACK_SQUAT" },
  });
  assert.equal(swapped.status, 200, JSON.stringify(swapped.body));
  assert.equal(swapped.body.swapped_exercise.code, "BULGARIAN_SPLIT_SQUAT");
});

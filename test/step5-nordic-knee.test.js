// A Nordic curl is never offered to an injured knee, and stays available to everyone else.
// Pure engine test: no database.
import test from "node:test";
import assert from "node:assert/strict";
import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";
import { evaluateIntake } from "../src/intake-decision-engine/index.js";
import { buildTrainingMesoCycle } from "../src/training-engine-v2/build-training-mesocycle.js";
import { getSmartExerciseSwaps } from "../src/exercise-swap-engine/index.js";
import { isKneeRuleForbidden, loadsPainfulJoint, swapLoadsJoint } from "../src/execution-engines/joint-safety.js";
import { JOINT_PAIN_SWAP_MATRIX, ownedEquipmentForSetup } from "../src/execution-engines/biomechanics-firewall-engine.js";

const EVAL_CTX = { system_time: "2026-09-21T08:00:00.000Z", assessmentDate: "2026-09-21" };
const NORDIC = /NORDIC/;

function build({ env = "commercial_gym", sex = "male", days = 4, knee = true, pain = 3, equipment = null }) {
  const canonical = adaptIntakePayloadToCanonicalEngine({
    gender: sex, age: "30", height_cm: "175", weight_kg: "78", primary_goal: "muscle_gain", neat_level: "moderate",
    occupation_type: "DESK_OFFICE", dangerous_symptoms: ["NONE"], medical_conditions: { has_conditions: false, selected: [] },
    injuries_map: knee ? { has_injuries: true, selected_areas: ["knee"], pain_level: pain } : { has_injuries: false, selected_areas: [] },
    religion: "MUSLIM", strict_allergies: [], meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
    training_environment: env, training_logistics: { days_per_week: days, experience_level: "INTERMEDIATE" }, recent_training: "ACTIVE",
  });
  const rawIntake = JSON.parse(JSON.stringify(canonical));
  if (equipment) rawIntake.training.equipment = equipment;
  const meso = buildTrainingMesoCycle(evaluateIntake(canonical, EVAL_CTX), { rawIntake, weeksCount: 5 });
  return (meso.weeks || []).flatMap((w) => w.sessions.flatMap((s) => s.exercises));
}

test("the shared knee rule covers every Nordic curl, by code or Arabic name, and only for the knee", () => {
  for (const code of ["NORDIC_HAMSTRING_CURL", "hamstrings_nordic_curl", "REVERSE_NORDIC_CURL", "نورديك كيرل", "نوردك"]) {
    assert.equal(swapLoadsJoint(code, "KNEE"), true, code);
    assert.equal(loadsPainfulJoint(code, "KNEE"), true, code);
    assert.equal(isKneeRuleForbidden(code, 1), true, code);
    assert.equal(swapLoadsJoint(code, "SHOULDER"), false, code);
  }
});

test("the knee pain card offers no Nordic curl", () => {
  assert.ok(!JOINT_PAIN_SWAP_MATRIX.KNEE_PATELLAR.recommended_swaps.some((s) => NORDIC.test(s.id.toUpperCase())));
});

test("server swaps: a knee client is never offered a Nordic curl, a healthy client still is", () => {
  const ownedEquipment = ownedEquipmentForSetup("commercial_gym").concat("ROMAN_CHAIR");
  for (const code of ["SEATED_LEG_CURL", "LYING_LEG_CURL_MACHINE", "SEATED_LEG_CURL_MACHINE"]) {
    for (const flag of ["KNEE", "الركبة", "knee"]) {
      const swaps = getSmartExerciseSwaps(code, { environment: "GYM", injuryFlags: [flag], ownedEquipment });
      assert.ok(!swaps.some((s) => NORDIC.test(s.exercise_code)), `${code} ${flag}`);
    }
  }
  for (const code of ["SEATED_LEG_CURL", "LYING_LEG_CURL_MACHINE"]) {
    const swaps = getSmartExerciseSwaps(code, { environment: "GYM", injuryFlags: [], ownedEquipment });
    assert.ok(swaps.some((s) => s.exercise_code === "NORDIC_HAMSTRING_CURL"), code);
  }
});

test("generated knee plans: no Nordic curl and every hamstring slot filled", () => {
  for (const env of ["commercial_gym", "machines_only", "home_gym", "minimal_equipment", "calisthenics_bands", "home_bodyweight"]) {
    for (const sex of ["male", "female"]) {
      for (const days of [3, 4, 5, 6]) {
        for (const pain of [3, 8]) {
          const label = `${env} ${sex} ${days}d pain ${pain}`;
          const exercises = build({ env, sex, days, pain });
          const hamstring = exercises.filter((e) => e.slot_code === "KNEE_FLEXION");
          assert.ok(hamstring.length > 0, `${label}: no hamstring slot`);
          assert.deepEqual(hamstring.filter((e) => e.held_for_review || !e.exercise_code), [], `${label}: held hamstring slot`);
          assert.ok(!exercises.some((e) => NORDIC.test(e.exercise_code)), `${label}: Nordic served`);
        }
      }
    }
  }
});

test("a Roman chair and no leg curl machine: the knee client gets another move, the healthy one keeps the Nordic", () => {
  for (const equipment of [["ROMAN_CHAIR", "BODYWEIGHT"], ["ROMAN_CHAIR", "BODYWEIGHT", "BARBELL_AND_PLATES"]]) {
    for (const days of [3, 4, 5, 6]) {
      const label = `${equipment.join("+")} ${days}d`;
      const healthy = build({ days, knee: false, equipment });
      assert.ok(healthy.some((e) => NORDIC.test(e.exercise_code)), `${label} healthy`);
      const injured = build({ days, equipment });
      assert.ok(!injured.some((e) => NORDIC.test(e.exercise_code)), `${label} knee`);
      // Another move, or the slot held for the coach where nothing else fits: never a missing row.
      const slots = (list) => list.filter((e) => e.slot_code === "KNEE_FLEXION");
      assert.equal(slots(injured).length, slots(healthy).length, `${label} hamstring slot count`);
      assert.ok(slots(injured).every((e) => e.exercise_code), `${label} hamstring slot`);
    }
  }
});

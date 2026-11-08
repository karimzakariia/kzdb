// B23-02: new ROMAN_CHAIR equipment category ("رومان تشير (قطنية)"), gym-only.
// Fail-first: written before the relabel. On the base the enum/catalog/adapter/
// registry assertions fail, and the mesocycle probes measure the leak:
// gym bodyweight-only clients are served NORDIC_HAMSTRING_CURL 10x +
// GLUTE_BIASED_45_HYPEREXTENSION 5x, and machines-only clients are served
// the hyperextension 5x, although neither owns a Roman chair.
// Pure engine test: no DB resources, no sequelize, no test phone needed.
import test from "node:test";
import assert from "node:assert/strict";
import { EquipmentCode } from "../src/intake-decision-engine/domain/enums.js";
import { EXERCISE_CATALOG_V2 } from "../src/exercise-catalog-v2/exercise-catalog-v2.js";
import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";
import { evaluateIntake } from "../src/intake-decision-engine/index.js";
import { buildTrainingMesoCycle } from "../src/training-engine-v2/build-training-mesocycle.js";
import {
  CANONICAL_SWAP_ALIASES,
  SMART_EXERCISE_SWAP_REGISTRY,
  getSmartExerciseSwaps,
} from "../src/exercise-swap-engine/smart-exercise-swap-registry.js";

const EVAL_CTX = { system_time: "2026-09-21T08:00:00.000Z", assessmentDate: "2026-09-21" };
const TARGETS = ["NORDIC_HAMSTRING_CURL", "GLUTE_BIASED_45_HYPEREXTENSION"];

function buildDecision(env, trainingOverride) {
  const intake = {
    gender: "male",
    age: "30",
    height_cm: "180",
    weight_kg: "80",
    primary_goal: "muscle_gain",
    neat_level: "moderate",
    occupation_type: "DESK_OFFICE",
    dangerous_symptoms: ["NONE"],
    medical_conditions: { has_conditions: false, selected: [] },
    injuries_map: { has_injuries: false, selected_areas: [] },
    religion: "MUSLIM",
    strict_allergies: [],
    meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
    training_environment: env,
    training_logistics: { days_per_week: 3, experience_level: "BEGINNER" },
    recent_training: "ACTIVE",
  };
  if (trainingOverride) intake.training = trainingOverride;
  const canonical = adaptIntakePayloadToCanonicalEngine(intake);
  const decision = evaluateIntake(canonical, EVAL_CTX);
  return { canonical, decision };
}

function runMeso(env, mutate) {
  const { canonical, decision } = buildDecision(env);
  const raw = JSON.parse(JSON.stringify(canonical));
  if (mutate) mutate(raw);
  return buildTrainingMesoCycle(decision, { rawIntake: raw, weeksCount: 5 });
}

function collect(meso) {
  const served = [];
  const held = [];
  const slotEntries = [];
  for (const week of meso.weeks || []) {
    for (const session of week.sessions || []) {
      for (const ex of session.exercises || []) {
        // The session code lives on the session, not the exercise — carry it
        // along so slot accounting can filter by session.
        const entry = { ...ex, session_code: session.session_code };
        (ex.held_for_review ? held : served).push(entry);
        slotEntries.push(entry);
      }
    }
  }
  const servedTargets = served.filter((ex) => TARGETS.includes(ex.exercise_code || ex.code));
  return { served, held, slotEntries, servedTargets };
}

function equipmentCodes(canonical) {
  return (canonical.training?.equipment || []).map((e) => e.equipmentCode || e);
}

test("B23-02 enum gains ROMAN_CHAIR (14 codes)", () => {
  assert.equal(EquipmentCode.ROMAN_CHAIR, "ROMAN_CHAIR");
  assert.equal(Object.keys(EquipmentCode).length, 14);
});

test("B23-02 catalog labels both exercises ROMAN_CHAIR, gym-only", () => {
  const nordic = EXERCISE_CATALOG_V2.exercises.find(
    (e) => e.exercise_code === "NORDIC_HAMSTRING_CURL",
  );
  const hyper = EXERCISE_CATALOG_V2.exercises.find(
    (e) => e.exercise_code === "GLUTE_BIASED_45_HYPEREXTENSION",
  );
  assert.ok(nordic, "NORDIC_HAMSTRING_CURL must exist in the catalog");
  assert.ok(hyper, "GLUTE_BIASED_45_HYPEREXTENSION must exist in the catalog");
  for (const entry of [nordic, hyper]) {
    assert.deepEqual(
      (entry.equipment_requirements || []).map((r) => String(r.equipment_code).toUpperCase()),
      ["ROMAN_CHAIR"],
    );
    assert.deepEqual(entry.allowed_locations, ["GYM", "MIXED"]);
    assert.equal(
      (entry.equipment_requirements || [])[0]?.minimum_load_capacity,
      "LIGHT",
    );
  }
  // The old bodyweight claim is gone from the Nordic's Arabic name.
  assert.ok(!String(nordic.name_ar || "").includes("بوزن الجسم"));
  assert.ok(String(nordic.name_ar || "").includes("رومان تشير"));
});

test("B23-02 mesocycle: gym bodyweight-only client is served 0 targets", () => {
  const meso = runMeso("commercial_gym", (raw) => {
    raw.training.equipment = [];
  });
  const { served, held, slotEntries, servedTargets } = collect(meso);
  assert.equal(servedTargets.length, 0, "no Nordic/hyperextension served to a bodyweight-only gym client");
  // The 15 affected slots (10x KNEE_FLEXION Nordic + 5x HIP_HINGE hyperextension
  // on the base) must still be present as held slots or owned substitutes —
  // the session must never silently lose the row.
  const affectedSlots = slotEntries.filter(
    (ex) => ["KNEE_FLEXION", "HIP_HINGE"].includes(ex.slot_code)
      && ["FULL_BODY_A", "FULL_BODY_B", "FULL_BODY_C"].includes(ex.session_code || ex.sessionCode),
  );
  assert.ok(affectedSlots.length >= 15, `expected the 15 affected slots to survive, got ${affectedSlots.length}`);
  assert.ok(held.length > 0, "held slots exist");
  assert.ok(
    (meso.coach_review_flags || []).length > 0,
    "coach review flags are present",
  );
  // Held slots are coach-fill slots, never a served wrong-equipment exercise.
  for (const ex of held) {
    assert.ok(!TARGETS.includes(ex.exercise_code || ex.code));
  }
  assert.ok(served.length > 0);
});

test("B23-02 mesocycle: machines-only client is served 0 hyperextension", () => {
  const meso = runMeso("machines_only");
  const { servedTargets } = collect(meso);
  assert.equal(servedTargets.length, 0, "no hyperextension served to a machines-only client");
});

test("B23-02 mesocycle: full-room gym unchanged (0 targets)", () => {
  const meso = runMeso("commercial_gym");
  const { served, held, servedTargets } = collect(meso);
  // Base measurement on d75bde4: 100 served, 0 held, 0 target hits. The
  // full-room client owns the Roman chair, but the template never picked
  // either exercise for him on the base, so nothing moves.
  assert.equal(servedTargets.length, 0);
  assert.equal(served.length, 100);
  assert.equal(held.length, 0);
});

test("B23-02 mesocycle: home bodyweight-only unchanged (0 targets)", () => {
  const meso = runMeso("home_bodyweight");
  const { served, held, servedTargets } = collect(meso);
  // Base measurement on d75bde4: 100 served, 0 held, 0 target hits (H8).
  assert.equal(servedTargets.length, 0);
  assert.equal(served.length, 100);
  assert.equal(held.length, 0);
});

test("B23-02 adapter: flat-form gym default includes ROMAN_CHAIR LIGHT", () => {
  const { canonical } = buildDecision("commercial_gym");
  const equipment = canonical.training?.equipment || [];
  const roman = equipment.find((e) => e.equipmentCode === "ROMAN_CHAIR");
  assert.ok(roman, "flat-form full-room gym default must include ROMAN_CHAIR");
  assert.equal(roman.loadCapacity, "LIGHT");
  // The full-room default is now 6 items, not 5.
  assert.equal(equipment.length, 6);
});

test("B23-02 adapter: string 'roman chair' maps to ROMAN_CHAIR", () => {
  const { canonical } = buildDecision("commercial_gym", {
    location: "GYM",
    equipment: ["roman chair"],
  });
  assert.deepEqual(equipmentCodes(canonical), ["ROMAN_CHAIR"]);
  assert.equal(canonical.training.equipment[0].loadCapacity, "LIGHT");
});

test("B23-02 adapter: machines-only stays exactly SELECTORIZED_MACHINES", () => {
  const { canonical } = buildDecision("machines_only");
  assert.deepEqual(equipmentCodes(canonical), ["SELECTORIZED_MACHINES"]);
});

test("B23-02 adapter: no home setup contains ROMAN_CHAIR", () => {
  for (const env of ["home_bodyweight", "calisthenics_bands", "minimal_equipment", "home_gym"]) {
    const { canonical } = buildDecision(env);
    assert.ok(
      !equipmentCodes(canonical).includes("ROMAN_CHAIR"),
      `${env} must not gain ROMAN_CHAIR`,
    );
  }
});

test("B23-02 registry: both codes carry ROMAN_CHAIR + GYM", () => {
  const entries = [];
  for (const key of Object.keys(SMART_EXERCISE_SWAP_REGISTRY)) {
    for (const swap of SMART_EXERCISE_SWAP_REGISTRY[key].swaps || []) {
      if (TARGETS.includes(swap.exercise_code)) entries.push(swap);
    }
  }
  // Base has 3 entries: hyperextension under KAS_GLUTE_BRIDGE, Nordic under
  // SEATED_LEG_CURL and LYING_LEG_CURL_MACHINE.
  assert.equal(entries.length, 3);
  for (const entry of entries) {
    assert.equal(entry.equipment, "ROMAN_CHAIR", entry.exercise_code);
    assert.equal(entry.environment, "GYM", entry.exercise_code);
  }
  const nordics = entries.filter((e) => e.exercise_code === "NORDIC_HAMSTRING_CURL");
  assert.equal(nordics.length, 2);
  for (const entry of nordics) {
    assert.equal(entry.equipment_ar, "رومان تشير (قطنية)");
    assert.ok(!String(entry.name_ar || "").includes("وزن الجسم"));
  }
  // Fallback maps are untouched: they map TO substitution targets, not labels.
  assert.equal(CANONICAL_SWAP_ALIASES["GLUTE_BIASED_45_HYPEREXTENSION"], "KAS_GLUTE_BRIDGE");
  assert.equal(CANONICAL_SWAP_ALIASES["NORDIC_HAMSTRING_CURL"], "SEATED_LEG_CURL");
});

test("B23-02 registry: getSmartExerciseSwaps honours the gym-only label", () => {
  const gymSwaps = getSmartExerciseSwaps("SEATED_LEG_CURL", { environment: "GYM" });
  const nordicGym = gymSwaps.find((s) => s.exercise_code === "NORDIC_HAMSTRING_CURL");
  assert.ok(nordicGym, "Nordic is offered as a swap under GYM");
  assert.equal(nordicGym.equipment, "ROMAN_CHAIR");
  assert.equal(nordicGym.environment, "GYM");

  const homeSwaps = getSmartExerciseSwaps("SEATED_LEG_CURL", { environment: "HOME" });
  assert.ok(
    !homeSwaps.some((s) => s.exercise_code === "NORDIC_HAMSTRING_CURL"),
    "Nordic is hidden from HOME swaps after the relabel",
  );

  const gluteSwaps = getSmartExerciseSwaps("KAS_GLUTE_BRIDGE", { environment: "GYM" });
  const hyperGym = gluteSwaps.find((s) => s.exercise_code === "GLUTE_BIASED_45_HYPEREXTENSION");
  assert.ok(hyperGym, "hyperextension is offered as a swap under GYM");
  assert.equal(hyperGym.equipment, "ROMAN_CHAIR");
  assert.equal(hyperGym.environment, "GYM");
});

test("B23-02 validation: ROMAN_CHAIR is a known EquipmentCode", () => {
  // Same membership check validate-intake.js uses (enumValues(EquipmentCode).
  // includes(...)): once the code is in the enum, intake validation accepts it.
  assert.ok(Object.values(EquipmentCode).includes("ROMAN_CHAIR"));
});

import { describe, it, expect } from "vitest";
import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";
import { evaluateIntake } from "../src/intake-decision-engine/index.js";
import { buildTrainingMesoCycle } from "../src/training-engine-v2/build-training-mesocycle.js";

// B17-2 (#21 RH-11): a gym client with no equipment declaration must fail
// closed on bodyweight only — never silently inherit the full room.
// The live adapter fills equipment for flat-form gym clients, so this probes
// the mesocycle directly: the canonical intake with training.equipment deleted
// (and the no-rawIntake call) is the undeclared direct/legacy caller.

const EVAL_CTX = { system_time: "2026-09-21T08:00:00.000Z", assessmentDate: "2026-09-21" };

function buildDecision() {
  const intake = {
    gender: "male", age: "30", height_cm: "180", weight_kg: "80",
    primary_goal: "muscle_gain", neat_level: "moderate", occupation_type: "DESK_OFFICE",
    dangerous_symptoms: ["NONE"],
    medical_conditions: { has_conditions: false, selected: [] },
    injuries_map: { has_injuries: false, selected_areas: [] },
    religion: "MUSLIM", strict_allergies: [],
    meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
    training_environment: "commercial_gym",
    training_logistics: { days_per_week: 3, experience_level: "BEGINNER" },
    recent_training: "ACTIVE",
  };
  const canonical = adaptIntakePayloadToCanonicalEngine(intake);
  const decision = evaluateIntake(canonical, EVAL_CTX);
  return { canonical, decision };
}

function servedCodes(meso) {
  const codes = [];
  const held = [];
  for (const week of meso.weeks || []) {
    for (const session of week.sessions || []) {
      for (const ex of session.exercises || []) {
        if (ex.held_for_review) held.push(ex.exercise_code || ex.code);
        else codes.push(ex.exercise_code || ex.code);
      }
    }
  }
  return { codes, held };
}

// Any code whose name or definitional equipment needs load beyond bodyweight.
const LOADED_EQUIPMENT = /BARBELL|DUMBBELL|CABLE|MACHINE|SMITH|LAT_PULLDOWN|SEATED_LEG_CURL|CHEST_SUPPORTED_ROW|LEG_PRESS|HACK_SQUAT|HIP_THRUST/;

describe("B17-2 undeclared-equipment gym client (RH-11)", () => {
  it("declared full-room control still serves barbell templates (guards against a vacuous pass)", () => {
    const { canonical, decision } = buildDecision();
    const { codes } = servedCodes(buildTrainingMesoCycle(decision, { rawIntake: canonical, weeksCount: 5 }));
    expect(codes.length).toBeGreaterThan(0);
    expect(codes.filter((c) => /BARBELL/.test(c)).length).toBeGreaterThan(0);
  });

  it("undeclared equipment (key deleted) serves no loaded-equipment exercise", () => {
    const { canonical, decision } = buildDecision();
    const rawUndeclared = JSON.parse(JSON.stringify(canonical));
    delete rawUndeclared.training.equipment;
    expect(Array.isArray(rawUndeclared.training?.equipment)).toBe(false);
    const { codes, held } = servedCodes(buildTrainingMesoCycle(decision, { rawIntake: rawUndeclared, weeksCount: 5 }));
    expect(codes.length).toBeGreaterThan(0);
    expect(codes.filter((c) => LOADED_EQUIPMENT.test(c))).toEqual([]);
    expect(held.filter((c) => LOADED_EQUIPMENT.test(c || ""))).toEqual([]);
  });

  it("no rawIntake at all serves no loaded-equipment exercise", () => {
    const { decision } = buildDecision();
    const { codes } = servedCodes(buildTrainingMesoCycle(decision, { weeksCount: 5 }));
    expect(codes.length).toBeGreaterThan(0);
    expect(codes.filter((c) => LOADED_EQUIPMENT.test(c))).toEqual([]);
  });

  it("declared empty equipment list stays bodyweight-only (existing rule, unchanged)", () => {
    const { canonical, decision } = buildDecision();
    const rawEmpty = JSON.parse(JSON.stringify(canonical));
    rawEmpty.training.equipment = [];
    const { codes } = servedCodes(buildTrainingMesoCycle(decision, { rawIntake: rawEmpty, weeksCount: 5 }));
    expect(codes.length).toBeGreaterThan(0);
    expect(codes.filter((c) => LOADED_EQUIPMENT.test(c))).toEqual([]);
  });
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildClientTargets } from "../src/api/utils/calculateClientTargets.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";
import { completeIntake, ASSESSMENT_CONTEXT } from "./fixtures/complete-intake.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(
  fs.readFileSync(path.join(root, "data/catalogs/core-global-food-batch-v1.json"), "utf8")
);
const EVALUATION_CONTEXT = {
  system_time: new Date(ASSESSMENT_CONTEXT.assessmentDate).toISOString(),
  assessmentDate: ASSESSMENT_CONTEXT.assessmentDate,
};

const TARGET_KEYS = [
  "target_calories_kcal",
  "protein_g",
  "carb_g",
  "fat_g",
  "water_liters",
  "bmr",
  "tdee",
  "activity_factor",
  "diet_framework",
];

test("R3: Parity between buildClientTargets (target-calculation path) and buildMasterEngineV2 on standard intake", () => {
  const answers = completeIntake();
  const evaluationDate = ASSESSMENT_CONTEXT.assessmentDate;

  // 1. Target calculation path
  const calcResult = buildClientTargets({
    answers,
    measurements: {
      weight_kg: answers.body.weightKg,
      height_cm: answers.body.heightCm,
    },
    assessmentDate: evaluationDate,
  });

  // B30-K2: the generator call below must model REAL generation. The
  // published plan is built by program.controller.js, which adapts the raw
  // payload FIRST and passes the ADAPTED canonical intake to the engine.
  // Passing the raw answers instead would feed the engine's third argument
  // with everything the adapter drops (tape measures, bare medical flags)
  // and compare the review path against a call shape production never
  // makes for the published plan. The adapter mutates its input, so it
  // runs on a clone; buildClientTargets clones the answers itself.
  const canonicalIntake = adaptIntakePayloadToCanonicalEngine(structuredClone(answers));

  // 2. Master V2 build path
  const masterResult = buildMasterEngineV2({
    intake: canonicalIntake,
    evaluationContext: {
      system_time: new Date(evaluationDate).toISOString(),
      assessmentDate: evaluationDate,
    },
    nutritionFoodCatalog: CATALOG,
    options: { weeksCount: 5 },
  });

  const masterTargets = masterResult.nutrition_program.targets;
  const masterDecision = masterResult.intake_decision;

  // Assert nutrition targets parity
  for (const key of TARGET_KEYS) {
    assert.deepEqual(
      calcResult.targets[key],
      masterTargets[key],
      `Parity mismatch on target key '${key}': ${calcResult.targets[key]} vs ${masterTargets[key]}`
    );
  }

  // Assert decision status and constraints parity
  assert.equal(
    calcResult.plan_status,
    masterDecision.plan_status,
    "Plan status must match between target calculation path and master V2 path"
  );

  const calcConstraints = (calcResult.hard_constraints || []).map((c) => c.code).sort();
  const masterConstraints = (masterDecision.hard_constraints || []).map((c) => c.code).sort();
  assert.deepEqual(
    calcConstraints,
    masterConstraints,
    "Hard constraints must match exactly between target calculation path and master V2 path"
  );
});

test("R3: Parity on eligible clinical profile (PCOS / Insulin Resistance)", () => {
  const answers = {
    ...completeIntake(),
    medical: {
      ...completeIntake().medical,
      hasPcos: true,
      hasInsulinResistance: true,
    },
  };
  const evaluationDate = ASSESSMENT_CONTEXT.assessmentDate;

  const calcResult = buildClientTargets({
    answers,
    measurements: {
      weight_kg: answers.body.weightKg,
      height_cm: answers.body.heightCm,
    },
    assessmentDate: evaluationDate,
  });

  // B30-K2: same adapted-intake model as the standard test above (see its
  // comment): real generation adapts first. This fixture sets bare
  // medical.hasPcos / hasInsulinResistance flags on a canonical-shaped
  // object — a shape no real input carries. The real form carries PCOS as
  // medical_conditions.female_cases.is_pcos, which the adapter maps to a
  // medical.conditions PCOS entry (the engine's live signal); the bare
  // flags are dropped by the adapter, so the adapted intake carries no
  // PCOS signal and both paths correctly produce the balanced framework.
  // The framework pin below documents that, not a clinical judgement:
  // the real-shape PCOS case is covered by the form-shape test at the
  // end of this file, where both paths must give TARGETED_LOW_CARB.
  const canonicalIntake = adaptIntakePayloadToCanonicalEngine(structuredClone(answers));
  const masterResult = buildMasterEngineV2({
    intake: canonicalIntake,
    evaluationContext: {
      system_time: new Date(evaluationDate).toISOString(),
      assessmentDate: evaluationDate,
    },
    nutritionFoodCatalog: CATALOG,
    options: { weeksCount: 5 },
  });

  const masterTargets = masterResult.nutrition_program.targets;
  for (const key of TARGET_KEYS) {
    assert.deepEqual(
      calcResult.targets[key],
      masterTargets[key],
      `Clinical parity mismatch on '${key}'`
    );
  }

  assert.equal(
    calcResult.targets.diet_framework,
    "BALANCED_HIGH_PROTEIN",
    "This synthetic fixture's bare PCOS flags do not survive adaptation, so both paths produce the balanced framework"
  );
  assert.equal(
    masterTargets.diet_framework,
    "BALANCED_HIGH_PROTEIN",
    "This synthetic fixture's bare PCOS flags do not survive adaptation, so both paths produce the balanced framework"
  );
});

test("R3: Both paths agree on MEDICAL_REVIEW_REQUIRED for high-risk clinical intake (Type 1 Diabetes)", () => {
  const answers = {
    ...completeIntake(),
    medical: {
      ...completeIntake().medical,
      conditions: [{ conditionCode: "TYPE_1_DIABETES" }],
    },
  };
  const evaluationDate = ASSESSMENT_CONTEXT.assessmentDate;

  // Master V2 build path flags MEDICAL_REVIEW_REQUIRED in intake_decision.
  // B30-K2: same adapted-intake model as the tests above — real generation
  // adapts first (program.controller.js).
  const canonicalIntake = adaptIntakePayloadToCanonicalEngine(structuredClone(answers));
  const masterResult = buildMasterEngineV2({
    intake: canonicalIntake,
    evaluationContext: {
      system_time: new Date(evaluationDate).toISOString(),
      assessmentDate: evaluationDate,
    },
    nutritionFoodCatalog: CATALOG,
    options: { weeksCount: 5 },
  });
  assert.equal(
    masterResult.intake_decision.plan_status,
    "MEDICAL_REVIEW_REQUIRED",
    "Master engine V2 must evaluate Type 1 diabetes to MEDICAL_REVIEW_REQUIRED"
  );

  // Target calculation path refuses with matching MEDICAL_REVIEW_REQUIRED code
  assert.throws(
    () => {
      buildClientTargets({
        answers,
        measurements: {
          weight_kg: answers.body.weightKg,
          height_cm: answers.body.heightCm,
        },
        assessmentDate: evaluationDate,
      });
    },
    (err) => err.code === "MEDICAL_REVIEW_REQUIRED"
  );
});

// B30-K2: the clinical intent the synthetic PCOS test above can no longer
// pin — a real PCOS client MUST get TARGETED_LOW_CARB on both paths. The
// real intake form carries PCOS as medical_conditions.female_cases.is_pcos,
// which the adapter maps to a medical.conditions PCOS entry (the engine's
// live signal). This test uses that real shape (flat form payload, like
// the K2 test's trial persona) so the framework assertion is about
// production behaviour, not about a fixture shape the adapter drops.
// Proven by probe 2026-11-14: both paths give 2201 kcal / TARGETED_LOW_CARB.
test("R3: Parity on a real-shape PCOS intake (female_cases.is_pcos) — TARGETED_LOW_CARB on both paths", () => {
  const answers = {
    gender: "female",
    age: "36",
    date_of_birth: "1990-01-15",
    height_cm: "178",
    weight_kg: "82",
    circumferences: { waist_cm: "88" },
    primary_goal: "general_health",
    neat_level: "moderate",
    occupation_type: "DESK_OFFICE",
    medical_conditions: {
      has_conditions: true,
      selected: ["PCOS"],
      female_cases: { is_pcos: true },
    },
    injuries_map: { has_injuries: false, selected_areas: ["none"] },
    religion: "MUSLIM",
    strict_allergies: ["none"],
    meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
    training_environment: "commercial_gym",
    training_logistics: { days_per_week: 3, experience_level: "intermediate" },
    recent_training: "ACTIVE",
  };
  const evaluationDate = ASSESSMENT_CONTEXT.assessmentDate;

  const calcResult = buildClientTargets({
    answers,
    measurements: {
      weight_kg: 82,
      height_cm: 178,
      age: 36,
    },
    assessmentDate: evaluationDate,
  });

  const canonicalIntake = adaptIntakePayloadToCanonicalEngine(structuredClone(answers));
  const masterResult = buildMasterEngineV2({
    intake: canonicalIntake,
    evaluationContext: {
      system_time: new Date(evaluationDate).toISOString(),
      assessmentDate: evaluationDate,
    },
    nutritionFoodCatalog: CATALOG,
    options: { weeksCount: 5 },
  });

  const masterTargets = masterResult.nutrition_program.targets;
  for (const key of TARGET_KEYS) {
    assert.deepEqual(
      calcResult.targets[key],
      masterTargets[key],
      `Real-shape PCOS parity mismatch on '${key}'`
    );
  }
  assert.equal(
    calcResult.targets.diet_framework,
    "TARGETED_LOW_CARB",
    "A real-shape PCOS intake must resolve to TARGETED_LOW_CARB on the review path"
  );
  assert.equal(
    masterTargets.diet_framework,
    "TARGETED_LOW_CARB",
    "A real-shape PCOS intake must resolve to TARGETED_LOW_CARB on the generation path"
  );
});

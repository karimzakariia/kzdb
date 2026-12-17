import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { targetsFor } from "./culinary-pipeline-helper.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(
  fs.readFileSync(path.join(root, "data/catalogs/core-global-food-batch-v1.json"), "utf8")
);
const EVALUATION_CONTEXT = {
  system_time: "2026-07-14T00:00:00.000Z",
  assessmentDate: "2026-07-14",
};

test("S2-5/B37-2: a manual INTERMITTENT_FASTING choice is ignored for a Type 1 diabetic (the path was dead and is removed)", () => {
  const intake = {
    primary_goal: "FAT_LOSS",
    gender: "male",
    date_of_birth: "1990-01-15",
    weight_kg: 85,
    height_cm: 180,
    training_logistics: { days_per_week: 3, experience_level: "beginner" },
    recent_training: "ACTIVE",
    training_environment: "commercial_gym",
    nutrition: {
      dietFramework: "INTERMITTENT_FASTING",
    },
    medical_conditions: {
      selected: ["diabetes"],
      diabetes: {
        type: "type1",
        uses_insulin: true,
      },
    },
  };

  // H4: a Type 1 diabetic is withheld, so the master object ships no
  // targets. The fasting rejection is computed in the targets layer; it is
  // checked there.
  const { targets } = targetsFor(intake, EVALUATION_CONTEXT);

  assert.ok(targets, "Nutrition targets must be present");

  // The manual choice never reaches the framework: nothing in the form,
  // the adapter, or any caller produced it, and B37-2 removed the reader.
  assert.notEqual(
    targets.diet_framework,
    "INTERMITTENT_FASTING",
    "a manual choice must not put a Type 1 diabetic on fasting"
  );
  assert.equal(targets.diet_framework_conflict, null);
});

test("S2-5/B37-2: a healthy client who picks fasting on the form gets it without conflict", () => {
  const intake = {
    primary_goal: "FAT_LOSS",
    gender: "male",
    date_of_birth: "1990-01-15",
    weight_kg: 85,
    height_cm: 180,
    training_logistics: { days_per_week: 3, experience_level: "beginner" },
    recent_training: "ACTIVE",
    training_environment: "commercial_gym",
    meal_structure: { meals_count: "3_meals", intermittent_fasting: "16_8" },
    medical_conditions: {
      selected: [],
    },
  };

  const program = buildMasterEngineV2({
    intake,
    evaluationContext: EVALUATION_CONTEXT,
    nutritionFoodCatalog: CATALOG,
  });

  const targets = program.nutrition_program?.targets;
  assert.ok(targets, "Nutrition targets must be present");
  assert.equal(targets.diet_framework, "INTERMITTENT_FASTING");
  assert.equal(targets.diet_framework_conflict, null);
});

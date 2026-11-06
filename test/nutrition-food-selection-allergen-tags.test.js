// Selection-stage allergen tags (B2-ALLERGEN): oats and fava must be rejected
// at SELECTION for the clients whose restrictions forbid them — not only at
// the later culinary safety stage. Grounded in the intake adapter's actual
// output (probe-p4-adapter.mjs): a real form celiac client reaches selection
// with allergies {GLUTEN_CELIAC, WHEAT, GLUTEN} and EMPTY intolerances, and
// a real form favism client with allergies {FAVISM_G6PD} and EMPTY
// intolerances and disliked foods. So oats needs the GLUTEN tag on BOTH
// fields (allergen: fires for the real form client; intolerance: fires for
// a directly-declared GLUTEN intolerance, as bread/pasta already carry),
// and fava/foul need the two favism allergy spellings the codebase actually
// emits: FAVISM_G6PD (form pill) and G6PD_FAVISM (canonical persona 3).
// No favism intolerance string exists anywhere in the codebase, so the
// fava intolerance_tags stay empty — inventing one would be a guess.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";
import { evaluateIntake } from "z-coaching-intake-decision-engine";
import { buildNutritionEnergyTarget } from "z-coaching-intake-decision-engine/nutrition-energy-target";
import * as foodSelectionApi from "z-coaching-intake-decision-engine/nutrition-food-selection";
import { buildNutritionMacroTargets } from "z-coaching-intake-decision-engine/nutrition-macro-targets";
import { buildNutritionMealAssemblyBlueprint } from "z-coaching-intake-decision-engine/nutrition-meal-assembly-blueprint";
import { buildNutritionMealDistribution } from "z-coaching-intake-decision-engine/nutrition-meal-distribution";
import { buildNutritionPlanningSnapshot } from "z-coaching-intake-decision-engine/nutrition-planning-snapshot";

const { buildNutritionFoodSelection } = foodSelectionApi;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));
const EVAL_CTX = JSON.parse(readFileSync(new URL("../examples/evaluation-context.json", import.meta.url), "utf8"));

// The flat public form payload (same shape the form posts, as in
// test/intake-form-gaps.test.js): a 41-year-old man, fat loss, intermediate,
// 4 days a week, commercial gym.
const FLAT = {
  gender: "male", age: "41", height_cm: "176", weight_kg: "88",
  circumferences: { neck_cm: "40", waist_cm: "96", hips_cm: "100" },
  primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE",
  dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: ["none"] },
  injuries_map: { has_injuries: false, selected_areas: ["none"] },
  religion: "MUSLIM",
  meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
  training_logistics: { days_per_week: 4, experience_level: "intermediate" },
  recent_training: "ACTIVE", training_environment: "commercial_gym",
  strict_allergies: [],
};

function buildRealPipelineSelection(intake) {
  const intakeDecision = evaluateIntake(intake, EVAL_CTX);
  const snapshot = buildNutritionPlanningSnapshot({ intake, evaluationContext: EVAL_CTX, intakeDecision });
  const energyTarget = buildNutritionEnergyTarget(snapshot);
  const macroTargets = buildNutritionMacroTargets({ nutritionPlanningSnapshot: snapshot, nutritionEnergyTarget: energyTarget });
  const mealDistribution = buildNutritionMealDistribution({ nutritionPlanningSnapshot: snapshot, nutritionMacroTargets: macroTargets });
  const blueprint = buildNutritionMealAssemblyBlueprint({ nutritionPlanningSnapshot: snapshot, nutritionMealDistribution: mealDistribution });
  const selection = buildNutritionFoodSelection({ nutritionPlanningSnapshot: snapshot, nutritionMealAssemblyBlueprint: blueprint, nutritionFoodCatalog: CATALOG });
  return { snapshot, selection };
}

// Where one food code lands across every slot of a selection: how often it
// was a candidate, how often it was selected, and every rejection it drew.
function placement(selection, code) {
  const out = { candidates: 0, selected: 0, rejected: [] };
  for (const meal of selection.meals || []) {
    for (const slot of meal.slots || []) {
      if ((slot.candidate_food_codes || []).includes(code)) out.candidates += 1;
      if ((slot.selected_food_codes || []).includes(code)) out.selected += 1;
      for (const food of slot.rejected_foods || []) {
        if (food.food_code === code) out.rejected.push(food.reason_codes || []);
      }
    }
  }
  return out;
}

test("celiac client: oats rejected at selection with ALLERGY_EXCLUDED, never selected", () => {
  const { selection } = buildRealPipelineSelection(
    adaptIntakePayloadToCanonicalEngine({ ...FLAT, strict_allergies: ["gluten_celiac"] }),
  );
  const oats = placement(selection, "OATS_ROLLED_DRY");
  assert.equal(oats.selected, 0, "a celiac client must never be served oats at selection");
  assert.ok(oats.rejected.length > 0, "oats must be rejected at selection for a celiac client");
  for (const codes of oats.rejected) {
    assert.ok(
      codes.includes("ALLERGY_EXCLUDED"),
      `oats must be rejected with ALLERGY_EXCLUDED for a celiac client, got: ${codes.join(",")}`,
    );
  }
});

test("GLUTEN intolerance client: oats rejected at selection with INTOLERANCE_EXCLUDED", () => {
  const intake = adaptIntakePayloadToCanonicalEngine({ ...FLAT });
  intake.nutrition.intolerances = [{ substance: "GLUTEN", severity: "SEVERE", medicallyDiagnosed: true, notes: null }];
  const { selection } = buildRealPipelineSelection(intake);
  const oats = placement(selection, "OATS_ROLLED_DRY");
  assert.equal(oats.selected, 0, "a GLUTEN-intolerant client must never be served oats at selection");
  assert.ok(oats.rejected.length > 0, "oats must be rejected at selection for a GLUTEN-intolerant client");
  for (const codes of oats.rejected) {
    assert.ok(
      codes.includes("INTOLERANCE_EXCLUDED"),
      `oats must be rejected with INTOLERANCE_EXCLUDED for a GLUTEN-intolerant client, got: ${codes.join(",")}`,
    );
  }
});

test("favism client: fava rejected at selection with ALLERGY_EXCLUDED, never a candidate", () => {
  // A legume pattern (BREAKFAST_LEGUME / MAIN_LEGUME) is only tried when no
  // animal protein is eligible, so the favism client must also be vegetarian
  // for fava to reach a candidate slot at all.
  const { selection } = buildRealPipelineSelection(
    adaptIntakePayloadToCanonicalEngine({ ...FLAT, dietary_preference: "vegetarian", strict_allergies: ["favism_g6pd"] }),
  );
  const fava = placement(selection, "FAVA_BEANS_MATURE_COOKED");
  assert.equal(fava.selected, 0, "a favism client must never be served fava at selection");
  assert.equal(fava.candidates, 0, "fava must not even stay eligible for a favism client");
  assert.ok(fava.rejected.length > 0, "fava must be rejected at selection for a favism client");
  for (const codes of fava.rejected) {
    assert.ok(
      codes.includes("ALLERGY_EXCLUDED"),
      `fava must be rejected with ALLERGY_EXCLUDED for a favism client, got: ${codes.join(",")}`,
    );
  }
});

test("canonical favism client (G6PD_FAVISM spelling): fava rejected with ALLERGY_EXCLUDED", () => {
  // Persona 3 of the comprehensive simulation carries allergies
  // G6PD_FAVISM + LEGUMES. The full persona shape cannot be used here: its
  // LEGUMES allergy and legume dislikes reject every legume, which makes
  // the legume patterns infeasible, so fava never reaches a candidate slot
  // for that exact shape (it is protected earlier, by pattern choice). The
  // G6PD_FAVISM spelling itself is proven in isolation: a vegetarian client
  // carrying only that allergy still gets the legume patterns, and fava is
  // rejected there with ALLERGY_EXCLUDED.
  const intake = adaptIntakePayloadToCanonicalEngine({ ...FLAT, dietary_preference: "vegetarian" });
  // Append (do not replace): the vegetarian disliked codes must stay, or
  // animal protein becomes eligible again and no legume pattern is tried.
  intake.nutrition.allergies = [
    ...intake.nutrition.allergies,
    { substance: "G6PD_FAVISM", medicallyConfirmed: false },
  ];
  const { selection } = buildRealPipelineSelection(intake);
  const fava = placement(selection, "FAVA_BEANS_MATURE_COOKED");
  assert.equal(fava.selected, 0, "a canonical favism client must never be served fava at selection");
  assert.ok(fava.rejected.length > 0, "fava must be rejected at selection for a canonical favism client");
  for (const codes of fava.rejected) {
    assert.ok(
      codes.includes("ALLERGY_EXCLUDED"),
      `fava must be rejected with ALLERGY_EXCLUDED for a G6PD_FAVISM client, got: ${codes.join(",")}`,
    );
  }
});

test("control clients still get oats and fava at selection (no over-blocking)", () => {
  const control = buildRealPipelineSelection(adaptIntakePayloadToCanonicalEngine({ ...FLAT }));
  const oats = placement(control.selection, "OATS_ROLLED_DRY");
  assert.ok(oats.selected > 0, "the control must still be served oats, or the rejection tests prove nothing");

  const vegControl = buildRealPipelineSelection(
    adaptIntakePayloadToCanonicalEngine({ ...FLAT, dietary_preference: "vegetarian" }),
  );
  const fava = placement(vegControl.selection, "FAVA_BEANS_MATURE_COOKED");
  assert.ok(fava.candidates > 0, "the vegetarian control must still have fava as an eligible candidate");
  assert.equal(fava.rejected.length, 0, "the vegetarian control must not reject fava");
});

test("foul reference row carries the same favism allergen tags as fava", () => {
  // FOUL_MUDAMMAS is a reference_item, never a selection candidate (the
  // builder reads catalog.items only), so its tags are verified at the data
  // level: any consumer of the reference table must see the favism tag.
  const foul = (CATALOG.reference_items || []).find((item) => item.food_code === "FOUL_MUDAMMAS");
  assert.ok(foul, "FOUL_MUDAMMAS must exist in reference_items");
  assert.deepEqual(foul.tags.allergen_tags, ["FAVISM_G6PD", "G6PD_FAVISM"]);
  assert.deepEqual(foul.tags.intolerance_tags, []);
});

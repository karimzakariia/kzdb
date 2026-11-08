import test from "node:test";
import assert from "node:assert/strict";

import {
  canonicalMacros,
  loadCanonicalTable,
  resolveFood,
} from "../src/nutrition-food-catalog/canonical-food-table.js";
import { FOOD_SWAP_DATABASE } from "../src/nutrition-meal-context-v2/build-culinary-meals.js";
import { FOOD_DATABASE } from "../frontend/src/utils/foodSwapEngine.js";

/**
 * B23-16: the oat/fava allergy net must be carried by the selection data
 * itself in the swap stages, not by parallel hand-kept flags. The three
 * views of a food — the canonical catalog's tags, the generator's flags,
 * and the web swap engine's flags — must agree, and the two server codes
 * that had no mapping at all (FAVA_BEANS, ROLLED_OATS_RAW) must resolve
 * to their safety subjects with the plain row's values.
 */
test("B23-16: oats — catalog tags, generator flags and web flags agree", () => {
  const table = loadCanonicalTable();
  const row = table.items.find((r) => r.food_code === "OATS_ROLLED_DRY");
  assert.ok(row, "OATS_ROLLED_DRY row must exist");
  assert.ok(row.tags.allergen_tags.includes("GLUTEN"), "catalog oats must carry the GLUTEN tag");
  assert.ok(row.tags.intolerance_tags.includes("GLUTEN"), "catalog oats must carry the GLUTEN intolerance tag");
  assert.equal(FOOD_SWAP_DATABASE.ROLLED_OATS.is_gluten_free, false, "generator oats must not be gluten-free");
  assert.equal(FOOD_DATABASE.ROLLED_OATS_RAW.is_gluten_free, false, "web oats must not be gluten-free");
});

test("B23-16: fava — catalog tags, generator flags and web flags agree", () => {
  const table = loadCanonicalTable();
  const row = table.items.find((r) => r.food_code === "FAVA_BEANS_MATURE_COOKED");
  assert.ok(row, "FAVA_BEANS_MATURE_COOKED row must exist");
  assert.ok(row.tags.allergen_tags.includes("FAVISM_G6PD"), "catalog fava must carry the FAVISM_G6PD tag");
  assert.equal(FOOD_SWAP_DATABASE.FOUL_MUDAMMAS.is_fava, true, "generator foul must be fava");
  assert.equal(FOOD_SWAP_DATABASE.FOUL_MUDAMMAS.is_legume, true, "generator foul must be a legume");
  assert.equal(FOOD_DATABASE.FAVA_BEANS.is_legume, true, "web fava must be a legume");
});

test("B23-16: the unmapped server codes resolve with the plain row's values", () => {
  // FAVA_BEANS is judged as the foul dish (safety) but keeps the plain
  // beans' values (110 kcal, not the seasoned dish's).
  assert.equal(resolveFood("FAVA_BEANS")?.food_code, "FAVA_BEANS_MATURE_COOKED");
  assert.equal(canonicalMacros("FAVA_BEANS")?.calories_kcal, 110);
  // ROLLED_OATS_RAW is judged as rolled oats and keeps the dry oats' values.
  assert.equal(resolveFood("ROLLED_OATS_RAW")?.food_code, "OATS_ROLLED_DRY");
  assert.equal(canonicalMacros("ROLLED_OATS_RAW")?.calories_kcal, 378.87);
});

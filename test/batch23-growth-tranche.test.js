// B23-17 growth tranche: 48 single foods (49 minus EGGPLANT_RAW, excluded per
// Karim's 2026-11-08 palatability/coherence rule — raw eggplant is not served
// raw) + the 5 B7 swap items registered in both swap registries.
// Runs under plain node. FAIL-FIRST: written before the catalog grows.
import test from "node:test";
import assert from "node:assert/strict";

import { loadCanonicalTable } from "../src/nutrition-food-catalog/canonical-food-table.js";
import { SMART_SWAP_REGISTRY } from "../src/nutrition-swap-engine-v2/swap-pool-registry.js";
import { FOOD_DATABASE } from "../frontend/src/utils/foodSwapEngine.js";

// The 48 new foods, in JSON insertion order.
const B23_GROWTH_CODES = [
  "SHRIMP_COOKED",
  "SARDINES_ATLANTIC_CANNED_OIL_DRAINED",
  "LAMB_LEG_ROASTED_LEAN",
  "BEEF_LIVER_PAN_FRIED",
  "GOAT_COOKED",
  "SEA_BASS_COOKED",
  "WHITE_KIDNEY_BEANS_COOKED",
  "RED_KIDNEY_BEANS_COOKED",
  "TOFU_RAW",
  "BROWN_RICE_COOKED",
  "BULGUR_COOKED",
  "CORN_YELLOW_COOKED",
  "COUSCOUS_COOKED",
  "VERMICELLI_COOKED",
  "TOAST_WHITE",
  "LETTUCE_GREEN_LEAF_RAW",
  "SPINACH_RAW",
  "BROCCOLI_RAW",
  "CAULIFLOWER_RAW",
  "ZUCCHINI_RAW",
  "GREEN_BEANS_RAW",
  "PEAS_GREEN_RAW",
  "MUSHROOMS_WHITE_RAW",
  "CABBAGE_RAW",
  "MANGO_RAW",
  "GRAPES_RED_RAW",
  "FIG_RAW",
  "POMEGRANATE_RAW",
  "PEACH_RAW",
  "PLUM_RAW",
  "PEAR_RAW",
  "KIWI_RAW",
  "PINEAPPLE_RAW",
  "CHERRY_RAW",
  "APRICOT_RAW",
  "MELON_CANTALOUPE_RAW",
  "KARISH_CHEESE",
  "FETA_CHEESE",
  "CHEDDAR_CHEESE",
  "MILK_WHOLE",
  "KEFIR",
  "WALNUTS_RAW",
  "CASHEWS_RAW",
  "PISTACHIOS_RAW",
  "HAZELNUTS_RAW",
  "PEANUTS_RAW",
  "FLAXSEEDS",
  "OLIVES_RIPE_CANNED",
];

// The 5 B7 swap items (coordinator-confirmed Q7).
const B7_FIVE = [
  "SALMON_ATLANTIC_COOKED",
  "TILAPIA_COOKED",
  "KING_MACKEREL_COOKED",
  "CHICKEN_THIGH_COOKED",
  "SKIM_MILK",
];

const FDC_PATTERN = /^FDC:(\d+) \| DATA_TYPE:(SR_LEGACY|FOUNDATION_FOOD|FNDDS) \| DESCRIPTION:(.+) \| ENERGY_NUTRIENT_ID:(\d+) \| FIBER_NUTRIENT_ID:(\d+)$/u;

function itemByCode(table, code) {
  const item = table.items.find((entry) => entry.food_code === code);
  assert.ok(item, code);
  return item;
}

test("B23-17: catalog holds 78 active items (29 + 48 + 1)", () => {
  const table = loadCanonicalTable();
  assert.equal(table.items.length, 78);
  assert.equal(table.items_count, 78);
  assert.equal(table.active_items_count, 78);
  assert.ok(table.items.every((item) => item.is_active));
});

test("B23-17: all 48 new codes are present", () => {
  const table = loadCanonicalTable();
  for (const code of B23_GROWTH_CODES) itemByCode(table, code);
});

test("B23-17: every new item carries a verified source (FDC, or the documented karish/kefir exceptions)", () => {
  const table = loadCanonicalTable();
  for (const code of B23_GROWTH_CODES) {
    const item = itemByCode(table, code);
    assert.equal(item.source.type, "FOOD_COMPOSITION_DATABASE", code);
    assert.equal(item.source.checked_date, "2026-11-08", code);
    if (code === "KARISH_CHEESE") {
      // Documented exception (coordinator Q4): no USDA entry exists for karish.
      // Values are the National Nutrition Institute's own peer-reviewed analysis
      // of 200 Egyptian market samples (Ghada et al. 2004, Table 1); the NNI
      // 2006 tables book itself is not publicly available online.
      assert.equal(item.source.name, "Egyptian Food Composition Tables (National Nutrition Institute)", code);
      assert.ok(item.source.reference.startsWith("EGYPTIAN_FCT:Kareish cheese"), code);
      continue;
    }
    if (code === "KEFIR") {
      // Documented exception (coordinator Q4): no generic kefir exists in USDA
      // SR Legacy (only branded LIFEWAY low-fat) or Foundation. Values are the
      // ANSES Ciqual (France) national composition table for plain kefir.
      // The LIFEWAY low-fat values are a different (low-fat) product; the
      // yogurt equivalence is nutritionally wrong for kefir and was not used.
      assert.equal(item.source.name, "Ciqual (ANSES, France)", code);
      assert.ok(item.source.reference.startsWith("CIQUAL:Kefir, plain"), code);
      continue;
    }
    assert.equal(item.source.name, "USDA FoodData Central", code);
    assert.ok(FDC_PATTERN.test(item.source.reference), code);
  }
  // Vermicelli: documented same-dough equivalent (coordinator Q3) — no cooked
  // wheat vermicelli entry exists in SR Legacy, so plain cooked enriched pasta
  // (same wheat dough, thinner shape) is used and the reference says so.
  const verm = itemByCode(table, "VERMICELLI_COOKED");
  assert.ok(verm.source.reference.includes("Pasta, cooked, enriched, without added salt"), "VERMICELLI_COOKED");
});

test("B23-17: the five B7 swap items resolve in the server registry (54 -> 56)", () => {
  assert.equal(SMART_SWAP_REGISTRY.length, 56);
  const codes = new Set(SMART_SWAP_REGISTRY.map((entry) => entry.food_code));
  for (const code of B7_FIVE) assert.ok(codes.has(code), code);
});

test("B23-17: the five B7 swap items resolve in the frontend database", () => {
  for (const code of B7_FIVE) assert.ok(code in FOOD_DATABASE, code);
});

test("B23-17: new swap groups are correct substitutes", () => {
  const table = loadCanonicalTable();
  const byGroup = new Map(table.swap_groups.map((g) => [g.group_code, g]));
  // Nuts and seeds: one small handful portion, same role in the meal.
  assert.deepEqual(byGroup.get("NUTS_SEEDS").active_item_codes, [
    "CASHEWS_RAW",
    "FLAXSEEDS",
    "HAZELNUTS_RAW",
    "PEANUTS_RAW",
    "PISTACHIOS_RAW",
    "WALNUTS_RAW",
  ]);
  assert.equal(byGroup.get("NUTS_SEEDS").food_class, "ADDED_FAT");
  // Red meat: lamb and goat only. Liver is NOT a substitute for them (offal,
  // different taste and role) so it stays non-swappable, like beef.
  assert.deepEqual(byGroup.get("RED_MEAT").active_item_codes, [
    "GOAT_COOKED",
    "LAMB_LEG_ROASTED_LEAN",
  ]);
  assert.equal(byGroup.get("RED_MEAT").food_class, "ANIMAL_PROTEIN");
  // Lean fish and seafood join the lean protein group.
  assert.deepEqual(byGroup.get("LEAN_ANIMAL_PROTEIN").active_item_codes, [
    "CHICKEN_BREAST_ROASTED_SKINLESS",
    "CHICKEN_THIGH_COOKED",
    "KING_MACKEREL_COOKED",
    "SALMON_ATLANTIC_COOKED",
    "SARDINES_ATLANTIC_CANNED_OIL_DRAINED",
    "SEA_BASS_COOKED",
    "SHRIMP_COOKED",
    "TILAPIA_COOKED",
    "TUNA_LIGHT_CANNED_WATER_DRAINED",
  ]);
  // Raw vegetables grow by 9 (eggplant excluded: raw eggplant is not palatable).
  // EGG-01: grilled eggplant joins the vegetable swap pool as the 13th member.
  assert.equal(byGroup.get("RAW_VEGETABLES").active_item_codes.length, 13);
  assert.equal(byGroup.get("WHOLE_FRUITS").active_item_codes.length, 15);
  assert.equal(byGroup.get("COOKED_STARCHES").active_item_codes.length, 8);
  assert.equal(byGroup.get("COOKED_LEGUMES").active_item_codes.length, 6);
  assert.equal(byGroup.get("PLAIN_DAIRY_PROTEIN").active_item_codes.length, 9);
  assert.equal(byGroup.get("COOKING_OILS").active_item_codes.length, 3);
  assert.equal(byGroup.get("BREAKFAST_STARCHES").active_item_codes.length, 3);
  assert.equal(table.swap_groups.length, 10);
});

test("B23-17: meal coherence — heavy red meats and liver serve only as mains", () => {
  // Karim's rule 2026-11-08: a food that only fits because the class template
  // allows it does NOT go in that meal. Roast lamb, goat and liver are heavy
  // main-dish meats — not a light evening meal and not a snack.
  const table = loadCanonicalTable();
  for (const code of ["LAMB_LEG_ROASTED_LEAN", "GOAT_COOKED", "BEEF_LIVER_PAN_FRIED"]) {
    assert.deepEqual(
      itemByCode(table, code).compatible_pattern_codes,
      ["MAIN_CLASSIC", "EVENING_CLASSIC"],
      code,
    );
  }
});

test("B23-17: meal coherence — fresh fish and shrimp do not land in snacks", () => {
  // A piece of sea bass or shrimp as a snack portion is incoherent; canned
  // sardines keep the snack slot like canned tuna does.
  const table = loadCanonicalTable();
  for (const code of ["SEA_BASS_COOKED", "SHRIMP_COOKED"]) {
    const patterns = itemByCode(table, code).compatible_pattern_codes;
    assert.equal(patterns.includes("SNACK_PROTEIN_CARB"), false, code);
    assert.deepEqual(patterns, ["MAIN_CLASSIC", "EVENING_CLASSIC", "EVENING_LIGHT_SAVORY"], code);
  }
  assert.ok(
    itemByCode(table, "SARDINES_ATLANTIC_CANNED_OIL_DRAINED").compatible_pattern_codes.includes("SNACK_PROTEIN_CARB"),
  );
});

test("B23-17: every animal protein carries a vegetarian-filter family identity", () => {
  // The vegetarian filter (S1) excludes meat/fish by identity family only:
  // the five disliked codes map to CHICKEN/POULTRY, BEEF/RED_MEAT and
  // TUNA/SALMON/TILAPIA/FISH. A meat or fish whose identity tags match none
  // of those families slips through and gets served to a vegetarian — that
  // is exactly what happened to shrimp ([SHRIMP, SHELLFISH]) in matrix C13
  // before this guard: 70 g in the main meal, 50 g in the evening. The fix
  // is data, not engine: shrimp's identity tags now carry FISH. This test
  // pins the invariant for every animal protein in the catalog, old and new,
  // so no future addition can repeat it.
  const table = loadCanonicalTable();
  const FAMILIES = new Set(["CHICKEN", "POULTRY", "BEEF", "RED_MEAT", "FISH"]);
  for (const item of table.items) {
    if (item.food_class !== "ANIMAL_PROTEIN") continue;
    const identities = item.tags.identity_tags || [];
    assert.ok(
      identities.some((tag) => FAMILIES.has(tag)),
      `${item.food_code} (ANIMAL_PROTEIN) has no vegetarian-filter family identity: ${identities.join(", ")}`,
    );
  }
});

test("B23-17: liver is not swappable — no real substitute for it in the group", () => {
  const table = loadCanonicalTable();
  assert.deepEqual(itemByCode(table, "BEEF_LIVER_PAN_FRIED").swap, {
    is_swappable: false,
    group_code: null,
  });
});

test("B23-17: eggplant is not in the catalog (raw eggplant is not palatable)", () => {
  const table = loadCanonicalTable();
  assert.equal(table.items.some((item) => item.food_code === "EGGPLAN_RAW"), false);
  assert.equal(table.items.some((item) => item.food_code === "EGGPLANT_RAW"), false);
});

test("B23-17: allergen tags use exactly the intake vocabulary", () => {
  // The adapter's allergy substances are FISH / PEANUT / TREE_NUT / LEGUMES /
  // WHEAT / MILK. SHELLFISH and SOY do not exist there, so they are NOT used:
  // shrimp is covered by the combined fish+shellfish pill through FISH, and
  // tofu is covered through LEGUMES (the substance the adapter emits for SOY).
  // TREE_NUTS (plural) DOES exist as a live substance: raw allergy strings
  // pass through the adapter verbatim, and the old catalog + culinary layer
  // use the plural — so the tree nuts carry both spellings (see below).
  const table = loadCanonicalTable();
  const allergens = (code) => itemByCode(table, code).tags.allergen_tags;
  assert.deepEqual(allergens("SHRIMP_COOKED"), ["FISH"]);
  assert.deepEqual(allergens("SARDINES_ATLANTIC_CANNED_OIL_DRAINED"), ["FISH"]);
  assert.deepEqual(allergens("SEA_BASS_COOKED"), ["FISH"]);
  assert.deepEqual(allergens("TOFU_RAW"), ["LEGUMES"]);
  // Tree nuts carry BOTH spellings: the adapter's canonical substance is
  // TREE_NUT (singular, from the form pill), but raw allergy strings pass
  // through verbatim as TREE_NUTS (plural — the old catalog's spelling).
  // With only the singular tag, cashews and pistachios were served to
  // tree-nut-allergic L25 in the census (caught 2026-11-08).
  for (const code of ["WALNUTS_RAW", "CASHEWS_RAW", "PISTACHIOS_RAW", "HAZELNUTS_RAW"]) {
    assert.deepEqual(allergens(code), ["TREE_NUT", "TREE_NUTS"], code);
  }
  assert.deepEqual(allergens("PEANUTS_RAW"), ["PEANUT"]);
  for (const code of ["BULGUR_COOKED", "COUSCOUS_COOKED", "VERMICELLI_COOKED", "TOAST_WHITE"]) {
    assert.deepEqual(allergens(code), ["WHEAT"], code);
  }
  for (const code of ["KARISH_CHEESE", "FETA_CHEESE", "CHEDDAR_CHEESE", "MILK_WHOLE", "KEFIR"]) {
    assert.deepEqual(allergens(code), ["MILK"], code);
  }
});

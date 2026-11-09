// B23-19 + B23-20: white-fish rename (WHITE_FISH_FILLET -> COD_ATLANTIC_COOKED)
// + one official food table (narrow generation).
// Runs under plain node. FAIL-FIRST: written before any code change.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";

import { loadCanonicalTable, resolveFood } from "../src/nutrition-food-catalog/canonical-food-table.js";
import { FOOD_DATABASE, formatItemPortionDisplay } from "../frontend/src/utils/foodSwapEngine.js";
import { FOOD_REFERENCE } from "../frontend/src/data/foodReference.js";
import { FOOD_YIELD_MAPPING, YIELD_FACTORS } from "../frontend/src/utils/kitchenYieldEngine.js";
import { CLINICAL_MASTER_BLUEPRINTS } from "../frontend/src/data/stressTestClientsBlueprints.js";
import { generateFoodDatabaseSection, rebuildFoodCatalogWorkbook } from "../scripts/generate-food-copies.mjs";
import { importNutritionFoodCatalogWorkbook } from "../tools/nutrition-food-catalog-excel/index.js";

const TEST_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(TEST_DIRECTORY, "..");
const FDC_PATTERN = /^FDC:(\d+) \| DATA_TYPE:(SR_LEGACY|FOUNDATION_FOOD|FNDDS) \| DESCRIPTION:(.+) \| ENERGY_NUTRIENT_ID:(\d+) \| FIBER_NUTRIENT_ID:(\d+)$/u;

// The 26 codes whose frontend macros come from the canonical table
// (decimal half-up to 1 decimal for protein/carbs/fat, integer kcal).
// COD_ATLANTIC_COOKED joins them after the rename; the 3 divergent
// formulations below are NOT in this list.
const CANONICAL_MACRO_CODES = [
  "CHICKEN_BREAST", "SALMON_ATLANTIC_COOKED", "WHOLE_EGG", "EGG_WHITE",
  "FAVA_BEANS", "PEA_RICE_PROTEIN_POWDER", "RICE_CAKES", "ROLLED_OATS_RAW",
  "SWEET_POTATO_BAKED", "RAW_ALMONDS", "FRESH_AVOCADO", "EGGS_OMELETTE",
  "SKIM_MILK", "LACTOSE_FREE_MILK", "KABSA_SPICED_RICE", "DATES_KHALAS",
  "DARK_CHOCOLATE_85", "COOKED_QUINOA", "FRESH_GUAVA", "NATURAL_BUTTER_GHEE",
  "CHIA_SEEDS", "AIR_POPPED_POPCORN", "FREEKEH_COOKED",
  "ALMOND_MILK_UNSWEETENED", "LOW_FAT_MOZZARELLA", "COD_ATLANTIC_COOKED",
];

// The 3 served formulations whose frontend macros are NOT the canonical
// row's values (composite recipe / light variant). Pinned explicitly so a
// future "alignment" cannot silently change the served plate.
const DIVERGENT_MACROS = {
  SHAKSHOUKA_EGGS: { p: 9.5, c: 4, f: 6, k: 110 },
  LABNEH_LIGHT: { p: 10, c: 4, f: 4.5, k: 95 },
  HALLOUMI_LIGHT: { p: 22, c: 2, f: 12, k: 205 },
};

// Independent decimal half-up rounding to 1 decimal (string-based, so it
// does not share code with the generator's rounding).
function round1dp(value) {
  const [ip, fp = ""] = String(value).split(".");
  const first = fp[0] || "0";
  const rest = fp.slice(1);
  const remainder = rest ? Number(`0.${rest}`) : 0;
  let tenths = Number(ip) * 10 + Number(first);
  if (remainder >= 0.5) tenths += 1;
  const out = tenths / 10;
  return Number.isInteger(out) ? out : out;
}

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (/\.(js|jsx|json)$/u.test(entry.name)) out.push(full);
  }
  return out;
}

test("B23-19: WHITE_FISH_FILLET appears nowhere in src/, frontend/src/, data/", () => {
  const hits = [];
  for (const dir of ["src", path.join("frontend", "src"), "data"]) {
    for (const file of walkFiles(path.join(PROJECT_ROOT, dir))) {
      if (fs.readFileSync(file, "utf8").includes("WHITE_FISH_FILLET")) hits.push(path.relative(PROJECT_ROOT, file));
    }
  }
  assert.deepEqual(hits, []);
});

test("B23-19: COD_ATLANTIC_COOKED resolves in every live table with 105/22.8/0/0.9 + FDC 171956", () => {
  const row = resolveFood("COD_ATLANTIC_COOKED");
  assert.ok(row, "resolveFood must return the canonical reference row");
  assert.equal(row.food_code, "COD_ATLANTIC_COOKED");
  assert.deepEqual(
    [row.nutrition_per_100g.calories_kcal, row.nutrition_per_100g.protein_g, row.nutrition_per_100g.fat_g, row.nutrition_per_100g.carbohydrate_g, row.nutrition_per_100g.fiber_g],
    [105, 22.8, 0.9, 0, 0],
  );

  const fe = FOOD_DATABASE.COD_ATLANTIC_COOKED;
  assert.ok(fe, "FOOD_DATABASE must carry COD_ATLANTIC_COOKED");
  assert.deepEqual(
    [fe.protein_per_100g, fe.carbs_per_100g, fe.fat_per_100g, fe.calories_per_100g],
    [22.8, 0, 0.9, 105],
  );

  const ref = FOOD_REFERENCE.COD_ATLANTIC_COOKED;
  assert.ok(ref, "FOOD_REFERENCE must carry COD_ATLANTIC_COOKED");
  assert.deepEqual(ref, { kcal: 105, protein: 22.8, carbs: 0, fat: 0.9, fiber: 0, fdc_id: 171956 });

  const oldCatalog = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, "src/data/food-catalog.json"), "utf8"));
  const oldRow = oldCatalog.find((r) => r.id === "COD_ATLANTIC_COOKED");
  assert.ok(oldRow, "src/data/food-catalog.json must carry COD_ATLANTIC_COOKED");
  assert.equal(oldRow.name_ar, "سمك فيليه قد مشوي");
  assert.equal(oldRow.name_en, "Grilled Atlantic Cod Fillet");
  assert.deepEqual(
    [oldRow.protein_per_100g, oldRow.carbs_per_100g, oldRow.fat_per_100g, oldRow.calories_per_100g],
    [22.8, 0, 0.9, 105],
  );

  assert.equal(FOOD_YIELD_MAPPING.COD_ATLANTIC_COOKED, YIELD_FACTORS.FISH_SEAFOOD);
});

test("B23-19: the COD reference row is the first verified-FDC reference row", () => {
  const table = loadCanonicalTable();
  assert.equal(table.reference_items.length, 48);
  assert.equal(table.reference_items_count, 48);
  const row = table.reference_items.find((r) => r.food_code === "COD_ATLANTIC_COOKED");
  assert.ok(row, "reference row must exist");
  assert.equal(row.is_active, false);
  assert.equal(row.available_markets, null);
  assert.equal(row.logistics, null);
  assert.equal(row.food_class, "ANIMAL_PROTEIN");
  assert.equal(row.food_state, "COOKED");
  assert.equal(row.source.type, "FOOD_COMPOSITION_DATABASE");
  assert.equal(row.source.name, "USDA FoodData Central");
  assert.equal(row.source.checked_date, "2026-11-09");
  const parts = FDC_PATTERN.exec(row.source.reference);
  assert.ok(parts, `reference must match the FDC pattern: ${row.source.reference}`);
  assert.deepEqual(
    [Number(parts[1]), parts[2], parts[3], Number(parts[4]), Number(parts[5])],
    [171956, "SR_LEGACY", "Fish, cod, Atlantic, cooked, dry heat", 1008, 1079],
  );
  // First reference row with all five nutrition fields finite (the other 47
  // are unverified copies with fiber null, one with kcal null).
  for (const key of ["calories_kcal", "protein_g", "fat_g", "carbohydrate_g", "fiber_g"]) {
    assert.equal(Number.isFinite(row.nutrition_per_100g[key]), true, `COD_ATLANTIC_COOKED.${key}`);
  }
  assert.deepEqual(row.tags.identity_tags, ["COD", "FISH"]);
  assert.deepEqual(row.tags.allergen_tags, ["FISH"]);
  assert.deepEqual(row.tags.intolerance_tags, []);
  assert.equal(row.culinary_code, null);
  assert.equal(row.plan_registry_twin, null);
  assert.deepEqual(row.value_for_registry_codes, []);
  assert.equal(row.plan_food_code, null);
});

test("B23-19: the renamed entry keeps its meal role (lean white fish, main meals)", () => {
  const fe = FOOD_DATABASE.COD_ATLANTIC_COOKED;
  assert.equal(fe.name_ar, "سمك فيليه قد مشوي");
  assert.equal(fe.name_en, "Grilled Atlantic Cod Fillet");
  assert.equal(fe.macro_type, "PROTEIN");
  assert.equal(fe.taste_profile, "MAIN_MEAL_PROTEIN");
  assert.equal(fe.yield_factor_raw_to_cooked, 0.8);
  assert.deepEqual(fe.allergens, ["FISH"]);
  assert.equal(fe.purine_level, "LOW");
  assert.equal(fe.is_gluten_free, true);
  assert.equal(fe.is_legume, false);
  assert.equal(fe.is_dairy, false);
});

test("B23-19: the fish yield branch still catches cod (0.80 factor)", () => {
  const raw = formatItemPortionDisplay({ food_code: "COD_ATLANTIC_COOKED", amount_g: 100, _food_state: "RAW" });
  assert.equal(raw.raw_cooked_text, "80 جم مطبوخ (100 جم نيئ)");
  const cooked = formatItemPortionDisplay({ food_code: "COD_ATLANTIC_COOKED", amount_g: 100, _food_state: "COOKED" });
  assert.equal(cooked.raw_cooked_text, "100 جم مطبوخ (125 جم نيئ)");
});

test("B23-19: blueprint fish items use cod with cod-aligned macros (Q4)", () => {
  const found = [];
  for (const blueprint of Object.values(CLINICAL_MASTER_BLUEPRINTS)) {
    for (const meal of blueprint.nutrition.meals || []) {
      for (const item of meal.items || []) {
        if (item.code === "COD_ATLANTIC_COOKED") found.push(item);
      }
    }
  }
  // 14 occurrences across the 15 blueprints: 3 fixed portions plus 11 from
  // the parameterized fish template (one text occurrence, line ~397), which
  // sizes the portion from the meal's protein target.
  assert.equal(found.length, 14);
  for (const item of found) assert.equal(item.name, "سمك فيليه قد مشوي");
  // The 3 fixed portions carry cod-exact macros (cod 105 / 22.8 / 0 / 0.9
  // per 100 g): 160 g -> p 36.5 / f 1.4 / cal 168; 90 g -> p 20.5 / f 0.8 /
  // cal 95; 75 g -> p 17.1 / f 0.7 / cal 79.
  const fixed = found.filter((i) => [36.5, 20.5, 17.1].includes(i.p));
  assert.equal(fixed.length, 3);
  const byProtein = new Map(fixed.map((i) => [i.p, i]));
  assert.deepEqual([byProtein.get(36.5).amount, byProtein.get(36.5).f, byProtein.get(36.5).cal], [160, 1.4, 168]);
  assert.deepEqual([byProtein.get(20.5).amount, byProtein.get(20.5).f, byProtein.get(20.5).cal], [90, 0.8, 95]);
  assert.deepEqual([byProtein.get(17.1).amount, byProtein.get(17.1).f, byProtein.get(17.1).cal], [75, 0.7, 79]);
  // The 11 template portions keep the pre-existing template heuristic
  // (protein = 25% of the meal protein target, fat flat 2 g, calories =
  // target x 1.2) — a rough fixture heuristic that was equally inexact for
  // the old mislabelled fish (25 per 100 g vs its 22.8), so it is left
  // unchanged by this package; only its code and name are renamed.
  const templated = found.filter((i) => ![36.5, 20.5, 17.1].includes(i.p));
  assert.equal(templated.length, 11);
  for (const item of templated) {
    assert.equal(item.c, 0);
    assert.equal(item.f, 2);
  }
});

test("B23-20: the generated FOOD_DATABASE section byte-matches the committed file", () => {
  const file = fs.readFileSync(path.join(PROJECT_ROOT, "frontend/src/utils/foodSwapEngine.js"), "utf8");
  assert.ok(file.includes("DO NOT EDIT"), "generated section must carry a DO NOT EDIT header");
  const start = file.indexOf("// BEGIN GENERATED FOOD_DATABASE");
  const end = file.indexOf("// END GENERATED FOOD_DATABASE");
  assert.ok(start >= 0 && end > start, "generated section markers must exist");
  const committed = file.slice(start, end + "// END GENERATED FOOD_DATABASE".length);
  assert.equal(committed, generateFoodDatabaseSection());
});

test("B23-20: canonical-resolved macros come from the canonical table", () => {
  const table = loadCanonicalTable();
  const rows = new Map([...table.items, ...table.reference_items].map((r) => [r.food_code, r]));
  // Resolve the same way the generator does: food_code, culinary, plan, value_for.
  const byCulinary = new Map([...table.items, ...table.reference_items].filter((r) => r.culinary_code).map((r) => [r.culinary_code, r]));
  const byPlan = new Map([...table.items, ...table.reference_items].filter((r) => r.plan_food_code).map((r) => [r.plan_food_code, r]));
  const byValueFor = new Map();
  for (const r of [...table.items, ...table.reference_items]) for (const v of r.value_for_registry_codes || []) byValueFor.set(v, r);
  const resolve = (code) => rows.get(code) || byCulinary.get(code) || byPlan.get(code) || byValueFor.get(code);
  for (const code of CANONICAL_MACRO_CODES) {
    const row = resolve(code);
    assert.ok(row, `${code} must resolve in the canonical table`);
    const n = row.nutrition_per_100g;
    const fe = FOOD_DATABASE[code];
    assert.ok(fe, `${code} must be in FOOD_DATABASE`);
    assert.deepEqual(
      [fe.protein_per_100g, fe.carbs_per_100g, fe.fat_per_100g, fe.calories_per_100g],
      [round1dp(n.protein_g), round1dp(n.carbohydrate_g), round1dp(n.fat_g), Math.round(n.calories_kcal)],
      code,
    );
  }
});

test("B23-20: the three divergent formulations are pinned, not canonical", () => {
  const table = loadCanonicalTable();
  const rows = new Map([...table.items, ...table.reference_items].map((r) => [r.food_code, r]));
  const byValueFor = new Map();
  for (const r of [...table.items, ...table.reference_items]) for (const v of r.value_for_registry_codes || []) byValueFor.set(v, r);
  for (const [code, expected] of Object.entries(DIVERGENT_MACROS)) {
    const fe = FOOD_DATABASE[code];
    assert.deepEqual(
      { p: fe.protein_per_100g, c: fe.carbs_per_100g, f: fe.fat_per_100g, k: fe.calories_per_100g },
      expected,
      `${code} keeps its served formulation`,
    );
    const row = rows.get(code) || byValueFor.get(code);
    assert.ok(row, `${code} must resolve in the canonical table`);
    const n = row.nutrition_per_100g;
    assert.notDeepEqual(
      [round1dp(n.protein_g), round1dp(n.carbohydrate_g), round1dp(n.fat_g), Math.round(n.calories_kcal)],
      [expected.p, expected.c, expected.f, expected.k],
      `${code} really does diverge from its canonical row`,
    );
  }
});

test("B23-20: MANGO_RAW carries the MANGO allergen tag", () => {
  const table = loadCanonicalTable();
  const mango = table.items.find((r) => r.food_code === "MANGO_RAW");
  assert.ok(mango, "MANGO_RAW must be a selection item");
  assert.deepEqual(mango.tags.identity_tags, ["MANGO"]);
  assert.deepEqual(mango.tags.allergen_tags, ["MANGO"]);
});

test("B23-20: a fresh xlsx rebuild imports to the committed JSON's workbook part", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "b23-food-table-xlsx-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const outPath = path.join(dir, "core-global-food-batch-v1.xlsx");
  await rebuildFoodCatalogWorkbook({
    jsonPath: path.join(PROJECT_ROOT, "data/catalogs/core-global-food-batch-v1.json"),
    templatePath: path.join(PROJECT_ROOT, "data-templates/nutrition-food-catalog-v1.xlsx"),
    outPath,
  });
  const imported = await importNutritionFoodCatalogWorkbook(outPath);
  const committed = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));
  const workbookPart = structuredClone(committed);
  delete workbookPart.reference_items;
  delete workbookPart.reference_items_count;
  for (const item of workbookPart.items) {
    delete item.culinary_code;
    delete item.plan_food_code;
    delete item.plan_registry_twin;
    delete item.value_for_registry_codes;
  }
  assert.deepEqual(imported, workbookPart);
});

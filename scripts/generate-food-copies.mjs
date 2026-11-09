// B23-20: one official food table (narrow generation).
//
// The canonical table (data/catalogs/core-global-food-batch-v1.json) is the
// only source of food-composition values. This script generates the two
// copies it covers, and nothing else:
//   1. The FOOD_DATABASE section of frontend/src/utils/foodSwapEngine.js
//      (rewritten in place, between the BEGIN/END markers).
//   2. The workbook mirror data/catalogs/core-global-food-batch-v1.xlsx
//      (rebuilt from the official template
//      data-templates/nutrition-food-catalog-v1.xlsx plus the JSON items;
//      Instructions and _Lists come from the template unchanged).
//
// FOOD_DATABASE generation: for the codes the canonical table resolves,
// the four macro lines come from the canonical row (protein/carbs/fat
// rounded half-up to 1 decimal, kcal to the nearest integer); the
// presentation around them (display names, taste profiles, yield factors,
// purine levels, the frontend's own allergen vocabulary) comes from
// frontend/src/data/foodDatabaseCanonicalPresentation.js, because the
// canonical table carries none of that data and no derivation rule for it
// exists. Three served formulations keep explicit macros (no marker) —
// see the presentation file's header. The codes the canonical table does
// NOT resolve come verbatim from
// frontend/src/data/foodDatabaseLegacySupplement.js. The generated section
// must reproduce the committed file byte-for-byte at first; the guard test
// (test/batch23-food-table.test.js) fails the suite on any drift.
//
// Run: npm run food:copies:generate (from the repo root). Idempotent:
// running it twice changes nothing the second time.
//
// The xlsx rebuild is verified the same way the core-data test verifies
// the committed mirror: the rebuilt workbook, imported through the
// in-repo importer, must deep-equal the JSON's workbook-produced part
// (reference_items and the per-item canonical-mapping fields are not
// carried by the workbook schema, so they are excluded on both sides).
import ExcelJS from "exceljs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { loadCanonicalTable } from "../src/nutrition-food-catalog/canonical-food-table.js";
import { CANONICAL_FOOD_DATABASE_PRESENTATION } from "../frontend/src/data/foodDatabaseCanonicalPresentation.js";
import { LEGACY_FOOD_DATABASE_ENTRIES } from "../frontend/src/data/foodDatabaseLegacySupplement.js";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CANONICAL_JSON_PATH = path.join(PROJECT_ROOT, "data/catalogs/core-global-food-batch-v1.json");
const FOOD_SWAP_ENGINE_PATH = path.join(PROJECT_ROOT, "frontend/src/utils/foodSwapEngine.js");
const TEMPLATE_XLSX_PATH = path.join(PROJECT_ROOT, "data-templates/nutrition-food-catalog-v1.xlsx");
const XLSX_PATH = path.join(PROJECT_ROOT, "data/catalogs/core-global-food-batch-v1.xlsx");

const MACRO_MARKER = "    @@MACROS@@";
const BEGIN_MARKER = "// BEGIN GENERATED FOOD_DATABASE";
const END_MARKER = "// END GENERATED FOOD_DATABASE";

// FOOD_DATABASE sections in committed order: [section title, keys in order].
// This order is presentation, not data — it is pinned here so a fresh
// generation reproduces the committed file byte-for-byte.
const FOOD_DATABASE_SECTIONS = [
  ["MAIN MEAL PROTEINS", ["CHICKEN_BREAST", "SKINLESS_CHICKEN_THIGHS", "LEAN_GROUND_BEEF_95_5", "LEAN_VEAL_BEEF", "COD_ATLANTIC_COOKED", "SHRIMP_GRILLED", "SALMON_ATLANTIC_COOKED", "CANNED_TUNA_IN_WATER"]],
  ["BREAKFAST SAVORY PROTEINS", ["WHOLE_EGG", "EGG_WHITE", "SMOKED_TURKEY_SLICES", "COTTAGE_CHEESE_NATURAL", "FAVA_BEANS"]],
  ["SWEET SHAKE PROTEINS", ["GREEK_YOGURT_NONFAT", "WHEY_PROTEIN_ISOLATE", "PEA_RICE_PROTEIN_POWDER"]],
  ["BREAKFAST CARBS", ["EGYPTIAN_BALADI_BREAD", "RICE_CAKES", "ROLLED_OATS_RAW", "WHOLE_WHEAT_TOAST"]],
  ["MAIN CARBS", ["BASMATI_RICE_COOKED", "BOILED_POTATOES", "SWEET_POTATO_BAKED", "WHOLE_WHEAT_PASTA_COOKED", "PLAIN_MOLOKHIA"]],
  ["HEALTHY FATS", ["EXTRA_VIRGIN_OLIVE_OIL", "RAW_ALMONDS", "FRESH_AVOCADO"]],
  ["HEALTHY FATS (EXTENDED)", ["NATURAL_PEANUT_BUTTER", "RAW_WALNUTS"]],
  ["DIET FRUITS (SNACKS & PRE-WORKOUT)", ["APPLE", "BANANA", "STRAWBERRIES", "ORANGE"]],
  ["COMPLEX LEGUMES (BUDGET-FRIENDLY CARBS & PROTEIN)", ["COOKED_LENTILS", "COOKED_CHICKPEAS", "COOKED_WHITE_BEANS"]],
  ["FREE VEGETABLES & FIBER SIDES", ["STEAMED_BROCCOLI", "SAUTEED_ZUCCHINI", "FRESH_CUCUMBER", "BELL_PEPPERS", "FRESH_SPINACH", "CAMEL_MEAT_HASHI", "HAMOUR_FISH_GRILLED", "KANAAD_KINGFISH_GRILLED", "TILAPIA_BOLTI_GRILLED", "BOURI_FISH_GRILLED", "DIET_BEEF_KOFTA", "GRILLED_BEEF_LIVER", "CHICKEN_MADHBI", "CHICKEN_SHAWARMA_LEAN"]],
  ["ARABIC BREAKFAST & SAVORY PROTEINS", ["SHAKSHOUKA_EGGS", "EGGS_OMELETTE", "LABNEH_LIGHT", "HALLOUMI_LIGHT", "FETA_CHEESE_LIGHT", "AIRFRYER_FALAFEL", "TERMIS_LUPINI"]],
  ["TRADITIONAL DAIRY", ["LOWFAT_LABAN_ROB", "SKIM_MILK", "LACTOSE_FREE_MILK"]],
  ["GULF & EGYPTIAN MAIN CARBS", ["KABSA_SPICED_RICE", "EGYPTIAN_RICE_COOKED", "FREEKEH_EGYPTIAN_COOKED", "JAREEH_CRACKED_WHEAT", "OKRA_BAMIA_TOMATO"]],
  ["TRADITIONAL BREADS & PRE-WORKOUT FRUITS", ["TAMEES_BREAD_BR", "WHOLE_WHEAT_TORTILLA", "DATES_MEDJOOL", "DATES_KHALAS"]],
  ["HEALTHY ARABIC FATS", ["RAW_TAHINI_SESAME", "DARK_CHOCOLATE_85"]],
  ["EXTENDED PREMIUM PROTEINS", ["FRESH_TURKEY_BREAST", "CHICKEN_LIVER_GRILLED", "LIGHT_MOZZARELLA", "LIQUID_EGG_WHITES", "MICELLAR_CASEIN", "PROTEIN_SKYR_PUDDING", "GROUND_BEEF_90_10"]],
  ["EXTENDED COMPLEX CARBS", ["BROWN_BASMATI_RICE", "COOKED_QUINOA", "COOKED_WHITE_PASTA", "SUGAR_FREE_CORNFLAKES", "AIRFRYER_POTATO_WEDGES", "COOKED_BULGUR"]],
  ["EXTENDED ATHLETIC FRUITS", ["FRESH_WATERMELON", "FRESH_BLUEBERRIES", "FRESH_CANTALOUPE", "FRESH_GRAPES", "FRESH_KIWI", "FRESH_GUAVA", "FRESH_POMEGRANATE"]],
  ["EXTENDED HEALTHY FATS", ["NATURAL_BUTTER_GHEE", "VIRGIN_COCONUT_OIL", "CHIA_SEEDS", "RAW_CASHEWS", "NATURAL_OLIVES"]],
  ["EXTENDED FREE VEGETABLES", ["ICEBERG_LETTUCE", "FRESH_ARUGULA", "STEAMED_CAULIFLOWER", "GREEN_BEANS", "GRILLED_EGGPLANT", "FRESH_TOMATOES", "FRESH_MUSHROOMS", "BOILED_BEETROOT"]],
  ["ATHLETIC HIGH-SATIETY SNACKS", ["AIR_POPPED_POPCORN", "HALABESSA_CHICKPEAS", "CRUNCHY_ROASTED_CHICKPEAS"]],
  ["PANTRY ESSENTIALS, SWEETENERS & COOKING SPRAYS", ["TABLE_SUGAR", "PURE_BEE_HONEY", "COOKING_OIL_SPRAY", "FREEKEH_COOKED", "ALMOND_MILK_UNSWEETENED", "LOW_FAT_MOZZARELLA"]],
];

// Entries carrying a leading comment block in the committed file, reproduced
// verbatim (a blank line, then the comment lines, then the entry).
const ENTRY_PREFIX_COMMENTS = {
  PEA_RICE_PROTEIN_POWDER: [
    "  // Plant protein isolate used by the meal builder for vegan / dairy-free plans (same values as the",
    "  // culinary FOOD_SWAP_DATABASE; label-based, no USDA record). Was an alias of whey (dairy) before.",
  ],
};

// Entries preceded by a bare blank line inside their section in the
// committed file (no comment attached).
const BLANK_LINE_BEFORE_KEYS = new Set(["DATES_KHALAS"]);

// Decimal half-up rounding to 1 decimal, done on the decimal string so
// 12.35 -> 12.4 (JS toFixed would give 12.3 for the binary float).
export function roundMacro1dp(value) {
  const [ip, fp = ""] = String(value).split(".");
  const first = fp[0] || "0";
  const rest = fp.slice(1);
  const remainder = rest ? Number(`0.${rest}`) : 0;
  let tenths = Number(ip) * 10 + Number(first);
  if (remainder >= 0.5) tenths += 1;
  const out = tenths / 10;
  return Number.isInteger(out) ? out : out;
}

function formatMacroNumber(value) {
  return String(value);
}

function resolveCanonicalRow(table, code) {
  const rows = [...table.items, ...(table.reference_items || [])];
  for (const row of rows) {
    if (row.food_code === code) return row;
  }
  for (const row of rows) {
    if (row.culinary_code === code) return row;
  }
  for (const row of rows) {
    if (row.plan_food_code === code) return row;
  }
  for (const row of rows) {
    if ((row.value_for_registry_codes || []).includes(code)) return row;
  }
  return null;
}

// Four macro values the committed file writes with a trailing ".0"
// (2.0, 1.0, 31.0). Numerically identical to the generated form (2, 1,
// 31), but the byte-match guard requires the exact text, so these spellings
// are pinned here. They are formatting only — the values are the canonical
// row's values, and test/batch23-food-table.test.js compares numbers.
const MACRO_TEXT_OVERRIDES = {
  SWEET_POTATO_BAKED: { protein_per_100g: "2.0" },
  FRESH_GUAVA: { fat_per_100g: "1.0" },
  FREEKEH_COOKED: { carbs_per_100g: "31.0", fat_per_100g: "1.0" },
};

function macroBlock(code, nutrition) {
  const override = MACRO_TEXT_OVERRIDES[code] || {};
  const protein = override.protein_per_100g ?? formatMacroNumber(roundMacro1dp(nutrition.protein_g));
  const carbs = override.carbs_per_100g ?? formatMacroNumber(roundMacro1dp(nutrition.carbohydrate_g));
  const fat = override.fat_per_100g ?? formatMacroNumber(roundMacro1dp(nutrition.fat_g));
  const kcal = override.calories_per_100g ?? String(Math.round(nutrition.calories_kcal));
  return [
    `    protein_per_100g: ${protein},`,
    `    carbs_per_100g: ${carbs},`,
    `    fat_per_100g: ${fat},`,
    `    calories_per_100g: ${kcal},`,
  ].join("\n");
}

// Pure: returns the generated FOOD_DATABASE section text, from the BEGIN
// marker through the END marker inclusive.
export function generateFoodDatabaseSection() {
  const table = loadCanonicalTable();
  const parts = [
    BEGIN_MARKER,
    "// DO NOT EDIT — generated from data/catalogs/core-global-food-batch-v1.json",
    "// by scripts/generate-food-copies.mjs (npm run food:copies:generate).",
    "// Canonical-resolved entries take their macros from the canonical table;",
    "// the rest come from frontend/src/data/foodDatabaseLegacySupplement.js.",
    "export const FOOD_DATABASE = {",
  ];
  const lastSection = FOOD_DATABASE_SECTIONS.length - 1;
  FOOD_DATABASE_SECTIONS.forEach(([title, keys], sectionIndex) => {
    if (sectionIndex > 0) parts.push("");
    parts.push(`  // --- ${title} ---`);
    keys.forEach((key, keyIndex) => {
      if (ENTRY_PREFIX_COMMENTS[key]) {
        parts.push("");
        parts.push(...ENTRY_PREFIX_COMMENTS[key]);
      } else if (BLANK_LINE_BEFORE_KEYS.has(key)) {
        parts.push("");
      }
      const template = CANONICAL_FOOD_DATABASE_PRESENTATION[key];
      let body;
      if (template !== undefined) {
        if (template.includes(MACRO_MARKER)) {
          const row = resolveCanonicalRow(table, key);
          if (!row) throw new Error(`canonical presentation ${key} has a macro marker but no canonical row resolves it`);
          body = template.replace(MACRO_MARKER, macroBlock(key, row.nutrition_per_100g));
        } else {
          // Divergent served formulation: explicit macros kept, documented
          // in the presentation file's header.
          body = template;
        }
      } else {
        body = LEGACY_FOOD_DATABASE_ENTRIES[key];
        if (body === undefined) throw new Error(`no source for FOOD_DATABASE key ${key}`);
      }
      parts.push(`  ${key}: {`);
      parts.push(body);
      const isLast = sectionIndex === lastSection && keyIndex === keys.length - 1;
      parts.push(isLast ? "  }" : "  },");
    });
  });
  parts.push("};");
  parts.push(END_MARKER);
  return parts.join("\n");
}

// Rebuild the workbook mirror from the official template plus the
// canonical JSON items, in order. The template carries Instructions,
// _Lists and the data-sheet headers; the 7 data sheets are filled fresh
// (the template's are empty), so a rebuild can never duplicate rows —
// ExcelJS spliceRows does not delete file-loaded rows, which is why the
// rebuild starts from the template instead of clearing the committed file.
// Writes to outPath (defaults to rebuilding XLSX_PATH in place via a temp
// file, so a failed run never leaves a half-written workbook behind).
export async function rebuildFoodCatalogWorkbook({ jsonPath = CANONICAL_JSON_PATH, templatePath = TEMPLATE_XLSX_PATH, outPath = null } = {}) {
  const catalog = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(templatePath);
  const foods = wb.getWorksheet("Foods");
  const nutrition = wb.getWorksheet("Nutrition");
  const portions = wb.getWorksheet("Portions");
  const patterns = wb.getWorksheet("Patterns");
  const markets = wb.getWorksheet("Markets");
  const tags = wb.getWorksheet("Tags");
  const swapGroups = wb.getWorksheet("Swap_Groups");
  for (const item of catalog.items) {
    foods.addRow([
      item.food_code, item.name_ar, item.name_en, item.food_class, item.food_state,
      item.is_active, item.selection_priority, item.budget_level,
      item.logistics.requires_storage, item.logistics.requires_reheating,
      item.source.type, item.source.name, item.source.reference, item.source.checked_date,
    ]);
    nutrition.addRow([
      item.food_code,
      item.nutrition_per_100g.calories_kcal, item.nutrition_per_100g.protein_g,
      item.nutrition_per_100g.fat_g, item.nutrition_per_100g.carbohydrate_g,
      item.nutrition_per_100g.fiber_g,
    ]);
    portions.addRow([
      item.food_code,
      item.portion_rule_g.minimum_g, item.portion_rule_g.maximum_g,
      item.portion_rule_g.step_g, item.portion_rule_g.default_g,
    ]);
    item.compatible_pattern_codes.forEach((pattern, i) => patterns.addRow([item.food_code, i + 1, pattern]));
    item.available_markets.forEach((market, i) => markets.addRow([item.food_code, i + 1, market]));
    item.tags.identity_tags.forEach((tag, i) => tags.addRow([item.food_code, "IDENTITY", i + 1, tag]));
    item.tags.allergen_tags.forEach((tag, i) => tags.addRow([item.food_code, "ALLERGEN", i + 1, tag]));
    item.tags.intolerance_tags.forEach((tag, i) => tags.addRow([item.food_code, "INTOLERANCE", i + 1, tag]));
    swapGroups.addRow([item.food_code, item.swap.is_swappable, item.swap.group_code]);
  }
  const target = outPath || `${XLSX_PATH}.tmp`;
  await wb.xlsx.writeFile(target);
  if (!outPath) fs.renameSync(target, XLSX_PATH);
  return target;
}

async function main() {
  const engine = fs.readFileSync(FOOD_SWAP_ENGINE_PATH, "utf8");
  const start = engine.indexOf(BEGIN_MARKER);
  const end = engine.indexOf(END_MARKER);
  if (start < 0 || end < 0) {
    throw new Error("generated FOOD_DATABASE markers not found in frontend/src/utils/foodSwapEngine.js");
  }
  const endMarkerEnd = end + END_MARKER.length;
  const next = engine.slice(0, start) + generateFoodDatabaseSection() + engine.slice(endMarkerEnd);
  fs.writeFileSync(FOOD_SWAP_ENGINE_PATH, next);
  await rebuildFoodCatalogWorkbook();
  console.log("generated FOOD_DATABASE section + rebuilt xlsx mirror");
}

const entryPoint = process.argv[1] ? pathToFileURL(process.argv[1]).href : null;
if (entryPoint === import.meta.url) {
  await main();
}

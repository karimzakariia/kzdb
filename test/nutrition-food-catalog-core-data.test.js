import assert from "node:assert/strict";
import { access, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import ExcelJS from "exceljs";

import {
  importNutritionFoodCatalogWorkbook,
} from "../tools/nutrition-food-catalog-excel/index.js";

const TEST_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(TEST_DIRECTORY, "..");
const CATALOG_DIRECTORY = path.join(PROJECT_ROOT, "data", "catalogs");
const PRODUCTION_WORKBOOK_PATH = path.join(
  CATALOG_DIRECTORY,
  "core-global-food-batch-v1.xlsx",
);
const PRODUCTION_JSON_PATH = path.join(
  CATALOG_DIRECTORY,
  "core-global-food-batch-v1.json",
);
const OFFICIAL_TEMPLATE_PATH = path.join(
  PROJECT_ROOT,
  "data-templates",
  "nutrition-food-catalog-v1.xlsx",
);

const EXPECTED_FOOD_CODES = Object.freeze([
  "CHICKEN_BREAST_ROASTED_SKINLESS",
  "TUNA_LIGHT_CANNED_WATER_DRAINED",
  "BEEF_GROUND_90_LEAN_COOKED",
  "EGG_WHOLE_HARD_BOILED",
  "EGG_WHITE_COOKED",
  "YOGURT_PLAIN_LOW_FAT",
  "GREEK_YOGURT_PLAIN_NONFAT",
  "COTTAGE_CHEESE_LOW_FAT_2_PERCENT",
  "LENTILS_MATURE_COOKED",
  "CHICKPEAS_MATURE_COOKED",
  "FAVA_BEANS_MATURE_COOKED",
  "RICE_WHITE_LONG_GRAIN_COOKED",
  "POTATO_BOILED_WITHOUT_SKIN",
  "OATS_ROLLED_DRY",
  "BREAD_WHOLE_WHEAT",
  "PASTA_SPAGHETTI_COOKED",
  "BANANA_RAW",
  "APPLE_RAW_WITH_SKIN",
  "ORANGE_RAW",
  "TOMATO_RED_RAW",
  "CUCUMBER_WITH_PEEL_RAW",
  "CARROT_RAW",
  "OLIVE_OIL",
  "SUNFLOWER_OIL",
  // P1-B7 growth tranche (Q26, proteins first): verified USDA SR Legacy records.
  "SALMON_ATLANTIC_COOKED",
  "TILAPIA_COOKED",
  "KING_MACKEREL_COOKED",
  "CHICKEN_THIGH_COOKED",
  "SKIM_MILK",
  // B23-17 growth tranche: 48 single foods, verified 2026-11-08 (USDA FDC,
  // except karish = Egyptian FCT and kefir = Ciqual — see the source test).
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
  "EGGPLANT_GRILLED",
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
]);

const EXPECTED_CLASS_COUNTS = Object.freeze({
  // B23-17: +6 animal proteins, +5 dairy proteins, +3 legumes, +6 starches,
  // +12 fruits, +9 vegetables, +7 added fats (nuts/seeds/olives).
  // EGG-01: +1 vegetable (grilled eggplant) — NON_STARCH_VEGETABLE 12 -> 13.
  ANIMAL_PROTEIN: 13,
  EGG: 2,
  DAIRY_PROTEIN: 9,
  LEGUME: 6,
  STARCH: 11,
  FRUIT: 15,
  NON_STARCH_VEGETABLE: 13,
  ADDED_FAT: 9,
});

const EXPECTED_MARKETS = Object.freeze(["EG", "SA", "KW", "BH", "QA", "AE"]);

const EXPECTED_PATTERNS_BY_CLASS = Object.freeze({
  ANIMAL_PROTEIN: Object.freeze([
    "MAIN_CLASSIC",
    "EVENING_CLASSIC",
    "EVENING_LIGHT_SAVORY",
    "SNACK_PROTEIN_CARB",
  ]),
  EGG: Object.freeze([
    "BREAKFAST_SAVORY",
    "MAIN_CLASSIC",
    "EVENING_CLASSIC",
    "EVENING_LIGHT_SAVORY",
    "SNACK_PROTEIN_CARB",
  ]),
  DAIRY_PROTEIN: Object.freeze([
    "BREAKFAST_SAVORY",
    "BREAKFAST_DAIRY_FRUIT",
    "BREAKFAST_LEGUME",
    "MAIN_LEGUME",
    "EVENING_LIGHT_SAVORY",
    "SNACK_DAIRY_FRUIT",
    "SNACK_PROTEIN_CARB",
  ]),
  LEGUME: Object.freeze(["BREAKFAST_LEGUME", "MAIN_LEGUME"]),
  STARCH: Object.freeze([
    "BREAKFAST_SAVORY",
    "BREAKFAST_DAIRY_FRUIT",
    "BREAKFAST_LEGUME",
    "MAIN_CLASSIC",
    "MAIN_LEGUME",
    "EVENING_CLASSIC",
    "EVENING_LIGHT_SAVORY",
    "SNACK_DAIRY_FRUIT",
    "SNACK_PROTEIN_CARB",
  ]),
  FRUIT: Object.freeze([
    "BREAKFAST_DAIRY_FRUIT",
    "SNACK_DAIRY_FRUIT",
    "SNACK_PROTEIN_CARB",
  ]),
  NON_STARCH_VEGETABLE: Object.freeze([
    "BREAKFAST_SAVORY",
    "BREAKFAST_LEGUME",
    "MAIN_CLASSIC",
    "MAIN_LEGUME",
    "EVENING_CLASSIC",
    "EVENING_LIGHT_SAVORY",
  ]),
  ADDED_FAT: Object.freeze([
    "BREAKFAST_SAVORY",
    "BREAKFAST_DAIRY_FRUIT",
    "BREAKFAST_LEGUME",
    "MAIN_CLASSIC",
    "MAIN_LEGUME",
    "EVENING_CLASSIC",
    "EVENING_LIGHT_SAVORY",
    "SNACK_DAIRY_FRUIT",
    "SNACK_PROTEIN_CARB",
  ]),
});

const EXPECTED_NUTRITION = Object.freeze({
  CHICKEN_BREAST_ROASTED_SKINLESS: [165, 31.02, 3.57, 0, 0],
  TUNA_LIGHT_CANNED_WATER_DRAINED: [86, 19.44, 0.96, 0, 0],
  BEEF_GROUND_90_LEAN_COOKED: [230, 28.45, 12.04, 0, 0],
  EGG_WHOLE_HARD_BOILED: [155, 12.58, 10.61, 1.12, 0],
  EGG_WHITE_COOKED: [52, 10.7, 0, 2.35, 0],
  YOGURT_PLAIN_LOW_FAT: [63, 5.25, 1.55, 7.04, 0],
  GREEK_YOGURT_PLAIN_NONFAT: [59, 10.19, 0.39, 3.6, 0],
  COTTAGE_CHEESE_LOW_FAT_2_PERCENT: [81, 10.45, 2.27, 4.76, 0],
  LENTILS_MATURE_COOKED: [116, 9.02, 0.38, 20.13, 7.9],
  CHICKPEAS_MATURE_COOKED: [164, 8.86, 2.59, 27.42, 7.6],
  FAVA_BEANS_MATURE_COOKED: [110, 7.6, 0.4, 19.65, 5.4],
  RICE_WHITE_LONG_GRAIN_COOKED: [130, 2.69, 0.28, 28.17, 0.4],
  POTATO_BOILED_WITHOUT_SKIN: [86, 1.71, 0.1, 20.01, 1.8],
  OATS_ROLLED_DRY: [378.87, 13.5, 5.89, 68.66, 10.42],
  BREAD_WHOLE_WHEAT: [252, 12.45, 3.5, 42.71, 6],
  PASTA_SPAGHETTI_COOKED: [157, 5.76, 0.92, 30.7, 1.8],
  BANANA_RAW: [88, 0.74, 0.29, 23, 1.7],
  APPLE_RAW_WITH_SKIN: [52, 0.26, 0.17, 13.81, 2.4],
  ORANGE_RAW: [47, 0.94, 0.12, 11.75, 2.4],
  TOMATO_RED_RAW: [18, 0.88, 0.2, 3.89, 1.2],
  CUCUMBER_WITH_PEEL_RAW: [15, 0.65, 0.11, 3.63, 0.5],
  CARROT_RAW: [44.98, 0.94, 0.35, 10.27, 3.1],
  OLIVE_OIL: [884, 0, 100, 0, 0],
  SUNFLOWER_OIL: [884, 0, 100, 0, 0],
  // P1-B7 growth: [kcal, protein, fat, carbs, fiber] per 100g, USDA SR Legacy.
  SALMON_ATLANTIC_COOKED: [206, 22.1, 12.35, 0, 0],
  TILAPIA_COOKED: [128, 26.15, 2.65, 0, 0],
  KING_MACKEREL_COOKED: [134, 26, 2.56, 0, 0],
  CHICKEN_THIGH_COOKED: [179, 24.84, 8.24, 0, 0],
  SKIM_MILK: [34, 3.37, 0.08, 4.96, 0],
  // B23-17 growth: [kcal, protein, fat, carbs, fiber] per 100g, verified 2026-11-08.
  SHRIMP_COOKED: [99, 24, 0.28, 0.2, 0],
  SARDINES_ATLANTIC_CANNED_OIL_DRAINED: [208, 24.6, 11.4, 0, 0],
  LAMB_LEG_ROASTED_LEAN: [204, 28.35, 9.17, 0, 0],
  BEEF_LIVER_PAN_FRIED: [175, 26.5, 4.68, 5.16, 0],
  GOAT_COOKED: [143, 27.1, 3.03, 0, 0],
  SEA_BASS_COOKED: [124, 23.6, 2.56, 0, 0],
  WHITE_KIDNEY_BEANS_COOKED: [139, 9.73, 0.35, 25.09, 6.3],
  RED_KIDNEY_BEANS_COOKED: [127, 8.67, 0.5, 22.8, 7.4],
  TOFU_RAW: [76, 8.08, 4.78, 1.87, 0.3],
  BROWN_RICE_COOKED: [123, 2.74, 0.97, 25.58, 1.6],
  BULGUR_COOKED: [83, 3.08, 0.24, 18.6, 4.5],
  CORN_YELLOW_COOKED: [96, 3.41, 1.5, 21, 2.4],
  COUSCOUS_COOKED: [112, 3.79, 0.16, 23.2, 1.4],
  VERMICELLI_COOKED: [158, 5.8, 0.93, 30.86, 1.8],
  TOAST_WHITE: [290, 9, 4, 54.5, 2.9],
  LETTUCE_GREEN_LEAF_RAW: [15, 1.36, 0.15, 2.87, 1.3],
  SPINACH_RAW: [23, 2.86, 0.39, 3.63, 2.2],
  BROCCOLI_RAW: [34, 2.82, 0.37, 6.64, 2.6],
  CAULIFLOWER_RAW: [25, 1.92, 0.28, 4.97, 2],
  ZUCCHINI_RAW: [17, 1.21, 0.32, 3.11, 1],
  GREEN_BEANS_RAW: [31, 1.83, 0.22, 6.97, 2.7],
  PEAS_GREEN_RAW: [81, 5.42, 0.4, 14.4, 5.7],
  MUSHROOMS_WHITE_RAW: [22, 3.09, 0.34, 3.26, 1],
  CABBAGE_RAW: [25, 1.28, 0.1, 5.8, 2.5],
  // EGG-01: grilled eggplant, verified 2026-11-09 (FDC 169229, cooked
  // equivalent — see the source test).
  EGGPLANT_GRILLED: [35, 0.83, 0.23, 8.73, 2.5],
  MANGO_RAW: [60, 0.82, 0.38, 15, 1.6],
  GRAPES_RED_RAW: [69, 0.72, 0.16, 18.1, 0.9],
  FIG_RAW: [74, 0.75, 0.3, 19.2, 2.9],
  POMEGRANATE_RAW: [83, 1.67, 1.17, 18.7, 4],
  PEACH_RAW: [39, 0.91, 0.25, 9.54, 1.5],
  PLUM_RAW: [46, 0.7, 0.28, 11.4, 1.4],
  PEAR_RAW: [57, 0.36, 0.14, 15.2, 3.1],
  KIWI_RAW: [61, 1.14, 0.52, 14.7, 3],
  PINEAPPLE_RAW: [50, 0.54, 0.12, 13.1, 1.4],
  CHERRY_RAW: [63, 1.06, 0.2, 16, 2.1],
  APRICOT_RAW: [48, 1.4, 0.39, 11.1, 2],
  MELON_CANTALOUPE_RAW: [34, 0.84, 0.19, 8.16, 0.9],
  KARISH_CHEESE: [136.39, 19.99, 3.87, 5.4, 0],
  FETA_CHEESE: [265, 14.2, 21.5, 3.88, 0],
  CHEDDAR_CHEESE: [408, 23.3, 34, 2.44, 0],
  MILK_WHOLE: [61, 3.15, 3.25, 4.8, 0],
  KEFIR: [61, 3.2, 3.4, 4.5, 0],
  WALNUTS_RAW: [654, 15.2, 65.2, 13.7, 6.7],
  CASHEWS_RAW: [553, 18.2, 43.8, 30.2, 3.3],
  PISTACHIOS_RAW: [560, 20.2, 45.3, 27.2, 10.6],
  HAZELNUTS_RAW: [628, 15, 60.8, 16.7, 9.7],
  PEANUTS_RAW: [567, 25.8, 49.2, 16.1, 8.5],
  FLAXSEEDS: [534, 18.3, 42.2, 28.9, 27.3],
  OLIVES_RIPE_CANNED: [116, 0.84, 10.9, 6.04, 1.6],
});

const EXPECTED_PORTIONS = Object.freeze({
  CHICKEN_BREAST_ROASTED_SKINLESS: [50, 250, 10, 150],
  TUNA_LIGHT_CANNED_WATER_DRAINED: [50, 200, 10, 100],
  BEEF_GROUND_90_LEAN_COOKED: [50, 250, 10, 150],
  EGG_WHOLE_HARD_BOILED: [50, 250, 10, 100],
  EGG_WHITE_COOKED: [50, 250, 10, 100],
  YOGURT_PLAIN_LOW_FAT: [100, 400, 25, 200],
  GREEK_YOGURT_PLAIN_NONFAT: [100, 400, 25, 200],
  COTTAGE_CHEESE_LOW_FAT_2_PERCENT: [50, 300, 25, 150],
  LENTILS_MATURE_COOKED: [50, 350, 25, 150],
  CHICKPEAS_MATURE_COOKED: [50, 350, 25, 150],
  FAVA_BEANS_MATURE_COOKED: [50, 350, 25, 150],
  RICE_WHITE_LONG_GRAIN_COOKED: [50, 400, 25, 200],
  POTATO_BOILED_WITHOUT_SKIN: [100, 500, 25, 250],
  OATS_ROLLED_DRY: [20, 150, 10, 50],
  BREAD_WHOLE_WHEAT: [25, 200, 25, 50],
  PASTA_SPAGHETTI_COOKED: [50, 400, 25, 200],
  BANANA_RAW: [50, 300, 10, 150],
  APPLE_RAW_WITH_SKIN: [50, 300, 10, 150],
  ORANGE_RAW: [50, 300, 10, 150],
  TOMATO_RED_RAW: [50, 400, 25, 150],
  CUCUMBER_WITH_PEEL_RAW: [50, 400, 25, 150],
  CARROT_RAW: [50, 400, 25, 150],
  OLIVE_OIL: [5, 40, 5, 10],
  SUNFLOWER_OIL: [5, 40, 5, 10],
  // P1-B7 growth: cooked proteins mirror chicken breast; skim milk mirrors yogurt.
  SALMON_ATLANTIC_COOKED: [50, 250, 10, 150],
  TILAPIA_COOKED: [50, 250, 10, 150],
  KING_MACKEREL_COOKED: [50, 250, 10, 150],
  CHICKEN_THIGH_COOKED: [50, 250, 10, 150],
  SKIM_MILK: [100, 400, 25, 200],
  // B23-17 growth: cooked proteins/legumes/starches mirror their class precedents.
  SHRIMP_COOKED: [50, 250, 10, 150],
  SARDINES_ATLANTIC_CANNED_OIL_DRAINED: [50, 200, 10, 100],
  LAMB_LEG_ROASTED_LEAN: [50, 250, 10, 150],
  BEEF_LIVER_PAN_FRIED: [50, 250, 10, 150],
  GOAT_COOKED: [50, 250, 10, 150],
  SEA_BASS_COOKED: [50, 250, 10, 150],
  WHITE_KIDNEY_BEANS_COOKED: [50, 350, 25, 150],
  RED_KIDNEY_BEANS_COOKED: [50, 350, 25, 150],
  TOFU_RAW: [50, 350, 25, 150],
  BROWN_RICE_COOKED: [50, 400, 25, 200],
  BULGUR_COOKED: [50, 400, 25, 200],
  CORN_YELLOW_COOKED: [50, 300, 25, 150],
  COUSCOUS_COOKED: [50, 400, 25, 200],
  VERMICELLI_COOKED: [50, 400, 25, 200],
  TOAST_WHITE: [25, 200, 25, 50],
  LETTUCE_GREEN_LEAF_RAW: [50, 400, 25, 150],
  SPINACH_RAW: [50, 400, 25, 150],
  BROCCOLI_RAW: [50, 400, 25, 150],
  CAULIFLOWER_RAW: [50, 400, 25, 150],
  ZUCCHINI_RAW: [50, 400, 25, 150],
  GREEN_BEANS_RAW: [50, 400, 25, 150],
  PEAS_GREEN_RAW: [50, 400, 25, 150],
  MUSHROOMS_WHITE_RAW: [50, 400, 25, 150],
  CABBAGE_RAW: [50, 400, 25, 150],
  EGGPLANT_GRILLED: [50, 400, 25, 150],
  MANGO_RAW: [50, 300, 10, 150],
  GRAPES_RED_RAW: [50, 300, 10, 150],
  FIG_RAW: [50, 300, 10, 150],
  POMEGRANATE_RAW: [50, 300, 10, 150],
  PEACH_RAW: [50, 300, 10, 150],
  PLUM_RAW: [50, 300, 10, 150],
  PEAR_RAW: [50, 300, 10, 150],
  KIWI_RAW: [50, 300, 10, 150],
  PINEAPPLE_RAW: [50, 300, 10, 150],
  CHERRY_RAW: [50, 300, 10, 150],
  APRICOT_RAW: [50, 300, 10, 150],
  MELON_CANTALOUPE_RAW: [50, 300, 10, 150],
  KARISH_CHEESE: [50, 300, 25, 150],
  FETA_CHEESE: [50, 300, 25, 150],
  CHEDDAR_CHEESE: [50, 300, 25, 150],
  MILK_WHOLE: [100, 400, 25, 200],
  KEFIR: [100, 400, 25, 200],
  WALNUTS_RAW: [5, 40, 5, 10],
  CASHEWS_RAW: [5, 40, 5, 10],
  PISTACHIOS_RAW: [5, 40, 5, 10],
  HAZELNUTS_RAW: [5, 40, 5, 10],
  PEANUTS_RAW: [5, 40, 5, 10],
  FLAXSEEDS: [5, 40, 5, 10],
  OLIVES_RIPE_CANNED: [10, 100, 10, 30],
});

const EXPECTED_SOURCES = Object.freeze({
  CHICKEN_BREAST_ROASTED_SKINLESS: [171477, "SR_LEGACY", "Chicken, broilers or fryers, breast, meat only, cooked, roasted", 1008, 1079],
  TUNA_LIGHT_CANNED_WATER_DRAINED: [173709, "SR_LEGACY", "Fish, tuna, light, canned in water, drained solids (Includes foods for USDA's Food Distribution Program)", 1008, 1079],
  BEEF_GROUND_90_LEAN_COOKED: [171794, "SR_LEGACY", "Beef, ground, 90% lean meat / 10% fat, crumbles, cooked, pan-browned", 1008, 1079],
  EGG_WHOLE_HARD_BOILED: [173424, "SR_LEGACY", "Egg, whole, cooked, hard-boiled", 1008, 1079],
  EGG_WHITE_COOKED: [2707170, "FNDDS", "Egg, white, cooked, no added fat", 1008, 1079],
  YOGURT_PLAIN_LOW_FAT: [170886, "SR_LEGACY", "Yogurt, plain, low fat", 1008, 1079],
  GREEK_YOGURT_PLAIN_NONFAT: [170894, "SR_LEGACY", "Yogurt, Greek, plain, nonfat (Includes foods for USDA's Food Distribution Program)", 1008, 1079],
  COTTAGE_CHEESE_LOW_FAT_2_PERCENT: [172182, "SR_LEGACY", "Cheese, cottage, lowfat, 2% milkfat", 1008, 1079],
  LENTILS_MATURE_COOKED: [172421, "SR_LEGACY", "Lentils, mature seeds, cooked, boiled, without salt", 1008, 1079],
  CHICKPEAS_MATURE_COOKED: [173757, "SR_LEGACY", "Chickpeas (garbanzo beans, bengal gram), mature seeds, cooked, boiled, without salt", 1008, 1079],
  FAVA_BEANS_MATURE_COOKED: [173753, "SR_LEGACY", "Broadbeans (fava beans), mature seeds, cooked, boiled, without salt", 1008, 1079],
  RICE_WHITE_LONG_GRAIN_COOKED: [169757, "SR_LEGACY", "Rice, white, long-grain, regular, unenriched, cooked without salt", 1008, 1079],
  POTATO_BOILED_WITHOUT_SKIN: [170440, "SR_LEGACY", "Potatoes, boiled, cooked without skin, flesh, without salt", 1008, 1079],
  OATS_ROLLED_DRY: [2346396, "FOUNDATION_FOOD", "Oats, whole grain, rolled, old fashioned", 2048, 2033],
  BREAD_WHOLE_WHEAT: [172688, "SR_LEGACY", "Bread, whole-wheat, commercially prepared", 1008, 1079],
  PASTA_SPAGHETTI_COOKED: [2708357, "FNDDS", "Pasta, cooked", 1008, 1079],
  BANANA_RAW: [1105314, "FOUNDATION_FOOD", "Bananas, ripe and slightly ripe, raw", 2048, 1079],
  APPLE_RAW_WITH_SKIN: [171688, "SR_LEGACY", "Apples, raw, with skin (Includes foods for USDA's Food Distribution Program)", 1008, 1079],
  ORANGE_RAW: [169097, "SR_LEGACY", "Oranges, raw, all commercial varieties", 1008, 1079],
  TOMATO_RED_RAW: [170457, "SR_LEGACY", "Tomatoes, red, ripe, raw, year round average", 1008, 1079],
  CUCUMBER_WITH_PEEL_RAW: [168409, "SR_LEGACY", "Cucumber, with peel, raw", 1008, 1079],
  CARROT_RAW: [2258586, "FOUNDATION_FOOD", "Carrots, mature, raw", 2048, 1079],
  OLIVE_OIL: [171413, "SR_LEGACY", "Oil, olive, salad or cooking", 1008, 1079],
  SUNFLOWER_OIL: [171025, "SR_LEGACY", "Oil, sunflower, linoleic, (approx. 65%)", 1008, 1079],
  // P1-B7 growth: verified 2026-11-04 against USDA-derived sources (see report).
  SALMON_ATLANTIC_COOKED: [175168, "SR_LEGACY", "Fish, salmon, Atlantic, farmed, cooked, dry heat", 1008, 1079],
  TILAPIA_COOKED: [175177, "SR_LEGACY", "Fish, tilapia, cooked, dry heat", 1008, 1079],
  KING_MACKEREL_COOKED: [174236, "SR_LEGACY", "Fish, mackerel, king, cooked, dry heat", 1008, 1079],
  CHICKEN_THIGH_COOKED: [172388, "SR_LEGACY", "Chicken, broilers or fryers, thigh, meat only, cooked, roasted", 1008, 1079],
  SKIM_MILK: [171269, "SR_LEGACY", "Milk, nonfat, fluid, with added vitamin A and vitamin D (fat free or skim)", 1008, 1079],
  // B23-17 growth: verified 2026-11-08. Karish and kefir are NOT here —
  // they carry non-FDC references (see NON_FDC_SOURCES below).
  SHRIMP_COOKED: [175180, "SR_LEGACY", "Crustaceans, shrimp, cooked", 1008, 1079],
  SARDINES_ATLANTIC_CANNED_OIL_DRAINED: [175139, "SR_LEGACY", "Fish, sardine, Atlantic, canned in oil, drained solids with bone", 1008, 1079],
  LAMB_LEG_ROASTED_LEAN: [174318, "SR_LEGACY", "Lamb, leg, sirloin half, separable lean only, trimmed to 1/4\" fat, choice, cooked, roasted", 1008, 1079],
  BEEF_LIVER_PAN_FRIED: [168627, "SR_LEGACY", "Beef, variety meats and by-products, liver, cooked, pan-fried", 1008, 1079],
  GOAT_COOKED: [175304, "SR_LEGACY", "Game meat, goat, cooked, roasted", 1008, 1079],
  SEA_BASS_COOKED: [173694, "SR_LEGACY", "Fish, sea bass, mixed species, cooked, dry heat", 1008, 1079],
  WHITE_KIDNEY_BEANS_COOKED: [175203, "SR_LEGACY", "Beans, white, mature seeds, cooked, boiled, without salt", 1008, 1079],
  RED_KIDNEY_BEANS_COOKED: [175194, "SR_LEGACY", "Beans, kidney, red, mature seeds, cooked, boiled, without salt", 1008, 1079],
  TOFU_RAW: [172476, "SR_LEGACY", "Tofu, raw, regular, prepared with calcium sulfate", 1008, 1079],
  BROWN_RICE_COOKED: [169704, "SR_LEGACY", "Rice, brown, long-grain, cooked (Includes foods for USDA's Food Distribution Program)", 1008, 1079],
  BULGUR_COOKED: [170287, "SR_LEGACY", "Bulgur, cooked", 1008, 1079],
  CORN_YELLOW_COOKED: [169999, "SR_LEGACY", "Corn, sweet, yellow, cooked, boiled, drained, without salt", 1008, 1079],
  COUSCOUS_COOKED: [169700, "SR_LEGACY", "Couscous, cooked", 1008, 1079],
  VERMICELLI_COOKED: [169737, "SR_LEGACY", "Pasta, cooked, enriched, without added salt", 1008, 1079],
  TOAST_WHITE: [174925, "SR_LEGACY", "Bread, white, commercially prepared, toasted", 1008, 1079],
  LETTUCE_GREEN_LEAF_RAW: [169249, "SR_LEGACY", "Lettuce, green leaf, raw", 1008, 1079],
  SPINACH_RAW: [168462, "SR_LEGACY", "Spinach, raw", 1008, 1079],
  BROCCOLI_RAW: [170379, "SR_LEGACY", "Broccoli, raw", 1008, 1079],
  CAULIFLOWER_RAW: [169986, "SR_LEGACY", "Cauliflower, raw", 1008, 1079],
  ZUCCHINI_RAW: [169291, "SR_LEGACY", "Squash, summer, zucchini, includes skin, raw", 1008, 1079],
  GREEN_BEANS_RAW: [169961, "SR_LEGACY", "Beans, snap, green, raw", 1008, 1079],
  PEAS_GREEN_RAW: [170419, "SR_LEGACY", "Peas, green, raw", 1008, 1079],
  MUSHROOMS_WHITE_RAW: [169251, "SR_LEGACY", "Mushrooms, white, raw", 1008, 1079],
  CABBAGE_RAW: [169975, "SR_LEGACY", "Cabbage, raw", 1008, 1079],
  EGGPLANT_GRILLED: [169229, "SR_LEGACY", "Eggplant, cooked, boiled, drained, without salt", 1008, 1079],
  MANGO_RAW: [169910, "SR_LEGACY", "Mangos, raw", 1008, 1079],
  GRAPES_RED_RAW: [174683, "SR_LEGACY", "Grapes, red or green (European type, such as Thompson seedless), raw", 1008, 1079],
  FIG_RAW: [173021, "SR_LEGACY", "Figs, raw", 1008, 1079],
  POMEGRANATE_RAW: [169134, "SR_LEGACY", "Pomegranates, raw", 1008, 1079],
  PEACH_RAW: [169928, "SR_LEGACY", "Peaches, yellow, raw", 1008, 1079],
  PLUM_RAW: [169949, "SR_LEGACY", "Plums, raw", 1008, 1079],
  PEAR_RAW: [169118, "SR_LEGACY", "Pears, raw", 1008, 1079],
  KIWI_RAW: [168153, "SR_LEGACY", "Kiwifruit, green, raw", 1008, 1079],
  PINEAPPLE_RAW: [169124, "SR_LEGACY", "Pineapple, raw, all varieties", 1008, 1079],
  CHERRY_RAW: [171719, "SR_LEGACY", "Cherries, sweet, raw", 1008, 1079],
  APRICOT_RAW: [171697, "SR_LEGACY", "Apricots, raw", 1008, 1079],
  MELON_CANTALOUPE_RAW: [169092, "SR_LEGACY", "Melons, cantaloupe, raw", 1008, 1079],
  FETA_CHEESE: [173420, "SR_LEGACY", "Cheese, feta", 1008, 1079],
  CHEDDAR_CHEESE: [328637, "FOUNDATION_FOOD", "Cheese, cheddar", 2048, 2033],
  MILK_WHOLE: [171265, "SR_LEGACY", "Milk, whole, 3.25% milkfat, with added vitamin D", 1008, 1079],
  WALNUTS_RAW: [170187, "SR_LEGACY", "Nuts, walnuts, english", 1008, 1079],
  CASHEWS_RAW: [170162, "SR_LEGACY", "Nuts, cashew nuts, raw", 1008, 1079],
  PISTACHIOS_RAW: [170184, "SR_LEGACY", "Nuts, pistachio nuts, raw", 1008, 1079],
  HAZELNUTS_RAW: [170581, "SR_LEGACY", "Nuts, hazelnuts or filberts", 1008, 1079],
  PEANUTS_RAW: [172430, "SR_LEGACY", "Peanuts, all types, raw", 1008, 1079],
  FLAXSEEDS: [169414, "SR_LEGACY", "Seeds, flaxseed", 1008, 1079],
  OLIVES_RIPE_CANNED: [169094, "SR_LEGACY", "Olives, ripe, canned (small-extra large)", 1008, 1079],
});

// B23-17 documented non-FDC sources (coordinator Q4): the catalog's only two
// items whose source is not a USDA FDC record. Karish has no USDA entry;
// generic kefir exists in no USDA dataset (only branded LIFEWAY low-fat).
const NON_FDC_SOURCES = Object.freeze({
  KARISH_CHEESE: "EGYPTIAN_FCT:Kareish cheese | TABLE:1 | Ghada et al. 2004, Egypt J Hosp Med 17(1):44-57 (NNI, 200 market samples)",
  KEFIR: "CIQUAL:Kefir, plain | ANSES Ciqual food composition table (generic plain kefir; no generic USDA record exists)",
});

// B23-17: the two items above, by code — every FDC-pattern assertion in this
// file skips them (they have no FDC id, data type, or nutrient ids).
const NON_FDC_SOURCE_CODES = new Set(Object.keys(NON_FDC_SOURCES));


const EXPECTED_TAGS = Object.freeze({
  CHICKEN_BREAST_ROASTED_SKINLESS: [["CHICKEN","POULTRY"], [], []],
  TUNA_LIGHT_CANNED_WATER_DRAINED: [["TUNA","FISH"], ["FISH"], []],
  BEEF_GROUND_90_LEAN_COOKED: [["BEEF","RED_MEAT"], [], []],
  EGG_WHOLE_HARD_BOILED: [["EGG","WHOLE_EGG"], ["EGG"], []],
  EGG_WHITE_COOKED: [["EGG","EGG_WHITE"], ["EGG"], []],
  YOGURT_PLAIN_LOW_FAT: [["YOGURT","DAIRY"], ["MILK"], ["LACTOSE"]],
  GREEK_YOGURT_PLAIN_NONFAT: [["GREEK_YOGURT","DAIRY"], ["MILK"], ["LACTOSE"]],
  COTTAGE_CHEESE_LOW_FAT_2_PERCENT: [["COTTAGE_CHEESE","DAIRY"], ["MILK"], ["LACTOSE"]],
  LENTILS_MATURE_COOKED: [["LENTILS","LEGUME"], [], []],
  CHICKPEAS_MATURE_COOKED: [["CHICKPEAS","LEGUME"], [], []],
  FAVA_BEANS_MATURE_COOKED: [["FAVA_BEANS","LEGUME"], ["FAVISM_G6PD","G6PD_FAVISM"], []],
  RICE_WHITE_LONG_GRAIN_COOKED: [["RICE","GRAIN"], [], []],
  POTATO_BOILED_WITHOUT_SKIN: [["POTATO","TUBER"], [], []],
  OATS_ROLLED_DRY: [["OATS","GRAIN"], ["GLUTEN"], ["GLUTEN"]],
  BREAD_WHOLE_WHEAT: [["WHOLE_WHEAT_BREAD","BREAD","WHEAT"], ["WHEAT"], ["GLUTEN"]],
  PASTA_SPAGHETTI_COOKED: [["PASTA","WHEAT"], ["WHEAT"], ["GLUTEN"]],
  BANANA_RAW: [["BANANA"], [], []],
  APPLE_RAW_WITH_SKIN: [["APPLE"], [], []],
  ORANGE_RAW: [["ORANGE"], [], []],
  TOMATO_RED_RAW: [["TOMATO"], [], []],
  CUCUMBER_WITH_PEEL_RAW: [["CUCUMBER"], [], []],
  CARROT_RAW: [["CARROT"], [], []],
  OLIVE_OIL: [["OLIVE_OIL","OIL"], [], []],
  SUNFLOWER_OIL: [["SUNFLOWER_OIL","OIL"], [], []],
  // P1-B7 growth: fish carry the FISH allergen; skim milk carries MILK/LACTOSE like yogurt.
  SALMON_ATLANTIC_COOKED: [["SALMON","FISH"], ["FISH"], []],
  TILAPIA_COOKED: [["TILAPIA","FISH"], ["FISH"], []],
  KING_MACKEREL_COOKED: [["MACKEREL","FISH"], ["FISH"], []],
  CHICKEN_THIGH_COOKED: [["CHICKEN","POULTRY"], [], []],
  SKIM_MILK: [["MILK","DAIRY"], ["MILK"], ["LACTOSE"]],
  // B23-17 growth: allergen tags use exactly the intake form's vocabulary
  // (FISH for shrimp/sardines/sea bass; TREE_NUT singular; PEANUT; LEGUMES for soy).
  // Tree nuts carry BOTH TREE_NUT and TREE_NUTS: the adapter's canonical
  // substance is singular, but raw allergy strings pass through verbatim as
  // plural (the old catalog's spelling) — with only the singular, cashews
  // and pistachios reached tree-nut-allergic L25 in the census.
  SHRIMP_COOKED: [["SHRIMP","SHELLFISH","FISH"], ["FISH"], []],
  SARDINES_ATLANTIC_CANNED_OIL_DRAINED: [["SARDINES","FISH"], ["FISH"], []],
  LAMB_LEG_ROASTED_LEAN: [["LAMB","RED_MEAT"], [], []],
  BEEF_LIVER_PAN_FRIED: [["LIVER","OFFAL","BEEF","RED_MEAT"], [], []],
  GOAT_COOKED: [["GOAT","RED_MEAT"], [], []],
  SEA_BASS_COOKED: [["SEA_BASS","FISH"], ["FISH"], []],
  WHITE_KIDNEY_BEANS_COOKED: [["WHITE_KIDNEY_BEANS","LEGUME"], [], []],
  RED_KIDNEY_BEANS_COOKED: [["RED_KIDNEY_BEANS","LEGUME"], [], []],
  TOFU_RAW: [["TOFU","SOY"], ["LEGUMES"], []],
  BROWN_RICE_COOKED: [["BROWN_RICE","GRAIN"], [], []],
  BULGUR_COOKED: [["BULGUR","WHEAT"], ["WHEAT"], ["GLUTEN"]],
  CORN_YELLOW_COOKED: [["CORN","GRAIN"], [], []],
  COUSCOUS_COOKED: [["COUSCOUS","WHEAT"], ["WHEAT"], ["GLUTEN"]],
  VERMICELLI_COOKED: [["VERMICELLI","WHEAT"], ["WHEAT"], ["GLUTEN"]],
  TOAST_WHITE: [["WHITE_TOAST","BREAD","WHEAT"], ["WHEAT"], ["GLUTEN"]],
  LETTUCE_GREEN_LEAF_RAW: [["LETTUCE"], [], []],
  SPINACH_RAW: [["SPINACH"], [], []],
  BROCCOLI_RAW: [["BROCCOLI"], [], []],
  CAULIFLOWER_RAW: [["CAULIFLOWER"], [], []],
  ZUCCHINI_RAW: [["ZUCCHINI"], [], []],
  GREEN_BEANS_RAW: [["GREEN_BEANS"], [], []],
  PEAS_GREEN_RAW: [["PEAS"], [], []],
  MUSHROOMS_WHITE_RAW: [["MUSHROOMS"], [], []],
  CABBAGE_RAW: [["CABBAGE"], [], []],
  // EGG-01: EGGPLANT_GRILLED carries the EGGPLANT allergen tag, so the
  // eggplant exclusion works end to end (catalog tag here + adapter
  // EGGPLANT substance). Identity stays ["EGGPLANT"] — the mango precedent.
  EGGPLANT_GRILLED: [["EGGPLANT"], ["EGGPLANT"], []],
  // B23-20: MANGO_RAW now carries the MANGO allergen tag, so the mango
  // exclusion works end to end (catalog tag here + adapter MANGO substance
  // in the intake+age group). Identity stays ["MANGO"].
  MANGO_RAW: [["MANGO"], ["MANGO"], []],
  GRAPES_RED_RAW: [["GRAPES"], [], []],
  FIG_RAW: [["FIG"], [], []],
  POMEGRANATE_RAW: [["POMEGRANATE"], [], []],
  PEACH_RAW: [["PEACH"], [], []],
  PLUM_RAW: [["PLUM"], [], []],
  PEAR_RAW: [["PEAR"], [], []],
  KIWI_RAW: [["KIWI"], [], []],
  PINEAPPLE_RAW: [["PINEAPPLE"], [], []],
  CHERRY_RAW: [["CHERRY"], [], []],
  APRICOT_RAW: [["APRICOT"], [], []],
  MELON_CANTALOUPE_RAW: [["MELON"], [], []],
  KARISH_CHEESE: [["KARISH_CHEESE","DAIRY"], ["MILK"], ["LACTOSE"]],
  FETA_CHEESE: [["FETA","DAIRY"], ["MILK"], ["LACTOSE"]],
  CHEDDAR_CHEESE: [["CHEDDAR","DAIRY"], ["MILK"], ["LACTOSE"]],
  MILK_WHOLE: [["MILK","DAIRY"], ["MILK"], ["LACTOSE"]],
  KEFIR: [["KEFIR","DAIRY"], ["MILK"], ["LACTOSE"]],
  WALNUTS_RAW: [["WALNUTS","TREE_NUT"], ["TREE_NUT","TREE_NUTS"], []],
  CASHEWS_RAW: [["CASHEWS","TREE_NUT"], ["TREE_NUT","TREE_NUTS"], []],
  PISTACHIOS_RAW: [["PISTACHIOS","TREE_NUT"], ["TREE_NUT","TREE_NUTS"], []],
  HAZELNUTS_RAW: [["HAZELNUTS","TREE_NUT"], ["TREE_NUT","TREE_NUTS"], []],
  PEANUTS_RAW: [["PEANUTS"], ["PEANUT"], []],
  FLAXSEEDS: [["FLAXSEEDS","SEEDS"], [], []],
  OLIVES_RIPE_CANNED: [["OLIVES","OLIVE"], [], []],
});

const EXPECTED_SWAP_GROUPS = Object.freeze([
  ["BREAKFAST_STARCHES", "STARCH", ["BREAD_WHOLE_WHEAT", "OATS_ROLLED_DRY", "TOAST_WHITE"]],
  ["COOKED_LEGUMES", "LEGUME", ["CHICKPEAS_MATURE_COOKED", "FAVA_BEANS_MATURE_COOKED", "LENTILS_MATURE_COOKED", "RED_KIDNEY_BEANS_COOKED", "TOFU_RAW", "WHITE_KIDNEY_BEANS_COOKED"]],
  ["COOKED_STARCHES", "STARCH", ["BROWN_RICE_COOKED", "BULGUR_COOKED", "CORN_YELLOW_COOKED", "COUSCOUS_COOKED", "PASTA_SPAGHETTI_COOKED", "POTATO_BOILED_WITHOUT_SKIN", "RICE_WHITE_LONG_GRAIN_COOKED", "VERMICELLI_COOKED"]],
  ["COOKING_OILS", "ADDED_FAT", ["OLIVES_RIPE_CANNED", "OLIVE_OIL", "SUNFLOWER_OIL"]],
  ["LEAN_ANIMAL_PROTEIN", "ANIMAL_PROTEIN", ["CHICKEN_BREAST_ROASTED_SKINLESS", "CHICKEN_THIGH_COOKED", "KING_MACKEREL_COOKED", "SALMON_ATLANTIC_COOKED", "SARDINES_ATLANTIC_CANNED_OIL_DRAINED", "SEA_BASS_COOKED", "SHRIMP_COOKED", "TILAPIA_COOKED", "TUNA_LIGHT_CANNED_WATER_DRAINED"]],
  ["NUTS_SEEDS", "ADDED_FAT", ["CASHEWS_RAW", "FLAXSEEDS", "HAZELNUTS_RAW", "PEANUTS_RAW", "PISTACHIOS_RAW", "WALNUTS_RAW"]],
  ["PLAIN_DAIRY_PROTEIN", "DAIRY_PROTEIN", ["CHEDDAR_CHEESE", "COTTAGE_CHEESE_LOW_FAT_2_PERCENT", "FETA_CHEESE", "GREEK_YOGURT_PLAIN_NONFAT", "KARISH_CHEESE", "KEFIR", "MILK_WHOLE", "SKIM_MILK", "YOGURT_PLAIN_LOW_FAT"]],
  ["RAW_VEGETABLES", "NON_STARCH_VEGETABLE", ["BROCCOLI_RAW", "CABBAGE_RAW", "CARROT_RAW", "CAULIFLOWER_RAW", "CUCUMBER_WITH_PEEL_RAW", "EGGPLANT_GRILLED", "GREEN_BEANS_RAW", "LETTUCE_GREEN_LEAF_RAW", "MUSHROOMS_WHITE_RAW", "PEAS_GREEN_RAW", "SPINACH_RAW", "TOMATO_RED_RAW", "ZUCCHINI_RAW"]],
  ["RED_MEAT", "ANIMAL_PROTEIN", ["GOAT_COOKED", "LAMB_LEG_ROASTED_LEAN"]],
  ["WHOLE_FRUITS", "FRUIT", ["APPLE_RAW_WITH_SKIN", "APRICOT_RAW", "BANANA_RAW", "CHERRY_RAW", "FIG_RAW", "GRAPES_RED_RAW", "KIWI_RAW", "MANGO_RAW", "MELON_CANTALOUPE_RAW", "ORANGE_RAW", "PEACH_RAW", "PEAR_RAW", "PINEAPPLE_RAW", "PLUM_RAW", "POMEGRANATE_RAW"]],
]);

const STORAGE_REQUIRED = new Set([
  "CHICKEN_BREAST_ROASTED_SKINLESS",
  "BEEF_GROUND_90_LEAN_COOKED",
  "EGG_WHOLE_HARD_BOILED",
  "EGG_WHITE_COOKED",
  "YOGURT_PLAIN_LOW_FAT",
  "GREEK_YOGURT_PLAIN_NONFAT",
  "COTTAGE_CHEESE_LOW_FAT_2_PERCENT",
  "LENTILS_MATURE_COOKED",
  "CHICKPEAS_MATURE_COOKED",
  "FAVA_BEANS_MATURE_COOKED",
  "RICE_WHITE_LONG_GRAIN_COOKED",
  "POTATO_BOILED_WITHOUT_SKIN",
  "PASTA_SPAGHETTI_COOKED",
  "SALMON_ATLANTIC_COOKED",
  "TILAPIA_COOKED",
  "KING_MACKEREL_COOKED",
  "CHICKEN_THIGH_COOKED",
  "SKIM_MILK",
  "SHRIMP_COOKED",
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
  "KARISH_CHEESE",
  "FETA_CHEESE",
  "CHEDDAR_CHEESE",
  "MILK_WHOLE",
  "KEFIR",
  "EGGPLANT_GRILLED",
]);

const REHEATING_REQUIRED = new Set([
  "CHICKEN_BREAST_ROASTED_SKINLESS",
  "BEEF_GROUND_90_LEAN_COOKED",
  "LENTILS_MATURE_COOKED",
  "CHICKPEAS_MATURE_COOKED",
  "FAVA_BEANS_MATURE_COOKED",
  "RICE_WHITE_LONG_GRAIN_COOKED",
  "POTATO_BOILED_WITHOUT_SKIN",
  "PASTA_SPAGHETTI_COOKED",
  "SALMON_ATLANTIC_COOKED",
  "TILAPIA_COOKED",
  "KING_MACKEREL_COOKED",
  "CHICKEN_THIGH_COOKED",
  "SHRIMP_COOKED",
  "LAMB_LEG_ROASTED_LEAN",
  "BEEF_LIVER_PAN_FRIED",
  "GOAT_COOKED",
  "SEA_BASS_COOKED",
  "WHITE_KIDNEY_BEANS_COOKED",
  "RED_KIDNEY_BEANS_COOKED",
  "BROWN_RICE_COOKED",
  "BULGUR_COOKED",
  "CORN_YELLOW_COOKED",
  "COUSCOUS_COOKED",
  "VERMICELLI_COOKED",
  "EGGPLANT_GRILLED",
]);

const SOURCE_REFERENCE_PATTERN = /^FDC:(\d+) \| DATA_TYPE:(FOUNDATION_FOOD|SR_LEGACY|FNDDS) \| DESCRIPTION:(.+) \| ENERGY_NUTRIENT_ID:(\d+) \| FIBER_NUTRIENT_ID:(\d+)$/u;
const NUTRITION_KEYS = Object.freeze([
  "calories_kcal",
  "protein_g",
  "fat_g",
  "carbohydrate_g",
  "fiber_g",
]);
const PORTION_KEYS = Object.freeze([
  "minimum_g",
  "maximum_g",
  "step_g",
  "default_g",
]);
const SHEET_NAMES = Object.freeze([
  "Instructions",
  "Foods",
  "Nutrition",
  "Portions",
  "Patterns",
  "Markets",
  "Tags",
  "Swap_Groups",
  "_Lists",
]);
const DATA_SHEET_WIDTHS = Object.freeze({
  Foods: 14,
  Nutrition: 6,
  Portions: 5,
  Patterns: 3,
  Markets: 3,
  Tags: 4,
  Swap_Groups: 3,
});

let committedCatalogPromise;
let importedCatalogPromise;

function committedCatalog() {
  committedCatalogPromise ??= readFile(PRODUCTION_JSON_PATH, "utf8")
    .then((value) => JSON.parse(value));
  return committedCatalogPromise;
}

function importedCatalog() {
  importedCatalogPromise ??= importNutritionFoodCatalogWorkbook(
    PRODUCTION_WORKBOOK_PATH,
  );
  return importedCatalogPromise;
}

function sourceParts(item) {
  const match = SOURCE_REFERENCE_PATTERN.exec(item.source.reference);
  assert.ok(match, item.food_code);
  return {
    fdcId: Number(match[1]),
    dataType: match[2],
    description: match[3],
    energyNutrientId: Number(match[4]),
    fiberNutrientId: Number(match[5]),
  };
}

function itemByCode(catalog, foodCode) {
  const item = catalog.items.find(({ food_code }) => food_code === foodCode);
  assert.ok(item, foodCode);
  return item;
}

function hasData(row, columnCount) {
  for (let column = 1; column <= columnCount; column += 1) {
    const value = row.getCell(column).value;
    if (value !== null && value !== undefined && value !== "") {
      return true;
    }
  }
  return false;
}

test("production workbook exists and ExcelJS can open it", async () => {
  await access(PRODUCTION_WORKBOOK_PATH);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(PRODUCTION_WORKBOOK_PATH);
  assert.equal(workbook.worksheets.length, 9);
});

test("production JSON exists and parses as JSON", async () => {
  await access(PRODUCTION_JSON_PATH);
  assert.equal(typeof await committedCatalog(), "object");
});

test("the current workbook importer accepts the production workbook", async () => {
  const catalog = await importedCatalog();
  assert.equal(catalog.food_catalog_version, "nutrition-food-catalog-v1");
});

// F2: the workbook can only reproduce the part of the committed JSON that the
// workbook schema carries. P2-C2 added reference_items (47 rows) and the
// per-item canonical-mapping fields (culinary_code, plan_food_code,
// plan_registry_twin, value_for_registry_codes) to the committed JSON; the
// workbook has no columns for them and the importer cannot produce them, so a
// whole-catalog deep-equal can never pass. Those fields are covered by
// canonical-food-table-sync.test.js. This test guards the workbook mirror:
// every workbook-produced field must deep-equal the committed JSON.
test("the imported workbook catalog deep-equals the committed JSON's workbook-produced part", async () => {
  const committed = await committedCatalog();
  const workbookPart = structuredClone(committed);
  delete workbookPart.reference_items;
  delete workbookPart.reference_items_count;
  for (const item of workbookPart.items) {
    delete item.culinary_code;
    delete item.plan_food_code;
    delete item.plan_registry_twin;
    delete item.value_for_registry_codes;
  }
  assert.deepEqual(await importedCatalog(), workbookPart);
});

test("the production catalog contains exactly 78 items", async () => {
  assert.equal((await committedCatalog()).items_count, 78);
});

test("the production catalog contains exactly 78 active items", async () => {
  assert.equal((await committedCatalog()).active_items_count, 78);
});

test("food class counts match the required eight-class distribution", async () => {
  const catalog = await committedCatalog();
  const counts = Object.fromEntries(Object.keys(EXPECTED_CLASS_COUNTS).map(
    (foodClass) => [
      foodClass,
      catalog.items.filter((item) => item.food_class === foodClass).length,
    ],
  ));
  assert.deepEqual(counts, EXPECTED_CLASS_COUNTS);
});

test("the 78 food codes retain the required exact order", async () => {
  assert.deepEqual(
    (await committedCatalog()).items.map(({ food_code }) => food_code),
    EXPECTED_FOOD_CODES,
  );
});

test("every production item is active", async () => {
  assert.ok((await committedCatalog()).items.every(({ is_active }) => is_active));
});

test("every production item has the six markets in exact policy order", async () => {
  for (const item of (await committedCatalog()).items) {
    assert.deepEqual(item.available_markets, EXPECTED_MARKETS, item.food_code);
  }
});

test("every production source uses FOOD_COMPOSITION_DATABASE", async () => {
  for (const item of (await committedCatalog()).items) {
    assert.equal(item.source.type, "FOOD_COMPOSITION_DATABASE", item.food_code);
  }
});

test("every production source names USDA FoodData Central", async () => {
  for (const item of (await committedCatalog()).items) {
    if (NON_FDC_SOURCE_CODES.has(item.food_code)) continue;
    assert.equal(item.source.name, "USDA FoodData Central", item.food_code);
  }
  // B23-17 documented exceptions (coordinator Q4): karish = Egyptian FCT,
  // kefir = Ciqual (ANSES, France). Both are pinned in batch23-growth-tranche.test.js.
  assert.equal(itemByCode(await committedCatalog(), "KARISH_CHEESE").source.name, "Egyptian Food Composition Tables (National Nutrition Institute)");
  assert.equal(itemByCode(await committedCatalog(), "KEFIR").source.name, "Ciqual (ANSES, France)");
});

// P1-B7 growth items were verified 2026-11-04; the original 24 keep 2026-07-17.
// Dates are per-item and honest, never backdated to the original batch date.
// B23-17 growth items were verified 2026-11-08.
// EGG-01 item verified 2026-11-09.
const B23_GROWTH_CODES = new Set([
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
]);

const P1B7_GROWTH_CODES = new Set([
  "SALMON_ATLANTIC_COOKED",
  "TILAPIA_COOKED",
  "KING_MACKEREL_COOKED",
  "CHICKEN_THIGH_COOKED",
  "SKIM_MILK",
]);

const EGG01_CODES = new Set([
  "EGGPLANT_GRILLED",
]);

test("every production source uses the required checked date", async () => {
  for (const item of (await committedCatalog()).items) {
    assert.equal(
      item.source.checked_date,
      EGG01_CODES.has(item.food_code) ? "2026-11-09"
        : B23_GROWTH_CODES.has(item.food_code) ? "2026-11-08"
        : P1B7_GROWTH_CODES.has(item.food_code) ? "2026-11-04" : "2026-07-17",
      item.food_code,
    );
  }
});

test("every source reference includes exact FDC, type, description, energy, and fiber metadata", async () => {
  for (const item of (await committedCatalog()).items) {
    if (NON_FDC_SOURCE_CODES.has(item.food_code)) {
      assert.equal(item.source.reference, NON_FDC_SOURCES[item.food_code], item.food_code);
      continue;
    }
    const expected = EXPECTED_SOURCES[item.food_code];
    const actual = sourceParts(item);
    assert.deepEqual(
      [actual.fdcId, actual.dataType, actual.description, actual.energyNutrientId, actual.fiberNutrientId],
      expected,
      item.food_code,
    );
  }
});

test("all 76 FDC IDs are unique", async () => {
  const ids = (await committedCatalog()).items
    .filter((item) => !NON_FDC_SOURCE_CODES.has(item.food_code))
    .map((item) => sourceParts(item).fdcId);
  assert.equal(new Set(ids).size, 76);
});

test("the batch contains no branded or manufacturer-label record", async () => {
  for (const item of (await committedCatalog()).items) {
    assert.doesNotMatch(item.source.reference, /BRANDED|MANUFACTURER/u, item.food_code);
    assert.notEqual(item.source.type, "MANUFACTURER_LABEL", item.food_code);
  }
});

test("all five nutrition fields are finite numbers for every item", async () => {
  for (const item of (await committedCatalog()).items) {
    for (const key of NUTRITION_KEYS) {
      assert.equal(Number.isFinite(item.nutrition_per_100g[key]), true, `${item.food_code}.${key}`);
    }
  }
});

test("all nutrition values exactly match the verified per-100g source values", async () => {
  for (const item of (await committedCatalog()).items) {
    assert.deepEqual(
      NUTRITION_KEYS.map((key) => item.nutrition_per_100g[key]),
      EXPECTED_NUTRITION[item.food_code],
      item.food_code,
    );
  }
});

test("all portion rules exactly match the approved solver bounds", async () => {
  for (const item of (await committedCatalog()).items) {
    assert.deepEqual(
      PORTION_KEYS.map((key) => item.portion_rule_g[key]),
      EXPECTED_PORTIONS[item.food_code],
      item.food_code,
    );
  }
});

// B23-17 (Karim's palatability rule, 2026-11-08): five items do not take the
// full class pattern list. Heavy main-dish meats (lamb, goat, liver) are
// mains-only; a piece of sea bass or shrimp is not a snack.
const PATTERN_OVERRIDES = Object.freeze({
  LAMB_LEG_ROASTED_LEAN: Object.freeze(["MAIN_CLASSIC", "EVENING_CLASSIC"]),
  GOAT_COOKED: Object.freeze(["MAIN_CLASSIC", "EVENING_CLASSIC"]),
  BEEF_LIVER_PAN_FRIED: Object.freeze(["MAIN_CLASSIC", "EVENING_CLASSIC"]),
  SEA_BASS_COOKED: Object.freeze(["MAIN_CLASSIC", "EVENING_CLASSIC", "EVENING_LIGHT_SAVORY"]),
  SHRIMP_COOKED: Object.freeze(["MAIN_CLASSIC", "EVENING_CLASSIC", "EVENING_LIGHT_SAVORY"]),
});

test("pattern mappings exactly match the required order for each food class", async () => {
  for (const item of (await committedCatalog()).items) {
    assert.deepEqual(
      item.compatible_pattern_codes,
      PATTERN_OVERRIDES[item.food_code] ?? EXPECTED_PATTERNS_BY_CLASS[item.food_class],
      item.food_code,
    );
  }
});

test("identity, allergen, and intolerance tags do not exceed the approved list", async () => {
  for (const item of (await committedCatalog()).items) {
    const [identity, allergens, intolerances] = EXPECTED_TAGS[item.food_code];
    assert.deepEqual(item.tags, {
      identity_tags: identity,
      allergen_tags: allergens,
      intolerance_tags: intolerances,
    }, item.food_code);
  }
});

// B2-ALLERGEN: rolled oats must not claim WHEAT (oats are not wheat), but
// they MUST carry the GLUTEN safety tag on both fields: the oats actually
// served are not gluten-free (the culinary ROLLED_OATS row carries
// is_gluten_free: false), and without the tag the selection stage serves
// oats to celiac clients. The old form of this test forbade GLUTEN in any
// oats tag; that compositional stance is what left the selection leak open.
test("rolled oats do not claim WHEAT but do carry the GLUTEN safety tag", async () => {
  const oats = itemByCode(await committedCatalog(), "OATS_ROLLED_DRY");
  const tags = Object.values(oats.tags).flat();
  assert.equal(tags.includes("WHEAT"), false);
  assert.equal(tags.includes("GLUTEN"), true);
  assert.deepEqual(oats.tags.allergen_tags, ["GLUTEN"]);
  assert.deepEqual(oats.tags.intolerance_tags, ["GLUTEN"]);
});

test("every derived swap group has at least two active items", async () => {
  for (const group of (await committedCatalog()).swap_groups) {
    assert.ok(group.active_item_codes.length >= 2, group.group_code);
  }
});

test("the ten required swap groups and memberships are exact", async () => {
  assert.deepEqual(
    (await committedCatalog()).swap_groups.map((group) => [
      group.group_code,
      group.food_class,
      group.active_item_codes,
    ]),
    EXPECTED_SWAP_GROUPS,
  );
});

test("beef, whole egg, egg white, and liver remain non-swappable", async () => {
  const catalog = await committedCatalog();
  for (const foodCode of [
    "BEEF_GROUND_90_LEAN_COOKED",
    "EGG_WHOLE_HARD_BOILED",
    "EGG_WHITE_COOKED",
    // B23-17: liver is offal — no real substitute in the red-meat group.
    "BEEF_LIVER_PAN_FRIED",
  ]) {
    assert.deepEqual(itemByCode(catalog, foodCode).swap, {
      is_swappable: false,
      group_code: null,
    });
  }
});

test("storage and reheating logistics exactly match the approved policy", async () => {
  for (const item of (await committedCatalog()).items) {
    assert.deepEqual(item.logistics, {
      requires_storage: STORAGE_REQUIRED.has(item.food_code),
      requires_reheating: REHEATING_REQUIRED.has(item.food_code),
    }, item.food_code);
  }
});

test("the official template remains empty", async () => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(OFFICIAL_TEMPLATE_PATH);
  for (const [sheetName, columnCount] of Object.entries(DATA_SHEET_WIDTHS)) {
    const worksheet = workbook.getWorksheet(sheetName);
    for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber += 1) {
      assert.equal(hasData(worksheet.getRow(rowNumber), columnCount), false, `${sheetName}!${rowNumber}`);
    }
  }
});

test("the production catalog directory contains the required batch without temporary build artifacts", async () => {
  const fileNames = await readdir(CATALOG_DIRECTORY);

  assert.ok(fileNames.includes("core-global-food-batch-v1.xlsx"));
  assert.ok(fileNames.includes("core-global-food-batch-v1.json"));

  const temporaryArtifacts = fileNames.filter((fileName) => {
    const normalizedName = fileName.toLowerCase();
    return /\.(?:tmp|temp|mjs|js|csv)$/u.test(normalizedName)
      || normalizedName.includes("draft")
      || normalizedName.includes("final-final")
      || fileName.startsWith("~");
  });

  assert.deepEqual(temporaryArtifacts, []);
});

test("DATA_TYPE allows only FOUNDATION_FOOD, SR_LEGACY, or FNDDS", async () => {
  const types = new Set((await committedCatalog()).items.filter((item) => !NON_FDC_SOURCE_CODES.has(item.food_code)).map((item) => sourceParts(item).dataType));
  assert.deepEqual([...types].sort(), ["FNDDS", "FOUNDATION_FOOD", "SR_LEGACY"]);
});

test("Foundation records use only energy nutrient 2048 or 2047", async () => {
  for (const item of (await committedCatalog()).items) {
    if (NON_FDC_SOURCE_CODES.has(item.food_code)) continue;
    const source = sourceParts(item);
    if (source.dataType === "FOUNDATION_FOOD") {
      assert.ok([2048, 2047].includes(source.energyNutrientId), item.food_code);
    }
  }
});

test("SR Legacy and FNDDS records use only energy nutrient 1008", async () => {
  for (const item of (await committedCatalog()).items) {
    if (NON_FDC_SOURCE_CODES.has(item.food_code)) continue;
    const source = sourceParts(item);
    if (source.dataType !== "FOUNDATION_FOOD") {
      assert.equal(source.energyNutrientId, 1008, item.food_code);
    }
  }
});

test("all records use only fiber nutrient 1079 or 2033", async () => {
  for (const item of (await committedCatalog()).items) {
    if (NON_FDC_SOURCE_CODES.has(item.food_code)) continue;
    assert.ok([1079, 2033].includes(sourceParts(item).fiberNutrientId), item.food_code);
  }
});

test("each item source reference names exactly one FDC record", async () => {
  for (const item of (await committedCatalog()).items) {
    if (NON_FDC_SOURCE_CODES.has(item.food_code)) {
      // Documented non-FDC sources name no FDC record at all.
      assert.equal((item.source.reference.match(/FDC:/gu) ?? []).length, 0, item.food_code);
      continue;
    }
    assert.equal((item.source.reference.match(/FDC:/gu) ?? []).length, 1, item.food_code);
  }
});

test("rolled oats validly use fiber nutrient 2033", async () => {
  const oats = itemByCode(await committedCatalog(), "OATS_ROLLED_DRY");
  assert.equal(sourceParts(oats).fiberNutrientId, 2033);
});

test("cooked egg white uses the explicitly approved FNDDS 2707170 record", async () => {
  const eggWhite = itemByCode(await committedCatalog(), "EGG_WHITE_COOKED");
  assert.deepEqual(sourceParts(eggWhite), {
    fdcId: 2707170,
    dataType: "FNDDS",
    description: "Egg, white, cooked, no added fat",
    energyNutrientId: 1008,
    fiberNutrientId: 1079,
  });
  assert.deepEqual(eggWhite.nutrition_per_100g, {
    calories_kcal: 52,
    protein_g: 10.7,
    fat_g: 0,
    carbohydrate_g: 2.35,
    fiber_g: 0,
  });
});

test("the production workbook preserves sheet order and hides _Lists", async () => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(PRODUCTION_WORKBOOK_PATH);
  assert.deepEqual(workbook.worksheets.map(({ name }) => name), SHEET_NAMES);
  assert.equal(workbook.getWorksheet("_Lists").state, "hidden");
});

test("the production workbook preserves required data validations", async () => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(PRODUCTION_WORKBOOK_PATH);
  const cells = [
    ["Foods", "D2"], ["Foods", "E2"], ["Foods", "F2"],
    ["Foods", "H2"], ["Foods", "I2"], ["Foods", "J2"],
    ["Foods", "K2"], ["Patterns", "C2"], ["Markets", "C2"],
    ["Tags", "B2"], ["Swap_Groups", "B2"],
  ];
  for (const [sheetName, address] of cells) {
    const validation = workbook.getWorksheet(sheetName).getCell(address).dataValidation;
    assert.equal(validation.type, "list", `${sheetName}!${address}`);
    assert.ok(validation.formulae.length > 0, `${sheetName}!${address}`);
  }
});

test("the production workbook preserves required instructions", async () => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(PRODUCTION_WORKBOOK_PATH);
  const instructions = workbook.getWorksheet("Instructions");
  assert.deepEqual(["B2", "B3", "B4", "B5"].map(
    (address) => instructions.getCell(address).value,
  ), [
    "nutrition-food-catalog-workbook-v1",
    "nutrition-food-catalog-v1",
    "PER_100G",
    "EG,SA,KW,BH,QA,AE",
  ]);
});

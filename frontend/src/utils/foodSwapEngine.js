/**
 * Food Swap & Contextual Culinary Pairing Engine
 *
 * 1. Taste Profile Partitioning (Contextual Pairing Guard):
 *    - BREAKFAST_SAVORY_PROTEIN (Eggs, Egg Whites, Cottage Cheese, Turkey, Fava Beans)
 *    - SWEET_SHAKE_PROTEIN (Greek Yogurt, Whey Protein, Casein)
 *    - MAIN_MEAL_PROTEIN (Chicken Breast, Thighs, Lean Beef, Sirloin, White Fish, Shrimp, Salmon, Tuna)
 *    - BREAKFAST_CARB (Oats, Baladi Bread, Whole Wheat Toast, Rice Cakes, Fruits)
 *    - MAIN_CARB (Basmati/White Rice, Potatoes, Sweet Potatoes, Whole Wheat Pasta, Molokhia)
 *    - HEALTHY_FAT (Olive Oil, Almonds, Avocado)
 *
 * 2. Strict Clinical Guardrails (G6PD, Celiac, Gout, Renal eGFR, Lactose, Bariatric)
 * 3. Travel & Dining Mode Hand-Portion Converter (Palm, Fist, Thumb, Cupped Hand)
 * 4. Pre-Engineered Dining Blueprints (Grilled Skewers, Diet Shawarma, Emergency Supermarket)
 */

import { RECIPES, RECIPE_REFERENCE } from '../data/recipeReference.js';
import { isCloseInValue } from './swapExchangeRules.js';

export const TASTE_PROFILES = {
  BREAKFAST_SAVORY_PROTEIN: 'BREAKFAST_SAVORY_PROTEIN',
  SWEET_SHAKE_PROTEIN: 'SWEET_SHAKE_PROTEIN',
  MAIN_MEAL_PROTEIN: 'MAIN_MEAL_PROTEIN',
  BREAKFAST_CARB: 'BREAKFAST_CARB',
  MAIN_CARB: 'MAIN_CARB',
  HEALTHY_FAT: 'HEALTHY_FAT',
  FRUIT_CARB: 'FRUIT_CARB',
  FREE_VEGETABLE: 'FREE_VEGETABLE',
  MIXED_MAIN_DISH: 'MIXED_MAIN_DISH'
};

export const GLYCEMIC_INDEX_LEVELS = Object.freeze({
  LOW: 'LOW',
  MEDIUM: 'MEDIUM',
  HIGH: 'HIGH'
});

export const FODMAP_LEVELS = Object.freeze({
  LOW: 'LOW',
  MEDIUM: 'MEDIUM',
  HIGH: 'HIGH'
});

// BEGIN GENERATED FOOD_DATABASE
// DO NOT EDIT — generated from data/catalogs/core-global-food-batch-v1.json
// by scripts/generate-food-copies.mjs (npm run food:copies:generate).
// Canonical-resolved entries take their macros from the canonical table;
// the rest come from frontend/src/data/foodDatabaseLegacySupplement.js.
export const FOOD_DATABASE = {
  // --- MAIN MEAL PROTEINS ---
  CHICKEN_BREAST: {
    code: 'CHICKEN_BREAST',
    name_ar: 'صدور دجاج مشوية',
    name_en: 'Grilled Chicken Breast',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.MAIN_MEAL_PROTEIN,
    protein_per_100g: 31,
    carbs_per_100g: 0,
    fat_per_100g: 3.6,
    calories_per_100g: 165,
    yield_factor_raw_to_cooked: 0.75,
    allergens: [],
    purine_level: 'LOW_MODERATE',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  SKINLESS_CHICKEN_THIGHS: {
    code: 'SKINLESS_CHICKEN_THIGHS',
    name_ar: 'أوراك دجاج مخلية بدون جلد مشوية',
    name_en: 'Grilled Skinless Boneless Chicken Thighs',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.MAIN_MEAL_PROTEIN,
    protein_per_100g: 24.8,
    carbs_per_100g: 0,
    fat_per_100g: 8.2,
    calories_per_100g: 179,
    yield_factor_raw_to_cooked: 0.75,
    allergens: [],
    purine_level: 'LOW_MODERATE',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  LEAN_GROUND_BEEF_95_5: {
    code: 'LEAN_GROUND_BEEF_95_5',
    name_ar: 'لحم بقري مفروم صافي قليل الدسم (95/5)',
    name_en: 'Lean Ground Beef 95/5',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.MAIN_MEAL_PROTEIN,
    protein_per_100g: 26.3,
    carbs_per_100g: 0,
    fat_per_100g: 6.8,
    calories_per_100g: 174,
    yield_factor_raw_to_cooked: 0.72,
    allergens: [],
    purine_level: 'HIGH',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  LEAN_VEAL_BEEF: {
    code: 'LEAN_VEAL_BEEF',
    name_ar: 'لحم بقري بتلو خالي الدهن',
    name_en: 'Lean Veal Beef',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.MAIN_MEAL_PROTEIN,
    protein_per_100g: 28.1,
    carbs_per_100g: 0,
    fat_per_100g: 3.4,
    calories_per_100g: 150,
    yield_factor_raw_to_cooked: 0.72,
    allergens: [],
    purine_level: 'HIGH',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  COD_ATLANTIC_COOKED: {
    code: 'COD_ATLANTIC_COOKED',
    name_ar: 'سمك فيليه قد مشوي',
    name_en: 'Grilled Atlantic Cod Fillet',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.MAIN_MEAL_PROTEIN,
    protein_per_100g: 22.8,
    carbs_per_100g: 0,
    fat_per_100g: 0.9,
    calories_per_100g: 105,
    yield_factor_raw_to_cooked: 0.80,
    allergens: ['FISH'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  SHRIMP_GRILLED: {
    code: 'SHRIMP_GRILLED',
    name_ar: 'جمبري مشوي خالي الدسم',
    name_en: 'Grilled Shrimp',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.MAIN_MEAL_PROTEIN,
    protein_per_100g: 24,
    carbs_per_100g: 0.2,
    fat_per_100g: 0.3,
    calories_per_100g: 99,
    yield_factor_raw_to_cooked: 0.75,
    allergens: ['SHELLFISH'],
    purine_level: 'HIGH',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  SALMON_ATLANTIC_COOKED: {
    code: 'SALMON_ATLANTIC_COOKED',
    name_ar: 'سلمون نرويجي مشوي',
    name_en: 'Grilled Atlantic Salmon',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.MAIN_MEAL_PROTEIN,
    protein_per_100g: 22.1,
    carbs_per_100g: 0,
    fat_per_100g: 12.4,
    calories_per_100g: 206,
    yield_factor_raw_to_cooked: 0.82,
    allergens: ['FISH'],
    purine_level: 'MODERATE',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  CANNED_TUNA_IN_WATER: {
    code: 'CANNED_TUNA_IN_WATER',
    name_ar: 'تونة مصفاة من الزيت',
    name_en: 'Canned Tuna in Water',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.MAIN_MEAL_PROTEIN,
    protein_per_100g: 19.4,
    carbs_per_100g: 0,
    fat_per_100g: 1.0,
    calories_per_100g: 86,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['FISH'],
    purine_level: 'MODERATE',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },

  // --- BREAKFAST SAVORY PROTEINS ---
  WHOLE_EGG: {
    code: 'WHOLE_EGG',
    name_ar: 'بيض كامل مسلوق',
    name_en: 'Whole Boiled Egg',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.BREAKFAST_SAVORY_PROTEIN,
    protein_per_100g: 12.6,
    carbs_per_100g: 1.1,
    fat_per_100g: 10.6,
    calories_per_100g: 155,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['EGGS'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  EGG_WHITE: {
    code: 'EGG_WHITE',
    name_ar: 'بياض بيض مسلوق',
    name_en: 'Boiled Egg White',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.BREAKFAST_SAVORY_PROTEIN,
    protein_per_100g: 10.7,
    carbs_per_100g: 2.4,
    fat_per_100g: 0,
    calories_per_100g: 52,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['EGGS'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  SMOKED_TURKEY_SLICES: {
    code: 'SMOKED_TURKEY_SLICES',
    name_ar: 'شرائح صدور رومي مدخن',
    name_en: 'Smoked Turkey Breast Slices',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.BREAKFAST_SAVORY_PROTEIN,
    protein_per_100g: 14.8,
    carbs_per_100g: 2.2,
    fat_per_100g: 3.8,
    calories_per_100g: 106,
    yield_factor_raw_to_cooked: 1.0,
    allergens: [],
    purine_level: 'LOW_MODERATE',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  COTTAGE_CHEESE_NATURAL: {
    code: 'COTTAGE_CHEESE_NATURAL',
    name_ar: 'جبن قريش طبيعي',
    name_en: 'Natural Low-Fat Cottage Cheese',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.BREAKFAST_SAVORY_PROTEIN,
    protein_per_100g: 10.5,
    carbs_per_100g: 4.8,
    fat_per_100g: 2.3,
    calories_per_100g: 81,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['DAIRY'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: true,
    is_low_lactose: true
  },
  FAVA_BEANS: {
    code: 'FAVA_BEANS',
    name_ar: 'فول مدمس مسلوق',
    name_en: 'Cooked Fava Beans',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.BREAKFAST_SAVORY_PROTEIN,
    protein_per_100g: 7.6,
    carbs_per_100g: 19.7,
    fat_per_100g: 0.4,
    calories_per_100g: 110,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['LEGUMES'],
    purine_level: 'MODERATE',
    is_gluten_free: true,
    is_legume: true,
    is_dairy: false
  },

  // --- SWEET SHAKE PROTEINS ---
  GREEK_YOGURT_NONFAT: {
    code: 'GREEK_YOGURT_NONFAT',
    name_ar: 'زبادي يوناني سادة خالي الدسم',
    name_en: 'Non-Fat Greek Yogurt',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.SWEET_SHAKE_PROTEIN,
    protein_per_100g: 10.2,
    carbs_per_100g: 3.6,
    fat_per_100g: 0.4,
    calories_per_100g: 59,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['DAIRY'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: true,
    is_low_lactose: true
  },
  WHEY_PROTEIN_ISOLATE: {
    code: 'WHEY_PROTEIN_ISOLATE',
    name_ar: 'واي بروتين أيزوليت باودر',
    name_en: 'Whey Protein Isolate Powder',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.SWEET_SHAKE_PROTEIN,
    protein_per_100g: 80,
    carbs_per_100g: 3,
    fat_per_100g: 1.5,
    calories_per_100g: 375,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['DAIRY'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: true,
    is_low_lactose: true
  },

  // Plant protein isolate used by the meal builder for vegan / dairy-free plans (same values as the
  // culinary FOOD_SWAP_DATABASE; label-based, no USDA record). Was an alias of whey (dairy) before.
  PEA_RICE_PROTEIN_POWDER: {
    code: 'PEA_RICE_PROTEIN_POWDER',
    name_ar: 'بروتين نباتي معزول (بازلاء وأرز)',
    name_en: 'Pea & Rice Protein Isolate',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.SWEET_SHAKE_PROTEIN,
    protein_per_100g: 80,
    carbs_per_100g: 3,
    fat_per_100g: 1.5,
    calories_per_100g: 350,
    yield_factor_raw_to_cooked: 1.0,
    allergens: [],
    purine_level: 'LOW',
    is_gluten_free: true,
    // Pea protein is a legume product; favism bans legumes throughout this engine.
    is_legume: true,
    is_dairy: false
  },

  // --- BREAKFAST CARBS ---
  EGYPTIAN_BALADI_BREAD: {
    code: 'EGYPTIAN_BALADI_BREAD',
    name_ar: 'خبز بلدي مصري بالردة',
    name_en: 'Egyptian Baladi Flatbread',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.BREAKFAST_CARB,
    protein_per_100g: 8.5,
    carbs_per_100g: 50,
    fat_per_100g: 1.5,
    calories_per_100g: 250,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['WHEAT', 'GLUTEN'],
    is_gluten_free: false,
    is_legume: false
  },
  RICE_CAKES: {
    code: 'RICE_CAKES',
    name_ar: 'أقراص أرز مقرمشة (رايس كيك)',
    name_en: 'Plain Rice Cakes',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.BREAKFAST_CARB,
    protein_per_100g: 8.2,
    carbs_per_100g: 81.5,
    fat_per_100g: 2.8,
    calories_per_100g: 387,
    yield_factor_raw_to_cooked: 1.0,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  ROLLED_OATS_RAW: {
    code: 'ROLLED_OATS_RAW',
    name_ar: 'شوفان حبة كاملة خام',
    name_en: 'Raw Rolled Oats',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.BREAKFAST_CARB,
    protein_per_100g: 13.5,
    carbs_per_100g: 68.7,
    fat_per_100g: 5.9,
    calories_per_100g: 379,
    yield_factor_raw_to_cooked: 2.8,
    allergens: ['GLUTEN_CROSS'],
    is_gluten_free: false,
    is_legume: false
  },
  WHOLE_WHEAT_TOAST: {
    code: 'WHOLE_WHEAT_TOAST',
    name_ar: 'توست حبوب كاملة أسمر',
    name_en: 'Whole Wheat Toast',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.BREAKFAST_CARB,
    protein_per_100g: 12.5,
    carbs_per_100g: 42.7,
    fat_per_100g: 3.5,
    calories_per_100g: 252,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['WHEAT', 'GLUTEN'],
    is_gluten_free: false,
    is_legume: false
  },

  // --- MAIN CARBS ---
  BASMATI_RICE_COOKED: {
    code: 'BASMATI_RICE_COOKED',
    name_ar: 'أرز بسمتي مسلوق',
    name_en: 'Cooked Basmati Rice',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.MAIN_CARB,
    protein_per_100g: 2.7,
    carbs_per_100g: 28.2,
    fat_per_100g: 0.3,
    calories_per_100g: 130,
    yield_factor_raw_to_cooked: 2.6,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  BOILED_POTATOES: {
    code: 'BOILED_POTATOES',
    name_ar: 'بطاطس مسلوقة',
    name_en: 'Boiled Potatoes',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.MAIN_CARB,
    protein_per_100g: 1.7,
    carbs_per_100g: 20,
    fat_per_100g: 0.1,
    calories_per_100g: 86,
    yield_factor_raw_to_cooked: 1.0,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  SWEET_POTATO_BAKED: {
    code: 'SWEET_POTATO_BAKED',
    name_ar: 'بطاطا حلوة مشوية',
    name_en: 'Baked Sweet Potato',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.MAIN_CARB,
    protein_per_100g: 2.0,
    carbs_per_100g: 20.7,
    fat_per_100g: 0.2,
    calories_per_100g: 90,
    yield_factor_raw_to_cooked: 0.95,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  WHOLE_WHEAT_PASTA_COOKED: {
    code: 'WHOLE_WHEAT_PASTA_COOKED',
    name_ar: 'مكرونة حبة كاملة مسلوقة',
    name_en: 'Cooked Whole Wheat Pasta',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.MAIN_CARB,
    protein_per_100g: 6,
    carbs_per_100g: 30.1,
    fat_per_100g: 1.7,
    calories_per_100g: 149,
    yield_factor_raw_to_cooked: 2.2,
    allergens: ['WHEAT', 'GLUTEN'],
    is_gluten_free: false,
    is_legume: false
  },
  PLAIN_MOLOKHIA: {
    code: 'PLAIN_MOLOKHIA',
    name_ar: 'شوربة ملوخية خضراء دايت',
    name_en: 'Plain Molokhia Soup',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.MAIN_CARB,
    protein_per_100g: 2.5,
    carbs_per_100g: 5.0,
    fat_per_100g: 0.5,
    calories_per_100g: 35,
    yield_factor_raw_to_cooked: 1.0,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },

  // --- HEALTHY FATS ---
  EXTRA_VIRGIN_OLIVE_OIL: {
    code: 'EXTRA_VIRGIN_OLIVE_OIL',
    name_ar: 'زيت زيتون بكر ممتاز',
    name_en: 'Extra Virgin Olive Oil',
    macro_type: 'FATS',
    taste_profile: TASTE_PROFILES.HEALTHY_FAT,
    protein_per_100g: 0,
    carbs_per_100g: 0,
    fat_per_100g: 100,
    calories_per_100g: 884,
    allergens: [],
    is_gluten_free: true
  },
  RAW_ALMONDS: {
    code: 'RAW_ALMONDS',
    name_ar: 'لوز نيء غير محمص',
    name_en: 'Raw Almonds',
    macro_type: 'FATS',
    taste_profile: TASTE_PROFILES.HEALTHY_FAT,
    protein_per_100g: 21.2,
    carbs_per_100g: 21.6,
    fat_per_100g: 49.9,
    calories_per_100g: 579,
    allergens: ['TREE_NUTS'],
    is_gluten_free: true
  },
  FRESH_AVOCADO: {
    code: 'FRESH_AVOCADO',
    name_ar: 'أفوكادو طازج',
    name_en: 'Fresh Avocado',
    macro_type: 'FATS',
    taste_profile: TASTE_PROFILES.HEALTHY_FAT,
    protein_per_100g: 2,
    carbs_per_100g: 8.5,
    fat_per_100g: 14.7,
    calories_per_100g: 160,
    allergens: [],
    is_gluten_free: true
  },

  // --- HEALTHY FATS (EXTENDED) ---
  NATURAL_PEANUT_BUTTER: {
    code: 'NATURAL_PEANUT_BUTTER',
    name_ar: 'زبدة فول سوداني طبيعية (بدون سكر)',
    name_en: 'Natural Peanut Butter (No Added Sugar)',
    macro_type: 'FATS',
    taste_profile: TASTE_PROFILES.HEALTHY_FAT,
    protein_per_100g: 22.2,
    carbs_per_100g: 22.3,
    fat_per_100g: 51.4,
    calories_per_100g: 598,
    allergens: ['PEANUTS'],
    is_gluten_free: true,
    is_legume: true
  },
  RAW_WALNUTS: {
    code: 'RAW_WALNUTS',
    name_ar: 'عين جمل نيء (جوز)',
    name_en: 'Raw Walnuts',
    macro_type: 'FATS',
    taste_profile: TASTE_PROFILES.HEALTHY_FAT,
    protein_per_100g: 15.2,
    carbs_per_100g: 13.7,
    fat_per_100g: 65.2,
    calories_per_100g: 654,
    allergens: ['TREE_NUTS'],
    is_gluten_free: true
  },

  // --- DIET FRUITS (SNACKS & PRE-WORKOUT) ---
  APPLE: {
    code: 'APPLE',
    name_ar: 'تفاح طازج بقشره',
    name_en: 'Fresh Apple with Skin',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FRUIT_CARB,
    protein_per_100g: 0.3,
    carbs_per_100g: 13.8,
    fat_per_100g: 0.2,
    calories_per_100g: 52,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  BANANA: {
    code: 'BANANA',
    name_ar: 'موز طازج',
    name_en: 'Fresh Banana',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FRUIT_CARB,
    protein_per_100g: 0.7,
    carbs_per_100g: 23,
    fat_per_100g: 0.3,
    calories_per_100g: 88,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  STRAWBERRIES: {
    code: 'STRAWBERRIES',
    name_ar: 'فراولة / توت طازج',
    name_en: 'Fresh Strawberries / Berries',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FRUIT_CARB,
    protein_per_100g: 0.7,
    carbs_per_100g: 7.7,
    fat_per_100g: 0.3,
    calories_per_100g: 32,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  ORANGE: {
    code: 'ORANGE',
    name_ar: 'برتقال بلدي طازج',
    name_en: 'Fresh Orange',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FRUIT_CARB,
    protein_per_100g: 0.9,
    carbs_per_100g: 11.8,
    fat_per_100g: 0.1,
    calories_per_100g: 47,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },

  // --- COMPLEX LEGUMES (BUDGET-FRIENDLY CARBS & PROTEIN) ---
  COOKED_LENTILS: {
    code: 'COOKED_LENTILS',
    name_ar: 'عدس أصفر / بني مسلوق',
    name_en: 'Boiled Yellow / Brown Lentils',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.MAIN_CARB,
    protein_per_100g: 9.0,
    carbs_per_100g: 20.1,
    fat_per_100g: 0.4,
    calories_per_100g: 116,
    yield_factor_raw_to_cooked: 2.2,
    allergens: [],
    is_gluten_free: true,
    is_legume: true,
    purine_level: 'MODERATE'
  },
  COOKED_CHICKPEAS: {
    code: 'COOKED_CHICKPEAS',
    name_ar: 'حمص شام مسلوق',
    name_en: 'Boiled Chickpeas',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.MAIN_CARB,
    protein_per_100g: 8.9,
    carbs_per_100g: 27.4,
    fat_per_100g: 2.6,
    calories_per_100g: 164,
    yield_factor_raw_to_cooked: 2.1,
    allergens: [],
    is_gluten_free: true,
    is_legume: true,
    purine_level: 'MODERATE'
  },
  COOKED_WHITE_BEANS: {
    code: 'COOKED_WHITE_BEANS',
    name_ar: 'فاصوليا بيضاء مسلوقة',
    name_en: 'Boiled White Navy Beans',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.MAIN_CARB,
    protein_per_100g: 8.2,
    carbs_per_100g: 26.1,
    fat_per_100g: 0.6,
    calories_per_100g: 140,
    yield_factor_raw_to_cooked: 2.1,
    allergens: [],
    is_gluten_free: true,
    is_legume: true,
    purine_level: 'MODERATE'
  },

  // --- FREE VEGETABLES & FIBER SIDES ---
  STEAMED_BROCCOLI: {
    code: 'STEAMED_BROCCOLI',
    name_ar: 'بروكلي طازج مسلوق / سوتيه',
    name_en: 'Steamed / Sauteed Fresh Broccoli',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FREE_VEGETABLE,
    protein_per_100g: 2.4,
    carbs_per_100g: 7.2,
    fat_per_100g: 0.4,
    calories_per_100g: 35,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  SAUTEED_ZUCCHINI: {
    code: 'SAUTEED_ZUCCHINI',
    name_ar: 'كوسة مشوية / سوتيه',
    name_en: 'Grilled / Sauteed Zucchini',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FREE_VEGETABLE,
    protein_per_100g: 1.1,
    carbs_per_100g: 2.7,
    fat_per_100g: 0.4,
    calories_per_100g: 15,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  FRESH_CUCUMBER: {
    code: 'FRESH_CUCUMBER',
    name_ar: 'خيار طازج شرائح',
    name_en: 'Sliced Fresh Cucumber',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FREE_VEGETABLE,
    protein_per_100g: 0.7,
    carbs_per_100g: 3.6,
    fat_per_100g: 0.1,
    calories_per_100g: 15,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  BELL_PEPPERS: {
    code: 'BELL_PEPPERS',
    name_ar: 'فلفل ألوان طازج',
    name_en: 'Fresh Sweet Bell Peppers',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FREE_VEGETABLE,
    protein_per_100g: 1.0,
    carbs_per_100g: 6.0,
    fat_per_100g: 0.3,
    calories_per_100g: 26,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  FRESH_SPINACH: {
    code: 'FRESH_SPINACH',
    name_ar: 'سبانخ طازجة / مطبوخة دايت',
    name_en: 'Cooked Diet Fresh Spinach',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FREE_VEGETABLE,
    protein_per_100g: 3,
    carbs_per_100g: 3.8,
    fat_per_100g: 0.3,
    calories_per_100g: 23,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  CAMEL_MEAT_HASHI: {
    code: 'CAMEL_MEAT_HASHI',
    name_ar: 'لحم حاشي قليل الدسم (جمل صغير)',
    name_en: 'Lean Hashi Camel Meat',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.MAIN_MEAL_PROTEIN,
    protein_per_100g: 24,
    carbs_per_100g: 0,
    fat_per_100g: 3.0,
    calories_per_100g: 125,
    yield_factor_raw_to_cooked: 0.72,
    allergens: [],
    purine_level: 'HIGH',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  HAMOUR_FISH_GRILLED: {
    code: 'HAMOUR_FISH_GRILLED',
    name_ar: 'سمك هامور مشوي على الفحم',
    name_en: 'Grilled Hamour Grouper',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.MAIN_MEAL_PROTEIN,
    protein_per_100g: 24.8,
    carbs_per_100g: 0,
    fat_per_100g: 1.3,
    calories_per_100g: 118,
    yield_factor_raw_to_cooked: 0.80,
    allergens: ['FISH'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  KANAAD_KINGFISH_GRILLED: {
    code: 'KANAAD_KINGFISH_GRILLED',
    name_ar: 'سمك كنعد مشوي غني بالأوميجا 3',
    name_en: 'Grilled Kingfish (Kanad)',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.MAIN_MEAL_PROTEIN,
    protein_per_100g: 26,
    carbs_per_100g: 0,
    fat_per_100g: 2.6,
    calories_per_100g: 134,
    yield_factor_raw_to_cooked: 0.80,
    allergens: ['FISH'],
    purine_level: 'MODERATE',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  TILAPIA_BOLTI_GRILLED: {
    code: 'TILAPIA_BOLTI_GRILLED',
    name_ar: 'سمك بلطي مشوي بالردة',
    name_en: 'Grilled Tilapia (Bolti)',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.MAIN_MEAL_PROTEIN,
    protein_per_100g: 26.2,
    carbs_per_100g: 0,
    fat_per_100g: 2.7,
    calories_per_100g: 128,
    yield_factor_raw_to_cooked: 0.80,
    allergens: ['FISH'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  BOURI_FISH_GRILLED: {
    code: 'BOURI_FISH_GRILLED',
    name_ar: 'سمك بوري مشوي سنجاري لايت',
    name_en: 'Grilled Grey Mullet (Bouri)',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.MAIN_MEAL_PROTEIN,
    protein_per_100g: 24.8,
    carbs_per_100g: 0,
    fat_per_100g: 4.9,
    calories_per_100g: 150,
    yield_factor_raw_to_cooked: 0.80,
    allergens: ['FISH'],
    purine_level: 'MODERATE',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  DIET_BEEF_KOFTA: {
    code: 'DIET_BEEF_KOFTA',
    name_ar: 'كفتة لحم بقري مشوية دايت',
    name_en: 'Grilled Lean Beef Kofta',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.MAIN_MEAL_PROTEIN,
    protein_per_100g: 22,
    carbs_per_100g: 3.0,
    fat_per_100g: 7.0,
    calories_per_100g: 165,
    yield_factor_raw_to_cooked: 0.75,
    allergens: [],
    purine_level: 'HIGH',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  GRILLED_BEEF_LIVER: {
    code: 'GRILLED_BEEF_LIVER',
    name_ar: 'كبدة بقري مشوية (غنية بالحديد)',
    name_en: 'Grilled Beef Liver',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.MAIN_MEAL_PROTEIN,
    protein_per_100g: 29.1,
    carbs_per_100g: 5.1,
    fat_per_100g: 5.3,
    calories_per_100g: 191,
    yield_factor_raw_to_cooked: 0.75,
    allergens: [],
    purine_level: 'HIGH',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  CHICKEN_MADHBI: {
    code: 'CHICKEN_MADHBI',
    name_ar: 'دجاج مظبي مشوي على الحجر بدون جلد',
    name_en: 'Chicken Madhbi Skinless',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.MAIN_MEAL_PROTEIN,
    protein_per_100g: 28,
    carbs_per_100g: 0,
    fat_per_100g: 4.0,
    calories_per_100g: 150,
    yield_factor_raw_to_cooked: 0.75,
    allergens: [],
    purine_level: 'LOW_MODERATE',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  CHICKEN_SHAWARMA_LEAN: {
    code: 'CHICKEN_SHAWARMA_LEAN',
    name_ar: 'شاورما دجاج بصحن مشوية على الفحم دايت',
    name_en: 'Grilled Lean Chicken Shawarma Platter',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.MAIN_MEAL_PROTEIN,
    protein_per_100g: 25,
    carbs_per_100g: 2.0,
    fat_per_100g: 5.0,
    calories_per_100g: 155,
    yield_factor_raw_to_cooked: 0.85,
    allergens: [],
    purine_level: 'LOW_MODERATE',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },

  // --- ARABIC BREAKFAST & SAVORY PROTEINS ---
  SHAKSHOUKA_EGGS: {
    code: 'SHAKSHOUKA_EGGS',
    name_ar: 'شكشوكة بيض بالطماطم والبصل والكمون',
    name_en: 'Traditional Arabic Shakshuka',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.BREAKFAST_SAVORY_PROTEIN,
    protein_per_100g: 9.5,
    carbs_per_100g: 4.0,
    fat_per_100g: 6.0,
    calories_per_100g: 110,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['EGGS'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  EGGS_OMELETTE: {
    code: 'EGGS_OMELETTE',
    name_ar: 'بيض أومليت بالخضار ونقطة زيت زيتون',
    name_en: 'Vegetable Egg Omelette',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.BREAKFAST_SAVORY_PROTEIN,
    protein_per_100g: 10.6,
    carbs_per_100g: 0.6,
    fat_per_100g: 11.7,
    calories_per_100g: 154,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['EGGS'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  LABNEH_LIGHT: {
    code: 'LABNEH_LIGHT',
    name_ar: 'لبنة خفيفة الدسم بالزعتر وزيت الزيتون',
    name_en: 'Light Labneh',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.BREAKFAST_SAVORY_PROTEIN,
    protein_per_100g: 10,
    carbs_per_100g: 4.0,
    fat_per_100g: 4.5,
    calories_per_100g: 95,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['DAIRY'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: true,
    is_low_lactose: false
  },
  HALLOUMI_LIGHT: {
    code: 'HALLOUMI_LIGHT',
    name_ar: 'جبنة حلوم مشوية لايت',
    name_en: 'Grilled Light Halloumi Cheese',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.BREAKFAST_SAVORY_PROTEIN,
    protein_per_100g: 22,
    carbs_per_100g: 2.0,
    fat_per_100g: 12.0,
    calories_per_100g: 205,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['DAIRY'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: true,
    is_low_lactose: false
  },
  FETA_CHEESE_LIGHT: {
    code: 'FETA_CHEESE_LIGHT',
    name_ar: 'جبنة فيتا لايت قليلة الملح والدسم',
    name_en: 'Light Low-Sodium Feta Cheese',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.BREAKFAST_SAVORY_PROTEIN,
    protein_per_100g: 17,
    carbs_per_100g: 2.0,
    fat_per_100g: 9.0,
    calories_per_100g: 160,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['DAIRY'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: true,
    is_low_lactose: false
  },
  AIRFRYER_FALAFEL: {
    code: 'AIRFRYER_FALAFEL',
    name_ar: 'طعمية (فلافل) بيتي في القلاية الهوائية',
    name_en: 'Air-Fried Homemade Falafel',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.BREAKFAST_SAVORY_PROTEIN,
    protein_per_100g: 12,
    carbs_per_100g: 25,
    fat_per_100g: 4.5,
    calories_per_100g: 190,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['LEGUMES', 'SESAME'],
    purine_level: 'MODERATE',
    is_gluten_free: true,
    is_legume: true,
    is_dairy: false
  },
  TERMIS_LUPINI: {
    code: 'TERMIS_LUPINI',
    name_ar: 'ترمس بلدي مسلوق بالليمون والكمون (سناك عالي البروتين)',
    name_en: 'Boiled Lupini Beans (Termis)',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.BREAKFAST_SAVORY_PROTEIN,
    protein_per_100g: 15.6,
    carbs_per_100g: 9.9,
    fat_per_100g: 2.9,
    calories_per_100g: 119,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['LEGUMES'],
    purine_level: 'MODERATE',
    is_gluten_free: true,
    is_legume: true,
    is_dairy: false
  },

  // --- TRADITIONAL DAIRY ---
  LOWFAT_LABAN_ROB: {
    code: 'LOWFAT_LABAN_ROB',
    name_ar: 'لبن رائب / روب قليل الدسم',
    name_en: 'Low-Fat Laban / Rob',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.SWEET_SHAKE_PROTEIN,
    protein_per_100g: 3.3,
    carbs_per_100g: 4.8,
    fat_per_100g: 1.1,
    calories_per_100g: 40,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['DAIRY'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: true,
    is_low_lactose: false
  },
  SKIM_MILK: {
    code: 'SKIM_MILK',
    name_ar: 'حليب بقري طازج خالي الدسم',
    name_en: 'Fresh Skimmed Cow Milk',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.SWEET_SHAKE_PROTEIN,
    protein_per_100g: 3.4,
    carbs_per_100g: 5,
    fat_per_100g: 0.1,
    calories_per_100g: 34,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['DAIRY', 'MILK'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: true,
    is_low_lactose: false
  },
  LACTOSE_FREE_MILK: {
    code: 'LACTOSE_FREE_MILK',
    name_ar: 'حليب بقري خالي من اللاكتوز (لايت / قليل الدسم)',
    name_en: 'Lactose-Free Milk (Low-Fat / Skim)',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.SWEET_SHAKE_PROTEIN,
    protein_per_100g: 3.4,
    carbs_per_100g: 4.8,
    fat_per_100g: 0.5,
    calories_per_100g: 38,
    default_amount: 200,
    serving_unit: 'مل (كوب متوسط)',
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['DAIRY', 'MILK'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: true,
    is_low_lactose: true
  },

  // --- GULF & EGYPTIAN MAIN CARBS ---
  KABSA_SPICED_RICE: {
    code: 'KABSA_SPICED_RICE',
    name_ar: 'أرز كبسة / مجبوس خليجي بالبهارات واللومي دايت',
    name_en: 'Diet Spiced Kabsa / Machboos Rice',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.MAIN_CARB,
    protein_per_100g: 2.9,
    carbs_per_100g: 28,
    fat_per_100g: 1.2,
    calories_per_100g: 134,
    yield_factor_raw_to_cooked: 2.6,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  EGYPTIAN_RICE_COOKED: {
    code: 'EGYPTIAN_RICE_COOKED',
    name_ar: 'أرز مصري أبيض حبة قصيرة مطبوخ',
    name_en: 'Cooked Short-Grain Egyptian Rice',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.MAIN_CARB,
    protein_per_100g: 2.4,
    carbs_per_100g: 28.7,
    fat_per_100g: 0.2,
    calories_per_100g: 130,
    yield_factor_raw_to_cooked: 2.5,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  FREEKEH_EGYPTIAN_COOKED: {
    code: 'FREEKEH_EGYPTIAN_COOKED',
    name_ar: 'فريك مصري مطبوخ (قمح أخضر بطيء الامتصاص)',
    name_en: 'Cooked Green Wheat Freekeh',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.MAIN_CARB,
    protein_per_100g: 4.0,
    carbs_per_100g: 24,
    fat_per_100g: 0.8,
    calories_per_100g: 120,
    yield_factor_raw_to_cooked: 2.4,
    allergens: ['WHEAT', 'GLUTEN'],
    is_gluten_free: false,
    is_legume: false
  },
  JAREEH_CRACKED_WHEAT: {
    code: 'JAREEH_CRACKED_WHEAT',
    name_ar: 'جريش قمح مجروش مع اللبن الخفيف',
    name_en: 'Traditional Cracked Wheat Jareesh',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.MAIN_CARB,
    protein_per_100g: 4.5,
    carbs_per_100g: 21,
    fat_per_100g: 1.5,
    calories_per_100g: 115,
    yield_factor_raw_to_cooked: 2.8,
    allergens: ['WHEAT', 'GLUTEN', 'DAIRY'],
    is_gluten_free: false,
    is_legume: false
  },
  OKRA_BAMIA_TOMATO: {
    code: 'OKRA_BAMIA_TOMATO',
    name_ar: 'بامية مصرية مطبوخة بصلصة خفيفة وثوم',
    name_en: 'Cooked Bamia Okra in Light Tomato Sauce',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.MAIN_CARB,
    protein_per_100g: 2.0,
    carbs_per_100g: 7.0,
    fat_per_100g: 0.2,
    calories_per_100g: 38,
    yield_factor_raw_to_cooked: 1.0,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },

  // --- TRADITIONAL BREADS & PRE-WORKOUT FRUITS ---
  TAMEES_BREAD_BR: {
    code: 'TAMEES_BREAD_BR',
    name_ar: 'خبز تميس بُر بنخالة القمح الكاملة',
    name_en: 'Whole Wheat Tamees Flatbread',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.BREAKFAST_CARB,
    protein_per_100g: 9.8,
    carbs_per_100g: 55.9,
    fat_per_100g: 1.7,
    calories_per_100g: 262,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['WHEAT', 'GLUTEN'],
    is_gluten_free: false,
    is_legume: false
  },
  WHOLE_WHEAT_TORTILLA: {
    code: 'WHOLE_WHEAT_TORTILLA',
    name_ar: 'خبز تورتيلا قمح كامل',
    name_en: 'Whole Wheat Tortilla Wrap',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.BREAKFAST_CARB,
    protein_per_100g: 9.8,
    carbs_per_100g: 45.9,
    fat_per_100g: 9.8,
    calories_per_100g: 310,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['WHEAT', 'GLUTEN'],
    is_gluten_free: false,
    is_legume: false
  },
  DATES_MEDJOOL: {
    code: 'DATES_MEDJOOL',
    name_ar: 'تمر مجدول',
    name_en: 'Medjool Dates',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FRUIT_CARB,
    protein_per_100g: 1.8,
    carbs_per_100g: 75,
    fat_per_100g: 0.2,
    calories_per_100g: 277,
    yield_factor_raw_to_cooked: 1.0,
    allergens: [],
    is_gluten_free: true,
    is_legume: false,
    glycemic_index: 'HIGH',
    fodmap_level: 'HIGH'
  },

  DATES_KHALAS: {
    code: 'DATES_KHALAS',
    name_ar: 'تمر خلاص / سكري / عجوة فاخر (قبل التمرين)',
    name_en: 'Saudi Dates (Khalas / Sukkari / Ajwa)',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FRUIT_CARB || TASTE_PROFILES.BREAKFAST_CARB,
    protein_per_100g: 2.5,
    carbs_per_100g: 75,
    fat_per_100g: 0.4,
    calories_per_100g: 282,
    yield_factor_raw_to_cooked: 1.0,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },

  // --- HEALTHY ARABIC FATS ---
  RAW_TAHINI_SESAME: {
    code: 'RAW_TAHINI_SESAME',
    name_ar: 'طحينة سمسم خام نقية 100%',
    name_en: '100% Pure Raw Sesame Tahini',
    macro_type: 'FATS',
    taste_profile: TASTE_PROFILES.HEALTHY_FAT,
    protein_per_100g: 17,
    carbs_per_100g: 21.2,
    fat_per_100g: 53.8,
    calories_per_100g: 595,
    allergens: ['SESAME'],
    is_gluten_free: true
  },
  DARK_CHOCOLATE_85: {
    code: 'DARK_CHOCOLATE_85',
    name_ar: 'شوكولاتة داكنة 85% كاكاو نقي',
    name_en: '85% Dark Chocolate',
    macro_type: 'FATS',
    taste_profile: TASTE_PROFILES.HEALTHY_FAT,
    protein_per_100g: 7.8,
    carbs_per_100g: 45.9,
    fat_per_100g: 42.6,
    calories_per_100g: 598,
    allergens: [],
    is_gluten_free: true
  },

  // --- EXTENDED PREMIUM PROTEINS ---
  FRESH_TURKEY_BREAST: {
    code: 'FRESH_TURKEY_BREAST',
    name_ar: 'صدور ديك رومي طازجة مشوية',
    name_en: 'Grilled Fresh Turkey Breast',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.MAIN_MEAL_PROTEIN,
    protein_per_100g: 30.1,
    carbs_per_100g: 0,
    fat_per_100g: 2.1,
    calories_per_100g: 147,
    yield_factor_raw_to_cooked: 0.75,
    allergens: [],
    purine_level: 'LOW_MODERATE',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  CHICKEN_LIVER_GRILLED: {
    code: 'CHICKEN_LIVER_GRILLED',
    name_ar: 'كبدة دجاج متبلة مشوية (غنية بالحديد)',
    name_en: 'Grilled Seasoned Chicken Liver',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.MAIN_MEAL_PROTEIN,
    protein_per_100g: 24.5,
    carbs_per_100g: 0.9,
    fat_per_100g: 6.5,
    calories_per_100g: 167,
    yield_factor_raw_to_cooked: 0.80,
    allergens: [],
    purine_level: 'HIGH',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  LIGHT_MOZZARELLA: {
    code: 'LIGHT_MOZZARELLA',
    name_ar: 'جبنة موتزاريلا لايت قليلة الدسم',
    name_en: 'Part-Skim Light Mozzarella Cheese',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.BREAKFAST_SAVORY_PROTEIN,
    protein_per_100g: 24,
    carbs_per_100g: 2.5,
    fat_per_100g: 10.0,
    calories_per_100g: 196,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['DAIRY'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: true,
    is_low_lactose: false
  },
  LIQUID_EGG_WHITES: {
    code: 'LIQUID_EGG_WHITES',
    name_ar: 'بياض بيض سائل مبستر',
    name_en: 'Liquid Pasteurized Egg Whites',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.BREAKFAST_SAVORY_PROTEIN,
    protein_per_100g: 10.7,
    carbs_per_100g: 2.4,
    fat_per_100g: 0,
    calories_per_100g: 52,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['EGGS'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },
  MICELLAR_CASEIN: {
    code: 'MICELLAR_CASEIN',
    name_ar: 'ميسيلار كازين بروتين (بطيء الامتصاص قبل النوم)',
    name_en: 'Micellar Casein Protein Powder',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.SWEET_SHAKE_PROTEIN,
    protein_per_100g: 78,
    carbs_per_100g: 4.0,
    fat_per_100g: 1.5,
    calories_per_100g: 360,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['DAIRY'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: true,
    is_low_lactose: true
  },
  PROTEIN_SKYR_PUDDING: {
    code: 'PROTEIN_SKYR_PUDDING',
    name_ar: 'زبادي بروتين سكير / بودينغ بروتين عالي',
    name_en: 'High-Protein Skyr / Protein Pudding',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.SWEET_SHAKE_PROTEIN,
    protein_per_100g: 11,
    carbs_per_100g: 4.0,
    fat_per_100g: 0.2,
    calories_per_100g: 62,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['DAIRY'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: true,
    is_low_lactose: true
  },
  GROUND_BEEF_90_10: {
    code: 'GROUND_BEEF_90_10',
    name_ar: 'لحم بقري مفروم أحمر (90/10)',
    name_en: 'Lean Ground Beef 90/10',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.MAIN_MEAL_PROTEIN,
    protein_per_100g: 28.5,
    carbs_per_100g: 0,
    fat_per_100g: 12,
    calories_per_100g: 230,
    yield_factor_raw_to_cooked: 0.72,
    allergens: [],
    purine_level: 'HIGH',
    is_gluten_free: true,
    is_legume: false,
    is_dairy: false
  },

  // --- EXTENDED COMPLEX CARBS ---
  BROWN_BASMATI_RICE: {
    code: 'BROWN_BASMATI_RICE',
    name_ar: 'أرز بسمتي بني مسلوق',
    name_en: 'Cooked Brown Basmati Rice',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.MAIN_CARB,
    protein_per_100g: 2.7,
    carbs_per_100g: 25.6,
    fat_per_100g: 1,
    calories_per_100g: 123,
    yield_factor_raw_to_cooked: 2.5,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  COOKED_QUINOA: {
    code: 'COOKED_QUINOA',
    name_ar: 'كينوا حبوب كاملة مسلوقة',
    name_en: 'Cooked Whole Grain Quinoa',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.MAIN_CARB,
    protein_per_100g: 4.4,
    carbs_per_100g: 21.3,
    fat_per_100g: 1.9,
    calories_per_100g: 120,
    yield_factor_raw_to_cooked: 2.7,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  COOKED_WHITE_PASTA: {
    code: 'COOKED_WHITE_PASTA',
    name_ar: 'مكرونة قمح عادي بيضاء مسلوقة',
    name_en: 'Cooked White Durum Pasta',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.MAIN_CARB,
    protein_per_100g: 5.8,
    carbs_per_100g: 30.7,
    fat_per_100g: 0.9,
    calories_per_100g: 157,
    yield_factor_raw_to_cooked: 2.2,
    allergens: ['WHEAT', 'GLUTEN'],
    is_gluten_free: false,
    is_legume: false
  },
  SUGAR_FREE_CORNFLAKES: {
    code: 'SUGAR_FREE_CORNFLAKES',
    name_ar: 'كورن فليكس حبوب ذرة خالي من السكر',
    name_en: 'Sugar-Free Corn Flakes',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.BREAKFAST_CARB,
    protein_per_100g: 5.9,
    carbs_per_100g: 88,
    fat_per_100g: 0.9,
    calories_per_100g: 384,
    yield_factor_raw_to_cooked: 1.0,
    allergens: [],
    // Commercial cornflakes are flavoured with barley malt: not safe for coeliac disease.
    is_gluten_free: false,
    is_legume: false
  },
  AIRFRYER_POTATO_WEDGES: {
    code: 'AIRFRYER_POTATO_WEDGES',
    name_ar: 'بطاطس ودجز مشوية في القلاية الهوائية (بدون زيت)',
    name_en: 'Air-Fried Potato Wedges (No Oil)',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.MAIN_CARB,
    protein_per_100g: 2.5,
    carbs_per_100g: 21.2,
    fat_per_100g: 0.1,
    calories_per_100g: 93,
    yield_factor_raw_to_cooked: 0.85,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  COOKED_BULGUR: {
    code: 'COOKED_BULGUR',
    name_ar: 'برغل حبة كاملة مطبوخ بالبخار',
    name_en: 'Steamed Whole Grain Bulgur',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.MAIN_CARB,
    protein_per_100g: 3.1,
    carbs_per_100g: 18.6,
    fat_per_100g: 0.2,
    calories_per_100g: 83,
    yield_factor_raw_to_cooked: 2.4,
    allergens: ['WHEAT', 'GLUTEN'],
    is_gluten_free: false,
    is_legume: false
  },

  // --- EXTENDED ATHLETIC FRUITS ---
  FRESH_WATERMELON: {
    code: 'FRESH_WATERMELON',
    name_ar: 'بطيخ أحمر طازج (أعلى مؤشر ترطيب وشبع)',
    name_en: 'Fresh Red Watermelon',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FRUIT_CARB,
    protein_per_100g: 0.6,
    carbs_per_100g: 7.6,
    fat_per_100g: 0.2,
    calories_per_100g: 30,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  FRESH_BLUEBERRIES: {
    code: 'FRESH_BLUEBERRIES',
    name_ar: 'توت أزرق / بلوبيري طازج (مضاد أكسدة فائق)',
    name_en: 'Fresh Blueberries',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FRUIT_CARB,
    protein_per_100g: 0.7,
    carbs_per_100g: 14.5,
    fat_per_100g: 0.3,
    calories_per_100g: 57,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  FRESH_CANTALOUPE: {
    code: 'FRESH_CANTALOUPE',
    name_ar: 'كانتالوب / شمام طازج',
    name_en: 'Fresh Cantaloupe Melon',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FRUIT_CARB,
    protein_per_100g: 0.8,
    carbs_per_100g: 8.2,
    fat_per_100g: 0.2,
    calories_per_100g: 34,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  FRESH_GRAPES: {
    code: 'FRESH_GRAPES',
    name_ar: 'عنب طازج أحمر / أخضر (كارب سريع قبل التمرين)',
    name_en: 'Fresh Red / Green Grapes',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FRUIT_CARB,
    protein_per_100g: 0.7,
    carbs_per_100g: 18.1,
    fat_per_100g: 0.2,
    calories_per_100g: 69,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  FRESH_KIWI: {
    code: 'FRESH_KIWI',
    name_ar: 'كيوي طازج (غني بإنزيمات الهضم وفيتامين C)',
    name_en: 'Fresh Green Kiwi',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FRUIT_CARB,
    protein_per_100g: 1.1,
    carbs_per_100g: 14.7,
    fat_per_100g: 0.5,
    calories_per_100g: 61,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  FRESH_GUAVA: {
    code: 'FRESH_GUAVA',
    name_ar: 'جوافة طازجة (عالية الألياف ومنخفضة السكر)',
    name_en: 'Fresh Guava with Pulp',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FRUIT_CARB,
    protein_per_100g: 2.6,
    carbs_per_100g: 14.3,
    fat_per_100g: 1.0,
    calories_per_100g: 68,
    yield_factor_raw_to_cooked: 1.0,
    allergens: [],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false
  },
  FRESH_POMEGRANATE: {
    code: 'FRESH_POMEGRANATE',
    name_ar: 'حبوب رمان طازجة',
    name_en: 'Fresh Pomegranate Arils',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FRUIT_CARB,
    protein_per_100g: 1.7,
    carbs_per_100g: 18.7,
    fat_per_100g: 1.2,
    calories_per_100g: 83,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },

  // --- EXTENDED HEALTHY FATS ---
  NATURAL_BUTTER_GHEE: {
    code: 'NATURAL_BUTTER_GHEE',
    name_ar: 'زبدة طبيعية بقري نيوزيلندي / سمن بلدي نقي',
    name_en: 'Pure Grass-Fed Butter / Ghee',
    macro_type: 'FATS',
    taste_profile: TASTE_PROFILES.HEALTHY_FAT,
    protein_per_100g: 0.3,
    carbs_per_100g: 0,
    fat_per_100g: 99.5,
    calories_per_100g: 876,
    allergens: ['DAIRY'],
    is_gluten_free: true
  },
  VIRGIN_COCONUT_OIL: {
    code: 'VIRGIN_COCONUT_OIL',
    name_ar: 'زيت جوز هند بكر معصور على البارد (MCTs)',
    name_en: 'Extra Virgin Cold-Pressed Coconut Oil',
    macro_type: 'FATS',
    taste_profile: TASTE_PROFILES.HEALTHY_FAT,
    protein_per_100g: 0,
    carbs_per_100g: 0,
    fat_per_100g: 99.1,
    calories_per_100g: 892,
    allergens: [],
    is_gluten_free: true
  },
  CHIA_SEEDS: {
    code: 'CHIA_SEEDS',
    name_ar: 'بذور الشيا السوداء الخام (أوميجا 3 وألياف)',
    name_en: 'Raw Black Chia Seeds',
    macro_type: 'FATS',
    taste_profile: TASTE_PROFILES.HEALTHY_FAT,
    protein_per_100g: 16.5,
    carbs_per_100g: 42.1,
    fat_per_100g: 30.7,
    calories_per_100g: 486,
    default_amount: 10,
    serving_unit: 'جرام / ملعقة (10 جم)',
    yield_factor_raw_to_cooked: 1.0,
    allergens: [],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_legume: false
  },
  RAW_CASHEWS: {
    code: 'RAW_CASHEWS',
    name_ar: 'كاجو نيء غير محمص',
    name_en: 'Raw Unsalted Cashews',
    macro_type: 'FATS',
    taste_profile: TASTE_PROFILES.HEALTHY_FAT,
    protein_per_100g: 18.2,
    carbs_per_100g: 30.2,
    fat_per_100g: 43.9,
    calories_per_100g: 553,
    allergens: ['TREE_NUTS'],
    is_gluten_free: true
  },
  NATURAL_OLIVES: {
    code: 'NATURAL_OLIVES',
    name_ar: 'زيتون كلاماتا / أخضر طبيعي مخلل قليل الملح',
    name_en: 'Natural Kalamata / Green Olives',
    macro_type: 'FATS',
    taste_profile: TASTE_PROFILES.HEALTHY_FAT,
    protein_per_100g: 0.8,
    carbs_per_100g: 6,
    fat_per_100g: 10.9,
    calories_per_100g: 116,
    allergens: [],
    is_gluten_free: true
  },

  // --- EXTENDED FREE VEGETABLES ---
  ICEBERG_LETTUCE: {
    code: 'ICEBERG_LETTUCE',
    name_ar: 'خس كابوتشا / خس روماني طازج',
    name_en: 'Fresh Iceberg / Romaine Lettuce',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FREE_VEGETABLE,
    protein_per_100g: 0.9,
    carbs_per_100g: 3.0,
    fat_per_100g: 0.1,
    calories_per_100g: 14,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  FRESH_ARUGULA: {
    code: 'FRESH_ARUGULA',
    name_ar: 'جرجير بلدي طازج (غني بالنترات ومضادات الأكسدة)',
    name_en: 'Fresh Arugula (Rocket)',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FREE_VEGETABLE,
    protein_per_100g: 2.6,
    carbs_per_100g: 3.7,
    fat_per_100g: 0.7,
    calories_per_100g: 25,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  STEAMED_CAULIFLOWER: {
    code: 'STEAMED_CAULIFLOWER',
    name_ar: 'قرنبيط / زهرة مطبوخة بالبخار (بديل النشويات في الكيتو)',
    name_en: 'Steamed Cauliflower',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FREE_VEGETABLE,
    protein_per_100g: 1.8,
    carbs_per_100g: 4.1,
    fat_per_100g: 0.5,
    calories_per_100g: 23,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  GREEN_BEANS: {
    code: 'GREEN_BEANS',
    name_ar: 'فاصوليا خضراء سوتيه',
    name_en: 'Sauteed Tender Green Beans',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FREE_VEGETABLE,
    protein_per_100g: 1.9,
    carbs_per_100g: 7.9,
    fat_per_100g: 0.3,
    calories_per_100g: 35,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  GRILLED_EGGPLANT: {
    code: 'GRILLED_EGGPLANT',
    name_ar: 'باذنجان رومي مشوي / بابا غنوج دايت بدون زيت',
    name_en: 'Grilled Eggplant / Diet Baba Ghanoush',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FREE_VEGETABLE,
    protein_per_100g: 0.8,
    carbs_per_100g: 8.7,
    fat_per_100g: 0.2,
    calories_per_100g: 35,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  FRESH_TOMATOES: {
    code: 'FRESH_TOMATOES',
    name_ar: 'طماطم بلدي طازجة',
    name_en: 'Fresh Tomatoes',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FREE_VEGETABLE,
    protein_per_100g: 0.9,
    carbs_per_100g: 3.9,
    fat_per_100g: 0.2,
    calories_per_100g: 18,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  FRESH_MUSHROOMS: {
    code: 'FRESH_MUSHROOMS',
    name_ar: 'مشروم أبيض طازج سوتيه (عالي الألياف والشبع)',
    name_en: 'Sauteed Fresh White Mushrooms',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.FREE_VEGETABLE,
    protein_per_100g: 3.6,
    carbs_per_100g: 4,
    fat_per_100g: 0.3,
    calories_per_100g: 26,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  BOILED_BEETROOT: {
    code: 'BOILED_BEETROOT',
    name_ar: 'شمندر / بنجر أحمر مسلوق (معزز أكسيد النيتريك)',
    name_en: 'Boiled Red Beetroot',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.MAIN_CARB,
    protein_per_100g: 1.7,
    carbs_per_100g: 10.0,
    fat_per_100g: 0.2,
    calories_per_100g: 44,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },

  // --- ATHLETIC HIGH-SATIETY SNACKS ---
  AIR_POPPED_POPCORN: {
    code: 'AIR_POPPED_POPCORN',
    name_ar: 'فشار منزلي خفيف بدون زيت / قلاية هوائية (سناك شبع عالي)',
    name_en: 'Air-Popped Home Popcorn',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.BREAKFAST_CARB,
    protein_per_100g: 12.9,
    carbs_per_100g: 77.8,
    fat_per_100g: 4.5,
    calories_per_100g: 387,
    yield_factor_raw_to_cooked: 1.0,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  HALABESSA_CHICKPEAS: {
    code: 'HALABESSA_CHICKPEAS',
    name_ar: 'حمص الشام دايت بالليمون والكمون والشطة (حلبسة رياضية مشبعة)',
    name_en: 'Spiced Diet Chickpeas (Halabessa Snack)',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.BREAKFAST_CARB,
    protein_per_100g: 8.5,
    carbs_per_100g: 25.0,
    fat_per_100g: 2.4,
    calories_per_100g: 155,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['LEGUMES'],
    purine_level: 'MODERATE',
    is_gluten_free: true,
    is_legume: true
  },
  CRUNCHY_ROASTED_CHICKPEAS: {
    code: 'CRUNCHY_ROASTED_CHICKPEAS',
    name_ar: 'حمص محمص مقرمش بالقلاية الهوائية مع الكمون والبابريكا',
    name_en: 'Air-Fried Crunchy Roasted Chickpeas',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.BREAKFAST_CARB,
    protein_per_100g: 14.0,
    carbs_per_100g: 42.0,
    fat_per_100g: 5.0,
    calories_per_100g: 270,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['LEGUMES'],
    purine_level: 'MODERATE',
    is_gluten_free: true,
    is_legume: true
  },

  // --- PANTRY ESSENTIALS, SWEETENERS & COOKING SPRAYS ---
  TABLE_SUGAR: {
    code: 'TABLE_SUGAR',
    name_ar: 'سكر مائدة أبيض (شاي وقهوة ومشروبات)',
    name_en: 'Table White Sugar',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.BREAKFAST_CARB,
    protein_per_100g: 0.0,
    carbs_per_100g: 100.0,
    fat_per_100g: 0.0,
    calories_per_100g: 387,
    yield_factor_raw_to_cooked: 1.0,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  PURE_BEE_HONEY: {
    code: 'PURE_BEE_HONEY',
    name_ar: 'عسل نحل طبيعي نقي',
    name_en: 'Pure Bee Honey',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.BREAKFAST_CARB,
    protein_per_100g: 0.3,
    carbs_per_100g: 82.4,
    fat_per_100g: 0.0,
    calories_per_100g: 304,
    yield_factor_raw_to_cooked: 1.0,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  COOKING_OIL_SPRAY: {
    code: 'COOKING_OIL_SPRAY',
    name_ar: 'بخاخ زيت طهي للمقلاة (0 سعرة تقريبية)',
    name_en: 'Zero-Calorie Cooking Oil Spray',
    macro_type: 'FATS',
    taste_profile: TASTE_PROFILES.HEALTHY_FAT,
    protein_per_100g: 0.0,
    carbs_per_100g: 0.0,
    fat_per_100g: 0.0,
    calories_per_100g: 0,
    yield_factor_raw_to_cooked: 1.0,
    allergens: [],
    is_gluten_free: true,
    is_legume: false
  },
  FREEKEH_COOKED: {
    code: 'FREEKEH_COOKED',
    name_ar: 'فريك مصري / برغل مسلوق بالبهارات',
    name_en: 'Cooked Freekeh / Bulgur',
    macro_type: 'CARBS',
    taste_profile: TASTE_PROFILES.MAIN_CARB,
    protein_per_100g: 5.5,
    carbs_per_100g: 31.0,
    fat_per_100g: 1.0,
    calories_per_100g: 150,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['WHEAT', 'GLUTEN'],
    purine_level: 'LOW',
    is_gluten_free: false,
    is_legume: false
  },
  ALMOND_MILK_UNSWEETENED: {
    code: 'ALMOND_MILK_UNSWEETENED',
    name_ar: 'حليب لوز غير محلى (خالي من السكر واللاكتوز)',
    name_en: 'Unsweetened Almond Milk',
    macro_type: 'FATS',
    taste_profile: TASTE_PROFILES.HEALTHY_FAT,
    protein_per_100g: 0.5,
    carbs_per_100g: 0.3,
    fat_per_100g: 1.1,
    calories_per_100g: 13,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['NUTS', 'TREE_NUTS', 'ALMONDS'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_dairy: false,
    is_low_lactose: true,
    is_legume: false
  },
  LOW_FAT_MOZZARELLA: {
    code: 'LOW_FAT_MOZZARELLA',
    name_ar: 'جبن موزاريلا طبيعي قليل الدسم لايت',
    name_en: 'Part-Skim Mozzarella Cheese',
    macro_type: 'PROTEIN',
    taste_profile: TASTE_PROFILES.BREAKFAST_SAVORY_PROTEIN,
    protein_per_100g: 24.3,
    carbs_per_100g: 2.8,
    fat_per_100g: 15.9,
    calories_per_100g: 254,
    yield_factor_raw_to_cooked: 1.0,
    allergens: ['DAIRY', 'CHEESE'],
    purine_level: 'LOW',
    is_gluten_free: true,
    is_dairy: true,
    is_low_lactose: false,
    is_legume: false
  }
};
// END GENERATED FOOD_DATABASE

// Gulf and Egyptian composite dishes: macros come from frontend/src/data/recipeReference.js (weighed
// recipes of USDA ingredients). macro_type MIXED swaps only with other composite dishes, calorie for calorie,
// because a plate of kabsa carries protein, carbs and fat together.
const COMPOSITE_DISH_PROFILES = Object.freeze({
  KABSA_CHICKEN: { allergens: [], is_gluten_free: true, is_legume: false, purine_level: 'LOW_MODERATE', glycemic_index: 'HIGH', fodmap_level: 'HIGH', aliases: ['كبسة', 'كبسة دجاج', 'kabsa'] },
  KABSA_LAMB: { allergens: [], is_gluten_free: true, is_legume: false, purine_level: 'MODERATE', glycemic_index: 'HIGH', fodmap_level: 'HIGH', aliases: ['كبسة لحم', 'كبسة', 'kabsa'] },
  MACHBOOS_CHICKEN: { allergens: [], is_gluten_free: true, is_legume: false, purine_level: 'LOW_MODERATE', glycemic_index: 'HIGH', fodmap_level: 'HIGH', aliases: ['مجبوس', 'مكبوس', 'machboos'] },
  MACHBOOS_KINGFISH: { allergens: ['FISH'], is_gluten_free: true, is_legume: false, purine_level: 'HIGH', glycemic_index: 'HIGH', fodmap_level: 'HIGH', aliases: ['مجبوس سمك', 'مكبوس سمك', 'كنعد'] },
  HAREES_CHICKEN: { allergens: ['GLUTEN'], is_gluten_free: false, is_legume: false, purine_level: 'LOW_MODERATE', glycemic_index: 'MEDIUM', fodmap_level: 'HIGH', aliases: ['هريس', 'هريسة خليجية', 'harees'] },
  MADROOBA_CHICKEN: { allergens: ['DAIRY'], is_gluten_free: true, is_legume: false, purine_level: 'LOW_MODERATE', glycemic_index: 'HIGH', fodmap_level: 'HIGH', is_dairy: true, is_low_lactose: true, aliases: ['مضروبة', 'madrooba'] },
  KOSHARI: { allergens: ['GLUTEN'], is_gluten_free: false, is_legume: true, purine_level: 'MODERATE', glycemic_index: 'MEDIUM', fodmap_level: 'HIGH', aliases: ['كشري', 'كشرى', 'koshari'] },
  MAHSHI_WARAQ_ENAB: { allergens: [], is_gluten_free: true, is_legume: false, purine_level: 'LOW', glycemic_index: 'MEDIUM', fodmap_level: 'HIGH', aliases: ['محشي', 'ورق عنب', 'دولمة'] },
  MAHSHI_KROMB: { allergens: [], is_gluten_free: true, is_legume: false, purine_level: 'LOW', glycemic_index: 'MEDIUM', fodmap_level: 'HIGH', aliases: ['محشي', 'محشي كرنب', 'ملفوف'] },
  MOLOKHIA_TAQLIYA: { allergens: ['DAIRY'], is_gluten_free: true, is_legume: false, purine_level: 'LOW', glycemic_index: 'LOW', fodmap_level: 'HIGH', is_dairy: true, is_low_lactose: true, aliases: ['ملوخية', 'ملوخيه'] },
  MESAKAA: { allergens: [], is_gluten_free: true, is_legume: false, purine_level: 'LOW', glycemic_index: 'LOW', fodmap_level: 'HIGH', aliases: ['مسقعة', 'مسقعه', 'باذنجان'] },
});

for (const [code, profile] of Object.entries(COMPOSITE_DISH_PROFILES)) {
  const recipe = RECIPES[code];
  const values = RECIPE_REFERENCE[code];
  FOOD_DATABASE[code] = {
    code,
    name_ar: recipe.name_ar,
    name_en: recipe.name_en,
    macro_type: 'MIXED',
    taste_profile: TASTE_PROFILES.MIXED_MAIN_DISH,
    protein_per_100g: values.protein,
    carbs_per_100g: values.carbs,
    fat_per_100g: values.fat,
    calories_per_100g: values.kcal,
    fiber_per_100g: values.fiber,
    yield_factor_raw_to_cooked: 1.0,
    region: recipe.region,
    nutrition_source: values.source,
    is_dairy: false,
    ...profile,
  };
}

export const UNIFIED_FOOD_CODE_ALIASES = {
  LEAN_BEEF: 'LEAN_GROUND_BEEF_95_5',
  ROLLED_OATS: 'ROLLED_OATS_RAW',
  BASMATI_RICE: 'BASMATI_RICE_COOKED',
  ROASTED_POTATOES: 'AIRFRYER_POTATO_WEDGES',
  WHEY_PROTEIN: 'WHEY_PROTEIN_ISOLATE',
  COTTAGE_CHEESE: 'COTTAGE_CHEESE_NATURAL',
  SWEET_POTATO: 'SWEET_POTATO_BAKED',
  CANNED_TUNA: 'CANNED_TUNA_IN_WATER',
  BALADI_BREAD: 'EGYPTIAN_BALADI_BREAD',
  SMOKED_TURKEY: 'SMOKED_TURKEY_SLICES',
  OLIVE_OIL: 'EXTRA_VIRGIN_OLIVE_OIL',
  GREEK_YOGURT: 'GREEK_YOGURT_NONFAT',
  HEMP_CHIA_SEEDS: 'CHIA_SEEDS',
  OAT_MILK: 'SKIM_MILK',
  MIXED_LEGUMES_STEW: 'COOKED_WHITE_BEANS',
  SAUTEED_VEGGIES: 'GREEN_BEANS',
  MEDITERRANEAN_SALAD: 'FRESH_CUCUMBER',
  // H8: the boiled-egg top-up serves EGG_WHOLE_HARD_BOILED (the canonical
  // catalog code); the frontend base entry for the same food is WHOLE_EGG.
  EGG_WHOLE_HARD_BOILED: 'WHOLE_EGG',
  // Batch 1 fixup: the Alt 2 breakfast bridge serves EGG_WHITE_COOKED (two
  // cooked egg whites); the frontend base entry for the same food is
  // EGG_WHITE. Same pattern as the boiled egg above.
  EGG_WHITE_COOKED: 'EGG_WHITE',
  // B23-17: register the three B7 codes missing from the frontend database.
  // Each aliases to the frontend base entry for the same food (macros match
  // the canonical values at the frontend's 1-decimal rounding, as SALMON and
  // SKIM_MILK do): tilapia -> bolti, king mackerel -> kanaad kingfish,
  // chicken thigh -> skinless chicken thighs.
  TILAPIA_COOKED: 'TILAPIA_BOLTI_GRILLED',
  KING_MACKEREL_COOKED: 'KANAAD_KINGFISH_GRILLED',
  CHICKEN_THIGH_COOKED: 'SKINLESS_CHICKEN_THIGHS'
};

for (const [aliasCode, targetCode] of Object.entries(UNIFIED_FOOD_CODE_ALIASES)) {
  if (!FOOD_DATABASE[aliasCode] && FOOD_DATABASE[targetCode]) {
    FOOD_DATABASE[aliasCode] = {
      ...FOOD_DATABASE[targetCode],
      code: aliasCode,
      alias_of: targetCode
    };
  }
}

export const FOOD_CLINICAL_OVERRIDES = Object.freeze({
  // HIGH GLYCEMIC INDEX (GI >= 70) - ADA Contraindicated for Diabetes/Insulin Resistance
  // is_simple_sugar marks concentrated sugars: the trigger for post-bariatric dumping syndrome
  // (ASMBS/ASPEN integrated health nutritional guidelines: avoid concentrated sweets after surgery).
  TABLE_SUGAR: { glycemic_index: 'HIGH', fodmap_level: 'LOW', is_simple_sugar: true },
  WHITE_SUGAR: { glycemic_index: 'HIGH', fodmap_level: 'LOW', is_simple_sugar: true },
  SUGAR: { glycemic_index: 'HIGH', fodmap_level: 'LOW', is_simple_sugar: true },
  PURE_BEE_HONEY: { glycemic_index: 'HIGH', fodmap_level: 'HIGH', is_simple_sugar: true },
  HONEY: { glycemic_index: 'HIGH', fodmap_level: 'HIGH', is_simple_sugar: true },
  RICE_CAKES: { glycemic_index: 'HIGH', fodmap_level: 'LOW' },
  EGYPTIAN_BALADI_BREAD: { glycemic_index: 'HIGH', fodmap_level: 'HIGH' },
  TAMEES_BREAD_BR: { glycemic_index: 'HIGH', fodmap_level: 'HIGH' },
  EGYPTIAN_RICE_COOKED: { glycemic_index: 'HIGH', fodmap_level: 'LOW' },
  EGYPTIAN_RICE: { glycemic_index: 'HIGH', fodmap_level: 'LOW' },
  KABSA_SPICED_RICE: { glycemic_index: 'HIGH', fodmap_level: 'LOW' },
  COOKED_WHITE_PASTA: { glycemic_index: 'HIGH', fodmap_level: 'HIGH' },
  SUGAR_FREE_CORNFLAKES: { glycemic_index: 'HIGH', fodmap_level: 'LOW' },
  FRESH_WATERMELON: { glycemic_index: 'HIGH', fodmap_level: 'HIGH' },
  DATES_KHALAS: { glycemic_index: 'HIGH', fodmap_level: 'HIGH' },

  // MEDIUM GLYCEMIC INDEX (GI 56-69)
  BASMATI_RICE_COOKED: { glycemic_index: 'MEDIUM', fodmap_level: 'LOW' },
  BROWN_BASMATI_RICE: { glycemic_index: 'MEDIUM', fodmap_level: 'LOW' },
  BOILED_POTATOES: { glycemic_index: 'MEDIUM', fodmap_level: 'LOW' },
  AIRFRYER_POTATO_WEDGES: { glycemic_index: 'MEDIUM', fodmap_level: 'LOW' },
  SWEET_POTATO_BAKED: { glycemic_index: 'MEDIUM', fodmap_level: 'MEDIUM' },
  WHOLE_WHEAT_TOAST: { glycemic_index: 'MEDIUM', fodmap_level: 'HIGH' },
  WHOLE_WHEAT_TORTILLA: { glycemic_index: 'MEDIUM', fodmap_level: 'HIGH' },
  COOKED_BULGUR: { glycemic_index: 'MEDIUM', fodmap_level: 'HIGH' },
  JAREEH_CRACKED_WHEAT: { glycemic_index: 'MEDIUM', fodmap_level: 'HIGH' },
  FREEKEH_EGYPTIAN_COOKED: { glycemic_index: 'MEDIUM', fodmap_level: 'HIGH' },
  BANANA: { glycemic_index: 'MEDIUM', fodmap_level: 'MEDIUM' },
  FRESH_CANTALOUPE: { glycemic_index: 'MEDIUM', fodmap_level: 'MEDIUM' },
  FRESH_GRAPES: { glycemic_index: 'MEDIUM', fodmap_level: 'LOW' },
  FRESH_KIWI: { glycemic_index: 'MEDIUM', fodmap_level: 'LOW' },
  FRESH_POMEGRANATE: { glycemic_index: 'MEDIUM', fodmap_level: 'MEDIUM' },
  BOILED_BEETROOT: { glycemic_index: 'MEDIUM', fodmap_level: 'MEDIUM' },
  BEETROOT: { glycemic_index: 'MEDIUM', fodmap_level: 'MEDIUM' },
  AIR_POPPED_POPCORN: { glycemic_index: 'MEDIUM', fodmap_level: 'LOW' },
  POPCORN: { glycemic_index: 'MEDIUM', fodmap_level: 'LOW' },
  FAVA_BEANS: { glycemic_index: 'MEDIUM', fodmap_level: 'HIGH' },

  // LOW GLYCEMIC INDEX (GI <= 55) & HIGH FODMAP (Monash Contraindicated for IBS)
  APPLE: { glycemic_index: 'LOW', fodmap_level: 'HIGH' },
  COOKED_LENTILS: { glycemic_index: 'LOW', fodmap_level: 'HIGH' },
  COOKED_CHICKPEAS: { glycemic_index: 'LOW', fodmap_level: 'HIGH' },
  COOKED_WHITE_BEANS: { glycemic_index: 'LOW', fodmap_level: 'HIGH' },
  HALABESSA_CHICKPEAS: { glycemic_index: 'LOW', fodmap_level: 'HIGH' },
  HALABESSA: { glycemic_index: 'LOW', fodmap_level: 'HIGH' },
  CRUNCHY_ROASTED_CHICKPEAS: { glycemic_index: 'LOW', fodmap_level: 'HIGH' },
  ROASTED_CHICKPEAS: { glycemic_index: 'LOW', fodmap_level: 'HIGH' },
  TERMIS_LUPINI: { glycemic_index: 'LOW', fodmap_level: 'HIGH' },
  TERMIS: { glycemic_index: 'LOW', fodmap_level: 'HIGH' },
  LUPINI: { glycemic_index: 'LOW', fodmap_level: 'HIGH' },
  AIRFRYER_FALAFEL: { glycemic_index: 'LOW', fodmap_level: 'HIGH' },
  WHOLE_WHEAT_PASTA_COOKED: { glycemic_index: 'LOW', fodmap_level: 'HIGH' },
  STEAMED_CAULIFLOWER: { glycemic_index: 'LOW', fodmap_level: 'HIGH' },
  FRESH_MUSHROOMS: { glycemic_index: 'LOW', fodmap_level: 'HIGH' },
  MUSHROOMS: { glycemic_index: 'LOW', fodmap_level: 'HIGH' },
  SKIM_MILK: { glycemic_index: 'LOW', fodmap_level: 'HIGH' },
  LOWFAT_LABAN_ROB: { glycemic_index: 'LOW', fodmap_level: 'HIGH' },

  // LOW GLYCEMIC INDEX (GI <= 55) & LOW FODMAP
  LACTOSE_FREE_MILK: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
  FREEKEH_COOKED: { glycemic_index: 'MEDIUM', fodmap_level: 'HIGH' },
  LOW_FAT_MOZZARELLA: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
  CHIA_SEEDS: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
  ALMOND_MILK_UNSWEETENED: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
  ROLLED_OATS_RAW: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
  COOKED_QUINOA: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
  STRAWBERRIES: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
  FRESH_BLUEBERRIES: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
  ORANGE: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
  FRESH_GUAVA: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
  PLAIN_MOLOKHIA: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
  STEAMED_BROCCOLI: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
  SAUTEED_ZUCCHINI: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
  FRESH_CUCUMBER: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
  BELL_PEPPERS: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
  FRESH_SPINACH: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
  OKRA_BAMIA_TOMATO: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
  ICEBERG_LETTUCE: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
  FRESH_ARUGULA: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
  GREEN_BEANS: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
  GRILLED_EGGPLANT: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
  FRESH_TOMATOES: { glycemic_index: 'LOW', fodmap_level: 'LOW' },
});

export function getFoodClinicalProperties(code, foodItem) {
  const upperCode = String(code || foodItem?.code || "").toUpperCase().trim();
  if (FOOD_CLINICAL_OVERRIDES[upperCode]) {
    return FOOD_CLINICAL_OVERRIDES[upperCode];
  }
  // The meal generator names some foods differently (BALADI_BREAD for EGYPTIAN_BALADI_BREAD). Without
  // following the alias the classification silently fell back to a default and a diabetic client
  // could be served bread this very table marks as high glycemic.
  const aliased = UNIFIED_FOOD_CODE_ALIASES[upperCode];
  if (aliased && FOOD_CLINICAL_OVERRIDES[aliased]) {
    return FOOD_CLINICAL_OVERRIDES[aliased];
  }

  // Fallback defaults according to macronutrient and food characteristics
  let gi = 'LOW';
  let fodmap = 'LOW';

  if (foodItem?.macro_type === 'CARBS') {
    gi = 'MEDIUM';
    if (!foodItem.is_gluten_free || foodItem.is_legume) {
      fodmap = 'HIGH';
    }
  } else if (foodItem?.macro_type === 'PROTEIN') {
    gi = 'LOW';
    if (foodItem.is_legume) {
      gi = 'MEDIUM';
      fodmap = 'HIGH';
    } else if (foodItem.is_dairy && !foodItem.is_low_lactose) {
      fodmap = 'HIGH';
    } else {
      fodmap = 'LOW';
    }
  } else if (foodItem?.macro_type === 'FATS') {
    gi = 'LOW';
    fodmap = 'LOW';
  }

  return { glycemic_index: gi, fodmap_level: fodmap };
}

// Automatically enrich all items in FOOD_DATABASE with GI and FODMAP levels
for (const [key, food] of Object.entries(FOOD_DATABASE)) {
  if (food && typeof food === 'object') {
    const props = getFoodClinicalProperties(key, food);
    food.glycemic_index = food.glycemic_index || props.glycemic_index;
    food.fodmap_level = food.fodmap_level || props.fodmap_level;
  }
}

export function isFoodClinicallySafe(foodItem, clinicalProfile = {}) {
  if (!foodItem) return false;

  const {
    is_g6pd = false,
    is_celiac = false,
    is_lactose_intolerant = false,
    is_gout = false,
    is_diabetic = false,
    is_insulin_resistant = false,
    is_ibs = false,
    has_dumping_syndrome = false,
    disliked_food_codes = [],
    allergies = [],
    conditions = []
  } = clinicalProfile;

  // Foods the client said they do not like (web codes, utils/dislikedFoods.js).
  if (Array.isArray(disliked_food_codes) && disliked_food_codes.includes(foodItem.code)) return false;



  const allergyList = Array.isArray(allergies) ? allergies : (typeof allergies === 'string' ? [allergies] : []);
  const conditionList = Array.isArray(conditions) ? conditions : (typeof conditions === 'string' ? [conditions] : []);
  const strictAllergyList = Array.isArray(clinicalProfile.strict_allergies) ? clinicalProfile.strict_allergies : (typeof clinicalProfile.strict_allergies === 'string' ? [clinicalProfile.strict_allergies] : []);
  const medConditionList = Array.isArray(clinicalProfile.medical_conditions) ? clinicalProfile.medical_conditions : (typeof clinicalProfile.medical_conditions === 'string' ? [clinicalProfile.medical_conditions] : []);
  const combinedAllergies = allergyList.concat(strictAllergyList);
  const allClinicalTokens = combinedAllergies.concat(conditionList, medConditionList);

  // 1. G6PD (Favism): Ban all legumes and peanuts
  const g6pdActive = Boolean(is_g6pd) || allClinicalTokens.some(a => {
    const s = String(a?.conditionCode || a || '').toUpperCase();
    return s.includes('G6PD') || s.includes('FAVISM') || s.includes('فول') || s.includes('بقول');
  });
  if (g6pdActive && foodItem.is_legume) return false;

  // 2. CELIAC: Ban gluten
  const celiacActive = Boolean(is_celiac) || allClinicalTokens.some(a => {
    const s = String(a?.conditionCode || a || '').toUpperCase();
    return s.includes('CELIAC') || s.includes('GLUTEN') || s.includes('قمح') || s.includes('جلوتين');
  });
  if (celiacActive && !foodItem.is_gluten_free) return false;

  // 3. GOUT: Ban high purine items (organ meats, high-purine beef, seafood)
  const goutActive = Boolean(is_gout) || allClinicalTokens.some(a => {
    const s = String(a?.conditionCode || a || '').toUpperCase();
    return s.includes('GOUT') || s.includes('نقرس') || s.includes('يوريك') || s.includes('URIC');
  });
  if (goutActive && foodItem.purine_level === 'HIGH') return false;

  // 4. LACTOSE: Ban non-low-lactose dairy
  const lactoseActive = Boolean(is_lactose_intolerant) || allClinicalTokens.some(a => {
    const s = String(a?.conditionCode || a || '').toUpperCase();
    return s.includes('LACTOSE') || s.includes('لاكتوز');
  });
  if (lactoseActive && foodItem.is_dairy && !foodItem.is_low_lactose) return false;

  // 5. DIABETES & INSULIN RESISTANCE: Ban HIGH Glycemic Index foods (ADA Standards of Care)
  const diabetesActive = Boolean(is_diabetic) || Boolean(is_insulin_resistant) || allClinicalTokens.some(a => {
    const s = String(a?.conditionCode || a || '').toUpperCase();
    return s === 'DIABETES' || s === 'INSULIN_RESISTANCE' || s.includes('DIABET') || s.includes('سكر') || s.includes('أنسولين');
  });
  if (diabetesActive && foodItem.glycemic_index === 'HIGH') {
    return false;
  }

  // 5b. POST-BARIATRIC DUMPING SYNDROME: ban concentrated sugars, the classic trigger of an
  // early dumping episode (sugar, honey, dates and any food flagged is_simple_sugar).
  const dumpingActive = Boolean(has_dumping_syndrome) || allClinicalTokens.some(a => {
    const s = String(a?.conditionCode || a || '').toUpperCase();
    return s.includes('DUMPING') || s.includes('إغراق');
  });
  if (dumpingActive) {
    const clinicalProps = getFoodClinicalProperties(foodItem.code, foodItem);
    if (foodItem.is_simple_sugar === true || clinicalProps?.is_simple_sugar === true || String(foodItem.code || '').startsWith('DATES_')) {
      return false;
    }
  }

  // 6. IBS & DIGESTIVE CONDITIONS: Ban HIGH FODMAP foods (Monash University Low-FODMAP Protocol)
  const ibsActive = Boolean(is_ibs) || allClinicalTokens.some(a => {
    const s = String(a?.conditionCode || a || '').toUpperCase();
    return s === 'IBS' || s === 'GASTROINTESTINAL_CONDITION' || s.includes('IBS') || s.includes('قولون') || s.includes('FODMAP') || s.includes('هضم');
  });
  if (ibsActive && foodItem.fodmap_level === 'HIGH') {
    return false;
  }

  // 7. Religious Fasting & Dietary Exclusions (Christian Fast / Vegan / Pescatarian)
  const fastCtx = clinicalProfile.fasting_context || clinicalProfile.fastingContext || null;
  const isChristianFast = Boolean(
    (fastCtx && fastCtx.active && String(fastCtx.mode || '').toUpperCase() === 'CHRISTIAN_FAST') ||
    clinicalProfile.is_coptic_fasting === true ||
    clinicalProfile.christian_fasting_active === true ||
    clinicalProfile.isChristianFast === true
  );
  const dietToken = String(
    (fastCtx && fastCtx.diet) ||
    clinicalProfile.fastingDiet ||
    clinicalProfile.dietary_restriction ||
    clinicalProfile.diet_type ||
    ''
  ).toUpperCase();
  const isStrictVegan = Boolean(
    clinicalProfile.is_vegan === true ||
    clinicalProfile.isVegan === true ||
    dietToken === 'STRICT_VEGAN' ||
    dietToken === 'VEGAN' ||
    allClinicalTokens.some(t => {
      const s = String(t?.conditionCode || t || '').toUpperCase();
      return s === 'VEGAN' || s === 'STRICT_VEGAN' || s === 'نباتي صرف';
    })
  );
  const isPescatarianFast = isChristianFast && !isStrictVegan && dietToken !== 'STRICT_VEGAN';

  if (isChristianFast || isStrictVegan || dietToken === 'PESCATARIAN' || dietToken === 'VEGAN_OR_SEAFOOD') {
    const codeUpper = String(foodItem.code || '').toUpperCase();
    const allergensUpper = (foodItem.allergens || []).map(x => String(x).toUpperCase());
    const plantLookalike = /PEANUT|ALMOND|CASHEW|NUT_BUTTER|OAT_MILK|SOY|COCONUT|RICE_MILK|TAHINI|SESAME/.test(codeUpper);
    const isMeat = /CHICKEN|BEEF|LAMB|TURKEY|LIVER|VEAL|KOFTA|CAMEL|MEAT|SAUSAGE|BURGER|PASTRAMI|BASTERMA|DUCK|RABBIT|PIGEON|KABSA_CHICKEN|KABSA_LAMB|MACHBOOS_CHICKEN|HAREES|MADROOBA|WHEY|CASEIN|COLLAGEN/.test(codeUpper);
    const isEgg = /EGG(?!PLANT)/.test(codeUpper) || allergensUpper.includes('EGGS');
    const isDairy = Boolean(foodItem.is_dairy) || allergensUpper.includes('DAIRY') || (/MILK|YOGURT|CHEESE|LABAN|BUTTER|GHEE|CREAM|LABNEH|KAREISH|MOLOKHIA_TAQLIYA|MADROOBA/.test(codeUpper) && !plantLookalike);
    const isFish = /FISH|TUNA|SALMON|SHRIMP|SARDINE|MACKEREL|TILAPIA|BOURI|HAMOUR|KANAAD|NAJIL|SEAFOOD|CALAMARI|CRAB|KINGFISH/.test(codeUpper) || allergensUpper.includes('FISH') || allergensUpper.includes('SHELLFISH');

    if (isMeat || isEgg || isDairy) return false;
    if (isFish && isStrictVegan && !isPescatarianFast) return false;
  }

  // 5. Explicit Allergies (Bilingual Arabic/English Semantic Matching)
  if (combinedAllergies.length > 0) {
    for (const allergy of combinedAllergies) {
      const a = String(allergy).toUpperCase();
      const itemCodeUpper = String(foodItem.code || '').toUpperCase();
      const itemNameAr = String(foodItem.name_ar || '');

      // Peanuts & Tree Nuts (combined or separate)
      if (a.includes('PEANUT') || a.includes('TREE_NUT') || a.includes('NUTS') || a.includes('سوداني') || a.includes('مكسرات') || a.includes('لوز') || a.includes('جوز') || a.includes('كاجو') || a.includes('فستق') || a.includes('بندق')) {
        if (
          foodItem.allergens?.includes('PEANUTS') ||
          foodItem.allergens?.includes('TREE_NUTS') ||
          /PEANUT|ALMOND|WALNUT|CASHEW|PISTACHIO|HAZELNUT|NUT_BUTTER|MIXED_NUTS/.test(itemCodeUpper) ||
          /سوداني|مكسرات|لوز|جوز|كاجو|فستق|بندق/.test(itemNameAr)
        ) {
          return false;
        }
      }
      // Sesame & Seeds
      if (a.includes('SESAME') || a.includes('SEEDS') || a.includes('سمسم') || a.includes('طحينة') || a.includes('بذور') || a.includes('شيا') || a.includes('كتان')) {
        if (
          foodItem.allergens?.includes('SESAME') ||
          /SESAME|TAHINI|CHIA|FLAX|SEEDS/.test(itemCodeUpper) ||
          /سمسم|طحينة|بذور|شيا|كتان/.test(itemNameAr)
        ) {
          return false;
        }
      }
      // Soy
      if (a.includes('SOY') || a.includes('TOFU') || a.includes('EDAMAME') || a.includes('صويا')) {
        if (
          foodItem.allergens?.includes('SOY') ||
          /SOY|TOFU|EDAMAME/.test(itemCodeUpper) ||
          /صويا|إدامامي|توفو/.test(itemNameAr)
        ) {
          return false;
        }
      }
    }
  }
  if (combinedAllergies.length > 0) {
    for (const allergy of combinedAllergies) {

      const a = String(allergy).toUpperCase();
      
      // Fish
      if ((a.includes('FISH') || a.includes('SEAFOOD') || a.includes('سمك') || a.includes('بحري')) && (foodItem.allergens?.includes('FISH') || foodItem.allergens?.includes('SHELLFISH') || (foodItem.taste_profile === TASTE_PROFILES.MAIN_MEAL_PROTEIN && (foodItem.name_ar?.includes('سمك') || foodItem.name_ar?.includes('جمبري'))))) {
        return false;
      }
      // Shellfish
      if ((a.includes('SHELLFISH') || a.includes('SEAFOOD') || a.includes('جمبري') || a.includes('بحري') || a.includes('روبيان') || a.includes('سيفود') || a.includes('مأكولات بحرية')) && (foodItem.allergens?.includes('SHELLFISH') || foodItem.allergens?.includes('FISH') || foodItem.code?.includes('SHRIMP') || foodItem.name_ar?.includes('جمبري'))) {
        return false;
      }
      // Eggs
      if ((a.includes('EGG') || a.includes('بيض')) && (foodItem.allergens?.includes('EGGS') || foodItem.code?.includes('EGG'))) {
        return false;
      }
      // Peanuts
      if ((a.includes('PEANUT') || a.includes('سوداني')) && (foodItem.allergens?.includes('PEANUTS') || foodItem.code?.includes('PEANUT') || foodItem.is_legume && foodItem.code?.includes('PEANUT'))) {
        return false;
      }
      // Tree Nuts
      if ((a.includes('TREE_NUT') || a.includes('NUTS') || a.includes('مكسرات') || a.includes('لوز') || a.includes('جوز') || a.includes('كاجو')) && foodItem.allergens?.includes('TREE_NUTS')) {
        return false;
      }
      // Dairy
      if ((a.includes('DAIRY') || a.includes('MILK') || a.includes('لبن') || a.includes('حليب') || a.includes('ألبان') || a.includes('جبن')) && (foodItem.is_dairy || foodItem.allergens?.includes('DAIRY'))) {
        return false;
      }
      // Wheat / Gluten
      if ((a.includes('WHEAT') || a.includes('GLUTEN') || a.includes('قمح') || a.includes('جلوتين')) && !foodItem.is_gluten_free) {
        return false;
      }
      // Sesame
      if ((a.includes('SESAME') || a.includes('سمسم') || a.includes('طحينة')) && foodItem.allergens?.includes('SESAME')) {
        return false;
      }
      // Tropical Fruits & Mango & Kiwi
      if ((a.includes('MANGO') || a.includes('TROPICAL') || a.includes('مانجو') || a.includes('كيوي') || a.includes('KIWI')) && (foodItem.code?.includes('MANGO') || foodItem.code?.includes('KIWI') || foodItem.name_ar?.includes('مانجو') || foodItem.name_ar?.includes('كيوي'))) {
        return false;
      }
      // Strawberries & Berries
      if ((a.includes('STRAWBERR') || a.includes('BERR') || a.includes('فراولة') || a.includes('توت')) && (foodItem.code?.includes('STRAWBERR') || foodItem.code?.includes('BLUEBERR') || foodItem.name_ar?.includes('فراولة') || foodItem.name_ar?.includes('توت'))) {
        return false;
      }
      // Raw string token match in allergens
      if (foodItem.allergens && foodItem.allergens.some(itemAllergen => a.includes(itemAllergen))) {
        return false;
      }
    }
  }

  return true;
}

/**
 * P0-A8: allergen content flags for one frontend food-database code, derived
 * only from the database entry's own fields plus the code patterns the
 * clinical filter uses. Mirrors the server plate-flags module so a locally
 * swapped item shows the same flags as a server-served one. Unknown codes
 * and absent fields yield no flags; nothing is invented.
 */
export const ALLERGY_FLAG_LABELS_AR = Object.freeze({
  GLUTEN: 'جلوتين',
  DAIRY: 'ألبان',
  EGG: 'بيض',
  FISH: 'سمك',
  SOY: 'صويا',
  NUTS: 'مكسرات',
  SESAME: 'سمسم',
  LEGUME: 'بقوليات',
  FAVA: 'فول',
  BERRY: 'توت',
  TROPICAL: 'فواكه استوائية',
});

export function foodAllergyFlags(code) {
  const upper = String(code || '').toUpperCase();
  if (!upper) return [];
  const food = FOOD_DATABASE[upper] || FOOD_DATABASE[code] || null;
  const flags = [];
  if (food) {
    if (food.is_gluten_free === false) flags.push('GLUTEN');
    if (food.is_dairy === true) flags.push('DAIRY');
    if (Array.isArray(food.allergens)) {
      if (food.allergens.includes('EGGS')) flags.push('EGG');
      if (food.allergens.includes('FISH') || food.allergens.includes('SHELLFISH')) flags.push('FISH');
      if (food.allergens.includes('SOY')) flags.push('SOY');
      if (food.allergens.includes('PEANUTS') || food.allergens.includes('TREE_NUTS')) flags.push('NUTS');
      if (food.allergens.includes('SESAME')) flags.push('SESAME');
    }
    // Exact egg codes only: a bare EGG substring would misflag eggplant.
    if (['WHOLE_EGG', 'EGG_WHITE', 'SHAKSHOUKA_EGGS', 'EGGS_OMELETTE', 'LIQUID_EGG_WHITES'].includes(upper)) flags.push('EGG');
    if (food.is_legume === true) flags.push('LEGUME');
    if (/FAVA|FOUL/.test(upper)) flags.push('FAVA');
  }
  if (/STRAWBERR|BLUEBERR|BERR/.test(upper)) flags.push('BERRY');
  if (/MANGO|KIWI|PINEAPPLE|TROPICAL/.test(upper)) flags.push('TROPICAL');
  return [...new Set(flags)];
}

/**
 * Client-side logistics for a swapped item. The client carries no logistics
 * source: the server annotation is authoritative. This always returns the
 * unknown shape, so a locally swapped item never keeps the replaced item's
 * storage/heating instructions (stale instructions would be wrong). The
 * next server refresh re-annotates the item with real values, when known.
 */
export function foodLogistics() {
  return {
    requires_storage: null,
    requires_reheating: null,
    food_state: null,
    prep_notes: null,
  };
}

/**
 * Calculates deterministic dynamic food swap with taste profile pairing guard.
 */

// Alias mapping for gold catalog standard IDs
FOOD_DATABASE.grilled_chicken_breast = FOOD_DATABASE.CHICKEN_BREAST;
FOOD_DATABASE.lean_ground_beef_95 = FOOD_DATABASE.LEAN_GROUND_BEEF_95_5;
FOOD_DATABASE.tilapia_fillet_grilled = FOOD_DATABASE.TILAPIA_BOLTI_GRILLED;
FOOD_DATABASE.cottage_cheese = FOOD_DATABASE.COTTAGE_CHEESE_NATURAL;
FOOD_DATABASE.whole_eggs = FOOD_DATABASE.WHOLE_EGG;
FOOD_DATABASE.greek_yogurt_0pct = FOOD_DATABASE.GREEK_YOGURT_NONFAT;
FOOD_DATABASE.egyptian_baladi_bread = FOOD_DATABASE.EGYPTIAN_BALADI_BREAD;
FOOD_DATABASE.cooked_basmati_rice = FOOD_DATABASE.BASMATI_RICE_COOKED;
FOOD_DATABASE.cooked_potatoes = FOOD_DATABASE.BOILED_POTATOES;
FOOD_DATABASE.raw_rolled_oats = FOOD_DATABASE.ROLLED_OATS_RAW;
FOOD_DATABASE.extra_virgin_olive_oil = FOOD_DATABASE.EXTRA_VIRGIN_OLIVE_OIL;


// Gulf and Egyptian Authentic Aliases
FOOD_DATABASE.camel_meat_hashi = FOOD_DATABASE.CAMEL_MEAT_HASHI;
FOOD_DATABASE.CAMEL_MEAT_LEAN = FOOD_DATABASE.CAMEL_MEAT_HASHI;
FOOD_DATABASE.hamour_fish_grilled = FOOD_DATABASE.HAMOUR_FISH_GRILLED;
FOOD_DATABASE.HAMOUR_FISH = FOOD_DATABASE.HAMOUR_FISH_GRILLED;
FOOD_DATABASE.kanaad_kingfish_grilled = FOOD_DATABASE.KANAAD_KINGFISH_GRILLED;
FOOD_DATABASE.KANAAD_KINGFISH = FOOD_DATABASE.KANAAD_KINGFISH_GRILLED;
FOOD_DATABASE.tilapia_bolti_grilled = FOOD_DATABASE.TILAPIA_BOLTI_GRILLED;
FOOD_DATABASE.TILAPIA_FISH = FOOD_DATABASE.TILAPIA_BOLTI_GRILLED;
FOOD_DATABASE.bouri_fish_grilled = FOOD_DATABASE.BOURI_FISH_GRILLED;
FOOD_DATABASE.BOURI_FISH = FOOD_DATABASE.BOURI_FISH_GRILLED;
FOOD_DATABASE.kabsa_spiced_rice = FOOD_DATABASE.KABSA_SPICED_RICE;
FOOD_DATABASE.egyptian_rice_cooked = FOOD_DATABASE.EGYPTIAN_RICE_COOKED;
FOOD_DATABASE.EGYPTIAN_RICE = FOOD_DATABASE.EGYPTIAN_RICE_COOKED;
FOOD_DATABASE.dates_khalas = FOOD_DATABASE.DATES_KHALAS;
FOOD_DATABASE.shakshouka_eggs = FOOD_DATABASE.SHAKSHOUKA_EGGS;
FOOD_DATABASE.eggs_omelette = FOOD_DATABASE.EGGS_OMELETTE;
FOOD_DATABASE.labneh_light = FOOD_DATABASE.LABNEH_LIGHT;
FOOD_DATABASE.halloumi_light = FOOD_DATABASE.HALLOUMI_LIGHT;
FOOD_DATABASE.feta_cheese_light = FOOD_DATABASE.FETA_CHEESE_LIGHT;
FOOD_DATABASE.tamees_bread_br = FOOD_DATABASE.TAMEES_BREAD_BR;
FOOD_DATABASE.raw_tahini_sesame = FOOD_DATABASE.RAW_TAHINI_SESAME;

// New Athletic & Regional Aliases
FOOD_DATABASE.fresh_turkey_breast = FOOD_DATABASE.FRESH_TURKEY_BREAST;
FOOD_DATABASE.chicken_liver_grilled = FOOD_DATABASE.CHICKEN_LIVER_GRILLED;
FOOD_DATABASE.light_mozzarella = FOOD_DATABASE.LIGHT_MOZZARELLA;
FOOD_DATABASE.liquid_egg_whites = FOOD_DATABASE.LIQUID_EGG_WHITES;
FOOD_DATABASE.micellar_casein = FOOD_DATABASE.MICELLAR_CASEIN;
FOOD_DATABASE.protein_skyr_pudding = FOOD_DATABASE.PROTEIN_SKYR_PUDDING;
FOOD_DATABASE.ground_beef_90_10 = FOOD_DATABASE.GROUND_BEEF_90_10;
FOOD_DATABASE.brown_basmati_rice = FOOD_DATABASE.BROWN_BASMATI_RICE;
FOOD_DATABASE.cooked_quinoa = FOOD_DATABASE.COOKED_QUINOA;
FOOD_DATABASE.cooked_white_pasta = FOOD_DATABASE.COOKED_WHITE_PASTA;
FOOD_DATABASE.sugar_free_cornflakes = FOOD_DATABASE.SUGAR_FREE_CORNFLAKES;
FOOD_DATABASE.airfryer_potato_wedges = FOOD_DATABASE.AIRFRYER_POTATO_WEDGES;
FOOD_DATABASE.cooked_bulgur = FOOD_DATABASE.COOKED_BULGUR;
FOOD_DATABASE.fresh_watermelon = FOOD_DATABASE.FRESH_WATERMELON;
FOOD_DATABASE.fresh_blueberries = FOOD_DATABASE.FRESH_BLUEBERRIES;
FOOD_DATABASE.fresh_cantaloupe = FOOD_DATABASE.FRESH_CANTALOUPE;
FOOD_DATABASE.fresh_grapes = FOOD_DATABASE.FRESH_GRAPES;
FOOD_DATABASE.fresh_kiwi = FOOD_DATABASE.FRESH_KIWI;
FOOD_DATABASE.fresh_guava = FOOD_DATABASE.FRESH_GUAVA;
FOOD_DATABASE.fresh_pomegranate = FOOD_DATABASE.FRESH_POMEGRANATE;
FOOD_DATABASE.natural_butter_ghee = FOOD_DATABASE.NATURAL_BUTTER_GHEE;
FOOD_DATABASE.virgin_coconut_oil = FOOD_DATABASE.VIRGIN_COCONUT_OIL;
FOOD_DATABASE.chia_seeds = FOOD_DATABASE.CHIA_SEEDS;
FOOD_DATABASE.raw_cashews = FOOD_DATABASE.RAW_CASHEWS;
FOOD_DATABASE.natural_olives = FOOD_DATABASE.NATURAL_OLIVES;
FOOD_DATABASE.iceberg_lettuce = FOOD_DATABASE.ICEBERG_LETTUCE;
FOOD_DATABASE.fresh_arugula = FOOD_DATABASE.FRESH_ARUGULA;
FOOD_DATABASE.steamed_cauliflower = FOOD_DATABASE.STEAMED_CAULIFLOWER;
FOOD_DATABASE.green_beans = FOOD_DATABASE.GREEN_BEANS;
FOOD_DATABASE.grilled_eggplant = FOOD_DATABASE.GRILLED_EGGPLANT;
FOOD_DATABASE.fresh_tomatoes = FOOD_DATABASE.FRESH_TOMATOES;
FOOD_DATABASE.fresh_mushrooms = FOOD_DATABASE.FRESH_MUSHROOMS;
FOOD_DATABASE.MUSHROOMS = FOOD_DATABASE.FRESH_MUSHROOMS;
FOOD_DATABASE.boiled_beetroot = FOOD_DATABASE.BOILED_BEETROOT;
FOOD_DATABASE.BEETROOT = FOOD_DATABASE.BOILED_BEETROOT;

// Snacks & Athletic Aliases
FOOD_DATABASE.air_popped_popcorn = FOOD_DATABASE.AIR_POPPED_POPCORN;
FOOD_DATABASE.POPCORN = FOOD_DATABASE.AIR_POPPED_POPCORN;
FOOD_DATABASE.halabessa_chickpeas = FOOD_DATABASE.HALABESSA_CHICKPEAS;
FOOD_DATABASE.HALABESSA = FOOD_DATABASE.HALABESSA_CHICKPEAS;
FOOD_DATABASE.crunchy_roasted_chickpeas = FOOD_DATABASE.CRUNCHY_ROASTED_CHICKPEAS;
FOOD_DATABASE.ROASTED_CHICKPEAS = FOOD_DATABASE.CRUNCHY_ROASTED_CHICKPEAS;
FOOD_DATABASE.termis_lupini = FOOD_DATABASE.TERMIS_LUPINI;
FOOD_DATABASE.TERMIS = FOOD_DATABASE.TERMIS_LUPINI;
FOOD_DATABASE.LUPINI = FOOD_DATABASE.TERMIS_LUPINI;
FOOD_DATABASE.dark_chocolate_85 = FOOD_DATABASE.DARK_CHOCOLATE_85;
FOOD_DATABASE.DARK_CHOCOLATE = FOOD_DATABASE.DARK_CHOCOLATE_85;

// Pantry, Sweeteners & Oils Aliases
FOOD_DATABASE.table_sugar = FOOD_DATABASE.TABLE_SUGAR;
FOOD_DATABASE.white_sugar = FOOD_DATABASE.TABLE_SUGAR;
FOOD_DATABASE.sugar = FOOD_DATABASE.TABLE_SUGAR;
FOOD_DATABASE.WHITE_SUGAR = FOOD_DATABASE.TABLE_SUGAR;
FOOD_DATABASE.SUGAR = FOOD_DATABASE.TABLE_SUGAR;

FOOD_DATABASE.pure_bee_honey = FOOD_DATABASE.PURE_BEE_HONEY;
FOOD_DATABASE.bee_honey = FOOD_DATABASE.PURE_BEE_HONEY;
FOOD_DATABASE.honey = FOOD_DATABASE.PURE_BEE_HONEY;
FOOD_DATABASE.HONEY = FOOD_DATABASE.PURE_BEE_HONEY;

FOOD_DATABASE.cooking_oil_spray = FOOD_DATABASE.COOKING_OIL_SPRAY;
FOOD_DATABASE.oil_spray = FOOD_DATABASE.COOKING_OIL_SPRAY;

// Salmon Aliases
FOOD_DATABASE.SALMON_BAKED = FOOD_DATABASE.SALMON_ATLANTIC_COOKED;
FOOD_DATABASE.SALMON = FOOD_DATABASE.SALMON_ATLANTIC_COOKED;
FOOD_DATABASE.salmon = FOOD_DATABASE.SALMON_ATLANTIC_COOKED;
FOOD_DATABASE.salmon_baked = FOOD_DATABASE.SALMON_ATLANTIC_COOKED;

export function calculateDynamicFoodSwap({
  current_food_code,
  current_portion_g,
  target_food_code,
  clinical_profile = {},
  enforce_taste_profile = true
}) {
  const currentFood = FOOD_DATABASE[current_food_code];
  const targetFood = FOOD_DATABASE[target_food_code];

  if (!currentFood) {
    throw new Error(`Current food '${current_food_code}' not found in database.`);
  }
  if (!targetFood) {
    throw new Error(`Target replacement food '${target_food_code}' not found in database.`);
  }

  if (currentFood.macro_type !== targetFood.macro_type) {
    throw new Error(`Invalid Swap: Cannot swap ${currentFood.macro_type} (${currentFood.name_ar}) with ${targetFood.macro_type} (${targetFood.name_ar}).`);
  }

  // 1. Clinical Safety Guardrail Check (Highest Priority Safety Tier)
  if (!isFoodClinicallySafe(targetFood, clinical_profile)) {
    throw new Error(`Clinical Guardrail Violation: '${targetFood.name_ar}' is strictly contraindicated for client's medical conditions.`);
  }

  // 2. Taste Profile & Culinary Pairing Guard Check
  if (enforce_taste_profile && currentFood.taste_profile !== targetFood.taste_profile) {
    throw new Error(`Culinary Pairing Incompatibility: Cannot swap '${currentFood.name_ar}' (${currentFood.taste_profile}) with '${targetFood.name_ar}' (${targetFood.taste_profile}). Use compatible taste category.`);
  }

  let targetMacroGrams = 0;
  let replacementDensityPer100g = 0;

  if (currentFood.macro_type === 'PROTEIN') {
    targetMacroGrams = (current_portion_g * currentFood.protein_per_100g) / 100;
    replacementDensityPer100g = targetFood.protein_per_100g;
  } else if (currentFood.macro_type === 'CARBS') {
    targetMacroGrams = (current_portion_g * currentFood.carbs_per_100g) / 100;
    replacementDensityPer100g = targetFood.carbs_per_100g;
  } else if (currentFood.macro_type === 'FATS') {
    targetMacroGrams = (current_portion_g * currentFood.fat_per_100g) / 100;
    replacementDensityPer100g = targetFood.fat_per_100g;
  } else if (currentFood.macro_type === 'MIXED') {
    // Composite dishes carry all macros together: swap calorie for calorie.
    targetMacroGrams = (current_portion_g * currentFood.calories_per_100g) / 100;
    replacementDensityPer100g = targetFood.calories_per_100g;
  }

  const calculatedGrams = Math.round(targetMacroGrams * (100 / replacementDensityPer100g));

  // Potatoes stay for a diabetic in a moderate portion only (the meal plan's own limit).
  const diabeticProfile = clinical_profile.is_diabetic === true || clinical_profile.is_insulin_resistant === true;
  if (diabeticProfile && /POTATO/.test(String(targetFood.code || '')) && calculatedGrams > 200) {
    throw new Error('Clinical Guardrail Violation: a diabetic potato swap above 200 g.');
  }

  let clinicalNote = null;
  if (clinical_profile.is_bariatric && calculatedGrams > 150) {
    clinicalNote = `تنبيه تكميم المعدة: وزن البديل (${calculatedGrams}g) يتجاوز سعة الوجبة (150g). يُنصح بتقسيم الوجبة على دفعتين.`;
  }

  const resultMacros = {
    protein_g: Math.round(((calculatedGrams * targetFood.protein_per_100g) / 100) * 10) / 10,
    carbs_g: Math.round(((calculatedGrams * targetFood.carbs_per_100g) / 100) * 10) / 10,
    fat_g: Math.round(((calculatedGrams * targetFood.fat_per_100g) / 100) * 10) / 10,
    calories_kcal: Math.round((calculatedGrams * targetFood.calories_per_100g) / 100)
  };

  return {
    success: true,
    current_food: {
      code: currentFood.code,
      name_ar: currentFood.name_ar,
      taste_profile: currentFood.taste_profile,
      portion_g: current_portion_g
    },
    replacement_food: {
      code: targetFood.code,
      name_ar: targetFood.name_ar,
      taste_profile: targetFood.taste_profile,
      portion_g: calculatedGrams,
      macros: resultMacros
    },
    clinical_note: clinicalNote
  };
}

export function convertGramsToHandPortions(grams, macroType, foodCode = '') {
  const g = Number(grams) || 0;
  const upperType = String(macroType).toUpperCase();
  const upperCode = String(foodCode).toUpperCase();

  if (upperType === 'VEGGIES' || upperType === 'VEGETABLES' || upperCode.includes('VEGG') || upperCode.includes('SALAD') || upperCode.includes('خضار') || upperCode.includes('سلطة')) {
    return {
      hand_unit: 'BOWL',
      portions_count: 1,
      label_ar: 'طبق خضار متوسط',
      label_en: '1 Medium Bowl',
      guide_ar: 'الخضروات الورقية والسوتيه غنية بالألياف والمعادن وقليلة السعرات.'
    };
  }

  if (upperType === 'PROTEIN') {
    if (g <= 45) {
      return {
        hand_unit: 'SLICE',
        portions_count: 1,
        label_ar: 'شريحة خفيفة',
        label_en: '1 Small Slice',
        guide_ar: 'شريحة بروتين صافية خفيفة.'
      };
    }
    // 1 Palm = ~100-120g cooked meat/fish/poultry (~25-30g Protein)
    const palms = Math.round((g / 110) * 10) / 10;
    return {
      hand_unit: 'PALM',
      portions_count: palms,
      label_ar: `${palms} كف اليد (سُمك ومساحة الكف بدون الأصابع)`,
      label_en: `${palms} Palm(s)`,
      guide_ar: 'كف اليد الواحد يعادل حوالي 100-120 جرام مطبوخ (~25-30 جم بروتين صافي).'
    };
  }

  if (upperType === 'CARBS') {
    // 1 Cupped Fist = ~130-150g cooked rice/potato (~35-40g Carbs)
    const fists = Math.round((g / 140) * 10) / 10;
    return {
      hand_unit: 'FIST',
      portions_count: fists,
      label_ar: `${fists} قبضة اليد (حجم قبضة اليد المضمومة)`,
      label_en: `${fists} Fist(s)`,
      guide_ar: 'قبضة اليد الواحدة تعادل حوالي 130-150 جرام أرز أو بطاطس مطبوخة (~35-40 جم كارب).'
    };
  }

  if (upperType === 'FATS') {
    // 1 Thumb Tip = ~10-14g fat (1 tablespoon oil/butter/peanut butter)
    const thumbs = Math.round((g / 12) * 10) / 10;
    return {
      hand_unit: 'THUMB',
      portions_count: thumbs,
      label_ar: `${thumbs} عقلة الإبهام (حجم عقلة الإبهام العلوية)`,
      label_en: `${thumbs} Thumb(s)`,
      guide_ar: 'عقلة الإبهام الواحدة تعادل حوالي 10-12 جرام زيت زيتون أو زبدة (~1 ملعقة طعام).'
    };
  }

  return {
    hand_unit: 'PORTION',
    portions_count: 1,
    label_ar: `${g} جرام`,
    label_en: `${g}g`,
    guide_ar: 'الميزان الرقمي بالجرام هو الأساس الإلزامي للالتزام (المعايير اليدوية للطوارئ والعزومات فقط)'
  };
}

/**
 * Returns pre-engineered Dining Out & Travel Blueprints.
 */
export function getTravelDiningBlueprints() {
  return [
    {
      id: 'GRILLED_SKEWERS_BLUEPRINT',
      title_ar: 'خطة مطاعم المشويات (Grilled Skewers Blueprint)',
      title_en: 'Grilled Skewers Restaurant Blueprint',
      suitability_ar: 'مطاعم الكباب، المشويات، الكبابجي، والشيش طاووق',
      ordered_items_ar: [
        '2 سيخ شيش طاووق أو كباب لحم مشوي صافي (~200g لحم مشوي).',
        'طبق سلطة خضراء بلدي كبير (طماطم، خيار، جرجير، بقدونس بدون زيوت).',
        'نصف رغيف خبز بلدي أو 4-5 ملاعق طعام أرز مشويات أصفر.'
      ],
      golden_rules_ar: [
        'اطلب اللحم أو الدجاج مشوياً بدون دهن أو لية ضاني زائدة.',
        'استبدل صوص الطحينة الدسم بسلطة خضراء أو سلطة زبادي بالخيار.'
      ],
      estimated_macros: {
        calories_kcal: 490,
        protein_g: 46,
        carbs_g: 38,
        fat_g: 14
      }
    },
    {
      id: 'DIET_SHAWARMA_BLUEPRINT',
      title_ar: 'خطة صحن الشاورما الدايت (Diet Shawarma Blueprint)',
      title_en: 'Diet Shawarma Plate Blueprint',
      suitability_ar: 'مطاعم الشاورما السورية والعربية',
      ordered_items_ar: [
        'صحن شاورما دجاج عربي صافي بالوزن (~180g دجاج مقطع).',
        'خبز تورتيلا خفيف واحد أو حبة بطاطس مشوية.',
        'سلطة فتوش أو خضراء بدون الخبز المقلي وبدون دبس رمان محلى.'
      ],
      golden_rules_ar: [
        'اطلب الصحن بدون تومية مايونيز دسمة؛ واطلب صوص زبادي بالثوم والليمون بدلاً منها.',
        'امتنع عن تناول الخبز المقلي المضاف في السلطات.'
      ],
      estimated_macros: {
        calories_kcal: 510,
        protein_g: 48,
        carbs_g: 40,
        fat_g: 16
      }
    },
    {
      id: 'EMERGENCY_SUPERMARKET_BLUEPRINT',
      title_ar: 'خطة سناك السوبر ماركت والسفر الطارئ (Emergency Travel Snack)',
      title_en: 'Emergency Travel & Supermarket Snack',
      suitability_ar: 'أثناء السفر، المطارات، محطات القطار، ومحلات السوبر ماركت',
      ordered_items_ar: [
        'علبة تونة لايت مفتتة بالماء ومصفاة (أو كوب زبادي يوناني 150g عالي البروتين).',
        'كيس رايس كيك صغير (3-4 أقراص) أو ثمرة موز طازجة.',
        'زجاجة ماء معدنية كبيرة (1 لتر) + قهوة سوداء سادة بدون سكر.'
      ],
      golden_rules_ar: [
        'تأكد من اختيار التونة المعبأة في الماء فقط وليس الزيت.',
        'اختر الزبادي اليوناني السادة خالي النكهات المحلاة بالسكر.'
      ],
      estimated_macros: {
        calories_kcal: 275,
        protein_g: 32,
        carbs_g: 28,
        fat_g: 2.5
      }
    }
  ];
}

export const PORTION_DISPLAY_MODES = {
  GRAMS: 'GRAMS',
  HAND_PORTIONS: 'HAND_PORTIONS',
  DUAL: 'DUAL'
};

export const COOKING_STATE_MODES = {
  BOTH: 'BOTH',       // عرض الوزنين معاً (مطبوخ ونيء)
  COOKED: 'COOKED',   // مطبوخ ومجهز فقط
  RAW: 'RAW'          // نيء قبل الطهي فقط
};

/**
 * Enhanced portion visualizer delivering precision scale grams, raw/cooked states, and intuitive hand metrics.
 */
export function formatItemPortionDisplay({
  food_code = '',
  amount_g = 100,
  unit = 'جم',
  macro_type = 'PROTEIN',
  _food_state = 'COOKED'
}, mode = PORTION_DISPLAY_MODES.DUAL, cooking_state_mode = COOKING_STATE_MODES.BOTH) {
  let g = Number(amount_g) || 0;
  const isInputRaw = String(_food_state || '').toUpperCase() === 'RAW';
  const upperCode = String(food_code).toUpperCase();
  const upperType = String(macro_type || '').toUpperCase();

  // 1. Calculate Precision Raw vs Cooked Equivalents based on cooking_state_mode
  let rawCookedNote = '';

  if (['CHICKEN_BREAST', 'SKINLESS_CHICKEN_THIGHS', 'TURKEY', 'CHICKEN', 'دجاج', 'فراخ', 'شاورما'].some(c => upperCode.includes(c))) {
    if (isInputRaw) g = Math.round(g * 0.75);
    const rawG = isInputRaw ? (Number(amount_g) || 0) : Math.round(g / 0.75);
    if (cooking_state_mode === COOKING_STATE_MODES.COOKED) {
      rawCookedNote = `${g} جم مطبوخ`;
    } else if (cooking_state_mode === COOKING_STATE_MODES.RAW) {
      rawCookedNote = `${rawG} جم نيئ قبل الطهي`;
    } else {
      rawCookedNote = `${g} جم مطبوخ (${rawG} جم نيئ)`;
    }
  } else if (['LEAN_GROUND_BEEF', 'LEAN_VEAL_BEEF', 'BEEF', 'لحم', 'كفتة', 'كبدة'].some(c => upperCode.includes(c))) {
    if (isInputRaw) g = Math.round(g * 0.72);
    const rawG = isInputRaw ? (Number(amount_g) || 0) : Math.round(g / 0.72);
    if (cooking_state_mode === COOKING_STATE_MODES.COOKED) {
      rawCookedNote = `${g} جم مطبوخ`;
    } else if (cooking_state_mode === COOKING_STATE_MODES.RAW) {
      rawCookedNote = `${rawG} جم نيئ قبل الطهي`;
    } else {
      rawCookedNote = `${g} جم مطبوخ (${rawG} جم نيئ)`;
    }
  } else if (['COD', 'SHRIMP_GRILLED', 'SALMON', 'FISH', 'سمك', 'بلطي', 'جمبري', 'بوري', 'فيليه'].some(c => upperCode.includes(c))) {
    if (isInputRaw) g = Math.round(g * 0.80);
    const rawG = isInputRaw ? (Number(amount_g) || 0) : Math.round(g / 0.80);
    if (cooking_state_mode === COOKING_STATE_MODES.COOKED) {
      rawCookedNote = `${g} جم مطبوخ`;
    } else if (cooking_state_mode === COOKING_STATE_MODES.RAW) {
      rawCookedNote = `${rawG} جم نيئ قبل الطهي`;
    } else {
      rawCookedNote = `${g} جم مطبوخ (${rawG} جم نيئ)`;
    }
  } else if (['BASMATI_RICE', 'WHITE_RICE', 'EGYPTIAN_RICE', 'BROWN_RICE', 'RICE', 'أرز', 'ارز', 'PASTA', 'SPAGHETTI', 'NOODLES', 'مكرونة', 'سباغيتي'].some(c => upperCode.includes(c))) {
    if (isInputRaw) g = Math.round(g * 2.5);
    const rawG = isInputRaw ? (Number(amount_g) || 0) : Math.round(g / 2.5);
    if (cooking_state_mode === COOKING_STATE_MODES.COOKED) {
      rawCookedNote = `${g} جم مطبوخ`;
    } else if (cooking_state_mode === COOKING_STATE_MODES.RAW) {
      rawCookedNote = `${rawG} جم نيئ جاف`;
    } else {
      rawCookedNote = `${g} جم مطبوخ (${rawG} جم نيئ)`;
    }
  } else if (['ROLLED_OATS', 'OATS', 'شوفان'].some(c => upperCode.includes(c))) {
    const cookedG = Math.round(g * 2.8);
    if (cooking_state_mode === COOKING_STATE_MODES.COOKED) {
      rawCookedNote = `~ ${cookedG} جم بعد الطهي`;
    } else if (cooking_state_mode === COOKING_STATE_MODES.RAW) {
      rawCookedNote = `${g} جم نيئ جاف`;
    } else {
      rawCookedNote = `${g} جم نيئ جاف (~ ${cookedG} جم بعد الطهي)`;
    }
  } else if (['SWEET_POTATO', 'BOILED_POTATOES', 'POTATO', 'بطاطس', 'بطاطا'].some(c => upperCode.includes(c))) {
    if (isInputRaw) g = Math.round(g * 0.95);
    const rawG = isInputRaw ? (Number(amount_g) || 0) : Math.round(g / 0.95);
    if (cooking_state_mode === COOKING_STATE_MODES.COOKED) {
      rawCookedNote = cooking_state_mode === COOKING_STATE_MODES.COOKED ? `${g} جم مشوي/مسلوق` : `${g} جم مشوي/مسلوق (${rawG} جم نيئ)`;
    } else if (cooking_state_mode === COOKING_STATE_MODES.RAW) {
      rawCookedNote = `${rawG} جم نيئ`;
    } else {
      rawCookedNote = cooking_state_mode === COOKING_STATE_MODES.COOKED ? `${g} جم مشوي/مسلوق` : `${g} جم مشوي/مسلوق (${rawG} جم نيئ)`;
    }
  } else if (['LENTILS', 'CHICKPEAS', 'WHITE_BEANS', 'عدس', 'حمص'].some(c => upperCode.includes(c))) {
    if (isInputRaw) g = Math.round(g * 2.2);
    const rawG = isInputRaw ? (Number(amount_g) || 0) : Math.round(g / 2.2);
    if (cooking_state_mode === COOKING_STATE_MODES.COOKED) {
      rawCookedNote = `${g} جم مسلوق`;
    } else if (cooking_state_mode === COOKING_STATE_MODES.RAW) {
      rawCookedNote = `${rawG} جم نيئ جاف`;
    } else {
      rawCookedNote = `${g} جم مسلوق (${rawG} جم نيئ)`;
    }
  } else {
    rawCookedNote = `${g} ${unit}`;
  }

  // 2. Calculate Hand Metric Description
  let handDesc = '';
  if (upperCode.includes('CHICKEN') || upperCode.includes('BEEF') || upperCode.includes('FISH') || upperCode.includes('SALMON') || upperCode.includes('SHRIMP') || upperCode.includes('دجاج') || upperCode.includes('لحم') || upperCode.includes('سمك')) {
    if (g <= 45) {
      handDesc = 'شريحة خفيفة';
    } else {
      const palms = Math.round((g / 110) * 10) / 10;
      handDesc = palms >= 0.8 && palms <= 1.2 ? 'ما يعادل كف اليد كاملاً' : `ما يعادل ${palms} كف اليد`;
    }
  } else if (upperCode.includes('EGG_WHITE')) {
    const count = Math.max(1, Math.round(g / 33));
    handDesc = `ما يعادل بياض ${count} بيضات مسلوقة`;
  } else if (upperCode.includes('WHOLE_EGG')) {
    const count = Math.max(1, Math.round(g / 50));
    handDesc = `ما يعادل ${count} حبات بيض كامل`;
  } else if (upperCode.includes('COTTAGE_CHEESE')) {
    const spoons = Math.max(1, Math.round(g / 40));
    handDesc = `ما يعادل ${spoons} ملاعق طعام كبيرة هرمية`;
  } else if (upperCode.includes('GREEK_YOGURT')) {
    handDesc = 'ما يعادل علبة زبادي قياسية';
  } else if (upperCode.includes('TURKEY')) {
    const slices = Math.max(1, Math.round(g / 30));
    handDesc = `ما يعادل ${slices} شرائح رومي مدخن`;
  } else if (upperCode.includes('FAVA_BEANS')) {
    const spoons = Math.max(1, Math.round(g / 30));
    handDesc = `ما يعادل ${spoons} ملاعق طعام فول`;
  } else if (upperCode.includes('RICE') || upperCode.includes('PASTA')) {
    const spoons = Math.max(1, Math.round(g / 30));
    handDesc = `ما يعادل قبضة يد مغلقة أو ${spoons} ملاعق طعام ممسوحة`;
  } else if (upperCode.includes('POTATO')) {
    handDesc = 'ما يعادل حبة متوسطة بحجم قبضة اليد';
  } else if (upperCode.includes('BALADI_BREAD')) {
    const loaves = Math.round((g / 100) * 10) / 10;
    handDesc = loaves === 1 ? 'ما يعادل رغيف بلدي كامل' : `ما يعادل ${loaves} رغيف بلدي`;
  } else if (upperCode.includes('TOAST')) {
    const slices = Math.max(1, Math.round(g / 35));
    handDesc = `ما يعادل ${slices} شريحة توست أسمر`;
  } else if (upperCode.includes('POPCORN')) {
    const cups = Math.max(1, Math.round(g / 8));
    handDesc = `ما يعادل ${cups} أكواب فشار منفوخ (شبع حجمي هائل)`;
  } else if (upperCode.includes('TERMIS')) {
    const cups = Math.round((g / 100) * 10) / 10;
    handDesc = `ما يعادل ${cups} كوب ترمس مسلوق بالليمون والكمون (~16 جم بروتين)`;
  } else if (upperCode.includes('HALABESSA')) {
    handDesc = 'ما يعادل كوب حمص شام بالمرقة والليمون';
  } else if (upperCode.includes('DARK_CHOCOLATE')) {
    const pieces = Math.max(1, Math.round(g / 10));
    handDesc = `ما يعادل ${pieces} مكعبات شوكولاتة داكنة 85%`;
  } else if (upperCode.includes('RICE_CAKES')) {
    const cakes = Math.max(1, Math.round(g / 9));
    handDesc = `ما يعادل ${cakes} أقراص رايس كيك`;
  } else if (upperCode.includes('OATS')) {
    const spoons = Math.max(1, Math.round(g / 10));
    handDesc = `ما يعادل ${spoons} ملاعق طعام ممسوحة`;
  } else if (upperCode.includes('OLIVE_OIL')) {
    handDesc = 'ما يعادل عقلة الإبهام أو ملعقة طعام واحدة';
  } else if (upperCode.includes('ALMONDS')) {
    const count = Math.max(1, Math.round(g * 0.8));
    handDesc = `ما يعادل قبضة صغيرة مفرودة (~${count} حبة)`;
  } else if (upperCode.includes('AVOCADO')) {
    handDesc = 'ما يعادل نصف حبة أفوكادو متوسطة';
  } else if (upperCode.includes('VEGG') || upperCode.includes('SALAD') || upperCode.includes('MOLOKHIA') || upperCode.includes('خضار') || upperCode.includes('سلطة') || upperType === 'VEGGIES') {
    handDesc = 'طبق خضار متوسط';
  } else {
    const genericPortion = convertGramsToHandPortions(g, macro_type, food_code);
    handDesc = genericPortion.label_ar;
  }

  // 3. Render according to requested mode
  if (mode === PORTION_DISPLAY_MODES.GRAMS) {
    return {
      mode,
      primary_text: rawCookedNote,
      secondary_text: null,
      raw_cooked_text: rawCookedNote,
      hand_text: handDesc
    };
  }

  if (mode === PORTION_DISPLAY_MODES.HAND_PORTIONS) {
    return {
      mode,
      primary_text: `[ ${handDesc} ]`,
      secondary_text: rawCookedNote,
      raw_cooked_text: rawCookedNote,
      hand_text: handDesc
    };
  }

  // Default DUAL Mode
  return {
    mode: PORTION_DISPLAY_MODES.DUAL,
    primary_text: rawCookedNote,
    secondary_text: `[ ${handDesc} ]`,
    raw_cooked_text: rawCookedNote,
    hand_text: handDesc
  };
}

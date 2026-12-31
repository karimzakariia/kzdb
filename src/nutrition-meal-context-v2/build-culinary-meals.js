// P2-C3: the backend re-export of the frontend food module is deleted; the meal
// generator imports the shared utility directly (same pattern as swapExchangeRules below).
import { isEggText } from "../../frontend/src/utils/eggText.js";
import { getFoodClinicalProperties } from "../../frontend/src/utils/foodSwapEngine.js";
import { CLINICAL_GUIDELINES } from "../config/clinical-guidelines.js";
import { dislikedFoodCodes, applyDislikedNames, expandFoodExclusionCodes } from "../intake-decision-engine/adapters/disliked-foods.js";
import { isEquivalentSwap, sharesSwapFamily, isNoSwapFood, NO_SWAP_NOTE_AR } from "../../frontend/src/utils/swapExchangeRules.js";
import { canonicalMacros } from "../nutrition-food-catalog/canonical-food-table.js";
import { isLevothyroxineMedicationList } from "../execution-engines/drug-interaction-firewall.js";
import { ErgonomicPortionCaps } from "./domain/enums.js";
import { isAllowedForCooking, readCookingAbility, COOKING_SLOT_NOTE_AR } from "./domain/cooking-ability.js";

/**
 * Advanced Contextual Culinary Meal Archetype, Dynamic Fat Offset & Extreme Edge-Case Engine
 * 
 * Supports:
 * 1. Vegan + Soy-Free + Nut-Free (Pea & Rice Protein Isolate, Mixed Legumes, Chia/Hemp Seeds).
 * 2. Gout & High Uric Acid (Purine restriction: Zero Red Meat, Zero Organ Meat, Zero Seafood/Tuna/Lentils).
 * 3. Intermittent Fasting (2 Large Meals with Multi-Component Protein Pairing).
 * 4. Post-Gastric Sleeve Bariatric Pouch (5-6 Mini-Meals, Portion <= 150-180g, High Protein Density).
 * 5. Lactating Mothers (Gluten-Free, Dairy-Free, +450 kcal milk preservation).
 * 6. Shift Workers & Low-Budget Economic Staples (Whole eggs, Cottage cheese, Chicken breast, Potatoes, Baladi bread).
 * 7. Dynamic Fat Offset & Sanity Caps (Deducting olive oil for fatty proteins, capping meats at 200-220g).
 */

export const FoodFatTier = Object.freeze({
  LEAN: "LEAN",       // <= 3g fat / 100g
  MODERATE: "MODERATE", // 4 - 6g fat / 100g
  FATTY: "FATTY",     // >= 7g fat / 100g
});

const FOOD_SWAP_DATABASE_ENTRIES = {
  // --- ANIMAL PROTEIN SOURCES ---
  CHICKEN_BREAST: {
    code: "CHICKEN_BREAST",
    name_ar: "صدور دجاج متبلة مشوية على الجريل",
    name_en: "Grilled Chicken Breast",
    fat_tier: FoodFatTier.LEAN,
    unit_label: "جم وزن مطبوخ (حجم كف اليد)",
    category: "PROTEIN",
    is_gluten_free: true,
    is_dairy_free: true,
    is_fish_free: true,
    is_economic: true,
    is_gout_safe: true,
  },
  LEAN_BEEF: {
    code: "LEAN_BEEF",
    name_ar: "لحم بقري مفروم/ستيك قليل الدسم (95/5)",
    name_en: "Lean Beef (95/5)",
    fat_tier: FoodFatTier.MODERATE,
    unit_label: "جم مطبوخ (حجم كف اليد)",
    category: "PROTEIN",
    is_gluten_free: true,
    is_dairy_free: true,
    is_fish_free: true,
    is_economic: false,
    is_gout_safe: false, // High purine
  },
  TILAPIA_FISH: {
    code: "TILAPIA_FISH",
    name_ar: "سمك فيليه أبيض مشوي (بلطي/قشر بياض)",
    name_en: "Grilled White Fish Fillet",
    fat_tier: FoodFatTier.LEAN,
    unit_label: "جم مطبوخ",
    category: "PROTEIN",
    is_gluten_free: true,
    is_dairy_free: true,
    is_fish: true,
    is_economic: true,
    is_gout_safe: false,
  },
  SALMON_FISH: {
    code: "SALMON_FISH",
    name_ar: "سمك سلمون مشوي غني بالأوميجا 3",
    name_en: "Grilled Atlantic Salmon",
    fat_tier: FoodFatTier.FATTY,
    unit_label: "جم مطبوخ",
    category: "PROTEIN",
    is_gluten_free: true,
    is_dairy_free: true,
    is_fish: true,
    is_economic: false,
    is_gout_safe: false,
  },
  CANNED_TUNA: {
    code: "CANNED_TUNA",
    name_ar: "تونة لايت قطع مصفاة بالليمون والكمون",
    name_en: "Canned Tuna in Water (Drained)",
    fat_tier: FoodFatTier.LEAN,
    unit_label: "جم مصفى (علبة إلى علبة ونصف)",
    category: "PROTEIN",
    is_gluten_free: true,
    is_dairy_free: true,
    is_fish: true,
    is_economic: true,
    is_gout_safe: false, // High purine
  },
  COTTAGE_CHEESE: {
    code: "COTTAGE_CHEESE",
    is_low_lactose: true,
    // P1-B7: was "with Olive Oil" in both names, but the macros are plain cottage
    // (F 2.3, matching the base table 2.27); oil is added separately as an exchange.
    name_ar: "جبن قريش طبيعي",
    name_en: "Natural Cottage Cheese",
    fat_tier: FoodFatTier.LEAN,
    unit_label: "جم (كوب متوسط)",
    category: "PROTEIN",
    is_gluten_free: true,
    is_dairy: true,
    is_fish_free: true,
    is_economic: true,
    is_gout_safe: true,
  },
  EGGS_OMELETTE: {
    code: "EGGS_OMELETTE",
    // P1-B7: was "Boiled / Omelette" (two preparations, one macro set). The macro set
    // (P 10.6, diluted by vegetables) is the omelette preparation; boiled whole egg
    // already exists in the base table as EGG_WHOLE_HARD_BOILED (P 12.58).
    name_ar: "أومليت بيض كامل بالخضار (كامل بدون هدر الصفار)",
    name_en: "Whole Egg Omelette with Vegetables",
    fat_tier: FoodFatTier.FATTY,
    unit_label: "2 إلى 3 بيضات كاملة",
    category: "PROTEIN",
    is_gluten_free: true,
    is_dairy_free: true,
    is_fish_free: true,
    is_economic: true,
    is_gout_safe: true,
  },
  // H8: the boiled-egg top-up serves this code as a real plate item, so it
  // needs a swap-database row of its own — without one, isFoodClinicallySafe
  // refuses it for want of a row and the culinary preflight flags the whole
  // plate as forbidden. Same food as the omelette for safety purposes, with
  // the canonical-table macros (USDA FDC:173424: P 12.58, F 10.61, C 1.12).
  EGG_WHOLE_HARD_BOILED: {
    code: "EGG_WHOLE_HARD_BOILED",
    name_ar: "بيض كامل مسلوق",
    name_en: "Hard-Boiled Whole Egg",
    fat_tier: FoodFatTier.FATTY,
    unit_label: "بيضة كاملة مسلوقة (55 جم)",
    category: "PROTEIN",
    is_gluten_free: true,
    is_dairy_free: true,
    is_fish_free: true,
    is_economic: true,
    is_gout_safe: true,
  },
  // Alt 2 (LO-1): the breakfast protein bridge serves this code as a real
  // plate item, so it needs a swap-database row of its own, for the same
  // reason as the boiled egg above. Two cooked egg whites (66 g): the lean
  // bridge food — 7.1 g protein, no fat, no yolk, so no cholesterol and no
  // whole-egg cap applies. Canonical-table macros (P 10.7, F 0, C 2.35
  // per 100 g; one white is 33 g per the serving quantizer).
  EGG_WHITE_COOKED: {
    code: "EGG_WHITE_COOKED",
    name_ar: "بياض بيض مسلوق",
    name_en: "Boiled Egg White",
    fat_tier: FoodFatTier.LEAN,
    unit_label: "بياض بيضة مسلوقة (33 جم)",
    category: "PROTEIN",
    is_gluten_free: true,
    is_dairy_free: true,
    is_fish_free: true,
    is_economic: true,
    is_gout_safe: true,
  },
  SMOKED_TURKEY: {
    code: "SMOKED_TURKEY",
    name_ar: "شرائح صدور رومي مدخن فاخرة",
    name_en: "Smoked Turkey Breast Slices",
    fat_tier: FoodFatTier.LEAN,
    unit_label: "جم (3-4 شرائح)",
    category: "PROTEIN",
    is_gluten_free: true,
    is_dairy_free: true,
    is_fish_free: true,
    is_economic: false,
    is_gout_safe: false,
  },
  GREEK_YOGURT: {
    code: "GREEK_YOGURT",
    is_low_lactose: true,
    name_ar: "زبادي يوناني طبيعي عالي البروتين",
    name_en: "Non-fat Greek Yogurt",
    fat_tier: FoodFatTier.LEAN,
    unit_label: "جم (علبة 170 جم)",
    category: "PROTEIN",
    is_gluten_free: true,
    is_dairy: true,
    is_fish_free: true,
    is_economic: false,
    is_gout_safe: true,
  },
  WHEY_PROTEIN: {
    code: "WHEY_PROTEIN",
    is_low_lactose: true,
    name_ar: "سكوب واي بروتين معزول (Whey Isolate)",
    name_en: "Whey Protein Isolate Scoop",
    fat_tier: FoodFatTier.LEAN,
    unit_label: "سكوب (30 جم)",
    category: "PROTEIN",
    is_gluten_free: true,
    is_dairy: true,
    is_fish_free: true,
    is_economic: false,
    is_gout_safe: true,
  },

  // --- VEGAN PLANT-BASED PROTEIN SOURCES (SOY-FREE & NUT-FREE) ---
  PEA_RICE_PROTEIN_POWDER: {
    code: "PEA_RICE_PROTEIN_POWDER",
    name_ar: "سكوب بروتين نباتي معزول من البازلاء والأرز (Plant Protein Isolate)",
    name_en: "Organic Pea & Rice Protein Isolate Scoop",
    fat_tier: FoodFatTier.LEAN,
    unit_label: "1 سكوب (30 جم) مع ماء أو حليب الشوفان",
    category: "PROTEIN",
    is_vegan: true,
    is_gluten_free: true,
    is_dairy_free: true,
    is_soy_free: true,
    is_nut_free: true,
    is_fish_free: true,
    is_economic: false,
    is_gout_safe: true,
  },
  MIXED_LEGUMES_STEW: {
    code: "MIXED_LEGUMES_STEW",
    name_ar: "يخنة البقوليات المشكلة (حمص، عدس بني، فاصوليا حمراء متبلة بالكمون وزيت الزيتون)",
    name_en: "Mixed Legumes Stew (Chickpeas, Brown Lentils, Red Kidney Beans)",
    fat_tier: FoodFatTier.LEAN,
    unit_label: "جم مطبوخ (طبق عميق متبل)",
    category: "PROTEIN",
    is_vegan: true,
    is_gluten_free: true,
    is_dairy_free: true,
    is_soy_free: true,
    is_nut_free: true,
    is_fish_free: true,
    is_economic: true,
    is_gout_safe: false, // High purine
    is_legume: true,
  },

  // --- CARBOHYDRATE SOURCES ---
  BASMATI_RICE: {
    code: "BASMATI_RICE",
    name_ar: "أرز بسمتي أبيض أو حبة طويلة مطبوخ",
    name_en: "Cooked Basmati Rice",
    unit_label: "جم مطبوخ (6-8 ملاعق طعام كبيرة)",
    category: "CARBS",
    meal_suitability: ["LUNCH", "DINNER"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  // Gluten-free, low glycemic savory starch (USDA FoodData Central, quinoa, cooked; the web list's code).
  COOKED_QUINOA: {
    code: "COOKED_QUINOA",
    name_ar: "كينوا مسلوقة",
    name_en: "Cooked Quinoa",
    unit_label: "جم مسلوقة (4-6 ملاعق طعام كبيرة)",
    category: "CARBS",
    meal_suitability: ["BREAKFAST", "LUNCH", "DINNER"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: false,
    is_gout_safe: true,
  },
  ROASTED_POTATOES: {
    code: "ROASTED_POTATOES",
    name_ar: "بطاطس ودجز مشوية بالأعشاب في الإيرفراير",
    name_en: "Air-Fryer Herb Roasted Potatoes",
    unit_label: "جم (ثمرة ونصف متوسطة)",
    category: "CARBS",
    meal_suitability: ["BREAKFAST", "LUNCH", "DINNER"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  SWEET_POTATO: {
    code: "SWEET_POTATO",
    name_ar: "بطاطا حلوة مشوية في الفرن",
    name_en: "Baked Sweet Potato",
    unit_label: "جم (ثمرة متوسطة)",
    category: "CARBS",
    meal_suitability: ["BREAKFAST", "LUNCH", "DINNER", "SNACK"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  WHOLE_WHEAT_PASTA: {
    code: "WHOLE_WHEAT_PASTA",
    name_ar: "مكرونة مسلوقة (قمح كامل)",
    name_en: "Cooked Whole Wheat Pasta",
    unit_label: "جم مطبوخ (5-6 ملاعق طعام)",
    category: "CARBS",
    meal_suitability: ["LUNCH", "DINNER"],
    is_gluten_free: false,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  BALADI_BREAD: {
    code: "BALADI_BREAD",
    name_ar: "خبز بلدي مصري بالردة (قمح كامل)",
    name_en: "Egyptian Baladi Bread",
    unit_label: "رغيف متوسط (85-90 جم)",
    category: "CARBS",
    meal_suitability: ["BREAKFAST", "DINNER", "LUNCH"],
    is_gluten_free: false,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  BROWN_TOAST: {
    code: "BROWN_TOAST",
    name_ar: "توست بني قمح كامل الحبوب",
    name_en: "Whole Grain Brown Toast",
    unit_label: "شرائح توست (3 شرائح = 85 جم)",
    category: "CARBS",
    meal_suitability: ["BREAKFAST", "DINNER"],
    is_gluten_free: false,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  ROLLED_OATS: {
    code: "ROLLED_OATS",
    name_ar: "شوفان كامل الحبة (مطبوخ بالماء أو حليب الشوفان)",
    name_en: "Whole Rolled Oats",
    unit_label: "جم جاف (6-7 ملاعق طعام)",
    category: "CARBS",
    meal_suitability: ["BREAKFAST", "SNACK"],
    is_gluten_free: false,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },

  // --- HEALTHY FATS & FLAVOR ---

  // --- REGIONAL GCC & EGYPT PROTEINS ---
  LABNEH_LIGHT: {
    code: "LABNEH_LIGHT",
    name_ar: "لبنة لايت قليلة الدسم بالزعتر وزيت الزيتون",
    name_en: "Low-Fat Labneh with Thyme",
    fat_tier: FoodFatTier.MODERATE,
    unit_label: "جم (3-4 ملاعق طعام كبيرة)",
    category: "PROTEIN",
    meal_suitability: ["BREAKFAST", "DINNER", "SNACK"],
    is_gluten_free: true,
    is_dairy: true,
    is_fish_free: true,
    is_economic: true,
    is_gout_safe: true,
  },
  HALLOUMI_LIGHT: {
    code: "HALLOUMI_LIGHT",
    name_ar: "جبن حلوم لايت مشوي قليل الدسم والصوديوم",
    name_en: "Grilled Light Halloumi Cheese",
    fat_tier: FoodFatTier.FATTY,
    unit_label: "جم (شريحتان مشويتان)",
    category: "PROTEIN",
    meal_suitability: ["BREAKFAST", "DINNER"],
    is_gluten_free: true,
    is_dairy: true,
    is_fish_free: true,
    is_economic: false,
    is_gout_safe: true,
  },
  LABAN_RAYEB_LOWFAT: {
    code: "LABAN_RAYEB_LOWFAT",
    name_ar: "لبن رائب قليل الدسم (مراعي / نادك / الصافي)",
    name_en: "Low-Fat Laban Rayeb Drink",
    fat_tier: FoodFatTier.LEAN,
    unit_label: "مل (كوب متوسط 200 مل)",
    category: "PROTEIN",
    meal_suitability: ["BREAKFAST", "DINNER", "SNACK"],
    is_gluten_free: true,
    is_dairy: true,
    is_fish_free: true,
    is_economic: true,
    is_gout_safe: true,
  },
  HAMOUR_FISH: {
    code: "HAMOUR_FISH",
    name_ar: "سمك هامور خليجي طازج مشوي بالتوابل والليمون",
    name_en: "Fresh Grilled Hamour Fish (Grouper)",
    fat_tier: FoodFatTier.LEAN,
    unit_label: "جم مطبوخ (قطعة فيليه)",
    category: "PROTEIN",
    meal_suitability: ["LUNCH", "DINNER"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_fish: true,
    is_economic: false,
    is_gout_safe: false,
  },
  KANAAD_KINGFISH: {
    code: "KANAAD_KINGFISH",
    name_ar: "سمك كنعد / شعري خليجي مشوي غني بالأوميجا 3",
    name_en: "Grilled Kingfish (Kanaad / Sherry)",
    fat_tier: FoodFatTier.MODERATE,
    unit_label: "جم مطبوخ (شريحة ستيك كنعد)",
    category: "PROTEIN",
    meal_suitability: ["LUNCH", "DINNER"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_fish: true,
    is_economic: false,
    is_gout_safe: false,
  },
  BOURI_FISH: {
    code: "BOURI_FISH",
    name_ar: "سمك بوري مصري مشوي بالردة والليمون",
    name_en: "Egyptian Grilled Bouri Fish",
    fat_tier: FoodFatTier.MODERATE,
    unit_label: "جم لحم سمك مشوي صافي",
    category: "PROTEIN",
    meal_suitability: ["LUNCH", "DINNER"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_fish: true,
    is_economic: true,
    is_gout_safe: false,
  },
  CAMEL_MEAT_LEAN: {
    code: "CAMEL_MEAT_LEAN",
    name_ar: "لحم حاشي (إبل) هبرة خالي الشحم متبل بالبهارات العربية",
    name_en: "Extra Lean Camel Meat (Hashi)",
    fat_tier: FoodFatTier.LEAN,
    unit_label: "جم مطبوخ (قطع هبرة بدون شحم)",
    category: "PROTEIN",
    meal_suitability: ["LUNCH", "DINNER"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_fish_free: true,
    is_economic: true,
    is_gout_safe: false,
  },
  FOUL_MUDAMMAS: {
    code: "FOUL_MUDAMMAS",
    name_ar: "فول مدمس متبل بالليمون والكمون وزيت الزيتون",
    name_en: "Seasoned Foul Mudammas (Fava Beans)",
    fat_tier: FoodFatTier.LEAN,
    unit_label: "جم مطبوخ (طبق فول متبل)",
    category: "PROTEIN",
    meal_suitability: ["BREAKFAST", "DINNER"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: false,
    is_legume: true,
    is_fava: true,
  },
  LUPINI_BEANS: {
    code: "LUPINI_BEANS",
    name_ar: "ترمس مسلوق بالليمون والكمون (سناك عالي البروتين والألياف)",
    name_en: "Boiled Lupini Beans with Lemon & Cumin",
    fat_tier: FoodFatTier.LEAN,
    unit_label: "جم مسلوق (كوب تسالي بروتيني)",
    category: "PROTEIN",
    meal_suitability: ["SNACK", "BREAKFAST", "DINNER"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: false, // High-purine legume, unsafe in gout
    is_legume: true,
  },
  SHAKSHOUKA_EGGS: {
    code: "SHAKSHOUKA_EGGS",
    name_ar: "بيض شكشوكة بالخضار والطماطم وزيت الزيتون",
    name_en: "Traditional Arabic Shakshouka Eggs",
    fat_tier: FoodFatTier.FATTY,
    unit_label: "طبق شكشوكة (2-3 بيضات بالخضار)",
    category: "PROTEIN",
    meal_suitability: ["BREAKFAST", "DINNER"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_fish_free: true,
    is_economic: true,
    is_gout_safe: true,
  },

  // --- REGIONAL GCC & EGYPT CARBS ---
  TAMEES_BREAD_WHOLEWHEAT: {
    code: "TAMEES_BREAD_WHOLEWHEAT",
    name_ar: "خبز تميس بر أسمر بالنخالة (مخبوز حجري)",
    name_en: "Whole Wheat Tamees Bread",
    unit_label: "جم (ربع إلى نصف رغيف تميس بر)",
    category: "CARBS",
    meal_suitability: ["BREAKFAST", "DINNER"],
    is_gluten_free: false,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  SAJ_BREAD_WHOLEWHEAT: {
    code: "SAJ_BREAD_WHOLEWHEAT",
    name_ar: "خبز صاج بر / رقاق أسمر خفيف",
    name_en: "Whole Wheat Saj / Markouk Bread",
    unit_label: "جم (رغيف صاج كبير خفيف = 50 جم)",
    category: "CARBS",
    meal_suitability: ["BREAKFAST", "DINNER"],
    is_gluten_free: false,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  EGYPTIAN_RICE: {
    code: "EGYPTIAN_RICE",
    name_ar: "أرز مصري مطبوخ بالشعرية الخفيفة",
    name_en: "Cooked Egyptian Rice",
    unit_label: "جم مطبوخ (6-8 ملاعق كبيرة)",
    category: "CARBS",
    meal_suitability: ["LUNCH", "DINNER"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  KABSA_SPICED_RICE: {
    code: "KABSA_SPICED_RICE",
    name_ar: "أرز بسمتي نثري بنكهة الكبسة/البخاري خفيف الزيت",
    name_en: "Lightly Spiced Kabsa Basmati Rice",
    unit_label: "جم مطبوخ (6-8 ملاعق طعام كبيرة)",
    category: "CARBS",
    meal_suitability: ["LUNCH", "DINNER"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  DATES_KHALAS: {
    code: "DATES_KHALAS",
    name_ar: "تمر خلاص / سكري / عجوة فاخر (طاقة طبيعية قبل التمرين)",
    name_en: "Saudi Dates (Khalas / Sukkari / Ajwa)",
    unit_label: "حبات تمر (الحبة ~7-8 جم = 20-22 سعرة)",
    category: "CARBS",
    meal_suitability: ["SNACK", "BREAKFAST"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },


  // --- FRUITS & PRE-WORKOUT SNACKS ---
  BANANA_FRESH: {
    code: "BANANA_FRESH",
    name_ar: "موز طازج (طاقة سريعة قبل التمرين)",
    name_en: "Fresh Banana",
    unit_label: "حبة موز متوسطة (~100 جم = 23 جم كارب)",
    category: "CARBS",
    meal_suitability: ["SNACK", "BREAKFAST"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  APPLE_FRESH: {
    code: "APPLE_FRESH",
    name_ar: "تفاح أحمر / أخضر طازج غني بألياف البكتين للشبع",
    name_en: "Fresh Crisp Apple",
    unit_label: "ثمرة تفاح متوسطة (~140 جم = 19 جم كارب)",
    category: "CARBS",
    meal_suitability: ["SNACK", "BREAKFAST"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  STRAWBERRY_FRESH: {
    code: "STRAWBERRY_FRESH",
    name_ar: "فراولة / توتيات طازجة (حجم شبع ضخم وأقل سعرات)",
    name_en: "Fresh Strawberries / Berries",
    unit_label: "جم (طبق فراولة كبير 200 جم = 16 جم كارب، 66 سعرة)",
    category: "CARBS",
    meal_suitability: ["SNACK", "BREAKFAST"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  WATERMELON_FRESH: {
    code: "WATERMELON_FRESH",
    name_ar: "بطيخ صيفي منعش (ترطيب فائق ومؤشر إشباع عالي)",
    name_en: "Fresh Summer Watermelon",
    unit_label: "جم مكعبات بطيخ (شريحة كبيرة 250 جم = 18 جم كارب)",
    category: "CARBS",
    meal_suitability: ["SNACK", "BREAKFAST"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  ORANGE_FRESH: {
    code: "ORANGE_FRESH",
    name_ar: "برتقال / يوسفي طازج غني بفيتامين C والألياف",
    name_en: "Fresh Orange / Tangerine",
    unit_label: "ثمرة برتقال متوسطة (~150 جم = 18 جم كارب)",
    category: "CARBS",
    meal_suitability: ["SNACK", "BREAKFAST"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },

  // --- VOLUME EATING & HEALTHY CRUNCH SNACKS ---
  AIR_POPPED_POPCORN: {
    code: "AIR_POPPED_POPCORN",
    name_ar: "فشار ذرة محضر بالهواء الساخن / رذاذ زيت خفيف (سناك حجم عملاق)",
    name_en: "Air-Popped Whole Grain Popcorn",
    unit_label: "جم جاف (25 جم حبوب تصنع بولة فشار ضخمة مشبعة = 18 جم كارب، 95 سعرة)",
    category: "CARBS",
    meal_suitability: ["SNACK"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  RICE_CAKES: {
    code: "RICE_CAKES",
    name_ar: "كعك الأرز المقرمش (Rice Cakes / رايس كيك)",
    name_en: "Crispy Rice Cakes",
    unit_label: "أقراص رايس كيك (القرص ~9 جم = 7.5 جم كارب، 35 سعرة)",
    category: "CARBS",
    meal_suitability: ["SNACK", "BREAKFAST"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },

  // --- REGIONAL HEALTHY FATS & COOKING FATS ---
  RAW_TAHINI: {
    code: "RAW_TAHINI",
    is_sesame_free: false,
    name_ar: "طحينة سمسم خام نقية 100% (غنية بالكالسيوم والدهون المفيدة)",
    name_en: "Pure 100% Sesame Tahini",
    unit_label: "ملعقة طعام كبيرة (15 جم = 8 جم دهون صحية)",
    category: "FATS",
    meal_suitability: ["BREAKFAST", "LUNCH", "DINNER"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  FRESH_AVOCADO: {
    code: "FRESH_AVOCADO",
    name_ar: "أفوكادو طازج (دهون أحادية غير مشبعة وألياف ذائبة)",
    name_en: "Fresh Hass Avocado",
    unit_label: "جم (نصف ثمرة أفوكادو متوسطة = 75 جم)",
    category: "FATS",
    meal_suitability: ["BREAKFAST", "DINNER", "SNACK"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: false,
    is_gout_safe: true,
  },
  NATURAL_BUTTER_GHEE: {
    code: "NATURAL_BUTTER_GHEE",
    name_ar: "سمن بلدي فلاحي / زبدة طبيعية نيوزيلندي (بديل دهون الطهي الشرقي)",
    name_en: "Pure Grass-Fed Ghee / Natural Butter",
    unit_label: "ملعقة صغيرة (5-10 جم حسب حصة دهون الوجبة)",
    category: "FATS",
    meal_suitability: ["BREAKFAST", "LUNCH", "DINNER"],
    is_gluten_free: true,
    is_dairy: true,
    is_economic: true,
    is_gout_safe: true,
  },

  DARK_CHOCOLATE_85: {
    code: "DARK_CHOCOLATE_85",
    name_ar: "شوكولاتة داكنة 85% كاكاو (حصة مرونة محسوبة الماكروز)",
    name_en: "85% Dark Chocolate (Flexible IIFYM Slot)",
    unit_label: "مكعبات (25 جم = 9 جم كارب، 11.5 جم دهون، 145 سعرة)",
    category: "FATS",
    meal_suitability: ["SNACK", "DINNER"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: false,
    is_gout_safe: true,
  },
  OLIVE_OIL: {
    code: "OLIVE_OIL",
    name_ar: "زيت زيتون بكر ممتاز للطهي أو تتبيل السلطة",
    name_en: "Extra Virgin Olive Oil",
    unit_label: "ملعقة طعام كبيرة (10-12 جم)",
    category: "FATS",
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  OAT_MILK: {
    code: "OAT_MILK",
    name_ar: "حليب شوفان عضوي غير محلى (خالي من الصويا والمكسرات)",
    name_en: "Unsweetened Oat Milk",
    unit_label: "مل (كوب متوسط)",
    category: "BEVERAGE",
    is_gluten_free: false,
    is_dairy_free: true,
    is_soy_free: true,
    is_nut_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  RICE_MILK: {
    code: "RICE_MILK",
    name_ar: "حليب أرز عضوي غير محلى (خالي من الجلوتين والصويا والمكسرات)",
    name_en: "Unsweetened Rice Milk",
    unit_label: "مل (كوب متوسط)",
    category: "BEVERAGE",
    is_gluten_free: true,
    is_dairy_free: true,
    is_soy_free: true,
    is_nut_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  HEMP_CHIA_SEEDS: {
    code: "HEMP_CHIA_SEEDS",
    name_ar: "بذور الشيا وبذور القنب ودوار الشمس المطحونة",
    name_en: "Chia & Hemp Seed Blend",
    unit_label: "جم (1-2 ملعقة طعام)",
    category: "FATS",
    is_vegan: true,
    is_gluten_free: true,
    is_dairy_free: true,
    is_soy_free: true,
    is_nut_free: true,
    is_economic: false,
    is_gout_safe: true,
  },
  RAW_ALMONDS: {
    code: "RAW_ALMONDS",
    is_nut_free: false,
    name_ar: "لوز نيء أو مكسرات مشكلة غير مملحة",
    name_en: "Raw Unsalted Almonds / Mixed Nuts",
    unit_label: "جم (حوالي 15-20 حبة)",
    category: "FATS",
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: false,
    is_gout_safe: true,
  },
  FREEKEH_COOKED: {
    code: "FREEKEH_COOKED",
    name_ar: "فريك مصري / برغل مسلوق بالبهارات",
    name_en: "Cooked Freekeh / Bulgur",
    unit_label: "جم مطبوخ (5-7 ملاعق طعام)",
    category: "CARBS",
    meal_suitability: ["LUNCH", "DINNER"],
    is_gluten_free: false,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  SKIM_MILK: {
    code: "SKIM_MILK",
    name_ar: "حليب بقري خالي الدسم 0%",
    name_en: "Skimmed Milk (0% Fat)",
    unit_label: "مل (كوب متوسط 200 مل)",
    category: "BEVERAGE",
    meal_suitability: ["BREAKFAST", "SNACK"],
    is_gluten_free: true,
    is_dairy: true,
    is_dairy_free: false,
    is_low_lactose: false,
    is_economic: true,
    is_gout_safe: true,
  },
  LACTOSE_FREE_MILK: {
    code: "LACTOSE_FREE_MILK",
    name_ar: "حليب بقري خالي من اللاكتوز (لايت / قليل الدسم)",
    name_en: "Lactose-Free Milk (Low-Fat / Skim)",
    unit_label: "مل (كوب متوسط 200 مل)",
    category: "BEVERAGE",
    meal_suitability: ["BREAKFAST", "SNACK"],
    is_gluten_free: true,
    is_dairy: true,
    is_dairy_free: false,
    is_low_lactose: true,
    is_economic: true,
    is_gout_safe: true,
  },
  ALMOND_MILK_UNSWEETENED: {
    code: "ALMOND_MILK_UNSWEETENED",
    name_ar: "حليب لوز غير محلى (خالي من السكر واللاكتوز)",
    name_en: "Unsweetened Almond Milk",
    unit_label: "مل (كوب متوسط 200 مل)",
    category: "BEVERAGE",
    meal_suitability: ["BREAKFAST", "SNACK"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_nut_free: false,
    is_economic: false,
    is_gout_safe: true,
  },
  LOW_FAT_MOZZARELLA: {
    code: "LOW_FAT_MOZZARELLA",
    name_ar: "جبن موزاريلا طبيعي قليل الدسم لايت",
    name_en: "Part-Skim Mozzarella Cheese",
    fat_tier: FoodFatTier.FATTY,
    unit_label: "جم مبشور",
    category: "PROTEIN",
    meal_suitability: ["BREAKFAST", "DINNER"],
    is_gluten_free: true,
    is_dairy: true,
    is_dairy_free: false,
    is_fish_free: true,
    is_economic: false,
    is_gout_safe: true,
  },
  FRESH_GUAVA: {
    code: "FRESH_GUAVA",
    name_ar: "جوافة طازجة غنية بفيتامين C والألياف",
    name_en: "Fresh Guava",
    unit_label: "ثمرة جوافة متوسطة (~100 جم = 14 جم كارب)",
    category: "CARBS",
    meal_suitability: ["SNACK", "BREAKFAST"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  CHIA_SEEDS: {
    code: "CHIA_SEEDS",
    name_ar: "بذور الشيا الطبيعية الكاملة",
    name_en: "Organic Whole Chia Seeds",
    unit_label: "ملعقة صغيرة إلى ملعقة طعام ممسوحة (5 - 10 جم)",
    category: "FATS",
    meal_suitability: ["BREAKFAST", "SNACK"],
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },

  // --- VEGETABLES & SALADS ---
  MEDITERRANEAN_SALAD: {
    code: "MEDITERRANEAN_SALAD",
    name_ar: "طبق سلطة خضراء طازجة (خيار، طماطم، جرجير، بقدونس، رشة ليمون)",
    name_en: "Fresh Mediterranean Green Salad",
    unit_label: "طبق سلطة متوسط مشكل",
    category: "VEGGIES",
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
  SAUTEED_VEGGIES: {
    code: "SAUTEED_VEGGIES",
    name_ar: "طبق خضار سوتيه/مشوي (كوسة، بروكلي، جزر، فلفل ألوان)",
    name_en: "Sautéed Garden Veggies",
    unit_label: "طبق خضار سوتيه متوسط",
    category: "VEGGIES",
    is_gluten_free: true,
    is_dairy_free: true,
    is_vegan: true,
    is_economic: true,
    is_gout_safe: true,
  },
};
// P2-C2: the macros below are NOT literals. Every culinary entry's protein, carb,
// fat, and energy are filled from the one canonical food table at import time, so a
// fix in the canonical table reaches every meal path. Fiber is deliberately NOT
// filled here: culinary entries never carried fiber, and adding canonical fiber to
// served meals would change solver and preflight fiber math (a separate follow-up).
// An entry with no canonical row fails the import loudly instead of serving stale data.
for (const [code, entry] of Object.entries(FOOD_SWAP_DATABASE_ENTRIES)) {
  const macros = canonicalMacros(code);
  if (!macros || macros.calories_kcal === null) {
    throw new Error("canonical-food-table: no canonical macros for culinary code " + code);
  }
  entry.protein_per_100g = macros.protein_g;
  entry.carb_per_100g = macros.carbohydrate_g;
  entry.fat_per_100g = macros.fat_g;
  entry.kcal_per_100g = macros.calories_kcal;
}

export const FOOD_SWAP_DATABASE = Object.freeze(FOOD_SWAP_DATABASE_ENTRIES);

/**
 * Evaluates whether a food code is clinically safe given the client's allergen, intolerance,
 * and clinical context (gout, legumes allergy, favism, celiac/gluten, dairy, eggs, etc.).
 */
// Foods most clients of the other region do not know or buy. They stay in the swap lists, after the
// local ones, for a client whose country is known (client_country, from the phone number).
const GULF_FOODS = new Set(["HAMOUR_FISH", "KANAAD_KINGFISH", "CAMEL_MEAT_LEAN", "TAMEES_BREAD_WHOLEWHEAT", "SAJ_BREAD_WHOLEWHEAT", "KABSA_SPICED_RICE"]);
const EGYPTIAN_FOODS = new Set(["BOURI_FISH", "BALADI_BREAD", "EGYPTIAN_RICE", "FREEKEH_COOKED"]);
const GULF_COUNTRIES = new Set(["SA", "AE", "KW", "QA", "BH", "OM"]);

/** 1 for a food of the other region than the client's country, else 0 (unknown country: 0). */
export function foreignFoodRank(code, country) {
  if (country === "EG") return GULF_FOODS.has(code) ? 1 : 0;
  if (GULF_COUNTRIES.has(country)) return EGYPTIAN_FOODS.has(code) ? 1 : 0;
  return 0;
}

/** Local foods first, the rest in their order (stable). */
function orderByCountry(swaps, country) {
  if (!country) return swaps;
  return [...swaps].sort((a, b) => foreignFoodRank(a.food_code, country) - foreignFoodRank(b.food_code, country));
}

export function isFoodClinicallySafe(foodCode, allergenContext = {}, mealContext = null) {
  const food = FOOD_SWAP_DATABASE[foodCode];
  if (!food) return false;

  if (allergenContext.isVegan && !food.is_vegan) return false;
  if (allergenContext.isDairyExcluded && food.is_dairy) return false;
  // Lactose intolerance alone keeps the genuinely low-lactose dairy (strained yogurt, quraish,
  // whey isolate, lactose-free milk); a milk allergy takes the full exclusion above.
  if (allergenContext.isLactoseIntolerant && food.is_dairy && !food.is_low_lactose) return false;
  if (allergenContext.cookingAbility && !isAllowedForCooking(foodCode, allergenContext.cookingAbility)) return false;
  // Levothyroxine breakfast lock: the morning dose is taken on an empty
  // stomach and dairy/calcium must stay 4 hours away from it, so a dairy
  // food is refused at breakfast for a client on the drug — and only at
  // breakfast. Without a meal context the old behaviour is kept, so every
  // existing caller that does not name a meal is untouched.
  if (
    allergenContext.isLevothyroxineBreakfastDairyLocked &&
    String(mealContext || "").toUpperCase() === "BREAKFAST" &&
    food.is_dairy
  ) return false;
  if (allergenContext.isEggsExcluded && (foodCode === "EGGS_OMELETTE" || foodCode === "SHAKSHOUKA_EGGS" || foodCode === "EGG_WHOLE_HARD_BOILED" || foodCode === "EGG_WHITE_COOKED")) return false;
  if (allergenContext.isFishExcluded && food.is_fish) return false;
  if (allergenContext.isPoultryExcluded && (foodCode === "CHICKEN_BREAST" || foodCode === "SMOKED_TURKEY")) return false;
  if (allergenContext.isRedMeatExcluded && (foodCode === "LEAN_BEEF" || foodCode === "CAMEL_MEAT_LEAN")) return false;
  if (allergenContext.isGout && !food.is_gout_safe) return false;
  // Diabetes: high glycemic foods are excluded from the generated meals, by the same classification
  // the swap engine enforces (ADA Standards of Care), so the plan and the swaps agree.
  if (allergenContext.isDiabetic && getFoodClinicalProperties(foodCode, food)?.glycemic_index === "HIGH") return false;
  // Post-bariatric dumping syndrome: no concentrated sugars in the generated meals.
  if (allergenContext.isDumpingSyndrome && (food.is_simple_sugar === true || foodCode.startsWith("DATES_"))) return false;
  if (allergenContext.isLegumesExcluded && food.is_legume) return false;
  if (allergenContext.isFavism && (food.is_fava || food.is_legume || foodCode === "FOUL_MUDAMMAS")) return false;
  if (allergenContext.isGlutenExcluded && !food.is_gluten_free) return false;
  // Nuts, soy and sesame: a food is excluded when it is known to contain the allergen - flagged
  // false, or named for it. The previous rule excluded every food not explicitly certified free,
  // and only five of the fifty-nine foods here carry that certificate, so an allergic client lost
  // bread, rice and chicken alike and every swap list came back empty.
  if (allergenContext.isSoyExcluded && (food.is_soy_free === false || /SOY|TOFU|EDAMAME/.test(foodCode))) return false;
  if (allergenContext.isNutsExcluded && (food.is_nut_free === false || /PEANUT|ALMOND|WALNUT|CASHEW|PISTACHIO|HAZELNUT|NUT_BUTTER|MIXED_NUTS/.test(foodCode))) return false;
  if (allergenContext.isSesameExcluded && (food.is_sesame_free === false || /SESAME|TAHINI|CHIA|FLAX|SEEDS/.test(foodCode))) return false;
  if (allergenContext.isBerriesExcluded && /STRAWBERR|BLUEBERR|BERR/.test(foodCode)) return false;
  if (allergenContext.isTropicalExcluded && /MANGO|KIWI|PINEAPPLE|TROPICAL/.test(foodCode)) return false;
  if (allergenContext.isChristianFast) {
    if ((food.is_dairy || /CHICKEN|BEEF|VEAL|TURKEY|LAMB|CAMEL|LIVER|EGG|CHEESE|YOGURT|MILK|LABNEH|HALLOUMI|LABAN|WHEY|CASEIN|BUTTER|GHEE/.test(foodCode)) && !/PEANUT|ALMOND|COCONUT|SOY|TAHINI/.test(foodCode)) return false;
    if (String(allergenContext.fastingDiet || "").toUpperCase() === "STRICT_VEGAN" && (food.is_fish || /FISH|TUNA|SALMON|SHRIMP|TILAPIA|BOURI|HAMOUR|KANAAD|SEAFOOD/.test(foodCode))) return false;
  }
  // Foods the client said they do not like leave the meals and swaps like a restriction does
  // (enforceClinicalSafety labels that replacement as a preference, not a clinical one).
  if (allergenContext.dislikedFoodCodes?.has(foodCode)) return false;

  return true;
}

/**
 * Generates equivalent smart swaps for a given food item with Dynamic Fat Offset
 * and strict allergen, budget, and disease filtering.
 */
export function generateSmartSwaps(category, baseGrams, baseFoodCode, mealContext = "LUNCH", mealOliveOilGrams = 10, allergenContext = {}) {
  const baseFood = FOOD_SWAP_DATABASE[baseFoodCode];
  if (!baseFood || isNoSwapFood(baseFoodCode)) return [];
  // Only a food eaten the same way with close energy and fat, after the oil the swap tells the
  // client to leave out (swapExchangeRules).
  const baseKcal = (baseGrams / 100) * ((baseFood.protein_per_100g || 0) * 4 + (baseFood.carb_per_100g || 0) * 4 + (baseFood.fat_per_100g || 0) * 9);
  const baseFat = (baseGrams / 100) * (baseFood.fat_per_100g || 0);
  return buildSmartSwapCandidates(category, baseGrams, baseFoodCode, mealContext, mealOliveOilGrams, allergenContext).filter((swap) => {
    const oil = (Number(swap.oil_deduction_g) || 0) - (Number(swap.oil_addition_g) || 0);
    return isEquivalentSwap({
      fromCode: baseFoodCode, toCode: swap.food_code,
      fromKcal: baseKcal, toKcal: swap.calories_kcal - oil * 9, fromFat: baseFat, toFat: swap.fat_g - oil,
    });
  });
}

// USDA FoodData Central medium sizes: baked potato ~173 g, baked sweet potato ~114 g.
const DAIRY_DRINK_BASES = new Set(["GREEK_YOGURT", "LABAN_RAYEB_LOWFAT"]);
const MEDIUM_POTATO_G = 173;
const MEDIUM_SWEET_POTATO_G = 114;
/** Number of medium pieces in a portion, to the nearest half (at least a half). */
const mediumPieces = (grams, mediumG) => Math.max(0.5, Math.round((grams / mediumG) * 2) / 2);

/**
 * Every clinically safe candidate for the meal, matched on the main nutrient only. Clients and
 * coaches see generateSmartSwaps (equivalent swaps only); this full list is the last resort when an
 * unsafe template food must be replaced and no equivalent safe swap exists.
 */
function buildSmartSwapCandidates(category, baseGrams, baseFoodCode, mealContext = "LUNCH", mealOliveOilGrams = 10, allergenContext = {}) {
  const baseFood = FOOD_SWAP_DATABASE[baseFoodCode];
  if (!baseFood) return [];

  const baseProtein = (baseGrams / 100) * (baseFood.protein_per_100g || 0);
  const baseCarbs = (baseGrams / 100) * (baseFood.carb_per_100g || 0);
  const baseFat = (baseGrams / 100) * (baseFood.fat_per_100g || 0);

  const swaps = [];

  if (category === "PROTEIN") {
    let proteinCandidates = [];
    if (mealContext === "BREAKFAST" || mealContext === "DINNER") {
      proteinCandidates = [
        "EGGS_OMELETTE",
        "SHAKSHOUKA_EGGS",
        "LABNEH_LIGHT",
        "COTTAGE_CHEESE",
        "HALLOUMI_LIGHT",
        "FOUL_MUDAMMAS",
        "CANNED_TUNA",
        "SMOKED_TURKEY",
        "CHICKEN_BREAST",
        "LUPINI_BEANS",
        "GREEK_YOGURT",
        "LABAN_RAYEB_LOWFAT",
        "PEA_RICE_PROTEIN_POWDER",
        "MIXED_LEGUMES_STEW",
      ];
      // Meat or fish at dinner is swapped like at lunch (the family rule below keeps each kind
      // with its own).
      if (mealContext === "DINNER") {
        proteinCandidates.push("HAMOUR_FISH", "KANAAD_KINGFISH", "TILAPIA_FISH", "BOURI_FISH", "SALMON_FISH", "CAMEL_MEAT_LEAN", "LEAN_BEEF");
      }
    } else if (mealContext === "LUNCH") {
      proteinCandidates = [
        "CHICKEN_BREAST",
        "HAMOUR_FISH",
        "KANAAD_KINGFISH",
        "TILAPIA_FISH",
        "BOURI_FISH",
        "SALMON_FISH",
        "CAMEL_MEAT_LEAN",
        "LEAN_BEEF",
        "CANNED_TUNA",
      ];
    } else {
      // SNACK. The savory options are here too: a snack of grilled chicken or cottage cheese is a
      // snack, and without them a client whose snack is chicken (no dairy) was offered nothing to
      // swap it with - the only plate of the day with no alternatives at all.
      proteinCandidates = [
        "GREEK_YOGURT",
        "LABAN_RAYEB_LOWFAT",
        "LUPINI_BEANS",
        "WHEY_PROTEIN",
        "PEA_RICE_PROTEIN_POWDER",
        "RAW_ALMONDS",
        "COTTAGE_CHEESE",
        "LABNEH_LIGHT",
        "CANNED_TUNA",
        "SMOKED_TURKEY",
        "CHICKEN_BREAST",
        "FOUL_MUDAMMAS",
        "EGGS_OMELETTE",
      ];
    }

    for (const code of proteinCandidates) {
      if (code === baseFoodCode) continue;
      const candidate = FOOD_SWAP_DATABASE[code];
      if (!candidate || candidate.protein_per_100g <= 0) continue;

      // Clinical Safety & Allergen Filters
      if (!isFoodClinicallySafe(code, allergenContext, mealContext)) continue;
      if (allergenContext.isLowBudget && !candidate.is_economic) continue;

      let equivGrams = Math.round((baseProtein / candidate.protein_per_100g) * 100);
      // Strained yogurt and laban are too dilute / lean to match another food on protein and stay
      // within the energy gap: the portion is pulled to within 20% of the energy, and the swap is
      // offered only if it still carries at least 70% of the protein.
      if (DAIRY_DRINK_BASES.has(baseFoodCode)) {
        const kcalOf = (f) => ((f.protein_per_100g || 0) * 4 + (f.carb_per_100g || 0) * 4 + (f.fat_per_100g || 0) * 9) / 100;
        const baseEnergy = baseGrams * kcalOf(baseFood);
        equivGrams = Math.round(Math.min(Math.max(equivGrams, (0.8 * baseEnergy) / kcalOf(candidate)), (1.2 * baseEnergy) / kcalOf(candidate)));
        if ((equivGrams / 100) * candidate.protein_per_100g < 0.7 * baseProtein) continue;
      }
      const candidateProtein = Math.round((equivGrams / 100) * candidate.protein_per_100g);
      const candidateCarbs = Math.round((equivGrams / 100) * candidate.carb_per_100g);
      const candidateFat = Math.round((equivGrams / 100) * candidate.fat_per_100g);

      // Dynamic Fat Offset Calculation
      const extraFatG = candidateFat - baseFat;
      let fatOffsetInstruction = "";
      let oilDeductionG = 0;

      let oilAdditionG = 0;
      if (extraFatG >= 4) {
        oilDeductionG = Math.min(mealOliveOilGrams, Math.round(extraFatG));
        fatOffsetInstruction = ` (يُخصم ${oilDeductionG} جم من زيت الزيتون في الوجبة لموازنة الدهون والسعرات)`;
      } else if (extraFatG <= -4) {
        // A leaner swap gets the missing fat as olive oil (lean protein + a fat exchange), the way
        // labneh, cottage cheese or tuna are eaten anyway.
        oilAdditionG = Math.min(MAX_SWAP_OIL_ADDITION_G, Math.round(-extraFatG));
        fatOffsetInstruction = ` (زوّد ${oilAdditionG} جم زيت زيتون عليه لتعويض الدهون)`;
      }

      let householdDesc = `${equivGrams} جم`;
      if (code === "EGGS_OMELETTE") {
        const eggCount = Math.round(equivGrams / 55);
        householdDesc = `${eggCount} بيضات كاملة مسلوقة أو أومليت (${equivGrams} جم)`;
      } else if (code === "SHAKSHOUKA_EGGS") {
        householdDesc = `${equivGrams} جم طبق شكشوكة بالبيض والطماطم والخضار`;
      } else if (code === "LABNEH_LIGHT") {
        const spoons = Math.round(equivGrams / 30);
        householdDesc = `${equivGrams} جم (${spoons} ملاعق طعام كبيرة لبنة لايت بالزعتر)`;
      } else if (code === "HALLOUMI_LIGHT") {
        householdDesc = `${equivGrams} جم (شريحتان حلوم لايت مشوي)`;
      } else if (code === "LABAN_RAYEB_LOWFAT") {
        householdDesc = `${equivGrams} مل (كوب ونصف لبن رائب قليل الدسم)`;
      } else if (code === "FOUL_MUDAMMAS") {
        householdDesc = `${equivGrams} جم (طبق فول مدمس متبل بالليمون والكمون)`;
      } else if (code === "LUPINI_BEANS") {
        householdDesc = `${equivGrams} جم (كوب تسالي ترمس مسلوق متبل)`;
      } else if (code === "CANNED_TUNA") {
        const cans = (equivGrams / 120).toFixed(1);
        householdDesc = `${equivGrams} جم مصفى (~${cans} علبة تونة)`;
      } else if (code === "COTTAGE_CHEESE") {
        householdDesc = `${equivGrams} جم (نصف كوب إلى كوب متبل بالزعتر)`;
      } else if (code === "HAMOUR_FISH" || code === "KANAAD_KINGFISH" || code === "TILAPIA_FISH" || code === "BOURI_FISH" || code === "SALMON_FISH") {
        householdDesc = `${equivGrams} جم مشوي بالتوابل والليمون (حجم كف اليد)`;
      } else if (code === "CAMEL_MEAT_LEAN") {
        householdDesc = `${equivGrams} جم لحم حاشي هبرة خالي الشحم مطبوخ`;
      } else if (code === "CHICKEN_BREAST" || code === "LEAN_BEEF") {
        householdDesc = `${equivGrams} جم مطبوخ (حجم كف اليد)`;
      } else if (code === "PEA_RICE_PROTEIN_POWDER" || code === "WHEY_PROTEIN") {
        householdDesc = `${equivGrams} جم (${(equivGrams / 30).toFixed(1)} سكوب)`;
      }

      householdDesc += fatOffsetInstruction;

      swaps.push({
        food_code: candidate.code,
        name_ar: candidate.name_ar,
        name_en: candidate.name_en,
        equivalent_grams: equivGrams,
        household_desc: householdDesc,
        fat_tier: candidate.fat_tier,
        oil_deduction_g: oilDeductionG,
        oil_addition_g: oilAdditionG,
        protein_g: candidateProtein,
        carb_g: candidateCarbs,
        fat_g: candidateFat,
        calories_kcal: Math.round(candidateProtein * 4 + candidateCarbs * 4 + candidateFat * 9),
      });
    }
  } else if (category === "CARBS") {
    let carbCandidates = [];
    if (mealContext === "BREAKFAST") {
      // Breakfast: Breads, Toast, Potatoes, Sweet potato, Oats, Dates (NO Rice / Pasta)
      carbCandidates = [
        "BALADI_BREAD",
        "TAMEES_BREAD_WHOLEWHEAT",
        "SAJ_BREAD_WHOLEWHEAT",
        "BROWN_TOAST",
        "ROASTED_POTATOES",
        "SWEET_POTATO",
        "COOKED_QUINOA",
        "ROLLED_OATS",
        "DATES_KHALAS",
      ];
    } else if (mealContext === "LUNCH") {
      // Lunch: Basmati, Kabsa, Egyptian rice, Potatoes, Sweet potatoes, Pasta (NO Toast/Oats)
      carbCandidates = [
        "BASMATI_RICE",
        "KABSA_SPICED_RICE",
        "EGYPTIAN_RICE",
        "ROASTED_POTATOES",
        "SWEET_POTATO",
        "COOKED_QUINOA",
        "WHOLE_WHEAT_PASTA",
      ];
    } else if (mealContext === "DINNER") {
      // Dinner: Breads, Saj, Tamees, Potatoes, Sweet Potatoes, Toast, Oats
      carbCandidates = [
        "BALADI_BREAD",
        "TAMEES_BREAD_WHOLEWHEAT",
        "SAJ_BREAD_WHOLEWHEAT",
        "BROWN_TOAST",
        "ROASTED_POTATOES",
        "SWEET_POTATO",
        "COOKED_QUINOA",
        "ROLLED_OATS",
      ];
    } else {
      // Snack: Dates, Sweet Potato, Oats, Fruit
      carbCandidates = [
        "DATES_KHALAS",
        "SWEET_POTATO",
        "ROLLED_OATS",
        "BANANA_FRESH",
        "APPLE_FRESH",
        "FRESH_GUAVA",
        "ORANGE_FRESH",
        "STRAWBERRY_FRESH",
        "AIR_POPPED_POPCORN",
        "RICE_CAKES",
      ];
    }

    for (const code of carbCandidates) {
      if (code === baseFoodCode) continue;
      const candidate = FOOD_SWAP_DATABASE[code];
      if (!candidate || candidate.carb_per_100g <= 0) continue;

      // Every clinical filter applies here, not gluten alone.
      if (!isFoodClinicallySafe(code, allergenContext, mealContext)) continue;

      const equivGrams = Math.round((baseCarbs / candidate.carb_per_100g) * 100);
      let householdDesc = `${equivGrams} جم`;

      if (code === "BASMATI_RICE" || code === "KABSA_SPICED_RICE" || code === "EGYPTIAN_RICE") {
        const spoons = Math.round(equivGrams / 25);
        householdDesc = `${equivGrams} جم مطبوخ (${spoons} ملاعق طعام كبيرة)`;
      } else if (code === "BALADI_BREAD") {
        const loaves = (equivGrams / 85).toFixed(1);
        householdDesc = `${equivGrams} جم (~${loaves} رغيف بلدي بالردة)`;
      } else if (code === "TAMEES_BREAD_WHOLEWHEAT") {
        householdDesc = `${equivGrams} جم خبز تميس بر`;
      } else if (code === "SAJ_BREAD_WHOLEWHEAT") {
        const loaves = (equivGrams / 50).toFixed(1);
        householdDesc = `${equivGrams} جم (~${loaves} رغيف صاج بر خفيف)`;
      } else if (code === "BROWN_TOAST") {
        const slices = Math.round(equivGrams / 28);
        householdDesc = `${equivGrams} جم (${slices} شرائح توست بني قمح كامل)`;
      } else if (code === "ROASTED_POTATOES") {
        householdDesc = `${equivGrams} جم (حوالي ${mediumPieces(equivGrams, MEDIUM_POTATO_G)} ثمرة متوسطة مشوية بالأعشاب)`;
      } else if (code === "SWEET_POTATO") {
        householdDesc = `${equivGrams} جم مشوية في الفرن (حوالي ${mediumPieces(equivGrams, MEDIUM_SWEET_POTATO_G)} ثمرة متوسطة)`;
      } else if (code === "ROLLED_OATS") {
        const spoons = Math.round(equivGrams / 10);
        householdDesc = `${equivGrams} جم جاف (${spoons} ملاعق طعام كبيرة)`;
      } else if (code === "DATES_KHALAS") {
        const dateCount = Math.round(equivGrams / 8);
        householdDesc = `${equivGrams} جم (${dateCount} حبات تمر خلاص / سكري)`;
      } else if (code === "COOKED_QUINOA") {
        householdDesc = `${equivGrams} جم كينوا مسلوقة (${Math.round(equivGrams / 25)} ملاعق طعام كبيرة)`;
      } else if (code === "WHOLE_WHEAT_PASTA") {
        const spoons = Math.round(equivGrams / 25);
        householdDesc = `${equivGrams} جم مطبوخة (${spoons} ملاعق طعام)`;
      }

      const candidateProtein = Math.round((equivGrams / 100) * candidate.protein_per_100g);
      const candidateCarbs = Math.round((equivGrams / 100) * candidate.carb_per_100g);
      const candidateFat = Math.round((equivGrams / 100) * candidate.fat_per_100g);

      // A starch that brings its own fat (quinoa, oats) leaves that much of the meal's oil out, like
      // a fattier protein swap does (a starch with fat = a starch + a fat exchange).
      const extraCarbSwapFatG = candidateFat - baseFat;
      const carbOilDeductionG = extraCarbSwapFatG >= 4 ? Math.min(mealOliveOilGrams, Math.round(extraCarbSwapFatG)) : 0;
      if (carbOilDeductionG > 0) {
        householdDesc += ` (يُخصم ${carbOilDeductionG} جم من زيت الزيتون في الوجبة لموازنة الدهون والسعرات)`;
      }

      swaps.push({
        food_code: candidate.code,
        name_ar: candidate.name_ar,
        name_en: candidate.name_en,
        equivalent_grams: equivGrams,
        household_desc: householdDesc,
        oil_deduction_g: carbOilDeductionG,
        protein_g: candidateProtein,
        carb_g: candidateCarbs,
        fat_g: candidateFat,
        calories_kcal: Math.round(candidateProtein * 4 + candidateCarbs * 4 + candidateFat * 9),
      });
    }
  } else if (category === "FATS") {
    // A fat item had no alternatives at all - the one plate a client could never change. It is
    // matched on the fat it carries (16 g of almonds for the 8 g of fat in a spoon of oil), and the
    // same rule as everywhere else decides what the client actually sees: the same family (what you
    // cook in, or what you eat as it is), within a quarter of the energy and 10 g of fat.
    const fatCandidates = [
      "OLIVE_OIL",
      "NATURAL_BUTTER_GHEE",
      "FRESH_AVOCADO",
      "RAW_TAHINI",
      "PEANUT_BUTTER",
      "RAW_ALMONDS",
      "HEMP_CHIA_SEEDS",
      "CHIA_SEEDS",
    ];

    for (const code of fatCandidates) {
      if (code === baseFoodCode) continue;
      const candidate = FOOD_SWAP_DATABASE[code];
      if (!candidate || !(candidate.fat_per_100g > 0) || !(baseFat > 0)) continue;
      if (!isFoodClinicallySafe(code, allergenContext, mealContext)) continue;
      if (allergenContext.isLowBudget && !candidate.is_economic) continue;

      const equivGrams = Math.round((baseFat / candidate.fat_per_100g) * 100);
      // Under 5 g is a smear, not a portion a client can measure.
      if (equivGrams < 5) continue;
      const candidateProtein = Math.round((equivGrams / 100) * (candidate.protein_per_100g || 0));
      const candidateCarbs = Math.round((equivGrams / 100) * (candidate.carb_per_100g || 0));
      const candidateFat = Math.round((equivGrams / 100) * candidate.fat_per_100g);

      const SPOONS = { OLIVE_OIL: "ملعقة كبيرة زيت", NATURAL_BUTTER_GHEE: "ملعقة سمن بلدي", RAW_TAHINI: "ملعقة طحينة", PEANUT_BUTTER: "ملعقة زبدة فول سوداني" };
      const householdDesc = code === "FRESH_AVOCADO"
        ? `${equivGrams} جم (حوالي ${(equivGrams / 150).toFixed(1)} ثمرة أفوكادو)`
        : SPOONS[code]
          ? `${equivGrams} جم (~${Math.max(1, Math.round(equivGrams / 15))} ${SPOONS[code]})`
          : `${equivGrams} جم (حفنة صغيرة)`;

      swaps.push({
        food_code: candidate.code,
        name_ar: candidate.name_ar,
        name_en: candidate.name_en,
        equivalent_grams: equivGrams,
        household_desc: householdDesc,
        fat_tier: candidate.fat_tier,
        oil_deduction_g: 0,
        oil_addition_g: 0,
        protein_g: candidateProtein,
        carb_g: candidateCarbs,
        fat_g: candidateFat,
        calories_kcal: Math.round(candidateProtein * 4 + candidateCarbs * 4 + candidateFat * 9),
      });
    }
  }

  return orderByCountry(swaps, allergenContext.country);
}


export const CULINARY_RECIPES_DATABASE = Object.freeze({
  COTTAGE_CHEESE: {
    title_ar: "موس الجبن القريش الكريمي بالزعتر والبابريكا",
    title_en: "Whipped Savory Cottage Cheese Mousse",
    prep_time_ar: "3 دقائق",
    prep_time_minutes: 3,
    prep_options: [
      {
        id: "WHIPPED_SAVORY_CREAM",
        name_ar: "موس القريش الحادق (Whipped Savory Cream)",
        free_ingredients_ar: "ملعقتان ماء دافئ (أو رشة لبن)، رشة زعتر، كمون، بابريكا، ومكعبات خيار وطماطم",
        technique_ar: "خفق بالشوكة أو الخلاط دقيقة حتى يتحول لموس قشطة ناعم مع الخضار والتوابل وزيت الخطة."
      },
      {
        id: "SWEET_DESSERT_MOUSSE",
        name_ar: "موس التشيز كيك الحلو (Sweet Dessert Mousse)",
        free_ingredients_ar: "ملعقتان ماء دافئ، كيس سكر دايت (ستيفيا)، رشة قرفة أو فانيليا سائلة (أو كاكاو خام)",
        technique_ar: "خفق ناعم جداً بالخلاط؛ يتحول إلى قوام دانيت أو بودينغ شيكولاتة/فانيليا عالي البروتين وخالي من السكر."
      },
      {
        id: "SPICY_COTTAGE_SALAD",
        name_ar: "سلطة قريش جبنة قديمة دايت (Spicy Cottage Salad)",
        free_ingredients_ar: "رشة شطة خفيفة، كمون، طماطم مفرومة، فلفل رومي/حار مقطع ناعم مع قطرات ليمون",
        technique_ar: "هرس بالشوكة مع الخضار؛ يعطي طعم وملمس الجبنة المتبلة دون أملاح زائدة أو دهون."
      }
    ],
    ingredients_breakdown: [
      { name_ar: "جبن قريش طبيعي", portion_desc: "150 جم (أو حسب حصة خطتك)" },
      { name_ar: "زيت زيتون بكر ممتاز", portion_desc: "5-10 جم (حصة دهون الوجبة)" },
      { name_ar: "بهارات وتوابل حرة (Zero-Calorie)", portion_desc: "رشة زعتر بري، بابريكا مدخنة، كمون، فلفل أسود" },
      { name_ar: "خضار طازج", portion_desc: "خيار وطماطم مقطعة مكعبات صغيرة" },
    ],
    cooking_instructions: [
      "ضع الجبن القريش في وعاء عميق مع ملعقتين كبيرتين من الماء الدافئ أو اللبن العادي.",
      "اخفق الجبن بالشوكة أو بالهاند بلندر لمدة دقيقة واحدة حتى يتحول قوامه إلى موس كريمي ناعم تماماً كالقشطة.",
      "أضف الزعتر والبابريكا والكمون، ثم وزّع الخضار المقطع واسكب زيت الزيتون المخصص للوجبة على الوجه.",
    ],
    cooking_tip: "السر في ضرب القريش بالماء الدافئ للتخلص من التكتلات وتحويلها لقوام كريمي غني ومحبب للسان.",
  },
  SHAKSHOUKA_EGGS: {
    title_ar: "شكشوكة البيض العربية بالخضار والكمون",
    title_en: "Traditional Arabic Shakshouka Eggs",
    prep_time_ar: "7 دقائق",
    prep_time_minutes: 7,
    ingredients_breakdown: [
      { name_ar: "بيض كامل طازج", portion_desc: "2 إلى 3 بيضات كاملة (حسب الخطة)" },
      { name_ar: "خضار مقطع ناعم", portion_desc: "طماطم، بصل، فلفل أخضر، بقدونس مفروم" },
      { name_ar: "زيت زيتون للطهي", portion_desc: "مسحة خفيفة (3-5 جم من حصة الوجبة)" },
      { name_ar: "بهارات وتوابل حرة", portion_desc: "كمون، بابريكا، فلفل أسود، ورشة ملح خفيف" },
    ],
    cooking_instructions: [
      "في مقلاة غير لاصقة، شوّح البصل والفلفل مع مسحة زيت الزيتون حتى يذبلا قليلاً.",
      "أضف مكعبات الطماطم والكمون والبابريكا والملح، واتركها تتسبك لمدة دقيقتين على نار متوسطة.",
      "اكسر البيض فوق الخضار، وغطّ المقلاة على نار هادئة لمدة 3-4 دقائق حتى ينضج البيض تماماً.",
    ],
    cooking_tip: "استخدم مقلاة جرانيت أو تيفال غير لاصقة لتسوية الشكشوكة بمسحة زيت واحدة دون أي التصاق.",
  },
  EGGS_OMELETTE: {
    title_ar: "أومليت البيض الذهبي الهش بالأعشاب",
    title_en: "Golden Herb & Veggie Omelette",
    prep_time_ar: "5 دقائق",
    prep_time_minutes: 5,
    prep_options: [
      {
        id: "CREAMY_EGG_SALAD",
        name_ar: "سلطة البيض بالخردل والزبادي (Creamy Egg Salad)",
        free_ingredients_ar: "البيض المسلوق المخصص + ملعقة زبادي عادي + نصف ملعقة مستردة خردل + بابريكا وفلفل أسود",
        technique_ar: "هرس بالشوكة وخلط المكونات، وتؤكل بالملعقة أو تفرد داخل رغيف الخبز البلدي/التوست."
      },
      {
        id: "ONE_PAN_SHAKSHOUKA",
        name_ar: "شكشوكة الطاسة السريعة (One-Pan Shakshouka)",
        free_ingredients_ar: "طماطم مقطعة، فلفل أخضر، بصلة صغيرة، رشة كمون وفلفل أسود، مسحة زيت الخطة",
        technique_ar: "تسبيك الخضار في مقلاة دقيقتين، ثم كسر البيض فوقه وتغطيته على نار هادئة حتى ينضج على البخار."
      },
      {
        id: "FLUFFY_CLOUD_OMELETTE",
        name_ar: "الأومليت الهش المرتفع (Fluffy Cloud Omelette)",
        free_ingredients_ar: "ملعقة ماء بارد، رشة كزبرة يابسة، فلفل أسود، ملح خفيف، ومسحة زيت طهي",
        technique_ar: "خفق البيض مع ملعقة ماء بارد قبل الصب؛ يتبخر الماء أثناء الطهي ليمنح الأومليت حجماً مضاعفاً وقواماً إسفنجياً."
      }
    ],
    ingredients_breakdown: [
      { name_ar: "بيض كامل", portion_desc: "2 إلى 3 بيضات كاملة" },
      { name_ar: "بهارات وتوابل حرة", portion_desc: "فلفل أسود، رشة كزبرة يابسة، كمون، ملح بحري خفيف" },
      { name_ar: "زيت زيتون للطهي", portion_desc: "مسحة طهي خفيفة (2-3 جم)" },
      { name_ar: "خضار ورقي جانبي", portion_desc: "جرجير وطماطم كرزية طازجة" },
    ],
    cooking_instructions: [
      "اخفق البيض جيداً في وعاء مع الفلفل الأسود والكزبرة وملعقة ماء بارد (لزيادة الهشاشة).",
      "سخن المقلاة غير اللاصقة مع مسحة زيت الزيتون على نار متوسطة، ثم اسكب خليط البيض.",
      "اطوِ الأومليت لنصفين عند تماسك القاع، وارفعها مباشرة وقدمها بجانب الجرجير والطماطم.",
    ],
    cooking_tip: "إضافة ملعقة ماء بارد مع خفق البيض يجعل الأومليت هشاً ومنتفخاً دون الحاجة لإضافة حليب أو زبدة زائدة.",
  },
  FOUL_MUDAMMAS: {
    title_ar: "طبق الفول المدمس الإسكندراني المتبل بالليمون والكمون",
    title_en: "Alexandrian Spiced Foul Mudammas",
    prep_time_ar: "4 دقائق",
    prep_time_minutes: 4,
    ingredients_breakdown: [
      { name_ar: "فول مدمس مسلوق", portion_desc: "200-250 جم مدمس ومهروس" },
      { name_ar: "زيت زيتون بكر", portion_desc: "5-10 جم (حصة دهون الوجبة)" },
      { name_ar: "عصير ليمون وتوابل", portion_desc: "عصير نصف ليمونة، كمون مطحون، بابريكا، شطة، رشة ملح" },
      { name_ar: "خضار اختياري", portion_desc: "طماطم وبقدونس مفروم للتزيين" },
    ],
    cooking_instructions: [
      "سخن الفول في وعاء صغير مع ملعقتين ماء دافئ واهرسه بالشوكة حتى تصل للقوام المفضل.",
      "أضف عصير الليمون، الكمون، البابريكا، والملح الخفيف وقلّب جيداً حتى يتشرب النكهة.",
      "اسكب الفول في طبق التقديم وضع زيت الزيتون المخصص للوجبة على الوجه مع رشة بقدونس.",
    ],
    cooking_tip: "إضافة عصير الليمون والكمون في النهاية بعد التسخين يحافظ على نكهة الليمون الطازجة ويساعد في راحة الهضم.",
  },
  LABNEH_LIGHT: {
    title_ar: "طبق اللبنة الشامية اللايت بزيت الزيتون والنعناع",
    title_en: "Levantine Light Labneh with Mint & Olive Oil",
    prep_time_ar: "2 دقيقة",
    prep_time_minutes: 2,
    ingredients_breakdown: [
      { name_ar: "لبنة لايت قليلة الدسم", portion_desc: "150-200 جم (حسب الخطة)" },
      { name_ar: "زيت زيتون بكر ممتاز", portion_desc: "5-10 جم من حصة الوجبة" },
      { name_ar: "توابل حرة", portion_desc: "نعناع مجفف، زعتر شامي، رشة سماق" },
      { name_ar: "خضار طازج", portion_desc: "خيار مقطع شرائح طازجة" },
    ],
    cooking_instructions: [
      "افرد اللبنة اللايت في طبق التقديم بملعقة لعمل تجويف دائري خفيف.",
      "رش النعناع المجفف والزعتر والسماق على سطح اللبنة.",
      "اسكب زيت الزيتون المخصص للوجبة في التجويف وقدمها مع الخيار والخبز المخصص في خطتك.",
    ],
    cooking_tip: "اللبنة اللايت تعطي إحساساً بالانتعاش والشبع وسرعة الامتصاص دون الحاجة لأي طهي على النار.",
  },
  HALLOUMI_LIGHT: {
    title_ar: "شرائح الحلوم اللايت المشوية بالأعشاب والزعتر",
    title_en: "Pan-Seared Light Halloumi with Herbs",
    prep_time_ar: "4 دقائق",
    prep_time_minutes: 4,
    ingredients_breakdown: [
      { name_ar: "جبن حلوم لايت", portion_desc: "80-100 جم شرائح" },
      { name_ar: "أعشاب وتوابل حرة", portion_desc: "زعتر بري، رشة بابريكا، رشة فلفل أسود" },
      { name_ar: "زيت طهي", portion_desc: "مسحة خفيفة من حصة زيت الزيتون (1-2 جم)" },
    ],
    cooking_instructions: [
      "جفف شرائح الحلوم بورق المطبخ لتقليل الرطوبة وضمان التحمير الذهبي المقرمش.",
      "سخن مقلاة غير لاصقة على نار متوسطة مع مسحة زيت زيتون خفيفة جداً.",
      "ضع شرائح الحلوم واشوها لمدة دقيقة ونصف لكل وجه حتى تكتسب لوناً ذهبياً شهياً وقواماً طرياً.",
    ],
    cooking_tip: "لا تترك الحلوم طويلاً على النار حتى لا تفقد طراوتها الداخلية؛ دقيقة ونصف لكل وجه كافية تماماً.",
  },
  CHICKEN_BREAST: {
    title_ar: "صدور دجاج مشوية طرية مقاومة للجفاف",
    title_en: "Juicy Herb & Lemon Grilled Chicken Breast",
    prep_time_ar: "10 دقائق",
    prep_time_minutes: 10,
    prep_options: [
      {
        id: "HOME_PAN_SHAWARMA",
        name_ar: "شاورما الطاسة المنزلية (Home Pan Shawarma)",
        free_ingredients_ar: "خل أبيض، عصير ليمون، بودرة ثوم، بودرة بصل، بابريكا مدخنة، وبهارات شاورما",
        technique_ar: "تقطيع الصدور شرائح رفيعة وتتبيلها بالخل والليمون والتوابل، وتشويحها على مقلاة ساخنة جداً في 4 دقائق."
      },
      {
        id: "GRILLED_CHICKEN_KOFTA",
        name_ar: "كفتة الفراخ المشوية في القلاية/الفرن (Chicken Kofta)",
        free_ingredients_ar: "بقدونس مفروم، بصل مبشور مصفى من الماء، بهارات دجاج، فلفل أسود، ورشة كزبرة",
        technique_ar: "فرم الصدور مع البقدونس والبصل والتوابل، وتشكيلها كأصابع كفتة وشواؤها في الإيرفراير أو الفرن 8 دقائق."
      },
      {
        id: "BUTTERFLY_LEMON_THYME",
        name_ar: "صدور الليمون والزعتر السريعة (Butterfly Cut)",
        free_ingredients_ar: "عصير ليمونة، رشة زعتر بري، فلفل أسود، ورشة ملح خفيف مع مسحة زيت الخطة",
        technique_ar: "شق الصدر عرضياً (فراشة) لتقليل السمك، وشواؤه دقيقتين لكل وجه لحبس السوائل ومنع جفاف النسيج."
      }
    ],
    ingredients_breakdown: [
      { name_ar: "صدور دجاج فيليه", portion_desc: "حسب الجرامات المحددة في خطتك" },
      { name_ar: "تتبيلة خالية من السعرات", portion_desc: "عصير ليمون، ثوم بودرة، بصل بودرة، بابريكا، بهارات فراخ، زعتر، فلفل أسود، رشة كزبرة" },
      { name_ar: "زيت زيتون للتسوية", portion_desc: "5-10 جم من حصة الوجبة للتتبيل" },
    ],
    cooking_instructions: [
      "تبل قطع الدجاج بالتوابل وعصير الليمون ومسحة زيت الزيتون، واضغط عليها لتكون بسماكة متساوية.",
      "سخن الشواية أو المقلاة الجرانيت جيداً قبل وضع الدجاج للحفاظ على السوائل والعصارة بالداخل.",
      "اشوِ الدجاج لمدة 4 دقائق لكل وجه على نار متوسطة إلى عالية، ثم اتركها ترتاح دقيقتين قبل التقطيع.",
    ],
    cooking_tip: "ترك الدجاج يرتاح لمدة دقيقتين بعد الشواء يعيد توزيع العصارة داخل الأنسجة ويمنع جفاف الصدر نهائياً.",
  },
  HAMOUR_FISH: {
    title_ar: "فيليه هامور خليجي مشوي بخلطة الليمون والكمون",
    title_en: "Gulf Grilled Hamour with Lemon-Garlic Glaze",
    prep_time_ar: "8 دقائق",
    prep_time_minutes: 8,
    ingredients_breakdown: [
      { name_ar: "سمك فيليه هامور طازج", portion_desc: "حسب حصة خطتك الموزونة" },
      { name_ar: "بهارات بحرية حرة", portion_desc: "كمون، كزبرة يابسة، لومي مطحون، بابريكا، رشة فلفل أسود" },
      { name_ar: "عصير ليمون وثوم", portion_desc: "عصير ليمونة كاملة مع فص ثوم مهروس" },
      { name_ar: "زيت زيتون للدهن", portion_desc: "حصة زيت الزيتون المخصصة للوجبة" },
    ],
    cooking_instructions: [
      "تبل فيليه الهامور بخليط الليمون والثوم والبهارات البحرية.",
      "ضع السمك على شواية ساخنة مدهونة بمسحة زيت خفيفة أو في القلاية الهوائية على 190°C.",
      "اشوِ لمدة 3-4 دقائق لكل جانب حتى يكتسب لوناً ذهبياً ويتماسك لحم السمك الأبيض الطري.",
    ],
    cooking_tip: "سمك الهامور سريع النضج؛ تجنب الإفراط في الشواء للحفاظ على طراوته وقيمته الغذائية.",
  },
  KANAAD_KINGFISH: {
    title_ar: "ستيك سمك كنعد مشوي ببهارات السمك والكزبرة",
    title_en: "Grilled Kingfish Steak with Fresh Coriander",
    prep_time_ar: "8 دقائق",
    prep_time_minutes: 8,
    ingredients_breakdown: [
      { name_ar: "ستيك كنعد طازج", portion_desc: "شريحة ستيك موزونة حسب الخطة" },
      { name_ar: "توابل بحرية", portion_desc: "كمون، كركم، كزبرة، فلفل أسود، رشة لومي" },
      { name_ar: "ليمون وثوم", portion_desc: "عصير ليمون وثوم بودرة" },
    ],
    cooking_instructions: [
      "تبل شريحة الكنعد بالليمون والبهارات من الجانبين.",
      "اشوِ الكنعد على الجريل أو في الفرن لمدة 4 دقائق لكل جانب حتى ينضج تماماً.",
      "قدمه ساخناً مع الأرز البسمتي والسلطة الخضراء المخصصة في وجبتك.",
    ],
    cooking_tip: "الكنعد غني بالأوميجا 3 الطبيعية، لذا يُفضل شواؤه بدون إضافة دهون زائدة.",
  },
  BOURI_FISH: {
    title_ar: "سمك بوري سنجاري مشوي بالردة والليمون",
    title_en: "Egyptian Bouri Singari with Bran & Lemon",
    prep_time_ar: "12 دقيقة",
    prep_time_minutes: 12,
    ingredients_breakdown: [
      { name_ar: "سمك بوري طازج نظيف", portion_desc: "وزن اللحم الصافي الموزون" },
      { name_ar: "خلطة الخضار والتوابل", portion_desc: "طماطم، فلفل، بصل مفروم، كزبرة خضراء، كمون، ليمون، شطة، ثوم" },
      { name_ar: "ردة ناعمة للشواء", portion_desc: "تغليف خفيف بالردة" },
    ],
    cooking_instructions: [
      "افتح السمك سنجاري واحشُه بخلطة الخضار والتوابل والليمون.",
      "ضع السمك في صينية بالفرن أو اشوِه على صاج ساخن جداً حتى يتحمر وينضج.",
      "اعصر ليموناً طازجاً على الوجه وقدمه مباشرة.",
    ],
    cooking_tip: "شواء البوري بالردة والليمون يمنحه طعماً غنياً دون الحاجة لأي دهون مضافة.",
  },
  TILAPIA_FISH: {
    title_ar: "فيليه بلطي طازج مشوي في القلاية الهوائية",
    title_en: "Air-Fried Crispy Herb Tilapia",
    prep_time_ar: "8 دقائق",
    prep_time_minutes: 8,
    ingredients_breakdown: [
      { name_ar: "فيليه بلطي أبيض", portion_desc: "قطعة فيليه موزونة حسب خطتك" },
      { name_ar: "بهارات تتبيل حرة", portion_desc: "كمون، بابريكا، ثوم بودرة، فلفل أسود، شطة، ليمون" },
      { name_ar: "رذاذ زيت زيتون", portion_desc: "مسحة خفيفة (2-3 جم من حصة الوجبة)" },
    ],
    cooking_instructions: [
      "تبل الفيليه بالليمون والبهارات جيداً من الجانبين.",
      "ضعه في القلاية الهوائية (Airfryer) على حرارة 190°C لمدة 8-10 دقائق.",
      "اقلب الفيليه في منتصف المدة ليصبح مقرمشاً من الخارج وطرياً من الداخل.",
    ],
    cooking_tip: "القلاية الهوائية تمنح السمك قرمشة ممتازة دون أي قلي أو زيوت مهدرجة.",
  },
  SALMON_FISH: {
    title_ar: "سلمون مشوي بالروزماري وقشر الليمون",
    title_en: "Rosemary-Crusted Atlantic Salmon",
    prep_time_ar: "8 دقائق",
    prep_time_minutes: 8,
    ingredients_breakdown: [
      { name_ar: "فيليه سلمون طازج", portion_desc: "قطعة فيليه موزونة حسب الخطة" },
      { name_ar: "أعشاب وتوابل", portion_desc: "روزماري مجفف أو طازج، فلفل أسود، رشة ثوم، بشر ليمون" },
      { name_ar: "عصير ليمون", portion_desc: "عصير نصف ليمونة" },
    ],
    cooking_instructions: [
      "تبل السلمون بالليمون والروزماري وبشر الليمون والفلفل الأسود.",
      "ضع السلمون والجلد لأسفل في مقلاة ساخنة جداً بدون أي زيت (حيث يفرز دهونه الطبيعية).",
      "اطهِ لمدة 3-4 دقائق على جهة الجلد ثم اقلبه دقيقة واحدة فقط.",
    ],
    cooking_tip: "السلمون يحتوي على دهون صحية غنية؛ شوائه على جهة الجلد يمنحه قرمشة طبيعية ونكهة ممتازة.",
  },
  CAMEL_MEAT_LEAN: {
    title_ar: "مكعبات لحم حاشي هبرة مشوحة بالهيل والبهارات العربية",
    title_en: "Seared Lean Hashi Camel Meat",
    prep_time_ar: "12 دقيقة",
    prep_time_minutes: 12,
    ingredients_breakdown: [
      { name_ar: "لحم حاشي هبرة خالي الشحم", portion_desc: "مكعبات صغيرة موزونة حسب خطتك" },
      { name_ar: "بهارات سعودية حرة", portion_desc: "هيل مطحون، قرفة، فلفل أسود، بهارات لحم، بصل وثوم بودرة" },
      { name_ar: "زيت زيتون للتشويح", portion_desc: "5 جم من حصة الوجبة" },
    ],
    cooking_instructions: [
      "تبل مكعبات اللحم بالهيل والبهارات والقليل من الماء والليمون لتطريتها.",
      "في مقلاة ساخنة، شوّح مكعبات اللحم على نار عالية حتى يتغير لونها وتحتفظ بعصارتها.",
      "أضف نصف كوب ماء مغلي وغطّ المقلاة على نار هادئة حتى تنضج تماماً وتصبح طرية.",
    ],
    cooking_tip: "لحم الحاشي من أعلى مصادر البروتين الصافي وأقلها في الدهون؛ تقطيعه مكعبات صغيرة يسرع نضجه.",
  },
  LEAN_BEEF: {
    title_ar: "ستيك لحم بقري بتلو مشوي بالروزماري والثوم",
    title_en: "Rosemary-Seared Lean Beef Steak",
    prep_time_ar: "8 دقائق",
    prep_time_minutes: 8,
    ingredients_breakdown: [
      { name_ar: "ستيك بقري قليل الدسم (95/5)", portion_desc: "شريحة ستيك موزونة حسب الخطة" },
      { name_ar: "توابل الشواء", portion_desc: "فلفل أسود مجروش، روزماري، بودرة ثوم، ملح بحري" },
      { name_ar: "زيت زيتون", portion_desc: "مسحة دهن خفيفة (3 جم)" },
    ],
    cooking_instructions: [
      "جفف شريحة الستيك وتبلها بالفلفل الأسود والروزماري والملح الخفيف.",
      "سخن مقلاة حديد زهر أو شواية جرانيت حتى تصبح ساخنة جداً مع مسحة زيت خفيفة.",
      "اشوِ الستيك لمدة 3-4 دقائق لكل جانب (Medium Well) ثم اتركه يرتاح دقيقتين.",
    ],
    cooking_tip: "عدم تحريك الستيك في الدقيقتين الأوليين يمنحه علامات شواء احترافية ويحبس العصارة بداخله.",
  },
  CANNED_TUNA: {
    title_ar: "سلطة تونة البحر المتوسط بالليمون والكمون والخيار",
    title_en: "Mediterranean Lemon-Cumin Tuna Salad",
    prep_time_ar: "3 دقائق",
    prep_time_minutes: 3,
    ingredients_breakdown: [
      { name_ar: "تونة لايت في الماء", portion_desc: "مصفاة تماماً حسب الجرامات المحددة" },
      { name_ar: "عصير ليمون وتوابل", portion_desc: "عصير ليمونة كاملة، كمون، فلفل أسود، بابريكا، رشة شطة" },
      { name_ar: "خضار طازج مقطع", portion_desc: "خيار، طماطم، بقدونس، فلفل أخضر مقطع ناعم" },
      { name_ar: "زيت زيتون", portion_desc: "حصة زيت الزيتون المخصصة للوجبة" },
    ],
    cooking_instructions: [
      "صفّ التونة تماماً من الماء وافركها بالشوكة في وعاء عميق.",
      "أضف الخضار المقطع، عصير الليمون، الكمون، والبابريكا، وقلّب جيداً.",
      "أضف زيت الزيتون المقترح في خطتك على الوجه وقدمها باردة ومنعشة.",
    ],
    cooking_tip: "عصير الليمون والكمون يزيلان أي زفارة في التونة ويجعلانها سلطة بروتينية مشبعة وفائقة اللذة.",
  },
  ROASTED_POTATOES: {
    title_ar: "بطاطس ودجز مقرمشة بالأعشاب والبابريكا في الإيرفراير",
    title_en: "Crispy Air-Fryer Herb Potato Wedges",
    prep_time_ar: "15 دقيقة",
    prep_time_minutes: 15,
    ingredients_breakdown: [
      { name_ar: "بطاطس طازجة بقشرها", portion_desc: "حسب الجرامات المحددة في خطتك" },
      { name_ar: "بهارات مقرمشة حرة", portion_desc: "بابريكا مدخنة، بودرة ثوم، روزماري، زعتر، فلفل أسود، رشة ملح" },
      { name_ar: "زيت زيتون", portion_desc: "5 جم من حصة زيت الوجبة للتحمير" },
    ],
    cooking_instructions: [
      "قطّع البطاطس إلى أصابع ودجز سميكية واغسلها بماء دافئ وجففها جيداً.",
      "تبل البطاطس بالبابريكا والروزماري والثوم وزيت الزيتون واخلطها حتى تتغلف تماماً.",
      "اخبزها في القلاية الهوائية على حرارة 190°C لمدة 15-18 دقيقة مع رج السلة في المنتصف.",
    ],
    cooking_tip: "تجفيف البطاطس جيداً قبل التتبيل هو السر للحصول على قشرة خارجية مقرمشة وقوام طري من الداخل.",
  },
  SWEET_POTATO: {
    title_ar: "بطاطا حلوة مكرملة مشوية في الفرن بالقرفة",
    title_en: "Cinnamon-Baked Caramelized Sweet Potato",
    prep_time_ar: "20 دقيقة",
    prep_time_minutes: 20,
    ingredients_breakdown: [
      { name_ar: "بطاطا حلوة طازجة", portion_desc: "حسب الجرامات الموزونة في خطتك" },
      { name_ar: "توابل دافئة حرة", portion_desc: "قرفة مطحونة، رشة فانيليا، رشة جوزة الطيب" },
    ],
    cooking_instructions: [
      "اغسل البطاطا وقطّعها شرائح دائرية أو أنصاف.",
      "رش القرفة والفانيليا على الوجه ورتبها في صينية مبطنة بورق زبدة.",
      "اشوِ في الفرن على حرارة 200°C لمدة 18-20 دقيقة حتى تكرمل سكرياتها الطبيعية.",
    ],
    cooking_tip: "البطاطا الحلوة المشوية بالقرفة وجبة طاقة وكارب معقد بطيء الامتصاص وغني بمضادات الأكسدة.",
  },
  KABSA_SPICED_RICE: {
    title_ar: "أرز كبسة نثري خفيف باللومي والهيل والقرفة",
    title_en: "Fragrant Low-Oil Kabsa Basmati Rice",
    prep_time_ar: "15 دقيقة",
    prep_time_minutes: 15,
    ingredients_breakdown: [
      { name_ar: "أرز بسمتي حبة طويلة", portion_desc: "حسب الحصة الموزونة في خطتك" },
      { name_ar: "بهارات كبسة صحيحة", portion_desc: "حبة لومي أسود، عود قرفة، 3 حبات هيل، ورق غار، قرنفل" },
      { name_ar: "ماء مغلي ورشة كركم", portion_desc: "ماء مغلي كافٍ لتسوية الأرز نثرياً" },
      { name_ar: "زيت للطهي", portion_desc: "مسحة زيت خفيفة من حصة الوجبة" },
    ],
    cooking_instructions: [
      "اغسل الأرز وانقعه في ماء دافئ لمدة 10 دقائق ثم صفّه.",
      "في قدر صغير، شوّح البهارات الصحيحة بمسحة زيت خفيفة حتى تفوح رائحتها العطرية.",
      "أضف الأرز والماء المغلي والملح والكركم، واتركه يغلي لدقيقتين ثم هدئ النار تماماً لمدة 12 دقيقة.",
    ],
    cooking_tip: "نقع الأرز البسمتي وطهيه على نار هادئة بالبهارات الصحيحة يجعله نثرياً وخفيفاً دون الحاجة لزيوت زائدة.",
  },
  EGYPTIAN_RICE: {
    title_ar: "أرز مصري مفلفل بالشعرية الخفيفة",
    title_en: "Cooked Egyptian Rice with Golden Vermicelli",
    prep_time_ar: "15 دقيقة",
    prep_time_minutes: 15,
    ingredients_breakdown: [
      { name_ar: "أرز مصري قصير الحبة", portion_desc: "حسب الجرامات الموزونة" },
      { name_ar: "شعرية خفيفة", portion_desc: "ملعقة طعام شعرية محمرة خفيفاً" },
      { name_ar: "ماء مغلي ورشة ملح", portion_desc: "معيار مساوٍ لوزن الأرز" },
      { name_ar: "زيت طهي", portion_desc: "حصة زيت الوجبة" },
    ],
    cooking_instructions: [
      "حمّر الشعرية في المقلاة بمسحة زيت خفيفة حتى تكتسب لوناً ذهبياً.",
      "أضف الأرز المغسول وقلّبه مع الشعرية لدقيقة واحدة ليتغلف بالحرارة.",
      "أضف الماء المغلي والملح، واتركه يتشرب ثم خفف النار تماماً حتى ينضج ويفلفل.",
    ],
    cooking_tip: "تشويح الأرز مع الشعرية قبل إضافة الماء هو سر الفلفلة المثالية دون أن يتعجن.",
  },
  BASMATI_RICE: {
    title_ar: "أرز بسمتي أبيض نثري بالهيل والليمون",
    title_en: "Steamed Cardamom Basmati Rice",
    prep_time_ar: "15 دقيقة",
    prep_time_minutes: 15,
    ingredients_breakdown: [
      { name_ar: "أرز بسمتي أبيض", portion_desc: "الجرامات المحددة في خطتك" },
      { name_ar: "مطيبات حرة", portion_desc: "حبتان هيل، رشة كمون حب، ورقة غار، رشة ملح" },
    ],
    cooking_instructions: [
      "اغسل الأرز وصفّه جيداً.",
      "اغلِ الأرز في ماء وفير مع الهيل وورق الغار والملح كما تسلق المكرونة.",
      "صفّ الأرز بمصفاة بعد 9 دقائق واتركه يتهوى ويتبخر ليكون نثرياً وخفيفاً جداً على المعدة.",
    ],
    cooking_tip: "سلق الأرز البسمتي وتصفيته يقلل من النشا الزائد ويجعله خفيفاً وسهل الهضم لملء الجليكوجين.",
  },
  ROLLED_OATS: {
    title_ar: "بودينغ الشوفان بالقرفة بالماء الساخن (Classic Warm Oats)",
    title_en: "Classic Warm Cinnamon Oatmeal Porridge",
    prep_time_ar: "4 دقائق",
    prep_time_minutes: 4,
    prep_options: [
      {
        id: "CLASSIC_WARM_OATS",
        name_ar: "بودينغ الشوفان بالقرفة بالماء الساخن (Classic Warm Oats)",
        free_ingredients_ar: "ماء مغلي، رشة قرفة مطحونة، رشة فانيليا، سكر ستيفيا دايت، وفاكهة الخطة",
        technique_ar: "طهي الشوفان مع ماء مغلي وقرفة وستيفيا حتى يتشرب ويتضاعف حجمه 3 مرات مع إضافة الفاكهة."
      },
      {
        id: "OVERNIGHT_CHOCOLATE_OATS",
        name_ar: "شوفان الشوكولاتة والزبادي (Overnight Chocolate Oats)",
        free_ingredients_ar: "نصف كوب ماء + علبة زبادي عادي + ملعقة صغيرة كاكاو خام غير محلى + سكر دايت",
        technique_ar: "نقع الشوفان في الماء والزبادي والكاكاو والستيفيا بالثلاجة لساعة؛ يعطي قوام كيك الشوكولاتة الباردة."
      },
      {
        id: "SAVORY_OATS_SOUP",
        name_ar: "شوربة الشوفان المالحة (Savory Oats Soup)",
        free_ingredients_ar: "ماء ساخن، فلفل أسود، كمون مطحون، ورشة بهارات دجاج أو كاري",
        technique_ar: "طهي الشوفان في ماء مع بهارات الدجاج والفلفل الأسود (بديل ساخن للأرز لمن يفضل الإفطار المالح)."
      }
    ],
    ingredients_breakdown: [
      { name_ar: "شوفان كامل الحبة", portion_desc: "حسب الجرامات الجافة في خطتك" },
      { name_ar: "ماء مغلي نقي", portion_desc: "150-200 مل" },
      { name_ar: "توابل حرة", portion_desc: "قرفة مطحونة، رشة فانيليا، سكر ستيفيا دايت خالي السعرات" },
      { name_ar: "إضافات مسموحة", portion_desc: "بذور الشيا أو رشة تفاح/موز مقطع من خطتك" },
    ],
    cooking_instructions: [
      "في وعاء صغير، اخلط الشوفان مع الماء المغلي والقرفة والفانيليا وسكر الستيفيا.",
      "سخن الخليط على نار هادئة لمدة 3 دقائق مع التقليب المستمر حتى يتشرب الماء ويثقل قوامه الكريمي.",
      "اسكب الشوفان في طبق الإفطار وأضف الفاكهة أو المكسرات المحددة في وجبتك.",
    ],
    cooking_tip: "طهي الشوفان بالماء المغلي ورشة القرفة يضاعف حجم الحبوب 3 أضعاف ويعطي شبعاً هائلاً دون الحاجة لألبان مستوردة.",
  },
  DATES_KHALAS: {
    title_ar: "سناك تمر خلاص بذور الشيا والقرفة قبل التمرين",
    title_en: "Energy Date Bites with Chia Seeds & Cinnamon",
    prep_time_ar: "1 دقيقة",
    prep_time_minutes: 1,
    ingredients_breakdown: [
      { name_ar: "تمر خلاص أو سكري", portion_desc: "حسب عدد الحبات الموزونة في خطتك (7-8 جم/حبة)" },
      { name_ar: "بهارات دافئة", portion_desc: "رشة قرفة وبذور شيا خفيفة" },
    ],
    cooking_instructions: [
      "انزع النوى من حبات التمر ورتبها في طبق السناك.",
      "رش القرفة المطحونة وبذور الشيا على حبات التمر.",
      "تناولها قبل تمرينك بـ 30-45 دقيقة مع كوب قهوة سوداء أو ماء لطاقة فورية.",
    ],
    cooking_tip: "التمر يحتوي على جلوكوز وفركتوز طبيعي يمتص بسرعة لملء طاقة العضلات أثناء التمرين القاسي.",
  },
  LUPINI_BEANS: {
    title_ar: "تسالي الترمس المسلوق بالليمون والكمون والشطة",
    title_en: "Spiced Egyptian Lupini Snack",
    prep_time_ar: "1 دقيقة",
    prep_time_minutes: 1,
    ingredients_breakdown: [
      { name_ar: "ترمس حلو مسلوق", portion_desc: "حسب الجرامات المحددة في خطتك" },
      { name_ar: "توابل حرة", portion_desc: "عصير ليمونة كاملة، كمون مطحون، بابريكا، شطة، رشة ملح خفيف" },
    ],
    cooking_instructions: [
      "ضع الترمس المسلوق الجاهز في وعاء التسالي.",
      "اعصر الليمون الطازج وأضف الكمون والشطة والملح الخفيف.",
      "قلّب جيداً وتناوله كسناك عالي البروتين والألياف وقليل السعرات.",
    ],
    cooking_tip: "الترمس من أعظم السناكات البروتينية النباتية؛ غني بالألياف والبروتين ويشبع الشهية فوراً.",
  },
  HIGH_PROTEIN_OAT_PANCAKES: {
    title_ar: "بان كيك الشوفان عالي البروتين بالقرفة والفانيليا",
    title_en: "High-Protein Fluffy Oat Pancakes",
    prep_time_ar: "8 دقائق",
    prep_time_minutes: 8,
    prep_options: [
      {
        id: "CLASSIC_CINNAMON_PANCAKE",
        name_ar: "بان كيك الشوفان الكلاسيكي بالقرفة (Classic Cinnamon)",
        free_ingredients_ar: "رشة قرفة مطحونة، قطرات فانيليا سائلة، كيس ستيفيا، ونصف ملعقة بيكنج بودر",
        technique_ar: "خلط الشوفان المطحون مع بياض البيض وسكر الدايت، والطهي على مقلاة ساخنة مدهونة برذاذ خفيف دقيقة ونصف لكل وجه."
      },
      {
        id: "CHOCOLATE_WHEY_PANCAKE",
        name_ar: "بان كيك الشوكولاتة والواي بروتين (Chocolate Whey Pancake)",
        free_ingredients_ar: "سكوب بروتين شوكولاتة أو ملعقة كاكاو خام، ماء دافئ، رشة بيكنج صودا",
        technique_ar: "خفق المكونات في الخلاط حتى الحصول على مزيج متجانس سميك وصبه على مقلاة تيفال حتى ظهور الفقاعات ثم قلبه."
      }
    ],
    ingredients_breakdown: [
      { name_ar: "شوفان كامل مطحون", portion_desc: "حسب حصة الكارب بالخطة (50-70 جم)" },
      { name_ar: "بياض بيض أو بيض كامل", portion_desc: "3-4 بياض بيض أو بيضتان كاملتان" },
      { name_ar: "مكمل بروتين اختياري", portion_desc: "نصف سكوب إلى سكوب حسب الاحتياج" },
      { name_ar: "منكهات ومحليات حرة", portion_desc: "قرفة، فانيليا، بيكنج بودر، سكر دايت ستيفيا" }
    ],
    cooking_instructions: [
      "في الخلاط الكهربائي، اطحن الشوفان ناعماً ثم أضف بياض البيض ورشة الفانيليا والقرفة والبيكنج بودر وسكر الستيفيا.",
      "اخلط المزيج لمدة 30 ثانية حتى يتكون خليط متجانس متوسط الكثافة.",
      "سخن مقلاة جرانيت أو تيفال غير لاصقة على نار متوسطة مع مسحة زيت خفيفة جداً.",
      "اسكب الخليط لتشكيل أقراص البان كيك، واتركها لمدة دقيقة ونصف حتى تظهر فقاعات على السطح، ثم اقلبها على الوجه الآخر لمدة دقيقة حتى تصبح ذهبية.",
      "قدمها ساخنة وزينها بقطع الفاكهة أو القرفة المحددة في وجبتك."
    ],
    cooking_tip: "إضافة ملعقة صغيرة من البيكنج بودر مع خفق بياض البيض يمنح البان كيك قواماً هشاً ومنتفخاً يشبه البان كيك التقليدي تماماً ولكن بقيمة غذائية رياضية خارقة."
  },
  HEALTHY_BEEF_HAWAWSHI: {
    title_ar: "حواوشي اللحم البقري الدايت بالخبز البلدي على الجريل",
    title_en: "Healthy Grilled Beef Baladi Hawawshi",
    prep_time_ar: "12 دقيقة",
    prep_time_minutes: 12,
    prep_options: [
      {
        id: "GRILLED_STOVE_HAWAWSHI",
        name_ar: "حواوشي الجريل على الطاسة (Stovetop Pan Hawawshi)",
        free_ingredients_ar: "بصل مفروم، فلفل أخضر ورومي مفروم، بهارات حواوشي (كمون، كزبرة، قرفة، جوزة الطيب)، شطة اختيارية",
        technique_ar: "حشو الخبز البلدي بخليط اللحم المفروم النيء والضغط عليه، وتسويته في مقلاة مغطاة ممسوحة برذاذ خفيف 5 دقائق لكل وجه."
      },
      {
        id: "OVEN_CRISP_HAWAWSHI",
        name_ar: "حواوشي الفرن المقرمش (Oven Crisp Hawawshi)",
        free_ingredients_ar: "نفس تتبيلة الخضار والبهارات الحرة مع لفه بورق زبدة",
        technique_ar: "وضعه في فرن ساخن على حرارة 200 درجة لمدة 15 دقيقة حتى يتحمص الخبز ويستوي اللحم من الداخل."
      }
    ],
    ingredients_breakdown: [
      { name_ar: "لحم بقري مفروم قليل الدسم (95/5)", portion_desc: "100-150 جم (حسب حصة البروتين)" },
      { name_ar: "خبز بلدي مصري بالردة", portion_desc: "رغيف بلدي متوسط (حسب حصة الكارب)" },
      { name_ar: "خضار تتبيل مفروم ناعم", portion_desc: "بصل، فلفل أخضر، طماطم صغيرة منزوعة البذر، بقدونس" },
      { name_ar: "توابل حواوشي حرة", portion_desc: "بهار حواوشي، فلفل أسود، كمون، كزبرة جافة، رشة ملح خفيف" }
    ],
    cooking_instructions: [
      "في وعاء، اخلط اللحم المفروم قليل الدسم مع البصل والفلفل المفرومين وتوابل الحواوشي حتى يتجانس الخليط تماماً.",
      "افتح رغيف الخبز البلدي المخصص بالخطة وافرد حشوة اللحم داخله بالتساوي حتى الأطراف.",
      "سخن مقلاة جريل غير لاصقة وادهن الخبز بمسحة خفيفة جداً من زيت الزيتون المخصص لوجبتك.",
      "ضع الرغيف في الطاسة وغطّها على نار هادئة إلى متوسطة لمدة 5-6 دقائق حتى يتحمص القاع ويستوي اللحم.",
      "اقلب الرغيف على الوجه الآخر واضغط عليه برفق، واستمر في الطهي لـ 4 دقائق حتى يكتسب لوناً ذهبياً مقرمشاً وينضج اللحم تماماً."
    ],
    cooking_tip: "فرم البصل والفلفل ناعماً جداً وعصر مائهم الخفيف يضمن نضج اللحم الداخلي وتوزيعه بسلاسة داخل الرغيف مع منح طعم الحواوشي الشرقي الأصلي 100% دون جرام دهون غير محسوب."
  },
});

export function getRecipeDetailsForFood(foodCode) {
  if (!foodCode) return null;
  const upperCode = foodCode.toUpperCase();
  if (CULINARY_RECIPES_DATABASE[upperCode]) {
    return CULINARY_RECIPES_DATABASE[upperCode];
  }
  // Check common aliases (order matters)
  if (upperCode.includes("PANCAKE")) return CULINARY_RECIPES_DATABASE.HIGH_PROTEIN_OAT_PANCAKES;
  if (upperCode.includes("HAWAWSHI")) return CULINARY_RECIPES_DATABASE.HEALTHY_BEEF_HAWAWSHI;
  if (upperCode.includes("SAUTEED") || upperCode.includes("VEGG")) return CULINARY_RECIPES_DATABASE.SAUTEED_VEGGIES;
  if (upperCode.includes("SALAD")) return CULINARY_RECIPES_DATABASE.MEDITERRANEAN_SALAD;
  if (upperCode.includes("COTTAGE") || upperCode.includes("CHEESE")) return CULINARY_RECIPES_DATABASE.COTTAGE_CHEESE;
  if (upperCode.includes("SHAKSHOUKA")) return CULINARY_RECIPES_DATABASE.SHAKSHOUKA_EGGS;
  if (upperCode.includes("EGG") && !upperCode.includes("VEGG")) return CULINARY_RECIPES_DATABASE.EGGS_OMELETTE;
  if (upperCode.includes("FOUL")) return CULINARY_RECIPES_DATABASE.FOUL_MUDAMMAS;
  if (upperCode.includes("LABNEH")) return CULINARY_RECIPES_DATABASE.LABNEH_LIGHT;
  if (upperCode.includes("HALLOUMI")) return CULINARY_RECIPES_DATABASE.HALLOUMI_LIGHT;
  if (upperCode.includes("CHICKEN")) return CULINARY_RECIPES_DATABASE.CHICKEN_BREAST;
  if (upperCode.includes("HAMOUR")) return CULINARY_RECIPES_DATABASE.HAMOUR_FISH;
  if (upperCode.includes("KANAAD")) return CULINARY_RECIPES_DATABASE.KANAAD_KINGFISH;
  if (upperCode.includes("BOURI")) return CULINARY_RECIPES_DATABASE.BOURI_FISH;
  if (upperCode.includes("TILAPIA")) return CULINARY_RECIPES_DATABASE.TILAPIA_FISH;
  if (upperCode.includes("SALMON")) return CULINARY_RECIPES_DATABASE.SALMON_FISH;
  if (upperCode.includes("CAMEL") || upperCode.includes("HASHI")) return CULINARY_RECIPES_DATABASE.CAMEL_MEAT_LEAN;
  if (upperCode.includes("BEEF")) return CULINARY_RECIPES_DATABASE.LEAN_BEEF;
  if (upperCode.includes("TUNA")) return CULINARY_RECIPES_DATABASE.CANNED_TUNA;
  if (upperCode.includes("POTATO") && !upperCode.includes("SWEET")) return CULINARY_RECIPES_DATABASE.ROASTED_POTATOES;
  if (upperCode.includes("SWEET_POTATO")) return CULINARY_RECIPES_DATABASE.SWEET_POTATO;
  if (upperCode.includes("KABSA")) return CULINARY_RECIPES_DATABASE.KABSA_SPICED_RICE;
  if (upperCode.includes("EGYPTIAN_RICE")) return CULINARY_RECIPES_DATABASE.EGYPTIAN_RICE;
  if (upperCode.includes("RICE")) return CULINARY_RECIPES_DATABASE.BASMATI_RICE;
  if (upperCode.includes("OAT")) return CULINARY_RECIPES_DATABASE.ROLLED_OATS;
  if (upperCode.includes("DATE")) return CULINARY_RECIPES_DATABASE.DATES_KHALAS;
  if (upperCode.includes("LUPINI") || upperCode.includes("TERMIS")) return CULINARY_RECIPES_DATABASE.LUPINI_BEANS;

  return null;
}

function formConditionExclusionTokens(medicalConditions) {
  if (!medicalConditions || typeof medicalConditions !== "object" || Array.isArray(medicalConditions)) return [];
  const selected = Array.isArray(medicalConditions.selected) ? medicalConditions.selected.map((s) => String(s).toLowerCase()) : [];
  const tokens = [];
  if (selected.includes("favism_g6pd") || medicalConditions.favism_g6pd === true) tokens.push("FAVISM", "G6PD");
  if (selected.includes("gout") || medicalConditions.gout === true) tokens.push("GOUT");
  return tokens;
}

/**
 * The client's food restrictions as the meal generator filters them (allergies, conditions, diet),
 * from the canonical intake and the raw form answers. Shared by the plan generator and the app's
 * live food swaps, so a swap can never offer what the plan itself would refuse.
 */
export function buildAllergenContext(canonicalIntake = {}, rawIntake = {}) {
  const nutrition = canonicalIntake.nutrition || {};
  const medical = canonicalIntake.medical || {};
  const effectiveRaw = (rawIntake?.answers && typeof rawIntake.answers === 'object')
    ? { ...rawIntake.answers, ...rawIntake }
    : (rawIntake || {});
  const budgetTier = (nutrition.budget || nutrition.budgetTier || "MODERATE").toUpperCase();

  const rawExclusions = [
    ...(nutrition.excludedFoodCodes || []),
    ...(nutrition.excludedFoodsList || []),
    ...(nutrition.excluded_foods || []),
    ...(nutrition.allergies || []),
    ...(nutrition.dislikedFoods || []),
    ...(nutrition.intolerances || []),
    ...(canonicalIntake.medical?.allergies || []),
    ...(canonicalIntake.medical?.conditions || []).map(c => c.conditionCode),
    ...(Array.isArray(effectiveRaw.strict_allergies) ? effectiveRaw.strict_allergies : []),
    ...(Array.isArray(effectiveRaw.allergies_and_dislikes) ? effectiveRaw.allergies_and_dislikes : []),
    ...(Array.isArray(effectiveRaw.nutrition?.strict_allergies) ? effectiveRaw.nutrition.strict_allergies : []),
    ...(Array.isArray(effectiveRaw.nutrition?.allergies) ? effectiveRaw.nutrition.allergies : []),
    ...(Array.isArray(effectiveRaw.nutrition?.excludedFoodsList) ? effectiveRaw.nutrition.excludedFoodsList : []),
    // Intake form conditions that the canonical medical list cannot carry (favism, gout).
    ...formConditionExclusionTokens(effectiveRaw.medical_conditions),
  ];

  const excludedFoods = new Set(
    rawExclusions.map((x) => {
      if (typeof x === "string") return x.toUpperCase();
      if (x && typeof x === "object") return (x.substance || x.code || x.foodCode || x.name || x.conditionCode || "").toUpperCase();
      return "";
    }).filter(Boolean),
  );

  // Clinician exclusions were never read here, so a vegetarian's EXCLUDE list
  // (CHICKEN/POULTRY/FISH/TUNA/BEEF/RED_MEAT) set no family flag and the
  // client-facing meals kept serving chicken — while the pipeline, which does
  // read them, stayed vegetarian. The clinician-sourced design itself is
  // unchanged: only EXCLUDE instructions enter, and only their food names.
  for (const excl of (nutrition.medicalExclusions || [])) {
    const food = typeof excl === "string"
      ? excl
      : (excl && excl.instruction === "EXCLUDE" ? excl.food : null);
    if (food) excludedFoods.add(String(food).toUpperCase());
  }

  // A refusal must be refused under every name the food carries, on this layer
  // too: a culinary code (CHICKEN_BREAST) also excludes its family identities
  // (CHICKEN, POULTRY), which is what the poultry/fish/red-meat flags below
  // derive from. Without this, a client who refuses one named fish could still
  // be offered other fish, and a chicken-refuser's poultry flag stayed off.
  for (const code of [...excludedFoods]) {
    for (const tag of expandFoodExclusionCodes([code])) excludedFoods.add(tag);
  }

  const isGlutenExcluded =
    excludedFoods.has("GLUTEN") ||
    excludedFoods.has("WHEAT") ||
    excludedFoods.has("CELIAC") ||
    excludedFoods.has("BREAD") ||
    excludedFoods.has("BARLEY") ||
    excludedFoods.has("RYE") ||
    excludedFoods.has("GLUTEN_WHEAT") ||
    excludedFoods.has("WHEAT_GLUTEN") ||
    excludedFoods.has("GLUTEN_CELIAC") ||
    excludedFoods.has("CELIAC");

  const isDairyExcluded =
    excludedFoods.has("DAIRY") ||
    excludedFoods.has("MILK") ||
    excludedFoods.has("MILK_ALLERGY") ||
    excludedFoods.has("CHEESE") ||
    excludedFoods.has("YOGURT") ||
    excludedFoods.has("WHEY") ||
    excludedFoods.has("DAIRY_LACTOSE");

  const isLactoseIntolerant = !isDairyExcluded
    && (excludedFoods.has("LACTOSE") || excludedFoods.has("LACTOSE_INTOLERANCE"));

  const isEggsExcluded =
    excludedFoods.has("EGGS") ||
    excludedFoods.has("EGG") ||
    excludedFoods.has("EGG_WHITE") ||
    excludedFoods.has("EGG_WHITES");

  const isFishExcluded =
    excludedFoods.has("FISH") ||
    excludedFoods.has("FISH_SEAFOOD") ||
    excludedFoods.has("SEAFOOD") ||
    excludedFoods.has("TILAPIA") ||
    excludedFoods.has("SALMON") ||
    excludedFoods.has("TUNA") ||
    excludedFoods.has("FISH_SHELLFISH");

  const isPoultryExcluded =
    excludedFoods.has("POULTRY") ||
    excludedFoods.has("CHICKEN") ||
    excludedFoods.has("TURKEY");

  const isRedMeatExcluded =
    excludedFoods.has("BEEF") ||
    excludedFoods.has("RED_MEAT") ||
    excludedFoods.has("MEAT");

  const isMeatExcluded = isPoultryExcluded && isRedMeatExcluded;

  const isVegan =
    nutrition.dietType === "VEGAN" ||
    excludedFoods.has("VEGAN") ||
    (isMeatExcluded && isDairyExcluded && isEggsExcluded && isFishExcluded);

  const isSoyExcluded =
    excludedFoods.has("SOY") ||
    excludedFoods.has("SOYBEAN") ||
    excludedFoods.has("TOFU");

  const isSesameExcluded =
    excludedFoods.has("SESAME_SEEDS") ||
    excludedFoods.has("SESAME") ||
    excludedFoods.has("TAHINI");

  const isNutsExcluded =
    excludedFoods.has("NUTS") ||
    excludedFoods.has("PEANUTS") ||
    excludedFoods.has("TREE_NUTS") ||
    excludedFoods.has("ALMONDS") ||
    excludedFoods.has("PEANUT") ||
    excludedFoods.has("PEANUTS_TREE_NUTS");

  // Declared in the intake under the bariatric block; not part of the canonical contract.
  const isDumpingSyndrome = effectiveRaw?.medical_conditions?.bariatric?.dumping_syndrome === true;
  const rawBariatricSelected = Array.isArray(effectiveRaw?.medical_conditions?.selected)
    ? effectiveRaw.medical_conditions.selected.map((condition) => String(condition).toLowerCase())
    : [];
  const isPostBariatric = rawBariatricSelected.includes("bariatric_surgery")
    || effectiveRaw?.medical_conditions?.bariatric?.is_operated === true
    || (medical.conditions || []).some((condition) => /BARIATRIC/.test(String(condition.conditionCode || "")));
  // The intake asks how much the stomach holds in one sitting, and the answer was never read. The
  // small fixed plates are the early protocol; a client who says he takes more than 200 g is years
  // past that and was being served a third of his day.
  const bariatricCapacity = String(effectiveRaw?.medical_conditions?.bariatric?.meal_capacity_grams || "150_200");
  const needsMiniPlates = isPostBariatric && bariatricCapacity !== "over_200";

  const rawSelected = Array.isArray(effectiveRaw?.medical_conditions?.selected) ? effectiveRaw.medical_conditions.selected : [];
  const isDiabetic =
    rawSelected.some((c) => String(c).toLowerCase() === "diabetes") ||
    effectiveRaw?.medical_conditions?.diabetes?.uses_insulin === true ||
    (medical.conditions || []).some((c) => /DIABET|INSULIN_RESISTANCE/.test(String(c.conditionCode || "")));

  const isGout =
    excludedFoods.has("GOUT") ||
    excludedFoods.has("HIGH_URIC_ACID") ||
    excludedFoods.has("URIC_ACID") ||
    (medical.conditions || []).some(c => (c.conditionCode || "").includes("GOUT") || (c.conditionCode || "").includes("URIC"));

  const isFavism =
    excludedFoods.has("FAVISM") ||
    excludedFoods.has("FAVISM_G6PD") ||
    excludedFoods.has("G6PD") ||
    excludedFoods.has("FAVA") ||
    excludedFoods.has("FAVA_BEANS") ||
    (medical.conditions || []).some(c => {
      const code = (c.conditionCode || "").toUpperCase();
      return code.includes("G6PD") || code.includes("FAVISM");
    });

  const isLegumesExcluded =
    isFavism ||
    isGout ||
    excludedFoods.has("LEGUMES") ||
    excludedFoods.has("LENTILS") ||
    excludedFoods.has("CHICKPEAS") ||
    excludedFoods.has("BEANS") ||
    excludedFoods.has("FAVA_BEANS") ||
    excludedFoods.has("LUPIN") ||
    excludedFoods.has("LUPINI");

  const isLowBudget =
    budgetTier === "LOW" ||
    budgetTier === "ECONOMIC" ||
    budgetTier === "SAVER";

  // Levothyroxine (Euthyrox / Eltroxin) must be kept 4 hours away from dairy
  // and calcium: the morning dose is taken on an empty stomach, so breakfast
  // is inside the isolation window. The lock follows the drug, not the
  // thyroid diagnosis, and it is read from every place the medication can be
  // named: the canonical medical list, the raw meds list, and the raw meds
  // free text.
  const levothyroxineMeds = [
    ...(Array.isArray(medical.medications) ? medical.medications : []),
    ...(Array.isArray(effectiveRaw.medical?.medications) ? effectiveRaw.medical.medications : []),
    ...(Array.isArray(effectiveRaw.current_meds_supplements_list) ? effectiveRaw.current_meds_supplements_list : []),
    ...String(effectiveRaw.current_meds_supplements || "").split(/[,;،\n]+/),
  ];
  const isLevothyroxineBreakfastDairyLocked = isLevothyroxineMedicationList(levothyroxineMeds);

  return {
    excludedFoods,
    isVegan,
    isGlutenExcluded,
    isDairyExcluded,
    isLactoseIntolerant,
    cookingAbility: readCookingAbility(effectiveRaw.food_prep_ability),
    isLevothyroxineBreakfastDairyLocked,
    isEggsExcluded,
    isFishExcluded,
    isPoultryExcluded,
    isRedMeatExcluded,
    isMeatExcluded,
    isSoyExcluded,
    isNutsExcluded,
    isGout,
    isFavism,
    isLegumesExcluded,
    isLowBudget,
    isDumpingSyndrome,
    isPostBariatric,
    needsMiniPlates,
    isDiabetic,
    isSesameExcluded,
    isBerriesExcluded: excludedFoods.has("STRAWBERRIES_BERRIES") || excludedFoods.has("STRAWBERRIES") || excludedFoods.has("BERRIES"),
    isTropicalExcluded: excludedFoods.has("TROPICAL_FRUITS_MANGO") || excludedFoods.has("MANGO") || excludedFoods.has("KIWI") || excludedFoods.has("TROPICAL_FRUITS"),
    // The client's country (EG, SA, AE ...) when known: local foods first in the swap lists.
    country: typeof effectiveRaw.client_country === "string" && effectiveRaw.client_country ? effectiveRaw.client_country.toUpperCase() : null,
    // Food codes of the foods the client does not like (intake form labels mapped in disliked-foods.js).
    dislikedFoodCodes: new Set([
      ...dislikedFoodCodes(nutrition.dislikedFoods),
      ...dislikedFoodCodes(effectiveRaw.disliked_foods),
    ]),
  };
}



// P1-B6: short title phrases for the proteins and carbohydrates the CASE D
// chains actually serve. Anything unmapped falls back to the item's own
// name_ar, so an unmapped food still names itself truthfully.
const TITLE_PROTEIN_SHORT_AR = Object.freeze({
  CHICKEN_BREAST: "صدور دجاج مشوية",
  LEAN_BEEF: "لحم بقري قليل الدسم",
  EGGS_OMELETTE: "بيض",
  CANNED_TUNA: "تونة",
  TILAPIA_FISH: "سمك بلطي مشوي",
  SALMON_FISH: "سمك سلمون مشوي",
  HAMOUR_FISH: "سمك هامور مشوي",
  KANAAD_KINGFISH: "سمك كنعد مشوي",
  BOURI_FISH: "سمك بوري مشوي",
  SMOKED_TURKEY: "ديك رومي مدخن",
  CAMEL_MEAT_LEAN: "لحم جملي قليل الدسم",
  COTTAGE_CHEESE: "جبن قريش",
  GREEK_YOGURT: "زبادي يوناني",
  MIXED_LEGUMES_STEW: "يخنة بقوليات",
});
const TITLE_CARB_SHORT_AR = Object.freeze({
  BALADI_BREAD: "خبز بلدي",
  BASMATI_RICE: "أرز بسمتي",
  ROASTED_POTATOES: "بطاطس مشوية",
  SWEET_POTATO: "بطاطا حلوة مشوية",
});

// A CASE D title names the protein actually on the plate, not the protein
// the branch guessed before it ran. Returns null when no protein item is
// served, so the caller keeps the original title (the P0-A7 fallback and the
// culinary preflight cover that plate separately).
export function titleFromServedItems(mealNum, items = []) {
  if (!Array.isArray(items)) return null;
  const proteins = [];
  const seenProteins = new Set();
  const carbs = [];
  const seenCarbs = new Set();
  let hasVeg = false;
  for (const item of items) {
    const category = String(item?.category || "").toUpperCase();
    if (category === "PROTEIN" && (Number(item.protein_g) || 0) > 0 && !seenProteins.has(item.food_code)) {
      seenProteins.add(item.food_code);
      proteins.push(TITLE_PROTEIN_SHORT_AR[item.food_code] || item.name_ar || item.food_code);
    } else if (category === "CARBS" && !seenCarbs.has(item.food_code)) {
      seenCarbs.add(item.food_code);
      carbs.push(TITLE_CARB_SHORT_AR[item.food_code] || item.name_ar || item.food_code);
    } else if (category === "VEGGIES") {
      hasVeg = true;
    }
  }
  if (proteins.length === 0) return null;
  const sides = [...carbs, ...(hasVeg ? ["سلطة"] : [])].join(" و");
  const proteinPhrase = proteins.join(" و");
  if (mealNum >= 4) return sides ? `سناك ${proteinPhrase} مع ${sides}` : `سناك ${proteinPhrase}`;
  const mealWord = mealNum === 1 ? "الإفطار" : mealNum === 2 ? "الغداء" : mealNum === 3 ? "العشاء" : `الوجبة ${mealNum}`;
  return sides ? `وجبة ${mealWord} (${proteinPhrase} مع ${sides})` : `وجبة ${mealWord} (${proteinPhrase})`;
}

// Pre-launch item 6: a title is written when the plate is assembled, but
// later passes can still change the protein on it — the clinical-safety
// swap (chicken out for a poultry allergy, fish in), the variety swap,
// the protein fallback, the portion split. The variety pass re-titles
// only titles it can prove were derived; a fixed template title naming
// chicken survived a safety swap and the dinner served fish under a
// chicken title. This pass is the invariant, run last wherever meals
// are finalised: a title may only name a protein the meal actually
// serves. A false claim re-derives the title from the served items; a
// plate with no protein food at all falls back to the plain meal name,
// which claims nothing. Titles whose claims all check out — including
// the fixed template titles of Cases A–C — are left byte-for-byte.
const TITLE_PROTEIN_CLAIMS = Object.freeze([
  { phrase: /صدور دجاج|دجاج|فراخ/, codes: ["CHICKEN_BREAST"], itemName: /دجاج|فراخ/ },
  { phrase: /ديك رومي/, codes: ["SMOKED_TURKEY"], itemName: /ديك رومي|تركي/ },
  { phrase: /سمك بلطي|بلطي/, codes: ["TILAPIA_FISH"], itemName: /بلطي/ },
  { phrase: /سمك/, codes: ["TILAPIA_FISH", "SALMON_FISH", "HAMOUR_FISH", "KANAAD_KINGFISH", "BOURI_FISH"], itemName: /سمك/ },
  { phrase: /تونة/, codes: ["CANNED_TUNA"], itemName: /تونة/ },
  { phrase: /لحم جملي/, codes: ["CAMEL_MEAT_LEAN"], itemName: /جملي/ },
  { phrase: /لحم بقري/, codes: ["LEAN_BEEF"], itemName: /بقري/ },
  { phrase: /جبن قريش/, codes: ["COTTAGE_CHEESE"], itemName: /قريش/ },
  { phrase: /زبادي يوناني/, codes: ["GREEK_YOGURT"], itemName: /زبادي يوناني/ },
  { phrase: { test: isEggText }, codes: ["EGGS_OMELETTE", "EGG_WHITE_COOKED", "EGG_WHOLE_HARD_BOILED"], itemName: { test: isEggText } },
  { phrase: /يخنة بقوليات|بقوليات/, codes: ["MIXED_LEGUMES_STEW"], itemName: /بقوليات/ },
]);

export function retitleMealsToServedProtein(meals = []) {
  if (!Array.isArray(meals)) return meals;
  return meals.map((meal) => {
    const title = typeof meal?.recipe_title_ar === "string" ? meal.recipe_title_ar : "";
    if (!title || !Array.isArray(meal?.items)) return meal;
    const served = meal.items;
    const falseClaim = TITLE_PROTEIN_CLAIMS.some((claim) =>
      claim.phrase.test(title)
      && !served.some((item) =>
        claim.codes.includes(item?.food_code)
        || claim.itemName.test(String(item?.name_ar || ""))));
    if (!falseClaim) return meal;
    const derived = titleFromServedItems(meal.meal_number, served);
    if (derived) return { ...meal, recipe_title_ar: derived };
    const mealNum = Number(meal.meal_number) || 0;
    const plain = meal.meal_name_ar
      || (mealNum === 1 ? "وجبة الإفطار" : mealNum === 2 ? "وجبة الغداء" : mealNum === 3 ? "وجبة العشاء" : mealNum >= 4 ? "سناك" : "وجبة");
    return { ...meal, recipe_title_ar: plain };
  });
}

// Ingredient words recipe texts use for each allergen the client may have excluded.
const RECIPE_ALLERGEN_WORDS = Object.freeze({
  dairy: /زبادي|لبنة|لبن(?!ة)|حليب(?! ?(ال)?(شوفان|لوز|أرز|رز|جوز))|جبن|قشطة|كريمة|زبدة(?! (ال)?(فول|لوز|فستق))|yogh?urt|\bmilk\b|cheese|\bbutter\b|labneh/i,
  nuts: /مكسرات|لوز|فول (ال)?سوداني|عين (ال)?جمل|جوز(?!ة)(?! (ال)?هند)|كاجو|فستق|بندق|almond|peanut|walnut|cashew|pistachio|hazelnut/i,
  fish: /سمك|أسماك|تونة|تونا|سلمون|جمبري|fish|tuna|salmon|shrimp/i,
  egg: /بيض(?!اء|ا)|\beggs?\b/i,
});

/** A recipe without the options, ingredients, steps and tips that name an excluded allergen. */
export function recipeForClient(recipe, allergenContext = {}) {
  if (!recipe) return recipe;
  const { isVegan, isDairyExcluded, isLactoseIntolerant, isNutsExcluded, isFishExcluded, isEggsExcluded } = allergenContext;
  const banned = [
    (isDairyExcluded || isLactoseIntolerant || isVegan) && "dairy",
    isNutsExcluded && "nuts",
    (isFishExcluded || isVegan) && "fish",
    (isEggsExcluded || isVegan) && "egg",
  ].filter(Boolean).map((key) => RECIPE_ALLERGEN_WORDS[key]);
  if (banned.length === 0) return recipe;
  // "خالي من المكسرات" and "لاكتوز فري" name what is absent, not an ingredient.
  const safe = (value) => {
    const text = JSON.stringify(value ?? "").replace(/(خالي[ةه]? من )[^"()،]*|(حليب|لبن|زبادي|جبن[ةه]?)[^"+،]*(خالي من اللاكتوز|لاكتوز فري)/g, "");
    return !banned.some((pattern) => pattern.test(text));
  };
  const out = { ...recipe };
  for (const key of ["prep_options", "ingredients_breakdown", "cooking_instructions"]) {
    if (Array.isArray(out[key])) out[key] = out[key].filter(safe);
  }
  if (out.cooking_tip && !safe(out.cooking_tip)) out.cooking_tip = null;
  return out;
}

export function buildCulinaryRecipeMeals(universalTargets, canonicalIntake = {}, rawIntake = {}) {
  const { meal_distribution = [] } = universalTargets;
  const nutrition = canonicalIntake.nutrition || {};
  const medical = canonicalIntake.medical || {};
  const training = canonicalIntake.training || {};
  const effectiveRaw = (rawIntake?.answers && typeof rawIntake.answers === 'object')
    ? { ...rawIntake.answers, ...rawIntake }
    : (rawIntake || {});
  const isAdvanced = (training.experience || "").toUpperCase() === "ADVANCED";
  const proteinPowderAvailable = Boolean(nutrition.proteinPowderAvailable ?? nutrition.protein_powder_available ?? true);
  const budgetTier = (nutrition.budget || nutrition.budgetTier || "MODERATE").toUpperCase();

  const allergenContext = buildAllergenContext(canonicalIntake, effectiveRaw);
  const { excludedFoods, isVegan, isGlutenExcluded, isDairyExcluded, isEggsExcluded, isFishExcluded, isPoultryExcluded, isRedMeatExcluded, isMeatExcluded, isSoyExcluded, isNutsExcluded, isGout, isFavism, isLegumesExcluded, isLowBudget, isDumpingSyndrome, isPostBariatric, needsMiniPlates, isDiabetic, isSesameExcluded, isLevothyroxineBreakfastDairyLocked } = allergenContext;
  // At breakfast, dairy is also out when the client takes levothyroxine
  // (Euthyrox): the morning dose must stay 4 hours away from dairy and
  // calcium. Outside breakfast the lock does not apply, so lunch, dinner
  // and snacks keep their own isDairyExcluded rule.
  const isDairyExcludedAtBreakfast = isDairyExcluded || isLevothyroxineBreakfastDairyLocked;

  const totalMeals = meal_distribution.length;

  const generatedMeals = meal_distribution.map((mealDist, idx) => {
    const mealNum = mealDist.meal_number || idx + 1;
    const targetP = mealDist.protein_g;
    const targetC = mealDist.carb_g;
    const targetF = mealDist.fat_g;
    const targetKcal = mealDist.calories_kcal;

    let recipeNameAr = "";
    let recipeConceptDesc = "";
    // P1-B6: CASE D titles are derived from the protein actually served (see
    // titleFromServedItems at assembly); other cases name their content when
    // they set the title, so they keep it.
    let deriveTitleFromProtein = false;
    let droppedCheeseNoteAr = null;
    // The plates written for an operated stomach are the prescription itself - 165 to 175 g a
    // sitting - so nothing downstream resizes them to hit a macro target.
    let fixedPortions = false;
    const items = [];

    // =========================================================================
    // CASE A: VEGAN + SOY-FREE + NUT-FREE (Mazen Eldesouki - Case 1)
    // =========================================================================
    if (isVegan) {
      if (mealNum === 1) {
        recipeNameAr = "وجبة الإفطار (شوفان بحليب الشوفان وبذور الشيا وبروتين نباتي)";
        recipeConceptDesc = "إفطار نباتي 100% خالي تماماً من الصويا والمكسرات وحليب اللوز، يعتمد على حليب الشوفان وبذور القنب والشيا لدعم البناء العضلي الصافي.";

        // Oat milk (150 ml = 1.5g P, 10g C, 2.2g F, 68 kcal)
        const milkMl = 150;
        items.push({
          food_code: "OAT_MILK",
          name_ar: "حليب شوفان غير محلى (خالي من المكسرات والصويا)",
          name_en: "Unsweetened Oat Milk",
          category: "BEVERAGE",
          portion_g: milkMl,
          household_measurement: "150 مل (كوب صغير)",
          protein_g: 1.5,
          carb_g: 10,
          fat_g: 2.2,
          calories_kcal: 68,
          swaps: [],
        });

        // Seeds for essential fats
        const seedGrams = Math.max(10, Math.min(25, Math.round((targetF - 2.2) * 0.7 / 0.40)));
        const seedF = Math.round(seedGrams * 0.40);
        const seedP = Math.round(seedGrams * 0.20);
        const seedC = Math.round(seedGrams * 0.15);
        items.push({
          food_code: "HEMP_CHIA_SEEDS",
          name_ar: "بذور الشيا وبذور القنب ودوار الشمس (دهون أوميجا نباتية آمنة خالية من المكسرات)",
          name_en: "Chia & Hemp Seed Blend",
          category: "FATS",
          portion_g: seedGrams,
          household_measurement: `${seedGrams} جم (1.5 ملعقة طعام)`,
          protein_g: seedP,
          carb_g: seedC,
          fat_g: seedF,
          calories_kcal: seedGrams * 5,
          swaps: [],
        });

        // Rolled Oats
        const remC = Math.max(20, targetC - 10 - seedC);
        const oatGrams = Math.round((remC / 0.68));
        const oatP = Math.round(oatGrams * 0.135);
        const oatF = Math.round(oatGrams * 0.06);
        items.push({
          food_code: "ROLLED_OATS",
          name_ar: "شوفان كامل الحبة مطبوخ بالماء وحليب الشوفان مع رشة قرفة وتفاح",
          name_en: "Whole Rolled Oats with Cinnamon & Apple",
          category: "CARBS",
          portion_g: oatGrams,
          household_measurement: `${oatGrams} جم جاف (${Math.round(oatGrams / 10)} ملاعق طعام كبيرة)`,
          protein_g: oatP,
          carb_g: remC,
          fat_g: oatF,
          calories_kcal: Math.round(oatGrams * 3.8),
          swaps: generateSmartSwaps("CARBS", oatGrams, "ROLLED_OATS", "BREAKFAST", 5, allergenContext),
        });

        // Pea & Rice Protein Powder to close protein target
        const remP = Math.max(15, targetP - 1.5 - seedP - oatP);
        const powderGrams = Math.round((remP / 0.80));
        items.push({
          food_code: "PEA_RICE_PROTEIN_POWDER",
          name_ar: "سكوب بروتين نباتي معزول من البازلاء والأرز (Plant Protein Isolate)",
          name_en: "Organic Pea & Rice Protein Isolate Scoop",
          category: "PROTEIN",
          portion_g: powderGrams,
          household_measurement: `${powderGrams} جم (${(powderGrams / 30).toFixed(1)} سكوب)`,
          protein_g: remP,
          carb_g: 1.5,
          fat_g: 0.8,
          calories_kcal: Math.round(powderGrams * 3.5),
          swaps: generateSmartSwaps("PROTEIN", powderGrams, "PEA_RICE_PROTEIN_POWDER", "BREAKFAST", 5, allergenContext),
        });

      } else if (mealNum === 2) {
        const canUseLegumes = !isGout && !isLegumesExcluded && !isFavism;

        if (canUseLegumes) {
          recipeNameAr = "وجبة الغداء (يخنة بقوليات مشكلة مع أرز بسمتي وبروتين نباتي)";
          recipeConceptDesc = "وجبة أداء عضلي غنية بالكاربوهيدرات المعقدة والبروتين النباتي التكاملي لملء مخازن الجليكوجين.";

          // Legumes Stew (250g)
          const legumeGrams = 250;
          const legP = Math.round(legumeGrams * 0.09);
          const legC = Math.round(legumeGrams * 0.20);
          const legF = Math.round(legumeGrams * 0.03);
          items.push({
            food_code: "MIXED_LEGUMES_STEW",
            name_ar: "يخنة البقوليات المشكلة (عدس بني، حمص، فاصوليا حمراء متبلة بالكمون وزيت الزيتون)",
            name_en: "Mixed Legumes Stew",
            category: "PROTEIN",
            portion_g: legumeGrams,
            household_measurement: `${legumeGrams} جم مطبوخ (طبق عميق متبل)`,
            protein_g: legP,
            carb_g: legC,
            fat_g: legF,
            calories_kcal: Math.round(legumeGrams * 1.3),
            swaps: generateSmartSwaps("PROTEIN", legumeGrams, "MIXED_LEGUMES_STEW", "LUNCH", 8, allergenContext),
          });

          // Veggies
          items.push({
            food_code: "SAUTEED_VEGGIES",
            name_ar: "طبق خضار سوتيه مشكل (كوسة، بروكلي، جزر)",
            name_en: "Sautéed Veggies",
            category: "VEGGIES",
            portion_g: 150,
            household_measurement: "طبق خضار سوتيه متوسط",
            protein_g: 2,
            carb_g: 4,
            fat_g: 0,
            calories_kcal: 25,
            swaps: [],
          });

          // Basmati Rice
          const remC = Math.max(10, targetC - legC - 4);
          const riceGrams = Math.round(remC / 0.28);
          const riceP = Math.round(riceGrams * 0.028);
          items.push({
            food_code: "BASMATI_RICE",
            name_ar: "أرز بسمتي أبيض مطبوخ",
            name_en: "Cooked Basmati Rice",
            category: "CARBS",
            portion_g: riceGrams,
            household_measurement: `${riceGrams} جم مطبوخ (${Math.round(riceGrams / 25)} ملاعق كبيرة)`,
            protein_g: riceP,
            carb_g: remC,
            fat_g: 0.8,
            calories_kcal: Math.round(riceGrams * 1.3),
            swaps: generateSmartSwaps("CARBS", riceGrams, "BASMATI_RICE", "LUNCH", 8, allergenContext),
          });

          // Pea & Rice Protein Isolate
          const remP = Math.max(15, targetP - legP - riceP - 2);
          const powderGrams = Math.round(remP / 0.80);
          items.push({
            food_code: "PEA_RICE_PROTEIN_POWDER",
            name_ar: "سكوب بروتين نباتي معزول (Plant Protein Isolate Scoop)",
            name_en: "Plant Protein Isolate Scoop",
            category: "PROTEIN",
            portion_g: powderGrams,
            household_measurement: `${powderGrams} جم (${(powderGrams / 30).toFixed(1)} سكوب مع ماء)`,
            protein_g: remP,
            carb_g: 1,
            fat_g: 0.5,
            calories_kcal: Math.round(powderGrams * 3.5),
            swaps: [],
          });

          // Olive oil
          const remF = Math.max(0, targetF - legF - 0.8 - 0.5);
          // Minimum real portion: dropTokenPortions removes oil below 5 g, so a
        // 1-4 g serving silently loses its fat and its kcal. Clamp 3-4 g up to
        // 5 g (fat overshoot <= 2 g, inside the trim rounding slack, so the
        // trim leaves it); skip 1-2 g entirely instead of serving a token.
        let oilGrams = Math.round(remF);
        if (oilGrams > 0 && oilGrams < 3) oilGrams = 0;
        else if (oilGrams > 0 && oilGrams < 5) oilGrams = 5;
          if (oilGrams > 0) {
            items.push({
              food_code: "OLIVE_OIL",
              name_ar: "زيت زيتون بكر ممتاز للطهي والتتبيل",
              name_en: "Extra Virgin Olive Oil",
              category: "FATS",
              portion_g: oilGrams,
              household_measurement: `${oilGrams} جم (1 ملعقة طعام)`,
              protein_g: 0,
              carb_g: 0,
              fat_g: oilGrams,
              calories_kcal: oilGrams * 9,
              swaps: [],
            });
          }
        } else {
          // CLINICAL PURINE/ALLERGEN SAFETY: Pure Vegan Lunch without Legumes
          recipeNameAr = "وجبة الغداء (أرز بسمتي مع خضار سوتيه وبروتين نباتي معزول)";
          recipeConceptDesc = "وجبة غداء نباتية نقية آمنة لحمض اليوريك والمفاصل، مصممة بأعلى معايير الحماية السريرية مع تغطية كامل الماكروز.";

          // Veggies
          items.push({
            food_code: "SAUTEED_VEGGIES",
            name_ar: "طبق خضار سوتيه مشكل (كوسة، بروكلي، جزر)",
            name_en: "Sautéed Veggies",
            category: "VEGGIES",
            portion_g: 150,
            household_measurement: "طبق خضار سوتيه متوسط",
            protein_g: 2,
            carb_g: 4,
            fat_g: 0,
            calories_kcal: 25,
            swaps: [],
          });

          // Basmati Rice
          const remC = Math.max(15, targetC - 4);
          const riceGrams = Math.round(remC / 0.28);
          const riceP = Math.round(riceGrams * 0.028);
          items.push({
            food_code: "BASMATI_RICE",
            name_ar: "أرز بسمتي أبيض مطبوخ",
            name_en: "Cooked Basmati Rice",
            category: "CARBS",
            portion_g: riceGrams,
            household_measurement: `${riceGrams} جم مطبوخ (${Math.round(riceGrams / 25)} ملاعق كبيرة)`,
            protein_g: riceP,
            carb_g: remC,
            fat_g: 0.8,
            calories_kcal: Math.round(riceGrams * 1.3),
            swaps: generateSmartSwaps("CARBS", riceGrams, "BASMATI_RICE", "LUNCH", 8, allergenContext),
          });

          // Pea & Rice Protein Isolate
          const remP = Math.max(20, targetP - riceP - 2);
          const powderGrams = Math.round(remP / 0.80);
          items.push({
            food_code: "PEA_RICE_PROTEIN_POWDER",
            name_ar: "سكوب بروتين نباتي معزول (Plant Protein Isolate Scoop)",
            name_en: "Plant Protein Isolate Scoop",
            category: "PROTEIN",
            portion_g: powderGrams,
            household_measurement: `${powderGrams} جم (${(powderGrams / 30).toFixed(1)} سكوب مع ماء)`,
            protein_g: remP,
            carb_g: 1,
            fat_g: 0.5,
            calories_kcal: Math.round(powderGrams * 3.5),
            swaps: [],
          });

          // Olive oil
          const remF = Math.max(0, targetF - 0.8 - 0.5);
          // Minimum real portion: dropTokenPortions removes oil below 5 g, so a
        // 1-4 g serving silently loses its fat and its kcal. Clamp 3-4 g up to
        // 5 g (fat overshoot <= 2 g, inside the trim rounding slack, so the
        // trim leaves it); skip 1-2 g entirely instead of serving a token.
        let oilGrams = Math.round(remF);
        if (oilGrams > 0 && oilGrams < 3) oilGrams = 0;
        else if (oilGrams > 0 && oilGrams < 5) oilGrams = 5;
          if (oilGrams > 0) {
            items.push({
              food_code: "OLIVE_OIL",
              name_ar: "زيت زيتون بكر ممتاز للطهي والتتبيل",
              name_en: "Extra Virgin Olive Oil",
              category: "FATS",
              portion_g: oilGrams,
              household_measurement: `${oilGrams} جم (${Math.max(1, Math.round(oilGrams / 10))} ملعقة طعام)`,
              protein_g: 0,
              carb_g: 0,
              fat_g: oilGrams,
              calories_kcal: oilGrams * 9,
              swaps: [],
            });
          }
        }

      } else {
        const canUseLegumes = !isGout && !isLegumesExcluded && !isFavism;

        if (canUseLegumes) {
          recipeNameAr = "وجبة العشاء (يخنة حمص وعدس بالكمون مع بطاطس مشوية وسلطة)";
          recipeConceptDesc = "عشاء نباتي مريح للهضم غني بالألياف والمعادن لتعزيز الاستشفاء الليلي.";

          // Legumes Stew (250g)
          const legumeGrams = 250;
          const legP = Math.round(legumeGrams * 0.09);
          const legC = Math.round(legumeGrams * 0.20);
          const legF = Math.round(legumeGrams * 0.03);
          items.push({
            food_code: "MIXED_LEGUMES_STEW",
            name_ar: "يخنة الحمص والعدس البني بزيت الزيتون والليمون والكمون",
            name_en: "Mixed Chickpeas & Lentils Stew",
            category: "PROTEIN",
            portion_g: legumeGrams,
            household_measurement: `${legumeGrams} جم مطبوخ (طبق عميق متبل)`,
            protein_g: legP,
            carb_g: legC,
            fat_g: legF,
            calories_kcal: Math.round(legumeGrams * 1.3),
            swaps: generateSmartSwaps("PROTEIN", legumeGrams, "MIXED_LEGUMES_STEW", "DINNER", 8, allergenContext),
          });

          // Salad
          items.push({
            food_code: "MEDITERRANEAN_SALAD",
            name_ar: "طبق سلطة خضراء طازجة (خيار، طماطم، جرجير، بقدونس، رشة ليمون)",
            name_en: "Fresh Green Salad",
            category: "VEGGIES",
            portion_g: 150,
            household_measurement: "طبق سلطة خضراء متوسط",
            protein_g: 2,
            carb_g: 4,
            fat_g: 0,
            calories_kcal: 25,
            swaps: [],
          });

          // Roasted Potatoes
          const remC = Math.max(10, targetC - legC - 4);
          const potGrams = Math.round(remC / 0.20);
          const potP = Math.round(potGrams * 0.02);
          items.push({
            food_code: "ROASTED_POTATOES",
            name_ar: "بطاطس ودجز مشوية بالأعشاب في الإيرفراير",
            name_en: "Air-Fryer Herb Roasted Potatoes",
            category: "CARBS",
            portion_g: potGrams,
            household_measurement: `${potGrams} جم (حوالي ${Math.round(potGrams / 150)} ثمرات مشوية بالأعشاب)`,
            protein_g: potP,
            carb_g: remC,
            fat_g: 0.2,
            calories_kcal: Math.round(potGrams * 0.9),
            swaps: generateSmartSwaps("CARBS", potGrams, "ROASTED_POTATOES", "DINNER", 8, allergenContext),
          });

          // Pea & Rice Protein Isolate
          const remP = Math.max(15, targetP - legP - potP - 2);
          const powderGrams = Math.round(remP / 0.80);
          items.push({
            food_code: "PEA_RICE_PROTEIN_POWDER",
            name_ar: "سكوب بروتين نباتي معزول من البازلاء والأرز",
            name_en: "Plant Protein Isolate Scoop",
            category: "PROTEIN",
            portion_g: powderGrams,
            household_measurement: `${powderGrams} جم (${(powderGrams / 30).toFixed(1)} سكوب مع ماء)`,
            protein_g: remP,
            carb_g: 1,
            fat_g: 0.5,
            calories_kcal: Math.round(powderGrams * 3.5),
            swaps: [],
          });

          // Olive oil
          const remF = Math.max(0, targetF - legF - 0.2 - 0.5);
          // Minimum real portion: dropTokenPortions removes oil below 5 g, so a
        // 1-4 g serving silently loses its fat and its kcal. Clamp 3-4 g up to
        // 5 g (fat overshoot <= 2 g, inside the trim rounding slack, so the
        // trim leaves it); skip 1-2 g entirely instead of serving a token.
        let oilGrams = Math.round(remF);
        if (oilGrams > 0 && oilGrams < 3) oilGrams = 0;
        else if (oilGrams > 0 && oilGrams < 5) oilGrams = 5;
          if (oilGrams > 0) {
            items.push({
              food_code: "OLIVE_OIL",
              name_ar: "زيت زيتون بكر ممتاز",
              name_en: "Extra Virgin Olive Oil",
              category: "FATS",
              portion_g: oilGrams,
              household_measurement: `${oilGrams} جم (1 ملعقة طعام)`,
              protein_g: 0,
              carb_g: 0,
              fat_g: oilGrams,
              calories_kcal: oilGrams * 9,
              swaps: [],
            });
          }
        } else {
          // CLINICAL PURINE/ALLERGEN SAFETY: Pure Vegan Dinner without Legumes
          recipeNameAr = "وجبة العشاء (بطاطس مشوية بالأعشاب مع سلطة خضراء وبروتين نباتي)";
          recipeConceptDesc = "عشاء نباتي مريح للهضم وخالي من البيورين ومسببات إجهاد المفاصل، يعزز الاستشفاء العضلي الليلي بأمان سريري تام.";

          // Salad
          items.push({
            food_code: "MEDITERRANEAN_SALAD",
            name_ar: "طبق سلطة خضراء طازجة (خيار، طماطم، جرجير، بقدونس، رشة ليمون)",
            name_en: "Fresh Green Salad",
            category: "VEGGIES",
            portion_g: 150,
            household_measurement: "طبق سلطة خضراء متوسط",
            protein_g: 2,
            carb_g: 4,
            fat_g: 0,
            calories_kcal: 25,
            swaps: [],
          });

          // Roasted Potatoes
          const remC = Math.max(15, targetC - 4);
          const potGrams = Math.round(remC / 0.20);
          const potP = Math.round(potGrams * 0.02);
          items.push({
            food_code: "ROASTED_POTATOES",
            name_ar: "بطاطس ودجز مشوية بالأعشاب في الإيرفراير",
            name_en: "Air-Fryer Herb Roasted Potatoes",
            category: "CARBS",
            portion_g: potGrams,
            household_measurement: `${potGrams} جم (حوالي ${Math.round(potGrams / 150)} ثمرات مشوية بالأعشاب)`,
            protein_g: potP,
            carb_g: remC,
            fat_g: 0.2,
            calories_kcal: Math.round(potGrams * 0.9),
            swaps: generateSmartSwaps("CARBS", potGrams, "ROASTED_POTATOES", "DINNER", 8, allergenContext),
          });

          // Pea & Rice Protein Isolate
          const remP = Math.max(20, targetP - potP - 2);
          const powderGrams = Math.round(remP / 0.80);
          items.push({
            food_code: "PEA_RICE_PROTEIN_POWDER",
            name_ar: "سكوب بروتين نباتي معزول من البازلاء والأرز",
            name_en: "Plant Protein Isolate Scoop",
            category: "PROTEIN",
            portion_g: powderGrams,
            household_measurement: `${powderGrams} جم (${(powderGrams / 30).toFixed(1)} سكوب مع ماء)`,
            protein_g: remP,
            carb_g: 1,
            fat_g: 0.5,
            calories_kcal: Math.round(powderGrams * 3.5),
            swaps: [],
          });

          // Olive oil
          const remF = Math.max(0, targetF - 0.2 - 0.5);
          // Minimum real portion: dropTokenPortions removes oil below 5 g, so a
        // 1-4 g serving silently loses its fat and its kcal. Clamp 3-4 g up to
        // 5 g (fat overshoot <= 2 g, inside the trim rounding slack, so the
        // trim leaves it); skip 1-2 g entirely instead of serving a token.
        let oilGrams = Math.round(remF);
        if (oilGrams > 0 && oilGrams < 3) oilGrams = 0;
        else if (oilGrams > 0 && oilGrams < 5) oilGrams = 5;
          if (oilGrams > 0) {
            items.push({
              food_code: "OLIVE_OIL",
              name_ar: "زيت زيتون بكر ممتاز",
              name_en: "Extra Virgin Olive Oil",
              category: "FATS",
              portion_g: oilGrams,
              household_measurement: `${oilGrams} جم (${Math.max(1, Math.round(oilGrams / 10))} ملعقة طعام)`,
              protein_g: 0,
              carb_g: 0,
              fat_g: oilGrams,
              calories_kcal: oilGrams * 9,
              swaps: [],
            });
          }
        }
      }
    }

    // =========================================================================
    // CASE B: POST-BARIATRIC SLEEVE, 5 OR 6 MINI-MEALS (Dalia Elqadi - Case 2)
    // STRICT TOTAL PLATE WEIGHT CAP: <= 175-180g PER MEAL
    //
    // These plates are fixed at the size an operated stomach holds, and they do not grow with the
    // day. Everyone else who eats five or six times gets the ordinary meals below, each scaled to
    // its own target: a 4924 kcal day sent through here came back with 700 kcal of food.
    // =========================================================================
    else if (totalMeals >= 5 && needsMiniPlates) {
      fixedPortions = true;
      recipeConceptDesc = "وجبة مركزة عالية الكثافة الغذائية محددة الحجم الصارم (وزن الطبق الإجمالي 165 - 175 جم) لحماية جدار المعدة ومنع التمدد ومتلازمة الإغراق.";

      if (mealNum === 1) {
        recipeNameAr = "الوجبة 1: إفطار بروتيني (بيض ودجاج وبطاطس مهروسة)";
        // 1 Whole egg (50g = 6.5g P, 5g F, 0.5g C, 75 kcal)
        items.push({
          food_code: "EGGS_OMELETTE",
          name_ar: "1 بيضة كاملة مسلوقة أو أومليت خفيف",
          name_en: "1 Whole Egg",
          category: "PROTEIN",
          portion_g: 50,
          household_measurement: "1 بيضة كاملة مسلوقة",
          protein_g: 6.5,
          carb_g: 0.5,
          fat_g: 5,
          calories_kcal: 75,
          swaps: [],
        });

        // Mashed Potato (45g = 9g C, 1g P, 40 kcal)
        items.push({
          food_code: "ROASTED_POTATOES",
          name_ar: "بطاطس مشوية مهروسة ناعمة",
          name_en: "Mashed Roasted Potatoes",
          category: "CARBS",
          portion_g: 45,
          household_measurement: "45 جم (ثلث ثمرة بطاطس مهروسة)",
          protein_g: 1,
          carb_g: 9,
          fat_g: 0.1,
          calories_kcal: 40,
          swaps: [],
        });

        // Chicken Breast bites (55g = 17g P, 1.6g F, 90 kcal)
        items.push({
          food_code: "CHICKEN_BREAST",
          name_ar: "قطع صدور دجاج مشوية مفرومة طرية",
          name_en: "Tender Minced Chicken Breast",
          category: "PROTEIN",
          portion_g: 55,
          household_measurement: "55 جم مطبوخ (قطع صغيرة سهلة الهضم)",
          protein_g: 17,
          carb_g: 0,
          fat_g: 1.6,
          calories_kcal: 90,
          swaps: [],
        });

        if (!isDairyExcludedAtBreakfast) {
          items.push({
            food_code: "WHEY_PROTEIN",
            name_ar: "بودرة واي بروتين معزول مدعمة للوجبة",
            name_en: "Whey Isolate Protein Boost",
            category: "PROTEIN",
            portion_g: 15,
            household_measurement: "15 جم (نصف سكوب مخلوط مع البطاطس المهروسة)",
            protein_g: 12,
            carb_g: 0.5,
            fat_g: 0.2,
            calories_kcal: 55,
            swaps: [],
          });
        } else {
          items.push({
            food_code: "PEA_RICE_PROTEIN_POWDER",
            name_ar: "بودرة بروتين نباتي معزول (خالي تماماً من الألبان واللاكتوز)",
            name_en: "Plant-Based Isolate Protein Boost",
            category: "PROTEIN",
            portion_g: 15,
            household_measurement: "15 جم (نصف سكوب بروتين نباتي معزول)",
            protein_g: 12,
            carb_g: 0.5,
            fat_g: 0.2,
            calories_kcal: 55,
            swaps: [],
          });
        }

        // Olive oil (5g)
        items.push({
          food_code: "OLIVE_OIL",
          name_ar: "مسحة زيت زيتون بكر ممتاز",
          name_en: "Extra Virgin Olive Oil",
          category: "FATS",
          portion_g: 5,
          household_measurement: "5 جم (1 ملعقة صغيرة)",
          protein_g: 0,
          carb_g: 0,
          fat_g: 5,
          calories_kcal: 45,
          swaps: [],
        });
        // Total Plate Weight = 55 + 50 + 60 + 12 + 5 = 182g (<= 180g standard).
        // Total Macros = P:37g, C:11g, F:12g, Kcal: ~309 kcal.

      } else if (mealNum === 2) {
        recipeNameAr = "الوجبة 2: سناك بروتيني ناعم (جبن قريش وبطاطا حلوة وبروتين)";

        if (!isDairyExcluded) {
          items.push({
            food_code: "COTTAGE_CHEESE",
            name_ar: "جبن قريش طبيعي ناعم ومهروس بزيت الزيتون",
            name_en: "Whipped Cottage Cheese",
            category: "PROTEIN",
            portion_g: 80,
            household_measurement: "80 جم (ثلث كوب ناعم سهل الهضم)",
            protein_g: 10,
            carb_g: 2.4,
            fat_g: 1.2,
            calories_kcal: 60,
            swaps: [],
          });
        } else {
          items.push({
            food_code: "EGGS_OMELETTE",
            name_ar: "بياض بيض مخفوق مطبوخ ناعم وسهل الهضم (خالي من اللاكتوز)",
            name_en: "Soft Scrambled Egg Whites",
            category: "PROTEIN",
            portion_g: 80,
            household_measurement: "80 جم (بياض بيضتين مطبوخ بزيت زيتون)",
            protein_g: 10,
            carb_g: 0.5,
            fat_g: 0.1,
            calories_kcal: 45,
            swaps: [],
          });
        }

        // Baked Sweet Potato (45g = 10g C, 1g P, 42 kcal)
        items.push({
          food_code: "SWEET_POTATO",
          name_ar: "بطاطا حلوة مشوية مهروسة ناعمة",
          name_en: "Mashed Sweet Potato",
          category: "CARBS",
          portion_g: 45,
          household_measurement: "45 جم (ربع ثمرة بطاطا)",
          protein_g: 1,
          carb_g: 10,
          fat_g: 0.1,
          calories_kcal: 42,
          swaps: [],
        });

        if (!isDairyExcluded) {
          items.push({
            food_code: "WHEY_PROTEIN",
            name_ar: "سكوب واي بروتين معزول (Whey Isolate)",
            name_en: "Whey Isolate Scoop",
            category: "PROTEIN",
            portion_g: 20,
            household_measurement: "20 جم (ثلثي سكوب ناعم)",
            protein_g: 16,
            carb_g: 0.6,
            fat_g: 0.3,
            calories_kcal: 75,
            swaps: [],
          });
        } else {
          items.push({
            food_code: "PEA_RICE_PROTEIN_POWDER",
            name_ar: "سكوب بروتين نباتي معزول (Dairy-Free)",
            name_en: "Plant-Based Isolate Scoop",
            category: "PROTEIN",
            portion_g: 20,
            household_measurement: "20 جم (ثلثي سكوب ناعم)",
            protein_g: 16,
            carb_g: 0.6,
            fat_g: 0.3,
            calories_kcal: 75,
            swaps: [],
          });
        }

        // Tender Chicken Bites (20g = 6.2g P, 0.6g F, 33 kcal)
        items.push({
          food_code: "CHICKEN_BREAST",
          name_ar: "قطع دجاج مشوية طرية خفيفة",
          name_en: "Tender Chicken Bites",
          category: "PROTEIN",
          portion_g: 20,
          household_measurement: "20 جم مطبوخ",
          protein_g: 6.2,
          carb_g: 0,
          fat_g: 0.6,
          calories_kcal: 33,
          swaps: [],
        });

        // Olive oil (5g)
        items.push({
          food_code: "OLIVE_OIL",
          name_ar: "زيت زيتون بكر ممتاز",
          name_en: "Extra Virgin Olive Oil",
          category: "FATS",
          portion_g: 5,
          household_measurement: "5 جم (1 ملعقة صغيرة)",
          protein_g: 0,
          carb_g: 0,
          fat_g: 5,
          calories_kcal: 45,
          swaps: [],
        });
        // Total Plate Weight = 80 + 55 + 20 + 30 + 6 = 191g -> Total Macros: P:36.3g, C:15g, F:8.5g, Kcal: ~291 kcal.

      } else if (mealNum === 4) {
        if (isGout || isFishExcluded) {
          recipeNameAr = "الوجبة 4: وجبة خفيفة (صدور دجاج وبطاطا حلوة)";
          items.push({
            food_code: "CHICKEN_BREAST",
            name_ar: "صدور دجاج مشوية متبلة بالليمون والأعشاب",
            name_en: "Grilled Chicken Breast Cubes",
            category: "PROTEIN",
            portion_g: 80,
            household_measurement: "80 جم مطبوخ مقطع مكعبات",
            protein_g: 24.8,
            carb_g: 0,
            fat_g: 2.4,
            calories_kcal: 120,
            swaps: [],
          });
        } else {
          recipeNameAr = "الوجبة 4: وجبة خفيفة (تونة لايت وبطاطا حلوة)";
          // Canned Tuna (90g = 23.4g P, 0.9g F, 104 kcal)
          items.push({
            food_code: "CANNED_TUNA",
            name_ar: "تونة لايت مصفاة تماماً بالليمون والكمون",
            name_en: "Drained Light Tuna",
            category: "PROTEIN",
            portion_g: 90,
            household_measurement: "90 جم مصفى (ثلثي علبة تونة)",
            protein_g: 23.4,
            carb_g: 0,
            fat_g: 0.9,
            calories_kcal: 104,
            swaps: [],
          });
        }

        // Sweet Potato (50g = 10.5g C, 1g P, 48 kcal)
        items.push({
          food_code: "SWEET_POTATO",
          name_ar: "بطاطا حلوة مشوية مهروسة",
          name_en: "Mashed Sweet Potato",
          category: "CARBS",
          portion_g: 50,
          household_measurement: "50 جم مطبوخة ومهروسة",
          protein_g: 1,
          carb_g: 10.5,
          fat_g: 0.1,
          calories_kcal: 48,
          swaps: [],
        });

        if (!isDairyExcluded) {
          items.push({
            food_code: "WHEY_PROTEIN",
            name_ar: "بودرة بروتين معزول لدعم التارجت",
            name_en: "Protein Isolate Boost",
            category: "PROTEIN",
            portion_g: 15,
            household_measurement: "15 جم (نصف سكوب)",
            protein_g: 12,
            carb_g: 0.5,
            fat_g: 0.2,
            calories_kcal: 55,
            swaps: [],
          });
        } else {
          items.push({
            food_code: "PEA_RICE_PROTEIN_POWDER",
            name_ar: "بودرة بروتين نباتي معزول لدعم التارجت (Dairy-Free)",
            name_en: "Plant-Based Protein Boost",
            category: "PROTEIN",
            portion_g: 15,
            household_measurement: "15 جم (نصف سكوب)",
            protein_g: 12,
            carb_g: 0.5,
            fat_g: 0.2,
            calories_kcal: 55,
            swaps: [],
          });
        }

        // Olive oil (7g)
        items.push({
          food_code: "OLIVE_OIL",
          name_ar: "زيت زيتون بكر ممتاز",
          name_en: "Extra Virgin Olive Oil",
          category: "FATS",
          portion_g: 7,
          household_measurement: "7 جم (1 ملعقة صغيرة)",
          protein_g: 0,
          carb_g: 0,
          fat_g: 7,
          calories_kcal: 63,
          swaps: [],
        });
        // Total Plate Weight = 90 + 50 + 15 + 7 = 162g (<= 180g!).
        // Total Macros = P:36.4g, C:11g, F:8.2g, Kcal: ~270 kcal.

      } else {
        // Meals 3 & 5 (Lunch & Dinner)
        recipeNameAr = `الوجبة ${mealNum}: وجبة دجاج وأرز وخضار طرية`;

        // Tender Chicken Breast (85g = 26.5g P, 2.5g F, 140 kcal)
        items.push({
          food_code: "CHICKEN_BREAST",
          name_ar: "صدور دجاج متبلة مشوية طرية سهلة الهضم",
          name_en: "Tender Grilled Chicken",
          category: "PROTEIN",
          portion_g: 85,
          household_measurement: "85 جم مطبوخ (شريحة طرية سهلة المضغ)",
          protein_g: 26.5,
          carb_g: 0,
          fat_g: 2.5,
          calories_kcal: 140,
          swaps: [],
        });

        // Soft Basmati Rice (45g = 12.6g C, 1.3g P, 58 kcal)
        items.push({
          food_code: "BASMATI_RICE",
          name_ar: "أرز بسمتي أبيض مسلوق طري",
          name_en: "Soft Basmati Rice",
          category: "CARBS",
          portion_g: 45,
          household_measurement: "45 جم مطبوخ (2 ملعقة طعام)",
          protein_g: 1.3,
          carb_g: 12.6,
          fat_g: 0.2,
          calories_kcal: 58,
          swaps: [],
        });

        // Steamed soft zucchini & carrots (20g = 0.5g P, 1g C, 8 kcal)
        items.push({
          food_code: "SAUTEED_VEGGIES",
          name_ar: "كوسة وجزر على البخار ناعم",
          name_en: "Soft Steamed Veggies",
          category: "VEGGIES",
          portion_g: 20,
          household_measurement: "20 جم خضار مطبوخ ناعم",
          protein_g: 0.5,
          carb_g: 1,
          fat_g: 0,
          calories_kcal: 8,
          swaps: [],
        });

        if (!isDairyExcluded) {
          items.push({
            food_code: "WHEY_PROTEIN",
            name_ar: "بروتين معزول مدمج لدعم الاستشفاء",
            name_en: "Protein Boost",
            category: "PROTEIN",
            portion_g: 12,
            household_measurement: "12 جم",
            protein_g: 10,
            carb_g: 0.4,
            fat_g: 0.2,
            calories_kcal: 45,
            swaps: [],
          });
        } else {
          items.push({
            food_code: "PEA_RICE_PROTEIN_POWDER",
            name_ar: "بروتين نباتي معزول مدمج لدعم الاستشفاء (Dairy-Free)",
            name_en: "Plant Protein Boost",
            category: "PROTEIN",
            portion_g: 12,
            household_measurement: "12 جم",
            protein_g: 10,
            carb_g: 0.4,
            fat_g: 0.2,
            calories_kcal: 45,
            swaps: [],
          });
        }

        // Olive oil (7g)
        items.push({
          food_code: "OLIVE_OIL",
          name_ar: "زيت زيتون بكر ممتاز للطهي والتتبيل",
          name_en: "Extra Virgin Olive Oil",
          category: "FATS",
          portion_g: 7,
          household_measurement: "7 جم (1 ملعقة طعام خفيفة)",
          protein_g: 0,
          carb_g: 0,
          fat_g: 7,
          calories_kcal: 63,
          swaps: [],
        });
        // Total Plate Weight = 85 + 45 + 20 + 12 + 7 = 169g (<= 180g!).
        // Total Macros = P:38.3g, C:14g, F:9.9g, Kcal: ~314 kcal.
      }
    }

    // =========================================================================
    // CASE C: 2 LARGE MEALS / INTERMITTENT FASTING (Youssef Kamal - Case 4)
    // =========================================================================
    else if (totalMeals === 2) {
      if (mealNum === 1) {
        recipeNameAr = "الوجبة 1: وجبة الإفطار (كسر الصيام المتكامل)";
        recipeConceptDesc = "وجبة كسر صيام غنية ومتوازنة تجمع بين البيض والجبن والرومي/الواي بروتين لتغطية 85-90 جم بروتين باستمتاع ودون حجم طعام مزعج.";

        // 3 Whole Eggs (165g = 20g P, 15g F, 1g C, 215 kcal)
        items.push({
          food_code: "EGGS_OMELETTE",
          name_ar: "بيض كامل مسلوق أو أومليت بالخضار (3 بيضات كاملة)",
          name_en: "3 Whole Eggs",
          category: "PROTEIN",
          portion_g: 165,
          household_measurement: "3 بيضات كاملة للاستفادة من الفيتامينات والدهون الطبيعية",
          protein_g: 20,
          carb_g: 1,
          fat_g: 15,
          calories_kcal: 215,
          swaps: [],
        });

        let currentP = 20;
        let currentF = 15;
        let currentC = 1;

        if (!isDairyExcludedAtBreakfast) {
          // Cottage cheese capped at 150g (18g P, 4.5g C, 2.2g F, 112 kcal)
          items.push({
            food_code: "COTTAGE_CHEESE",
            name_ar: "جبن قريش طبيعي متبل بالزعتر وزيت الزيتون",
            name_en: "Seasoned Cottage Cheese (150g Portion)",
            category: "PROTEIN",
            portion_g: 150,
            household_measurement: "150 جم (نصف كوب متبل)",
            protein_g: 18,
            carb_g: 4.5,
            fat_g: 2.2,
            calories_kcal: 112,
            swaps: [],
          });
          currentP += 18;
          currentF += 2.2;
          currentC += 4.5;

          if (proteinPowderAvailable) {
            items.push({
              food_code: "WHEY_PROTEIN",
              name_ar: "سكوب واي بروتين معزول (Whey Isolate)",
              name_en: "Whey Isolate Scoop",
              category: "PROTEIN",
              portion_g: 30,
              household_measurement: "1 سكوب (30 جم) مع ماء",
              protein_g: 24,
              carb_g: 1,
              fat_g: 0,
              calories_kcal: 100,
              swaps: [],
            });
            currentP += 24;
            currentC += 1;
          }
        }

        // Salad (200g = 3g P, 5g C, 30 kcal)
        items.push({
          food_code: "MEDITERRANEAN_SALAD",
          name_ar: "طبق سلطة خضراء كبير مشكل",
          name_en: "Large Green Salad",
          category: "VEGGIES",
          portion_g: 200,
          household_measurement: "طبق سلطة كبير",
          protein_g: 3,
          carb_g: 5,
          fat_g: 0,
          calories_kcal: 30,
          swaps: [],
        });
        currentP += 3;
        currentC += 5;

        // Baladi Bread to close carb target exactly
        const remC = Math.max(20, targetC - currentC);
        const breadGrams = Math.round(remC / 0.52);
        const breadP = Math.round(breadGrams * 0.09);
        const breadF = Math.round(breadGrams * 0.01);
        items.push({
          food_code: "BALADI_BREAD",
          name_ar: "خبز بلدي مصري بالردة (قمح كامل)",
          name_en: "Egyptian Baladi Bread",
          category: "CARBS",
          portion_g: breadGrams,
          household_measurement: `${breadGrams} جم (~ ${(breadGrams / 85).toFixed(1)} رغيف بلدي)`,
          protein_g: breadP,
          carb_g: remC,
          fat_g: breadF,
          calories_kcal: Math.round(breadGrams * 2.6),
          swaps: generateSmartSwaps("CARBS", breadGrams, "BALADI_BREAD", "BREAKFAST", 10, allergenContext),
        });
        currentP += breadP;
        currentF += breadF;

        // Close remaining Protein via Turkey / Chicken Breast
        const remP = Math.max(0, targetP - currentP);
        if (remP >= 8 && !isPoultryExcluded) {
          const turkeyGrams = Math.round(remP / 0.22);
          items.push({
            food_code: "SMOKED_TURKEY",
            name_ar: "شرائح صدور رومي مدخن فاخرة / صدور دجاج مشوية",
            name_en: "Smoked Turkey / Grilled Chicken Slices",
            category: "PROTEIN",
            portion_g: turkeyGrams,
            household_measurement: `${turkeyGrams} جم (3-4 شرائح)`,
            protein_g: remP,
            carb_g: 1,
            fat_g: 1.5,
            calories_kcal: Math.round(turkeyGrams * 1.1),
            swaps: [],
          });
          currentF += 1.5;
        }

        // Close remaining Fat with Olive oil
        const remF = Math.max(0, targetF - currentF);
        // Minimum real portion: dropTokenPortions removes oil below 5 g, so a
        // 1-4 g serving silently loses its fat and its kcal. Clamp 3-4 g up to
        // 5 g (fat overshoot <= 2 g, inside the trim rounding slack, so the
        // trim leaves it); skip 1-2 g entirely instead of serving a token.
        let oilGrams = Math.round(remF);
        if (oilGrams > 0 && oilGrams < 3) oilGrams = 0;
        else if (oilGrams > 0 && oilGrams < 5) oilGrams = 5;
        if (oilGrams > 0) {
          items.push({
            food_code: "OLIVE_OIL",
            name_ar: "زيت زيتون بكر ممتاز",
            name_en: "Extra Virgin Olive Oil",
            category: "FATS",
            portion_g: oilGrams,
            household_measurement: `${oilGrams} جم (1 ملعقة طعام)`,
            protein_g: 0,
            carb_g: 0,
            fat_g: oilGrams,
            calories_kcal: oilGrams * 9,
            swaps: [],
          });
        }

      } else {
        // Meal 2 (IF Closing Meal)
        recipeNameAr = "الوجبة 2: الوجبة الختامية (صدور دجاج مع أرز بسمتي وخضار)";
        recipeConceptDesc = "وجبة ضخمة ومشبعة تغطي احتياجات الطاقة والاستشفاء العضلي بالكامل قبل بدء ساعات الصيام.";

        // Steamed Veggies (200g = 3g P, 6g C, 35 kcal)
        items.push({
          food_code: "SAUTEED_VEGGIES",
          name_ar: "طبق خضار سوتيه/مشوي مشكل",
          name_en: "Sautéed Veggies",
          category: "VEGGIES",
          portion_g: 200,
          household_measurement: "طبق خضار سوتيه كبير",
          protein_g: 3,
          carb_g: 6,
          fat_g: 0,
          calories_kcal: 35,
          swaps: [],
        });

        // Basmati Rice to close carb target exactly
        const remC = Math.max(20, targetC - 6);
        const riceGrams = Math.round(remC / 0.28);
        const riceP = Math.round(riceGrams * 0.028);
        const riceF = Math.round(riceGrams * 0.004);
        items.push({
          food_code: "BASMATI_RICE",
          name_ar: "أرز بسمتي أبيض مطبوخ",
          name_en: "Cooked Basmati Rice",
          category: "CARBS",
          portion_g: riceGrams,
          household_measurement: `${riceGrams} جم مطبوخ (${Math.round(riceGrams / 25)} ملاعق كبيرة)`,
          protein_g: riceP,
          carb_g: remC,
          fat_g: riceF,
          calories_kcal: Math.round(riceGrams * 1.3),
          swaps: generateSmartSwaps("CARBS", riceGrams, "BASMATI_RICE", "LUNCH", 10, allergenContext),
        });

        // Capped Primary Meat (Chicken Breast: 200g = 62g P, 5g F, 330 kcal)
        const chickenGrams = 200;
        items.push({
          food_code: "CHICKEN_BREAST",
          name_ar: "صدور دجاج متبلة مشوية على الجريل",
          name_en: "Grilled Chicken Breast",
          category: "PROTEIN",
          portion_g: chickenGrams,
          household_measurement: `${chickenGrams} جم مطبوخ (قطعتان متوسطتان)`,
          protein_g: 62,
          carb_g: 0,
          fat_g: 5,
          calories_kcal: 330,
          swaps: generateSmartSwaps("PROTEIN", chickenGrams, "CHICKEN_BREAST", "LUNCH", 10, allergenContext),
        });

        // Secondary Protein source to close remaining protein
        const remP = Math.max(0, targetP - 62 - riceP - 3);
        let secF = 0;
        if (remP >= 15 && !allergenContext.isFishExcluded && !allergenContext.isGout) {
          const tunaGrams = Math.round(remP / 0.26);
          secF = Math.round(tunaGrams * 0.01);
          items.push({
            food_code: "CANNED_TUNA",
            name_ar: "علبة تونة لايت مصفاة بالليمون",
            name_en: "Drained Canned Tuna",
            category: "PROTEIN",
            portion_g: tunaGrams,
            household_measurement: `${tunaGrams} جم مصفى (${(tunaGrams / 140).toFixed(1)} علبة)`,
            protein_g: remP,
            carb_g: 0,
            fat_g: secF,
            calories_kcal: Math.round(tunaGrams * 1.15),
            swaps: [],
          });
        } else if (remP >= 15 && !allergenContext.isRedMeatExcluded && !allergenContext.isGout) {
          const beefGrams = Math.round(remP / 0.29);
          secF = Math.round(beefGrams * 0.06);
          items.push({
            food_code: "LEAN_BEEF",
            name_ar: "لحم بقري مفروم قليل الدسم (95/5)",
            name_en: "Lean Beef (95/5)",
            category: "PROTEIN",
            portion_g: beefGrams,
            household_measurement: `${beefGrams} جم مطبوخ`,
            protein_g: remP,
            carb_g: 0,
            fat_g: secF,
            calories_kcal: Math.round(beefGrams * 1.75),
            swaps: [],
          });
        }

        // Olive oil to close remaining Fat
        const remF = Math.max(0, targetF - 5 - secF - riceF);
        // Minimum real portion: dropTokenPortions removes oil below 5 g, so a
        // 1-4 g serving silently loses its fat and its kcal. Clamp 3-4 g up to
        // 5 g (fat overshoot <= 2 g, inside the trim rounding slack, so the
        // trim leaves it); skip 1-2 g entirely instead of serving a token.
        let oilGrams = Math.round(remF);
        if (oilGrams > 0 && oilGrams < 3) oilGrams = 0;
        else if (oilGrams > 0 && oilGrams < 5) oilGrams = 5;
        if (oilGrams > 0) {
          items.push({
            food_code: "OLIVE_OIL",
            name_ar: "زيت زيتون بكر ممتاز للطهي والتتبيل",
            name_en: "Extra Virgin Olive Oil",
            category: "FATS",
            portion_g: oilGrams,
            household_measurement: `${oilGrams} جم (1 ملعقة طعام كبيرة)`,
            protein_g: 0,
            carb_g: 0,
            fat_g: oilGrams,
            calories_kcal: oilGrams * 9,
            swaps: [],
          });
        }
      }
    }

    // =========================================================================
    // CASE D: STANDARD 3-4 MEALS (Includes Gout, Lactation, Shift Workers, Allergies)
    // COTTAGE CHEESE HARD CAP: 150g (MAX 180g). COMBINES WITH EGGS/CHICKEN/TUNA.
    // =========================================================================
    else {
      // P1-B6: CASE D titles used to be fixed before the protein branch, so
      // dinner served eggs under a "grilled chicken breast" title. The title
      // is now derived at assembly from the protein actually served.
      deriveTitleFromProtein = true;
      if (mealNum === 1) {
        // BREAKFAST
        let currentP = 0;
        let currentF = 0;
        let currentC = 0;

        recipeNameAr = isGlutenExcluded
          ? "وجبة الإفطار (بيض مع صدور دجاج وبطاطس مشوية وسلطة)"
          : (isDairyExcludedAtBreakfast
            ? "وجبة الإفطار (بيض مع صدور دجاج/تونة وخبز بلدي)"
            : (isGout
              ? "وجبة الإفطار (بيض مع جبن قريش وصدور دجاج وخبز بلدي)"
              : "وجبة الإفطار (بيض مع جبن قريش متبل بالزعتر وخبز بلدي وسلطة)"));

        recipeConceptDesc = isGout
          ? "سفرة إفطار خالية تماماً من البيورينات العالية واللحوم الحمراء، تعتمد على توليفة البيض والجبن القريش المعتدل (150 جم) والدجاج الصافي لضبط اليوريك أسيد."
          : "سفرة إفطار متوازنة وشهية تمد الجسم بالبروتين عالي الجودة والألياف والشبع مع الاستفادة الكاملة من صفار البيض دون أي هدر.";

        // What the bread (or the potatoes) will bring of protein, before anything is placed: the
        // carbohydrate item is sized by the carbohydrate target, and its protein lands on the plate
        // whether the meal has room for it or not. Everything else is fitted into what is left.
        const carbForBread = Math.max(5, targetC - 4 - 1 - (isDairyExcludedAtBreakfast ? 0 : 3));
        const carbProteinEstimate = isGlutenExcluded
          ? Math.round((carbForBread / 0.20) * 0.02)
          : Math.round((carbForBread / 0.52) * 0.09);
        // The salad is 2 g, and a plate is still a plate: at least one egg and a spoon of cheese.
        const proteinLeftForTable = Math.max(0, targetP - 2 - carbProteinEstimate);

        if (!isEggsExcluded) {
          const roomForEggs = Math.floor(proteinLeftForTable / 6.5);
          const wholeEggsCount = Math.max(1, Math.min((targetP >= 55 || isAdvanced) ? 3 : 2, roomForEggs));
          const wholeEggsGrams = wholeEggsCount * 55;
          const eggProtein = Math.round(wholeEggsCount * 6.5);
          const eggFat = Math.round(wholeEggsCount * 5.0);

          items.push({
            food_code: "EGGS_OMELETTE",
            name_ar: `بيض كامل مسلوق أو أومليت بالخضار (${wholeEggsCount} بيضات كاملة)`,
            name_en: `${wholeEggsCount} Whole Eggs (Boiled / Omelette)`,
            category: "PROTEIN",
            portion_g: wholeEggsGrams,
            household_measurement: `${wholeEggsCount} بيضات كاملة (صفار وبياض للاستفادة الكاملة من الفيتامينات والدهون الطبيعية دون أي هدر)`,
            protein_g: eggProtein,
            carb_g: 1,
            fat_g: eggFat,
            calories_kcal: Math.round(eggProtein * 4 + eggFat * 9),
            swaps: generateSmartSwaps("PROTEIN", wholeEggsGrams, "EGGS_OMELETTE", "BREAKFAST", 5, allergenContext),
          });
          currentP += eggProtein;
          currentF += eggFat;
          currentC += 1;
        }

        // Salad (150g = 2g P, 4g C, 25 kcal)
        items.push({
          food_code: "MEDITERRANEAN_SALAD",
          name_ar: isGout ? "طبق سلطة خضراء طازجة بدون ملح متبلة برشة ليمون وكمون" : "طبق سلطة خضراء طازجة (خيار، طماطم، جرجير، بقدونس، رشة ليمون)",
          name_en: "Fresh Mediterranean Green Salad",
          category: "VEGGIES",
          portion_g: 150,
          household_measurement: "طبق سلطة خضراء متوسط مشكل",
          protein_g: 2,
          carb_g: 4,
          fat_g: 0,
          calories_kcal: 25,
          swaps: [],
        });
        currentP += 2;
        currentC += 4;

        // Cottage Cheese portion capped strictly at 150g (max 180g)
        let cheeseC = 0;
        let cheeseF = 0;
        let cheeseP = 0;
        if (!isDairyExcludedAtBreakfast) {
          // The cheese takes what the eggs and the bread left, up to the ideal 150 g portion, and is
          // left off the plate altogether when there is no room worth a portion.
          const cheeseRoomG = Math.round((Math.max(0, proteinLeftForTable - (currentP - 2)) / 12) * 100);
          const cheeseGrams = Math.max(0, Math.min(150, cheeseRoomG));
          if (cheeseGrams >= 40) {
          cheeseP = Math.round((cheeseGrams / 100) * 12);
          cheeseF = Math.round((cheeseGrams / 100) * 1.5);
          cheeseC = Math.round((cheeseGrams / 100) * 3);
          items.push({
            food_code: "COTTAGE_CHEESE",
            name_ar: isGout ? "جبن قريش طبيعي قليل الملح متبل بزيت الزيتون والنعناع" : "جبن قريش طبيعي متبل برشة زعتر وزيت زيتون خفيف",
            name_en: "Seasoned Cottage Cheese (150g Cap)",
            category: "PROTEIN",
            portion_g: cheeseGrams,
            household_measurement: `${cheeseGrams} جم (نصف كوب متبل بالنعناع والزعتر)`,
            protein_g: cheeseP,
            carb_g: cheeseC,
            fat_g: cheeseF,
            calories_kcal: Math.round((cheeseGrams / 100) * 75),
            swaps: generateSmartSwaps("PROTEIN", cheeseGrams, "COTTAGE_CHEESE", "BREAKFAST", 5, allergenContext),
          });
          currentP += cheeseP;
          currentF += cheeseF;
          currentC += cheeseC;
          } else {
            cheeseP = 0;
            cheeseF = 0;
            cheeseC = 0;
            // P1-B6: a cheese portion under 40 g used to vanish with no note.
            // The plate is unchanged, but the coach is told the cheese was
            // dropped for being too small to count as a portion.
            droppedCheeseNoteAr = `الجبن القريش اتشالت من الإفطار لأن حصتها كانت ${cheeseGrams} جم بس، أقل من 40 جم اللي تتعدّ حصة.`;
          }
        } else if (isLevothyroxineBreakfastDairyLocked) {
          // The cheese is not a portion problem: it is kept off breakfast
          // because the morning levothyroxine dose must stay 4 hours away
          // from dairy. The coach sees why, instead of a silent omission.
          droppedCheeseNoteAr = "الجبن القريش اتشالت من الإفطار لأن العميل بياخد دواء الغدة (ليفوثيروكسين)، والألبان لازم تتفصل 4 ساعات عن الدواء.";
        }

        // Breakfast Carb Selection (exact remaining carb)
        const remC = Math.max(5, targetC - currentC);
        let carbP = 0;
        let carbF = 0;

        if (isGlutenExcluded) {
          const potatoGrams = Math.round(remC / 0.20);
          carbP = Math.round(potatoGrams * 0.02);
          items.push({
            food_code: "ROASTED_POTATOES",
            name_ar: "بطاطس ودجز مشوية بالأعشاب في الإيرفراير (خالية من الجلوتين)",
            name_en: "Air-Fryer Herb Roasted Potatoes (Gluten-Free)",
            category: "CARBS",
            portion_g: potatoGrams,
            household_measurement: `${potatoGrams} جم (حوالي ${Math.round(potatoGrams / 150)} ثمرات بطاطس مشوية بالأعشاب)`,
            protein_g: carbP,
            carb_g: remC,
            fat_g: 0,
            calories_kcal: Math.round(potatoGrams * 0.9),
            swaps: generateSmartSwaps("CARBS", potatoGrams, "ROASTED_POTATOES", "BREAKFAST", 5, allergenContext),
          });
        } else {
          const breadGrams = Math.round(remC / 0.52);
          carbP = Math.round(breadGrams * 0.09);
          carbF = Math.round(breadGrams * 0.01);
          const baladiLoaves = (breadGrams / 85).toFixed(1);
          items.push({
            food_code: "BALADI_BREAD",
            name_ar: "خبز بلدي مصري بالردة (قمح كامل)",
            name_en: "Egyptian Baladi Bread",
            category: "CARBS",
            portion_g: breadGrams,
            household_measurement: `${breadGrams} جم (~${baladiLoaves} رغيف بلدي متوسط)`,
            protein_g: carbP,
            carb_g: remC,
            fat_g: carbF,
            calories_kcal: Math.round(breadGrams * 2.6),
            swaps: generateSmartSwaps("CARBS", breadGrams, "BALADI_BREAD", "BREAKFAST", 5, allergenContext),
          });
        }
        currentP += carbP;
        currentF += carbF;
        // B10-2: the breakfast starch is the only CARBS item on the plate
        // at this point. The top-up below pays its extra calories out of
        // this starch, so the meal stays calorie-neutral.
        const breakfastStarch = items.find((i) => i.category === "CARBS");

        // Additional Protein via Chicken Breast slices (to avoid overloading cottage cheese)
        const finalRemP = Math.max(0, targetP - currentP);
        // B10-2 (LO-1 Alt 2): the old fixed 2-white bridge (66 g, 7.1 g
        // protein) left up to ~8 g of a 4-15 g residue unfilled. The bridge
        // is now sized to the residue in 33 g units (up to 4 whites) and
        // the gate drops from 4 g to 2 g: the old >= 4 g gate only existed
        // because the bridge was fixed at 2 whites (7.1 g); a 1-white
        // bridge covers a 2-3 g residue with at most a 1.55 g overshoot.
        // A 1 g residue stays unfilled (inside the meal tolerance).
        // The count is the NEAREST number of whites to the residue, not
        // the ceiling: a ceiling overshoots a 5 g residue by 2.1 g and an
        // 8 g residue by 2.65 g, while the nearest white lands within
        // 1.78 g (half a white) of any residue.
        // The chicken threshold stays at 16 g (NOT lowered to 10 g):
        // measured on the matrix, a 50 g chicken slice (15.5 g protein)
        // overshoots a 10-11 g residue by 3.9-4.3 g at generation — the
        // worst client moved AWAY (C16: -3.9 g to +5.3 g) — while 3
        // whites cover the same residue within 1 g. The 4-white bridge
        // covers residues up to 14.1 g; chicken is only for residues the
        // bridge cannot cover (>= 16 g, where the slice is a real portion
        // and its protein matches the residue within rounding).
        const topUpMinP = 16;
        // But a small remainder still has to be covered: a locked breakfast
        // (no dairy) leaves about 5 g of protein unfilled, and the recipe
        // builder is also called on its own (no trim runs after it), so the
        // remainder cannot be left for the trim alone. Two boiled egg whites
        // (66 g, 7.1 g protein) are a real portion that covers a 4-6 g
        // remainder without inventing a sliver of anything.
        const eggGramsOnPlate = items.filter((i) => i.food_code === "EGGS_OMELETTE").reduce((s, i) => s + Number(i.portion_g || 0), 0);
        // EGG_WHITE_COOKED is a canonical-table code, not a swap-database
        // code, so isFoodClinicallySafe would refuse it for want of a row;
        // the omelette is the same food for safety purposes (egg exclusion,
        // vegan, fasting).
        // Alt 2 (LO-1): a 3-egg breakfast is exactly 165 g of omelette, so
        // the old "< 165" gate never fired for it and the 4-16 g protein
        // remainder was left unfilled. "<=" lets the bridge cover it.
        // The bridge is egg whites, not a whole boiled egg: a whole egg
        // costs 71 kcal and 5 g fat for 6.5 g protein, which pushed the
        // breakfast 7 g over its fat target and made the trim's fat pass
        // grind the egg down to 33 g — a counted food scaled to 0.6 of an
        // egg. Two whites cost 34 kcal and no fat for 7.1 g protein, so
        // the breakfast fat stays inside its rounding slack and the bridge
        // survives the trim intact. Whites carry no yolk, so no cholesterol
        // and no whole-egg cap applies to them.
        // Calorie neutrality: the top-up's calories come from the meal's
        // own starch (see the payment below). topUpKcalAdded is what the
        // new code adds; oldTopUpKcal is what the old code would have added
        // for the same residue (a fixed 34 kcal bridge for 4-15 g, the same
        // chicken/tuna/camel/beef slice at >= 16 g, nothing below 4 g).
        // The difference is paid out of the starch.
        const oldBridgeWouldFire = finalRemP >= 4 && finalRemP < 16 && !isEggsExcluded && eggGramsOnPlate <= 165 && isFoodClinicallySafe("EGGS_OMELETTE", allergenContext);
        let oldTopUpKcal = 0;
        if (oldBridgeWouldFire) oldTopUpKcal = 34;
        else if (finalRemP >= 16) {
          if (!isPoultryExcluded) oldTopUpKcal = Math.round(Math.round(finalRemP / 0.31) * 1.65);
          else if (!isFishExcluded && !isGout) oldTopUpKcal = Math.round(Math.round(finalRemP / 0.26) * 1.15);
          else if (isFoodClinicallySafe("CAMEL_MEAT_LEAN", allergenContext)) oldTopUpKcal = Math.round(Math.round(finalRemP / 0.28) * 1.40);
          else if (isFoodClinicallySafe("LEAN_BEEF", allergenContext)) oldTopUpKcal = Math.round(Math.round(finalRemP / 0.263) * 1.74);
        }
        let topUpKcalAdded = 0;
        if (finalRemP >= 2 && finalRemP < topUpMinP && !isEggsExcluded && eggGramsOnPlate <= 165 && isFoodClinicallySafe("EGGS_OMELETTE", allergenContext)) {
          // One boiled egg white is 33 g: 3.53 g protein, 0.8 g carbs,
          // 17 kcal (canonical table: 10.7 g protein / 2.35 g carbs /
          // 52 kcal per 100 g). The count is the NEAREST number of whites
          // to the residue, capped at 4 whites (14.1 g protein).
          const whiteCount = Math.min(4, Math.round(finalRemP / 3.53));
          const whiteGrams = whiteCount * 33;
          const whiteProtein = Math.round(whiteGrams * 0.107 * 10) / 10;
          const whiteCarbs = Math.round(whiteGrams * 0.0235 * 10) / 10;
          const whiteKcal = Math.round(whiteGrams * 0.52);
          const whiteNameEn = whiteCount === 1 ? "1 Boiled Egg White" : `${whiteCount} Boiled Egg Whites`;
          const whiteHousehold = whiteCount === 1 ? "بياض بيضة مسلوقة" : whiteCount === 2 ? "بياض بيضتين مسلوقتين" : `بياض ${whiteCount} بيضات مسلوقة`;
          items.push({
            food_code: "EGG_WHITE_COOKED",
            name_ar: "بياض بيض مسلوق",
            name_en: whiteNameEn,
            category: "PROTEIN",
            portion_g: whiteGrams,
            household_measurement: whiteHousehold,
            protein_g: whiteProtein,
            carb_g: whiteCarbs,
            fat_g: 0,
            calories_kcal: whiteKcal,
            swaps: generateSmartSwaps("PROTEIN", whiteGrams, "EGG_WHITE_COOKED", "BREAKFAST", 5, allergenContext),
          });
          currentP += whiteProtein;
          topUpKcalAdded = whiteKcal;
        }
        if (finalRemP >= topUpMinP) {
          if (!isPoultryExcluded) {
            const chickenGrams = Math.round(finalRemP / 0.31);
            // B10-2: the chicken protein label is portion-driven
            // (grams x 0.31) like every other item, instead of the
            // remainder — the two agree within rounding at >= 16 g, and
            // the label now matches the portion actually served.
            const chkP = Math.round(chickenGrams * 0.31);
            const chkF = Math.round(chickenGrams * 0.03);
            items.push({
              food_code: "CHICKEN_BREAST",
              name_ar: "صدور دجاج مشوية خفيفة للإفطار",
              name_en: "Grilled Chicken Breast Slices",
              category: "PROTEIN",
              portion_g: chickenGrams,
              household_measurement: `${chickenGrams} جم وزن مطبوخ (شريحة خفيفة)`,
              protein_g: chkP,
              carb_g: 0,
              fat_g: chkF,
              calories_kcal: Math.round(chickenGrams * 1.65),
              swaps: generateSmartSwaps("PROTEIN", chickenGrams, "CHICKEN_BREAST", "BREAKFAST", 5, allergenContext),
            });
            currentF += chkF;
            topUpKcalAdded = Math.round(chickenGrams * 1.65);
          } else if (!isFishExcluded && !isGout) {
            const tunaGrams = Math.round(finalRemP / 0.26);
            const tunaF = Math.round(tunaGrams * 0.01);
            items.push({
              food_code: "CANNED_TUNA",
              name_ar: "تونة لايت مصفاة خفيفة",
              name_en: "Drained Light Tuna",
              category: "PROTEIN",
              portion_g: tunaGrams,
              household_measurement: `${tunaGrams} جم مصفى`,
              protein_g: finalRemP,
              carb_g: 0,
              fat_g: tunaF,
              calories_kcal: Math.round(tunaGrams * 1.15),
              swaps: [],
            });
            currentF += tunaF;
            topUpKcalAdded = Math.round(tunaGrams * 1.15);
          } else if (isFoodClinicallySafe("CAMEL_MEAT_LEAN", allergenContext)) {
            // Last-resort breakfast top-up, firing ONLY when chicken and tuna
            // are both unavailable, so ordinary breakfasts are untouched:
            // extra-lean camel (28% P, 3% F, ~0 carbs, so the diabetes carb
            // ceiling is unaffected). Gout, red-meat exclusion, vegan routing
            // and dislikes are all enforced by isFoodClinicallySafe, exactly
            // as in the Stage A dinner fallback. The fat step below shrinks
            // the oil to absorb the meat's fat, so the meal still lands.
            const camelGrams = Math.round(finalRemP / 0.28);
            const camelF = Math.round(camelGrams * 0.03);
            items.push({
              food_code: "CAMEL_MEAT_LEAN",
              name_ar: "لحم حاشي (إبل) هبرة خالي الشحم متبل بالبهارات العربية",
              name_en: "Extra Lean Camel Meat (Hashi)",
              category: "PROTEIN",
              portion_g: camelGrams,
              household_measurement: `${camelGrams} جم مطبوخ (قطع هبرة بدون شحم)`,
              protein_g: finalRemP,
              carb_g: 0,
              fat_g: camelF,
              calories_kcal: Math.round(camelGrams * 1.40),
              swaps: generateSmartSwaps("PROTEIN", camelGrams, "CAMEL_MEAT_LEAN", "BREAKFAST", 5, allergenContext),
            });
            currentF += camelF;
            topUpKcalAdded = Math.round(camelGrams * 1.40);
          } else if (isFoodClinicallySafe("LEAN_BEEF", allergenContext)) {
            // Same fallback for a client who dislikes camel specifically:
            // lean beef (26.3% P, 6.8% F). The fat step below absorbs it.
            const beefGrams = Math.round(finalRemP / 0.263);
            const beefF = Math.round(beefGrams * 0.068);
            items.push({
              food_code: "LEAN_BEEF",
              name_ar: "لحم بقري مفروم/ستيك قليل الدسم (95/5)",
              name_en: "Lean Beef (95/5)",
              category: "PROTEIN",
              portion_g: beefGrams,
              household_measurement: `${beefGrams} جم مطبوخ (حجم كف اليد)`,
              protein_g: finalRemP,
              carb_g: 0,
              fat_g: beefF,
              calories_kcal: Math.round(beefGrams * 1.74),
              swaps: generateSmartSwaps("PROTEIN", beefGrams, "LEAN_BEEF", "BREAKFAST", 5, allergenContext),
            });
            currentF += beefF;
            topUpKcalAdded = Math.round(beefGrams * 1.74);
          }
        }

        // B10-2 starch payment: pay the top-up's EXTRA calories (new minus
        // old) out of the breakfast starch, so the meal total does not move.
        // The starch is rescaled proportionally (same rounding as the
        // trim's rescale), its household text is rebuilt in its own format,
        // and its swaps are scaled with it. The starch is never cut below
        // 10 g (no observed breakfast starch is near that floor: the
        // smallest is a 43 g tamees). The running totals are updated by the
        // deltas so the fat step below sees true values.
        const payKcal = topUpKcalAdded - oldTopUpKcal;
        if (payKcal !== 0 && breakfastStarch) {
          const kcalPerGram = breakfastStarch.calories_kcal / breakfastStarch.portion_g;
          const gramsDelta = Math.round(payKcal / kcalPerGram);
          const newStarchGrams = Math.max(10, breakfastStarch.portion_g - gramsDelta);
          if (newStarchGrams !== breakfastStarch.portion_g) {
            const scale = newStarchGrams / breakfastStarch.portion_g;
            const oldStarchP = breakfastStarch.protein_g;
            const oldStarchC = breakfastStarch.carb_g;
            const oldStarchF = breakfastStarch.fat_g;
            breakfastStarch.portion_g = newStarchGrams;
            breakfastStarch.protein_g = Math.round(breakfastStarch.protein_g * scale * 10) / 10;
            breakfastStarch.carb_g = Math.round(breakfastStarch.carb_g * scale * 10) / 10;
            breakfastStarch.fat_g = Math.round(breakfastStarch.fat_g * scale * 10) / 10;
            breakfastStarch.calories_kcal = Math.round(breakfastStarch.calories_kcal * scale);
            if (breakfastStarch.food_code === "BALADI_BREAD") {
              breakfastStarch.household_measurement = `${newStarchGrams} جم (~${(newStarchGrams / 85).toFixed(1)} رغيف بلدي متوسط)`;
            } else if (breakfastStarch.food_code === "ROASTED_POTATOES") {
              breakfastStarch.household_measurement = `${newStarchGrams} جم (حوالي ${Math.round(newStarchGrams / 150)} ثمرات بطاطس مشوية بالأعشاب)`;
            }
            for (const swap of breakfastStarch.swaps || []) {
              swap.equivalent_grams = Math.round((swap.equivalent_grams || 0) * scale);
              swap.protein_g = Math.round((swap.protein_g || 0) * scale * 10) / 10;
              swap.carb_g = Math.round((swap.carb_g || 0) * scale * 10) / 10;
              swap.fat_g = Math.round((swap.fat_g || 0) * scale * 10) / 10;
              swap.calories_kcal = Math.round((swap.calories_kcal || 0) * scale);
            }
            currentP += breakfastStarch.protein_g - oldStarchP;
            currentC += breakfastStarch.carb_g - oldStarchC;
            currentF += breakfastStarch.fat_g - oldStarchF;
          }
        }

        // Fat / Olive oil to close Fat target exactly
        const remF = Math.max(0, targetF - currentF);
        // Minimum real portion: dropTokenPortions removes oil below 5 g, so a
        // 1-4 g serving silently loses its fat and its kcal. Clamp 3-4 g up to
        // 5 g (fat overshoot <= 2 g, inside the trim rounding slack, so the
        // trim leaves it); skip 1-2 g entirely instead of serving a token.
        let oilGrams = Math.round(remF);
        if (oilGrams > 0 && oilGrams < 3) oilGrams = 0;
        else if (oilGrams > 0 && oilGrams < 5) oilGrams = 5;
        if (oilGrams > 0) {
          items.push({
            food_code: "OLIVE_OIL",
            name_ar: "زيت زيتون بكر ممتاز (مسحة خفيفة للطهي أو تتبيل الوجبة)",
            name_en: "Extra Virgin Olive Oil",
            category: "FATS",
            portion_g: oilGrams,
            household_measurement: `${oilGrams} جم (1 ملعقة صغيرة / مسحة طهي خفيفة)`,
            protein_g: 0,
            carb_g: 0,
            fat_g: oilGrams,
            calories_kcal: oilGrams * 9,
            swaps: [],
          });
        }

      } else if (mealNum === 2) {
        // LUNCH
        recipeNameAr = isGout
          ? "وجبة الغداء (صدور دجاج مشوية مع أرز بسمتي وخضار سوتيه)"
          : (isLowBudget && !isFishExcluded
            ? "وجبة الغداء (سمك بلطي مشوي مع أرز وسلطة خضراء)"
            : "وجبة الغداء (صدور دجاج مشوية مع أرز بسمتي وخضار سوتيه)");

        recipeConceptDesc = "وجبة الغداء الرئيسية قبل التمرين غنية بالكاربوهيدرات المعقدة والبروتين الصافي للاستشفاء.";

        // Sautéed Veggies (150g = 2g P, 4g C, 25 kcal)
        items.push({
          food_code: "SAUTEED_VEGGIES",
          name_ar: "طبق خضار سوتيه/مشوي (كوسة، بروكلي، جزر، فلفل ألوان)",
          name_en: "Sautéed Garden Veggies",
          category: "VEGGIES",
          portion_g: 150,
          household_measurement: "طبق خضار سوتيه متوسط مشكل",
          protein_g: 2,
          carb_g: 4,
          fat_g: 0,
          calories_kcal: 25,
          swaps: [],
        });

        // Carb Source (Basmati Rice: 28% C, 2.8% P)
        const remC = Math.max(5, targetC - 4);
        const riceGrams = Math.round(remC / 0.28);
        const riceP = Math.round(riceGrams * 0.028);
        const riceF = Math.round(riceGrams * 0.004);
        const spoons = Math.round(riceGrams / 25);
        items.push({
          food_code: "BASMATI_RICE",
          name_ar: "أرز بسمتي أبيض أو حبة طويلة مطبوخ",
          name_en: "Cooked Basmati Rice",
          category: "CARBS",
          portion_g: riceGrams,
          household_measurement: `${riceGrams} جم وزن مطبوخ (${spoons} ملاعق طعام كبيرة)`,
          protein_g: riceP,
          carb_g: remC,
          fat_g: riceF,
          calories_kcal: Math.round(riceGrams * 1.3),
          swaps: generateSmartSwaps("CARBS", riceGrams, "BASMATI_RICE", "LUNCH", 10, allergenContext),
        });

        // Protein Source: Chicken Breast / Tilapia Fillet / Eggs Omelette (NO BEEF LIVER DAILY)
        // B23-32: the true remainder (no 15 g floor) is what the floored
        // piece must fit — see the anchor gate at the chicken branch below.
        const trueRemP = targetP - 2 - riceP;
        const remP = Math.max(15, trueRemP);
        let protF = 0;

        if (isLowBudget && !isFishExcluded && !isGout) {
          // Tilapia Fish Fillet (26% P, 2% F)
          const fishGrams = Math.round(remP / 0.26);
          protF = Math.round(fishGrams * 0.02);
          items.push({
            food_code: "TILAPIA_FISH",
            name_ar: "سمك فيليه بلطي طازج مشوي بالتوابل والليمون (بروتين اقتصادي عالي الجودة وآمن يومياً)",
            name_en: "Fresh Grilled Tilapia Fillet",
            category: "PROTEIN",
            portion_g: fishGrams,
            household_measurement: `${fishGrams} جم مطبوخ (قطعة فيليه كبيرة)`,
            protein_g: remP,
            carb_g: 0,
            fat_g: protF,
            calories_kcal: Math.round(fishGrams * 1.25),
            swaps: generateSmartSwaps("PROTEIN", fishGrams, "TILAPIA_FISH", "LUNCH", 10, allergenContext),
          });
        } else if (!isPoultryExcluded) {
          // Chicken Breast (31% P, 3% F)
          // B23-32: floor the anchor at 50 g (cooked) and label the protein
          // from the portion actually served (grams x 0.31), like breakfast
          // (B10-2) — a remainder-driven label would understate the protein
          // of the floored portion.
          // Gate: a 50 g piece carries 16 g protein. When the meal's true
          // remainder is smaller than that by more than the trim's rounding
          // slack (3 g), the piece does not fit this meal — the trim cannot
          // absorb the overshoot (its only protein donor is the chicken
          // itself, floored), so the meal would run over target. Leave the
          // anchor unfloored then: the trim -> token-drop -> rescue chain
          // right-sizes the meal with a different protein, exactly as on
          // the base head (X14 dinner: true remainder 8 g, rescue beef).
          // The rule is about chicken pieces served — a meal that carries
          // no chicken at all does not violate it.
          const rawGrams = Math.round(remP / 0.31);
          const flooredGrams = Math.max(CHICKEN_BREAST_MIN_G, rawGrams);
          const chickenGrams = (Math.round(flooredGrams * 0.31) - trueRemP > TRIM_ROUNDING_G)
            ? rawGrams
            : flooredGrams;
          const chkP = Math.round(chickenGrams * 0.31);
          protF = Math.round(chickenGrams * 0.03);
          items.push({
            food_code: "CHICKEN_BREAST",
            name_ar: "صدور دجاج متبلة مشوية على الجريل",
            name_en: "Grilled Chicken Breast",
            category: "PROTEIN",
            portion_g: chickenGrams,
            household_measurement: `${chickenGrams} جم وزن مطبوخ (حجم كف اليد ونصف)`,
            protein_g: chkP,
            carb_g: 0,
            fat_g: protF,
            calories_kcal: Math.round(chickenGrams * 1.65),
            swaps: generateSmartSwaps("PROTEIN", chickenGrams, "CHICKEN_BREAST", "LUNCH", 10, allergenContext),
          });
        } else if (!isEggsExcluded) {
          // A poultry-refuser must never fall through to chicken: an eggs
          // omelette is the vegetarian main protein here (10.6% P, 11% F).
          // BUT eggs alone cannot carry a full meal's protein inside its fat
          // budget: at remP = 35 g the uncapped omelette is 330 g = 36 g fat
          // against a 16 g target, and the fat step below can only shrink the
          // oil to zero, never below it — so the meal landed at 695 kcal
          // (+209) and 37 g fat (+21). Capping at 250 g alone does NOT fix
          // it either: 250 g eggs + camel remainder still lands at 622 kcal
          // (+136) and 29 g fat (+13), both outside solver tolerance.
          // So when a lean meat passes the clinical-safety gate, the protein
          // is SPLIT: eggs are capped at 250 g AND trimmed to the fat budget
          // (solving 0.11*E + meatFat*(remP - 0.106*E)/meatProt <= targetF - riceF
          // for E), and the remainder goes to camel (28% P, 3% F) or beef
          // (26.3% P, 6.8% F). When NO meat passes the gate (vegetarian /
          // red-meat exclusion / gout), the original omelette is kept exactly
          // as-is: never invent a protein, never trade a fat overshoot for a
          // protein shortfall. If eggs are refused too, no protein is forced
          // — the file's existing convention (as in the breakfast top-up) is
          // to serve none rather than a wrong food.
          const lunchMeat = isFoodClinicallySafe("CAMEL_MEAT_LEAN", allergenContext)
            ? { code: "CAMEL_MEAT_LEAN", name_ar: "لحم حاشي (إبل) هبرة خالي الشحم متبل بالبهارات العربية", name_en: "Extra Lean Camel Meat (Hashi)", protD: 0.28, fatD: 0.03, kcalD: 1.40 }
            : isFoodClinicallySafe("LEAN_BEEF", allergenContext)
              ? { code: "LEAN_BEEF", name_ar: "لحم بقري مفروم/ستيك قليل الدسم (95/5)", name_en: "Lean Beef (95/5)", protD: 0.263, fatD: 0.068, kcalD: 1.74 }
              : null;
          if (!lunchMeat) {
            const eggGrams = Math.round(remP / 0.106);
            protF = Math.round(eggGrams * 0.11);
            items.push({
              food_code: "EGGS_OMELETTE",
              name_ar: "بيض كامل مسلوق أو أومليت بالخضار",
              name_en: "Whole Eggs (Boiled / Omelette)",
              category: "PROTEIN",
              portion_g: eggGrams,
              household_measurement: `${eggGrams} جم (حوالي ${Math.max(1, Math.round(eggGrams / 50))} بيضة)`,
              protein_g: remP,
              carb_g: Math.round(eggGrams * 0.006),
              fat_g: protF,
              calories_kcal: Math.round(eggGrams * 1.44),
              swaps: generateSmartSwaps("PROTEIN", eggGrams, "EGGS_OMELETTE", "LUNCH", 10, allergenContext),
            });
          } else {
            const fatBudget = targetF - riceF;
            const denom = 0.11 - (lunchMeat.fatD * 0.106) / lunchMeat.protD;
            let splitEggGrams = Math.floor((fatBudget - (lunchMeat.fatD * remP) / lunchMeat.protD) / denom);
            splitEggGrams = Math.max(0, Math.min(250, splitEggGrams));
            // P0-A7: eggs must never overshoot the protein remainder, or the
            // meat remainder goes negative and a negative portion is served.
            splitEggGrams = Math.min(splitEggGrams, Math.floor(remP / 0.106));
            if (splitEggGrams < 55) splitEggGrams = 0; // less than one egg: meat-only is cleaner than a token egg
            const splitEggP = Math.round(splitEggGrams * 0.106);
            const splitEggF = Math.round(splitEggGrams * 0.11);
            const meatP = remP - splitEggP;
            const meatGrams = Math.round(meatP / lunchMeat.protD);
            const meatF = Math.round(meatGrams * lunchMeat.fatD);
            protF = splitEggF + meatF;
            if (splitEggGrams > 0) {
              items.push({
                food_code: "EGGS_OMELETTE",
                name_ar: "بيض كامل مسلوق أو أومليت بالخضار",
                name_en: "Whole Eggs (Boiled / Omelette)",
                category: "PROTEIN",
                portion_g: splitEggGrams,
                household_measurement: `${splitEggGrams} جم (حوالي ${Math.max(1, Math.round(splitEggGrams / 50))} بيضة)`,
                protein_g: splitEggP,
                carb_g: Math.round(splitEggGrams * 0.006),
                fat_g: splitEggF,
                calories_kcal: Math.round(splitEggGrams * 1.44),
                swaps: generateSmartSwaps("PROTEIN", splitEggGrams, "EGGS_OMELETTE", "LUNCH", 10, allergenContext),
              });
            }
            // P0-A7: with eggs covering the whole remainder there is no meat
            // portion left; a 0 g item (let alone a negative one) is never pushed.
            if (meatGrams > 0) items.push({
              food_code: lunchMeat.code,
              name_ar: lunchMeat.name_ar,
              name_en: lunchMeat.name_en,
              category: "PROTEIN",
              portion_g: meatGrams,
              household_measurement: `${meatGrams} جم مطبوخ (قطع هبرة بدون شحم)`,
              protein_g: meatP,
              carb_g: 0,
              fat_g: meatF,
              calories_kcal: Math.round(meatGrams * lunchMeat.kcalD),
              swaps: generateSmartSwaps("PROTEIN", meatGrams, lunchMeat.code, "LUNCH", 10, allergenContext),
            });
          }
        }

        // Fat Source: Olive Oil
        const remF = Math.max(0, targetF - protF - riceF);
        // Minimum real portion: dropTokenPortions removes oil below 5 g, so a
        // 1-4 g serving silently loses its fat and its kcal. Clamp 3-4 g up to
        // 5 g (fat overshoot <= 2 g, inside the trim rounding slack, so the
        // trim leaves it); skip 1-2 g entirely instead of serving a token.
        let oilGrams = Math.round(remF);
        if (oilGrams > 0 && oilGrams < 3) oilGrams = 0;
        else if (oilGrams > 0 && oilGrams < 5) oilGrams = 5;
        if (oilGrams > 0) {
          items.push({
            food_code: "OLIVE_OIL",
            name_ar: "زيت زيتون بكر ممتاز للطهي والتتبيل",
            name_en: "Extra Virgin Olive Oil",
            category: "FATS",
            portion_g: oilGrams,
            household_measurement: `${oilGrams} جم (1 ملعقة طعام كبيرة)`,
            protein_g: 0,
            carb_g: 0,
            fat_g: oilGrams,
            calories_kcal: oilGrams * 9,
            swaps: [],
          });
        }

      } else if (mealNum === 3) {
        // DINNER
        recipeNameAr = "وجبة العشاء (صدور دجاج مشوية مع بطاطس مشوية وسلطة)";
        recipeConceptDesc = "وجبة عشاء مريحة للهضم غنية بالبروتين الصافي والكاربوهيدرات النظيفة لدعم الاستشفاء.";

        // Salad (150g = 2g P, 4g C, 25 kcal)
        items.push({
          food_code: "MEDITERRANEAN_SALAD",
          name_ar: "طبق سلطة خضراء مشكل بالخضار الورقي (جرجير، خيار، طماطم)",
          name_en: "Leafy Green Mediterranean Salad",
          category: "VEGGIES",
          portion_g: 150,
          household_measurement: "طبق سلطة خضراء متوسط",
          protein_g: 2,
          carb_g: 4,
          fat_g: 0,
          calories_kcal: 25,
          swaps: [],
        });

        // Carb Source (Potatoes or Baladi Bread)
        const remC = Math.max(5, targetC - 4);
        let carbP = 0;
        let carbF = 0;

        if (isGlutenExcluded) {
          const potatoGrams = Math.round(remC / 0.20);
          carbP = Math.round(potatoGrams * 0.02);
          items.push({
            food_code: "ROASTED_POTATOES",
            name_ar: "بطاطس ودجز مشوية بالأعشاب في الإيرفراير (خالية من الجلوتين)",
            name_en: "Air-Fryer Herb Roasted Potatoes (Gluten-Free)",
            category: "CARBS",
            portion_g: potatoGrams,
            household_measurement: `${potatoGrams} جم (حوالي ${Math.round(potatoGrams / 150)} ثمرات بطاطس مشوية بالأعشاب)`,
            protein_g: carbP,
            carb_g: remC,
            fat_g: 0,
            calories_kcal: Math.round(potatoGrams * 0.9),
            swaps: generateSmartSwaps("CARBS", potatoGrams, "ROASTED_POTATOES", "DINNER", 10, allergenContext),
          });
        } else {
          const breadGrams = Math.round(remC / 0.52);
          carbP = Math.round(breadGrams * 0.09);
          carbF = Math.round(breadGrams * 0.01);
          const baladiLoaves = (breadGrams / 85).toFixed(1);
          items.push({
            food_code: "BALADI_BREAD",
            name_ar: "خبز بلدي مصري بالردة",
            name_en: "Baladi Bread",
            category: "CARBS",
            portion_g: breadGrams,
            household_measurement: `${breadGrams} جم (~${baladiLoaves} رغيف بلدي)`,
            protein_g: carbP,
            carb_g: remC,
            fat_g: carbF,
            calories_kcal: Math.round(breadGrams * 2.6),
            swaps: generateSmartSwaps("CARBS", breadGrams, "BALADI_BREAD", "DINNER", 10, allergenContext),
          });
        }

        // Protein Source: Chicken Breast / Cottage Cheese (capped 150g) + Tuna
        // B23-32: the true remainder (no 15 g floor) is what the floored
        // piece must fit — see the anchor gate at the chicken branch below.
        const trueRemP = targetP - 2 - carbP;
        const remP = Math.max(15, trueRemP);
        let protF = 0;

        if (isLowBudget && !isDairyExcluded && !isFishExcluded && !isGout && remP >= 45) {
          // Multi-component economic dinner: 150g cottage cheese (CAPPED) + Canned Tuna
          const cheeseGrams = 150; // Capped strictly at 150g
          const cheeseP = 18;
          const cheeseF = 2.2;
          items.push({
            food_code: "COTTAGE_CHEESE",
            name_ar: "جبن قريش طبيعي متبل بزيت الزيتون والنعناع",
            name_en: "Cottage Cheese with Olive Oil (150g Cap)",
            category: "PROTEIN",
            portion_g: cheeseGrams,
            household_measurement: "150 جم (نصف كوب متبل)",
            protein_g: cheeseP,
            carb_g: 4.5,
            fat_g: cheeseF,
            calories_kcal: 112,
            swaps: [],
          });

          const tunaRemP = Math.max(15, remP - cheeseP);
          const tunaGrams = Math.round(tunaRemP / 0.26);
          const tunaF = Math.round(tunaGrams * 0.01);
          items.push({
            food_code: "CANNED_TUNA",
            name_ar: "تونة لايت قطع مصفاة بالليمون والكمون",
            name_en: "Canned Tuna in Water (Drained)",
            category: "PROTEIN",
            portion_g: tunaGrams,
            household_measurement: `${tunaGrams} جم مصفى (~${(tunaGrams / 140).toFixed(1)} علبة)`,
            protein_g: tunaRemP,
            carb_g: 0,
            fat_g: tunaF,
            calories_kcal: Math.round(tunaGrams * 1.15),
            swaps: [],
          });
          protF = cheeseF + tunaF;

        } else if (!isPoultryExcluded) {
          // B23-32: floor the anchor at 50 g (cooked) and label the protein
          // from the portion actually served (grams x 0.31), like lunch
          // and breakfast (B10-2).
          // Gate (same as lunch): a 50 g piece carries 16 g protein; when
          // the meal's true remainder is smaller than that by more than the
          // trim's rounding slack (3 g), the piece does not fit this meal
          // and the anchor stays unfloored, so the trim -> token-drop ->
          // rescue chain right-sizes it as on the base head (X14 dinner:
          // true remainder 8 g, rescue beef).
          const rawGrams = Math.round(remP / 0.31);
          const flooredGrams = Math.max(CHICKEN_BREAST_MIN_G, rawGrams);
          const chickenGrams = (Math.round(flooredGrams * 0.31) - trueRemP > TRIM_ROUNDING_G)
            ? rawGrams
            : flooredGrams;
          const chkP = Math.round(chickenGrams * 0.31);
          protF = Math.round(chickenGrams * 0.03);
          items.push({
            food_code: "CHICKEN_BREAST",
            name_ar: "صدور دجاج مشوية خفيفة للعشاء",
            name_en: "Grilled Chicken Breast",
            category: "PROTEIN",
            portion_g: chickenGrams,
            household_measurement: `${chickenGrams} جم وزن مطبوخ (حجم كف اليد)`,
            protein_g: chkP,
            carb_g: 0,
            fat_g: protF,
            calories_kcal: Math.round(chickenGrams * 1.65),
            swaps: generateSmartSwaps("PROTEIN", chickenGrams, "CHICKEN_BREAST", "DINNER", 10, allergenContext),
          });
        } else if (!isDairyExcluded) {
          // If dairy only, cap cottage cheese at 150g and add egg whites/Greek yogurt if needed
          const cheeseGrams = 150;
          protF = 2.2;
          items.push({
            food_code: "COTTAGE_CHEESE",
            name_ar: "جبن قريش طبيعي متبل بزيت الزيتون والزعتر (150 جم)",
            name_en: "Seasoned Cottage Cheese (150g Cap)",
            category: "PROTEIN",
            portion_g: cheeseGrams,
            household_measurement: "150 جم (نصف كوب متبل)",
            protein_g: Math.min(18, remP),
            carb_g: 4.5,
            fat_g: protF,
            calories_kcal: 112,
            swaps: [],
          });
          // The 150 g cheese cap cannot carry a large dinner target on its own
          // (cheese gives at most 18 g): when the remaining protein is still
          // more than 6 g short, top up with the same camel/beef fallbacks the
          // branches below use, gated by isFoodClinicallySafe. The fat step
          // below shrinks the oil to absorb the added fat (protF updated), and
          // a client for whom both are unsafe keeps the cheese-only meal —
          // nothing is forced.
          const cheeseP = Math.min(18, remP);
          const topUpP = remP - cheeseP;
          if (topUpP > 6) {
            if (isFoodClinicallySafe("CAMEL_MEAT_LEAN", allergenContext)) {
              const camelGrams = Math.round(topUpP / 0.28);
              protF += Math.round(camelGrams * 0.03);
              items.push({
                food_code: "CAMEL_MEAT_LEAN",
                name_ar: "لحم حاشي (إبل) هبرة خالي الشحم متبل بالبهارات العربية",
                name_en: "Extra Lean Camel Meat (Hashi)",
                category: "PROTEIN",
                portion_g: camelGrams,
                household_measurement: `${camelGrams} جم مطبوخ (قطع هبرة بدون شحم)`,
                protein_g: topUpP,
                carb_g: 0,
                fat_g: Math.round(camelGrams * 0.03),
                calories_kcal: Math.round(camelGrams * 1.40),
                swaps: generateSmartSwaps("PROTEIN", camelGrams, "CAMEL_MEAT_LEAN", "DINNER", 10, allergenContext),
              });
            } else if (isFoodClinicallySafe("LEAN_BEEF", allergenContext)) {
              const beefGrams = Math.round(topUpP / 0.263);
              protF += Math.round(beefGrams * 0.068);
              items.push({
                food_code: "LEAN_BEEF",
                name_ar: "لحم بقري مفروم/ستيك قليل الدسم (95/5)",
                name_en: "Lean Beef (95/5)",
                category: "PROTEIN",
                portion_g: beefGrams,
                household_measurement: `${beefGrams} جم مطبوخ (حجم كف اليد)`,
                protein_g: topUpP,
                carb_g: 0,
                fat_g: Math.round(beefGrams * 0.068),
                calories_kcal: Math.round(beefGrams * 1.74),
                swaps: generateSmartSwaps("PROTEIN", beefGrams, "LEAN_BEEF", "DINNER", 10, allergenContext),
              });
            }
          }
        } else if (isFoodClinicallySafe("CAMEL_MEAT_LEAN", allergenContext)) {
          // A client who refuses poultry and cannot eat dairy must still get a
          // dinner protein: extra-lean camel (28% P, 3% F, DINNER-suitable) is
          // the first fallback because a ~115 g portion carries the meal's
          // protein without creating another oversized omelette (Stage B
          // owns omelette size). Gout, red-meat exclusion, vegan routing and
          // dislikes are all enforced by isFoodClinicallySafe, so no new
          // eligibility logic is invented here. The fat step below shrinks
          // the oil to absorb the meat's fat, so the meal still lands.
          const camelGrams = Math.round(remP / 0.28);
          protF = Math.round(camelGrams * 0.03);
          items.push({
            food_code: "CAMEL_MEAT_LEAN",
            name_ar: "لحم حاشي (إبل) هبرة خالي الشحم متبل بالبهارات العربية",
            name_en: "Extra Lean Camel Meat (Hashi)",
            category: "PROTEIN",
            portion_g: camelGrams,
            household_measurement: `${camelGrams} جم مطبوخ (قطع هبرة بدون شحم)`,
            protein_g: remP,
            carb_g: 0,
            fat_g: protF,
            calories_kcal: Math.round(camelGrams * 1.40),
            swaps: generateSmartSwaps("PROTEIN", camelGrams, "CAMEL_MEAT_LEAN", "DINNER", 10, allergenContext),
          });
        } else if (isFoodClinicallySafe("LEAN_BEEF", allergenContext)) {
          // Same fallback for a client who dislikes camel specifically:
          // lean beef (26.3% P, 6.8% F). The fat step below absorbs it.
          const beefGrams = Math.round(remP / 0.263);
          protF = Math.round(beefGrams * 0.068);
          items.push({
            food_code: "LEAN_BEEF",
            name_ar: "لحم بقري مفروم/ستيك قليل الدسم (95/5)",
            name_en: "Lean Beef (95/5)",
            category: "PROTEIN",
            portion_g: beefGrams,
            household_measurement: `${beefGrams} جم مطبوخ (حجم كف اليد)`,
            protein_g: remP,
            carb_g: 0,
            fat_g: protF,
            calories_kcal: Math.round(beefGrams * 1.74),
            swaps: generateSmartSwaps("PROTEIN", beefGrams, "LEAN_BEEF", "DINNER", 10, allergenContext),
          });
        } else if (!isEggsExcluded) {
          // Last resort, mirroring the lunch fix: an eggs omelette
          // (10.6% P, 11% F). The fat step below absorbs the extra fat by
          // shrinking the oil. If eggs are refused too, no protein is
          // forced — the file's existing convention is to serve none
          // rather than a wrong food.
          // P0-A7: same 250 g cap as the lunch split; any protein shortfall
          // the cap leaves is flagged by the culinary preflight, not served
          // as a fat overshoot.
          const eggGrams = Math.min(250, Math.round(remP / 0.106));
          protF = Math.round(eggGrams * 0.11);
          items.push({
            food_code: "EGGS_OMELETTE",
            name_ar: "بيض كامل مسلوق أو أومليت بالخضار",
            name_en: "Whole Eggs (Boiled / Omelette)",
            category: "PROTEIN",
            portion_g: eggGrams,
            household_measurement: `${eggGrams} جم (حوالي ${Math.max(1, Math.round(eggGrams / 50))} بيضة)`,
            protein_g: remP,
            carb_g: Math.round(eggGrams * 0.006),
            fat_g: protF,
            calories_kcal: Math.round(eggGrams * 1.44),
            swaps: generateSmartSwaps("PROTEIN", eggGrams, "EGGS_OMELETTE", "DINNER", 10, allergenContext),
          });
        }

        // Fat Source: Olive Oil
        const remF = Math.max(0, targetF - protF - carbF);
        // Minimum real portion: dropTokenPortions removes oil below 5 g, so a
        // 1-4 g serving silently loses its fat and its kcal. Clamp 3-4 g up to
        // 5 g (fat overshoot <= 2 g, inside the trim rounding slack, so the
        // trim leaves it); skip 1-2 g entirely instead of serving a token.
        let oilGrams = Math.round(remF);
        if (oilGrams > 0 && oilGrams < 3) oilGrams = 0;
        else if (oilGrams > 0 && oilGrams < 5) oilGrams = 5;
        if (oilGrams > 0) {
          items.push({
            food_code: "OLIVE_OIL",
            name_ar: "زيت زيتون بكر ممتاز",
            name_en: "Extra Virgin Olive Oil",
            category: "FATS",
            portion_g: oilGrams,
            household_measurement: `${oilGrams} جم (1 ملعقة طعام كبيرة)`,
            protein_g: 0,
            carb_g: 0,
            fat_g: oilGrams,
            calories_kcal: oilGrams * 9,
            swaps: [],
          });
        }

      } else {
        // SNACK (Meal 4)
        recipeNameAr = isDairyExcluded
          ? "سناك دجاج مشوي مع بطاطا حلوة مشوية"
          : "سناك زبادي يوناني مع بطاطا حلوة مشوية";
        recipeConceptDesc = "سناك مشبع فيه بروتين ونشويات ودهون صحية، بياخد نصيبه من أكل اليوم.";

        // Q28 snack-share fix (2026-11-05): size the snack jointly, not food
        // by food. The old order sized nuts from the full fat target, sweet
        // potato from the full carb target minus nuts, and yogurt from what
        // was left, so the protein foods' own carbs and fat (yogurt ~9 g
        // carbs, cottage ~5 g) landed on top of items already sized to the
        // full targets. The plate ran +5-7 g carbs and +30-70 kcal over in
        // 19 of 20 clients, and trim could only cut a third of one donor.
        // Now protein is sized first, nuts from the fat the protein foods
        // leave, and sweet potato from the carbs nuts and protein foods
        // leave; the oil tops up only the fat still missing. Densities come
        // from the canonical table (yogurt 59 kcal/100 g, not the hardcoded
        // 70 that alone added ~30 kcal to a 320 g tub).
        const kidneyProteinCapped = Boolean(universalTargets.clinical_guardrails?.kidney_protein_capped);
        const nutCode = kidneyProteinCapped ? null : isNutsExcluded ? "HEMP_CHIA_SEEDS" : "RAW_ALMONDS";
        const nutFood = nutCode && isFoodClinicallySafe(nutCode, allergenContext) ? FOOD_SWAP_DATABASE[nutCode] : null;
        // First pass: nuts sized from the full fat target, only to estimate
        // the protein and carbs they bring into the protein sizing below.
        const nutEstGrams = nutFood ? Math.min(SNACK_NUT_MAX_G, Math.round((Math.max(0, targetF) / nutFood.fat_per_100g) * 100)) : 0;
        const nutEstMacros = nutEstGrams > 0 ? {
          protein_g: Math.round((nutEstGrams * nutFood.protein_per_100g) / 100),
          carb_g: Math.round((nutEstGrams * nutFood.carb_per_100g) / 100),
          fat_g: Math.round((nutEstGrams * nutFood.fat_per_100g) / 100),
        } : { protein_g: 0, carb_g: 0, fat_g: 0 };
        // The potato will be sized to the carbs left after nuts, so its
        // protein is ~2 g per 21 g of those carbs.
        const sweetPotatoEntry = FOOD_SWAP_DATABASE.SWEET_POTATO;
        const potatoEstGrams = Math.round(Math.max(0, targetC - nutEstMacros.carb_g) / (sweetPotatoEntry.carb_per_100g / 100));
        const potatoEstProtein = Math.round(potatoEstGrams * (sweetPotatoEntry.protein_per_100g / 100));

        // Protein first: yogurt capped at a tub and a half, then cottage
        // cheese (or powder) for the rest — or chicken when dairy is out.
        // The yogurt is sized from the estimated nuts; the second protein
        // food is sized below, after the final nuts are known, because the
        // nuts shrink once the protein foods take their fat — sizing it from
        // the estimate left the snack 3-4 g short on protein.
        const remP = Math.max(10, targetP - potatoEstProtein - nutEstMacros.protein_g);
        const yogurtEntry = FOOD_SWAP_DATABASE.GREEK_YOGURT;
        const chickenEntry = FOOD_SWAP_DATABASE.CHICKEN_BREAST;
        let yogurtGrams = 0;
        let yogurtProtein = 0;
        let yogurtCarb = 0;
        let yogurtFat = 0;
        let secondCode = null;
        let secondFood = null;
        let secondGrams = 0;
        let secondProtein = 0;
        let secondCarb = 0;
        let secondFat = 0;
        let chickenGrams = 0;
        let chickenFat = 0;
        if (!isDairyExcluded) {
          // Protein above a tub and a half of yogurt goes to a scoop of powder (or a second protein
          // food when the client has no powder), instead of 370 g of yogurt in one sitting.
          const wholeYogurtGrams = Math.round(remP / (yogurtEntry.protein_per_100g / 100));
          yogurtGrams = Math.min(SNACK_YOGURT_COMFORTABLE_G, wholeYogurtGrams);
          yogurtProtein = Math.round((yogurtGrams * yogurtEntry.protein_per_100g) / 100);
          yogurtCarb = Math.round((yogurtGrams * yogurtEntry.carb_per_100g) / 100);
          yogurtFat = Math.round((yogurtGrams * yogurtEntry.fat_per_100g) / 100);
          // Food before a supplement: the intake never asks whether the client keeps protein powder
          // at home, so the snack reaches for cottage cheese first - a food everybody has - and only
          // falls back to a scoop when cheese is out of the question.
          const secondProteinGEst = Math.max(0, remP - yogurtProtein);
          if (secondProteinGEst >= 5) {
            const powderCode = proteinPowderAvailable
              ? (isDairyExcluded || isVegan ? "PEA_RICE_PROTEIN_POWDER" : "WHEY_PROTEIN")
              : null;
            secondCode = isFoodClinicallySafe("COTTAGE_CHEESE", allergenContext)
              ? "COTTAGE_CHEESE"
              : (powderCode && isFoodClinicallySafe(powderCode, allergenContext) ? powderCode : null);
            secondFood = secondCode ? FOOD_SWAP_DATABASE[secondCode] : null;
          }
        } else {
          // B23-32: floor the snack anchor at 50 g (cooked), like lunch and
          // dinner — a 32 g chicken snack is the same sliver nobody weighs.
          chickenGrams = Math.max(CHICKEN_BREAST_MIN_G, Math.round(remP / (chickenEntry.protein_per_100g / 100)));
          chickenFat = Math.round((chickenGrams * chickenEntry.fat_per_100g) / 100);
        }

        // Nuts, final: only the fat the protein foods leave behind. The
        // second food's fat is estimated here (its exact grams are sized
        // below, after the final nuts); the oil step at the end tops up
        // whatever fat is still missing, so the estimate only has to be
        // close, not exact.
        const secondFatEst = secondFood
          ? Math.round((Math.round((Math.max(0, remP - yogurtProtein) / secondFood.protein_per_100g) * 100) * secondFood.fat_per_100g) / 100)
          : 0;
        const proteinFoodsFatBeforeSecond = yogurtFat + chickenFat + secondFatEst;
        // B4-3 (B1): let — the sweet-potato minimum below may trim the nuts.
        let nutGrams = nutFood ? Math.min(SNACK_NUT_MAX_G, Math.round((Math.max(0, targetF - proteinFoodsFatBeforeSecond) / nutFood.fat_per_100g) * 100)) : 0;
        let nutMacros = nutGrams > 0 ? {
          protein_g: Math.round((nutGrams * nutFood.protein_per_100g) / 100),
          carb_g: Math.round((nutGrams * nutFood.carb_per_100g) / 100),
          fat_g: Math.round((nutGrams * nutFood.fat_per_100g) / 100),
        } : { protein_g: 0, carb_g: 0, fat_g: 0 };

        // B23-32 rebalance: the floored chicken carries up to ~6 g more
        // protein than the remainder it was sized from (50 g x 0.31 = 16 g
        // against a 10 g remainder). Take that extra protein out of the
        // nuts — the snack's other protein-bearing item, the same source
        // the sweet-potato resize below already cuts — and recompute their
        // macros before the potato is sized from them. The oil top-up at
        // the end restores the fat the cut nuts no longer carry. When there
        // are no nuts to cut (kidney-capped), the excess is left for the
        // trim + day reconciliation, which absorb a few grams.
        // Threshold: only rebalance when the overshoot exceeds the trim's
        // rounding slack (3 g). Nuts are ~21% protein, so cutting 1 g of
        // protein costs ~5 g of nuts (~30 kcal, ~3 g fat) — and a 3 g fat
        // gap is too small for the oil top-up to restore reliably (its oil
        // is dropped downstream as a token). C06's snack proved it: a 1 g
        // overshoot cut the nuts 6 g -> 1 g, the snack fell 422 -> 394 kcal
        // and its kcal check flipped PASS -> REVIEW. A 1-3 g overshoot is
        // rounding the trim absorbs; the nuts are only cut for a real one.
        if (isDairyExcluded && chickenGrams > 0 && nutGrams > 0 && nutFood) {
          const chickenProtein = Math.round(chickenGrams * (chickenEntry.protein_per_100g / 100));
          const extraProtein = chickenProtein - remP;
          if (extraProtein > TRIM_ROUNDING_G) {
            const nutCutG = Math.min(nutGrams, Math.round(extraProtein / (nutFood.protein_per_100g / 100)));
            if (nutCutG > 0) {
              nutGrams -= nutCutG;
              nutMacros = {
                protein_g: Math.round((nutGrams * nutFood.protein_per_100g) / 100),
                carb_g: Math.round((nutGrams * nutFood.carb_per_100g) / 100),
                fat_g: Math.round((nutGrams * nutFood.fat_per_100g) / 100),
              };
            }
          }
        }

        // Second protein food, sized from the final nuts: what the yogurt
        // and the nuts actually carry, not the first-pass estimate.
        if (secondFood) {
          const secondProteinG = Math.max(0, targetP - potatoEstProtein - nutMacros.protein_g - yogurtProtein);
          if (secondProteinG >= 5) {
            secondGrams = Math.round((secondProteinG / secondFood.protein_per_100g) * 100);
            secondProtein = Math.round((secondGrams * secondFood.protein_per_100g) / 100);
            secondCarb = Math.round((secondGrams * secondFood.carb_per_100g) / 100);
            secondFat = Math.round((secondGrams * secondFood.fat_per_100g) / 100);
          }
        }

        // Sweet potato, final: only the carbs nuts and protein foods leave.
        const proteinFoodsFat = yogurtFat + secondFat + chickenFat;
        const proteinFoodsCarb = yogurtCarb + secondCarb;
        const remC = Math.max(0, targetC - nutMacros.carb_g - proteinFoodsCarb);
        const sweetPotatoGrams = Math.round(remC / (sweetPotatoEntry.carb_per_100g / 100));
        let sweetPotatoFat = Math.round((sweetPotatoGrams * sweetPotatoEntry.fat_per_100g) / 100);

        // B4-3 (B1) rebalance rule, stated before the edit: a sweet potato
        // below the 50 g real-portion minimum is a token — dropTokenPortions
        // deletes it and the snack loses the whole potato (~35 kcal: C07/C19/
        // C09 m4 -35/-34/-29). Size it to 50 g and take the extra kcal from
        // the NUTS (primary): nutCutG = round(extraKcal / nutKcalPerGram),
        // capped at the nuts on the plate, nutMacros recomputed from the
        // new grams. The oil top-up for the fat the nuts no longer carry is
        // 1-2 g, itself a token dropped by dropTokenPortions, so the cut
        // stands. Fallback when the snack has no nuts: cut the YOGURT
        // instead (same math, floor 50 g yogurt). A sub-kcal extra (potato
        // 45-49 g) still resizes when a rebalance source exists. The 50 g
        // minimum itself (MIN_REAL_PORTION_G) is never lowered. All potato
        // macro fields are recomputed from 50 g — the old code set carb_g
        // to remC, which would understate the carbs by ~2 g after resizing.
        //
        // CARB GATE (found by the matrix re-run): the resize is only safe
        // when the resized snack's carbs stay inside the trim's tolerance.
        // trimMealsToTarget cuts a CARBS donor when the meal's carbs sit
        // >= TRIM_ROUNDING_G (3 g) over target, and the potato is the
        // snack's only CARBS donor — so a resize that leaves the snack
        // 3+ g over its carb target gets cut back to ~35 g and deleted
        // as a token, while the nut cut stands: C09 went -29 -> -55.
        // C09's snack carb target is 15 g and the yogurt alone carries
        // 7 g, so a 50 g potato (10 g carbs) can never fit there — that
        // is a portion-solver/meal-distribution question for batch 5,
        // not a snack-builder one. When the gate blocks, the potato AND
        // the nuts stay exactly as the builder sized them (no regression:
        // C09 stays -29, its base value).
        let potatoGrams = sweetPotatoGrams;
        let potatoCarbG = remC;
        if (sweetPotatoGrams > 0 && sweetPotatoGrams < 50) {
          const extraKcal = (50 - sweetPotatoGrams) * (sweetPotatoEntry.kcal_per_100g / 100);
          const nutKcalPerG = (nutFood?.kcal_per_100g || 0) / 100;
          const potatoCarbG50 = Math.round((50 * sweetPotatoEntry.carb_per_100g) / 100);
          // Tentative rebalance: work out the post-cut values first, then
          // check the carb gate before mutating anything.
          let newNutGrams = nutGrams;
          let newNutMacros = nutMacros;
          let newYogurtGrams = yogurtGrams;
          let newYogurtProtein = yogurtProtein;
          let newYogurtCarb = yogurtCarb;
          let newYogurtFat = yogurtFat;
          let rebalanced = false;
          if (nutGrams > 0 && nutKcalPerG > 0) {
            const nutCutG = Math.min(nutGrams, Math.round(extraKcal / nutKcalPerG));
            newNutGrams = nutGrams - nutCutG;
            newNutMacros = {
              protein_g: Math.round((newNutGrams * nutFood.protein_per_100g) / 100),
              carb_g: Math.round((newNutGrams * nutFood.carb_per_100g) / 100),
              fat_g: Math.round((newNutGrams * nutFood.fat_per_100g) / 100),
            };
            rebalanced = true;
          } else if (yogurtGrams > 50) {
            const yogurtCutG = Math.min(
              yogurtGrams - 50,
              Math.round(extraKcal / (yogurtEntry.kcal_per_100g / 100)),
            );
            newYogurtGrams = yogurtGrams - yogurtCutG;
            newYogurtProtein = Math.round((newYogurtGrams * yogurtEntry.protein_per_100g) / 100);
            newYogurtCarb = Math.round((newYogurtGrams * yogurtEntry.carb_per_100g) / 100);
            newYogurtFat = Math.round((newYogurtGrams * yogurtEntry.fat_per_100g) / 100);
            rebalanced = true;
          }
          if (rebalanced) {
            const postResizeCarbs = newYogurtCarb + secondCarb + newNutMacros.carb_g + potatoCarbG50;
            if (Math.round(postResizeCarbs - targetC) < 3) {
              nutGrams = newNutGrams;
              nutMacros = newNutMacros;
              yogurtGrams = newYogurtGrams;
              yogurtProtein = newYogurtProtein;
              yogurtCarb = newYogurtCarb;
              yogurtFat = newYogurtFat;
              potatoGrams = 50;
              potatoCarbG = potatoCarbG50;
              sweetPotatoFat = Math.round((50 * sweetPotatoEntry.fat_per_100g) / 100);
            }
          }
        }

        // B7-2 — compensating second-starch growth (diabetic ceiling).
        // The snack's only starch besides the sweet potato is ROLLED_OATS:
        // it is the first swap the potato itself offers, it is LOW glycemic
        // so it survives the diabetic filter, and it is the starch the split
        // pass already grows today. The split grows it AFTER the plate is
        // built, so its fat (3 g on a 56 g portion) lands unbudgeted and the
        // fat trim clips it back — that is why the pin snack stops at 77 g
        // of 90 g. Capping the potato here lets the builder budget the
        // replacement instead: the oats grow in the builder, the nuts give
        // back the oats' fat (the oil top-up is already zero here), and the
        // yogurt is re-sized to the protein still missing, so the plate
        // lands exactly on protein, carbs and fat. The oats are only added
        // when clinically safe for this client (a coeliac client gets no
        // oats — they are not gluten-free — and the snack stays as before).
        let oatsGrams = 0;
        let oatsProtein = 0;
        let oatsCarb = 0;
        let oatsFat = 0;
        let oatsEntry = null;
        if (isDiabetic && potatoGrams > DIABETIC_POTATO_PORTION_G
          && isFoodClinicallySafe("ROLLED_OATS", allergenContext)) {
          oatsEntry = FOOD_SWAP_DATABASE.ROLLED_OATS;
          const oatsCarbPerG = oatsEntry.carb_per_100g / 100;
          const oatsProteinPerG = oatsEntry.protein_per_100g / 100;
          const oatsFatPerG = oatsEntry.fat_per_100g / 100;
          const oatsKcalPerG = oatsEntry.kcal_per_100g / 100;
          const sizeOats = (carbsLeft) => {
            const grams = Math.max(0, Math.round(carbsLeft / oatsCarbPerG));
            return {
              grams,
              protein: Math.round(grams * oatsProteinPerG),
              carb: Math.round(grams * oatsCarbPerG),
              fat: Math.round(grams * oatsFatPerG),
              kcal: Math.round(grams * oatsKcalPerG),
            };
          };
          const shrinkNutsForFat = (fatG) => {
            if (!(fatG > 0) || !(nutGrams > 0) || !nutFood) return;
            const cut = Math.min(nutGrams, Math.round(fatG / (nutFood.fat_per_100g / 100)));
            if (cut <= 0) return;
            nutGrams -= cut;
            nutMacros = {
              protein_g: Math.round((nutGrams * nutFood.protein_per_100g) / 100),
              carb_g: Math.round((nutGrams * nutFood.carb_per_100g) / 100),
              fat_g: Math.round((nutGrams * nutFood.fat_per_100g) / 100),
            };
          };
          // Cap the potato at its diabetic ceiling; the split pass would do
          // this anyway, but capping here lets the builder budget the rest.
          potatoGrams = DIABETIC_POTATO_PORTION_G;
          potatoCarbG = Math.round((potatoGrams * sweetPotatoEntry.carb_per_100g) / 100);
          sweetPotatoFat = Math.round((potatoGrams * sweetPotatoEntry.fat_per_100g) / 100);
          const potatoProtein = Math.round(potatoGrams * (sweetPotatoEntry.protein_per_100g / 100));
          // First pass: oats from the carbs the capped potato cannot carry.
          let oats = sizeOats(remC - potatoCarbG);
          // The oats carry fat the snack did not budget: take it from the
          // nuts, the snack's discretionary fat.
          shrinkNutsForFat(oats.fat);
          // The oats also carry protein: re-size the yogurt (dairy path
          // only) to the protein still missing, so the plate stays exactly
          // on its protein target. A need below 5 g is a token, not a
          // portion — the yogurt stays as sized and the trim handles it.
          if (!isDairyExcluded && yogurtGrams > 0) {
            const yogurtNeed = Math.max(0, targetP - potatoProtein - oats.protein - nutMacros.protein_g - secondProtein);
            if (yogurtNeed >= 5) {
              yogurtGrams = Math.round(yogurtNeed / (yogurtEntry.protein_per_100g / 100));
              yogurtProtein = Math.round((yogurtGrams * yogurtEntry.protein_per_100g) / 100);
              yogurtCarb = Math.round((yogurtGrams * yogurtEntry.carb_per_100g) / 100);
              yogurtFat = Math.round((yogurtGrams * yogurtEntry.fat_per_100g) / 100);
            }
          }
          // Second pass: the nut shrink and the yogurt resize moved the
          // carbs the oats must carry; re-size once from the fresh remainder.
          const freshRemC = Math.max(0, targetC - nutMacros.carb_g - yogurtCarb - secondCarb);
          const oats2 = sizeOats(freshRemC - potatoCarbG);
          if (oats2.fat > oats.fat) shrinkNutsForFat(oats2.fat - oats.fat);
          oats = oats2;
          oatsGrams = oats.grams;
          oatsProtein = oats.protein;
          oatsCarb = oats.carb;
          oatsFat = oats.fat;
        }

        if (potatoGrams > 0) {
          items.push({
            food_code: "SWEET_POTATO",
            name_ar: "بطاطا حلوة مشوية مع نصف تفاحة طازجة",
            name_en: "Baked Sweet Potato & Apple",
            category: "CARBS",
            portion_g: potatoGrams,
            household_measurement: `${potatoGrams} جم مشوية`,
            protein_g: Math.round(potatoGrams * (sweetPotatoEntry.protein_per_100g / 100)),
            carb_g: potatoCarbG,
            fat_g: sweetPotatoFat,
            calories_kcal: Math.round((potatoGrams * sweetPotatoEntry.kcal_per_100g) / 100),
            swaps: generateSmartSwaps("CARBS", potatoGrams, "SWEET_POTATO", "SNACK", 5, allergenContext),
          });
        }

        // B7-2: the compensating second starch, grown in the builder so its
        // fat and protein are budgeted before the plate is served.
        if (oatsGrams > 0 && oatsEntry) {
          items.push({
            food_code: "ROLLED_OATS",
            name_ar: "شوفان كامل الحبة",
            name_en: "Whole Rolled Oats",
            category: "CARBS",
            portion_g: oatsGrams,
            household_measurement: `${oatsGrams} جم جاف`,
            protein_g: oatsProtein,
            carb_g: oatsCarb,
            fat_g: oatsFat,
            calories_kcal: Math.round((oatsGrams * oatsEntry.kcal_per_100g) / 100),
            swaps: generateSmartSwaps("CARBS", oatsGrams, "ROLLED_OATS", "SNACK", 0, allergenContext),
          });
        }

        if (!isDairyExcluded) {
          items.push({
            food_code: "GREEK_YOGURT",
            name_ar: "زبادي يوناني طبيعي قليل الدسم عالي البروتين",
            name_en: "Greek Yogurt",
            category: "PROTEIN",
            portion_g: yogurtGrams,
            household_measurement: `${yogurtGrams} جم (${(yogurtGrams / 170).toFixed(1)} علبة كبيرة)`,
            protein_g: yogurtProtein,
            carb_g: yogurtCarb,
            fat_g: yogurtFat,
            calories_kcal: Math.round((yogurtGrams * yogurtEntry.kcal_per_100g) / 100),
            swaps: generateSmartSwaps("PROTEIN", yogurtGrams, "GREEK_YOGURT", "SNACK", 0, allergenContext),
          });

          if (secondFood && secondGrams > 0) {
            items.push({
              food_code: secondCode,
              name_ar: secondFood.name_ar,
              name_en: secondFood.name_en,
              category: "PROTEIN",
              portion_g: secondGrams,
              household_measurement: secondCode === "COTTAGE_CHEESE" ? `${secondGrams} جم` : `${secondGrams} جم (سكوب)`,
              protein_g: secondProtein,
              carb_g: secondCarb,
              fat_g: secondFat,
              calories_kcal: Math.round((secondGrams * (secondFood.protein_per_100g * 4 + secondFood.carb_per_100g * 4 + secondFood.fat_per_100g * 9)) / 100),
              swaps: generateSmartSwaps("PROTEIN", secondGrams, secondCode, "SNACK", 0, allergenContext),
            });
          }
        } else {
          items.push({
            food_code: "CHICKEN_BREAST",
            name_ar: "شرائح صدور دجاج مشوية خفيفة للسناك",
            name_en: "Grilled Chicken Bites",
            category: "PROTEIN",
            portion_g: chickenGrams,
            household_measurement: `${chickenGrams} جم مطبوخ`,
            // B23-32: portion-driven label (grams x density), like lunch,
            // dinner and breakfast — the floored 50 g carries 16 g, not remP.
            protein_g: Math.round(chickenGrams * (chickenEntry.protein_per_100g / 100)),
            carb_g: 0,
            fat_g: chickenFat,
            calories_kcal: Math.round((chickenGrams * chickenEntry.kcal_per_100g) / 100),
            swaps: generateSmartSwaps("PROTEIN", chickenGrams, "CHICKEN_BREAST", "SNACK", 0, allergenContext),
          });
        }

        if (nutGrams > 0) {
          const nutName = nutCode === "RAW_ALMONDS"
            ? { food_code: "RAW_ALMONDS", name_ar: "لوز نيء غير مملح" }
            : { food_code: "HEMP_CHIA_SEEDS", name_ar: "بذور الشيا وبذور دوار الشمس (بديل صحي خالي من المكسرات)" };
          items.push({
            ...nutName,
            name_en: nutFood.name_en,
            category: "FATS",
            portion_g: nutGrams,
            household_measurement: `${nutGrams} جم (حفنة صغيرة)`,
            ...nutMacros,
            calories_kcal: Math.round(nutMacros.protein_g * 4 + nutMacros.carb_g * 4 + nutMacros.fat_g * 9),
            swaps: generateSmartSwaps("FATS", nutGrams, nutCode, "SNACK", 0, allergenContext),
          });
        }
        // B10-2 (LO-1): round the snack protein UP, but only up to the
        // shortfall. Each item's true protein is portion x density; the
        // ceiling of that value is applied in priority order (yogurt,
        // potato, oats, second food, nuts) while the cumulative gain stays
        // within the snack's shortfall. A snack already at target is left
        // alone, and a snack whose items cannot cover the shortfall keeps
        // the smallest achievable remainder — the snack never overshoots
        // its target. An uncapped ceiling adds up to 3 g (one per item)
        // and moves snacks that were only 1 g short away from target.
        // The sizing variables above stay rounded; only the served labels
        // change, and the calories were computed from the rounded macros,
        // so the snack stays calorie-neutral. The dairy-excluded chicken
        // snack is excluded: its protein is the exact remainder by
        // construction, not a rounding loss.
        {
          const snackServedP = items.reduce((s, i) => s + (Number(i.protein_g) || 0), 0);
          const snackShortfall = Math.max(0, +(targetP - snackServedP).toFixed(1));
          let snackCeilGain = 0;
          const snackCeilOrder = ["GREEK_YOGURT", "SWEET_POTATO", "ROLLED_OATS", "COTTAGE_CHEESE", "WHEY_PROTEIN", "PEA_RICE_PROTEIN_POWDER", "RAW_ALMONDS", "HEMP_CHIA_SEEDS"];
          for (const code of snackCeilOrder) {
            if (snackShortfall - snackCeilGain <= 0) break;
            const item = items.find((i) => i.food_code === code);
            if (!item) continue;
            const entry = FOOD_SWAP_DATABASE[code];
            if (!entry) continue;
            // Rounded to 2 decimals first: a true value that is an exact
            // integer in real arithmetic must not ceil one higher on
            // floating-point dust (e.g. 300 g x 0.02 must stay 6, not 7).
            const trueP = Math.round((Number(item.portion_g) || 0) * (entry.protein_per_100g / 100) * 100) / 100;
            const gain = Math.ceil(trueP) - (Number(item.protein_g) || 0);
            if (gain <= 0) continue;
            if (snackCeilGain + gain > snackShortfall) continue;
            item.protein_g = Math.ceil(trueP);
            snackCeilGain = +(snackCeilGain + gain).toFixed(1);
          }
        }
        // Oil tops up only the fat still missing after every food on the plate.
        // B7-2: the compensating oats carry fat too — subtract it here, or the
        // oil would re-add the fat the nuts just gave back for the oats.
        const oilGrams = Math.round(targetF - nutMacros.fat_g - proteinFoodsFat - sweetPotatoFat - oatsFat);
        if (oilGrams > 0) {
          items.push({
            food_code: "OLIVE_OIL",
            name_ar: "زيت زيتون بكر ممتاز (على البطاطا الحلوة المشوية)",
            name_en: "Extra Virgin Olive Oil",
            category: "FATS",
            portion_g: oilGrams,
            household_measurement: `${oilGrams} جم`,
            protein_g: 0,
            carb_g: 0,
            fat_g: oilGrams,
            calories_kcal: oilGrams * 9,
            swaps: [],
          });
        }
      }
    }

    const calculatedP = items.reduce((sum, it) => sum + (it.protein_g || 0), 0);
    const calculatedC = items.reduce((sum, it) => sum + (it.carb_g || 0), 0);
    const calculatedF = items.reduce((sum, it) => sum + (it.fat_g || 0), 0);
    const calculatedKcal = items.reduce((sum, it) => sum + (it.calories_kcal || 0), 0);

    // Enrich every item with recipe_details if available. A fat item that was written without
    // alternatives gets them here - every recipe places its oil, its nuts or its avocado by hand, and
    // this is the one place that can offer the client something else for all of them at once. The
    // plates of an operated stomach keep their exact composition, swaps included.
    const mealContextForSwaps = mealNum === 1 ? "BREAKFAST" : mealNum === 2 ? "LUNCH" : mealNum === 3 ? "DINNER" : "SNACK";
    const enrichedItems = items.map(it => {
      const recipe = recipeForClient(getRecipeDetailsForFood(it.food_code), allergenContext);
      const needsFatSwaps = !fixedPortions && it?.category === "FATS" && (!Array.isArray(it.swaps) || it.swaps.length === 0);
      return {
        ...it,
        ...(needsFatSwaps
          ? { swaps: generateSmartSwaps("FATS", Number(it.portion_g) || 0, it.food_code, mealContextForSwaps, 0, allergenContext) }
          : {}),
        recipe_details: recipe || null,
      };
    });

    return {
      meal_number: mealNum,
      meal_name_ar: mealDist.meal_name_ar,
      fixed_portions: fixedPortions,
      recipe_title_ar: deriveTitleFromProtein ? (titleFromServedItems(mealNum, enrichedItems) || recipeNameAr) : recipeNameAr,
      ...(droppedCheeseNoteAr ? { meal_notes_ar: [droppedCheeseNoteAr] } : {}),
      recipe_description_ar: recipeConceptDesc,
      target_macros: {
        protein_g: targetP,
        carb_g: targetC,
        fat_g: targetF,
        calories_kcal: targetKcal,
      },
      actual_macros: {
        protein_g: Math.round(calculatedP),
        carb_g: Math.round(calculatedC),
        fat_g: Math.round(calculatedF),
        calories_kcal: Math.round(calculatedKcal),
      },
      items: enrichedItems,
    };
  });

  // Some meal templates place a food directly (an omelette for a bariatric client, bread at
  // breakfast) without asking the clinical filter. One last pass holds every generated item to the
  // same rules the candidate lists already follow.
  // Disliked vegetables and olive oil stay on the plate but leave its name (applyDislikedNames).
  // The safety/variety swaps above can change a plate's protein after its
  // title was written, so the title invariant runs last (item 6).
  return retitleMealsToServedProtein(applyDislikedNames(
    keepEquivalentSwaps(diversifyDailyProteins(enforceClinicalSafety(generatedMeals, allergenContext))),
    effectiveRaw.disliked_foods,
  ));
}

// One protein food in at most this many meals a day (chicken breast used to fill all three).
export const MAX_MEALS_PER_PROTEIN_FOOD = 2;

/**
 * Daily variety: a protein food found in more than MAX_MEALS_PER_PROTEIN_FOOD meals is changed in the
 * later meals to one of the item's own swaps - equivalent in value, already filtered for the client's
 * restrictions, dislikes and budget - that needs no oil change, is not on that plate and is used the
 * least in the day. The original food stays first in the swap list, so the client can switch back.
 * Protein powder is never changed (isNoSwapFood).
 * P1-B6: the swap is macro-checked. The old code picked the least-used swap
 * with no macro comparison, so three chicken meals at F5 each ended with a
 * beef meal at F10 (+100% fat on that item) and no later step could repair
 * fat. Now the least-fatty eligible swap wins, and a swap that would push
 * the meal's fat past its band (target + 20%, or the meal's current fat when
 * it already sits above that band) is rejected; when every swap breaks the
 * band, the original stays and the meal carries a note.
 */
const DIVERSIFY_FAT_BAND_RATE = 0.2;

export function diversifyDailyProteins(meals = []) {
  if (!Array.isArray(meals)) return meals;
  const out = meals.map((meal) => ({ ...meal, items: [...(meal.items || [])] }));
  // B34-E: a meal whose title was derived from its served protein (CASE D)
  // must be re-titled when a variety swap below changes that protein — the
  // live re-test served camel meat and white fish under a "grilled chicken
  // breast" dinner title. A title counts as derived when it exactly equals
  // the title computed from the pre-swap items; fixed template titles
  // (Cases A–C) never match that check and stay untouched.
  const retitleIfDerived = (meal, itemsBefore) => {
    const before = titleFromServedItems(meal.meal_number, itemsBefore);
    if (!before || meal.recipe_title_ar !== before) return;
    const after = titleFromServedItems(meal.meal_number, meal.items);
    if (after) meal.recipe_title_ar = after;
  };
  const mealsWith = (code) => out.filter((meal) => meal.items.some((item) => item.food_code === code)).length;
  const noOilChange = (swap) => !(Number(swap?.oil_deduction_g) > 0) && !(Number(swap?.oil_addition_g) > 0);

  // C18 (Batch 28): the same anchor protein must not fill both cooked mains
  // (lunch meal 2 and dinner meal 3) — chicken at lunch and chicken again at
  // dinner is a repeated plate, not variety. The later main is swapped for a
  // macro-equivalent of its own (protein and fat within 2 g, so the day's
  // totals do not move), chosen for the smallest calorie disturbance; when no
  // swap qualifies, the original stays. Canned tuna, kingfish and hamour
  // (grouper) are never picked here: as the everyday dinner protein they
  // would repeat a high-mercury fish daily — FDA/EPA advice (Oct 2021)
  // allows grouper one 4 oz serving a week, so a daily hamour plate is
  // seven servings of a once-a-week fish. The original stays first in the
  // swap list, so the client can switch back.
  const DAILY_HIGH_MERCURY_SWAPS = new Set(["CANNED_TUNA", "KANAAD_KINGFISH", "HAMOUR_FISH"]);
  const EQUIVALENT_MACRO_G = 2;
  const lunch = out.find((meal) => Number(meal.meal_number) === 2);
  const dinner = out.find((meal) => Number(meal.meal_number) === 3);
  if (lunch && dinner) {
    const lunchProteins = new Set((lunch.items || [])
      .filter((i) => String(i?.category).toUpperCase() === "PROTEIN")
      .map((i) => i.food_code));
    const dinnerItemsBefore = [...dinner.items];
    dinner.items.forEach((item, index) => {
      if (String(item?.category).toUpperCase() !== "PROTEIN" || isNoSwapFood(item.food_code)) return;
      if (!lunchProteins.has(item.food_code)) return;
      // B23-32 guard: a small anchor is portion-critical — a dinner protein
      // sized by the 50 g minimum floor (a small remaining-protein top-up, not
      // a full main serving) keeps its food. Variety swaps apply to full main
      // servings (100 g or more) only, so the floor tests keep their chicken.
      if (Number(item.portion_g) < 100) return;
      const onPlate = new Set(dinner.items.map((i) => i.food_code));
      const mealFat = dinner.items.reduce((sum, i) => sum + (Number(i.fat_g) || 0), 0);
      const fatTarget = Number(dinner.target_macros?.fat_g);
      const fatBand = fatTarget > 0 ? Math.max(fatTarget * (1 + DIVERSIFY_FAT_BAND_RATE), mealFat) : Infinity;
      const choices = (Array.isArray(item.swaps) ? item.swaps : [])
        .filter((swap) => swap?.food_code && FOOD_SWAP_DATABASE[swap.food_code] && noOilChange(swap)
          && !DAILY_HIGH_MERCURY_SWAPS.has(swap.food_code)
          && !onPlate.has(swap.food_code) && mealsWith(swap.food_code) < MAX_MEALS_PER_PROTEIN_FOOD)
        .filter((swap) => Math.abs((Number(swap.protein_g) || 0) - (Number(item.protein_g) || 0)) <= EQUIVALENT_MACRO_G
          && Math.abs((Number(swap.fat_g) || 0) - (Number(item.fat_g) || 0)) <= EQUIVALENT_MACRO_G)
        .filter((swap) => mealFat - (Number(item.fat_g) || 0) + (Number(swap.fat_g) || 0) <= fatBand)
        .sort((a, b) => Math.abs((Number(a.calories_kcal) || 0) - (Number(item.calories_kcal) || 0))
          - Math.abs((Number(b.calories_kcal) || 0) - (Number(item.calories_kcal) || 0))
          || Math.abs((Number(a.fat_g) || 0) - (Number(item.fat_g) || 0))
          - Math.abs((Number(b.fat_g) || 0) - (Number(item.fat_g) || 0))
          || mealsWith(a.food_code) - mealsWith(b.food_code));
      const chosen = choices[0];
      if (!chosen) return;
      const back = {
        food_code: item.food_code,
        name_ar: item.name_ar,
        name_en: item.name_en,
        equivalent_grams: item.portion_g,
        household_desc: item.household_measurement,
        oil_deduction_g: 0,
        oil_addition_g: 0,
        protein_g: item.protein_g,
        carb_g: item.carb_g,
        fat_g: item.fat_g,
        calories_kcal: item.calories_kcal,
      };
      dinner.items[index] = {
        ...item,
        food_code: chosen.food_code,
        name_ar: chosen.name_ar,
        name_en: chosen.name_en,
        portion_g: chosen.equivalent_grams ?? item.portion_g,
        household_measurement: chosen.household_desc ?? item.household_measurement,
        protein_g: chosen.protein_g,
        carb_g: chosen.carb_g,
        fat_g: chosen.fat_g,
        calories_kcal: chosen.calories_kcal,
        swaps: [back, ...item.swaps.filter((swap) => swap !== chosen)],
        replaced_for_variety_from: item.food_code,
      };
    });
    retitleIfDerived(dinner, dinnerItemsBefore);
  }

  for (let m = out.length - 1; m >= 0; m -= 1) {
    const meal = out[m];
    const mealItemsBefore = [...meal.items];
    meal.items.forEach((item, index) => {
      if (String(item?.category).toUpperCase() !== "PROTEIN" || isNoSwapFood(item.food_code)) return;
      if (mealsWith(item.food_code) <= MAX_MEALS_PER_PROTEIN_FOOD) return;
      const onPlate = new Set(meal.items.map((i) => i.food_code));
      const mealFat = meal.items.reduce((sum, i) => sum + (Number(i.fat_g) || 0), 0);
      const fatTarget = Number(meal.target_macros?.fat_g);
      // Never make fat worse than it already is, and never push a good meal
      // past its band. Without a target there is no band, so the least-fatty
      // swap still wins and a fat jump is noted instead of blessed.
      const fatBand = fatTarget > 0 ? Math.max(fatTarget * (1 + DIVERSIFY_FAT_BAND_RATE), mealFat) : Infinity;
      const choices = (Array.isArray(item.swaps) ? item.swaps : [])
        .filter((swap) => swap?.food_code && FOOD_SWAP_DATABASE[swap.food_code] && noOilChange(swap)
          && !onPlate.has(swap.food_code) && mealsWith(swap.food_code) < MAX_MEALS_PER_PROTEIN_FOOD)
        .filter((swap) => mealFat - (Number(item.fat_g) || 0) + (Number(swap.fat_g) || 0) <= fatBand)
        .sort((a, b) => (Number(a.fat_g) || 0) - (Number(b.fat_g) || 0)
          || mealsWith(a.food_code) - mealsWith(b.food_code));
      const chosen = choices[0];
      if (!chosen) {
        // Every available swap broke the fat band, so the original stays and
        // the meal says so. When no swap exists at all there is nothing to
        // note — the old silent return already covers that case.
        const eligible = (Array.isArray(item.swaps) ? item.swaps : [])
          .filter((swap) => swap?.food_code && FOOD_SWAP_DATABASE[swap.food_code] && noOilChange(swap)
            && !onPlate.has(swap.food_code) && mealsWith(swap.food_code) < MAX_MEALS_PER_PROTEIN_FOOD);
        if (eligible.length > 0) {
          meal.diversify_fat_note_ar = `التنويع كان هيزوّد دهون الوجبة عن الحد، فاتساب الصنف الأصلي؛ راجع تنويع البروتين.`;
        }
        return;
      }
      const back = {
        food_code: item.food_code,
        name_ar: item.name_ar,
        name_en: item.name_en,
        equivalent_grams: item.portion_g,
        household_desc: item.household_measurement,
        oil_deduction_g: 0,
        oil_addition_g: 0,
        protein_g: item.protein_g,
        carb_g: item.carb_g,
        fat_g: item.fat_g,
        calories_kcal: item.calories_kcal,
      };
      meal.items[index] = {
        ...item,
        food_code: chosen.food_code,
        name_ar: chosen.name_ar,
        name_en: chosen.name_en,
        portion_g: chosen.equivalent_grams ?? item.portion_g,
        household_measurement: chosen.household_desc ?? item.household_measurement,
        protein_g: chosen.protein_g,
        carb_g: chosen.carb_g,
        fat_g: chosen.fat_g,
        calories_kcal: chosen.calories_kcal,
        swaps: [back, ...item.swaps.filter((swap) => swap !== chosen)],
        replaced_for_variety_from: item.food_code,
      };
      // Without a fat target there is no band to reject against, so a swap
      // that jumps fat by more than the band rate is noted, never blessed.
      if (!(fatTarget > 0) && (Number(chosen.fat_g) || 0) > (Number(item.fat_g) || 0) * (1 + DIVERSIFY_FAT_BAND_RATE)) {
        meal.diversify_fat_note_ar = `التنويع زوّد دهون الوجبة من ${Number(item.fat_g) || 0} لـ ${Number(chosen.fat_g) || 0} جم؛ راجعها.`;
      }
    });
    retitleIfDerived(meal, mealItemsBefore);
  }
  return out;
}
/** Whether the intake declares diabetes or insulin resistance (raw form answers or canonical conditions). */
export function isDiabeticIntake(canonicalIntake = {}, rawIntake = {}) {
  const effectiveRaw = (rawIntake?.answers && typeof rawIntake.answers === "object")
    ? { ...rawIntake.answers, ...rawIntake }
    : (rawIntake || {});
  const selected = Array.isArray(effectiveRaw?.medical_conditions?.selected) ? effectiveRaw.medical_conditions.selected : [];
  return (
    selected.some((c) => String(c).toLowerCase() === "diabetes") ||
    effectiveRaw?.medical_conditions?.diabetes?.uses_insulin === true ||
    (canonicalIntake?.medical?.conditions || []).some((c) => /DIABET|INSULIN_RESISTANCE/.test(String(c?.conditionCode || "")))
  );
}

/**
 * Some meal templates place a fixed carbohydrate (baladi bread at breakfast and dinner) without going
 * through the clinical filter. For a diabetic client, any item the shared classification marks high
 * glycemic is replaced by the first of its own swaps that is not: those swaps were computed for the
 * same meal and the same carbohydrate target, and already filtered for this client.
 */
export function enforceDiabeticCarbChoice(meals = [], isDiabetic = false) {
  if (!isDiabetic || !Array.isArray(meals)) return meals;
  const isHigh = (code) => getFoodClinicalProperties(code, FOOD_SWAP_DATABASE[code])?.glycemic_index === "HIGH";

  return meals.map((meal) => {
    const items = meal.items || [];
    if (!items.some((item) => isHigh(item.food_code))) return meal;

    return {
      ...meal,
      items: items.map((item) => {
        if (!isHigh(item.food_code)) return item;
        const swaps = Array.isArray(item.swaps) ? item.swaps : [];
        const chosen = swaps.find((swap) => swap?.food_code && !isHigh(swap.food_code));
        if (!chosen) {
          return { ...item, glycemic_warning_ar: "صنف عالي المؤشر الجلايسيمي ولا يوجد بديل آمن محسوب له؛ راجعه قبل النشر." };
        }
        return {
          ...item,
          food_code: chosen.food_code,
          name_ar: chosen.name_ar,
          name_en: chosen.name_en,
          portion_g: chosen.equivalent_grams ?? item.portion_g,
          household_measurement: chosen.household_desc ?? item.household_measurement,
          protein_g: chosen.protein_g,
          carb_g: chosen.carb_g,
          fat_g: chosen.fat_g,
          calories_kcal: chosen.calories_kcal,
          swaps: swaps.filter((swap) => swap !== chosen && !isHigh(swap.food_code)),
          replaced_for_diabetes_from: item.food_code,
        };
      }),
    };
  });
}

/**
 * Holds every generated item to the client's clinical profile. An item the profile forbids (an egg
 * dish for an egg allergy, bread for coeliac disease...) is replaced by the first of its own swaps
 * that is safe: those swaps were computed for the same meal and the same macro target. When none is
 * safe, the item stays but is flagged for the coach rather than silently served.
 * Foods this generator does not know are left alone: it cannot judge what it has no record of.
 */
export const MAX_CARB_PORTION_G = 400;
// Potatoes stay on a diabetic's plan, in a moderate portion: up to 200 g a meal, eaten with the
// meal's protein and salad (or boiled and cooled), which blunts the rise in blood sugar.
export const DIABETIC_POTATO_PORTION_G = 200;
const DIABETIC_POTATO_TIP_AR = "البطاطس مسموحة بالكمية دي: كُلها مع البروتين والسلطة في نفس الوجبة، والأفضل مسلوقة ومتسابة تبرد، علشان السكر مايعلاش بسرعة.";
const isPotato = (code) => /POTATO/.test(String(code || ""));

/** Per-food plate limit: the general carbohydrate cap, and a smaller one for potatoes when diabetic. */
// Fruit on one plate: about two medium pieces (a WHO fruit portion is 80 g); dates about 10.
export const MAX_FRUIT_PORTION_G = 250;
export const MAX_DATES_PORTION_G = 80;
// A split part smaller than this is folded into another part with room.
// A split part small in both weight and carbohydrate is a crumb (10 g of apple), not a plate: 35 g of
// oats (a starch exchange is 15 g carbohydrate, ADA/AND lists) or half a guava are real portions.
const MIN_SPLIT_PART_G = 40;
const MIN_SPLIT_PART_CARB_G = 10;
const FRESH_FRUIT = new Set(["BANANA_FRESH", "APPLE_FRESH", "FRESH_GUAVA", "ORANGE_FRESH", "STRAWBERRY_FRESH", "WATERMELON_FRESH"]);

// Meal variety (Package 5): realistic single-food caps per meal. Cooked rice
// 250 g is the ErgonomicPortionCaps RICE_COOKED_MAX_G already in this
// package's own domain enums; baladi bread 180 g is two medium loaves at
// 85-90 g per the food's own unit label ("رغيف متوسط (85-90 جم)"). The
// general 400 g cap stays for every other carbohydrate (a 271 g sweet potato
// is one whole potato, not an excess).
export const MAX_COOKED_RICE_PORTION_G = 250;
export const MAX_BALADI_BREAD_PORTION_G = 180;
const COOKED_RICE_CODES = new Set(["BASMATI_RICE", "EGYPTIAN_RICE", "KABSA_SPICED_RICE"]);
// B28-F (plate redesign): the only pasta code in the swap database — rice
// and pasta never share one meal (Karim 2026-11-10), so it is kept out of a
// rice item's split partners, and rice is kept out of a pasta item's.
const PASTA_CODES = new Set(["WHOLE_WHEAT_PASTA"]);

export function carbPortionLimit({ diabetic = false } = {}) {
  return (foodCode) => {
    if (FRESH_FRUIT.has(foodCode)) return MAX_FRUIT_PORTION_G;
    if (foodCode === "DATES_KHALAS") return MAX_DATES_PORTION_G;
    if (COOKED_RICE_CODES.has(foodCode)) return MAX_COOKED_RICE_PORTION_G;
    if (foodCode === "BALADI_BREAD") return MAX_BALADI_BREAD_PORTION_G;
    return diabetic && isPotato(foodCode) ? DIABETIC_POTATO_PORTION_G : MAX_CARB_PORTION_G;
  };
}

const scaleNumber = (value, factor) => (Number.isFinite(Number(value)) ? Math.round(Number(value) * factor) : value);
const gramsText = (grams, reference) => `${grams} جم${/مطبوخ/.test(String(reference || "")) ? " مطبوخ" : ""}`;

/**
 * A carbohydrate item larger than MAX_CARB_PORTION_G (a bulking plan on three meals put 864 g of
 * rice on one plate) is split over the same food and the foods of its own swap list, all already
 * filtered for the client's allergies and conditions: each part is filled up to the cap, the
 * original first, then the densest swaps. If the list cannot hold it all, every part grows by the
 * same ratio. The meal's macros do not change. With no safe swap the item stays whole and carries a
 * note for the coach. Runs once, on the final meals (after the diabetic choice).
 */
// A swap is written for the portion it replaces, so it shrinks with it - grams, macros and the
// household measure - or a plan would offer a swap that no longer matches the item's own plate.
const scaleSwap = (swap, factor) => {
  const grams = scaleNumber(swap.equivalent_grams, factor);
  const oil = (key) => (Number.isFinite(Number(swap[key])) ? { [key]: Number((Number(swap[key]) * factor).toFixed(1)) } : {});
  return { ...swap, equivalent_grams: grams, household_desc: gramsText(grams, swap.household_desc),
    protein_g: scaleNumber(swap.protein_g, factor), carb_g: scaleNumber(swap.carb_g, factor),
    fat_g: scaleNumber(swap.fat_g, factor), calories_kcal: scaleNumber(swap.calories_kcal, factor),
    // The oil a swap says to leave out (or add) belongs to the portion it replaces, so it scales with
    // it; a half portion that still asked for the whole spoon of oil stopped matching its own item.
    ...oil("oil_deduction_g"), ...oil("oil_addition_g") };
};

export function splitOversizedPortions(meals = [], maxGrams = MAX_CARB_PORTION_G) {
  if (!Array.isArray(meals)) return meals;
  const limitOf = typeof maxGrams === "function" ? maxGrams : () => maxGrams;
  const diabeticPotatoLimit = limitOf("POTATO") < MAX_CARB_PORTION_G;
  const macros = (item, factor) => ({
    protein_g: scaleNumber(item.protein_g, factor), carb_g: scaleNumber(item.carb_g, factor),
    fat_g: scaleNumber(item.fat_g, factor), calories_kcal: scaleNumber(item.calories_kcal, factor),
  });
  // A diabetic's potato swap above the potato limit becomes a mixed plate: the potato limit plus the
  // rest from the item it replaces, same macros in total.
  const mixPotatoSwap = (item, swap) => {
    const limit = limitOf(swap?.food_code);
    const grams = Number(swap?.equivalent_grams);
    if (!diabeticPotatoLimit || !isPotato(swap?.food_code) || !(grams > limit) || isPotato(item?.food_code)) return swap;
    const restGrams = Math.round(Number(item.portion_g) * (1 - limit / grams));
    return { ...swap, equivalent_grams: limit, mixed_with_food_code: item.food_code, mixed_with_grams: restGrams,
      household_desc: `${limit} جم ${swap.name_ar || "بطاطس"} + ${restGrams} جم ${item.name_ar || item.food_code}`,
      diabetic_tip_ar: DIABETIC_POTATO_TIP_AR };
  };
  return meals.map((meal) => {
    if (!Array.isArray(meal?.items)) return meal;
    const items = [];
    let oilCutG = 0;
    for (const rawItem of meal.items) {
      const item = Array.isArray(rawItem?.swaps) && diabeticPotatoLimit ? { ...rawItem, swaps: rawItem.swaps.map((swap) => mixPotatoSwap(rawItem, swap)) } : rawItem;
      const portion = Number(item?.portion_g);
      const swaps = Array.isArray(item?.swaps) ? item.swaps.filter((swap) => !swap?.mixed_with_food_code) : [];
      const seen = new Set([item?.food_code]);
      // B28-F (plate redesign): a split part must be a food people actually
      // eat with the original — rice never splits into pasta and pasta never
      // splits into rice (Karim 2026-11-10: rice always alone, pasta always
      // alone; rice+potato is the eaten combination), and two rices never
      // share one plate. For a cooked-rice item the potato family comes
      // first, so the overflow lands on the combination people eat.
      const isRiceItem = COOKED_RICE_CODES.has(item?.food_code);
      const isPastaItem = PASTA_CODES.has(item?.food_code);
      // B28-C18 (Karim 2026-11-10): rice always alone, pasta always
      // alone — there is NO fallback to the unfiltered swap chain. When
      // the rules below empty the partners entirely (a single-swap plate:
      // the only partner is pasta, or another rice), the item falls
      // through to the empty-partners branch below and stays whole with
      // a coach warning, instead of serving a forbidden combination on
      // one plate. A 257 g rice with a warning is the honest plate; a
      // rice + pasta plate is never acceptable. In a real plate with
      // several swaps the potato is still chosen first.
      const rawPartners = swaps.filter((swap) => swap?.food_code && Number(swap.equivalent_grams) > 0 && !seen.has(swap.food_code) && seen.add(swap.food_code));
      const partners = rawPartners
        .filter((swap) =>
          !(isRiceItem && PASTA_CODES.has(swap.food_code))
          && !(isPastaItem && COOKED_RICE_CODES.has(swap.food_code))
          && !(isRiceItem && COOKED_RICE_CODES.has(swap.food_code)))
        .sort((a, b) => {
          if (isRiceItem) {
            const aPotato = isPotato(a.food_code) ? 0 : 1;
            const bPotato = isPotato(b.food_code) ? 0 : 1;
            if (aPotato !== bPotato) return aPotato - bPotato;
          }
          return Number(a.equivalent_grams) - Number(b.equivalent_grams);
        });
      const splitPartners = partners;
      const itemLimit = limitOf(item?.food_code);
      const tip = diabeticPotatoLimit && isPotato(item?.food_code) ? { diabetic_tip_ar: DIABETIC_POTATO_TIP_AR } : {};
      if (item?.category !== "CARBS" || !(portion > itemLimit)) {
        items.push(Object.keys(tip).length ? { ...item, ...tip } : item);
        continue;
      }
      if (splitPartners.length === 0) {
        items.push({ ...item, portion_warning_ar: `حصة ${portion} جم في وجبة واحدة ولا يوجد بديل آمن لتقسيمها مع قيود العميل؛ راجع توزيع الوجبات أو زوّد عددها.` });
        continue;
      }
      // grams of each food that would carry the whole item; shares add up to 1.
      const parts = [{ grams: portion, limit: itemLimit }, ...splitPartners.map((partner) => ({ grams: Number(partner.equivalent_grams), partner, limit: limitOf(partner.food_code) }))];
      let left = 1;
      for (const p of parts) {
        p.share = Math.min(left, p.limit / p.grams);
        left -= p.share;
      }
      let plateIsFull = false;
      let clinicalLimitHeld = false;
      if (left > 1e-6) {
        // The foods available cannot hold the whole portion under their limits. The plate grows and
        // the coach is told - but a limit that is clinical and not a matter of plate size holds all
        // the same: a diabetic's potato stays at its ceiling (KDOQI-style caps are the coach's, this
        // one is the plan's own diabetic rule) and the other foods take the difference. A 4900 kcal
        // diabetic day used to answer this by putting 372 g of potatoes on one plate.
        const isClinicallyCapped = (part) => diabeticPotatoLimit && isPotato(part.partner?.food_code || item?.food_code);
        const flexible = parts.filter((part) => !isClinicallyCapped(part) && part.share > 1e-6);
        const flexibleShare = flexible.reduce((sum, part) => sum + part.share, 0);
        const cappedShare = parts.filter(isClinicallyCapped).reduce((sum, part) => sum + part.share, 0);
        if (cappedShare <= 1e-6) {
          const total = 1 - left;
          for (const p of parts) p.share /= total;
        } else if (flexibleShare > 1e-6) {
          clinicalLimitHeld = true;
          const factor = (flexibleShare + left) / flexibleShare;
          for (const part of flexible) part.share *= factor;
        } else {
          // Every food on this plate is clinically capped: what is left simply does not fit here.
          clinicalLimitHeld = true;
          plateIsFull = true;
        }
      } else {
        // A last part of a few grams (10 g of apple) is not a plate: its share goes to a part with room
        // under its limit, else is spread over the other non-potato parts (a few grams over a fruit
        // limit; a diabetic's potato limit is never passed).
        for (const tiny of parts.filter((p) => p.partner && p.share > 1e-6 && p.grams * p.share < MIN_SPLIT_PART_G && (Number(item.carb_g) || 0) * p.share < MIN_SPLIT_PART_CARB_G)) {
          const others = parts.filter((p) => p !== tiny && p.share > 1e-6);
          const roomy = others.find((p) => p.grams * (p.share + tiny.share) <= p.limit);
          const spread = roomy ? [roomy] : others.filter((p) => !isPotato(p.partner?.food_code || item?.food_code));
          const total = spread.reduce((sum, p) => sum + p.share, 0);
          // A fold must respect the limit strictly: folding a crumb back
          // used to be allowed up to limit + 10 g, which served 257 g of
          // basmati against a 250 g limit (C14 meal 2). If the fold would
          // pass the limit at all, the crumb becomes a real part instead
          // (resize branch below) or is dropped with a note.
          const fits = spread.length > 0
            && !spread.some((p) => p.grams * (p.share + (tiny.share * p.share) / total) > p.limit);
          if (fits) {
            for (const p of spread) p.share += (tiny.share * p.share) / total;
            tiny.share = 0;
            continue;
          }
          // Meal variety (Package 5): dropping the crumb also drops its macros
          // — the meal lands under its carbohydrate target with only a note
          // for the coach. Before dropping, make the crumb a real part
          // instead: grow it to the smallest real portion (40 g and 10 g of
          // carbohydrate) by shrinking the other parts in proportion. A part
          // only shrinks while it stays a real part itself, and a clinically
          // capped part (a diabetic's potato) is never grown past its ceiling.
          // If the resize cannot be done safely, the piece is still dropped
          // with the note, exactly as before.
          const tinyCarbPerShare = Number(tiny.partner?.carb_g) || Number(item.carb_g) || 0;
          const needShare = Math.max(
            MIN_SPLIT_PART_G / tiny.grams,
            tinyCarbPerShare > 0 ? MIN_SPLIT_PART_CARB_G / tinyCarbPerShare : 0,
          );
          const delta = needShare - tiny.share;
          const othersShare = others.reduce((sum, p) => sum + p.share, 0);
          const canResize = delta > 0
            && needShare * tiny.grams <= tiny.limit
            && othersShare > 0
            && others.every((p) => {
              const newShare = p.share * (1 - delta / othersShare);
              if (p.grams * newShare < MIN_SPLIT_PART_G) return false;
              if (p.partner) {
                const carbPerShare = Number(p.partner.carb_g) || 0;
                if (carbPerShare > 0 && carbPerShare * newShare < MIN_SPLIT_PART_CARB_G) return false;
              }
              return true;
            });
          if (canResize) {
            for (const p of others) p.share *= (1 - delta / othersShare);
            tiny.share = needShare;
            continue;
          }
          tiny.share = 0;
          plateIsFull = true;
        }
      }
      const overLimit = left > 1e-6 && !clinicalLimitHeld
        ? { portion_warning_ar: `البدائل الآمنة المتاحة لا تكفي لتقسيم الحصة تحت الحد؛ راجع عدد الوجبات أو توزيع الكربوهيدرات.` }
        : plateIsFull || clinicalLimitHeld
          ? { portion_note_ar: `الوجبة دي كربوهيدراتها أكتر من اللي يتحط في قعدة واحدة: الأصناف المتاحة وصلت لحدها، والباقي اتشال بدل ما يتحط كقطعة صغيرة. وزّع جزء منها على وجبة تانية.` }
          : {};
      parts.filter((p) => p.share > 1e-6).forEach((p) => {
        const grams = scaleNumber(p.grams, p.share);
        if (!p.partner) {
          items.push({ ...item, ...tip, ...overLimit, ...macros(item, p.share), portion_g: grams, household_measurement: gramsText(grams, item.household_measurement),
            swaps: swaps.map((swap) => scaleSwap(swap, p.share)), split_from_portion_g: portion });
        } else {
          // A part carries its own food's macros (the carbohydrate is matched, so the meal's does not
          // change); extra fat it brings leaves its share of the meal's oil out.
          oilCutG += (Number(p.partner.oil_deduction_g) || 0) * p.share;
          const own = scaleSwap(p.partner, p.share);
          items.push({ protein_g: own.protein_g, carb_g: own.carb_g, fat_g: own.fat_g, calories_kcal: own.calories_kcal,
            food_code: p.partner.food_code, name_ar: p.partner.name_ar, name_en: p.partner.name_en,
            category: "CARBS", portion_g: grams, household_measurement: gramsText(grams, p.partner.household_desc), swaps: [],
            ...(diabeticPotatoLimit && isPotato(p.partner.food_code) ? { diabetic_tip_ar: DIABETIC_POTATO_TIP_AR } : {}),
            split_note_ar: "جزء من حصة النشويات في الوجبة، مقسومة على أكتر من صنف علشان الكمية تبقى معقولة في الطبق." });
        }
      });
    }
    const oilIndex = oilCutG >= 1 ? items.findIndex((i) => i?.food_code === "OLIVE_OIL") : -1;
    if (oilIndex >= 0) {
      const oil = items[oilIndex];
      const grams = Math.max(0, Math.round(Number(oil.portion_g) - oilCutG));
      items[oilIndex] = { ...oil, portion_g: grams, fat_g: grams, calories_kcal: grams * 9, household_measurement: `${grams} جم` };
    }
    return { ...meal, items };
  });
}

/**
 * A meal's stored totals (actual_macros) are summed before the last steps - split plates, fat
 * sources, safety swaps - and went stale (1211 stored against 1230 kcal in the items). Recompute
 * them from the items as the final step.
 */
export function refreshActualMacros(meals = []) {
  if (!Array.isArray(meals)) return meals;
  return meals.map((meal) => {
    if (!Array.isArray(meal?.items)) return meal;
    const sum = (key) => meal.items.reduce((total, item) => total + (Number(item?.[key]) || 0), 0);
    return {
      ...meal,
      actual_macros: {
        protein_g: Math.round(sum("protein_g")),
        carb_g: Math.round(sum("carb_g")),
        fat_g: Math.round(sum("fat_g")),
        calories_kcal: Math.round(sum("calories_kcal")),
      },
    };
  });
}

// P0-A7: last-resort protein for a plate that ended up with no protein food
// at all (a fully-excluded lunch/dinner chain serves veggies + carbs only).
// Candidates are tried in order; each must pass the client's own clinical
// filter, and portions are capped the way the templates cap them (meats
// 220 g, tuna 200 g, cheese 150 g). A meal whose remainder exceeds its cap
// stays short and the culinary preflight flags it — the fallback removes
// zero-protein plates, it does not promise full closure. Variety caps do not
// apply to a rescue item: having protein outranks having a different one.
const CULINARY_PROTEIN_FALLBACKS = Object.freeze([
  { code: "CAMEL_MEAT_LEAN", maxGrams: 220 },
  { code: "LEAN_BEEF", maxGrams: 220 },
  { code: "CANNED_TUNA", maxGrams: 200 },
  { code: "TILAPIA_FISH", maxGrams: 220 },
  { code: "COTTAGE_CHEESE", maxGrams: 150 },
  { code: "MIXED_LEGUMES_STEW", maxGrams: 300 },
]);

export function applyCulinaryProteinFallback(meals = [], allergenContext = {}) {
  if (!Array.isArray(meals)) return meals;
  // P0-A7 variety rule: a rescue protein must not be a food the day already
  // serves elsewhere, and two rescues must not repeat each other — otherwise
  // one fallback food ends up in three meals (the daily-protein variety
  // guard). Only when every safe candidate is already in the day does the
  // rescue reuse the first safe one; a repeated protein is still far better
  // than a protein-less plate, and the preflight still flags the shortfall.
  const dayProteinCodes = new Set();
  for (const meal of meals) {
    for (const item of meal?.items || []) {
      if (String(item?.category || "").toUpperCase() === "PROTEIN") dayProteinCodes.add(item.food_code);
    }
  }
  return meals.map((meal) => {
    if (!Array.isArray(meal?.items) || meal.fixed_portions === true) return meal;
    if (meal.items.some((item) => String(item?.category || "").toUpperCase() === "PROTEIN")) return meal;
    const targetP = Number(meal.target_macros?.protein_g) || 0;
    const currentP = meal.items.reduce((s, i) => s + (Number(i?.protein_g ?? i?.p) || 0), 0);
    const remainder = targetP - currentP;
    if (!(remainder > 0)) return meal;
    const nameHaystack = `${meal.meal_name_ar || ""} ${meal.recipe_title_ar || ""}`;
    const mealContext = /فطار|إفطار|افطار|breakfast/i.test(nameHaystack) || meal.meal_number === 1
      ? "BREAKFAST"
      : (/عشاء|عشا|dinner/i.test(nameHaystack) ? "DINNER" : "LUNCH");
    const safe = CULINARY_PROTEIN_FALLBACKS.filter(({ code }) => {
      const food = FOOD_SWAP_DATABASE[code];
      return food && Number(food.protein_per_100g) > 0 && isFoodClinicallySafe(code, allergenContext, mealContext);
    });
    const picked = safe.find(({ code }) => !dayProteinCodes.has(code)) || safe[0];
    if (!picked) return meal;
    const food = FOOD_SWAP_DATABASE[picked.code];
    const grams = Math.min(picked.maxGrams, Math.ceil(remainder / (food.protein_per_100g / 100)));
    if (!(grams > 0)) return meal;
    const item = {
      food_code: picked.code,
      name_ar: food.name_ar,
      name_en: food.name_en,
      category: "PROTEIN",
      portion_g: grams,
      household_measurement: `${grams} ${food.unit_label || "جم"}`,
      protein_g: Math.round(grams * (food.protein_per_100g / 100) * 10) / 10,
      carb_g: Math.round(grams * (food.carb_per_100g || 0) / 100 * 10) / 10,
      fat_g: Math.round(grams * (food.fat_per_100g || 0) / 100 * 10) / 10,
      calories_kcal: Math.round(grams * (food.kcal_per_100g || 0) / 100),
      swaps: generateSmartSwaps("PROTEIN", grams, picked.code, mealContext, 10, allergenContext),
      protein_fallback: true,
    };
    dayProteinCodes.add(picked.code);
    return {
      ...meal,
      items: [...meal.items, item],
      protein_fallback_ar: "الطبق ده كان من غير بروتين خالص، فاتضاف له صنف بروتين آمن كبديل أخير؛ راجع الكمية مع العميل.",
    };
  });
}

export const MAX_OIL_PER_MEAL_G = 20;
// Olive oil a leaner protein swap may add to make up the fat (about a tablespoon and a half).
export const MAX_SWAP_OIL_ADDITION_G = 15;
// Nuts or seeds in the fourth-meal snack: a handful, like the almonds below.
const SNACK_NUT_MAX_G = 30;
// A snack of yogurt stays within about a tub and a half; protein beyond that comes from a second
// food, so the plate stays something a person actually finishes.
const SNACK_YOGURT_COMFORTABLE_G = 250;
// Other fat sources, in order, each capped per meal. Almonds add protein, so never for a kidney
// protein cap.
const FAT_SOURCES = Object.freeze([
  { code: "FRESH_AVOCADO", maxGrams: 100, kidneySafe: true },
  { code: "RAW_ALMONDS", maxGrams: 30, kidneySafe: false },
]);

/**
 * Fat above the oil limit in a meal (a diabetic's carbohydrate ceiling moved 80-90 g of fat a meal
 * into olive oil) is moved to avocado, then almonds, within each one's portion and the client's
 * restrictions; what is left stays in the oil. The meal's fat does not change.
 */
export function diversifyFatSources(meals = [], allergenContext = {}, options = {}) {
  if (!Array.isArray(meals)) return meals;
  return moveFatBeyondOil(meals, allergenContext, options).map(flagHeavyOil);
}

// Olive oil above two tablespoons in one meal is hard to eat; the coach is told why it is there.
export const MAX_COMFORTABLE_OIL_PER_MEAL_G = 30;
export function flagHeavyOil(meal) {
  if (!Array.isArray(meal?.items)) return meal;
  const heavy = meal.items.some((item) => item?.food_code === "OLIVE_OIL" && Number(item.portion_g) > MAX_COMFORTABLE_OIL_PER_MEAL_G && !item.portion_warning_ar);
  if (!heavy) return meal;
  return {
    ...meal,
    items: meal.items.map((item) => (item?.food_code === "OLIVE_OIL" && Number(item.portion_g) > MAX_COMFORTABLE_OIL_PER_MEAL_G && !item.portion_warning_ar
      ? { ...item, portion_warning_ar: `${item.portion_g} جم زيت زيتون في وجبة واحدة كتير على الطعم والهضم؛ القيود الصحية للحالة (سقف البروتين أو الكربوهيدرات أو الحساسية) خلت الدهون هي مصدر الطاقة الباقي. راجع توزيع الطاقة مع الطبيب قبل الاعتماد.` }
      : item)),
  };
}

function moveFatBeyondOil(meals, allergenContext, { kidneyProteinCapped = false } = {}) {
  return meals.map((meal) => {
    const items = Array.isArray(meal?.items) ? meal.items : null;
    const oilIndex = items ? items.findIndex((item) => item?.food_code === "OLIVE_OIL") : -1;
    if (oilIndex < 0) return meal;
    const oil = items[oilIndex];
    let excessFat = Number(oil.fat_g) - MAX_OIL_PER_MEAL_G;
    if (!(excessFat > 0)) return meal;
    const added = [];
    for (const source of FAT_SOURCES) {
      if (excessFat <= 0) break;
      if (kidneyProteinCapped && !source.kidneySafe) continue;
      if (items.some((item) => item?.food_code === source.code)) continue;
      const food = FOOD_SWAP_DATABASE[source.code];
      if (!food || !isFoodClinicallySafe(source.code, allergenContext)) continue;
      const grams = Math.min(source.maxGrams, Math.round((excessFat / food.fat_per_100g) * 100));
      if (grams < 10) continue;
      const fat = Math.round((grams * food.fat_per_100g) / 100);
      const protein = Math.round((grams * food.protein_per_100g) / 100);
      const carb = Math.round((grams * food.carb_per_100g) / 100);
      added.push({
        food_code: source.code, name_ar: food.name_ar, name_en: food.name_en, category: "FATS",
        portion_g: grams, household_measurement: `${grams} جم`,
        protein_g: protein, carb_g: carb, fat_g: fat, calories_kcal: Math.round(protein * 4 + carb * 4 + fat * 9), swaps: [],
        fat_source_note_ar: "جزء من دهون الوجبة بدل زيادة زيت الزيتون.",
      });
      excessFat -= fat;
    }
    if (added.length === 0) return meal;
    const oilFat = MAX_OIL_PER_MEAL_G + Math.max(0, Math.round(excessFat));
    const nextOil = { ...oil, portion_g: oilFat, fat_g: oilFat, calories_kcal: oilFat * 9, household_measurement: `${oilFat} جم` };
    const nextItems = [...items];
    nextItems[oilIndex] = nextOil;

    return { ...meal, items: [...nextItems, ...added] };
  });
}

/**
 * A plate can end above the meal it was planned as. Two steps put food on it that carries more than
 * the macro they were chosen for: a split part carries its own food (86 g of oats replacing 250 g of
 * sweet potato match on carbohydrate but add 10 g of protein), and a fat source carries its own
 * (30 g of almonds add 6 g of protein and 6 g of carbohydrate). A snack ran 12% over its protein.
 *
 * The excess is taken off the meal's largest item of that macro, and a donor never gives more than a
 * third of itself, so the plate stays the meal it was written as. Fat is left alone: the oil is
 * already balanced against what a swap or a fat source brings.
 */
// P1-B6: trim repairs a plate without breaking it. Three directions, in
// this order, because each one can move the others:
// - Trim passes loop (carb, then protein, then fat) until no macro sits 3 g
//   or more over target or no donor can move. A single pass used to stop at
//   the per-donor third-cap with the excess still on the plate.
// - Protein re-add: trimming a carbohydrate food takes its protein down with
//   it (bread, potato, oats), and the old protein pass only trimmed excess —
//   a meal that fell under its protein target stayed under. After trimming,
//   protein is restored from the meal's own PROTEIN items, capped at twice
//   each item's portion; what cannot be restored is flagged, never silent.
// - Fat direction (new): the old trim left fat alone, so a diversified or
//   safety-swapped meal kept its fat overshoot forever. Fat donors are any
//   item carrying fat, trimmed like the other macros.
// Under three grams is rounding, not a plate that needs changing. Trim only
// scales items, never removes them, so running it after a safety swap is safe.
const TRIM_ROUNDING_G = 3;
const TRIM_MAX_ROUNDS = 10;
const TRIM_MAX_DONOR_CUT = 3;
const TRIM_MAX_SCALE_UP = 2;

// Single source of truth for the largest real portion of a protein food on
// one plate. The split pass (culinary-portion-passes.js) and the trim
// protein re-add below both read this table, so a portion the generator
// serves can never be re-scaled or split into a second dish by the passes
// that run after it. The caps match what the generator serves: the omelette
// cap is 165 g because a 3-egg breakfast is exactly 165 g (3 x 55 g) —
// capping it at 100 g split every normal 2-3 egg breakfast into a second
// egg dish. The cottage cap is 150 g, the generator's own hard cap.
// B23-32: the smallest real chicken piece on a plate (cooked, from
// ErgonomicPortionCaps). A computed anchor below this is floored, never
// served; the trim below enforces the same floor. Case B post-bariatric
// mini-meals are exempt (their 20 g bites are a clinical soft-food portion).
const CHICKEN_BREAST_MIN_G = ErgonomicPortionCaps.CHICKEN_BREAST_MIN_G;

export const PROTEIN_PORTION_CAPS_G = Object.freeze({
  CANNED_TUNA: 120,
  COTTAGE_CHEESE: 150,
  EGGS_OMELETTE: 165,
});

const trimScaleItem = (item, factor) => ({
  ...item,
  portion_g: scaleNumber(item.portion_g, factor),
  household_measurement: gramsText(scaleNumber(item.portion_g, factor), item.household_measurement),
  protein_g: scaleNumber(item.protein_g, factor),
  carb_g: scaleNumber(item.carb_g, factor),
  fat_g: scaleNumber(item.fat_g, factor),
  calories_kcal: scaleNumber(item.calories_kcal, factor),
  swaps: Array.isArray(item.swaps) ? item.swaps.map((swap) => scaleSwap(swap, factor)) : item.swaps,
});

export function trimMealsToTarget(meals = []) {
  if (!Array.isArray(meals)) return meals;
  return meals.map((meal) => {
    if (!Array.isArray(meal?.items) || !meal?.target_macros || meal.fixed_portions === true) return meal;
    let items = meal.items;
    const totals = (list, macro) => list.reduce((sum, item) => sum + (Number(item[macro]) || 0), 0);
    // A donor gives at most a third of its ORIGINAL portion in total, across
    // all rounds. Without this, looping the passes would cut the same donor
    // by a third of what is left, round after round, until the plate no
    // longer resembles the meal it was written as.
    const originalMacros = items.map((item) => ({
      carb_g: Number(item.carb_g) || 0,
      protein_g: Number(item.protein_g) || 0,
      fat_g: Number(item.fat_g) || 0,
    }));
    const taken = {
      carb_g: items.map(() => 0),
      protein_g: items.map(() => 0),
      fat_g: items.map(() => 0),
    };
    const trimPass = (list, macro, categoryOrNull) => {
      const target = Number(meal.target_macros[macro]);
      if (!(target > 0)) return { items: list, moved: false };
      let excess = Math.round(totals(list, macro) - target);
      if (excess < TRIM_ROUNDING_G) return { items: list, moved: false };
      let moved = false;
      const donors = list
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => (Number(item[macro]) || 0) > 0 && (Number(item.portion_g) || 0) > 0
          && (categoryOrNull === null || item?.category === categoryOrNull))
        .sort((a, b) => (Number(b.item[macro]) || 0) - (Number(a.item[macro]) || 0));
      for (const { item, index } of donors) {
        if (excess <= 0) break;
        const have = Number(item[macro]) || 0;
        const cap = Math.floor(originalMacros[index][macro] / TRIM_MAX_DONOR_CUT) - taken[macro][index];
        let take = Math.min(excess, cap);
        // B23-32: a chicken anchor is a real portion — never trim it below
        // the 50 g minimum (cooked). Cap the take so the scaled portion
        // stays at or above the minimum; a chicken item already at or below
        // it is not a trim donor at all. The scale is proportional, so the
        // largest take that keeps the portion is have * (1 - min/portion).
        if (item.food_code === "CHICKEN_BREAST") {
          const portion = Number(item.portion_g) || 0;
          const maxTake = portion > CHICKEN_BREAST_MIN_G
            ? have * (1 - CHICKEN_BREAST_MIN_G / portion)
            : 0;
          take = Math.min(take, Math.floor(maxTake));
        }
        if (take < 1) continue;
        const factor = (have - take) / have;
        const scaled = trimScaleItem(item, factor);
        if (!(scaled.portion_g > 0)) continue;
        const next = list.slice();
        next[index] = scaled;
        list = next;
        moved = true;
        taken[macro][index] += take;
        excess -= take;
      }
      return { items: list, moved };
    };
    // Carbohydrate first: trimming a carbohydrate food takes its protein down
    // with it, and the protein pass then sees what is really left. Fat last
    // in each round, so a fat trim that clips a protein item is seen by the
    // next round's protein pass and by the re-add below.
    // Q28: the loop runs again after the protein re-add below. The re-add
    // scales a protein item up, and the carbs it drags along used to push
    // the plate back over its carbohydrate target with no correction after
    // it — that is how a snack kept +5 g of carbs with a trim note admitting
    // it. The per-donor third-cap is cumulative across both runs, so the
    // second run can never trim a plate away (see the test that pins it).
    const runTrimRounds = () => {
      for (let round = 0; round < TRIM_MAX_ROUNDS; round += 1) {
        const carb = trimPass(items, "carb_g", "CARBS");
        items = carb.items;
        const protein = trimPass(items, "protein_g", "PROTEIN");
        items = protein.items;
        const fat = trimPass(items, "fat_g", null);
        items = fat.items;
        if (!carb.moved && !protein.moved && !fat.moved) break;
        const remaining = [["carb_g"], ["protein_g"], ["fat_g"]]
          .every(([macro]) => Math.round(totals(items, macro) - (Number(meal.target_macros[macro]) || 0)) < TRIM_ROUNDING_G);
        if (remaining) break;
      }
    };
    runTrimRounds();
    // Protein re-add: restore what trimming took, from the meal's own protein
    // items, at most twice each item's portion. Q28: the re-add is
    // carb-aware — scaling a protein item up drags its carbs along (yogurt
    // ~0.35 g carbs per gram of protein), so an add is capped by the
    // carbohydrate headroom still on the plate; a carb-free protein food
    // (chicken, tuna) is never capped. What cannot be restored is flagged.
    // Alt 2 (LO-1 / HO-8): donors are taken leanest first (least fat per
    // gram of protein), so the re-add does not scale the omelette — the
    // fattiest protein on the plate — and then have the fat pass cut it
    // back. No item is scaled past its portion cap (PROTEIN_PORTION_CAPS_G),
    // so the re-add can no longer push an omelette or cottage cheese past
    // the size the split pass would cut back into a second dish. A whole
    // boiled egg or a counted portion of egg whites is a counted food
    // (1 egg = 55 g, 1 white = 33 g): scaling it would lie about the
    // count, so neither is ever a re-add donor — a shortfall one alone
    // could cover is flagged instead.
    const proteinTarget = Number(meal.target_macros.protein_g);
    if (proteinTarget > 0) {
      let shortfall = Math.round(proteinTarget - totals(items, "protein_g"));
      if (shortfall >= TRIM_ROUNDING_G) {
        const carbTarget = Number(meal.target_macros.carb_g);
        const donors = items
          .map((item, index) => ({ item, index }))
          .filter(({ item }) => item?.category === "PROTEIN" && item?.food_code !== "EGG_WHOLE_HARD_BOILED" && item?.food_code !== "EGG_WHITE_COOKED" && (Number(item.protein_g) || 0) > 0 && (Number(item.portion_g) || 0) > 0)
          .sort((a, b) => {
            const fatPerProteinA = (Number(a.item.fat_g) || 0) / (Number(a.item.protein_g) || 1);
            const fatPerProteinB = (Number(b.item.fat_g) || 0) / (Number(b.item.protein_g) || 1);
            if (fatPerProteinA !== fatPerProteinB) return fatPerProteinA - fatPerProteinB;
            return (Number(b.item.protein_g) || 0) - (Number(a.item.protein_g) || 0);
          });
        for (const { item, index } of donors) {
          if (shortfall <= 0) break;
          const have = Number(item.protein_g) || 0;
          const maxAdd = have * (TRIM_MAX_SCALE_UP - 1);
          let add = Math.min(shortfall, maxAdd);
          const portion = Number(item.portion_g) || 0;
          const cap = PROTEIN_PORTION_CAPS_G[item.food_code];
          if (cap && portion > 0 && have > 0) {
            const capAdd = Math.max(0, (cap - portion) * (have / portion));
            add = Math.min(add, capAdd);
          }
          const carbPerProtein = have > 0 ? (Number(item.carb_g) || 0) / have : 0;
          if (carbPerProtein > 0 && carbTarget > 0) {
            // The rounding slack is usable headroom: a re-add that leaves
            // carbs at most TRIM_ROUNDING_G - 1 over target draws no note.
            // Without it, a plate whose carbs are exactly on target could
            // never restore any protein from a carb-carrying food.
            const carbHeadroom = Math.max(0, carbTarget + TRIM_ROUNDING_G - 1 - totals(items, "carb_g"));
            add = Math.min(add, Math.floor(carbHeadroom / carbPerProtein));
          }
          // Fat-aware (same pattern as the carb cap): scaling a protein item
          // up drags its fat along (an omelette carries ~0.77 g fat per gram
          // of protein), and the second trim round's fat pass then cuts the
          // item back down — and shaves the olive oil with it, one gram per
          // trim call, until dropTokenPortions removes the oil entirely.
          // Capping the add by the fat headroom leaves the fat at most
          // TRIM_ROUNDING_G - 1 over target, so the fat pass never fires
          // and the oil survives; a shortfall the fat cannot afford is
          // flagged instead, never silently paid for with the oil.
          const fatTarget = Number(meal.target_macros.fat_g);
          const fatPerProtein = have > 0 ? (Number(item.fat_g) || 0) / have : 0;
          if (fatPerProtein > 0 && fatTarget > 0) {
            const fatHeadroom = Math.max(0, fatTarget + TRIM_ROUNDING_G - 1 - totals(items, "fat_g"));
            add = Math.min(add, Math.floor(fatHeadroom / fatPerProtein));
          }
          if (add < 1) continue;
          const factor = (have + add) / have;
          const next = items.slice();
          next[index] = trimScaleItem(item, factor);
          items = next;
          shortfall -= add;
        }
      }
    }
    runTrimRounds();
    // What is still off after every pass is flagged on the meal, never passed
    // in silence. The culinary preflight flags the same meals independently.
    const notes = [];
    for (const [macro, label] of [["protein_g", "البروتين"], ["carb_g", "الكربوهيدرات"], ["fat_g", "الدهون"]]) {
      const target = Number(meal.target_macros[macro]);
      if (!(target > 0)) continue;
      const actual = totals(items, macro);
      const diff = Math.round(actual - target);
      if (macro === "protein_g" && diff <= -TRIM_ROUNDING_G) {
        notes.push(`البروتين ناقص ${Math.abs(diff)} جم عن الهدف بعد القص؛ راجع الطبق.`);
      } else if (macro !== "protein_g" && diff >= TRIM_ROUNDING_G) {
        notes.push(`${label} زايدة ${diff} جم عن الهدف بعد استنفاد القص؛ راجع الطبق.`);
      }
    }
    // Q28: a plate whose macros are on target can still run over on calories
    // when an item's stated energy does not match its macros (a yogurt tub
    // written at 0.70 kcal/g against macros worth 0.59). Trim scales items,
    // so it cannot repair a density error without breaking the macros; a
    // kcal gap past 10% is therefore flagged on the meal, never silent.
    const kcalTarget = Number(meal.target_macros.calories_kcal);
    if (kcalTarget > 0) {
      const kcalDiff = Math.round(totals(items, "calories_kcal") - kcalTarget);
      if (kcalDiff > Math.max(10, Math.round(kcalTarget * 0.1))) {
        notes.push(`السعرات زايدة ${kcalDiff} سعرة عن الهدف بعد القص؛ راجع الطبق.`);
      }
    }
    if (items === meal.items && notes.length === 0) return meal;
    return { ...meal, items, ...(notes.length > 0 ? { trim_notes_ar: notes } : {}) };
  });
}

// B23-31: breakfast protein cap (preventive guard). Breakfast takes only its
// planned protein amount; the excess moves to the other meals. On every
// measured plate the trim already holds breakfast within ±1 g of target, so
// this is normally a no-op — it exists so a future overshoot (a template
// change, a new protein donor, a small-target client) is capped and moved
// instead of silently served. It runs on the final plate (after the H8
// passes), before the preflight audits it.
// Counted foods are never scaled: a counted egg white is 1 white = 33 g,
// so scaling it would lie about the count. A chicken donor never drops
// below the 50 g real-portion minimum (B23-32). What cannot be placed is
// noted on the breakfast meal in Arabic, never silent, never forced.
const COUNTED_PROTEIN_FOODS = new Set(["EGG_WHOLE_HARD_BOILED", "EGG_WHITE_COOKED"]);

const isBreakfastMeal = (meal) => {
  if (!meal || !Array.isArray(meal?.items)) return false;
  if (meal.meal_number === 1) return true;
  return /فطار|إفطار|افطار|breakfast/i.test(`${meal.meal_name_ar || ""} ${meal.name_ar || ""}`);
};

export function capBreakfastProteinAndRedistribute(meals = []) {
  if (!Array.isArray(meals)) return [];
  const breakfastIndex = meals.findIndex(isBreakfastMeal);
  if (breakfastIndex < 0) return meals;
  const breakfast = meals[breakfastIndex];
  if (!Array.isArray(breakfast.items) || !breakfast.target_macros || breakfast.fixed_portions === true) return meals;
  const proteinTarget = Number(breakfast.target_macros.protein_g);
  if (!(proteinTarget > 0)) return meals;
  const totalProtein = (list) => list.reduce((sum, item) => sum + (Number(item.protein_g) || 0), 0);
  const over = Math.round(totalProtein(breakfast.items) - proteinTarget);
  if (over < TRIM_ROUNDING_G) return meals;

  // Donors: uncounted PROTEIN items only, scaled down proportionally.
  // Floor-constrained donors (chicken, 50 g minimum) go first so a cap on
  // them is absorbed by the remaining donors instead of leaving breakfast
  // over target; the last donor absorbs the rounding.
  const items = breakfast.items.slice();
  const donors = items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item?.category === "PROTEIN" && !COUNTED_PROTEIN_FOODS.has(item.food_code)
      && (Number(item.protein_g) || 0) > 0 && (Number(item.portion_g) || 0) > 0)
    .sort((a, b) => {
      const floorA = a.item.food_code === "CHICKEN_BREAST" ? 1 : 0;
      const floorB = b.item.food_code === "CHICKEN_BREAST" ? 1 : 0;
      if (floorA !== floorB) return floorB - floorA;
      return (Number(b.item.protein_g) || 0) - (Number(a.item.protein_g) || 0);
    });
  let removed = 0;
  let remaining = over;
  for (let d = 0; d < donors.length && remaining > 0; d += 1) {
    const { item, index } = donors[d];
    const have = Number(item.protein_g) || 0;
    const portion = Number(item.portion_g) || 0;
    const pool = donors.slice(d).reduce((sum, { item: rest }) => sum + (Number(rest.protein_g) || 0), 0);
    let take = Math.min(remaining, Math.round((remaining * have) / (pool || 1)));
    // B23-32: a chicken anchor is a real portion — never scale it below
    // the 50 g minimum. The take is capped the same way the trim caps it.
    if (item.food_code === "CHICKEN_BREAST") {
      const maxTake = portion > CHICKEN_BREAST_MIN_G
        ? have * (1 - CHICKEN_BREAST_MIN_G / portion)
        : 0;
      take = Math.min(take, Math.floor(maxTake));
    }
    if (take < 1) continue;
    const factor = (have - take) / have;
    items[index] = trimScaleItem(item, factor);
    removed += take;
    remaining -= take;
  }

  // Receivers: the other meals' PROTEIN items, leanest first (mirror the
  // trim re-add: same portion caps, same carb/fat headroom, counted foods
  // never scaled). A receiver takes at most enough to reach its own target
  // plus the rounding slack, so the redistribution never pushes another
  // meal over its target.
  let toPlace = removed;
  const out = meals.slice();
  if (toPlace > 0) {
    for (let m = 0; m < out.length && toPlace > 0; m += 1) {
      if (m === breakfastIndex) continue;
      const meal = out[m];
      if (!Array.isArray(meal?.items) || !meal?.target_macros || meal.fixed_portions === true) continue;
      const mealProteinTarget = Number(meal.target_macros.protein_g);
      const mealCarbTarget = Number(meal.target_macros.carb_g);
      const mealFatTarget = Number(meal.target_macros.fat_g);
      if (!(mealProteinTarget > 0)) continue;
      let mealItems = meal.items.slice();
      let mealChanged = false;
      const totals = (list, macro) => list.reduce((sum, item) => sum + (Number(item[macro]) || 0), 0);
      const receiverDonors = mealItems
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => item?.category === "PROTEIN" && !COUNTED_PROTEIN_FOODS.has(item.food_code)
          && (Number(item.protein_g) || 0) > 0 && (Number(item.portion_g) || 0) > 0)
        .sort((a, b) => {
          const fatPerProteinA = (Number(a.item.fat_g) || 0) / (Number(a.item.protein_g) || 1);
          const fatPerProteinB = (Number(b.item.fat_g) || 0) / (Number(b.item.protein_g) || 1);
          if (fatPerProteinA !== fatPerProteinB) return fatPerProteinA - fatPerProteinB;
          return (Number(b.item.protein_g) || 0) - (Number(a.item.protein_g) || 0);
        });
      for (const { item, index } of receiverDonors) {
        if (toPlace <= 0) break;
        const have = Number(item.protein_g) || 0;
        const portion = Number(item.portion_g) || 0;
        let add = Math.min(toPlace, have * (TRIM_MAX_SCALE_UP - 1));
        const cap = PROTEIN_PORTION_CAPS_G[item.food_code];
        if (cap && portion > 0 && have > 0) {
          add = Math.min(add, Math.max(0, (cap - portion) * (have / portion)));
        }
        const carbPerProtein = have > 0 ? (Number(item.carb_g) || 0) / have : 0;
        if (carbPerProtein > 0 && mealCarbTarget > 0) {
          const carbHeadroom = Math.max(0, mealCarbTarget + TRIM_ROUNDING_G - 1 - totals(mealItems, "carb_g"));
          add = Math.min(add, Math.floor(carbHeadroom / carbPerProtein));
        }
        const fatPerProtein = have > 0 ? (Number(item.fat_g) || 0) / have : 0;
        if (fatPerProtein > 0 && mealFatTarget > 0) {
          const fatHeadroom = Math.max(0, mealFatTarget + TRIM_ROUNDING_G - 1 - totals(mealItems, "fat_g"));
          add = Math.min(add, Math.floor(fatHeadroom / fatPerProtein));
        }
        // Never push the receiver past its own target + rounding slack.
        add = Math.min(add, Math.max(0, mealProteinTarget + TRIM_ROUNDING_G - 1 - totals(mealItems, "protein_g")));
        if (add < 1) continue;
        const factor = (have + add) / have;
        mealItems[index] = trimScaleItem(item, factor);
        mealChanged = true;
        toPlace -= add;
      }
      if (mealChanged) out[m] = { ...meal, items: mealItems };
    }
  }

  const placed = removed - toPlace;
  const cappedBreakfast = { ...breakfast, items };
  if (over - placed > 0) {
    const existing = Array.isArray(breakfast.trim_notes_ar) ? breakfast.trim_notes_ar.slice() : [];
    existing.push(`البروتين زايد ${over} جم عن هدف الفطار؛ اتنقل ${placed} جم للوجبات التانية و${over - placed} جم لسه مش متظبطة؛ راجع الطبق.`);
    cappedBreakfast.trim_notes_ar = existing;
  }
  out[breakfastIndex] = cappedBreakfast;
  return out;
}

const itemKcal = (item) => Number(item?.calories_kcal)
  || (Number(item?.protein_g) || 0) * 4 + (Number(item?.carb_g) || 0) * 4 + (Number(item?.fat_g) || 0) * 9;

/**
 * Swaps are built from the food database, but a template may state its own macros for an item (a
 * boiled-egg omelette, egg whites under the omelette code). Each item keeps only the swaps that are
 * equivalent to the item as the client sees it (swapExchangeRules), after the oil a swap says to
 * leave out.
 */
export function keepEquivalentSwaps(meals = []) {
  if (!Array.isArray(meals)) return meals;
  return meals.map((meal) => {
    if (!Array.isArray(meal?.items)) return meal;
    return {
      ...meal,
      items: meal.items.map((item) => {
        // Protein powder is never swapped: taken as it is, the coach told when it runs out.
        if (isNoSwapFood(item?.food_code)) return { ...item, swaps: [], swap_note_ar: NO_SWAP_NOTE_AR };
        if (!Array.isArray(item?.swaps) || item.swaps.length === 0) return item;
        const swaps = item.swaps.filter((swap) => {
          const oil = (Number(swap?.oil_deduction_g) || 0) - (Number(swap?.oil_addition_g) || 0);
          return isEquivalentSwap({
            fromCode: item.food_code, toCode: swap?.food_code,
            fromKcal: itemKcal(item), toKcal: itemKcal(swap) - oil * 9,
            fromFat: Number(item.fat_g) || 0, toFat: (Number(swap?.fat_g) || 0) - oil,
          });
        });
        return swaps.length === item.swaps.length ? item : { ...item, swaps };
      }),
    };
  });
}

export function enforceClinicalSafety(meals = [], allergenContext = {}) {
  if (!Array.isArray(meals)) return meals;
  const known = (code) => Boolean(FOOD_SWAP_DATABASE[code]);

  // A safety swap can replace the protein a title names (chicken out,
  // fish in), so the title invariant runs on the swapped plates (item 6).
  return retitleMealsToServedProtein(meals.map((meal) => {
    // The meal's own context: an explicit label wins; otherwise meal 1 is
    // breakfast (the generated meals carry a number, not a label). The
    // levothyroxine breakfast lock needs this — without it a dairy item
    // placed directly on the breakfast plate would be judged as lunch.
    const mealContext = String(
      meal.meal_context || meal.context || meal.meal_type ||
      (meal.meal_number === 1 ? "BREAKFAST" : "LUNCH")
    ).toUpperCase();
    const unsafe = (code) => known(code) && !isFoodClinicallySafe(code, allergenContext, mealContext);
    // Disliked but clinically fine: replaced when an alternative exists, otherwise kept with a coach note.
    const withoutDislikes = { ...allergenContext, dislikedFoodCodes: undefined };
    const onlyDisliked = (code) => isFoodClinicallySafe(code, withoutDislikes, mealContext);
    const withoutCooking = { ...allergenContext, cookingAbility: undefined };
    const onlyCooking = (code) => Boolean(allergenContext.cookingAbility)
      && isFoodClinicallySafe(code, withoutCooking, mealContext);

    const items = meal.items || [];
    if (!items.some((item) => unsafe(item.food_code))) return meal;
    // Foods already on this plate: a replacement takes another food when one exists (two items
    // replaced by the same shakshouka made one breakfast hold it twice).
    const onPlate = new Set(items.map((item) => item.food_code));
    const usable = (swap) => swap?.food_code && known(swap.food_code) && !unsafe(swap.food_code);
    const pick = (list) => list.find((swap) => usable(swap) && !onPlate.has(swap.food_code)) || list.find(usable);

    return {
      ...meal,
      items: items.map((item) => {
        if (!unsafe(item.food_code)) return item;
        let swaps = Array.isArray(item.swaps) ? item.swaps : [];
        let chosen = pick(swaps);
        if (!chosen) {
          // Some templates place an item with no swap list at all (the bariatric omelette): compute
          // the equivalents now, for the same portion and meal, already filtered for this client.
          const category = String(item.category || "PROTEIN").toUpperCase();
          swaps = generateSmartSwaps(category, Number(item.portion_g) || 100, item.food_code, mealContext, 0, allergenContext);
          chosen = pick(swaps);
        }
        if (!chosen) {
          // Safety comes before taste: with no equivalent safe swap, take the closest safe food of
          // the same kind first, then the closest in energy.
          const category = String(item.category || "PROTEIN").toUpperCase();
          const kcal = Number(item.calories_kcal) || 1;
          swaps = buildSmartSwapCandidates(category, Number(item.portion_g) || 100, item.food_code, mealContext, 0, allergenContext)
            .filter((swap) => swap?.food_code && known(swap.food_code) && !unsafe(swap.food_code))
            .sort((a, b) => (sharesSwapFamily(item.food_code, b.food_code) - sharesSwapFamily(item.food_code, a.food_code))
              || (foreignFoodRank(a.food_code, allergenContext.country) - foreignFoodRank(b.food_code, allergenContext.country))
              || (Math.abs(a.calories_kcal - kcal) - Math.abs(b.calories_kcal - kcal)));
          chosen = pick(swaps);
        }
        // A cooked salad side has a ready cold one.
        if (!chosen && item.food_code === "SAUTEED_VEGGIES" && !unsafe("MEDITERRANEAN_SALAD")) {
          const salad = FOOD_SWAP_DATABASE.MEDITERRANEAN_SALAD;
          const grams = Number(item.portion_g) || 100;
          chosen = {
            food_code: "MEDITERRANEAN_SALAD",
            name_ar: salad.name_ar,
            name_en: salad.name_en,
            equivalent_grams: grams,
            household_desc: `${grams} جم`,
            protein_g: Math.round(grams * (salad.protein_per_100g || 0) / 100),
            carb_g: Math.round(grams * (salad.carb_per_100g || 0) / 100),
            fat_g: Math.round(grams * (salad.fat_per_100g || 0) / 100),
            calories_kcal: Math.round(grams * ((salad.protein_per_100g || 0) * 4 + (salad.carb_per_100g || 0) * 4 + (salad.fat_per_100g || 0) * 9) / 100),
          };
        }
        if (!chosen && onlyCooking(item.food_code)) {
          return { ...item, cooking_note_ar: COOKING_SLOT_NOTE_AR };
        }
        if (!chosen && onlyDisliked(item.food_code)) {
          return {
            ...item,
            preference_note_ar: "المتدرب ذكر إنه مش بيحب الصنف ده، ومفيش بديل مناسب محسوب له؛ راجعه معاه.",
          };
        }
        if (!chosen) {
          return {
            ...item,
            clinically_unsafe: true,
            clinical_warning_ar: "هذا الصنف يتعارض مع الملف الطبي للمتدرب ولا يوجد بديل آمن محسوب له؛ راجعه قبل النشر.",
          };
        }
        onPlate.add(chosen.food_code);
        return {
          ...item,
          food_code: chosen.food_code,
          name_ar: chosen.name_ar,
          name_en: chosen.name_en,
          portion_g: chosen.equivalent_grams ?? item.portion_g,
          household_measurement: chosen.household_desc ?? item.household_measurement,
          protein_g: chosen.protein_g,
          carb_g: chosen.carb_g,
          fat_g: chosen.fat_g,
          calories_kcal: chosen.calories_kcal,
          swaps: swaps.filter((swap) => swap !== chosen && !unsafe(swap.food_code)),
          ...(onlyDisliked(item.food_code)
            ? { replaced_for_preference_from: item.food_code }
            : { replaced_for_clinical_safety_from: item.food_code }),
        };
      }),
    };
  }));
}

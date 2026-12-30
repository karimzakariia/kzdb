/**
 * What a client can prepare (intake food_prep_ability). Explicit allow lists: a food not named here
 * is not offered to a client with a limited kitchen. FULL_KITCHEN, an unknown value and a missing
 * value restrict nothing.
 */

// Eaten as bought or cold: no heat at all.
const NO_HEAT_FOODS = [
  "GREEK_YOGURT", "COTTAGE_CHEESE", "LABNEH_LIGHT", "LABAN_RAYEB_LOWFAT", "LOW_FAT_MOZZARELLA",
  "SKIM_MILK", "LACTOSE_FREE_MILK", "ALMOND_MILK_UNSWEETENED", "OAT_MILK", "RICE_MILK",
  "WHEY_PROTEIN", "PEA_RICE_PROTEIN_POWDER",
  "CANNED_TUNA", "SMOKED_TURKEY", "LUPINI_BEANS",
  "BALADI_BREAD", "TAMEES_BREAD_WHOLEWHEAT", "SAJ_BREAD_WHOLEWHEAT", "BROWN_TOAST", "RICE_CAKES",
  "AIR_POPPED_POPCORN", "ROLLED_OATS",
  "DATES_KHALAS", "BANANA_FRESH", "APPLE_FRESH", "STRAWBERRY_FRESH", "WATERMELON_FRESH",
  "ORANGE_FRESH", "FRESH_GUAVA",
  "OLIVE_OIL", "RAW_TAHINI", "PEANUT_BUTTER", "FRESH_AVOCADO", "RAW_ALMONDS", "HEMP_CHIA_SEEDS",
  "CHIA_SEEDS", "DARK_CHOCOLATE_85", "MEDITERRANEAN_SALAD",
];

// Ready-cooked food that only needs warming. Stove cooking (omelette, shakshouka, grilling halloumi,
// boiling eggs) is not on it.
const REHEATABLE_FOODS = [
  "CHICKEN_BREAST", "LEAN_BEEF", "CAMEL_MEAT_LEAN", "TILAPIA_FISH", "SALMON_FISH", "HAMOUR_FISH",
  "KANAAD_KINGFISH", "BOURI_FISH",
  "FOUL_MUDAMMAS", "MIXED_LEGUMES_STEW",
  "BASMATI_RICE", "EGYPTIAN_RICE", "KABSA_SPICED_RICE", "COOKED_QUINOA", "FREEKEH_COOKED",
  "WHOLE_WHEAT_PASTA", "ROASTED_POTATOES", "SWEET_POTATO", "SAUTEED_VEGGIES", "NATURAL_BUTTER_GHEE",
];

const ALLOWED = Object.freeze({
  NO_KITCHEN: new Set(NO_HEAT_FOODS),
  REHEAT_ONLY: new Set([...NO_HEAT_FOODS, ...REHEATABLE_FOODS]),
});

export const COOKING_SLOT_NOTE_AR = "العميل معندوش إمكانية يجهّز الصنف ده، ومفيش بديل مناسب آمن له؛ الكوتش يراجعه معاه.";

export function readCookingAbility(value) {
  const key = String(value || "").trim().toUpperCase();
  return ALLOWED[key] ? key : null;
}

export function isAllowedForCooking(foodCode, ability) {
  return !ALLOWED[ability] || ALLOWED[ability].has(foodCode);
}

// The plan-level coach note: which served foods the client cannot prepare.
export function cookingAbilityNotes(meals = [], context = {}) {
  if (!context.cookingAbility) return null;
  const names = [...new Set(meals.flatMap((meal) => meal.items || [])
    .filter((item) => !isAllowedForCooking(item.food_code, context.cookingAbility))
    .map((item) => item.name_ar || item.food_code))];
  if (names.length === 0) return null;
  return `تنبيه إمكانية الطبخ: الأصناف دي محتاجة تجهيز مش متاح للعميل ومالهاش بديل مناسب: ${names.join("، ")}.`;
}

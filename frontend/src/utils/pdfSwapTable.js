/**
 * The PDF's instant food swap table. Every food is checked with the same rule the client app's
 * swap window uses (isFoodClinicallySafe), against the exclusions the server reports.
 */
import { FOOD_DATABASE, isFoodClinicallySafe } from './foodSwapEngine.js';
import { webCodesForDislikes } from './dislikedFoods.js';

const food = (text, ...codes) => ({ text, codes });

const ROWS = [
  {
    base: food('100 جم صدور دجاج مشوية', 'CHICKEN_BREAST'),
    options: [
      food('125 جم سمك فيليه مشوي', 'COD_ATLANTIC_COOKED', 'TILAPIA_BOLTI_GRILLED'),
      food('110 جم لحم بقري صافي (5% دهون)', 'LEAN_GROUND_BEEF_95_5'),
      food('130 جم جمبري مشوي', 'SHRIMP_GRILLED'),
      food('130 جم تونة مصفاة بالماء', 'CANNED_TUNA_IN_WATER'),
    ],
  },
  {
    base: food('100 جم أرز بسمتي مطبوخ', 'BASMATI_RICE_COOKED'),
    options: [
      food('110 جم بطاطس مسلوقة/مشوية', 'BOILED_POTATOES'),
      food('100 جم بطاطا حلوة مشوية', 'SWEET_POTATO_BAKED'),
      food('35 جم شوفان كامل الحبة خام', 'ROLLED_OATS_RAW'),
      food('2 شريحة خبز توست بني حبوب كاملة', 'WHOLE_WHEAT_TOAST'),
    ],
  },
  {
    base: food('100 جم جبن قريش طبيعي', 'COTTAGE_CHEESE_NATURAL'),
    options: [
      food('120 جم زبادي يوناني 0% دسم', 'GREEK_YOGURT_NONFAT'),
      food('4 بياض بيض كبير', 'EGG_WHITE'),
      food('1 مكيال واي بروتين أيزوليت (25 جم)', 'WHEY_PROTEIN_ISOLATE'),
    ],
  },
  {
    base: food('10 جم زيت زيتون بكر', 'EXTRA_VIRGIN_OLIVE_OIL'),
    options: [
      food('15 جم زبدة فول سوداني طبيعية 100%', 'NATURAL_PEANUT_BUTTER'),
      food('40 جم أفوكادو طازج', 'FRESH_AVOCADO'),
      food('15 جم مكسرات نيئة (لوز أو جوز)', 'RAW_ALMONDS', 'RAW_WALNUTS'),
    ],
  },
];

/** Rows of { label, options[] }, or null when the client's exclusions cannot be read. */
export function buildPdfSwapRows(response) {
  const constraints = response?.clinical_constraints;
  if (!constraints || typeof constraints !== 'object') return null;
  const profile = {
    ...constraints,
    allergies: [
      ...(Array.isArray(constraints.allergies) ? constraints.allergies : []),
      ...(Array.isArray(response.user?.allergies) ? response.user.allergies : []),
    ],
    disliked_food_codes: webCodesForDislikes(constraints.disliked_foods),
    fasting_context: response.fasting_context || null,
  };
  // Lactose intolerance: the table drops dairy unless it is lactose free ("low lactose" is not offered).
  const noDairy = profile.is_lactose_intolerant === true || profile.allergies.some((a) => /lactose|لاكتوز/i.test(String(a)));
  const hasLactose = (item) => (item.is_dairy || item.allergens?.includes('DAIRY')) && !item.is_lactose_free && !item.code.includes('LACTOSE_FREE');
  const safe = ({ codes }) => codes.every((code) => FOOD_DATABASE[code] && isFoodClinicallySafe(FOOD_DATABASE[code], profile)
    && !(noDairy && hasLactose(FOOD_DATABASE[code])));
  return ROWS
    .filter((row) => safe(row.base))
    .map((row) => ({ label: row.base.text, options: row.options.filter(safe).map((option) => option.text) }))
    .filter((row) => row.options.length > 0);
}

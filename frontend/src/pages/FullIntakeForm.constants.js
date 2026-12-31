/**
 * Medical-condition pills of the deep intake form (FullIntakeForm.jsx).
 * Kept in a plain module so the options are testable without rendering
 * the form. Keys are the values the form stores in
 * medical_conditions.selected; the adapter maps them to canonical
 * condition codes. PCOS is asked in the women's-cases question, not here.
 * Every other illness goes to the free-text field, which holds the plan
 * for coach review.
 * B38-1: "diabetes" is diabetes alone and "insulin_resistance" is its own pill.
 */
export const MEDICAL_CONDITION_OPTIONS = Object.freeze([
  { key: "bariatric_surgery", label: "تكميم معدة / تحويل مسار" },
  { key: "diabetes", label: "سكري" },
  { key: "insulin_resistance", label: "مقاومة أنسولين" },
  { key: "thyroid", label: "اضطرابات الغدة الدرقية" },
  { key: "gi_tract", label: "قولون عصبي / ارتجاع مريء" },
  { key: "hypertension", label: "ضغط دم مرتفع" },
  { key: "heart_condition", label: "مرض في القلب (مشخص من دكتور)" },
]);

/**
 * Pills the form no longer offers. An old draft may still hold one: it is shown
 * as a chip the client can keep or remove, and it is still submitted.
 */
export const LEGACY_CONDITION_LABELS = Object.freeze({
  favism_g6pd: "أنيميا الفول (G6PD)",
  hepatic: "أمراض الكبد / دهون على الكبد",
  renal: "أمراض الكلى",
  gout: "نقرس / يوريك أسيد مرتفع",
  asthma: "ربو / حساسية صدر",
  high_cholesterol: "كوليسترول مرتفع",
  osteoporosis: "هشاشة عظام",
  epilepsy: "صرع",
  depression_anxiety: "اكتئاب / قلق",
  arthritis: "التهاب مفاصل",
  celiac: "سيلياك / حساسية القمح",
});

/**
 * Dietary-preference pills (S1 item 9). "vegetarian" means no meat or fish
 * (eggs and dairy stay); the adapter maps it to the full meat/fish
 * exclusion, mirroring how C13's vegetarianism was encoded via disliked
 * foods. "none" is the default (no preference).
 */
export const DIETARY_PREFERENCE_OPTIONS = Object.freeze([
  { key: "none", label: "عادي — آكل كل حاجة" },
  { key: "vegetarian", label: "نباتي — لا آكل لحوم أو أسماك" },
]);

// Same limits as the server (intake-adapter.js): anything outside them is refused there.
export const BODY_RANGES = [
  { field: 'height_cm', label: 'الطول', unit: 'سم', min: 120, max: 250, value: (f) => f.height_cm },
  { field: 'weight_kg', label: 'الوزن', unit: 'كجم', min: 30, max: 300, value: (f) => f.weight_kg },
  { field: 'waist_cm', label: 'محيط الخصر', unit: 'سم', min: 40, max: 200, value: (f) => f.circumferences?.waist_cm },
];

/** The first typed measurement outside its range, as { field, message }, or null. Empty is not judged. */
export function bodyRangeError(formData) {
  for (const { field, label, unit, min, max, value } of BODY_RANGES) {
    const raw = String(value(formData) ?? '').trim();
    if (raw && !(Number(raw) >= min && Number(raw) <= max)) {
      return { field, message: `${label} لازم يكون من ${min} إلى ${max} ${unit}.` };
    }
  }
  return null;
}

/**
 * The object the master engine builds a plan from.
 *
 * The canonical intake is a strict whitelist DTO: it cannot carry the answers the engines read
 * straight from the form (tape measures, focus muscles, bariatric capacity, dislikes, fasting and
 * shift answers, ...). Generation used to hand the engine the canonical intake alone, so every one
 * of those reads was undefined. This adds back a named whitelist of raw answers beside the
 * canonical keys. Canonical keys always win; nothing outside the whitelist travels.
 */

export const RAW_ENGINE_KEYS = Object.freeze([
  "circumferences",
  "body_fat",
  "body_fat_percent",
  "body_fat_percentage",
  "bodyFat",
  "bodyFatPct",
  "measurement_quality",
  "biomarkers",
  "baseline_biomarkers",
  "bloodwork",
  "focus_muscles",
  "medical_conditions",
  "smoking_status",
  "female_pregnancy",
  "is_pregnant",
  "isLactating",
  "gender",
  "religion",
  "christianFastingStyle",
  "meal_structure",
  "sleep_schedule",
  "preferred_workout_time",
  "bedtime",
  "wake_time",
  "training_environment",
  "injuries_map",
  "strict_allergies",
  "allergies_and_dislikes",
  "disliked_foods",
  "dietary_preference",
  "digestive_issues",
  "food_prep_ability",
  "beverage_sugar_intake",
  "current_meds_supplements",
  "current_meds_supplements_list",
  "client_country",
]);

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isBlank = (v) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

// Lists and texts a clinical rule reads. When two nested levels disagree, what either level reports is
// kept: a "none" tick or a different note on the outer level must not hide an inner allergy,
// condition, injury, medication or symptom.
const SAFETY_LISTS = new Set([
  'strict_allergies', 'allergies', 'allergies_and_dislikes', 'disliked_foods', 'excluded_foods',
  'excludedFoodsList', 'excludedFoodCodes', 'current_meds_supplements_list', 'dangerous_symptoms',
  'medical_conditions.selected', 'medical_conditions.heart.recent_events', 'injuries', 'injuries_map.selected_areas',
  'injuries_map.knee', 'injuries_map.spine_back', 'injuries_map.shoulder', 'injuries_map.core',
  'injuries_map.ankle', 'injuries_map.other_joints',
]);
const SAFETY_TEXTS = new Set([
  'current_meds_supplements', 'other_allergies', 'disliked_foods_text', 'digestive_issues',
  'medical_conditions.other_condition_text', 'medical_conditions.other_notes',
]);
// The values the blank form rests at: nothing the client chose.
const RESTING_VALUES = { religion: 'OTHER', 'cardio.walkingAbility': 'UNKNOWN', 'health_data_consent.accepted': false };

const isBlankAnswer = (value, path) => value === undefined || value === null || value === ''
  || (Array.isArray(value) && value.length === 0) || (path in RESTING_VALUES && value === RESTING_VALUES[path]);

const listOf = (value) => {
  if (Array.isArray(value)) return value;
  return typeof value === 'string' ? value.split(',').map((item) => item.trim()) : [];
};
const realItems = (value) => listOf(value).filter((item) => item && String(item).toLowerCase() !== 'none');

/** Every real item of both levels, or undefined when neither has one. */
function combineLists(inner, outer) {
  const items = [...new Map([...realItems(inner), ...realItems(outer)].map((item) => [JSON.stringify(item), item])).values()];
  if (items.length === 0) return undefined;
  return typeof inner === 'string' && typeof outer === 'string' ? items.join(', ') : items;
}

function combineTexts(inner, outer) {
  const [a, b] = [outer.trim(), inner.trim()];
  if (a.includes(b)) return outer;
  return b.includes(a) ? inner : `${a} | ${b}`;
}

function overlay(inner, outer, prefix = '') {
  const out = { ...inner };
  for (const [key, value] of Object.entries(outer)) {
    const path = `${prefix}${key}`;
    if (!(key in out)) { out[key] = value; continue; }
    const combined = SAFETY_LISTS.has(path) ? combineLists(out[key], value) : undefined;
    if (combined !== undefined) out[key] = combined;
    else if (SAFETY_TEXTS.has(path) && typeof value === 'string' && typeof out[key] === 'string' && value.trim() && out[key].trim()) {
      out[key] = combineTexts(out[key], value);
    } else if (isObject(value) && isObject(out[key])) out[key] = overlay(out[key], value, `${path}.`);
    else if (!isBlankAnswer(value, path)) out[key] = value;
  }
  // The yes/no answer follows the merged list.
  if (prefix === 'medical_conditions.' && (realItems(out.selected).length || String(out.other_condition_text || '').trim())) out.has_conditions = true;
  if (prefix === 'injuries_map.' && realItems(out.selected_areas).length) out.has_injuries = true;
  return out;
}

// Stored submissions can nest the form under `answers` any number of times. Flattened the same way
// as unwrapIntakeAnswers in the frontend: objects merge key by key, a filled outer value wins and a
// blank one never erases the inner answer, and safety lists and notes of both levels are kept. The result
// has no `answers` key.
export function unwrapAnswers(raw) {
  const layers = [];
  let current = raw;
  while (isObject(current)) {
    const { answers, ...layer } = current;
    layers.push(layer);
    current = answers;
  }
  return layers.reduceRight((merged, layer) => overlay(merged, layer), {});
}

export function toEngineInput(canonical, answers, country) {
  const raw = unwrapAnswers(answers);
  const picked = {};
  for (const key of RAW_ENGINE_KEYS) {
    if (raw[key] !== undefined && raw[key] !== null) picked[key] = raw[key];
  }

  // A canonical-shaped submission keeps some of these inside body / medical, which the canonical
  // keys below replace; lift them so they are not lost.
  const body = isObject(raw.body) ? raw.body : {};
  const circumferences = { ...(isObject(picked.circumferences) ? picked.circumferences : {}) };
  const lift = (target, key, value) => {
    if (isBlank(target[key]) && !isBlank(value)) target[key] = value;
  };
  lift(circumferences, "neck_cm", body.neckCm ?? body.neck_cm);
  lift(circumferences, "hips_cm", body.hipCm ?? body.hip_cm);
  if (Object.keys(circumferences).length > 0) picked.circumferences = circumferences;
  lift(picked, "body_fat", body.bodyFat ?? body.body_fat ?? body.bodyFatPct ?? body.body_fat_pct);
  lift(picked, "biomarkers", raw.medical?.biomarkers);
  lift(picked, "baseline_biomarkers", raw.medical?.baseline_biomarkers);

  if (country) picked.client_country = country;

  const merged = { ...picked, ...(canonical || {}) };
  // The flat form's body carries no measurement quality; a client who said the numbers are rough
  // must not have them treated as measured.
  if (merged.body && merged.body.measurementQuality === "UNKNOWN"
    && ["LOW", "APPROXIMATE"].includes(String(picked.measurement_quality || "").toUpperCase())) {
    merged.body = { ...merged.body, measurementQuality: "LOW" };
  }
  return merged;
}

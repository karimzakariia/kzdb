/**
 * Restoring saved intake drafts, and the early service-scope warning of the form.
 */

/** Saved with every new draft, so the old-template cleanup never touches real answers. */
export const INTAKE_FORM_VERSION = 2;

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * A draft saved before the form stopped pre-selecting answers. The old template
 * always carried diabetes.type "type2"; the current form cannot set it at all.
 */
export function isPreNoPreselectDraft(layer) {
  return !layer?.form_version && layer?.medical_conditions?.diabetes?.type === 'type2';
}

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
    } else if (isPlainObject(value) && isPlainObject(out[key])) out[key] = overlay(out[key], value, `${path}.`);
    else if (!isBlankAnswer(value, path)) out[key] = value;
  }
  // The yes/no answer follows the merged list.
  if (prefix === 'medical_conditions.' && (realItems(out.selected).length || String(out.other_condition_text || '').trim())) out.has_conditions = true;
  if (prefix === 'injuries_map.' && realItems(out.selected_areas).length) out.has_injuries = true;
  return out;
}

/**
 * The server returns a draft as { answers: form }, and drafts re-saved by the old form
 * nested that wrapper again inside itself. Flattens any depth into one object with no
 * `answers` key: a filled outer value wins over an inner one, a blank one never does, and
 * the safety lists and notes of both levels are kept (same rules as the server's unwrapAnswers).
 * `prepareLayer` may clean each level before it is merged.
 */
export function unwrapIntakeAnswers(raw, prepareLayer = (layer) => layer) {
  const layers = [];
  let current = raw;
  while (isPlainObject(current)) {
    const { answers, ...layer } = current;
    const { answers: _stray, ...prepared } = prepareLayer(layer);
    layers.push(prepared);
    current = answers;
  }
  return layers.reduceRight((merged, layer) => overlay(merged, layer), {});
}

// Same limits as src/api/services/serviceScope.js (kept in step by a test).
const MIN_TRAINEE_AGE = 14;
const MAX_TRAINEE_AGE = 55;

/** Arabic warnings for a case the service will refuse, shown before the rest of the form. */
export function intakeScopeWarnings(formData) {
  const warnings = [];
  const age = Number(formData?.age);
  if (age > 0 && age < MIN_TRAINEE_AGE) {
    warnings.push({ code: 'TOO_YOUNG', message: `الخدمة بتبدأ من سن ${MIN_TRAINEE_AGE} سنة. لو سنك أقل، مش هنقدر نعمل لك خطة — تابع مع دكتور أطفال أو تغذية أطفال.` });
  }
  if (age > MAX_TRAINEE_AGE) {
    warnings.push({ code: 'OUT_OF_SCOPE_AGE', message: `البرنامج ده لحد سن ${MAX_TRAINEE_AGE} سنة. لو سنك أكبر، مش هنقدر نعمل لك خطة حالياً — كلم الكوتش قبل ما تكمل.` });
  }
  const medical = formData?.medical_conditions || {};
  const selected = Array.isArray(medical.selected) ? medical.selected : [];
  if (selected.some((key) => /heart|cardiac/i.test(String(key)))) {
    const events = Array.isArray(medical.heart?.recent_events) ? medical.heart.recent_events : [];
    if (medical.heart?.doctor_clearance !== 'YES' || events.some((event) => event && event !== 'none')) {
      warnings.push({ code: 'HEART_CONDITION', message: 'مرض القلب: مش هنقدر نعمل لك خطة من غير تصريح مكتوب من دكتور القلب، ومن غير أي حدث قلبي في آخر 6 شهور.' });
    }
  }
  return warnings;
}

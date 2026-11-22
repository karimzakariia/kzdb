/**
 * FullIntakeForm template — the EMPTY starting point (B26-A, P3).
 *
 * The old DEFAULT_MASTER_INTAKE opened the form on a draft full of
 * answers the client never chose (male, 4 training days, no conditions,
 * Muslim + a Christian fasting style, 23:00 bedtime, ...). The autosave
 * then wrote that template to the server draft after 1200ms, so the
 * template's answers were stored as the client's own.
 *
 * The form now opens on EMPTY_MASTER_INTAKE: every choice field is ''
 * (strings), null (yes/no answers and numbers not yet given) or [] (multi
 * selections). Nothing is selected until the client taps it. The only
 * values that stay non-empty are the ones that are NOT answers:
 * health_data_consent.accepted stays false (consent must be actively
 * given) and cardio.walkingAbility stays 'UNKNOWN' — the fail-closed
 * unknown that holds cardio for coach review instead of passing as EASY.
 * One deliberate exception (Batch 35, owner decision 2026-11-22): religion
 * rests at 'OTHER' (regular, no religious fasting) so the form never
 * blocks on it; a client who fasts changes it with one tap.
 *
 * stripLegacyTemplateDefaults() handles drafts saved BEFORE this fix:
 * on first open after the fix, any value that equals a known old-template
 * default is reset to its empty value, so template values are never
 * presented as the client's answers again. A value that happens to equal
 * an old default AND was genuinely chosen is also reset — re-answering
 * one tap is cheap; a fabricated clinical answer is not.
 */

/** The blank intake: same shape as the old template, no chosen answers. */
export const EMPTY_MASTER_INTAKE = {
  // Mandatory health-data processing consent (PDPL), given before any answer leaves the device.
  health_data_consent: { accepted: false, version: '', accepted_at: '' },

  // Screen 1: Biometrics & Target
  gender: '',
  age: '',
  height_cm: '',
  weight_kg: '',
  circumferences: {
    neck_cm: '',
    waist_cm: '',
    hips_cm: ''
  },
  primary_goal: '',
  neat_level: '',
  average_daily_steps: '',
  occupation_type: '',

  // Screen 2: Clinical & Injury Matrix
  dangerous_symptoms: [],
  medical_conditions: {
    has_conditions: null,
    selected: [],
    bariatric: { is_operated: null, meal_capacity_grams: '', dumping_syndrome: null },
    diabetes: { type: '', uses_insulin: null, hba1c: '' },
    favism_g6pd: null,
    female_cases: { is_pcos: null, is_postpartum: null },
    hypertension: null,
    gout: null
  },
  injuries_map: {
    has_injuries: null,
    selected_areas: [],
    knee: [],
    spine_back: [],
    shoulder: [],
    core: [],
    ankle: [],
    other_joints: [],
    injury_nature: '',
    pain_relieved_by_rest: null,
    // P1-B4: reported pain level (0-10, null = not answered yet, never invented),
    // numbness and weakness flags for the medical-review rules.
    pain_level: null,
    numbness: null,
    weakness: null
  },
  // P1-B4: walking ability on the real enum (EASY / LIMITED / UNKNOWN).
  // UNKNOWN is the default: an unanswered question must hold cardio for
  // coach review, never pass as EASY.
  cardio: { walkingAbility: 'UNKNOWN' },
  current_meds_supplements_list: [],
  current_meds_supplements: '',

  // Screen 3: Nutrition & Lifestyle
  // Batch 35 (Karim, 2026-11-22): religion pre-selects the regular option
  // (OTHER = no religious fasting) so the form never blocks on it; clients
  // who fast change it in the nutrition step.
  religion: 'OTHER',
  christianFastingStyle: '',
  strict_allergies: [],
  food_budget: '',
  food_prep_ability: '',
  meal_structure: {
    meals_count: '',
    intermittent_fasting: ''
  },
  beverage_sugar_intake: '',
  sleep_schedule: {
    pattern: '', // 'regular_night' | 'rotating_shifts' | 'night_shift' | 'irregular'
    average_hours: '',
    bedtime_hour: ''
  },
  // B23-24: smoking ('' = not answered yet, never invented). B23-21: the
  // intake recovery baseline 0-10 + the date it was measured (null = not answered).
  smoking_status: '',
  cigarettes_per_day: '',
  intake_fatigue_baseline: null,
  intake_fatigue_measured_at: null,
  disliked_foods: [],
  // S1 (item 9): the dedicated vegetarian field. '' = not answered yet;
  // 'none' means no restriction, 'vegetarian' means no meat or fish (eggs and dairy stay).
  dietary_preference: '',

  // Screen 4: Training & Media
  training_environment: '',
  training_logistics: {
    days_per_week: '',
    experience_level: '',
    has_other_sports: null,
    sports_name: '',
    hours_per_week: ''
  },
  recent_training: '',
  focus_muscles: [],
  media_uploads: {
    front_url: '',
    side_url: '',
    back_url: '',
    inbody_report_url: '',
    medical_reports_urls: []
  }
};

/**
 * Old-template defaults, as { path, oldValue, emptyValue } triples.
 * Any loaded draft value that equals oldValue at path is a template
 * value, not a client answer, and is reset to emptyValue.
 */
export const LEGACY_TEMPLATE_DEFAULTS = [
  { path: 'gender', oldValue: 'male', emptyValue: '' },
  { path: 'primary_goal', oldValue: 'recomposition', emptyValue: '' },
  { path: 'neat_level', oldValue: 'moderate', emptyValue: '' },
  { path: 'average_daily_steps', oldValue: 'unknown', emptyValue: '' },
  { path: 'occupation_type', oldValue: 'DESK_OFFICE', emptyValue: '' },
  { path: 'dangerous_symptoms', oldValue: ['NONE'], emptyValue: [] },
  { path: 'medical_conditions.has_conditions', oldValue: false, emptyValue: null },
  { path: 'medical_conditions.selected', oldValue: ['none'], emptyValue: [] },
  { path: 'medical_conditions.bariatric.is_operated', oldValue: false, emptyValue: null },
  { path: 'medical_conditions.bariatric.meal_capacity_grams', oldValue: '150_200', emptyValue: '' },
  { path: 'medical_conditions.bariatric.dumping_syndrome', oldValue: false, emptyValue: null },
  { path: 'medical_conditions.diabetes.type', oldValue: 'type2', emptyValue: '' },
  { path: 'medical_conditions.diabetes.uses_insulin', oldValue: false, emptyValue: null },
  { path: 'medical_conditions.favism_g6pd', oldValue: false, emptyValue: null },
  { path: 'medical_conditions.female_cases.is_pcos', oldValue: false, emptyValue: null },
  { path: 'medical_conditions.female_cases.is_postpartum', oldValue: false, emptyValue: null },
  { path: 'medical_conditions.hypertension', oldValue: false, emptyValue: null },
  { path: 'medical_conditions.gout', oldValue: false, emptyValue: null },
  { path: 'injuries_map.has_injuries', oldValue: false, emptyValue: null },
  { path: 'injuries_map.selected_areas', oldValue: ['none'], emptyValue: [] },
  { path: 'injuries_map.injury_nature', oldValue: 'chronic', emptyValue: '' },
  { path: 'injuries_map.pain_relieved_by_rest', oldValue: true, emptyValue: null },
  { path: 'injuries_map.numbness', oldValue: false, emptyValue: null },
  { path: 'injuries_map.weakness', oldValue: false, emptyValue: null },
  // Batch 35 (owner decision, 2026-11-22): the fabricated legacy 'MUSLIM'
  // now resets to the field's resting value 'OTHER' (regular, no religious
  // fasting) instead of '' — religion always rests at a real answer.
  { path: 'religion', oldValue: 'MUSLIM', emptyValue: 'OTHER' },
  { path: 'christianFastingStyle', oldValue: 'PESCATARIAN_ALLOWED', emptyValue: '' },
  { path: 'food_budget', oldValue: 'MEDIUM', emptyValue: '' },
  { path: 'food_prep_ability', oldValue: 'FULL_KITCHEN', emptyValue: '' },
  { path: 'meal_structure.meals_count', oldValue: '3_meals_snack', emptyValue: '' },
  { path: 'meal_structure.intermittent_fasting', oldValue: 'none', emptyValue: '' },
  { path: 'beverage_sugar_intake', oldValue: 'zero_or_sweetener', emptyValue: '' },
  { path: 'sleep_schedule.pattern', oldValue: 'regular_night', emptyValue: '' },
  { path: 'sleep_schedule.average_hours', oldValue: '7_8', emptyValue: '' },
  { path: 'sleep_schedule.bedtime_hour', oldValue: '23:00', emptyValue: '' },
  { path: 'dietary_preference', oldValue: 'none', emptyValue: '' },
  { path: 'training_environment', oldValue: 'commercial_gym', emptyValue: '' },
  { path: 'training_logistics.days_per_week', oldValue: 4, emptyValue: '' },
  { path: 'training_logistics.experience_level', oldValue: 'intermediate', emptyValue: '' },
  { path: 'training_logistics.has_other_sports', oldValue: false, emptyValue: null },
  { path: 'recent_training', oldValue: 'ACTIVE', emptyValue: '' },
];

function getPath(obj, path) {
  return path.split('.').reduce((acc, key) => (acc && typeof acc === 'object' ? acc[key] : undefined), obj);
}

function setPath(obj, path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  const parent = keys.reduce((acc, key) => (acc && typeof acc === 'object' ? acc[key] : undefined), obj);
  if (parent && typeof parent === 'object') parent[last] = value;
}

function sameValue(a, b) {
  if (Array.isArray(a) || Array.isArray(b)) return JSON.stringify(a) === JSON.stringify(b);
  return a === b;
}

/**
 * Returns a copy of `answers` with every known old-template default
 * reset to its empty value. Idempotent: a second pass strips nothing.
 * The input is never mutated.
 */
export function stripLegacyTemplateDefaults(answers) {
  if (!answers || typeof answers !== 'object') return answers;
  const out = JSON.parse(JSON.stringify(answers));
  for (const { path, oldValue, emptyValue } of LEGACY_TEMPLATE_DEFAULTS) {
    if (sameValue(getPath(out, path), oldValue)) setPath(out, path, emptyValue);
  }
  return out;
}

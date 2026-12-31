import { isYouTubeUrl } from './youtubeUrl.js';
// Pure plan-PDF resolvers: muscle labels, gym-rush substitutes, the split
// label, the periodization RIR cells and the meal macro cells. No React
// here, so node:test imports this module directly.
//
// The muscle label resolves from the exercise CODE through the same
// code-first resolver the volume audit uses; name keywords decided
// before, and they were wrong — a back squat read as back, a
// chest-supported row read as chest, an incline curl read as upper
// chest, an overhead triceps extension read as shoulders.

import { resolveMuscleGroupKey } from './trainingCouplingUtils.js';
import { mealTotalsFromItems } from './mealTotals.js';
import { swapUnsuitableReasons, ownedEquipmentForEnvironment } from './exerciseSafety.js';
import { realInjuries } from './jointSafety.js';

/**
 * The PDF's muscle label for a group key resolved from the exercise code.
 * A few groups keep the more specific label the old table used (a row is
 * mid-back, a pulldown is the lats, a lunge works glutes too); the rest use
 * the plain group name.
 */
const MUSCLE_GROUP_LABEL_AR = {
  CHEST: 'عضلات الصدر',
  BACK: 'عضلات الظهر',
  QUADS: 'الأرجل الأمامية (الكوادس)',
  HAMSTRINGS: 'عضلات الفخذ الخلفية',
  SHOULDERS: 'الكتف الأمامي والعلوي',
  BICEPS: 'عضلة البايسبس',
  TRICEPS: 'عضلة الترايسبس',
  GLUTES: 'عضلات المؤخرة والحوض',
  CALVES: 'عضلات السمانة',
  CORE: 'عضلات البطن والجذع (الكور)',
};

function muscleLabelFromGroupKey(ex, groupKey) {
  const code = String(ex.code || ex.exercise_code || ex.id || '').toUpperCase();
  if (groupKey === 'BACK') {
    if (code.includes('PULLDOWN')) return 'الظهر العريض (اللاتس)';
    if (code.includes('ROW')) return 'منتصف الظهر والمجنص';
    if (code.includes('DEADLIFT')) return 'السلسلة الخلفية وأسفل الظهر';
  }
  if (groupKey === 'CHEST') {
    if (code.includes('INCLINE')) return 'الصدر العلوي';
    if (code.includes('CLOSE_GRIP') || code.includes('PUSH_UP')) return 'الترايسبس والصدر الداخلي';
  }
  if (groupKey === 'QUADS' && (code.includes('LUNGE') || code.includes('SPLIT_SQUAT'))) {
    return 'الأرجل الأمامية والمؤخرة';
  }
  if (groupKey === 'SHOULDERS') {
    if (code.includes('LATERAL')) return 'الكتف الجانبي';
    if (code.includes('REAR') || code.includes('FACE_PULL')) return 'الكتف الخلفي';
  }
  return MUSCLE_GROUP_LABEL_AR[groupKey] || 'عضلات مستهدفة';
}

/**
 * Resolves precise Arabic muscle name for any exercise, eliminating generic placeholders.
 *
 * The exercise the plan wrote decides first, through the same code-first
 * resolver the volume audit uses: name keywords decided before, and they
 * were wrong — a back squat read as back (its name says "back"), a
 * chest-supported row read as chest, an incline curl read as upper chest
 * (its Arabic name says "بنش مائل"), an overhead triceps extension read
 * as shoulders. An exercise with no resolvable code still falls back to
 * the name heuristics below.
 */
export function resolveExerciseMuscleName(ex) {
  if (!ex) return 'عضلات مستهدفة';
  if (ex.target_muscle_ar) return ex.target_muscle_ar;
  if (ex.muscle_ar) return ex.muscle_ar;
  if (ex.target_muscle && /[\u0600-\u06FF]/.test(ex.target_muscle)) return ex.target_muscle;
  if (ex.muscle && /[\u0600-\u06FF]/.test(ex.muscle) && ex.muscle !== 'عضلة رئيسية') return ex.muscle;

  const groupKey = resolveMuscleGroupKey(ex);
  if (groupKey && groupKey !== 'OTHER') {
    return muscleLabelFromGroupKey(ex, groupKey);
  }

  const raw = String(ex.muscle || ex.target_muscle || ex.muscle_group || ex.primary_muscle || ex.name || ex.name_en || ex.code || '').toUpperCase();
  const rawAr = String(ex.name_ar || ex.name || '');

  if (raw.includes('BENCH') || raw.includes('CHEST') || raw.includes('PUSH-UP') || raw.includes('FLY') || rawAr.includes('صدر') || rawAr.includes('بنش') || rawAr.includes('ضغط قبضة')) {
    if (raw.includes('INCLINE') || rawAr.includes('مائل')) return 'الصدر العلوي';
    if (raw.includes('CLOSE-GRIP') || rawAr.includes('ضيقة') || raw.includes('PUSH-UP')) return 'الترايسبس والصدر الداخلي';
    return 'عضلات الصدر';
  }
  if (raw.includes('LATS') || raw.includes('PULLDOWN') || raw.includes('ROW') || raw.includes('DEADLIFT') || raw.includes('BACK') || rawAr.includes('ظهر') || rawAr.includes('سحب') || rawAr.includes('تجديف')) {
    if (raw.includes('PULLDOWN') || rawAr.includes('سحب عالي')) return 'الظهر العريض (اللاتس)';
    if (raw.includes('ROW') || rawAr.includes('تجديف')) return 'منتصف الظهر والمجنص';
    if (raw.includes('DEADLIFT') || rawAr.includes('ديدليفت')) return 'السلسلة الخلفية وأسفل الظهر';
    return 'عضلات الظهر';
  }
  if (raw.includes('SQUAT') || raw.includes('LUNGE') || raw.includes('QUAD') || raw.includes('LEG EXT') || rawAr.includes('سكوات') || rawAr.includes('طعنات') || rawAr.includes('أرجل')) {
    if (raw.includes('LUNGE') || rawAr.includes('طعنات')) return 'الأرجل الأمامية والمؤخرة';
    if (raw.includes('CURL') || raw.includes('ROMANIAN') || raw.includes('RDL') || rawAr.includes('خلفية') || rawAr.includes('روماني')) return 'عضلات الفخذ الخلفية';
    return 'الأرجل الأمامية (الكوادس)';
  }
  if (raw.includes('HAMSTRING') || raw.includes('LEG CURL') || rawAr.includes('خلفي')) {
    return 'عضلات الفخذ الخلفية';
  }
  if (raw.includes('SHOULDER') || raw.includes('OVERHEAD') || raw.includes('OHP') || raw.includes('LATERAL') || rawAr.includes('DELT') || rawAr.includes('كتف') || rawAr.includes('رفرفة')) {
    if (raw.includes('LATERAL') || rawAr.includes('جانبي') || rawAr.includes('رفرفة')) return 'الكتف الجانبي';
    if (raw.includes('REAR') || rawAr.includes('خلفي')) return 'الكتف الخلفي';
    return 'الكتف الأمامي والعلوي';
  }
  if (raw.includes('BICEPS') || raw.includes('CURL') || rawAr.includes('بايسبس') || rawAr.includes('باي')) {
    return 'عضلة البايسبس';
  }
  if (raw.includes('TRICEPS') || raw.includes('PUSHDOWN') || rawAr.includes('ترايسبس') || rawAr.includes('تراي')) {
    return 'عضلة الترايسبس';
  }
  if (raw.includes('CALF') || rawAr.includes('سمانة')) {
    return 'عضلات السمانة';
  }
  if (raw.includes('GLUTE') || raw.includes('HIP') || rawAr.includes('جلوتس') || rawAr.includes('مؤخرة')) {
    return 'عضلات المؤخرة والحوض';
  }
  if (raw.includes('ABS') || raw.includes('CORE') || raw.includes('PLANK') || raw.includes('DEAD BUG') || rawAr.includes('كور') || rawAr.includes('بطن') || rawAr.includes('حشرة')) {
    return 'عضلات البطن والجذع (الكور)';
  }

  return 'عضلات مستهدفة';
}

/**
 * Resolves smart gym rush / equipment substitute for any exercise.
 *
 * Order matters: the movement itself decides before any word in its name
 * does. Arms and legs are checked before chest and shoulders, because an
 * incline curl is still a curl (its Arabic name says "بنش مائل"), an
 * overhead triceps extension is still a triceps move, a back squat is
 * still a squat (its name says "back"), and a leg curl's Arabic name says
 * "خلفية" — the old order sent all four to a chest press, a shoulder
 * press, or a face pull. A substitute is also never the exercise itself:
 * a Bulgarian split squat gets a hack squat, not another Bulgarian.
 */
// The movements each printed line names, so a restricted client is only shown the ones that suit them.
const option = (text, code, equipment) => ({ text, code, equipment });
const ALTERNATIVE_OPTIONS = {
  'مرجحة بايسبس بالدمبل على بنش مائل أو مرجحة بالحبل على الكابل': [option('مرجحة بايسبس بالدمبل على بنش مائل', 'INCLINE_DUMBBELL_CURL', 'DUMBBELL'), option('مرجحة بالحبل على الكابل', 'CABLE_BICEPS_CURL', 'CABLE')],
  'ترايسبس فرنساوي بالدمبل نائماً (Skull Crusher) أو حبل فوق الرأس': [option('ترايسبس فرنساوي بالدمبل نائماً (Skull Crusher)', 'DUMBBELL_SKULL_CRUSHERS', 'DUMBBELL'), option('ترايسبس بالحبل فوق الرأس على الكابل', 'CABLE_OVERHEAD_TRICEPS_EXTENSION', 'CABLE')],
  'جهاز الهاك سكوات أو الليج برس بالقدمين أعلى المنصة': [option('جهاز الهاك سكوات', 'HACK_SQUAT_MACHINE', 'MACHINE'), option('الليج برس بالقدمين أعلى المنصة', 'LEG_PRESS_MACHINE', 'MACHINE')],
  'السكوات البلغاري بالدمبلز (Bulgarian Split Squat) أو جهاز الهاك سكوات': [option('السكوات البلغاري بالدمبلز (Bulgarian Split Squat)', 'BULGARIAN_SPLIT_SQUAT', 'DUMBBELL'), option('جهاز الهاك سكوات', 'HACK_SQUAT_MACHINE', 'MACHINE')],
  'طعنات متحركة بالدمبلز أو سبليت سكوات على بنش ثابت': [option('طعنات متحركة بالدمبلز', 'DUMBBELL_WALKING_LUNGES', 'DUMBBELL'), option('سبليت سكوات على بنش ثابت', 'SPLIT_SQUAT', 'BODYWEIGHT')],
  'السكوات الإسباني بالمطاط (Spanish Squat) أو سيسي سكوات بالوزن': [option('السكوات الإسباني بالمطاط (Spanish Squat)', 'SPANISH_SQUAT', 'RESISTANCE_BAND'), option('سيسي سكوات بوزن الجسم', 'SISSY_SQUAT_BODYWEIGHT', 'BODYWEIGHT')],
  'ثني أرجل نائماً بالدمبل بين القدمين أو ديدليفت روماني فردي': [option('ثني أرجل نائماً بالدمبل بين القدمين', 'DUMBBELL_LEG_CURL', 'DUMBBELL'), option('ديدليفت روماني فردي', 'SINGLE_LEG_ROMANIAN_DEADLIFT', 'BODYWEIGHT')],
  'رفع السمانة فردي على حافة الدرج بالدمبل أو جهاز السمانة جالس': [option('رفع السمانة فردي على حافة الدرج بالدمبل', 'DUMBBELL_SINGLE_LEG_CALF_RAISE', 'DUMBBELL'), option('جهاز السمانة جالس', 'SEATED_CALF_RAISE_MACHINE', 'MACHINE')],
  'سحب فردي بالكابل أو سحب عالي قبضة متوازية ضيقة': [option('سحب فردي بالكابل', 'SINGLE_ARM_CABLE_LAT_PULLDOWN', 'CABLE'), option('سحب عالي قبضة متوازية ضيقة', 'CLOSE_GRIP_V_BAR_LAT_PULLDOWN', 'CABLE')],
  'تجديف دمبل مسنود الصدر على بنش مائل أو سحب كابل جالس': [option('تجديف دمبل مسنود الصدر على بنش مائل', 'CHEST_SUPPORTED_INCLINE_DB_ROW', 'DUMBBELL'), option('سحب كابل جالس', 'SEATED_CABLE_ROW', 'CABLE')],
  'ديدليفت روماني بالدمبلز (DB RDL) أو هايبرايكستنشن 45°': [option('ديدليفت روماني بالدمبلز (DB RDL)', 'DUMBBELL_ROMANIAN_DEADLIFT', 'DUMBBELL'), option('هايبرايكستنشن 45°', 'BACK_EXTENSION_45', 'ROMAN_CHAIR')],
  'ضغط دمبلز بنش مائل 30° أو جهاز سميث مائل': [option('ضغط دمبلز بنش مائل 30°', 'INCLINE_DUMBBELL_BENCH_PRESS', 'DUMBBELL'), option('جهاز سميث مائل', 'INCLINE_SMITH_MACHINE_PRESS', 'MACHINE')],
  'ضغط دمبلز بنش مستوي': [option('ضغط دمبلز بنش مستوي', 'DUMBBELL_BENCH_PRESS', 'DUMBBELL')],
  'ترايسبس دفع كابل لأسفل بالحبل أو بار مستوي': [option('ترايسبس دفع كابل لأسفل بالحبل أو بار مستوي', 'CABLE_TRICEPS_PUSHDOWN', 'CABLE')],
  'تفتيح كابل وسطي متقاطع (Cable Crossover) أو تفتيح بالدمبل': [option('تفتيح كابل وسطي متقاطع (Cable Crossover)', 'CABLE_CROSSOVER', 'CABLE'), option('تفتيح بالدمبل', 'DUMBBELL_FLY', 'DUMBBELL')],
  'ضغط كتف بالدمبلز جالساً أو جهاز ضغط الأكتاف': [option('ضغط كتف بالدمبلز جالساً', 'SEATED_DUMBBELL_SHOULDER_PRESS', 'DUMBBELL'), option('جهاز ضغط الأكتاف', 'MACHINE_SHOULDER_PRESS', 'MACHINE')],
  'رفرفة كابل جانبي قطري (Cable Y-Raise) أو دمبل مائل': [option('رفرفة كابل جانبي قطري (Cable Y-Raise)', 'CABLE_LATERAL_RAISE', 'CABLE'), option('رفرفة جانبية بالدمبل المائل', 'DUMBBELL_LATERAL_RAISE', 'DUMBBELL')],
  'فيس بول بالحبل على الكابل أو رفرفة خلفية بالدمبل على بنش مائل': [option('فيس بول بالحبل على الكابل', 'CABLE_FACE_PULL', 'CABLE'), option('رفرفة خلفية بالدمبل على بنش مائل', 'DUMBBELL_REAR_DELT_FLY', 'DUMBBELL')],
  'تمرين البالوف برس بالكابل (Pallof Press) أو رفع الركبتين معلقاً': [option('تمرين البالوف برس بالكابل (Pallof Press)', 'CABLE_PALLOF_PRESS', 'CABLE'), option('رفع الركبتين معلقاً', 'HANGING_KNEE_RAISE', 'PULL_UP_BAR')],
};

/** The "gym busy" line, or null when nothing it names suits the client's injuries and equipment. */
export function resolveExerciseAlternative(ex, profile = {}) {
  if (!ex) return null;
  // The coach's own words stand.
  if (ex.substitute) return ex.substitute;
  if (ex.alternative) return ex.alternative;
  if (ex.swap_name) return ex.swap_name;
  if (ex.alternative_ar) return ex.alternative_ar;
  if (ex.safetyNote && ex.safetyNote.includes('بديل')) return ex.safetyNote.replace(/^بديل.*?:/i, '').trim();

  const text = catalogueAlternative(ex);
  const owned = ownedEquipmentForEnvironment(profile?.training_environment);
  if (!owned && realInjuries(profile?.injuries || []).length === 0) return text;
  // The unnamed dumbbell substitute is the same movement, so it is judged by the exercise's own code.
  const options = ALTERNATIVE_OPTIONS[text] || [option(text, ex.code || ex.exercise_code, 'DUMBBELL')];
  const suitable = options.filter((o) => swapUnsuitableReasons(o.code, o.equipment, profile, owned).length === 0);
  if (suitable.length === options.length) return text;
  return suitable.map((o) => o.text).join(' أو ') || null;
}

function catalogueAlternative(ex) {
  const raw = String(ex.name_en || ex.name || ex.code || '').toUpperCase();
  const rawAr = String(ex.name_ar || ex.name || '');
  const genericSubstitute = 'بديل حر مباشر بالدمبل بنفس زاوية الشد والمفصل';

  const pick = (text) => {
    // A substitute that names the exercise itself is no substitute.
    if (raw && text.toUpperCase().includes(raw)) return genericSubstitute;
    return text;
  };

  // Arms — before chest/shoulders: an incline curl and an overhead
  // triceps extension are arm work, whatever their names suggest.
  // A leg curl is not an arm curl: it must fall through to the legs.
  if ((raw.includes('BICEPS') || raw.includes('CURL') || rawAr.includes('بايسبس') || rawAr.includes('باي')) && !raw.includes('LEG CURL')) {
    return pick('مرجحة بايسبس بالدمبل على بنش مائل أو مرجحة بالحبل على الكابل');
  }
  if (raw.includes('TRICEPS') || raw.includes('PUSHDOWN') || rawAr.includes('ترايسبس') || rawAr.includes('تراي')) {
    return pick('ترايسبس فرنساوي بالدمبل نائماً (Skull Crusher) أو حبل فوق الرأس');
  }

  // Legs — before the rear-delt branch: "خلفية" in a leg curl's Arabic
  // name is a hamstring, not a rear delt.
  if (raw.includes('SQUAT') || rawAr.includes('سكوات')) {
    if (raw.includes('BULGARIAN')) {
      return 'جهاز الهاك سكوات أو الليج برس بالقدمين أعلى المنصة';
    }
    return pick('السكوات البلغاري بالدمبلز (Bulgarian Split Squat) أو جهاز الهاك سكوات');
  }
  if (raw.includes('LUNGE') || rawAr.includes('طعنات')) {
    return 'طعنات متحركة بالدمبلز أو سبليت سكوات على بنش ثابت';
  }
  if (raw.includes('LEG EXTENSION') || rawAr.includes('فرد أرجل') || rawAr.includes('أمامي')) {
    return 'السكوات الإسباني بالمطاط (Spanish Squat) أو سيسي سكوات بالوزن';
  }
  if (raw.includes('LEG CURL') || rawAr.includes('ثني أرجل') || rawAr.includes('مرجحة أرجل')) {
    return 'ثني أرجل نائماً بالدمبل بين القدمين أو ديدليفت روماني فردي';
  }
  if (raw.includes('CALF') || rawAr.includes('سمانة')) {
    return 'رفع السمانة فردي على حافة الدرج بالدمبل أو جهاز السمانة جالس';
  }

  // Back / Pull
  if (raw.includes('PULLDOWN') || rawAr.includes('سحب عالي')) {
    return 'سحب فردي بالكابل أو سحب عالي قبضة متوازية ضيقة';
  }
  if (raw.includes('BENT-OVER ROW') || raw.includes('BARBELL ROW') || (raw.includes('ROW') && !raw.includes('UPRIGHT')) || rawAr.includes('تجديف')) {
    return 'تجديف دمبل مسنود الصدر على بنش مائل أو سحب كابل جالس';
  }
  if (raw.includes('DEADLIFT') || rawAr.includes('ديدليفت')) {
    return 'ديدليفت روماني بالدمبلز (DB RDL) أو هايبرايكستنشن 45°';
  }

  // Chest / Press — INCLINE needs a press in the name, not just "مائل"
  // in Arabic (that let an incline curl in).
  if (raw.includes('INCLINE') && (raw.includes('BENCH') || raw.includes('PRESS'))) {
    return 'ضغط دمبلز بنش مائل 30° أو جهاز سميث مائل';
  }
  if (raw.includes('BENCH PRESS') || raw.includes('CHEST PRESS') || raw.includes('FLAT BENCH') || rawAr.includes('بنش برس') || rawAr.includes('بنش مستوي') || rawAr.includes('ضغط صدر')) {
    // A machine chest press is never its own substitute: the dumbbell
    // press is the genuinely different equipment. (The old text named the
    // same machine again, so "MACHINE CHEST PRESS" printed twice.)
    return 'ضغط دمبلز بنش مستوي';
  }
  if (raw.includes('PUSH-UP') || rawAr.includes('ضغط قبضة')) {
    return 'ترايسبس دفع كابل لأسفل بالحبل أو بار مستوي';
  }
  if (raw.includes('FLY') || raw.includes('PEC DECK') || rawAr.includes('تفتيح') || rawAr.includes('فراشة')) {
    return 'تفتيح كابل وسطي متقاطع (Cable Crossover) أو تفتيح بالدمبل';
  }

  // Shoulders
  if (raw.includes('OVERHEAD') || raw.includes('OHP') || raw.includes('MILITARY') || rawAr.includes('كتف بالبار') || (raw.includes('SHOULDER') && raw.includes('PRESS'))) {
    return 'ضغط كتف بالدمبلز جالساً أو جهاز ضغط الأكتاف';
  }
  if (raw.includes('LATERAL') || rawAr.includes('جانبي') || rawAr.includes('رفرفة')) {
    return 'رفرفة كابل جانبي قطري (Cable Y-Raise) أو دمبل مائل';
  }
  if (raw.includes('REAR') || raw.includes('FACE PULL') || rawAr.includes('كتف خلفي') || rawAr.includes('فيس بول')) {
    return 'فيس بول بالحبل على الكابل أو رفرفة خلفية بالدمبل على بنش مائل';
  }

  // Core / Abs
  if (raw.includes('DEAD BUG') || raw.includes('PLANK') || raw.includes('ABS') || rawAr.includes('حشرة') || rawAr.includes('كور') || rawAr.includes('بطن')) {
    return 'تمرين البالوف برس بالكابل (Pallof Press) أو رفع الركبتين معلقاً';
  }

  return genericSubstitute;
}

/**
 * The program's split label, from its own split code — the same mapping the
 * customers list uses. A full-body plan is never "Push / Pull / Legs".
 */
export function resolveSplitLabel(splitCode) {
  const raw = String(splitCode || '').toUpperCase();
  if (/PPL|PUSH_PULL/.test(raw)) return 'دفع / سحب / أرجل';
  if (/FULL_BODY/.test(raw)) return 'كامل الجسم';
  if (/BRO|BODY_PART|ARNOLD/.test(raw)) return 'عضلات منفصلة';
  return 'علوي / سفلي';
}

/**
 * The RIR cell of the periodization matrix, from the plan's own weeks —
 * the dashboard reads the same target_rir, so the PDF must match it.
 * A plan with no weeks keeps the old hardcoded matrix (no invented RIR).
 */
const FALLBACK_WEEK_RIR = ['3', '2', '1', '0 - 1', '3 - 4'];

export function resolveWeekRir(weeks, weekNumber) {
  const list = Array.isArray(weeks) ? weeks : [];
  const week = list.find((w) => Number(w.week_number) === Number(weekNumber));
  if (week && week.target_rir !== undefined && week.target_rir !== null && week.target_rir !== '') {
    return `RIR ${week.target_rir}`;
  }
  const fallback = FALLBACK_WEEK_RIR[Math.max(0, Math.min(4, Number(weekNumber || 1) - 1))];
  return `RIR ${fallback}`;
}

/**
 * A meal's numbers for the PDF table: the meal's own stored values first,
 * else the sum of its items (the same sum the meals tab shows), else
 * nothing — a meal with no numbers renders "—", never a fake number.
 */
export function mealMacroCells(meal = {}) {
  const items = Array.isArray(meal.items) ? meal.items : [];
  const totals = mealTotalsFromItems(items);
  const hasItems = items.length > 0;
  return {
    protein_g: meal.protein_g ?? meal.p ?? meal.macros?.protein ?? (hasItems ? totals.protein : null),
    carbs_g: meal.carbs_g ?? meal.c ?? meal.macros?.carbs ?? (hasItems ? totals.carbs : null),
    fat_g: meal.fat_g ?? meal.f ?? meal.macros?.fats ?? (hasItems ? totals.fats : null),
    energy_kcal: meal.meal_energy_kcal ?? meal.cal ?? meal.macros?.calories ?? (hasItems ? totals.calories : null),
  };
}


/**
 * B32-P10 (C43): the PDF video link for an exercise. The engine attaches
 * the catalog video_url at generation; a stored video_id is enough to
 * build the watch URL. An exercise with neither has no link — never
 * invent one.
 */
export function resolveExerciseVideoUrl(ex) {
  if (!ex) return '';
  const url = ex.video_url || (ex.video_id ? `https://www.youtube.com/watch?v=${ex.video_id}` : '');
  return isYouTubeUrl(url) ? url : '';
}

/**
 * The dose cells of one exercise, from whichever shape the plan was stored in (editor row, engine
 * exercise or its prescription). A missing value prints as a dash, never an invented number.
 */
export function resolveExerciseDose(ex = {}) {
  const prescription = ex.prescription || {};
  const first = (...values) => values.find((v) => v !== undefined && v !== null && v !== '' && v !== 'null' && v !== 0);
  const range = prescription.target_min
    ? [prescription.target_min, prescription.target_max].filter((v, i, list) => v && list.indexOf(v) === i).join(' - ')
    : undefined;
  const rest = first(ex.restSec, prescription.rest_seconds, ex.rest_seconds, ex.restDurationSec, ex.rest_sec, ex.rest);
  return {
    sets: first(ex.sets, ex.target_sets, prescription.sets) ?? '—',
    reps: first(ex.reps, ex.target_reps, range) ?? '—',
    rest: rest === undefined ? '—' : (Number.isFinite(Number(rest)) ? `${Number(rest)} ثانية` : String(rest)),
  };
}

/** The technique note of one exercise: the coach's text wins over older cue fields. */
// Engine-written clinical reasons (injury, hold, cycle phase, blood pressure, raw codes) are for the
// coach. The plan builders join them to the technique cue with " — ", so each part is judged alone.
const CLINICAL_NOTE = /[A-Z]{2,}_[A-Z0-9_]+|held\s*:|coach to fill|توجيه سريري|ممنوع حبس النفس|ضغط الدم|الدورة الشهرية|حماية المفصل|[إا]صاب[ةه]|مصاب/i;

export function resolveExerciseNote(ex = {}) {
  const note = ex.cues_ar || ex.safetyNote || ex.safety_note || '';
  return (Array.isArray(note) ? note.join('\n') : String(note))
    .split(/\n| — /)
    .filter((part) => !CLINICAL_NOTE.test(part))
    .join(' ')
    .trim();
}

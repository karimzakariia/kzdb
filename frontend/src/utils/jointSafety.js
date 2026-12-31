/**
 * Joint-load rules shared by the training mesocycle, the exercise swaps, the preflight shield,
 * the coach editor warnings and the next-cycle pain review. One definition, so a rule cannot
 * hold in the generator and be missing in a swap.
 */

const upper = (code) => String(code || '').toUpperCase().trim();

// Joint-load groups (codes from both the V2 catalog and the V1 catalog).
export const AXIAL_SQUATS = new Set(['BARBELL_BACK_SQUAT', 'BARBELL_FRONT_SQUAT', 'SMITH_MACHINE_SQUAT', 'BARBELL_SQUAT']);
export const LOADED_HINGES = new Set([
  'BARBELL_DEADLIFT',
  'BARBELL_CONVENTIONAL_DEADLIFT',
  'BARBELL_ROMANIAN_DEADLIFT',
  'DUMBBELL_ROMANIAN_DEADLIFT',
  'B_STANCE_RDL',
]);
export const LUNGE_PATTERNS = new Set([
  'BULGARIAN_SPLIT_SQUAT',
  'DUMBBELL_REVERSE_LUNGE',
  'DUMBBELL_WALKING_LUNGES',
  'DEFICIT_REVERSE_LUNGE',
  'BODYWEIGHT_SPLIT_SQUAT',
  'SPLIT_SQUAT',
]);
export const KNEE_DOMINANT_LOADED = new Set(['LEG_PRESS_MACHINE', 'INCLINE_LEG_PRESS', 'GOBLET_SQUAT']);
/** Knee-dominant movements outside the loaded pair that a knee client must not be served either. */
export const KNEE_OTHER_FORBIDDEN = new Set([
  'HACK_SQUAT_MACHINE',
  'BODYWEIGHT_SQUAT',
  'BODYWEIGHT_AIR_SQUAT',
  'SISSY_SQUAT_BODYWEIGHT',
  'DUMBBELL_STEP_UPS',
]);
export const STANDING_OVERHEAD_PRESSES = new Set([
  'BARBELL_OVERHEAD_PRESS',
  'STANDING_OVERHEAD_BARBELL_PRESS',
  'STANDING_DUMBBELL_SHOULDER_PRESS',
]);
export const OVERHEAD_PRESSES = new Set([
  ...STANDING_OVERHEAD_PRESSES,
  'SEATED_DUMBBELL_SHOULDER_PRESS',
  'MACHINE_SHOULDER_PRESS',
  'ARNOLD_DUMBBELL_PRESS',
  'PIKE_PUSH_UP',
  'DUMBBELL_PULLOVER',
]);
export const INCLINE_DECLINE_PRESSES = new Set([
  'INCLINE_DUMBBELL_BENCH_PRESS',
  'INCLINE_BARBELL_BENCH_PRESS',
  'INCLINE_SMITH_MACHINE_PRESS',
  'DECLINE_DUMBBELL_BENCH_PRESS',
  'DECLINE_BENCH_PRESS',
]);
export const OVERHEAD_ARM_TRICEPS_EXTENSIONS = new Set([
  'OVERHEAD_CABLE_TRICEPS_EXTENSION',
  'CABLE_OVERHEAD_TRICEPS_EXTENSION',
  'DUMBBELL_OVERHEAD_TRICEPS_EXTENSION',
  'OVERHEAD_DUMBBELL_TRICEPS_EXTENSION',
  'ARMS_OVERHEAD_TRICEPS_EXTENSION',
]);
export const SHOULDER_UNSAFE_ELBOW_EXTENSION = new Set([...OVERHEAD_ARM_TRICEPS_EXTENSIONS, 'BENCH_DIPS_BODYWEIGHT']);
export const ELBOW_WRIST_PRESS = new Set([
  'BARBELL_BENCH_PRESS',
  'BARBELL_FLAT_BENCH_PRESS',
  'DUMBBELL_BENCH_PRESS',
  'DUMBBELL_FLOOR_PRESS',
  'MACHINE_CHEST_PRESS',
  'PUSH_UP',
  'PUSH_UPS_STANDARD',
  'INCLINE_PUSH_UP',
  'CLOSE_GRIP_PUSH_UP',
  'FEET_ELEVATED_PUSH_UP',
  'DUMBBELL_FLAT_BENCH_PRESS',
  ...INCLINE_DECLINE_PRESSES,
  ...OVERHEAD_PRESSES,
]);
export const ELBOW_WRIST_PULL = new Set([
  'BARBELL_BENT_OVER_ROW',
  'CHEST_SUPPORTED_ROW',
  'SEATED_CABLE_ROW',
  'ONE_ARM_DUMBBELL_ROW',
  'CHEST_SUPPORTED_INCLINE_DB_ROW',
  'LAT_PULLDOWN',
  'WIDE_GRIP_LAT_PULLDOWN',
  'CLOSE_GRIP_V_BAR_LAT_PULLDOWN',
  'SINGLE_ARM_CABLE_LAT_PULLDOWN',
  'BAND_LAT_PULLDOWN',
  'RESISTANCE_BAND_ROW',
  'CHEST_SUPPORTED_T_BAR_ROW',
  'INVERTED_ROW_BODYWEIGHT',
  'SUPINATED_INVERTED_ROW',
  'PULL_UPS',
  'CHIN_UPS',
  'FACE_PULL',
  'CABLE_FACE_PULL',
  'BAND_FACE_PULL',
]);
export const ELBOW_WRIST_ARM = new Set([
  'DUMBBELL_BICEPS_CURL',
  'INCLINE_DUMBBELL_CURL',
  'DUMBBELL_HAMMER_CURL',
  'BICEPS_CURL',
  'OVERHEAD_CABLE_TRICEPS_EXTENSION',
  'DUMBBELL_OVERHEAD_TRICEPS_EXTENSION',
  'TRICEPS_ROPE_PUSHDOWN',
  'CABLE_TRICEPS_ROPE_PUSHDOWN',
  'CABLE_TRICEPS_PUSHDOWN',
  'BARBELL_BICEPS_CURL',
  'CABLE_BICEPS_CURL',
  'PREACHER_CURL_MACHINE',
  'BAND_BICEPS_CURL',
  'BAND_TRICEPS_EXTENSION',
  'CABLE_OVERHEAD_TRICEPS_EXTENSION',
  'SKULL_CRUSHERS_EZ_BAR',
  'DUMBBELL_TRICEPS_KICKBACK',
  'BENCH_DIPS_BODYWEIGHT',
]);
// Hip loading = any squat, lunge, hinge, thrust or bridge under load.
export const HIP_LOADED = new Set([
  ...AXIAL_SQUATS,
  'GOBLET_SQUAT',
  'LEG_PRESS_MACHINE',
  'HACK_SQUAT_MACHINE',
  'INCLINE_LEG_PRESS',
  ...LUNGE_PATTERNS,
  ...LOADED_HINGES,
  'BARBELL_HIP_THRUST',
  'HIP_THRUST',
  'DUMBBELL_GLUTE_BRIDGE',
  'GLUTE_BRIDGE',
]);
// Ankle loading = squats, lunges and calf raises (the ankle moves under load).
export const ANKLE_LOADED = new Set([
  ...AXIAL_SQUATS,
  'GOBLET_SQUAT',
  'LEG_PRESS_MACHINE',
  'HACK_SQUAT_MACHINE',
  'INCLINE_LEG_PRESS',
  ...LUNGE_PATTERNS,
  'BODYWEIGHT_SQUAT',
  'BODYWEIGHT_AIR_SQUAT',
  'STANDING_CALF_RAISE',
  'SEATED_CALF_RAISE',
  'DUMBBELL_CALF_RAISE',
  'DUMBBELL_SINGLE_LEG_CALF_RAISE',
  'BODYWEIGHT_STANDING_CALF_RAISE',
  'STANDING_CALF_RAISE_MACHINE',
  'SEATED_CALF_RAISE_MACHINE',
]);

// Abdominal wall (diastasis recti / hernia): no loaded or hanging trunk flexion, no heavy
// axial or bracing lifts. Core work is the dead bug.
export const ABDOMINAL_FLEXION_PATTERN = /HANGING|CRUNCH|SIT_?UP|LEG_RAISE|ROLLOUT|AB_WHEEL|RUSSIAN_TWIST|TOES_TO_BAR|V_UP/;
export const ABDOMINAL_HEAVY_LIFTS = new Set([
  ...AXIAL_SQUATS,
  ...LOADED_HINGES,
  ...STANDING_OVERHEAD_PRESSES,
  'BARBELL_BENT_OVER_ROW',
  'LEG_PRESS_MACHINE',
  'INCLINE_LEG_PRESS',
  'HACK_SQUAT_MACHINE',
]);
export function isAbdominalWallForbidden(code) {
  const c = upper(code);
  return ABDOMINAL_HEAVY_LIFTS.has(c) || ABDOMINAL_FLEXION_PATTERN.test(c);
}
const ABDOMINAL_AREAS = new Set(['ABDOMINAL_WALL', 'CORE', 'HERNIA', 'ABDOMINAL_HERNIA', 'DIASTASIS', 'DIASTASIS_RECTI']);
/** True for the canonical area and the raw form values. Exact match: a disc herniation is not this. */
export function isAbdominalWallArea(value) {
  const text = String(value || '').trim();
  return ABDOMINAL_AREAS.has(text.toUpperCase()) || /الجدار البطني|فتق|انفصال عضل/.test(text);
}

/** Every Nordic curl (hamstring or reverse, by code or Arabic name): never offered to an injured knee. */
export const NORDIC_CURL_PATTERN = /NORDIC|نورديك|نوردك/i;

/**
 * Knee rule (owner decision): the leg press and the Nordic curl are always forbidden; the leg
 * extension is allowed only when the knee pain level is known and 6 or less. Unknown pain forbids it.
 */
export function isKneeRuleForbidden(code, painLevel) {
  const c = upper(code);
  if (/LEG_PRESS/.test(c) || NORDIC_CURL_PATTERN.test(c)) return true;
  if (/LEG_EXT/.test(c)) {
    if (painLevel === null || painLevel === undefined || painLevel === '') return true;
    const pain = Number(painLevel);
    return !(Number.isFinite(pain) && pain <= 6);
  }
  return false;
}

/** A leg extension under any of its codes: its swaps stay on the quadriceps. */
export const LEG_EXTENSION_PATTERN = /LEG_EXTENSION/;

const LEG_TARGET_WORDS = [
  [/CALF|CALVES|TIBIALIS|قصبة|سمانة/i, 'CALVES'],
  [/HAMSTRING|الخلفي/i, 'HAMSTRINGS'],
  [/GLUTE|أرداف|جلوت|مؤخرة/i, 'GLUTES'],
  [/ADDUCT|ضامة/i, 'ADDUCTORS'],
  [/QUAD|(فخذ|أرجل) (ال)?أمامي|رباعية/i, 'QUADS'],
];
const LEG_TARGET_CODES = [
  [/LEG_CURL|HAMSTRING|NORDIC|RDL|ROMANIAN|DEADLIFT/, 'HAMSTRINGS'],
  [/THRUST|BRIDGE|KICKBACK|ABDUCT|GLUTE/, 'GLUTES'],
  [/ADDUCT|COPENHAGEN/, 'ADDUCTORS'],
  [/LEG_EXT|LEG_PRESS|SQUAT|LUNGE|STEP_UP/, 'QUADS'],
];

/** The leg muscle an exercise trains: its record's target first, then the words in its code. Null when unknown. */
export function legTargetOf(record, code = record?.code || record?.id) {
  for (const text of [record?.primary_muscle, [record?.target_muscle, record?.muscle_ar, record?.name_ar].filter(Boolean).join(' ')]) {
    const hit = text && LEG_TARGET_WORDS.find(([pattern]) => pattern.test(text));
    if (hit) return hit[1];
  }
  return LEG_TARGET_CODES.find(([pattern]) => pattern.test(upper(code)))?.[1] || null;
}

// Exercises that load each joint, for a reported pain of 7/10 or more. The set is wider than
// what generation removes: the coach reviews each one, nothing is swapped automatically.
const JOINT_PAIN_SETS = Object.freeze({
  KNEE: [AXIAL_SQUATS, KNEE_DOMINANT_LOADED, KNEE_OTHER_FORBIDDEN, LUNGE_PATTERNS, new Set(['LEG_EXTENSION_MACHINE', 'LEG_EXTENSION'])],
  LOWER_BACK: [AXIAL_SQUATS, LOADED_HINGES, STANDING_OVERHEAD_PRESSES, new Set(['BARBELL_BENT_OVER_ROW'])],
  SHOULDER: [OVERHEAD_PRESSES, INCLINE_DECLINE_PRESSES, SHOULDER_UNSAFE_ELBOW_EXTENSION, new Set(['BARBELL_BENCH_PRESS', 'BARBELL_FLAT_BENCH_PRESS', 'DUMBBELL_BENCH_PRESS', 'DUMBBELL_FLAT_BENCH_PRESS', 'PUSH_UP', 'PUSH_UPS_STANDARD', 'DUMBBELL_LATERAL_RAISE', 'CABLE_LATERAL_RAISE'])],
  ELBOW: [ELBOW_WRIST_PRESS, ELBOW_WRIST_PULL, ELBOW_WRIST_ARM],
  WRIST: [ELBOW_WRIST_PRESS, ELBOW_WRIST_PULL, ELBOW_WRIST_ARM],
  HIP: [HIP_LOADED],
  ANKLE: [ANKLE_LOADED],
});

/** The canonical joints behind a reported pain area ('ELBOW_WRIST' is two joints). */
export function painJoints(area) {
  const text = upper(area);
  if (isAbdominalWallArea(area)) return ['ABDOMINAL_WALL'];
  const joints = [];
  if (/KNEE|ركب/.test(text)) joints.push('KNEE');
  if (/BACK|SPINE|LUMBAR|ظهر/.test(text)) joints.push('LOWER_BACK');
  if (/SHOULDER|NECK|كتف|رقب/.test(text)) joints.push('SHOULDER');
  if (/ELBOW|كوع/.test(text)) joints.push('ELBOW');
  if (/WRIST|معصم|رسغ/.test(text)) joints.push('WRIST');
  if (/HIP|حوض|ورك/.test(text)) joints.push('HIP');
  if (/ANKLE|كاحل/.test(text)) joints.push('ANKLE');
  return joints;
}

export function loadsPainfulJoint(code, joint) {
  if (joint === 'ABDOMINAL_WALL') return isAbdominalWallForbidden(code);
  if (joint === 'KNEE' && NORDIC_CURL_PATTERN.test(upper(code))) return true;
  return (JOINT_PAIN_SETS[joint] || []).some((set) => set.has(upper(code)));
}

// The elbow and wrist sets above list the codes the plan generator picks from. A swap may come from
// the wider catalogue (weighted push-ups, a band curl), so the same movement families are read from
// the code too. Planks rest on the elbow or hand: not offered either, until the coach decides.
const ELBOW_WRIST_FAMILY = /PRESS|PUSH_?UPS?|PIKE|HANDSTAND|(^|_)ROWS?(_|$)|PULL_?UPS?|CHIN_?UPS?|PULL_?DOWN|FACE_PULL|CURL|BICEP|TRICEP|SKULL|PUSHDOWN|(^|_)DIPS?(_|$)|PLANK/;
// Also not offered to the elbow or wrist: weight on the hands or forearms (ab wheel, bird dog,
// captain's chair), triceps extensions named without "triceps", and chest flys.
const ELBOW_WRIST_SUPPORT = /ROLLOUT|AB_WHEEL|BIRD_DOG|CAPTAINS_CHAIR|OVERHEAD_EXTENSION|CROSS_EXTENSION/;
const CHEST_FLY = /CHEST_FLY|CABLE_FLY|CROSSOVER|^PEC_DECK/;
const SHOULDER_FAMILY = /PUSH_?UPS?|PIKE|HANDSTAND|(^|_)DIPS?(_|$)|INCLINE_.*PRESS|SMITH_MACHINE_BENCH|LATERAL_RAISE|ROLLOUT|AB_WHEEL|CAPTAINS_CHAIR/;
const LEG_WORK = /LEG_PRESS|LEG_CURL|HAMSTRING|NORDIC|LEG_EXT/;

// Hanging from a bar loads grip, elbow and shoulder (hang cleans too), and needs a bar.
export const HANGING_PATTERN = /(^|_)HANG(S|ING)?(_|$)|TOES_TO_BAR/;

/** True when a swap candidate must not be offered to a client with this painful or injured joint. */
export function swapLoadsJoint(code, joint) {
  if (loadsPainfulJoint(code, joint)) return true;
  const c = upper(code);
  // Loaded trunk flexion and the ab wheel.
  if (joint === 'LOWER_BACK') return ABDOMINAL_FLEXION_PATTERN.test(c);
  if (['SHOULDER', 'ELBOW', 'WRIST'].includes(joint) && HANGING_PATTERN.test(c)) return true;
  if (joint === 'SHOULDER') return SHOULDER_FAMILY.test(c);
  if (joint !== 'ELBOW' && joint !== 'WRIST') return false;
  return !LEG_WORK.test(c) && (ELBOW_WRIST_FAMILY.test(c) || ELBOW_WRIST_SUPPORT.test(c) || CHEST_FLY.test(c));
}

// "Healthy" placeholders the plan stores where the injuries would be.
const NO_INJURY_TEXT = /^\s*(none\b|healthy|no injur|سليم|لا يوجد|لا توجد|بدون)/i;

/** The recorded injuries as text, without the healthy placeholders. */
export function realInjuries(list) {
  return [...new Set((Array.isArray(list) ? list : [list])
    .map((i) => String((typeof i === 'string' ? i : (i?.area || i?.code || i?.name)) || '').trim())
    .filter((text) => text && !NO_INJURY_TEXT.test(text)))];
}

/** True when a coach window must not list this exercise at all: any Nordic curl, for a recorded knee injury. */
export function hidesNordicForKnee(exercise, injuries) {
  if (!realInjuries(injuries).some((injury) => painJoints(injury).includes('KNEE'))) return false;
  const e = exercise || {};
  return NORDIC_CURL_PATTERN.test([e.code, e.id, e.swap_id, e.name, e.name_en, e.name_ar, e.biomechanical_swap_ar, ...(Array.isArray(e.aliases) ? e.aliases : [])].join(' '));
}

/**
 * Plans now use the unified catalog codes; logged history is still under the old code.
 * `factor` scales the carried weight down where the new movement is harder per kilogram.
 */
export const LEGACY_CODE_FOR = Object.freeze({
  BARBELL_BACK_SQUAT: { code: 'BARBELL_SQUAT', factor: 1 },
  BODYWEIGHT_AIR_SQUAT: { code: 'BODYWEIGHT_SQUAT', factor: 1 },
  BARBELL_HIP_THRUST: { code: 'HIP_THRUST', factor: 0.8 },
  BODYWEIGHT_SPLIT_SQUAT: { code: 'SPLIT_SQUAT', factor: 1 },
  DEFICIT_REVERSE_LUNGE: { code: 'DUMBBELL_REVERSE_LUNGE', factor: 0.8 },
  DUMBBELL_SINGLE_LEG_CALF_RAISE: { code: 'DUMBBELL_CALF_RAISE', factor: 0.5 },
  INCLINE_DUMBBELL_CURL: { code: 'DUMBBELL_BICEPS_CURL', factor: 0.75 },
  PUSH_UPS_STANDARD: { code: 'CLOSE_GRIP_PUSH_UP', factor: 1 },
  INCLINE_DUMBBELL_REAR_DELT_FLY: { code: 'DUMBBELL_REAR_DELT_RAISE', factor: 0.75 },
});

/** The progression entry for a code, falling back to the history logged under its old code. */
export function findProgressionEntry(exercises, code) {
  if (!exercises || !code) return undefined;
  if (exercises[code]) return exercises[code];
  const legacy = LEGACY_CODE_FOR[upper(code)];
  const entry = legacy && exercises[legacy.code];
  if (!entry) return undefined;
  if (legacy.factor === 1 || !entry.target?.weight_kg) return entry;
  const weight = Math.floor(entry.target.weight_kg * legacy.factor * 2) / 2;
  return {
    ...entry,
    target: {
      ...entry.target,
      weight_kg: weight,
      directive_ar: `التمرين اتغير لنسخة أصعب شوية: ابدأ بوزن أخف (${weight} كجم) وتأكد من التكنيك.`,
    },
  };
}

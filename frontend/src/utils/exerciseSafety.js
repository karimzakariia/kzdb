/**
 * Whether an exercise suits a client's injuries and equipment, read from the exercise code, for the
 * coach's manual swaps. The joint rules are the server swap engine's own (JOINT_STRESS_BY_NAME in
 * src/exercise-swap-engine), kept identical by test/exercise-safety-drift-guard.test.js.
 */
import { isAbdominalWallArea, isAbdominalWallForbidden, isKneeRuleForbidden, painJoints, realInjuries, swapLoadsJoint, HANGING_PATTERN } from './jointSafety.js';
import { ownedEquipmentForSetup } from './biomechanicsFirewallEngine.js';

export const JOINT_STRESS_BY_NAME = Object.freeze({
  KNEE: /SQUAT|LUNGE|LEG_EXT|LEG_PRESS|HACK|STEP_UP|SPLIT|PISTOL|JUMP|SISSY|WALL_SIT/,
  LOWER_BACK: /DEADLIFT|RDL|ROMANIAN|BENT_OVER|GOOD_MORNING|T_BAR|BARBELL_ROW|PENDLAY|BACK_SQUAT|FRONT_SQUAT|KETTLEBELL_SWING|CLEAN|SNATCH|HYPEREXT|BACK_EXTENSION/,
  SHOULDER: /OVERHEAD|SHOULDER_PRESS|MILITARY|ARNOLD|PUSH_PRESS|PIKE|HANDSTAND|UPRIGHT_ROW|DIP|BEHIND_NECK|SNATCH|INCLINE_BENCH/,
  WRIST: /STRAIGHT_BAR_CURL|WRIST/,
  ELBOW: /SKULL_CRUSHER|DIP|PREACHER/,
  NECK: /BEHIND_NECK|SHRUG/,
});

// The owner's leg extension rule (knee pain known and 6 or less); the Spanish squat follows it.
const kneeAllows = (code, painLevel) => /LEG_EXT|SPANISH_SQUAT/.test(code) && !isKneeRuleForbidden('LEG_EXTENSION', painLevel);

/** The knee pain the plan records (0-10): the intake's own figure, or null when unknown. */
export function kneePainOfPlan(program) {
  const constraints = program?.nutrition_program?.stages?.intake_decision?.hard_constraints
    || program?.intake_decision?.hard_constraints || [];
  return program?.client_profile?.knee_pain_level
    ?? constraints.find((c) => c?.value?.area === 'KNEE' && c.value.painLevel != null)?.value.painLevel
    ?? null;
}

const JOINT_AR = { KNEE: 'الركبة', LOWER_BACK: 'أسفل الظهر', SHOULDER: 'الكتف', WRIST: 'الرسغ', ELBOW: 'الكوع', NECK: 'الرقبة' };
const INJURY_TO_JOINTS = [
  [/knee|ركب/i, ['KNEE']],
  // An abdominal-wall injury keeps the heavy-bracing warnings of the lower back.
  [/back|spine|disc|ظهر|فقر|ديسك|^core$|abdom|بطن/i, ['LOWER_BACK']],
  [/shoulder|كتف/i, ['SHOULDER']],
  [/wrist|رسغ|معصم/i, ['WRIST']],
  [/elbow|كوع|مرفق/i, ['ELBOW']],
  [/neck|رقب/i, ['NECK']],
];
const GYM_GEAR = /BARBELL|CABLE|MACHINE|SMITH|LEG_PRESS|HACK|LAT_PULLDOWN|PEC_DECK|EZ_BAR|T_BAR/;
const FREE_WEIGHTS = /DUMBBELL|KETTLEBELL|GOBLET/;

/**
 * What a client owns, from their training_environment. `codes` are the Gym Rush gate's own set
 * (ownedEquipmentForSetup); `labels` are the exercise-catalog equipment labels. Null when the client
 * has the full room (commercial gym): nothing to narrow.
 */
export function ownedEquipmentForEnvironment(trainingEnvironment) {
  const env = String(trainingEnvironment || '').toLowerCase();
  const band = ['BODYWEIGHT', 'BAND', 'RESISTANCE_BAND', 'RESISTANCE_BANDS', 'BODYWEIGHT_BAND'];
  const byEnv = {
    home_bodyweight: { labels: ['BODYWEIGHT'], labelAr: 'وزن الجسم فقط' },
    calisthenics_bands: { labels: band, labelAr: 'وزن الجسم + أحبال مقاومة' },
    minimal_equipment: { labels: [...band, 'DUMBBELL'], labelAr: 'وزن الجسم + دمبلز + أحبال مقاومة' },
    home_gym: { labels: [...band, 'DUMBBELL'], labelAr: 'وزن الجسم + دمبلز + أحبال مقاومة' },
    machines_only: { labels: ['BODYWEIGHT', 'MACHINE'], labelAr: 'وزن الجسم + أجهزة' },
  };
  return byEnv[env] ? { codes: ownedEquipmentForSetup(env), ...byEnv[env] } : null;
}

const EQUIPMENT_AR = { BARBELL: 'بار', DUMBBELL: 'دمبلز', CABLE: 'كابل', MACHINE: 'أجهزة', RESISTANCE_BAND: 'أحبال مقاومة', RESISTANCE_BANDS: 'أحبال مقاومة', AB_WHEEL: 'عجلة بطن', ROMAN_CHAIR: 'كرسي روماني', FITNESS_BALL: 'كرة تمرين', PULL_UP_BAR: 'بار عقلة' };
const SHARED_JOINT_AR = { ...JOINT_AR, HIP: 'الحوض', ANKLE: 'الكاحل', ABDOMINAL_WALL: 'الجدار البطني' };

/**
 * Why a swap candidate does not suit this client (empty when it does): the warnings below, the
 * client swap's own joint rule (swapLoadsJoint), and the equipment the client owns.
 * `owned` is ownedEquipmentForEnvironment's answer (null = a full gym).
 */
export function swapUnsuitableReasons(exerciseCode, equipment, profile = {}, owned = null) {
  const code = String(exerciseCode || '').toUpperCase();
  const reasons = exerciseConflicts(code, profile);
  const kneePain = profile.knee_pain_level ?? profile.injuries_map?.pain_level ?? null;
  for (const injury of realInjuries(profile.injuries || [])) {
    for (const joint of painJoints(injury)) {
      if (joint === 'KNEE' && kneeAllows(code, kneePain)) continue;
      const label = SHARED_JOINT_AR[joint];
      if (swapLoadsJoint(code, joint) && !reasons.some((reason) => reason.includes(label))) reasons.push(`بيحمّل ${label} والعميل عنده إصابة فيها`);
    }
  }
  if (owned && HANGING_PATTERN.test(code) && !reasons.some((reason) => reason.startsWith('محتاج'))) reasons.push('محتاج بار عقلة والعميل مش عنده');
  const gear = String(equipment || '').toUpperCase();
  if (owned && gear && !owned.labels.includes(gear) && !reasons.some((reason) => reason.startsWith('محتاج'))) {
    reasons.push(`محتاج ${EQUIPMENT_AR[gear] || 'أداة'} والعميل مش عنده`);
  }
  return reasons;
}

/** Arabic reasons this exercise does not suit the client (empty when it does). */
export function exerciseConflicts(exerciseCode, profile = {}) {
  const code = String(exerciseCode || '').toUpperCase();
  const reasons = [];
  const injured = new Set((profile.injuries || []).flatMap((injury) => INJURY_TO_JOINTS.filter(([re]) => re.test(String(injury))).flatMap(([, joints]) => joints)));
  const kneePain = profile.knee_pain_level ?? profile.injuries_map?.pain_level ?? null;
  for (const joint of injured) {
    // A leg extension with a known knee pain of 6 or less is allowed; the leg press never is.
    if (joint === 'KNEE' && kneeAllows(code, kneePain)) continue;
    if (JOINT_STRESS_BY_NAME[joint]?.test(code)) reasons.push(`بيحمّل ${JOINT_AR[joint]} والعميل عنده إصابة فيها`);
  }
  if ((profile.injuries || []).some((injury) => isAbdominalWallArea(injury?.area || injury?.code || injury)) && isAbdominalWallForbidden(code)) {
    reasons.push('بيضغط على الجدار البطني (انفصال عضلي / فتق)');
  }
  const setup = String(profile.training_environment || '').toLowerCase();
  const band = /^BAND_/.test(code);
  // B23-27: home_bodyweight was missing from both lists — a bodyweight-only client was warned
  // about nothing. Gym gear warns for every home setup; free weights warn for the two setups
  // that own none (bands, bodyweight only), with the reason naming what the client owns.
  if (!band && ['home_gym', 'minimal_equipment', 'calisthenics_bands', 'home_bodyweight'].includes(setup) && GYM_GEAR.test(code)) reasons.push('محتاج أجهزة جيم والعميل بيتمرن في البيت');
  else if (!band && ['calisthenics_bands', 'home_bodyweight'].includes(setup) && FREE_WEIGHTS.test(code)) reasons.push(setup === 'home_bodyweight' ? 'محتاج أوزان حرة والعميل عنده وزن جسم بس' : 'محتاج أوزان حرة والعميل عنده أحبال ووزن جسم بس');
  return reasons;
}

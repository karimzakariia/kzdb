import { getExerciseDisplayNames } from '../../../utils/exerciseTranslator.js';

// The engine's training slots (movement patterns) as the coach reads them.
const SLOT_LABELS_AR = {
  HORIZONTAL_PUSH: 'دفع أفقي',
  HORIZONTAL_PULL: 'سحب أفقي',
  VERTICAL_PUSH: 'دفع رأسي',
  VERTICAL_PULL: 'سحب رأسي',
  ELBOW_FLEXION: 'ثني الكوع (بايسبس)',
  ELBOW_EXTENSION: 'فرد الكوع (ترايسبس)',
  KNEE_DOMINANT: 'حركة ركبة (أمامية)',
  KNEE_FLEXION: 'ثني الركبة (خلفية)',
  HIP_HINGE: 'مفصلة الحوض',
  HIP_EXTENSION: 'فرد الحوض',
  SHOULDER_ABDUCTION: 'رفع الكتف للجانب',
  REAR_DELT: 'الكتف الخلفي',
  CALF_RAISE: 'رفع السمانة',
  CORE_STABILITY: 'ثبات الجذع',
  UNILATERAL_LOWER: 'رجل واحدة',
  BODYWEIGHT_STANDING_CALF_RAISE: 'رفع السمانة واقفاً بوزن الجسم',
};

/** Engine notes name slots and exercises by code; show Arabic where a name is known. */
export function arabizeExerciseCodes(note) {
  // The engine's held-slot title, then: a code in brackets after its Arabic name only repeats it.
  return String(note)
    .replace(/Coach to fill — ([A-Z_]+)( \(held: [^)]*\))?/g, (_, slot) => `خانة محجوزة للمدرب — ${SLOT_LABELS_AR[slot] || slot}`)
    .replace(/([ء-ي])\s*\([A-Z]+(?:_[A-Z0-9]+)+\)/g, '$1').replace(/\b[A-Z]+(?:_[A-Z0-9]+)+\b/g, (code) => SLOT_LABELS_AR[code] || getExerciseDisplayNames({ code }).nameAr || code);
}

/**
 * Which muscle group an exercise trains, for the swap windows. A plan exercise carries only its code,
 * and the code is often an alias (LAT_PULLDOWN) or an older name of a catalogue record.
 */
import { LEGACY_CODE_FOR } from './jointSafety.js';

const upper = (value) => String(value || '').toUpperCase().trim();
const GROUPS = new Set(['CHEST', 'BACK', 'SHOULDERS', 'ARMS', 'LEGS', 'CALVES', 'CORE']);

// Templates, server swaps and old plans also use codes that no catalogue record carries. Their group
// is read from the movement in the code. First match wins: a leg curl is not an arm curl, and a
// chest-supported row is not a chest move.
const MOVEMENTS = [
  [/CALF|CALVES|TIBIALIS/, 'CALVES'],
  [/CRUNCH|PLANK|LEG_RAISE|DEAD_?BUG/, 'CORE'],
  [/LEG_CURL|HAMSTRING|LEG_PRESS|LEG_EXT|SQUAT|LUNGE|DEADLIFT|ROMANIAN|(^|_)RDL(_|$)|THRUST|BRIDGE|PULL_THROUGH|BACK_EXTENSION/, 'LEGS'],
  [/SHOULDER_PRESS|OVERHEAD_PRESS|LATERAL_RAISE|REAR_DELT|FACE_PULL/, 'SHOULDERS'],
  [/TRICEP|BICEP|PUSHDOWN|CURL|SKULL|FRENCH_PRESS|(CROSS|OVERHEAD)_EXTENSION|CLOSE_GRIP_PUSH_?UP/, 'ARMS'],
  [/PULL_?DOWN|PULL_?UPS?|CHIN_?UPS?|(^|_)ROWS?(_|$)/, 'BACK'],
  [/BENCH|CHEST|PUSH_?UPS?|(^|_)FLY(_|$)|FLOOR.*PRESS|INCLINE.*PRESS|(^|_)DIPS(_|$)/, 'CHEST'],
];

/** The catalogue record for a code, by id, code, or alias. */
export function findCatalogExercise(list, code) {
  const key = upper(code);
  if (!key) return undefined;
  return list.find((e) => upper(e.id) === key || upper(e.code) === key)
    || list.find((e) => Array.isArray(e.aliases) && e.aliases.some((a) => upper(a) === key));
}

/** The catalogue muscle group of a code, or null when nothing here knows the exercise. */
export function muscleGroupOf(list, code, storedGroup = '') {
  // "Dumbbell/Cable Variation" of an exercise trains what that exercise trains.
  const key = upper(code).replace(/^(DUMBBELL|CABLE)_VARIATION_/, '');
  const renamed = Object.keys(LEGACY_CODE_FOR).find((current) => LEGACY_CODE_FOR[current].code === key);
  return findCatalogExercise(list, key)?.muscle_group
    || findCatalogExercise(list, renamed)?.muscle_group
    || (GROUPS.has(upper(storedGroup)) ? upper(storedGroup) : null)
    || MOVEMENTS.find(([pattern]) => pattern.test(key))?.[1]
    || null;
}

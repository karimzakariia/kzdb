/**
 * What the client changed on one training day (swapped exercises, "done" marks), kept on the device
 * like food swaps are. One entry per client, plan version, training week and day. Signing out wipes
 * it with the rest of the kz_workout_ keys.
 */
import { painJoints, realInjuries, swapLoadsJoint } from '../../../utils/jointSafety.js';

const EMPTY = Object.freeze({ swaps: {}, done: {} });

// The movement's own fields. The dose (sets, reps, rest, RIR) stays the coach's.
const SWAP_FIELDS = [
  'id', 'code', 'name', 'nameEn', 'nameAr', 'name_en', 'name_ar', 'muscle_group', 'muscle_ar',
  'equipment', 'equipment_ar', 'cues_ar', 'mistakes_ar', 'video_url', 'video_id',
  'image_stretch', 'image_contraction', 'safetyNote', 'coachNote',
];

export const dayStateKey = (clientCode, planKey, week, day) =>
  (clientCode && planKey ? `kz_workout_${clientCode}_${planKey}_w${week}_d${day}` : null);

export function readDayState(key) {
  if (!key) return EMPTY;
  try {
    const stored = JSON.parse(localStorage.getItem(key));
    return { swaps: stored?.swaps || {}, done: stored?.done || {} };
  } catch {
    return EMPTY;
  }
}

export function writeDayState(key, state) {
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(state));
  } catch {
    // Storage full or blocked: the change lasts until the page is closed.
  }
}

/** Drops the entries of every other plan version. */
export function dropOtherPlanDays(clientCode, planKey) {
  try {
    const mine = `kz_workout_${clientCode}_`;
    Object.keys(localStorage)
      .filter((k) => k.startsWith(mine) && !k.startsWith(`${mine}${planKey}_`))
      .forEach((k) => localStorage.removeItem(k));
  } catch {
    // Storage blocked.
  }
}

// Position plus the plan's own code: a mark or swap applies only while that exercise is still there.
const slotOf = (exercise, index) => `${index}:${exercise.originalCode || exercise.code || exercise.id}`;

/** The plan's session with the client's own changes of that day on top. */
export function applyDayState(session, state, injuries = []) {
  if (!session?.exercises) return session;
  const joints = realInjuries(injuries).flatMap(painJoints);
  return {
    ...session,
    exercises: session.exercises.map((exercise, index) => {
      const slot = slotOf(exercise, index);
      let swap = state.swaps[slot];
      // An injury recorded after the swap was made takes it back.
      if (swap && joints.some((joint) => swapLoadsJoint(swap.code, joint))) swap = null;
      const out = swap ? { ...exercise, ...swap, originalCode: exercise.code || exercise.id } : { ...exercise };
      if (state.done[slot] !== undefined) out.completed = state.done[slot];
      return out;
    }),
  };
}

/** The day's state after a change made to the shown session (a swap or a "done" mark). */
export function recordDayChanges(state, before, after) {
  const swaps = { ...state.swaps };
  const done = { ...state.done };
  (after?.exercises || []).forEach((next, index) => {
    const previous = before?.exercises?.[index];
    if (!previous || next === previous) return;
    const slot = slotOf(previous, index);
    if (next.code !== previous.code) {
      if (next.code === (previous.originalCode || previous.code)) delete swaps[slot];
      else swaps[slot] = Object.fromEntries(SWAP_FIELDS.map((f) => [f, next[f] ?? '']));
    }
    if (next.completed !== previous.completed) done[slot] = next.completed;
  });
  return { swaps, done };
}

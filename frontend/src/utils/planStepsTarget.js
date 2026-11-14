// Single source of truth for the DISPLAYED daily step target (B31-P8).
//
// The same client used to show a different step number in every view: the
// editor read a top-level field the engine never writes and fell back to an
// invented 8500, the client board read the stored prescription (7500 on the
// old plan), and the PDF read the generic NEAT band string first
// ("8,000 - 10,000 خطوة/اليوم"). Every view below reads from here instead.
//
// The plan's own value is cardio_program.prescription.daily_step_target,
// written by the cardio engine (a coach-set target wins, otherwise the
// client's own reported baseline lifted to the 5000 floor). The served
// client_view.cardio carries the same number as daily_steps_target, and the
// backend's resolveClientCardioSummary reads the same fields in the same
// order — so the frontend and the backend can never disagree again.
//
// Priority: served number, engine prescription, legacy flat fields (for
// pre-fix stored plans that lack a prescription). A NEAT band string is a
// generic recommendation, never the client's own target, so it is never
// returned even if a caller passes it. Unknown stays null — nothing here
// invents a number (no 8500 fallback).

function firstPositiveStep(...values) {
  for (const value of values) {
    const n = typeof value === 'number' ? value : Number(value);
    if (Number.isFinite(n) && n > 0) return Math.round(n);
  }
  return null;
}

/**
 * One displayed daily step target from the plan shapes a view already has.
 * @param {{ served?: object|null, prescription?: object|null, flat?: object|null }} sources
 * @returns {number|null} the plan's own step target, or null when unknown.
 */
export function resolvePlanStepsTarget({ served, prescription, flat } = {}) {
  return firstPositiveStep(
    served?.daily_steps_target,
    prescription?.daily_step_target,
    flat?.neat_target_steps,
    flat?.daily_steps,
    flat?.target_daily_steps,
    flat?.daily_step_target,
  );
}

/**
 * Mirror a coach's steps edit from the editor's flat cardio field into the
 * plan's single source of truth (prescription.daily_step_target) when the
 * editor saves. The editor edits steps on program.cardio.neat_target_steps;
 * without this, the edit would live only in the editor while every other
 * view keeps showing the engine's number. Returns the same object when
 * there is nothing to mirror (no flat steps, or the flat value already
 * equals the prescription); otherwise a shallow copy with the mirrored
 * prescription. The input is never mutated.
 */
export function mirrorEditedStepsIntoProgram(program) {
  if (!program || typeof program !== 'object') return program;
  const edited = Number(program.cardio?.neat_target_steps);
  if (!Number.isFinite(edited) || edited <= 0) return program;
  const target = Math.round(edited);
  const current = Number(program.cardio_program?.prescription?.daily_step_target);
  if (Number.isFinite(current) && current === target) return program;
  return {
    ...program,
    cardio_program: {
      ...(program.cardio_program || {}),
      prescription: {
        ...((program.cardio_program || {}).prescription || {}),
        daily_step_target: target,
      },
    },
  };
}

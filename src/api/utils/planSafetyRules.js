/**
 * The absolute exercise rules a saved plan must respect, whoever wrote it. Only the owner's knee rule
 * is enforced here: for other joints the coach is warned in the editor and decides.
 */
import { isKneeRuleForbidden, painJoints, realInjuries } from "../../execution-engines/joint-safety.js";
import { isHeldRow } from "./heldSlots.js";

/** Every session list of both plan shapes: each week's sessions and the flat list beside them. */
function sessionLists(programData) {
  return [programData?.training_program, programData?.training]
    .flatMap((training) => [...(Array.isArray(training?.weeks) ? training.weeks.map((w) => w?.sessions) : []), training?.sessions])
    .filter(Array.isArray);
}

/** The exercises a client with this injury must not be given, one entry per session and code. */
export function listForbiddenExercises(programData, { injuries = [], kneePain = null } = {}) {
  if (!realInjuries(injuries).some((injury) => painJoints(injury).includes("KNEE"))) return [];
  const found = new Map();
  for (const sessions of sessionLists(programData)) {
    sessions.forEach((session, index) => {
      for (const row of session?.exercises || []) {
        if (!row || isHeldRow(row)) continue;
        const code = String(row.exercise_code || row.code || "").toUpperCase();
        if (!isKneeRuleForbidden(code, kneePain)) continue;
        const key = `${index}|${code}`;
        if (!found.has(key)) found.set(key, { day: index + 1, code, name: row.name_ar || row.name || row.name_en || code });
      }
    });
  }
  return [...found.values()];
}

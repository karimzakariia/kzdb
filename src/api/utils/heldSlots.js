/** A slot the engine left for the coach to fill: it has no exercise and no dose. */
export function isHeldRow(exercise) {
  return Boolean(exercise) && (exercise.held_for_review === true
    || String(exercise.exercise_code || exercise.code || "").startsWith("HELD_SLOT"));
}

/** A copy of the plan (or one session) with the held rows removed from every exercise list. */
export function withoutHeldRows(node, key = "") {
  if (Array.isArray(node)) {
    const rows = key === "exercises" ? node.filter((row) => !isHeldRow(row)) : node;
    return rows.map((row) => withoutHeldRows(row));
  }
  if (!node || typeof node !== "object" || node instanceof Date) return node;
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, withoutHeldRows(v, k)]));
}

/** The held slots of a plan, one entry per session and slot (weeks repeat the same gap). */
export function listHeldSlots(programData) {
  const training = [programData?.training_program, programData?.training];
  const weeks = training.map((t) => t?.weeks).find((w) => Array.isArray(w) && w.length > 0)
    || [{ sessions: training.map((t) => t?.sessions).find(Array.isArray) || [] }];
  const found = new Map();
  for (const week of weeks) {
    (week?.sessions || []).forEach((session, index) => {
      for (const row of session?.exercises || []) {
        if (!isHeldRow(row)) continue;
        const key = `${index}|${row.exercise_code || row.code || row.slot_code}`;
        if (found.has(key)) continue;
        found.set(key, {
          day: index + 1,
          name: row.name_ar || row.name || row.slot_code || "خانة محجوزة للمدرب",
          reason_ar: row.held_note_ar || row.coach_action_ar || "لازم المدرب يختار تمرين للخانة دي.",
        });
      }
    });
  }
  return [...found.values()];
}

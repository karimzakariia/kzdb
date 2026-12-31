/**
 * Dose mapping for the coach editor's exercise rows.
 * A missing dose stays empty (null) - never a made-up 3 x 10-12. The coach fills it.
 */
export function doseForEditorExercise(ex) {
  const code = ex?.exercise_code || ex?.code || ex?.id;
  const presc = ex?.prescription || {};
  if (isHeldCode(code)) return { sets: null, reps: null };
  const sets = presc.sets || ex?.sets || ex?.target_sets || null;
  const reps =
    presc.target_min && presc.target_max
      ? `${presc.target_min} - ${presc.target_max}`
      : ex?.reps || ex?.target_reps || null;
  return { sets, reps };
}

const isHeldCode = (code) => String(code || '').startsWith('HELD_SLOT');
const DOSE_FIELDS = ['sets', 'reps', 'rir', 'restSec'];
const isEmpty = (value) => value === null || value === undefined || value === '';
const hasDose = (row) => Boolean(row?.sets) && !isEmpty(row?.reps);

/** The most common dose among the other exercises of the same session (that week), or null. */
export function proposeDose(rows) {
  const counts = new Map();
  for (const row of rows || []) {
    if (isHeldCode(row?.code) || !hasDose(row) || row.dose_proposed) continue;
    const dose = { sets: row.sets, reps: row.reps, rir: row.rir ?? null, restSec: row.restSec ?? null };
    const key = JSON.stringify(dose);
    counts.set(key, { dose, n: (counts.get(key)?.n || 0) + 1 });
  }
  return [...counts.values()].sort((a, b) => b.n - a.n)[0]?.dose || null;
}

/** A row the coach just filled: it keeps its own dose, else gets a marked, editable proposal. */
export function withProposedDose(row, sessionRows) {
  if (hasDose(row)) return row;
  const dose = proposeDose(sessionRows);
  return dose ? { ...row, ...dose, dose_proposed: true } : { ...row, sets: null, reps: '', rir: null, restSec: null };
}

/**
 * A dose the coach types also fills the same exercise in other weeks while it is empty there
 * (or was filled this way). Weeks with their own dose or proposal are left alone.
 */
export function fillEmptyWeeks(weeks, weekNumber, sessionIdx, exIdx, field, value) {
  const code = weeks.find((w) => w.week_number === weekNumber)?.sessions?.[sessionIdx]?.exercises?.[exIdx]?.code;
  if (!DOSE_FIELDS.includes(field) || !code) return weeks;
  return weeks.map((week) => {
    const session = week.sessions?.[sessionIdx];
    if (week.week_number === weekNumber || !session) return week;
    const exercises = (session.exercises || []).map((row) => (
      row.code === code && (isEmpty(row[field]) || row.dose_copied?.includes(field))
        ? { ...row, [field]: value, dose_copied: [...new Set([...(row.dose_copied || []), field])] }
        : row));
    const sessions = [...week.sessions];
    sessions[sessionIdx] = { ...session, exercises };
    return { ...week, sessions };
  });
}

/** Non-held exercises with no sets or no reps, one line per day and exercise with its weeks. */
export function listMissingDoses(training) {
  const weeks = training?.weeks?.length ? training.weeks : [{ week_number: null, sessions: training?.sessions || [] }];
  const found = new Map();
  for (const week of weeks) {
    (week.sessions || []).forEach((session, index) => {
      for (const row of session?.exercises || []) {
        if (isHeldCode(row.code) || hasDose(row)) continue;
        const key = `${index}|${row.code}`;
        if (!found.has(key)) found.set(key, { day: index + 1, name: row.name_ar || row.name || row.code, weeks: [] });
        if (week.week_number) found.get(key).weeks.push(week.week_number);
      }
    });
  }
  return [...found.values()];
}

/** The plan as saved: the working marks on food items and exercise rows stay in the editor. */
export function withoutEditorMarks(node, key = '') {
  const marks = { items: ['basis'], exercises: ['dose_proposed', 'dose_copied'] }[key];
  if (Array.isArray(node)) {
    return node.map((row) => {
      const clean = withoutEditorMarks(row);
      for (const mark of marks || []) delete clean?.[mark];
      return clean;
    });
  }
  if (!node || typeof node !== 'object') return node;
  return Object.fromEntries(Object.entries(node).map(([k, value]) => [k, withoutEditorMarks(value, k)]));
}

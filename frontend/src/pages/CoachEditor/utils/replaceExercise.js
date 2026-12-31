/**
 * Replaces one exercise in the shown week and in every later week, same session, matched by the old
 * exercise code. A replacement is often made for safety, so it must not come back next week.
 * `patch(row, sessionRows)` returns the new row, so each week keeps its own sets and reps. Earlier weeks and
 * weeks that do not have the old code stay as they are.
 */
export function replaceExerciseAcrossWeeks(weeks, weekNumber, sessionIdx, exIdx, patch) {
  const shown = weeks.find((w) => w.week_number === weekNumber)?.sessions?.[sessionIdx]?.exercises || [];
  const oldCode = shown[exIdx]?.code;
  // Which occurrence of the code this is, for a session that lists it twice.
  const nth = shown.slice(0, exIdx).filter((row) => row.code === oldCode).length;
  return weeks.map((week) => {
    if (week.week_number < weekNumber) return week;
    const rows = week.sessions?.[sessionIdx]?.exercises || [];
    let target = exIdx;
    if (week.week_number !== weekNumber) {
      const matches = rows.map((row, i) => (row.code === oldCode ? i : -1)).filter((i) => i >= 0);
      target = oldCode && matches.length ? (matches[nth] ?? matches[0]) : -1;
    }
    if (!rows[target]) return week;
    const sessions = [...week.sessions];
    sessions[sessionIdx] = { ...sessions[sessionIdx], exercises: rows.map((row, i) => (i === target ? patch(row, rows) : row)) };
    return { ...week, sessions };
  });
}

/**
 * C46 (batch 29): how the client app reads a stored check-in row for the
 * check-in history list.
 *
 * The history shows every check-in the client submitted — approved ones
 * and pending ones (a pending row carries the "بانتظار المراجعة" badge, so
 * the client sees their submission was received instead of an empty
 * "no data" area). Rows are newest first. Every value comes from the
 * stored row; a value the row does not carry stays null and renders as
 * "—", never an invented number.
 *
 * Energy / sleep read the sent 1-10 values (energy_10 / sleep_10) through
 * biofeedbackDisplay10 — the same reader the coach review page uses (C37).
 * A row stored before C37 has neither key and its 1-10 values are
 * unrecoverable, so they stay null instead of a guessed 7/10.
 */

import { biofeedbackDisplay10 } from "./checkinBiofeedbackDisplay.js";

const finiteNumberOrNull = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export const CHECKIN_STATUS_AR = {
  APPROVED: "معتمدة",
  PENDING_REVIEW: "بانتظار المراجعة",
  AUTO_APPLIED: "معتمدة",
};

/**
 * One stored check-in row -> the display values the history list shows.
 * Null fields stay null (rendered as "—"); nothing is invented.
 */
export function normalizeCheckinHistoryRow(checkin) {
  const row = checkin && typeof checkin === "object" ? checkin : {};
  const { energy, sleep } = biofeedbackDisplay10(row.biofeedback);
  const weekNumber = finiteNumberOrNull(row.week_number);
  return {
    id: row.id ?? null,
    weekNumber,
    weekLabel: weekNumber !== null ? `الأسبوع ${weekNumber}` : "متابعة أسبوعية",
    date: row.createdAt || row.created_at || null,
    weightKg: finiteNumberOrNull(row.average_weight_kg ?? row.weight_kg),
    waistCm: finiteNumberOrNull(row.waist_circumference_cm),
    adherencePercent: finiteNumberOrNull(row.nutrition_adherence_percent),
    workoutsCompleted: finiteNumberOrNull(row.workouts_completed),
    workoutsScheduled: finiteNumberOrNull(row.workouts_scheduled),
    energy,
    sleep,
    coachNotes: typeof row.coach_notes === "string" ? row.coach_notes.trim() : "",
    status: row.status || "PENDING_REVIEW",
    statusLabel:
      CHECKIN_STATUS_AR[row.status] || CHECKIN_STATUS_AR.PENDING_REVIEW,
    isApproved: row.status === "APPROVED" || row.status === "AUTO_APPLIED",
  };
}

/** Newest first: higher week first, then the later row first. */
export function sortCheckinHistoryNewestFirst(checkins) {
  const list = Array.isArray(checkins) ? [...checkins] : [];
  return list.sort((a, b) => {
    const weekA = Number(a?.week_number) || 0;
    const weekB = Number(b?.week_number) || 0;
    if (weekB !== weekA) return weekB - weekA;
    return (Number(b?.id) || 0) - (Number(a?.id) || 0);
  });
}

/** The history rows for the list, normalized and newest first. */
export function buildCheckinHistoryRows(checkins) {
  return sortCheckinHistoryNewestFirst(checkins).map(
    normalizeCheckinHistoryRow
  );
}

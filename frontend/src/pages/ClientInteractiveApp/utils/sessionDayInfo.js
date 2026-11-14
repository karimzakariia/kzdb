// Pure day-map for the client workout tab: which session (if any) a day
// button shows, and whether that day is a rest day.
// No React, no DOM — the hook and the tab both read it, and node:test
// imports it directly.
//
// The client day buttons run Saturday-first (Egyptian week):
// 1 Sat, 2 Sun, 3 Mon, 4 Tue, 5 Wed, 6 Thu, 7 Fri.
// `restDays` holds weekday names (MONDAY..SUNDAY) from the plan's
// `training_program.rest_days` — the complement of the scheduled training
// days, or null when the pattern is unknown (sequence mode / withheld).
// A null pattern never marks a rest day: an unknown rest day is not invented.
//
// B25-C11: a training day shows THE session scheduled on that weekday.
// The sessions carry `scheduled_day`, so the day map is an exact match,
// never a modulo rotation: Monday shows session 1, Friday shows session 3,
// and no training day is ever marked "repeated". When `restDays` is
// missing (a stored plan from before the rest_days field), the week is
// derived from the sessions' own scheduled weekdays — the complement —
// because that pattern is the plan's own data, not an invention. Only a
// plan whose sessions carry no weekday at all (SESSION_SEQUENCE) keeps
// the modulo map and no invented rest day.

export const CLIENT_WEEKDAYS = Object.freeze([
  "SATURDAY",
  "SUNDAY",
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
]);

const ALL_WEEKDAYS_MONDAY_FIRST = Object.freeze([
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
  "SUNDAY",
]);

export function weekdayForClientDay(selectedDay) {
  const n = Number(selectedDay);
  if (!Number.isInteger(n) || n < 1 || n > 7) return null;
  return CLIENT_WEEKDAYS[n - 1];
}

// B28 (P11 / C14): the client day number for a calendar date. The buttons
// are Saturday-first (1 Sat … 7 Fri) while `Date.getDay()` is Sunday-first
// (0 Sun … 6 Sat), so today maps as ((getDay() + 1) % 7) + 1. The workout
// tab used to always open on day 1 (Saturday) instead of today.
export function todayClientDayNumber(date = new Date()) {
  const jsDay = date.getDay();
  if (!Number.isInteger(jsDay) || jsDay < 0 || jsDay > 6) return 1;
  return ((jsDay + 1) % 7) + 1;
}

export function isRestDayForDay(restDays, selectedDay) {
  if (!Array.isArray(restDays) || restDays.length === 0) return false;
  const weekday = weekdayForClientDay(selectedDay);
  if (!weekday) return false;
  return restDays.includes(weekday);
}

// Weekday → session index for the sessions that carry a real scheduled
// day. First wins; a duplicate weekday (corrupt data) never overwrites
// the first.
export function scheduledSessionIndexByWeekday(sessions) {
  const map = new Map();
  const list = Array.isArray(sessions) ? sessions : [];
  for (let index = 0; index < list.length; index++) {
    const day = list[index]?.scheduled_day;
    if (
      typeof day === "string" &&
      CLIENT_WEEKDAYS.includes(day) &&
      !map.has(day)
    ) {
      map.set(day, index);
    }
  }
  return map;
}

// The plan's own rest days, in Monday-first order: the stored rest_days
// when present; otherwise the complement of the sessions' scheduled
// weekdays (a stored plan from before the rest_days field still carries
// its pattern in the sessions); null when no weekday pattern is known
// at all (sequence mode / withheld) — never an invented rest day.
export function deriveRestDays({ sessions, restDays }) {
  if (Array.isArray(restDays) && restDays.length > 0) {
    return restDays.filter((day) => ALL_WEEKDAYS_MONDAY_FIRST.includes(day));
  }
  const scheduled = scheduledSessionIndexByWeekday(sessions);
  if (scheduled.size === 0) return null;
  return ALL_WEEKDAYS_MONDAY_FIRST.filter((day) => !scheduled.has(day));
}

// B31-P7 (C45): week session progress — how many of this week's planned
// sessions are done. `completedDayNumbers` are the distinct client day
// numbers (1 Sat … 7 Fri) with a saved workout log for this program week.
// Only logged TRAINING days count: a log on a rest day never inflates the
// counter (the day map decides what is a training day), and the count
// never exceeds the planned sessions (a repeated session logged on an
// extra day is still one session of the split). No log means no completion
// — an unknown day is never invented as done.
export function resolveWeekSessionProgress({ sessions, restDays, completedDayNumbers }) {
  const list = Array.isArray(sessions) ? sessions : [];
  const planned = list.length;
  const logged = new Set(
    (Array.isArray(completedDayNumbers) ? completedDayNumbers : [])
      .map((n) => Number(n))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7)
  );
  const completedTrainingDays = [];
  for (let day = 1; day <= 7; day++) {
    if (!logged.has(day)) continue;
    const info = resolveSessionDayInfo({ sessions: list, restDays, selectedDay: day });
    if (!info.isRestDay && info.sessionIndex !== null && info.sessionIndex !== undefined) {
      completedTrainingDays.push(day);
    }
  }
  return {
    planned,
    completed: Math.min(completedTrainingDays.length, planned),
    completedTrainingDays,
  };
}

export function resolveSessionDayInfo({ sessions, restDays, selectedDay }) {
  const list = Array.isArray(sessions) ? sessions : [];
  const sessionCount = list.length;
  const derivedRestDays = deriveRestDays({ sessions: list, restDays });
  if (derivedRestDays !== null && isRestDayForDay(derivedRestDays, selectedDay)) {
    return {
      sessionIndex: null,
      sessionCount,
      isRepeat: false,
      isRestDay: true,
    };
  }
  if (sessionCount === 0) {
    return {
      sessionIndex: null,
      sessionCount: 0,
      isRepeat: false,
      isRestDay: false,
    };
  }
  const scheduled = scheduledSessionIndexByWeekday(list);
  if (scheduled.size > 0) {
    const weekday = weekdayForClientDay(selectedDay);
    if (weekday !== null && scheduled.has(weekday)) {
      return {
        sessionIndex: scheduled.get(weekday),
        sessionCount,
        isRepeat: false,
        isRestDay: false,
      };
    }
    // A weekday with no scheduled session is a rest day. On consistent
    // data the derived-rest check above already caught it; this is the
    // fail-closed fall-through — never a modulo guess.
    return {
      sessionIndex: null,
      sessionCount,
      isRepeat: false,
      isRestDay: true,
    };
  }
  const sessionIndex = Math.max(0, (selectedDay - 1) % sessionCount);
  return {
    sessionIndex,
    sessionCount,
    isRepeat: (selectedDay - 1) >= sessionCount,
    isRestDay: false,
  };
}

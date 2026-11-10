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
// Training days keep the existing modulo map (the 7 buttons map onto N
// split sessions, days past the split repeat a session); only rest days
// change: on a rest day no session is shown at all.

export const CLIENT_WEEKDAYS = Object.freeze([
  "SATURDAY",
  "SUNDAY",
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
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

export function resolveSessionDayInfo({ sessions, restDays, selectedDay }) {
  const list = Array.isArray(sessions) ? sessions : [];
  const sessionCount = list.length;
  if (isRestDayForDay(restDays, selectedDay)) {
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
  const sessionIndex = Math.max(0, (selectedDay - 1) % sessionCount);
  return {
    sessionIndex,
    sessionCount,
    isRepeat: (selectedDay - 1) >= sessionCount,
    isRestDay: false,
  };
}

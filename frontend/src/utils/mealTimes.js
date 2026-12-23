/**
 * B34-E: one shared default meal-time table for every surface that has to
 * display a meal time when the stored meal carries none (coach editor,
 * client app, plan cloning). Before this, the client app used its own
 * table (02:00 / 09:30) that disagreed with the editor's (01:30 / 09:00)
 * by 30 minutes on lunch and dinner, so the client saw different meal
 * times from the ones the coach reviewed.
 *
 * Pre-launch item 2: a fasting plan must never fall back to that table.
 * A 16/8 client's meals were spread 08:30–21:00 by the defaults while
 * the plan's own eating window is 12:00–20:00, so the system flagged a
 * fasting conflict against itself. When the stored plan carries a
 * fasting window, meal times are distributed inside it instead — the
 * same distribution the engine stamps on new plans
 * (src/master-engine-v2/fasting-window.js). Ramadan has no clock
 * window (dawn-to-sunset, held for the coach), so it keeps the default
 * table rather than an invented iftar/suhoor schedule.
 */
export const DEFAULT_MEAL_TIMES = ['08:30 ص', '01:30 م', '05:30 م', '09:00 م'];

export function defaultMealTimeByIndex(index) {
  const idx = Number.isInteger(index) && index >= 0 ? index : 0;
  return DEFAULT_MEAL_TIMES[Math.min(idx, DEFAULT_MEAL_TIMES.length - 1)];
}

// Clock bounds of each lifestyle protocol's eating window, mirroring
// FASTING_EATING_WINDOWS in the engine's fasting-window module.
const FASTING_EATING_WINDOWS = {
  '16_8': { start: '12:00', end: '20:00' },
  '14_10': { start: '10:00', end: '20:00' },
};

function clockToMinutes(value) {
  const match = String(value || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes >= 0 && minutes < 24 * 60 ? minutes : null;
}

function formatMealTimeAr(minutes) {
  const hour24 = Math.floor(minutes / 60) % 24;
  const minute = minutes % 60;
  const suffix = hour24 < 12 ? 'ص' : 'م';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${String(hour12).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${suffix}`;
}

/**
 * Meal times distributed inside a fasting eating window: first meal
 * half an hour after it opens, last half an hour before it closes,
 * the rest evenly between (nearest quarter hour, strictly increasing).
 * Accepts the plan's stored fasting_window object or a protocol string.
 * Returns null when there is no clock window to distribute inside.
 */
export function mealTimesForFastingWindow(fastingWindow, mealCount) {
  const config = fastingWindow && typeof fastingWindow === 'object' ? fastingWindow : null;
  const protocol = String(config?.protocol || fastingWindow || '').toLowerCase();
  const bounds = FASTING_EATING_WINDOWS[protocol];
  const start = clockToMinutes(config?.eating_window_start) ?? (bounds ? clockToMinutes(bounds.start) : null);
  const end = clockToMinutes(config?.eating_window_end) ?? (bounds ? clockToMinutes(bounds.end) : null);
  const count = Number.isInteger(mealCount) ? mealCount : 0;
  if (start === null || end === null || end <= start || count < 1) return null;

  const first = start + 30;
  const last = Math.max(first, end - 30);
  if (count === 1) return [formatMealTimeAr(first)];

  const times = [];
  for (let index = 0; index < count; index += 1) {
    const exact = first + ((last - first) * index) / (count - 1);
    let rounded = Math.round(exact / 15) * 15;
    rounded = Math.min(Math.max(rounded, start), end);
    if (times.length > 0 && rounded <= times[times.length - 1]) {
      rounded = Math.min(end, times[times.length - 1] + 15);
    }
    times.push(rounded);
  }
  return times.map(formatMealTimeAr);
}

/**
 * The display time for one meal of a plan: inside the fasting window
 * when the plan carries one, otherwise the shared default table.
 */
export function mealTimeForPlan(index, mealCount, fastingWindow) {
  const fastingTimes = mealTimesForFastingWindow(fastingWindow, mealCount);
  if (fastingTimes) {
    const idx = Number.isInteger(index) && index >= 0 ? index : 0;
    return fastingTimes[Math.min(idx, fastingTimes.length - 1)];
  }
  return defaultMealTimeByIndex(index);
}

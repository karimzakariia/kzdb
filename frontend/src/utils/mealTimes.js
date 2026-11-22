/**
 * B34-E: one shared default meal-time table for every surface that has to
 * display a meal time when the stored meal carries none (coach editor,
 * client app, plan cloning). Before this, the client app used its own
 * table (02:00 / 09:30) that disagreed with the editor's (01:30 / 09:00)
 * by 30 minutes on lunch and dinner, so the client saw different meal
 * times from the ones the coach reviewed.
 */
export const DEFAULT_MEAL_TIMES = ['08:30 ص', '01:30 م', '05:30 م', '09:00 م'];

export function defaultMealTimeByIndex(index) {
  const idx = Number.isInteger(index) && index >= 0 ? index : 0;
  return DEFAULT_MEAL_TIMES[Math.min(idx, DEFAULT_MEAL_TIMES.length - 1)];
}

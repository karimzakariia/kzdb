/**
 * The intermittent-fasting protocol and its eating window, in one place.
 *
 * B37-2: the window builder used to live inline in the master engine's
 * INTERMITTENT_FASTING branch, so a fasting client whose framework was
 * overridden by a clinical condition (IBS / PCOS) lost the window
 * silently, and the one-time restore script for old plans would have
 * had to copy the schedule text. Both now build the window here.
 *
 * Pre-launch item 2: the window also owns the meal-time distribution.
 * A 16/8 client's meals used to fall back to the non-fasting default
 * table (08:30–21:00) on every surface, so the plan contradicted its
 * own eating window and the system flagged a fasting conflict against
 * itself. Meal times are now distributed inside the window here, and
 * the frontend mirror (frontend/src/utils/mealTimes.js) distributes
 * stored plans that carry no timing the same way.
 */

// The clock bounds of each lifestyle protocol's eating window. These
// are the same hours the schedule text below states; keeping them as
// data lets the meal-time distribution (and any conflict check) read
// the window instead of parsing Arabic prose.
export const FASTING_EATING_WINDOWS = Object.freeze({
  "16_8": Object.freeze({ start: "12:00", end: "20:00" }),
  "14_10": Object.freeze({ start: "10:00", end: "20:00" }),
});

function clockToMinutes(value) {
  const match = String(value || "").match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes >= 0 && minutes < 24 * 60 ? minutes : null;
}

// Display format shared with the frontend meal-time table: Arabic
// 12-hour, zero-padded ("12:30 م", "01:30 م", "08:30 ص").
export function formatMealTimeAr(minutes) {
  const hour24 = Math.floor(minutes / 60) % 24;
  const minute = minutes % 60;
  const suffix = hour24 < 12 ? "ص" : "م";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${String(hour12).padStart(2, "0")}:${String(minute).padStart(2, "0")} ${suffix}`;
}

/**
 * Meal times distributed inside a fasting eating window: the first
 * meal half an hour after the window opens, the last half an hour
 * before it closes, the rest evenly between (rounded to the nearest
 * quarter hour, always strictly increasing and inside the window).
 * Accepts a protocol ("16_8" / "14_10") or a stored fasting-window
 * config. Ramadan has no clock window (dawn-to-sunset, held for the
 * coach), so it — and any unknown protocol — returns no times rather
 * than inventing an iftar/suhoor schedule.
 */
export function mealTimesForFastingWindow(windowOrProtocol, mealCount) {
  const config = windowOrProtocol && typeof windowOrProtocol === "object"
    ? windowOrProtocol
    : null;
  const protocol = String(config?.protocol || windowOrProtocol || "").toLowerCase();
  const bounds = FASTING_EATING_WINDOWS[protocol];
  const start = clockToMinutes(config?.eating_window_start) ?? (bounds ? clockToMinutes(bounds.start) : null);
  const end = clockToMinutes(config?.eating_window_end) ?? (bounds ? clockToMinutes(bounds.end) : null);
  const count = Number.isInteger(mealCount) ? mealCount : 0;
  if (start === null || end === null || end <= start || count < 1) return [];

  const first = start + 30;
  const last = Math.max(first, end - 30);
  if (count === 1) return [formatMealTimeAr(first)];

  const times = [];
  for (let index = 0; index < count; index += 1) {
    const exact = first + ((last - first) * index) / (count - 1);
    let rounded = Math.round(exact / 15) * 15;
    rounded = Math.min(Math.max(rounded, start), end);
    // Rounding must never collapse two meals onto one time or push a
    // meal backwards; nudge forward inside the window instead.
    if (times.length > 0 && rounded <= times[times.length - 1]) {
      rounded = Math.min(end, times[times.length - 1] + 15);
    }
    times.push(rounded);
  }
  return times.map(formatMealTimeAr);
}

// The form's protocol (meal_structure.intermittent_fasting), or the
// adapter's canonical carry (nutrition.intermittentFasting) when the raw
// field is absent — adapted paths hand the engine the canonical intake.
export function readFastingProtocol(raw) {
  const protocol = String(raw?.meal_structure?.intermittent_fasting || "").toLowerCase();
  if (protocol === "ramadan") return "RAMADAN";
  if (protocol === "16_8" || protocol === "14_10") return protocol;
  const carried = String(raw?.nutrition?.intermittentFasting || "").toLowerCase();
  if (carried === "ramadan") return "RAMADAN";
  return carried === "16_8" || carried === "14_10" ? carried : null;
}

/**
 * The saved eating-window config for a protocol. Ramadan is dawn-to-
 * sunset, not a clock window: its hours stay null and HELD for the
 * coach instead of inventing an iftar/suhoor time (the intake carries
 * no location). A lifestyle protocol defaults to 16/8 when the plan
 * framework is fasting without a named protocol (busy mornings).
 */
export function buildFastingWindowConfig(protocol, { ramadan = false } = {}) {
  if (ramadan || protocol === "RAMADAN") {
    return Object.freeze({
      framework: "INTERMITTENT_FASTING",
      protocol: "RAMADAN",
      framework_name_ar: "صيام شهر رمضان (Ramadan)",
      fasting_hours: null,
      eating_window_hours: null,
      eating_window_start: null,
      eating_window_end: null,
      eating_window_schedule_ar: "نافذة تناول الطعام من الإفطار (وقت غروب الشمس) إلى السحور (قبل الفجر) — لازم الكوتش يحدد مواعيد الإفطار والسحور حسب موقع العميل وتاريخ اليوم، لأن مدة الصيام بتتغير كل يوم.",
      rules_ar: "الصيام من الفجر إلى غروب الشمس بدون أكل أو شرب؛ الإفطار عند الغروب والسحور قبل الفجر، وشرب الماء مسموح طول الليل.",
      held_for_coach_review: true,
      hold_reason_ar: "مواعيد الإفطار والسحور مش محسوبة لأن ملف العميل مفيهوش موقع لحساب وقت الغروب؛ لازم الكوتش يثبتها قبل التسليم.",
    });
  }
  const resolved = protocol === "14_10" ? "14_10" : "16_8";
  return Object.freeze({
    framework: "INTERMITTENT_FASTING",
    protocol: resolved,
    framework_name_ar: resolved === "14_10"
      ? "الصيام المتقطع الذكي (14/10 Intermittent Fasting)"
      : "الصيام المتقطع الذكي (16/8 Intermittent Fasting)",
    fasting_hours: resolved === "14_10" ? 14 : 16,
    eating_window_hours: resolved === "14_10" ? 10 : 8,
    eating_window_start: FASTING_EATING_WINDOWS[resolved].start,
    eating_window_end: FASTING_EATING_WINDOWS[resolved].end,
    eating_window_schedule_ar: resolved === "14_10"
      ? "نافذة تناول الطعام: 10:00 صباحاً إلى 8:00 مساءً (الصيام من 8 مساءً إلى 10 صباح اليوم التالي)"
      : "نافذة تناول الطعام: 12:00 ظهراً إلى 8:00 مساءً (الصيام من 8 مساءً إلى 12 ظهر اليوم التالي)",
    rules_ar: "شرب الماء والقهوة السادة والشاي الأخضر والأعشاب مسموح وحر أثناء ساعات الصيام بدون سكر أو حليب.",
  });
}

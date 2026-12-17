/**
 * The intermittent-fasting protocol and its eating window, in one place.
 *
 * B37-2: the window builder used to live inline in the master engine's
 * INTERMITTENT_FASTING branch, so a fasting client whose framework was
 * overridden by a clinical condition (IBS / PCOS) lost the window
 * silently, and the one-time restore script for old plans would have
 * had to copy the schedule text. Both now build the window here.
 */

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
    eating_window_schedule_ar: resolved === "14_10"
      ? "نافذة تناول الطعام: 10:00 صباحاً إلى 8:00 مساءً (الصيام من 8 مساءً إلى 10 صباح اليوم التالي)"
      : "نافذة تناول الطعام: 12:00 ظهراً إلى 8:00 مساءً (الصيام من 8 مساءً إلى 12 ظهر اليوم التالي)",
    rules_ar: "شرب الماء والقهوة السادة والشاي الأخضر والأعشاب مسموح وحر أثناء ساعات الصيام بدون سكر أو حليب.",
  });
}

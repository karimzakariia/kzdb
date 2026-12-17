/**
 * B37-2: the eating window as the stored plan carries it
 * (nutrition_program.targets.fasting_window). The print page and the
 * coach editor read the window from the plan itself — never from the
 * intake form — so a plan whose framework a clinical condition
 * decided still shows the preserved timing window, and an old plan
 * with no window shows none instead of a form-derived claim.
 */
export function readPlanFastingWindow(programData) {
  const targets = programData?.nutrition_program?.targets
    || programData?.nutrition?.targets
    || {};
  const win = targets.fasting_window
    || programData?.nutrition_program?.fasting_window
    || null;
  if (!win || typeof win !== "object") return null;
  return {
    protocol: win.protocol || null,
    framework: targets.diet_framework || win.framework || null,
    framework_name_ar: win.framework_name_ar || null,
    fasting_hours: win.fasting_hours ?? null,
    eating_window_hours: win.eating_window_hours ?? null,
    eating_window_schedule_ar: win.eating_window_schedule_ar || null,
    rules_ar: win.rules_ar || null,
    fasting_conflict: targets.fasting_conflict || null,
  };
}

/** Short label for the window, e.g. "صيام متقطع (16/8)". */
export function planFastingWindowLabel(win) {
  if (!win) return null;
  if (win.protocol === "RAMADAN") return "صيام رمضان (إفطار وسحور)";
  if (win.protocol === "14_10") return "صيام متقطع (14/10)";
  if (win.protocol === "16_8") return "صيام متقطع (16/8)";
  return win.framework_name_ar || "صيام متقطع";
}

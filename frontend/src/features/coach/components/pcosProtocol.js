/**
 * PCOS / insulin-resistance protocol card for the coach editor's
 * nutrition tab (PACKAGE S1, item 1; B37 item 3).
 *
 * The engine applies the handling invisibly: the moderate low-carb
 * framework and the 30% carb cap. This turns the engine's data into the
 * card the tab renders, or null when neither condition applies. It is
 * informational only: the plan completes and publishes with the
 * coach-review flag, the card never holds it.
 *
 * B37-3: the card used to read program.clinical_guardrails /
 * program.targeted_low_carb / program.nutrition.* only. The draft plan
 * the coach opens most is the master shape, where both live under
 * nutrition_program.targets — so the card was always null there. And
 * even in the editor-mapped shape it vanished whenever the carb cap had
 * not needed to apply (the client's carbs already sat under it). Now it
 * reads every shape the editor can meet and shows for the condition
 * itself, with capStatusAr telling cap-applied from cap-not-needed.
 */

const GUARDRAIL_PATHS = [
  (p) => p?.nutrition_program?.targets?.clinical_guardrails,
  (p) => p?.nutrition?.targets?.clinical_guardrails,
  (p) => p?.clinical_guardrails,
  (p) => p?.nutrition_program?.clinical_guardrails,
  (p) => p?.nutrition?.clinical_guardrails,
  (p) => p?.targets?.clinical_guardrails,
];

const LOW_CARB_PATHS = [
  (p) => p?.nutrition_program?.targets?.targeted_low_carb,
  (p) => p?.nutrition?.targets?.targeted_low_carb,
  (p) => p?.targeted_low_carb,
  (p) => p?.nutrition_program?.targeted_low_carb,
  (p) => p?.nutrition?.targeted_low_carb,
  (p) => p?.targets?.targeted_low_carb,
];

function firstObject(program, paths) {
  for (const read of paths) {
    const value = read(program);
    if (value && typeof value === "object") return value;
  }
  return null;
}

function conditionKeys(program) {
  const lists = [
    program?.client_profile?.conditions,
    program?.client?.medical_conditions,
    program?.client?.health_conditions,
  ];
  const keys = new Set();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      const raw = typeof entry === "string" ? entry : entry?.conditionCode || entry?.code || entry?.name || "";
      if (raw) keys.add(String(raw).trim().toLowerCase());
    }
  }
  return keys;
}

export function pcosProtocolCard(program) {
  if (!program || typeof program !== "object") return null;
  const guardrails = firstObject(program, GUARDRAIL_PATHS) || {};
  const lowCarb = firstObject(program, LOW_CARB_PATHS);
  const keys = conditionKeys(program);
  const flagRaised = (program?.intake_decision?.review_flags || []).some(
    (flag) => flag?.code === "PCOS_OR_INSULIN_RESISTANCE_REQUIRES_COACH_REVIEW",
  );

  const applied = guardrails.pcos_carb_cap_applied === true;
  const frameworkApplies = lowCarb?.framework === "TARGETED_LOW_CARB";
  const hasPcos =
    guardrails.has_pcos === true ||
    program?.client_profile?.is_pcos === true ||
    keys.has("pcos");
  const hasInsulinResistance =
    guardrails.has_insulin_resistance === true ||
    program?.client_profile?.has_insulin_resistance === true ||
    keys.has("insulin_resistance");
  // Old saved plans carry no has_pcos field: an applied cap, the
  // low-carb framework, the guidance text or the decision flag still
  // prove the handling is on the plan.
  const present =
    hasPcos ||
    hasInsulinResistance ||
    guardrails.pcos_or_ir_review_required === true ||
    Boolean(guardrails.pcos_guidance_ar) ||
    applied ||
    frameworkApplies ||
    flagRaised;
  if (!present) return null;

  const relaxed = guardrails.pcos_carb_cap_relaxed === true;
  const overriddenByFloor = guardrails.pcos_cap_overridden_by_floor === true;
  const titleAr =
    hasPcos && hasInsulinResistance
      ? "تكيس المبايض (PCOS) ومقاومة الإنسولين"
      : hasInsulinResistance && !hasPcos
        ? "مقاومة الإنسولين"
        : "تكيس المبايض (PCOS)";
  const capStatusAr = overriddenByFloor
    ? "سقف الكارب اتطبق، وبعدين أرضية الكارب لحماية هبوط السكر رفعته — أمان الهبوط أهم، والحالة معلَّمة للمراجعة."
    : applied
      ? relaxed
        ? "سقف الكارب اتطبق واترخى لحد 40% لأن البروتين والدهون وصلا لسقفهما — معلَّم للمراجعة، مش سكوت."
        : "سقف الكارب اتطبق فعلاً على الخطة دي."
      : "سقف الكارب ما احتاجش يتطبق: الكارب أصلاً تحت السقف، والكارد ظاهر عشان الحالة موجودة في الاستمارة.";

  return {
    titleAr,
    hasPcos,
    hasInsulinResistance,
    frameworkNameAr: lowCarb?.framework_name_ar || "نظام الكارب المنخفض المعتدل (Moderate Low-Carb)",
    noteAr: guardrails.pcos_guidance_ar || guardrails.pcos_carb_cap_note_ar || null,
    carbCapApplied: applied,
    capStatusAr,
    carbCapSharePercent:
      guardrails.pcos_carb_cap_share != null
        ? Math.round(Number(guardrails.pcos_carb_cap_share) * 100)
        : 30,
    carbCapRelaxed: relaxed,
    carbCapOverriddenByFloor: overriddenByFloor,
    fatIncreaseG: guardrails.pcos_fat_increase_g ?? null,
    netCarbsTargetG: lowCarb?.net_carbs_target_g ?? null,
    carbTimingAr: lowCarb?.carb_timing_ar || null,
  };
}

// B23-13 — intake correction diff (plan-driving fields only).
//
// A regeneration is a CORRECTION when a plan-driving field changed between
// the previous submission and the new payload. Both sides are canonicalized
// first (adaptIntakePayloadToCanonicalEngine), so a flat form and a
// canonical payload compare on the same fields. Free-text notes, name,
// phone, email and payment fields never appear here — they do not drive
// the plan, so changing them is never a correction.
//
// The flag records old vs new values per changed field PLUS the headline
// target move, with Arabic wording in the existing flag style. It is stored
// on the new DRAFT row's program_data.correction_flags and surfaced by
// collectCoachAlerts (frontend/src/utils/coachAlerts.js).

const GOAL_AR = Object.freeze({
  FAT_LOSS: "نزول دهون",
  MUSCLE_GAIN: "زيادة عضل",
  BODY_RECOMPOSITION: "إعادة تكوين الجسم",
  WEIGHT_MAINTENANCE: "ثبات الوزن",
  ATHLETIC_PERFORMANCE: "أداء رياضي",
  PERFORMANCE: "أداء",
  GENERAL_HEALTH: "صحة عامة",
  COACH_DECIDES: "يحدده الكوتش",
  OTHER: "أخرى",
});

const SEX_AR = Object.freeze({ MALE: "ذكر", FEMALE: "أنثى" });
const SMOKING_AR = Object.freeze({ NEVER: "لا يدخن", EX_SMOKER: "مدخن سابق", CURRENT: "مدخن حالي" });
const EXPERIENCE_AR = Object.freeze({ BEGINNER: "مبتدئ", INTERMEDIATE: "متوسط", ADVANCED: "متقدم" });
const ACTIVITY_AR = Object.freeze({ SEDENTARY: "خامل", LIGHT: "خفيف", MODERATE: "متوسط", HIGH: "عالي", VERY_HIGH: "عالي جداً" });

// Q6: the plan-driving fields only. Waist is in: it feeds the body-fat
// estimate, so a waist correction changes the plan. Smoking is in: it
// drives the cardio cap. Cigarettes-per-day is out: it is recorded only
// and drives nothing. Disliked foods are out: preferences, not plan
// drivers (allergies, intolerances and medical exclusions are in).
const FIELD_TABLE = Object.freeze([
  { path: "body.weightKg", label_ar: "الوزن", unit_ar: "كجم", kind: "number" },
  { path: "body.heightCm", label_ar: "الطول", unit_ar: "سم", kind: "number" },
  { path: "body.waistCm", label_ar: "محيط الخصر", unit_ar: "سم", kind: "number" },
  { path: "personal.dateOfBirth", label_ar: "تاريخ الميلاد", kind: "string" },
  { path: "personal.sex", label_ar: "النوع", kind: "code", map: SEX_AR },
  { path: "goals.primary", label_ar: "الهدف", kind: "code", map: GOAL_AR },
  { path: "medical.conditions", label_ar: "الحالات الطبية", kind: "conditionCodes" },
  { path: "medical.smokingStatus", label_ar: "التدخين", kind: "code", map: SMOKING_AR },
  { path: "nutrition.allergies", label_ar: "الحساسية", kind: "substances" },
  { path: "nutrition.intolerances", label_ar: "عدم التحمل الغذائي", kind: "stringList" },
  { path: "nutrition.medicalExclusions", label_ar: "الاستثناءات الطبية", kind: "stringList" },
  { path: "nutrition.preferredMealCount", label_ar: "عدد الوجبات", kind: "number" },
  { path: "nutrition.dietType", label_ar: "النظام الغذائي", kind: "string" },
  { path: "training.experience", label_ar: "الخبرة التدريبية", kind: "code", map: EXPERIENCE_AR },
  { path: "training.maxDaysPerWeek", label_ar: "أيام التدريب أسبوعياً", kind: "number" },
  { path: "training.location", label_ar: "مكان التدريب", kind: "string" },
  { path: "training.equipment", label_ar: "المعدات", kind: "stringList" },
  { path: "training.injuries", label_ar: "الإصابات", kind: "injuryAreas" },
  { path: "training.availableTrainingDays", label_ar: "أيام التدريب المتاحة", kind: "stringList" },
  { path: "lifestyle.dailyActivity", label_ar: "النشاط اليومي", kind: "code", map: ACTIVITY_AR },
  { path: "cardio.maxDurationMinutes", label_ar: "أقصى مدة كارديو", unit_ar: "دقيقة", kind: "number" },
  { path: "cardio.maxSessionsPerWeek", label_ar: "جلسات الكارديو أسبوعياً", kind: "number" },
  { path: "cardio.walkingAbility", label_ar: "القدرة على المشي", kind: "string" },
  { path: "cardio.averageDailySteps", label_ar: "الخطوات اليومية", unit_ar: "خطوة", kind: "number" },
]);

function readPath(obj, path) {
  return path.split(".").reduce(
    (acc, key) => (acc !== null && typeof acc === "object" ? acc[key] : undefined),
    obj,
  );
}

function elementKey(element) {
  if (element === null || element === undefined) return null;
  if (typeof element === "string" || typeof element === "number") return String(element).toUpperCase();
  if (typeof element === "object") {
    return String(
      element.conditionCode || element.substance || element.area || element.code || element.name || JSON.stringify(element),
    ).toUpperCase();
  }
  return String(element);
}

function normalizeList(value, kind) {
  if (!Array.isArray(value)) return [];
  const keys = value.map((el) => {
    if (kind === "conditionCodes") return elementKey(el?.conditionCode ?? el);
    if (kind === "substances") return elementKey(el?.substance ?? el);
    if (kind === "injuryAreas") return elementKey(el?.area ?? el);
    return elementKey(el);
  }).filter((k) => k !== null && k !== "" && k !== "NONE");
  return [...new Set(keys)].sort();
}

function valuesEqual(oldRaw, newRaw, kind) {
  if (kind === "conditionCodes" || kind === "substances" || kind === "injuryAreas" || kind === "stringList") {
    const a = normalizeList(oldRaw, kind);
    const b = normalizeList(newRaw, kind);
    return a.length === b.length && a.every((v, i) => v === b[i]);
  }
  const a = oldRaw === null || oldRaw === undefined ? undefined : oldRaw;
  const b = newRaw === null || newRaw === undefined ? undefined : newRaw;
  if (a === undefined || b === undefined) return a === b;
  if (kind === "number") return Number(a) === Number(b);
  return String(a) === String(b);
}

function storedValue(raw, kind) {
  if (kind === "conditionCodes" || kind === "substances" || kind === "injuryAreas" || kind === "stringList") {
    return normalizeList(raw, kind);
  }
  if (raw === null || raw === undefined) return null;
  if (kind === "number") return Number(raw);
  return String(raw);
}

function displayValue(raw, field) {
  if (field.kind === "conditionCodes" || field.kind === "substances" || field.kind === "injuryAreas" || field.kind === "stringList") {
    const list = normalizeList(raw, field.kind);
    return list.length === 0 ? "لا شيء" : list.join("، ");
  }
  if (raw === null || raw === undefined) return "غير مسجل";
  if (field.kind === "code" && field.map) return field.map[String(raw)] || String(raw);
  if (field.kind === "number") return `${Number(raw)}${field.unit_ar ? ` ${field.unit_ar}` : ""}`;
  return String(raw);
}

/**
 * Compare two canonical intakes on the plan-driving fields only.
 * @returns {Array<{field:string,label_ar:string,old_value:any,new_value:any,message_ar:string}>}
 */
export function diffPlanDrivingIntakeFields(previousCanonical, nextCanonical) {
  const changes = [];
  for (const field of FIELD_TABLE) {
    const oldRaw = readPath(previousCanonical || {}, field.path);
    const newRaw = readPath(nextCanonical || {}, field.path);
    if (valuesEqual(oldRaw, newRaw, field.kind)) continue;
    changes.push({
      field: field.path,
      label_ar: field.label_ar,
      old_value: storedValue(oldRaw, field.kind),
      new_value: storedValue(newRaw, field.kind),
      message_ar: `${field.label_ar}: من ${displayValue(oldRaw, field)} إلى ${displayValue(newRaw, field)}`,
    });
  }
  return changes;
}

const TARGET_LABELS = Object.freeze({
  calories: { label_ar: "السعرات", unit_ar: "سعر" },
  protein: { label_ar: "البروتين", unit_ar: "جم" },
  carbs: { label_ar: "الكربوهيدرات", unit_ar: "جم" },
  fat: { label_ar: "الدهون", unit_ar: "جم" },
});

/**
 * Build the correction flag object stored on the new DRAFT row's
 * program_data.correction_flags. oldTargets/newTargets are the
 * readProgramMacroTargets shape ({ calories, protein, carbs, fats|fat }).
 */
export function buildCorrectionFlags({ changes, oldTargets = {}, newTargets = {} }) {
  const moves = [];
  for (const [key, meta] of Object.entries(TARGET_LABELS)) {
    // readProgramMacroTargets spells the fat key "fats"; accept both.
    const oldNum = Number(key === "fat" ? (oldTargets?.fat ?? oldTargets?.fats) : oldTargets?.[key]);
    const newNum = Number(key === "fat" ? (newTargets?.fat ?? newTargets?.fats) : newTargets?.[key]);
    if (Number.isFinite(oldNum) && Number.isFinite(newNum) && oldNum !== newNum) {
      moves.push(`${meta.label_ar}: من ${oldNum} إلى ${newNum} ${meta.unit_ar}`);
    }
  }
  const headline_ar = moves.length > 0 ? moves.join("، ") : null;
  const lines = changes.map((c) => c.message_ar);
  if (headline_ar) lines.push(headline_ar);
  return {
    corrected_at: new Date().toISOString(),
    changes,
    headline_ar,
    message_ar: `تم تصحيح بيانات العميل: ${lines.join("، ")}.`,
  };
}

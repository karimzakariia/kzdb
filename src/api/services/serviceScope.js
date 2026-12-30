import { unwrapAnswers } from "../../intake-decision-engine/adapters/engine-input.js";

/**
 * Who this service plans for. Pregnancy, breastfeeding, an eating-disorder
 * history and kidney disease are followed by the client's own doctor,
 * who sets the food and the limits; the coach's answer there is a referral, not a plan. The engine
 * builds no plan for them at all, so the clinical branches that exist for those cases never run by
 * themselves and nobody publishes one by accident.
 *
 * A diagnosed heart condition is the same: there the training itself is the risk, and it needs a
 * stress test and a cardiologist's clearance first.
 *
 * One more case is read from the numbers the client already gave: a body far too light for a
 * weight-loss goal. Free-text notes are never scanned - a client can spell anything.
 *
 * A recent birth, PCOS, type 2 diabetes (insulin included), blood pressure, thyroid,
 * gout, coeliac disease, allergies, IBS, favism and bariatric surgery all stay inside the service
 * (coeliac disease as a coach hold, not an automatic plan).
 */

/** The raw intake answers, whichever wrapper they arrive in. */
function answersOf(intake) {
  const raw = intake && typeof intake === "object" ? intake : {};
  return raw.answers && typeof raw.answers === "object" ? unwrapAnswers(raw) : raw;
}

const listOf = (value) => (Array.isArray(value) ? value : []).map((item) => String(item).trim().toLowerCase());

export const OUTSIDE_SERVICE_SCOPE = "OUTSIDE_SERVICE_SCOPE";

// Severe thinness is a BMI under 16 (the only underweight refusal; see assessServiceScope).
// B23-23 (2026-11-08): the service takes trainees from 14 to 55 years old, with the guardian's
// consent under 18. Younger than 14 is a different job (growth and puberty), not a setting on
// this engine; older than 55 is out of scope for the shape program (a separate health/mobility
// track later, not a medical judgment).
export const MIN_TRAINEE_AGE = 14;
export const MAX_TRAINEE_AGE = 55;
export const SEVERE_UNDERWEIGHT_BMI = 16;

/**
 * @param {object} intake raw intake answers (or a wrapper holding them)
 * @returns {{supported: boolean, reasons_ar: string[], cases: string[]}}
 */
export function assessServiceScope(intake) {
  const answers = answersOf(intake);
  const medical = answers.medical_conditions && typeof answers.medical_conditions === "object" ? answers.medical_conditions : {};
  const conditions = listOf(medical.selected);
  const reasons = [];
  const cases = [];

  const pregnant = String(answers.female_pregnancy || "").toUpperCase() === "PREGNANT"
    || medical.female_cases?.is_pregnant === true
    || answers.is_pregnant === true;
  if (pregnant) {
    cases.push("PREGNANCY");
    reasons.push("الحمل: متابعة الحامل بتكون مع دكتورها وهو اللي بيحدد أكلها ومكملاتها، فالخدمة مش بتشمل الحوامل.");
  }

  const kidney = conditions.some((condition) => condition.includes("renal") || condition.includes("kidney") || condition.includes("dialysis"))
    || medical.dialysis === true;
  if (kidney) {
    cases.push("KIDNEY_DISEASE");
    reasons.push("أمراض الكلى والغسيل الكلوي: البروتين والأملاح بتتحدد بتحاليل ومتابعة دكتور الكلى، فالخدمة مش بتشملها.");
  }

  // An eating-disorder history is outside the service: food, calories and
  // training for a client with that history are set by the doctor and the
  // treating team, not by a plan. The engine holds the same clients for
  // medical review; the scope layer refuses them here so no draft is ever
  // generated. The history is read from the flat form field and from the
  // structured medical answers, whichever the intake carries.
  const eatingDisorderHistory = [
    answers.eating_disorder_history,
    medical.eatingDisorderHistory,
    answers.medical?.eatingDisorderHistory,
  ]
    .map((value) => String(value || "").trim().toUpperCase())
    .find((value) => value !== "" && value !== "NONE");
  const eatingDisorder = eatingDisorderHistory !== undefined
    || conditions.some((condition) => condition.includes("eating"));
  if (eatingDisorder) {
    cases.push("EATING_DISORDER_HISTORY");
    reasons.push("تاريخ اضطراب أكل: الأكل والسعرات والتدريب في الحالة دي بيتحددوا مع الدكتور والفريق المعالج، فالخدمة مش بتشملها.");
  }

  // Breastfeeding is outside the service for the same reason as pregnancy:
  // a nursing mother's food and calories follow her doctor while she nurses.
  const breastfeeding = String(answers.female_pregnancy || "").toUpperCase() === "BREASTFEEDING"
    || medical.female_cases?.is_lactating === true
    || medical.female_cases?.is_breastfeeding === true
    || answers.is_breastfeeding === true;
  if (breastfeeding) {
    cases.push("BREASTFEEDING");
    reasons.push("الرضاعة: أكل وسعرات الأم المرضعة بيتحددوا مع دكتورها وهي بترضّع، فالخدمة مش بتشمل المرضعات.");
  }

  // Owner's decision (2026-09-25): a diagnosed heart condition is served when the client brings his
  // cardiologist's written clearance to exercise (we ask for no labs). It stays outside the service
  // without that clearance, or with an event that needs the cardiologist first.
  const heart = conditions.some((condition) => condition.includes("heart") || condition.includes("cardiac"));
  if (heart) {
    const answers_heart = medical.heart && typeof medical.heart === "object" ? medical.heart : {};
    const cleared = String(answers_heart.doctor_clearance || "").toUpperCase() === "YES";
    const events = listOf(answers_heart.recent_events).filter((event) => event && event !== "none");
    if (!cleared || events.length > 0) {
      cases.push("HEART_CONDITION");
      reasons.push(!cleared
        ? "مرض القلب المشخص: لازم تصريح مكتوب من دكتور القلب بممارسة الرياضة قبل أي خطة، والعميل مامعهوش."
        : "مرض القلب المشخص مع حالة محتاجة دكتور القلب الأول (جلطة أو قسطرة أو عملية أو هبوط عضلة أو عدم انتظام ضربات أو ألم صدر مع المجهود).");
    }
  }

  const age = Number(answers.age);
  if (Number.isFinite(age) && age > 0 && age < MIN_TRAINEE_AGE) {
    cases.push("TOO_YOUNG");
    reasons.push(`السن أقل من ${MIN_TRAINEE_AGE} سنة: في السن ده الأكل والتمرين بيتحددوا مع دكتور أطفال أو تغذية أطفال، فالخدمة بتبدأ من ${MIN_TRAINEE_AGE} سنة.`);
  }
  if (Number.isFinite(age) && age > MAX_TRAINEE_AGE) {
    cases.push("OUT_OF_SCOPE_AGE");
    reasons.push(`السن أكبر من ${MAX_TRAINEE_AGE} سنة: البرنامج ده للشكل واللياقة لحد ${MAX_TRAINEE_AGE} سنة، والسن الأكبر ليه مسار صحة وحركة منفصل بعدين.`);
  }

  const weight = Number(answers.weight_kg);
  const heightM = Number(answers.height_cm) / 100;
  const bmi = heightM > 0 && weight > 0 ? weight / (heightM * heightM) : null;
  const goal = String(answers.primary_goal || "").toLowerCase();
  // Owner's decision (2026-09-25): only severe thinness is outside the service. A thin client who
  // asks to lose weight is served - the engine moves the goal to building muscle and the coach is
  // told why (goal_redirect in build-master-engine-v2), so he can talk to the client.
  // Adult cut-offs, on purpose: a child's thinness is read from growth charts by age, not from a
  // single number, and a young trainee is seen by his guardian and the coach anyway.
  if (bmi !== null && bmi < SEVERE_UNDERWEIGHT_BMI && (!Number.isFinite(age) || age >= 18)) {
    cases.push("UNDERWEIGHT");
    reasons.push(`الوزن تحت الطبيعي بشكل شديد (مؤشر كتلة الجسم ${bmi.toFixed(1)}): الحالة دي محتاجة تقييم طبي وتغذية علاجية الأول، مش خطة تدريب.`);
  }

  return { supported: reasons.length === 0, reasons_ar: reasons, cases };
}

/** What the coach sees when the case is outside the service. */
export function outsideScopeResponse(scope) {
  return {
    code: OUTSIDE_SERVICE_SCOPE,
    error: "الحالة دي خارج نطاق الخدمة، والنظام مش هيطلعلها خطة.",
    reasons_ar: scope.reasons_ar,
    cases: scope.cases,
    hint_ar: "اعتذر للعميل بذوق ووجّهه لمتابعة مع دكتوره المعالج.",
  };
}

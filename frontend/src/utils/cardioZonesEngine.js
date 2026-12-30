/**
 * Practical Talk-Test Cardio Engine (محرك الكارديو السلوكي العملي)
 *
 * Eliminates complex/unrealistic heart-rate monitoring in favor of robust,
 * evidence-based behavioral biofeedback (The Talk Test Protocol):
 *
 *   - LISS_TALK_TEST (Zone 2 / Steady State): Moderate aerobic effort where you can speak full sentences.
 *   - HIIT_INTERVALS (High Intensity): 30s max effort sprint followed by 90s active recovery (1:3 ratio).
 *   - RECOVERY_WALK (Daily NEAT): 8,000 - 10,000 steps for fat loss and metabolic recovery without CNS strain.
 *
 * Single source of truth: src/execution-engines/cardio-zones-engine.js re-exports this module.
 */

import { resolveNeatStepTarget, computeZone2Bpm } from './cardioInterferenceEngine.js';

// P1-B8: re-exported so the server master engine uses the same canonical
// Zone 2 computation (src/execution-engines/cardio-zones-engine.js re-exports
// this module); no caller re-implements Tanaka.
export { computeZone2Bpm } from './cardioInterferenceEngine.js';

export const CARDIO_TYPES = {
  LISS_TALK_TEST: 'LISS_TALK_TEST',
  HIIT_INTERVALS: 'HIIT_INTERVALS',
  RECOVERY_WALK: 'RECOVERY_WALK'
};

export const CARDIO_EQUIPMENT = {
  INCLINE_TREADMILL: 'مشاية بميل (Incline Treadmill)',
  OUTDOOR_BRISK_WALK: 'مشي سريع في الهواء الطلق (Outdoor Brisk Walk)',
  STATIONARY_BIKE: 'دراجة ثابتة (Stationary Bike)',
  ELLIPTICAL: 'جهاز الغزال الطائر (Elliptical Trainer)',
  ROWER: 'جهاز التجديف (Rowing Machine)'
};

// Mirrors CLINICAL_GUIDELINES.RESPIRATORY.SAFETY_GUIDANCE_AR in src/config/clinical-guidelines.js
// (kept inline because the Vite dev server cannot serve files outside frontend/; equality is
// enforced by test/engine-copy-drift-guard.test.js).
export const ASTHMA_CARDIO_SAFETY_GUIDANCE_AR = "توجيه سريري لمرضى الربو والجهاز التنفسي: حصر الكارديو في النطاق المعتدل المستقر (Zone 2) مع إحماء تدريجي، وحظر الكارديو عالي الشدة (HIIT) لتجنب نوبات ضيق التنفس التحسسية (EIB).";

const RESPIRATORY_PATTERN = /ASTHMA|RESPIRATORY|ربو|تنفسي/i;
const CARDIOVASCULAR_PATTERN = /HEART|CARDIAC|CARDIOVASCULAR|HYPERTENSION|HIGH_BLOOD_PRESSURE|ARRHYTHM|قلب|ضغط الدم|ضغط دم/i;
const PREGNANCY_PATTERN = /PREGNAN|حامل/i;
const LOWER_LIMB_OR_SPINE_PATTERN = /KNEE|ANKLE|ACHILLES|HIP|LOWER_BACK|ABDOMINAL_WALL|LUMBAR|DISC|SPINE|MENISC|ACL|PATELL|ركبة|كاحل|حوض|ظهر|غضروف/i;

export const HIIT_CLINICAL_GUIDANCE_AR = Object.freeze({
  CARDIOVASCULAR: "توجيه سريري لمرضى الضغط والقلب: تم استبدال الـ HIIT بكارديو معتدل مستقر (Zone 2)؛ الفترات عالية الشدة تحتاج تصريحاً من الطبيب المعالج واختبار جهد قبل إدراجها.",
  PREGNANCY: "توجيه سريري للحمل: تم استبدال الـ HIIT بنشاط هوائي معتدل يسمح بالكلام (ACOG)، مع تجنب القفز والسبرنت والإجهاد الحراري.",
  SEVERE_OBESITY: "توجيه أمان للمفاصل: مع مؤشر كتلة جسم 35 أو أكثر يبدأ البرنامج بكارديو معتدل منخفض الصدمات لحماية الركبتين والكاحلين، ويُعاد تقييم الفترات عالية الشدة مع نزول الوزن.",
  NO_LOW_IMPACT_MACHINE: "توجيه أمان للمفاصل: الفترات عالية الشدة محتاجة دراجة أو جهاز تجديف لحماية الركبة والظهر، ومفيش جهاز متاح؛ الكارديو مشي سريع معتدل يسمح بالكلام.",
  LOW_IMPACT_HIIT: "توجيه أمان للمفاصل: الفترات عالية الشدة تُنفذ على دراجة ثابتة أو جهاز تجديف فقط (بدون جري أو سبرنت على المشاية) لإلغاء صدمة الارتطام على الركبة والكاحل والظهر.",
});

function resolveBmi(weightKg, heightCm) {
  const w = Number(weightKg);
  const h = Number(heightCm) / 100;
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
  return Math.round((w / (h * h)) * 10) / 10;
}

export function getPracticalCardioPrescription({
  type = CARDIO_TYPES.LISS_TALK_TEST,
  duration_minutes = 25,
  sessions_per_week = 3,
  equipment = CARDIO_EQUIPMENT.INCLINE_TREADMILL,
  medicalConditions = [],
  weight_kg = null,
  height_cm = null,
  age = null,
  neat_level = null,
  occupation = null,
  goal = 'fat_loss',
  // False for a client without cardio machines (bands, minimal equipment, home).
  machines_available = true
}) {
  const conds = (Array.isArray(medicalConditions) ? medicalConditions : [medicalConditions])
    .map(c => typeof c === 'string' ? c : String(c?.conditionCode || c?.code || c?.name || c?.area || ''));

  const hasAsthma = conds.some(c => RESPIRATORY_PATTERN.test(c));
  const hasCardiovascular = conds.some(c => CARDIOVASCULAR_PATTERN.test(c));
  const isPregnant = conds.some(c => PREGNANCY_PATTERN.test(c));
  const hasLowerLimbOrSpineIssue = conds.some(c => LOWER_LIMB_OR_SPINE_PATTERN.test(c));
  const bmi = resolveBmi(weight_kg, height_cm);

  let resolvedType = String(type).toUpperCase();
  let asthmaClinicalNote = null;
  let hiitBanReason = null;
  const requestedHiit = resolvedType === CARDIO_TYPES.HIIT_INTERVALS || resolvedType.includes('HIIT');

  // GINA Clinical Guideline: Restrict HIIT for asthma / respiratory conditions
  if (hasAsthma && requestedHiit) {
    resolvedType = CARDIO_TYPES.LISS_TALK_TEST;
    asthmaClinicalNote = ASTHMA_CARDIO_SAFETY_GUIDANCE_AR;
    hiitBanReason = 'RESPIRATORY';
  } else if (requestedHiit && (hasCardiovascular || isPregnant || (bmi !== null && bmi >= 35))) {
    // ACSM pre-participation screening: vigorous work needs medical clearance with cardiovascular
    // disease; ACOG: moderate aerobic work in pregnancy; BMI >= 35: start low-impact and moderate.
    resolvedType = CARDIO_TYPES.LISS_TALK_TEST;
    hiitBanReason = hasCardiovascular ? 'CARDIOVASCULAR' : isPregnant ? 'PREGNANCY' : 'SEVERE_OBESITY';
  }

  // Sprinting loads the knee, ankle and spine with several times bodyweight per stride; above BMI 30 or
  // with a lower-limb or spine issue, intervals move to a non-impact machine.
  const impactRestricted = hasLowerLimbOrSpineIssue || (bmi !== null && bmi >= 30);
  // Low-impact intervals need a bike or a rower; without one, the session is a moderate brisk walk.
  if (requestedHiit && impactRestricted && !machines_available && hiitBanReason === null) {
    resolvedType = CARDIO_TYPES.LISS_TALK_TEST;
    hiitBanReason = 'NO_LOW_IMPACT_MACHINE';
  }
  if (!machines_available && equipment === CARDIO_EQUIPMENT.INCLINE_TREADMILL) {
    equipment = CARDIO_EQUIPMENT.OUTDOOR_BRISK_WALK;
  }

  const clinicalGuardrails = {
    asthma_hiit_banned: Boolean(hasAsthma),
    hiit_banned: hiitBanReason !== null,
    hiit_ban_reason: hiitBanReason,
    impact_restricted: impactRestricted,
    bmi,
    preferred_modality: (hasAsthma || hiitBanReason !== null) ? 'LISS_TALK_TEST' : null,
  };

  const upperType = resolvedType;

  // Resolve Heart Rate Zones via the canonical Tanaka computation (P1-B8:
  // one zones engine; the old local 16-80 clamp is gone).
  const numericAge = Number(age);
  let heartRateTarget = null;
  if (Number.isFinite(numericAge) && numericAge > 0) {
    const { max_heart_rate_bpm: maxHr, min_bpm: z2Min, max_bpm: z2Max } = computeZone2Bpm(age);
    heartRateTarget = {
      max_heart_rate_bpm: maxHr,
      zone: 'ZONE_2',
      target_range_bpm: `${z2Min} - ${z2Max} BPM`,
      range_display: `${z2Min} - ${z2Max} نبضة/دقيقة`,
      min_bpm: z2Min,
      max_bpm: z2Max,
      missing_age: false,
      guidance_ar: `معدل نبضات القلب المستهدف أثناء جلسة الكارديو (Zone 2): بين ${z2Min} و ${z2Max} نبضة/دقيقة لحرق الدهون بكفاءة دون إجهاد عصبي.`
    };
  } else {
    heartRateTarget = {
      max_heart_rate_bpm: null,
      zone: 'ZONE_2',
      target_range_bpm: null,
      range_display: 'غير محدد (يتطلب تسجيل العمر)',
      min_bpm: null,
      max_bpm: null,
      missing_age: true,
      guidance_ar: 'يرجى تسجيل عمر المتدرب لحساب نطاق نبض القلب بدقة وفق معادلة Tanaka؛ يعتمد حالياً على اختبار التحدث (Talk Test).'
    };
  }

  // Resolve NEAT Step Targets
  const neatStepTarget = resolveNeatStepTarget({ neat_level, goal, occupation });

  if (upperType === CARDIO_TYPES.HIIT_INTERVALS || upperType.includes('HIIT')) {
    return {
      type: CARDIO_TYPES.HIIT_INTERVALS,
      protocol_title_ar: impactRestricted
        ? 'تدريب فترات عالي الكثافة على جهاز بدون صدمات (Low-Impact HIIT)'
        : 'تدريب فترات عالي الكثافة (HIIT Interval Protocol)',
      protocol_title_en: impactRestricted ? 'Low-Impact High-Intensity Interval Training' : 'High-Intensity Interval Training (HIIT)',
      duration_minutes: 15,
      sessions_per_week: Math.min(2, sessions_per_week),
      rpe_target: 'RPE 9 - 10 (فترات أقصى جهد)',
      talk_test_cue_ar: impactRestricted
        ? 'جهد هوائي حرج؛ لا يمكنك التحدث أثناء فترات التبديل السريع (30 ثانية أقصى مجهود تليها 90 ثانية تبديل هادئ بمقاومة خفيفة).'
        : 'جهد هوائي حرج؛ لا يمكنك التحدث أثناء فترات السبرنت (30 ثانية أقصى مجهود 100% تليها 90 ثانية مشي هادئ 40%).',
      execution_breakdown_ar: impactRestricted
        ? [
          'إحماء هادئ لمدة 3 دقائق على الدراجة.',
          '6 إلى 8 جولات: (30 ثانية تبديل بأقصى مجهود بمقاومة متوسطة + 90 ثانية تبديل هادئ لاستعادة النفس).',
          'تبريد واستشفاء لمدة دقيقتين.'
        ]
        : [
          'إحماء هادئ لمدة 3 دقائق.',
          '6 إلى 8 جولات: (30 ثانية سبرنت أقصى سرعة + 90 ثانية مشي لاستعادة النفس).',
          'تبريد واستشفاء لمدة دقيقتين.'
        ],
      fat_oxidation_rationale_ar: 'رفع معدل الاستهلاك الأكسجيني اللاحق للتمرين (EPOC) وتحفيز حرق الدهون في وقت قصير.',
      equipment_recommendation: impactRestricted ? CARDIO_EQUIPMENT.STATIONARY_BIKE : equipment,
      clinical_guidance_ar: impactRestricted ? HIIT_CLINICAL_GUIDANCE_AR.LOW_IMPACT_HIIT : null,
      clinical_guardrails: clinicalGuardrails,
      neat_target: neatStepTarget
    };
  }

  if (upperType === CARDIO_TYPES.RECOVERY_WALK || upperType.includes('WALK')) {
    return {
      type: CARDIO_TYPES.RECOVERY_WALK,
      protocol_title_ar: 'المشي الاستشفائي اليومي وحرق النشاط الحر (Daily NEAT)',
      protocol_title_en: 'Daily NEAT Recovery Walk',
      daily_steps_target: neatStepTarget.range_display || '8,000 إلى 10,000 خطوة يومياً',
      rpe_target: 'RPE 2 - 3 (نشاط حر خفيف)',
      talk_test_cue_ar: 'تنفس طبيعي تماماً مع قدرة على التحدث دون أي نهجان (مجهود هوائي خفيف جداً).',
      execution_breakdown_ar: [
        'توزيع الخطوات على مدار اليوم (مشي 15 دقيقة بعد الوجبات الرئيسية).',
        'استخدام السلالم بدلاً من المصعد وتفضيل المشي للمشاوير القريبة.'
      ],
      fat_oxidation_rationale_ar: 'حرق دهون صافي وتحسين حساسية الإنسولين دون إفراز هرمونات توتر أو إرهاق الجهاز العصبي.',
      equipment_recommendation: 'مشي حر في أي مكان',
      neat_target: neatStepTarget
    };
  }

  // Default LISS Talk-Test (Zone 2)
  return {
    type: CARDIO_TYPES.LISS_TALK_TEST,
    protocol_title_ar: 'كارديو منخفض الشدة باختبار التحدث (LISS - Talk Test Protocol)',
    protocol_title_en: 'Low-Intensity Steady-State (LISS / Zone 2)',
    duration_minutes: duration_minutes,
    sessions_per_week: sessions_per_week,
    rpe_target: 'RPE 5 - 6 (جهد هوائي معتدل مستقر)',
    talk_test_cue_ar: 'مجهود هوائي معتدل (Zone 2) يسمح لك بالتحدث بجمل كاملة دون نهجان حاد أو انقطاع النفس.',
    suggested_settings_ar: machines_available
      ? 'مشاية بميل Incline 8% إلى 12% على سرعة 4.0 إلى 5.0 كم/س، أو دراجة بمقاومة خفيفة.'
      : 'مشي سريع في الشارع أو النادي أو المول بخطوة تسرّع النفس وتسمح بالكلام، ولو فيه طلعة أو سلالم خفيفة تبقى أحسن.',
    // P1-B8: LISS warms up and cools down like HIIT already did.
    execution_breakdown_ar: [
      'إحماء هادئ لمدة 3 دقائق (مشي خفيف ثم زيادة تدريجية للسرعة).',
      `الحفاظ على سرعة ثابتة ومريحة لمدة ${duration_minutes} دقيقة متواصلة.`,
      'التأكد المستمر من القدرة على التحدث بجملة كاملة دون توقف لالتقاط النفس.',
      'تهدئة لمدة 3 دقائق (مشي هادئ حتى يهدأ النفس).'
    ],
    fat_oxidation_rationale_ar: 'أقصى كفاءة لأكسدة الدهون كوقود أساسي وتنشيط الميتوكوندريا دون أي تداخل مع استشفاء العضلات.',
    equipment_recommendation: equipment,
    clinical_guidance_ar: asthmaClinicalNote || (hiitBanReason ? HIIT_CLINICAL_GUIDANCE_AR[hiitBanReason] : null),
    clinical_guardrails: clinicalGuardrails,
    heart_rate_target: heartRateTarget,
    neat_target: neatStepTarget
  };
}

// ---------- Gulf + Egypt summer heat advisory ----------
// P1-B8: Egypt joins the advisory (Karim's clients are Egypt + Gulf; EG was
// excluded before, so Egyptian summer clients got no warning). Kept under the
// old getGulfHeatAdvisory name so existing callers keep working.
export const GULF_COUNTRY_CODES = Object.freeze(['SA', 'AE', 'KW', 'QA', 'BH', 'OM']);
export const HEAT_COUNTRY_CODES = Object.freeze([...GULF_COUNTRY_CODES, 'EG']);
const HEAT_TIME_ZONES = Object.freeze({ SA: 'Asia/Riyadh', AE: 'Asia/Dubai', KW: 'Asia/Kuwait', QA: 'Asia/Qatar', BH: 'Asia/Bahrain', OM: 'Asia/Muscat', EG: 'Africa/Cairo' });
// May to September: daytime shade temperatures in the Gulf routinely pass 40-45 C.
// Egypt runs hotter for longer, so its window extends through October.
const GULF_SUMMER_MONTHS = Object.freeze([5, 6, 7, 8, 9]);
const EGYPT_SUMMER_MONTHS = Object.freeze([5, 6, 7, 8, 9, 10]);
const DAYTIME_START_HOUR = 10;
const DAYTIME_END_HOUR = 17;

export const GULF_HEAT_ADVISORY_AR = 'تحذير حرارة الصيف في الخليج: ممنوع الكارديو في الهواء الطلق من 10 صباحاً حتى 5 مساءً. نفّذ الكارديو داخل الجيم أو المول (مشاية أو دراجة)، أو في الخارج قبل 7 صباحاً أو بعد المغرب بساعة، واشرب 500 مل ماء قبل الجلسة.';
export const EGYPT_HEAT_ADVISORY_AR = 'تحذير حرارة الصيف في مصر: ممنوع الكارديو في الهواء الطلق من 10 صباحاً حتى 5 مساءً. نفّذ الكارديو داخل الجيم أو المول (مشاية أو دراجة)، أو في الخارج قبل 7 صباحاً أو بعد المغرب بساعة، واشرب 500 مل ماء قبل الجلسة.';
const TIME_OF_DAY_GUIDANCE_AR = 'أفضل وقت للكارديو الخارجي: قبل 7 صباحاً أو بعد المغرب بساعة. ممنوع من 10 صباحاً حتى 5 مساءً.';

/**
 * Heat advisory for Gulf + Egypt clients in summer. Active for the whole summer
 * so outdoor cardio is never planned in the daytime window; blocking_now is
 * true while the local clock is inside that window. A caller-flagged heat_wave
 * activates the advisory outside the summer months too (heat waves do not
 * wait for the calendar); the caller, not this function, decides a heat wave
 * is happening, since this module has no weather feed.
 */
export function getGulfHeatAdvisory({ country_code, date = new Date(), heat_wave = false } = {}) {
  const country = String(country_code || '').toUpperCase();
  if (!HEAT_COUNTRY_CODES.includes(country)) return { active: false, country_code: country || null };
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: HEAT_TIME_ZONES[country], month: 'numeric', hour: 'numeric', hourCycle: 'h23' })
      .formatToParts(new Date(date))
      .map((p) => [p.type, p.value])
  );
  const month = Number(parts.month);
  const hour = Number(parts.hour);
  const summerMonths = country === 'EG' ? EGYPT_SUMMER_MONTHS : GULF_SUMMER_MONTHS;
  if (!heat_wave && !summerMonths.includes(month)) return { active: false, country_code: country };
  return {
    active: true,
    country_code: country,
    heat_wave: heat_wave === true,
    outdoor_blocked_window: { start_hour: DAYTIME_START_HOUR, end_hour: DAYTIME_END_HOUR },
    blocking_now: hour >= DAYTIME_START_HOUR && hour < DAYTIME_END_HOUR,
    message_ar: country === 'EG' ? EGYPT_HEAT_ADVISORY_AR : GULF_HEAT_ADVISORY_AR,
    time_of_day_guidance_ar: TIME_OF_DAY_GUIDANCE_AR,
  };
}

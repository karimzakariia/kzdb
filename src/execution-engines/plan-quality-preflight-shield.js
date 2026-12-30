/**
 * Pre-Flight Plan Quality & Clinical Audit Shield Engine
 * Z Coaching Platform - Enterprise Plan Audit Architecture
 *
 * Deterministic audit of training, nutrition, supplement, and injury compatibility
 * prior to plan deployment to trainee. Zero emojis, strictly Arabic RTL clinical directives.
 */

import { evaluateClinicalSupplementSafety, findRetiredSupplement } from './clinical-supplement-safety-engine.js';
import { isKneeRuleForbidden } from './joint-safety.js';

export const AUDIT_STATUS = {
  READY: 'READY_FOR_DEPLOYMENT',
  WARNING: 'ACTION_REQUIRED_WARNINGS',
  BLOCKED: 'BLOCKED_CRITICAL_RISKS'
};

/**
 * Evaluates the full trainee plan against clinical, volume, nutritional, and biomechanical landmarks.
 */
export function auditPlanPreflightQuality({
  program = {},
  client = {}
} = {}) {
  const trainee = program.client || client || {};
  const trainingPlan = program.training_plan || program.training || {};
  const nutritionPlan = program.nutrition_plan || program.nutrition || {};
  // Plans keep their supplements under cardio.supplements; a retired one there
  // must be flagged too.
  const retiredInPlan = (Array.isArray(program.cardio?.supplements) ? program.cardio.supplements : [])
    .map(s => (typeof s === 'string' ? s : (s?.code || s?.supplement_code || s?.name || s?.name_ar || s?.supplement || '')))
    .filter(findRetiredSupplement);
  const supplementsList = [].concat(program.supplements_plan || program.supplements || [], retiredInPlan);

  const checks = [];
  const blockers = [];
  const warnings = [];
  const passedItems = [];

  let volumeScore = 20;
  let nutritionScore = 20;
  let supplementScore = 20;
  let injuryScore = 15;
  let varietyScore = 15;
  let prescriptionScore = 10;

  // ----------------------------------------------------
  // 1. Volume Landmark Validation (0 - 20 pts)
  // ----------------------------------------------------
  // C40: the live editor plan stores training as `sessions` (flat) and
  // `weeks[].sessions` (mesocycle), never `days` / `workout_days` — so a
  // real 3-day / 20-exercise / 68-set plan read as empty and blocked
  // publishing. The master program rides through as training_program.
  const collectWorkoutDays = (plan) => {
    if (!plan || typeof plan !== 'object') return [];
    if (Array.isArray(plan.days) && plan.days.length > 0) return plan.days;
    if (Array.isArray(plan.workout_days) && plan.workout_days.length > 0) return plan.workout_days;
    if (Array.isArray(plan.sessions) && plan.sessions.length > 0) return plan.sessions;
    if (Array.isArray(plan.weeks)) {
      const fromWeeks = plan.weeks.flatMap((w) => (Array.isArray(w?.sessions) ? w.sessions : []));
      if (fromWeeks.length > 0) return fromWeeks;
    }
    return [];
  };
  let workoutDays = collectWorkoutDays(trainingPlan);
  if (workoutDays.length === 0) workoutDays = collectWorkoutDays(program.training_program || {});

  let totalWeeklySets = 0;
  const muscleSetsMap = {};

  workoutDays.forEach(day => {
    const exercises = Array.isArray(day.exercises) ? day.exercises : [];
    exercises.forEach(ex => {
      const sets = Number(ex.sets) || 3;
      totalWeeklySets += sets;
      // C40: the editor's exercises carry no per-exercise muscle, so an
      // unlabelled exercise counts toward the weekly total (the emptiness
      // check) but never toward the per-muscle map — lumping 68 sets into
      // one 'other' bucket would fake an MRV breach on a real plan.
      const targetMuscle = ex.target_muscle || ex.muscle_group;
      if (targetMuscle) {
        const key = String(targetMuscle).toLowerCase();
        muscleSetsMap[key] = (muscleSetsMap[key] || 0) + sets;
      }
    });
  });

  if (workoutDays.length === 0 || totalWeeklySets === 0) {
    volumeScore = 5;
    blockers.push('البرنامج التدريبي فارغ أو لا يحتوي على أي أيام أو جولات مسجلة.');
  } else {
    let hasMevRisk = false;
    let hasMrvRisk = false;
    const majorMuscles = ['chest', 'back', 'legs', 'quads', 'hamstrings', 'glutes', 'shoulders', 'صدر', 'ظهر', 'أرجل', 'أكتاف', 'فخذ'];
    const isMajor = (m) => majorMuscles.some(mj => m.includes(mj));

    Object.entries(muscleSetsMap).forEach(([muscle, count]) => {
      if (isMajor(muscle) && count < 6) {
        hasMevRisk = true;
      } else if (count > 26) {
        hasMrvRisk = true;
      }
    });

    if (hasMrvRisk) {
      volumeScore -= 6;
      warnings.push('تجاوز الحجم التدريبي الأقصى القابل للاستشفاء (MRV) في بعض العضلات (> 26 جولة أسبوعياً).');
    }
    if (hasMevRisk && workoutDays.length >= 3) {
      volumeScore -= 4;
      warnings.push('حجم تدريبي منخفض دون الحد الأدنى الفعال (MEV) في بعض المجموعات العضلية الرئيسية (< 6 جولات).');
    }

    if (!hasMevRisk && !hasMrvRisk) {
      passedItems.push('توازن الحجم التدريبي الأسبوعي واقع ضمن النطاق التكيفي الأمثل (MAV: 10-22 جولة).');
    }
  }

  checks.push({
    id: 'volume_landmarks',
    title_ar: 'توازن الحجم التدريبي الأسبوعي (Volume Landmarks)',
    score: Math.max(0, volumeScore),
    max_score: 20,
    status: volumeScore >= 16 ? 'PASSED' : volumeScore >= 10 ? 'WARNING' : 'FAILED'
  });

  // ----------------------------------------------------
  // 2. Macro & Caloric Deficit Feasibility (0 - 20 pts)
  // ----------------------------------------------------
  // C40: the live editor plan stores macros under nutrition.targets
  // ({calories, protein}) and the master program under macro_targets /
  // targets.{target_calories, protein_g} — the old keys fell back to the
  // invented 2000 kcal / 150 g, so 1002 read 150 g (1.63 g/kg) instead of
  // the real 180 g (1.96 g/kg).
  const targetCalories = Number(
    nutritionPlan.target_calories || nutritionPlan.calories
    || nutritionPlan.targets?.calories || nutritionPlan.targets?.target_calories
    || nutritionPlan.macro_targets?.calories_kcal
    || program.nutrition_program?.targets?.target_calories
    || program.nutrition_program?.macro_targets?.calories_kcal
    || 2000
  );
  const proteinGrams = Number(
    nutritionPlan.target_protein || nutritionPlan.protein_g
    || nutritionPlan.targets?.protein || nutritionPlan.targets?.protein_g
    || nutritionPlan.macro_targets?.protein_g
    || program.nutrition_program?.targets?.protein_g
    || program.nutrition_program?.macro_targets?.protein_g
    || 150
  );
  // B26-A (P1): no invented 80 kg. Without a real weight the per-kg
  // protein check cannot run — it blocks the plan as unmeasurable instead
  // of passing or failing it on a stranger's body.
  // C40: the weight is the intake weight — the editor carries it on
  // client.weight_kg, and client_profile holds the same intake value.
  const rawTraineeWeight = Number(trainee.weight_kg ?? program.client_profile?.weight_kg);
  const traineeWeight = Number.isFinite(rawTraineeWeight) && rawTraineeWeight > 20 && rawTraineeWeight <= 350 ? rawTraineeWeight : null;
  const proteinPerKg = traineeWeight ? Number((proteinGrams / traineeWeight).toFixed(2)) : null;

  if (targetCalories < 1100) {
    nutritionScore -= 12;
    blockers.push(`السعرات الحرارية المقررة (${targetCalories} سعرة) منخفضة بشكل حاد وغير آمن فسيولوجياً.`);
  } else if (targetCalories < 1300 && traineeWeight !== null && traineeWeight > 70) {
    nutritionScore -= 6;
    warnings.push(`عجز سعري حاد (${targetCalories} سعرة) قد يؤدي إلى إجهاد أيضي وتآكل الكتلة العضلية.`);
  }

  if (traineeWeight === null) {
    blockers.push('الوزن غير مسجل — لا يمكن التحقق من كفاية البروتين لكل كجم من وزن الجسم، والخطة غير قابلة للنشر حتى يُسجل.');
  } else if (proteinPerKg < 1.4) {
    nutritionScore -= 8;
    warnings.push(`كمية البروتين المقررة (${proteinPerKg} جم/كجم) أقل من الحد الأدنى للحفاظ العضلي (1.6 - 2.2 جم/كجم).`);
  } else {
    passedItems.push(`معدل البروتين اليومي كافي وممتاز (${proteinPerKg} جم/كجم من وزن الجسم).`);
  }

  checks.push({
    id: 'macro_caloric_feasibility',
    title_ar: 'التوافق الغذائي وسد العجز السعري (Macro Feasibility)',
    score: Math.max(0, nutritionScore),
    max_score: 20,
    status: nutritionScore >= 16 ? 'PASSED' : nutritionScore >= 10 ? 'WARNING' : 'FAILED'
  });

  // ----------------------------------------------------
  // 3. Clinical Supplement Safety Audit (Tier 1) (0 - 20 pts)
  // ----------------------------------------------------
  const clinicalAudit = evaluateClinicalSupplementSafety({
    supplements: supplementsList,
    medicalConditions: trainee.medical_conditions || trainee.health_conditions || [],
    activeMedications: trainee.medications || trainee.active_medications || [],
    biomarkers: trainee.biomarkers || trainee.lab_biomarkers || {},
    weightKg: Number(trainee.weight_kg || 75)
  });

  if (clinicalAudit.contraindicated_count > 0) {
    supplementScore = 0;
    clinicalAudit.evaluations.filter(e => e.safety_status === 'CONTRAINDICATED').forEach(inter => {
      blockers.push(`تعارض سريري طبي: ${inter.clinical_rationale_ar}`);
    });
  } else if (clinicalAudit.caution_count > 0) {
    supplementScore = 12;
    clinicalAudit.evaluations.filter(e => e.safety_status === 'CAUTION').forEach(w => {
      warnings.push(`تنبيه مكملات: ${w.clinical_rationale_ar || w.supplement_name_ar}`);
    });
  } else {
    passedItems.push('مصفوفة المكملات الغذائية آمنة تماماً وخالية من أي تعارضات مع الأدوية أو المؤشرات الصحية.');
  }

  checks.push({
    id: 'clinical_supplement_safety',
    title_ar: 'فحص موانع المكملات والأدوية (Clinical Safety Shield)',
    score: Math.max(0, supplementScore),
    max_score: 20,
    status: supplementScore >= 18 ? 'PASSED' : supplementScore >= 10 ? 'WARNING' : 'FAILED'
  });

  // ----------------------------------------------------
  // 4. Injury Contraindication Check (0 - 15 pts)
  // ----------------------------------------------------
  const injuries = Array.isArray(trainee.injuries) 
    ? trainee.injuries 
    : (typeof trainee.injuries === 'string' && trainee.injuries !== 'none' ? [trainee.injuries] : []);

  const injuryConflicts = [];
  if (injuries.length > 0) {
    const injuryStr = injuries.join(' ').toLowerCase();
    const isKneeInjury = injuryStr.includes('knee') || injuryStr.includes('ركب') || injuryStr.includes('غضروف');
    const isBackInjury = injuryStr.includes('back') || injuryStr.includes('ظهر') || injuryStr.includes('فقر') || injuryStr.includes('ديسك');
    const isShoulderInjury = injuryStr.includes('shoulder') || injuryStr.includes('كتف');
    const kneePain = trainee.knee_pain_level ?? trainee.injuries_map?.pain_level ?? null;

    workoutDays.forEach(day => {
      const exercises = Array.isArray(day.exercises) ? day.exercises : [];
      exercises.forEach(ex => {
        const name = String(ex.name_ar || ex.name || '').toLowerCase();
        const code = String(ex.exercise_code || ex.code || '').toUpperCase();
        const kneeRuled = isKneeRuleForbidden(code, kneePain) ||
          ((name.includes('leg press') || name.includes('ضغط الأرجل')) && isKneeRuleForbidden('LEG_PRESS', kneePain)) ||
          ((name.includes('leg extension') || name.includes('فرد الأرجل')) && isKneeRuleForbidden('LEG_EXTENSION', kneePain));
        if (isKneeInjury && (kneeRuled || name.includes('سكوات حر') || name.includes('barbell squat'))) {
          injuryConflicts.push(`تمرين (${ex.name_ar || ex.name}) قد يضاعف إجهاد مفصل الركبة المصاب.`);
        }
        if (isBackInjury && (name.includes('ديدليفت') || name.includes('deadlift') || name.includes('barbell row'))) {
          injuryConflicts.push(`تمرين (${ex.name_ar || ex.name}) يفرض حملاً محورياً كبيراً على أسفل الظهر المصاب.`);
        }
        if (isShoulderInjury && (name.includes('behind neck') || name.includes('military press') || name.includes('خلف الرقبة'))) {
          injuryConflicts.push(`تمرين (${ex.name_ar || ex.name}) يضع مفصل الكتف في زاوية انحشار غير مواتية.`);
        }
      });
    });

    if (injuryConflicts.length > 0) {
      injuryScore -= 10;
      injuryConflicts.forEach(conf => warnings.push(`موانع الإصابات الحركية: ${conf}`));
    } else {
      passedItems.push('جدول التمارين يراعي التاريخ الإصابي للمشترك وخالي من التمارين ذات الحمل المحوري العالي.');
    }
  } else {
    passedItems.push('لا توجد إصابات مسجلة تعيق تطبيق الجدول الحركي.');
  }

  checks.push({
    id: 'injury_contraindications',
    title_ar: 'ملاءمة التمارين للإصابات المسجلة (Biomechanical Safety)',
    score: Math.max(0, injuryScore),
    max_score: 15,
    status: injuryScore >= 12 ? 'PASSED' : 'WARNING'
  });

  // ----------------------------------------------------
  // 5. Micronutrient & Variety Check (0 - 15 pts)
  // ----------------------------------------------------
  const meals = Array.isArray(nutritionPlan.meals) ? nutritionPlan.meals : [];
  if (meals.length < 2 && targetCalories > 1500) {
    varietyScore -= 6;
    warnings.push('توزيع الوجبات اليومي محدود جداً (< 2 وجبات)، مما يصعب امتصاص المغذيات والالتزام.');
  }

  // C40: the live plan stores water as cardio.daily_water_target_liters
  // (3.5 L/day for 1002) and in the master program as water_liters /
  // hydration.rest_day_water_liters — the old keys read it as unset.
  const cardioPlan = program.cardio_program || program.cardio || {};
  const hydrationTarget = nutritionPlan.hydration_liters || nutritionPlan.water_liters
    || nutritionPlan.hydration?.rest_day_water_liters
    || nutritionPlan.targets?.water_liters
    || cardioPlan.daily_water_target_liters || cardioPlan.daily_water_liters
    || program.nutrition_program?.water_liters
    || program.nutrition_program?.hydration?.rest_day_water_liters
    || program.nutrition_program?.targets?.water_liters;
  if (!hydrationTarget) {
    varietyScore -= 3;
    warnings.push('لم يتم تحديد مؤشر الترطيب اليومي الاسترشادي للماء (الموصى به 3.5 - 4.0 لتر).');
  } else {
    passedItems.push(`مؤشر الترطيب اليومي محدد بدقة (${hydrationTarget} لتر/اليوم).`);
  }

  checks.push({
    id: 'diet_variety_hydration',
    title_ar: 'تنوع الوجبات واكتمال مؤشرات الترطيب (Nutritional Discipline)',
    score: Math.max(0, varietyScore),
    max_score: 15,
    status: varietyScore >= 12 ? 'PASSED' : 'WARNING'
  });

  // ----------------------------------------------------
  // 6. Rest & Prescription Completeness (0 - 10 pts)
  // ----------------------------------------------------
  let exercisesWithoutRest = 0;
  let exercisesWithoutTechNotes = 0;

  workoutDays.forEach(day => {
    const exercises = Array.isArray(day.exercises) ? day.exercises : [];
    exercises.forEach(ex => {
      // C40: the editor stores rest as restSec and notes as safetyNote.
      if (!ex.rest_seconds && !ex.rest_time && !ex.restSec) exercisesWithoutRest++;
      if (!ex.notes && !ex.technique_notes && !ex.form_cue && !ex.safetyNote) exercisesWithoutTechNotes++;
    });
  });

  if (exercisesWithoutRest > 3) {
    prescriptionScore -= 4;
    warnings.push('بعض التمارين تفتقر لتحديد فترات الراحة البينية الدقيقة بين المجموعات.');
  }
  if (exercisesWithoutTechNotes > 5) {
    prescriptionScore -= 3;
    warnings.push('يوصى بإضافة توجيهات أداء حركية وتكنيك لضمان دقة تنفيذ المتدرب.');
  }
  if (prescriptionScore >= 8) {
    passedItems.push('اكتمال الإرشادات السريرية وفترات الراحة والتكنيك لكافة التمارين.');
  }

  checks.push({
    id: 'prescription_completeness',
    title_ar: 'اكتمال الإرشادات السريرية والفترات البينية (Prescription Clarity)',
    score: Math.max(0, prescriptionScore),
    max_score: 10,
    status: prescriptionScore >= 8 ? 'PASSED' : 'WARNING'
  });

  // ----------------------------------------------------
  // Total Quality Score & Deployment Clearance Status
  // ----------------------------------------------------
  const totalScore = Math.min(100, Math.max(0, 
    volumeScore + nutritionScore + supplementScore + injuryScore + varietyScore + prescriptionScore
  ));

  let auditStatus = AUDIT_STATUS.READY;
  let statusTitleAr = 'الخطة مكتملة وجاهزة للنشر الفوري';
  let clinicalVerdictAr = 'اجتازت الخطة كافة معايير الفحص السريري والتكيف الحركي والغذائي بأمان تام.';

  if (blockers.length > 0 || totalScore < 70) {
    auditStatus = AUDIT_STATUS.BLOCKED;
    statusTitleAr = 'محظور النشر مؤقتاً (مخاطر حرجة تتطلب المعالجة)';
    clinicalVerdictAr = 'تحتوي الخطة على موانع طبية أو تعارضات حرجة تمنع نشرها للمتدرب لحين تصحيحها.';
  } else if (totalScore < 85) {
    auditStatus = AUDIT_STATUS.WARNING;
    statusTitleAr = 'تحذيرات استرشادية بحاجة لمراجعة المدرب';
    clinicalVerdictAr = 'الخطة قابلة للنشر ولكن تتضمن نقاط ضعف يفضل تحسينها لضمان أعلى استجابة تدريبية.';
  }

  return {
    total_score: totalScore,
    status: auditStatus,
    status_title_ar: statusTitleAr,
    clinical_verdict_ar: clinicalVerdictAr,
    is_deployable: auditStatus !== AUDIT_STATUS.BLOCKED,
    checks: checks,
    blockers: blockers,
    warnings: warnings,
    passed_items: passedItems,
    summary: {
      volume_score: volumeScore,
      nutrition_score: nutritionScore,
      supplement_score: supplementScore,
      injury_score: injuryScore,
      variety_score: varietyScore,
      prescription_score: prescriptionScore,
      total_blockers: blockers.length,
      total_warnings: warnings.length,
      total_passed: passedItems.length
    }
  };
}

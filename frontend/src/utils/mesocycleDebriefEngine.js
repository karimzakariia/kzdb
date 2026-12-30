/**
 * Mesocycle Clinical Debrief Report Engine
 * Z Coaching Platform - Mesocycle Analytics Architecture
 *
 * Deterministic engine for compiling end-of-mesocycle clinical performance reports,
 * tracking biometric deltas, progressive overload milestones, recovery dynamics,
 * and prescribing next mesocycle directives.
 * Zero emojis, strictly Arabic RTL clinical directives.
 */

export function generateMesocycleDebriefReport({
  client = {},
  checkins = [],
  mesocycleNumber = 1,
  startDate = null,
  endDate = null
} = {}) {
  const history = Array.isArray(checkins) ? [...checkins] : [];
  // Sort checkins chronologically by date
  history.sort((a, b) => new Date(a.date || a.createdAt || a.created_at || 0) - new Date(b.date || b.createdAt || b.created_at || 0));

  const clientName = client.full_name || client.name || 'المشترك';
  const clientCode = client.client_code || client.code || '1';
  // The report is shown to the client: a figure with no reading behind it is null, never assumed.
  const goalLabel = client.goal_label
    || (client.primary_goal === 'fat_loss' ? 'خسارة دهون وتنشيف' : client.primary_goal ? 'بناء عضلي وتطوير القوة' : 'غير محدد');
  const packageName = client.package_name || (String(client.package || '').includes('MAX') ? 'باقة MAX' : 'باقة ELITE');

  const totalWeeks = Math.max(1, history.length);
  const number = (value) => (value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null);
  const readings = (pick) => history.map((ch) => number(pick(ch))).filter((v) => v !== null);
  const average = (values) => (values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null);
  const round = (value, digits = 0) => (value === null ? null : Number(value.toFixed(digits)));
  const diff = (end, start) => (end === null || start === null ? null : Number((end - start).toFixed(1)));

  // 1. Biometric Trajectory & Net Changes
  const weights = readings((ch) => ch.weight_kg || null);
  const initialWeight = weights[0] ?? number(client.initial_weight);
  const currentWeight = weights.length ? weights[weights.length - 1] : number(client.weight_kg);
  const netWeightChangeKg = diff(currentWeight, initialWeight);
  const weightChangePct = netWeightChangeKg === null ? null : round((netWeightChangeKg / initialWeight) * 100, 1);
  const weeklyLossRateKg = netWeightChangeKg === null ? null : round(Math.abs(netWeightChangeKg) / totalWeeks, 2);

  const waists = readings((ch) => ch.waist_circumference_cm || null);
  const startWaist = waists[0] ?? number(client.initial_waist_cm);
  const endWaist = waists.length ? waists[waists.length - 1] : number(client.waist_circumference_cm);
  const netWaistChangeCm = diff(endWaist, startWaist);

  // 2. Adherence & Compliance Aggregates
  const diet = average(readings((ch) => ch.diet_adherence_percentage ?? ch.nutrition_adherence_percent));
  const workout = average(readings((ch) => ch.workout_adherence_percentage ?? ch.workout_adherence_percent));
  const avgDietAdherence = round(diet);
  const avgWorkoutAdherence = round(workout);
  const combined = average([avgDietAdherence, avgWorkoutAdherence].filter((v) => v !== null));
  const combinedAdherence = round(combined);

  let adherenceGrade = null;
  if (combinedAdherence !== null) {
    if (combinedAdherence >= 92) adherenceGrade = 'A+';
    else if (combinedAdherence >= 85) adherenceGrade = 'A';
    else if (combinedAdherence >= 75) adherenceGrade = 'B';
    else adherenceGrade = 'C';
  }

  // 3. Biofeedback & Fatigue Accumulation
  const avgSleep = round(average(readings((ch) => ch.sleep_quality ?? ch.biofeedback?.sleep)), 1);
  const avgEnergy = round(average(readings((ch) => ch.energy_level ?? ch.biofeedback?.energy)), 1);
  const avgStress = round(average(readings((ch) => ch.stress_level ?? ch.biofeedback?.stress_level)), 1);
  const poorSleep = (limit) => avgSleep !== null && avgSleep < limit;
  const highStress = (limit) => avgStress !== null && avgStress >= limit;

  let fatigueLevel = avgSleep === null && avgStress === null && totalWeeks < 6 ? null : 'LOW';
  let deloadRecommended = false;

  if (poorSleep(3.0) || highStress(4.0) || totalWeeks >= 6) {
    fatigueLevel = 'HIGH';
    deloadRecommended = true;
  } else if (poorSleep(3.8) || highStress(3.2) || (totalWeeks >= 5 && highStress(3.0))) {
    fatigueLevel = 'MODERATE';
    deloadRecommended = (totalWeeks >= 5);
  }

  // 4. Strength milestones: nothing here reads the client's logged loads, so none are claimed.
  const strengthMilestones = [];

  // 5. Next Mesocycle Clinical Prescription Directives
  const nextDirectivesAr = [];
  if (deloadRecommended) {
    nextDirectivesAr.push('تطبيق أسبوع خفض أحمال (Deload Week) نشط بتخفيض الحجم التدريبي بنسبة 40% وتثبيت الشدة لتفريغ الإجهاد العصبي التراكمي.');
  } else {
    nextDirectivesAr.push('بدء الميزوسايكل الجديد فوراً مع تصعيد أوزان البداية بنسبة 2.5% إلى 5% بناءً على إنجازات الأحمال السابقة.');
  }

  if (netWeightChangeKg !== null && netWeightChangeKg <= -3.0) {
    nextDirectivesAr.push('رفع استراتيجي للسعرات (Refeed / Diet Break) بمقدار 150-200 سعرة حرارية من الكربوهيدرات لحماية معدل الأيض الأساسي.');
  } else if (netWeightChangeKg > 0 && goalLabel.includes('تنشيف')) {
    nextDirectivesAr.push('إعادة ضبط العجز السعري بمقدار 200 سعرة إضافية وزيادة النشاط اليومي الحر (NEAT) بمقدار 1,500 خطوة يومياً.');
  } else {
    nextDirectivesAr.push('الاستمرار على المخطط السعري الحالي مع تركيز التوزيع الكربوهيدراتي حول نافذة التمرين.');
  }

  nextDirectivesAr.push('التركيز على نقاط الضعف الحركية، وتثبيت التكنيك، والمحافظة على الترطيب اليومي بين 3.5 و 4.0 لتر.');

  return {
    client_name: clientName,
    client_code: clientCode,
    goal_label: goalLabel,
    package_name: packageName,
    mesocycle_number: mesocycleNumber,
    total_weeks: totalWeeks,
    start_date: startDate || 'الأسبوع الأول',
    end_date: endDate || 'الأسبوع الحالي',
    biometrics: {
      initial_weight_kg: initialWeight,
      current_weight_kg: currentWeight,
      net_change_kg: netWeightChangeKg,
      change_percentage: weightChangePct,
      weekly_rate_kg: weeklyLossRateKg,
      start_waist_cm: startWaist,
      end_waist_cm: endWaist,
      net_waist_change_cm: netWaistChangeCm
    },
    adherence: {
      diet_adherence_pct: avgDietAdherence,
      workout_adherence_pct: avgWorkoutAdherence,
      combined_adherence_pct: combinedAdherence,
      grade: adherenceGrade
    },
    biofeedback: {
      avg_sleep_score: avgSleep,
      avg_energy_score: avgEnergy,
      avg_stress_score: avgStress,
      fatigue_level: fatigueLevel,
      deload_recommended: deloadRecommended
    },
    strength_milestones: strengthMilestones,
    next_mesocycle_directives: nextDirectivesAr,
    executive_verdict_ar: [
      `أتم المتدرب ${clientName} الميزوسايكل رقم ${mesocycleNumber}`,
      combinedAdherence === null ? '' : ` بمتوسط التزام ${combinedAdherence}% (${adherenceGrade})`,
      netWeightChangeKg === null ? '' : `، وتغير الوزن ${netWeightChangeKg > 0 ? `+${netWeightChangeKg}` : netWeightChangeKg} كجم`,
      '.'
    ].join('')
  };
}

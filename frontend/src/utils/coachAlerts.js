/**
 * Every note the plan engine leaves for the coach, in one list: why the goal was changed or
 * suggested, the diabetic carbohydrate ceiling, a high fat share, and meal items that need a look
 * (a portion the safe swaps could not split, an item flagged unsafe, a high glycemic item with no
 * alternative). The coach editor shows them above the nutrition plan.
 */
export function collectCoachAlerts(programData = {}) {
  const nutrition = programData.nutrition_program || programData.nutrition || {};
  const targets = nutrition.targets || {};
  const guardrails = programData.clinical_guardrails || targets.clinical_guardrails || nutrition.clinical_guardrails || {};
  const alerts = [];
  if (targets.goal_redirect?.reason_ar) alerts.push(targets.goal_redirect.reason_ar);
  if (guardrails.diabetic_carb_cap_note_ar) alerts.push(guardrails.diabetic_carb_cap_note_ar);
  if (guardrails.coach_review_high_fat_ar) alerts.push(guardrails.coach_review_high_fat_ar);
  if (guardrails.energy_balance_note_ar) alerts.push(guardrails.energy_balance_note_ar);
  if (guardrails.heart_diet_note_ar) alerts.push(guardrails.heart_diet_note_ar);
  // B11-3 (HO-5): the four condition guidances, same surface as the heart
  // note — the coach editor shows this list above the nutrition plan.
  if (guardrails.cholesterol_guidance_ar) alerts.push(guardrails.cholesterol_guidance_ar);
  if (guardrails.epilepsy_guidance_ar) alerts.push(guardrails.epilepsy_guidance_ar);
  if (guardrails.osteoporosis_guidance_ar) alerts.push(guardrails.osteoporosis_guidance_ar);
  if (guardrails.depression_anxiety_guidance_ar) alerts.push(guardrails.depression_anxiety_guidance_ar);
  // B23 clinical group: the five new condition guidances, same surface.
  if (guardrails.arthritis_guidance_ar) alerts.push(guardrails.arthritis_guidance_ar);
  if (guardrails.celiac_guidance_ar) alerts.push(guardrails.celiac_guidance_ar);
  if (guardrails.insulin_pump_guidance_ar) alerts.push(guardrails.insulin_pump_guidance_ar);
  if (guardrails.t1_athlete_guidance_ar) alerts.push(guardrails.t1_athlete_guidance_ar);
  if (guardrails.bariatric_guidance_ar) alerts.push(guardrails.bariatric_guidance_ar);
  // B37-3: PCOS / insulin resistance — the guidance exists whenever the
  // condition is present, cap applied or not. It is searched in every
  // guardrails location the plan shapes use (the draft shape keeps it
  // under nutrition_program.targets), and an old saved plan without the
  // guidance still surfaces its applied-cap note.
  const pcosGuardrails = [
    programData.nutrition_program?.targets?.clinical_guardrails,
    programData.nutrition?.targets?.clinical_guardrails,
    guardrails,
    programData.nutrition_program?.clinical_guardrails,
    programData.nutrition?.clinical_guardrails,
  ].find((g) => g && (g.pcos_guidance_ar || g.pcos_carb_cap_note_ar));
  if (pcosGuardrails?.pcos_guidance_ar) alerts.push(pcosGuardrails.pcos_guidance_ar);
  else if (pcosGuardrails?.pcos_carb_cap_note_ar) alerts.push(pcosGuardrails.pcos_carb_cap_note_ar);
  if (guardrails.young_trainee_note_ar) alerts.push(guardrails.young_trainee_note_ar);
  // B37-2: fasting overridden by IBS/PCOS — the window stays saved as
  // timing info, and the conflict is the coach's to review.
  const fastingConflict = targets.fasting_conflict || guardrails.fasting_conflict;
  if (fastingConflict?.reason_ar) alerts.push(fastingConflict.reason_ar);
  if (targets.meal_count_note_ar) alerts.push(targets.meal_count_note_ar);
  if (targets.plate_capacity_note_ar) alerts.push(targets.plate_capacity_note_ar);
  const meals = Array.isArray(nutrition.culinary_meals) ? nutrition.culinary_meals : [];
  meals.forEach((meal, index) => {
    for (const item of meal?.items || []) {
      const name = item.name_ar || item.food_code;
      for (const note of [item.portion_warning_ar, item.portion_note_ar, item.clinical_warning_ar, item.glycemic_warning_ar]) {
        if (note) alerts.push(`الوجبة ${index + 1} - ${name}: ${note}`);
      }
    }
  });
  // B37-4: the steps-upgrade review flag stamped at the new cycle,
  // showing for the cycle's first week only.
  const stepsReviewAnchorMs = Math.max(
    Date.parse(programData.cardio_steps_review?.flagged_at || '') || 0,
    Date.parse(programData.cycle_started_at || '') || 0,
  );
  const stepsReviewDue = programData.cardio_steps_review?.due === true
    && !(stepsReviewAnchorMs > 0 && Date.now() - stepsReviewAnchorMs > 7 * 24 * 60 * 60 * 1000);
  if (stepsReviewDue) {
    alerts.push(programData.cardio_steps_review.message_ar || 'راجع ترقية الكارديو: العميل على خطوات فقط، والترقية لجلسات رسمية قرارك اليدوي.');
  }
  // B23-13: a corrected intake — each changed field and the headline
  // target move, from the DRAFT row's program_data.correction_flags
  // (Q4: the flag lives on the DRAFT row, surfaced here in the CoachEditor).
  const correctionFlags = programData.correction_flags;
  if (correctionFlags && Array.isArray(correctionFlags.changes)) {
    for (const change of correctionFlags.changes) {
      if (change?.message_ar) alerts.push(change.message_ar);
    }
    if (correctionFlags.headline_ar) alerts.push(correctionFlags.headline_ar);
  }
  return [...new Set(alerts)];
}

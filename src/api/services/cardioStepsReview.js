/**
 * B37-4: steps-only cardio — the coach's manual upgrade decision.
 *
 * Karim's decisions (batch 37, item 4): a steps-only client is upgraded
 * to formal cardio sessions ONLY by the coach, never automatically by a
 * check-in adaptation or a new cycle (both already keep the plan
 * session-free; the step target alone rises on a plateau). What the
 * system adds is the reminder: a «راجع ترقية الكارديو» flag for the
 * coach at the start of each new cycle or every 4 weeks — never weekly,
 * and never for a client who already has formal sessions. When the
 * coach does add (or remove) sessions in the editor, the manual count
 * syncs into the official plan (prescription + weekly schedule +
 * strategy) so the client app and the client-list summary agree with
 * the editor. The weekly check-in's actual average daily steps answer
 * is optional and is parsed here so absence stays absence.
 */

export const CARDIO_STEPS_REVIEW_LABEL_AR = "راجع ترقية الكارديو";
export const CARDIO_STEPS_REVIEW_INTERVAL_WEEKS = 4;
// The stamped new-cycle flag shows for the cycle's first week only: a
// coach who reviewed it and decided to keep steps is not nagged forever;
// it returns at the next cycle or the next 4-week check-in.
export const CARDIO_STEPS_REVIEW_WINDOW_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

const STEPS_STRATEGIES = new Set(["STEPS_ONLY", "NO_ADDITIONAL_CARDIO"]);
const MAX_MANUAL_SESSIONS = 7;

/** The official formal-session count: prescription first, then the weekly schedule. */
export function officialCardioSessions(programData) {
  const prescription = programData?.cardio_program?.prescription;
  const recommended = Number(prescription?.recommended_sessions);
  if (Number.isFinite(recommended) && recommended > 0) return Math.round(recommended);
  const prescriptionSessions = Array.isArray(prescription?.sessions) ? prescription.sessions.length : 0;
  if (prescriptionSessions > 0) return prescriptionSessions;
  const scheduleSessions = programData?.cardio_program?.weekly_schedule?.sessions;
  if (Array.isArray(scheduleSessions) && scheduleSessions.length > 0) return scheduleSessions.length;
  return 0;
}

/**
 * A steps client: no formal sessions in the official plan, and the plan's
 * strategy is a steps/no-additional-cardio one (a legacy plan with a step
 * target and no sessions counts too). A client with sessions is never one.
 */
export function isStepsOnlyProgram(programData) {
  if (!programData || typeof programData !== "object") return false;
  if (officialCardioSessions(programData) > 0) return false;
  const strategy = programData.cardio_program?.plan_specification?.strategy
    || programData.cardio_program?.prescription?.strategy
    || programData.cardio?.strategy
    || null;
  if (strategy) return STEPS_STRATEGIES.has(strategy);
  const stepTarget = Number(programData.cardio_program?.prescription?.daily_step_target);
  return Number.isFinite(stepTarget) && stepTarget > 0;
}

/**
 * The upgrade-review flag when it is due, else null. Due at the start of
 * a new cycle, or on every 4th check-in week — a weekly flag would train
 * the coach to ignore it, and a session client needs no upgrade review.
 */
export function resolveCardioStepsReview({ programData, weekNumber = null, isNewCycle = false, now = new Date() } = {}) {
  if (!isStepsOnlyProgram(programData)) return null;
  const week = Number(weekNumber);
  const fourWeeksDue = Number.isInteger(week) && week > 0 && week % CARDIO_STEPS_REVIEW_INTERVAL_WEEKS === 0;
  if (!isNewCycle && !fourWeeksDue) return null;
  // No duplicate: the stamped new-cycle flag is already showing.
  if (!isNewCycle && resolveStoredCardioStepsReview(programData, now)) return null;
  const cycleNumber = Number(programData.cycle_number) > 0 ? Number(programData.cycle_number) : 1;
  return {
    code: "CARDIO_STEPS_UPGRADE_REVIEW",
    due: true,
    label_ar: CARDIO_STEPS_REVIEW_LABEL_AR,
    due_reason: isNewCycle ? "NEW_CYCLE" : "FOUR_WEEKS",
    week_number: Number.isInteger(week) && week > 0 ? week : null,
    cycle_number: cycleNumber,
    message_ar: isNewCycle
      ? "راجع ترقية الكارديو: العميل على خطوات فقط وبدأ دورة جديدة. الترقية لجلسات رسمية قرارك اليدوي — كمّل خطوات، أو ارفع هدف الخطوات، أو أضف جلسات من محرر الكارديو."
      : "راجع ترقية الكارديو: مرت 4 أسابيع والعميل على خطوات فقط. الترقية لجلسات رسمية قرارك اليدوي — كمّل خطوات، أو ارفع هدف الخطوات، أو أضف جلسات من محرر الكارديو.",
  };
}

/**
 * The flag already stamped on the stored plan (next cycle), if still
 * steps-only and inside its first-week window. The window anchors on
 * the later of the stamp and the cycle start (a prepared draft's cycle
 * starts at publish, so the flag cannot expire while it waits).
 */
export function resolveStoredCardioStepsReview(programData, now = new Date()) {
  const stored = programData?.cardio_steps_review;
  if (!stored || stored.due !== true) return null;
  if (!isStepsOnlyProgram(programData)) return null;
  const anchorMs = Math.max(
    Date.parse(stored.flagged_at || "") || 0,
    Date.parse(programData.cycle_started_at || "") || 0,
  );
  if (anchorMs > 0 && now.getTime() - anchorMs > CARDIO_STEPS_REVIEW_WINDOW_DAYS * DAY_MS) return null;
  return {
    code: stored.code || "CARDIO_STEPS_UPGRADE_REVIEW",
    due: true,
    label_ar: stored.label_ar || CARDIO_STEPS_REVIEW_LABEL_AR,
    due_reason: stored.due_reason || "NEW_CYCLE",
    week_number: stored.week_number ?? null,
    cycle_number: stored.cycle_number ?? null,
    message_ar: stored.message_ar || "راجع ترقية الكارديو: العميل على خطوات فقط، والترقية لجلسات رسمية قرارك اليدوي.",
  };
}

/**
 * Sync the coach's manual editor session count (flat cardio.weekly_sessions)
 * into the official plan. Only a count that DIFFERS from the official one
 * is a manual decision: an untouched save returns the program unchanged,
 * so the engine's own scheduled days/durations are never rewritten. The
 * step target is never touched. Mutates and returns the given object
 * (the save path owns it), mirroring syncProgramDataNutritionTargets.
 */
export function syncCoachCardioSessionsIntoProgram(programData) {
  if (!programData || typeof programData !== "object") return programData;
  const flat = programData.cardio;
  if (!flat || typeof flat !== "object") return programData;
  const rawCount = flat.weekly_sessions ?? flat.sessions_per_week;
  if (rawCount === null || rawCount === undefined || rawCount === "") return programData;
  const countNumber = Number(rawCount);
  if (!Number.isFinite(countNumber)) return programData;
  const count = Math.max(0, Math.min(MAX_MANUAL_SESSIONS, Math.round(countNumber)));
  if (count === officialCardioSessions(programData)) return programData;

  if (!programData.cardio_program || typeof programData.cardio_program !== "object") {
    programData.cardio_program = {};
  }
  const cardioProgram = programData.cardio_program;
  if (!cardioProgram.prescription || typeof cardioProgram.prescription !== "object") {
    cardioProgram.prescription = {};
  }
  if (!cardioProgram.weekly_schedule || typeof cardioProgram.weekly_schedule !== "object") {
    cardioProgram.weekly_schedule = {};
  }

  const flatDuration = Number(flat.session_duration_min ?? flat.duration_minutes);
  const existingDuration = Number(cardioProgram.prescription.sessions?.[0]?.duration_minutes);
  const duration = Number.isFinite(flatDuration) && flatDuration > 0
    ? Math.max(10, Math.min(120, Math.round(flatDuration)))
    : (Number.isFinite(existingDuration) && existingDuration > 0 ? Math.round(existingDuration) : 30);
  const modalityText = String(flat.modality || "");
  const zoneText = String(flat.target_heart_rate_zone || "");
  const isHiit = /hiit|sprint|كثافة عالية/i.test(modalityText) || /hiit|zone 4/i.test(zoneText);
  const modalityType = isHiit ? "HIIT" : "LISS";
  const intensity = isHiit ? "HIGH" : (/zone 3|معتدل|متوسط/i.test(zoneText) ? "MODERATE" : "LOW");

  const sessions = Array.from({ length: count }, (_, i) => ({
    sequence: i + 1,
    modality_type: modalityType,
    duration_minutes: duration,
    intensity,
    coach_manual: true,
  }));

  cardioProgram.prescription.recommended_sessions = count;
  cardioProgram.prescription.sessions = sessions;
  if (count === 0) {
    cardioProgram.prescription.steps_prescription = cardioProgram.prescription.steps_prescription
      || { active: true, intensity: "LOW" };
  }
  cardioProgram.weekly_schedule.recommended_sessions = count;
  cardioProgram.weekly_schedule.sessions = sessions.map((session) => ({
    ...session,
    scheduled_day: null,
    instruction: "جلسة كارديو رسمية أضافها الكوتش يدوياً؛ نفذها في يوم مناسب بعيداً عن تمرين الأرجل الثقيل قدر الإمكان.",
  }));
  if (cardioProgram.weekly_schedule.weekly_load && typeof cardioProgram.weekly_schedule.weekly_load === "object") {
    cardioProgram.weekly_schedule.weekly_load = {
      ...cardioProgram.weekly_schedule.weekly_load,
      cardio_sessions: count,
      cardio_minutes_total: count * duration,
    };
  }

  if (!cardioProgram.plan_specification || typeof cardioProgram.plan_specification !== "object") {
    cardioProgram.plan_specification = {};
  }
  const spec = cardioProgram.plan_specification;
  spec.strategy = count > 0 ? "CARDIO_SESSIONS" : "STEPS_ONLY";
  spec.formal_session_state = count > 0 ? "PRESCRIPTION_REQUIRED" : "DAILY_MOVEMENT_ONLY";
  spec.limits = {
    ...(spec.limits || {}),
    max_sessions_per_week: count,
    max_duration_minutes_per_session: count > 0 ? duration : 0,
    intensity_start: spec.limits?.intensity_start || "LOW",
  };
  const coachReason = {
    code: count > 0 ? "COACH_MANUAL_CARDIO_SESSIONS" : "COACH_MANUAL_STEPS_ONLY",
    scope: "CARDIO",
    message: count > 0
      ? `The coach manually upgraded the client to ${count} formal cardio session(s) per week in the editor.`
      : "The coach manually returned the client to steps only (zero formal sessions) in the editor.",
  };
  const reasons = Array.isArray(spec.reasons) ? spec.reasons : [];
  spec.reasons = [...reasons.filter((r) => r?.code !== coachReason.code), coachReason];

  flat.weekly_sessions = count;
  flat.sessions_per_week = count;
  if (count > 0 && programData.cardio_steps_review?.due === true) {
    // The coach decided the upgrade: the review flag has done its job.
    programData.cardio_steps_review = {
      ...programData.cardio_steps_review,
      due: false,
      decided_at: new Date().toISOString(),
      decision: "COACH_ADDED_SESSIONS",
    };
  }
  return programData;
}

/**
 * The optional actual-average-daily-steps check-in answer. Absent/empty
 * stays absent ({value:null, invalid:false}) and never breaks the
 * check-in; an answered value must be a whole number of steps a day
 * (0 is a real answer — a client who barely moved). Stored in the
 * check-in's existing biofeedback JSON, so no new column/migration.
 */
export function resolveActualAverageDailySteps(body = {}) {
  const raw = body?.average_daily_steps
    ?? body?.actual_average_daily_steps
    ?? body?.biofeedback?.average_daily_steps
    ?? body?.biofeedback?.actual_average_daily_steps;
  if (raw === null || raw === undefined || raw === "") return { value: null, invalid: false };
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 100000) return { value: null, invalid: true };
  return { value: Math.round(value), invalid: false };
}

import sequelize from "../config/database.js";
import { CheckinSubmission, Program, User, WorkoutLog, MealLog, ProgressPhoto } from "../models/index.js";
import { evaluateCheckin } from "../../checkin-engine/evaluate-checkin.js";
import { estimateAdaptiveTdee } from "../../checkin-engine/adaptive-tdee.js";
import { CheckinAnalysisStatus } from "../../checkin-engine/domain/enums.js";
import { normalizeLoggedExercise, evaluateDeloadTrigger } from "../../training-engine-v2/progression/index.js";
import { loadProgressionState, buildDeloadDecision } from "../services/progressionService.js";
import { saveProgressPhotoToDisk } from "../utils/photoStorage.js";
import { buildAdaptedPlan } from "../../adaptation-engine/build-adapted-plan.js";
import { mergeAdaptedPlanIntoProgram, buildTrainingWeekDiff } from "../utils/planMergeEngine.js";
import { medianOfNumbers } from "../../checkin-engine/median.js";
import { buildReevaluationInput } from "../../checkin-engine/build-reevaluation-input.js";
import { buildLateWindowOverride, isValidLateWindowOverride } from "../services/checkinLateWindow.js";
import { resolveClientPrimaryGoal, resolveClientIsFemale, resolveIntakeMedicalReview, loadLatestIntakeAnswers, refusePlanDelivery, refreshStoredCulinaryPreflight } from "./program.controller.js";
import { resolveTrainingCycleStatus, CYCLE_STATUS } from "../services/trainingCycleService.js";
import { mealCountNoteForCheckin } from "../../checkin-engine/meal-count-note.js";
import { evaluateClientCheckinSchedule } from "../services/checkinScheduleService.js";
import { getActiveClinicalLockout, isProgramClinicallyLocked } from "../services/clinicalSafetyService.js";
import { classifyFollowUp } from "../../execution-engines/coach-triage-engine.js";
import { applySafetyCorrectionToAdaptation } from "../../checkin-engine/apply-safety-correction.js";
import {
  baseTargetsFromProgram,
  deriveEngineProposed,
  decideFollowUpAutoApply,
  buildBlockedTriage,
  buildCoachDigest,
  classifyStalePending,
  packageCadenceDays,
  filterDigestRowsForAutoAppliedWindow,
  selectYellowForBulkApprove,
} from "../../execution-engines/follow-up-auto-apply.js";
import { recordAuditEvent } from "../services/auditLog.service.js";
import { notifyCheckinReviewed } from "../services/notification.service.js";
import { normalizeClientCode } from "../utils/normalizeClientCode.js";
import { resolvePackage } from "../services/appSettings.service.js";
import { resolveEffectiveSubscription } from "../../execution-engines/subscription-state-engine.js";
import { resolveActualAverageDailySteps, resolveCardioStepsReview } from "../services/cardioStepsReview.js";

/** The package cadence, or null when the stored code names no tier (the classifier then flags nothing). */
function followUpCadenceDays(user) {
  const code = user?.subscription_package || null;
  return packageCadenceDays(code) === null ? null : resolvePackage(code).checkin_interval_days;
}

const isSubscriptionRunning = (user) =>
  ["ACTIVE", "EXPIRING_SOON"].includes(resolveEffectiveSubscription(user).status);
export { getActiveClinicalLockout };

// B26-A (P3): a yes/no answer that was never given is null, never
// Boolean(null) (= false, a fabricated "No"). triState keeps null as
// null and coerces only a real answer to true/false.
const triState = (v) => (v == null || v === '' ? null : Boolean(v));
const nullableNumber = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

// Pre-launch item 3: no raw database (or other internal) error may ever
// reach the client from the check-in path. Handlers log the real error
// server-side and answer this generic Arabic message instead. The only
// messages passed through are the known coach-facing domain refusals
// below, whose texts are Arabic and written for the reader.
const CHECKIN_GENERIC_ERROR_AR = "حدث خطأ أثناء معالجة المتابعة. حاول مرة أخرى، ولو استمرت المشكلة تواصل مع الكوتش.";
const CHECKIN_DOMAIN_ERROR_CODES = new Set([
  "CUSTOM_MACROS_OUT_OF_RANGE",
  "PROGRAM_WITHHELD",
  "BASE_TARGETS_UNREADABLE",
]);
function safeCheckinErrorMessage(error, fallback = CHECKIN_GENERIC_ERROR_AR) {
  const message = typeof error?.message === "string" ? error.message : "";
  if (
    CHECKIN_DOMAIN_ERROR_CODES.has(error?.code)
    && /[\u0600-\u06FF]/.test(message)
    && !/Sequelize|ER_[A-Z_]+|\bSELECT\b|\bINSERT\b|\bUPDATE\b/i.test(message)
  ) {
    return message;
  }
  return fallback;
}

/**
 * Submit weekly check-in
 */
// Same statuses the adaptation engine lets the measured TDEE retune (see OBSERVED_TDEE_STATUSES).
// Plateau and gain-stall verdicts are excluded on purpose: overwriting their suggested delta
// with the retune's delta here (and claiming them in the retune branch there) silently dropped
// the analysis engine's prescribed cut/surplus whenever the estimate was ready — the client ate
// near plan, the retune recomputed ~current calories, and no action ever landed after the
// calibration weeks (26-week simulation, 2026-11-21). The estimate itself is still computed and
// stored on every check-in for the coach to see.
const ADAPTIVE_TDEE_STATUSES = new Set([
  CheckinAnalysisStatus.ON_TRACK,
]);

/**
 * The plan the client is training and eating on: the newest published one. A newer draft (the next
 * cycle waiting for the coach) is not it; with no published plan at all, the newest plan is used.
 */
async function findPlanInUse(userId) {
  return (await Program.findOne({ where: { user_id: userId, status: "ACTIVE" }, order: [["id", "DESC"]] }))
    || (await Program.findOne({ where: { user_id: userId }, order: [["id", "DESC"]] }));
}

/**
 * The check-in engine rates hunger/energy/sleep on 1-5 (e.g. energy <= 2 = low, hunger >= 4 = high).
 * The web check-in form uses 1-10 sliders and says so with biofeedback_scale: 10; map 1-2 -> 1 ... 9-10 -> 5.
 */
function toEngineScale(value, scale) {
  // Gap #19 (Batch 1): an explicit null is "not chosen", not 0 —
  // Number(null) is 0 and would convert to engine 1 (false low-energy /
  // poor-sleep alerts). Null passes through so the engine can fail closed.
  if (value === null || value === undefined) return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return n;
  return Number(scale) === 10 ? Math.min(5, Math.max(1, Math.ceil(n / 2))) : n;
}

/**
 * Gap #19 (Batch 1): resolve one biofeedback trio value with presence,
 * not ??. An explicit null means "asked but not chosen" and must survive
 * as null so the engine can fail closed; a missing key keeps today's
 * fallback (2/4/4) so older clients and submissions without biofeedback
 * behave exactly as today (F3).
 */
function resolveTrioValue(biofeedback, snakeKey, camelKey, extraKey, fallback) {
  if (biofeedback[snakeKey] !== undefined) return biofeedback[snakeKey];
  if (camelKey !== null && biofeedback[camelKey] !== undefined) return biofeedback[camelKey];
  if (extraKey !== null && biofeedback[extraKey] !== undefined) return biofeedback[extraKey];
  return fallback;
}


// getActiveClinicalLockout is imported and re-exported from clinicalSafetyService.js

export async function submitCheckin(req, res) {
  try {
    let {
      user_id,
      client_id,
      week_number,
      weight_kg,
      waist_circumference_cm,
      hip_circumference_cm,
      // B2-3 (Batch 4): no default level. The old default (100) silently
      // treated "the client did not choose" as perfect adherence.
      // null means "not chosen" and flows through as null, never
      // Number(null) (= 0 → fabricated 0% adherence).
      nutrition_adherence_percent = null,
      workouts_completed = 0,
      workouts_scheduled = 4,
      biofeedback = {},
      pain_reports = [],
      client_notes = "",
      // B26-A (P3): safety answers start null (unanswered). The form
      // requires them; the server never invents a "No" for a missing one.
      exertional_chest_pain = null,
      syncope = null,
      concerning_dizziness = null,
      cardiac_symptoms = null,
      photos = [],
      // Deep check-in v3: new fields
      // B26-A (P3): deep check-in v3 fields start null (unanswered).
      // The old defaults described a normal week the client never had.
      lifestyle_variance = null,
      bowel_regularity = null,
      sleep_stress_composite = null,
      menstrual_phase = null,
      next_week_travel = null,
      next_week_gym_available = null,
      next_week_realistic_days = null,
      next_week_notes = null,
    } = req.body;

    // P0-A1: check-in submission requires login. The requester identity is
    // established here, before the target user is resolved, so the handler
    // stays fail-closed even if the route chain is ever miswired: without
    // a verified requester id nothing is accepted.
    const requesterId = req.user?.id;
    const requesterRole = req.dbUser?.role || req.user?.role;
    const isStaffRequester = requesterRole === "ADMIN" || requesterRole === "COACH";
    if (!requesterId) {
      return res.status(401).json({ success: false, error: "Unauthorized: login required to submit a check-in" });
    }

    // B26-A (P2): the token is the anchor and the body identifier must
    // agree with it. A client submits ONLY for themselves (P0-A1: a
    // submission naming a different user is rejected, never silently
    // re-attributed to the requester), so the body code is resolved and
    // compared — not ignored. The one fix inside the resolution: a phone
    // input resolves ONLY to the requester's own phone. Two accounts can
    // share a phone (the two test clients do), and the old blind phone
    // lookup could return the other account and refuse a legitimate
    // submission as "another client".
    const targetUserIdFromBody = user_id || client_id;
    if (!targetUserIdFromBody) {
      return res.status(400).json({ success: false, error: "user_id is required" });
    }
    const cleanCode = normalizeClientCode(targetUserIdFromBody);
    let userObj = await User.findOne({ where: { client_code: cleanCode } });
    if (!userObj && !isNaN(cleanCode)) {
      userObj = await User.findByPk(parseInt(cleanCode, 10));
    }
    if (!userObj && !isStaffRequester) {
      const self = await User.findByPk(requesterId);
      if (self && String(self.phone_number || "").trim() === cleanCode) userObj = self;
    }
    if (!userObj && isStaffRequester) {
      userObj = await User.findOne({ where: { phone_number: cleanCode } });
    }
    if (!userObj) {
      return res.status(400).json({ success: false, error: "المستخدم غير موجود، يرجى تقديم معرف صالح" });
    }
    const targetUserId = userObj.id;

    // P0-A1: a client may only submit for themselves. A submission naming
    // a different user is rejected, never silently re-attributed to the
    // requester. Staff (ADMIN/COACH) may submit for others. The code
    // CHECKIN_WRONG_OWNER is distinct from the schedule-guard codes so
    // the form can tell an ownership refusal apart from a closed window.
    if (!isStaffRequester && String(targetUserId) !== String(requesterId)) {
      return res.status(403).json({ success: false, error: "Forbidden: you can only submit a check-in for your own account", code: "CHECKIN_WRONG_OWNER" });
    }

    // Resolve Trainee Occupational Baseline (for OCCUPATIONAL_NEAT_LOCK)
    const traineeOccupation = req.body.occupation_type || null;

    // Validate weight inputs: require valid positive weight > 20kg
    const parsedWeight = typeof weight_kg === 'number' ? weight_kg : parseFloat(weight_kg);
    const validSingleWeight = !isNaN(parsedWeight) && parsedWeight > 20 && parsedWeight <= 300;
    const validDailyWeights = Array.isArray(req.body.daily_weights_kg) && req.body.daily_weights_kg.length === 7 && req.body.daily_weights_kg.every(w => {
      const nw = typeof w === 'number' ? w : parseFloat(w);
      return !isNaN(nw) && nw > 20 && nw <= 300;
    });

    if (Array.isArray(req.body.daily_weights_kg) && req.body.daily_weights_kg.length !== 7) {
      return res.status(400).json({ success: false, error: "يجب تسجيل أوزان الأيام السبعة كاملة وحقيقية (7 أوزان يومية) لإرسال المتابعة الأسبوعية" });
    }

    if (!validSingleWeight && !validDailyWeights) {
      return res.status(400).json({ success: false, error: "يجب إدخال وزن حقيقي وصالح (> 20 كجم) لإرسال المتابعة" });
    }

    // Pre-launch item 3: adherence is REQUIRED. An empty field used to
    // flow through as null and surface a raw database error to the
    // client; now empty/invalid values get a clear Arabic 400 before any
    // database write. A numeric string is accepted (mobile clients), a
    // boolean/fraction/out-of-range value is not.
    const adherenceRaw = nutrition_adherence_percent;
    const parsedAdherence = (typeof adherenceRaw === "number" || (typeof adherenceRaw === "string" && adherenceRaw.trim() !== ""))
      ? Number(adherenceRaw)
      : NaN;
    if (!Number.isInteger(parsedAdherence) || parsedAdherence < 0 || parsedAdherence > 100) {
      return res.status(400).json({
        success: false,
        code: "ADHERENCE_REQUIRED",
        error: "يرجى إدخال نسبة الالتزام بالدايت (رقم من 0 إلى 100) قبل إرسال المتابعة الأسبوعية",
      });
    }

    // -------------------------------------------------------------
    // Tier 0 / Tier 1 Authoritative Server-Side Schedule Guard
    // -------------------------------------------------------------
    // H6 (B-API-1): the schedule guard runs on server time. A
    // client-supplied submission_time may only describe the past — a
    // check-in filled offline earlier and uploaded now. A future
    // timestamp is time travel to a week that has not happened yet: it
    // is rejected with 400, never honoured. The ceiling is server now
    // plus a 10-minute clock-skew tolerance; a timestamp a few minutes
    // ahead is clamped to now, and an unparseable value is rejected.
    const FUTURE_SUBMISSION_TOLERANCE_MS = 10 * 60 * 1000;
    let submissionTime = new Date();
    if (req.body.submission_time !== undefined && req.body.submission_time !== null && req.body.submission_time !== "") {
      const parsedSubmissionTime = new Date(req.body.submission_time);
      if (Number.isNaN(parsedSubmissionTime.getTime())) {
        return res.status(400).json({ success: false, error: "تاريخ الإرسال غير صالح", code: "INVALID_SUBMISSION_TIME" });
      }
      if (parsedSubmissionTime.getTime() > Date.now() + FUTURE_SUBMISSION_TOLERANCE_MS) {
        return res.status(400).json({ success: false, error: "تاريخ الإرسال في المستقبل؛ لا يمكن إرسال متابعة لأسبوع لم يأتِ بعد", code: "FUTURE_SUBMISSION_TIME" });
      }
      submissionTime = parsedSubmissionTime.getTime() > Date.now() ? new Date() : parsedSubmissionTime;
    }
    const schedule = await evaluateClientCheckinSchedule(targetUserId, submissionTime);

    // If active program exists, strictly enforce schedule window and cadence
    // In production and live Express HTTP requests, strictly enforced. In direct unit test mocks, enabled when requested.
    const isLiveHttpRequest = Boolean(req.headers || req.app || req.get || req.ip);
    // P0-A1: only staff may bypass the schedule guard. A client-supplied
    // bypass flag is ignored, never honored.
    const bypassGuard = isStaffRequester && req.body.bypass_schedule_guard === true;
    const shouldEnforce = (isLiveHttpRequest || req.body.enforce_schedule_guard === true) && !bypassGuard;

    if (shouldEnforce && schedule.program_id) {
      if (!schedule.allowed) {
        const httpStatus = schedule.code === "DUPLICATE_CHECKIN_SUBMISSION" ? 409 : 403;
        return res.status(httpStatus).json({
          success: false,
          error: schedule.message_ar,
          code: schedule.code,
          schedule: {
            status: schedule.status,
            scheduled_due_date: schedule.scheduled_due_date,
            window_opens_at: schedule.window_opens_at,
            window_closes_at: schedule.window_closes_at,
            expected_week_number: schedule.expected_week_number,
          },
        });
      }
    }

    // Authoritative week_number resolution: server dictates expected cycle week when guard is enforced
    let targetWeekNumber = shouldEnforce && schedule?.program_id
      ? schedule.expected_week_number
      : (Number(week_number) || 0);

    if (!Number.isInteger(targetWeekNumber) || targetWeekNumber < 1) {
      const lastWeek = await CheckinSubmission.max("week_number", { where: { user_id: targetUserId } });
      targetWeekNumber = (Number(lastWeek) || 0) + 1;
    }

    // Prevent duplicate check-in submission for the same trainee and week.
    // B29-P2 (Karim's decision 2026-11-12): a still-unapproved
    // (PENDING_REVIEW) check-in for this week is editable — the same
    // submission is an edit/resubmit of that row (same id, same week), not
    // a second check-in. An APPROVED or AUTO_APPLIED row is genuinely
    // closed: after approval the week is locked.
    const existingCheckin = await CheckinSubmission.findOne({
      where: {
        user_id: targetUserId,
        week_number: targetWeekNumber,
      },
    });
    const isResubmitOfPending = Boolean(existingCheckin) && existingCheckin.status === "PENDING_REVIEW";

    if (existingCheckin && !isResubmitOfPending) {
      return res.status(409).json({
        success: false,
        error: `تم اعتماد متابعة الأسبوع (${targetWeekNumber}) ولا يمكن تعديلها بعد الاعتماد`,
        code: "CHECKIN_ALREADY_APPROVED",
        existing_checkin_id: existingCheckin.id,
      });
    }

    // Editing the pending check-in (T3-13): a field that was not sent keeps its stored value.
    // A field sent empty was emptied on purpose. Safety answers are never carried over.
    const kept = isResubmitOfPending ? existingCheckin : null;
    const storedBio = kept?.biofeedback || {};
    if (kept) {
      const unsent = (key, value) => (req.body[key] === undefined ? kept[key] ?? value : value);
      waist_circumference_cm = unsent("waist_circumference_cm", waist_circumference_cm);
      workouts_completed = unsent("workouts_completed", workouts_completed);
      pain_reports = unsent("pain_reports", pain_reports);
      lifestyle_variance = unsent("lifestyle_variance", lifestyle_variance);
      bowel_regularity = unsent("bowel_regularity", bowel_regularity);
      sleep_stress_composite = unsent("sleep_stress_composite", sleep_stress_composite);
      menstrual_phase = unsent("menstrual_phase", menstrual_phase);
      next_week_travel = unsent("next_week_travel", next_week_travel);
      next_week_gym_available = unsent("next_week_gym_available", next_week_gym_available);
      next_week_realistic_days = unsent("next_week_realistic_days", next_week_realistic_days);
      next_week_notes = unsent("next_week_notes", next_week_notes);
      if (req.body.client_notes === undefined && req.body.notes === undefined) client_notes = storedBio.client_notes || "";
    }

    // P1-B10: weekly weight = MEDIAN of the 7 morning weigh-ins when given
    // (one bad scale day no longer drags the week), else the single entry.
    let dailyWeights = validDailyWeights ? req.body.daily_weights_kg.map((w) => Number(w)) : null;
    if (kept && req.body.daily_weights_kg === undefined && kept.daily_weights_kg?.length === 7 && parsedWeight === Number(kept.average_weight_kg)) {
      dailyWeights = kept.daily_weights_kg.map(Number);
    }
    const weeklyWeight = dailyWeights
      ? Math.round((medianOfNumbers(dailyWeights) ?? parsedWeight) * 100) / 100
      : parsedWeight;
    // Optional: the client's own average daily calories this week (feeds the adaptive TDEE).
    const reportedIntake = Number(req.body.average_daily_calories === undefined ? kept?.analysis_output?.reported_intake_kcal : req.body.average_daily_calories);
    const reportedIntakeKcal = Number.isFinite(reportedIntake) && reportedIntake >= 800 && reportedIntake <= 6000 ? Math.round(reportedIntake) : null;
    // B37-4: the actual average daily steps this week — OPTIONAL. Absent
    // stays absent and never breaks the check-in; an answered value is
    // stored in the existing biofeedback JSON (no new column/migration)
    // so the coach's steps-upgrade decision rests on real adherence.
    const actualSteps = resolveActualAverageDailySteps(req.body.average_daily_steps === undefined && storedBio.average_daily_steps != null
      ? { ...req.body, average_daily_steps: storedBio.average_daily_steps }
      : req.body);
    if (actualSteps.invalid) {
      return res.status(400).json({
        success: false,
        code: "INVALID_AVERAGE_DAILY_STEPS",
        error: "متوسط الخطوات اليومية لازم يكون رقم بين 0 و 100000 خطوة، أو سيبه فاضي لأنه اختياري.",
      });
    }

    // 1. Fetch previous check-in for deltas and consecutive compliance calculation.
    // Ordered by the week they belong to, not by when they were saved: queued check-ins (the mobile
    // app uploads its offline queue in one go) can share a timestamp, and a tie made the engine
    // compare this week with an older one - a normal half-kilo loss read as a rapid-loss alarm.
    // B29-P2: on a resubmit the row being edited is not its own "previous"
    // check-in — comparing this week with itself would read a 0 kg change
    // and count its own adherence twice. It is excluded from history.
    const pastCheckins = (await CheckinSubmission.findAll({
      where: { user_id: targetUserId },
      order: [["week_number", "DESC"], ["id", "DESC"]],
    })).filter((c) => !isResubmitOfPending || c.id !== existingCheckin.id);

    const previousCheckin = pastCheckins.length > 0 ? pastCheckins[0] : null;
    const prevWeight = previousCheckin ? previousCheckin.average_weight_kg : null;
    const prevWaist = previousCheckin ? previousCheckin.waist_circumference_cm : null;
    const isConsecutivePlateau = previousCheckin && previousCheckin.analysis_status === "PLATEAU_DETECTED";

    // Calculate consecutive high compliance weeks (>= 85%)
    let consecutiveHighComplianceWeeks = parsedAdherence >= 85 ? 1 : 0;
    if (consecutiveHighComplianceWeeks === 1) {
      for (const c of pastCheckins) {
        if (Number(c.nutrition_adherence_percent) >= 85) {
          consecutiveHighComplianceWeeks++;
        } else {
          break;
        }
      }
    }


    // P1-B10: cross-check the reported workout count against logged
    // sessions for this week. Only sessions with at least one logged
    // exercise count as verified (a quick-complete with zero exercises is
    // not a verified session). When no verifiable session exists at all —
    // the client does not log, or only quick-completes — nothing is
    // passed, so a non-logger is never forced to review for not logging.
    // A lookup failure never fails the check-in; the report stands alone.
    let loggedWorkoutsCompleted = null;
    try {
      const workoutLogs = await WorkoutLog.findAll({
        where: { user_id: targetUserId, week_number: targetWeekNumber },
      });
      const verifiedLogs = (workoutLogs || []).filter(
        (log) => Array.isArray(log.logged_exercises) && log.logged_exercises.length > 0,
      );
      loggedWorkoutsCompleted = verifiedLogs.length > 0 ? verifiedLogs.length : null;
    } catch (workoutLogError) {
      console.error("P1-B10 workout-log cross-check skipped:", workoutLogError?.message || workoutLogError);
    }

    // 2. Evaluate with Auto-Regulation Engine
    // The plan's own goal wins when the engine changed it (bulking with high body fat -> recomposition).
    // B28 (P10 / C4): `effective_goal` is only a redirect record, so a
    // direct recomposition plan leaves it empty — fall back to the
    // always-present `resolved_goal` before the intake goal.
    const planForGoal = await findPlanInUse(targetUserId);
    // B25-C11: the scheduled session count comes from the client's own
    // weekly plan — a 3-session plan schedules 3. The old request default
    // (4) was the only source, because the client form never sends
    // workouts_scheduled; the review page showed "X / 4" for a 3-session
    // plan, and the compliance math counted a session that was never
    // scheduled. An explicitly sent value still wins; without a plan the
    // old default stays as the last resort.
    const planScheduledSessions =
      planForGoal?.program_data?.training_program?.weeks?.[0]?.sessions?.length
      || planForGoal?.program_data?.training_program?.sessions?.length
      || planForGoal?.program_data?.training_program?.recommended_days
      || null;
    const effectiveWorkoutsScheduled =
      req.body?.workouts_scheduled != null
        ? Number(workouts_scheduled)
        : (Number.isInteger(planScheduledSessions) && planScheduledSessions > 0
          ? planScheduledSessions
          : Number(workouts_scheduled));
    const primaryGoal = await resolveClientPrimaryGoal(targetUserId)
      .then((intakeGoal) => planForGoal?.program_data?.nutrition_program?.targets?.effective_goal || planForGoal?.program_data?.nutrition_program?.targets?.resolved_goal || intakeGoal);
    // C37: keep the 1-10 energy/sleep the client actually sent, so the
    // coach review page can show them as "/10". The engine trio below
    // stays 1-5; the display keys are separate (energy_10/sleep_10)
    // because other readers (mesocycle debrief, retention radar,
    // milestone metrics) already read biofeedback.energy / .sleep as
    // engine-scale 1-5 fallbacks — storing 8 there would corrupt their
    // averages. Only when the submitted scale is 10: any other scale is
    // already engine scale and has no honest /10 value (the key is left
    // absent, never fabricated); a value the client never chose stays
    // absent too (resolveTrioValue with a null fallback).
    const formBiofeedbackScale10 = Number(req.body.biofeedback_scale) === 10;
    // T3-14: only what was answered is stored. An absent value is not replaced by a default (the engine
    // fires nothing on an absent one); an explicit null stays null, "asked but not chosen".
    const trio = {};
    const raw10 = {};
    for (const [key, camel, extra, key10] of [
      ["hunger_level", "hungerLevel", null, "hunger_10"],
      ["energy_level", "energyLevel", "energy_in_gym", "energy_10"],
      ["sleep_quality", "sleepQuality", null, "sleep_10"],
    ]) {
      const value = resolveTrioValue(biofeedback, key, camel, extra, undefined);
      if (value !== undefined) {
        trio[key] = toEngineScale(value, req.body.biofeedback_scale);
        if (formBiofeedbackScale10 && nullableNumber(value) != null) raw10[key10] = nullableNumber(value);
      } else {
        if (storedBio[key] !== undefined) trio[key] = storedBio[key];
        if (storedBio[key10] !== undefined) raw10[key10] = storedBio[key10];
      }
    }
    for (const [key, camel] of [["sleep_hours", "sleepHours"], ["stress_level", "stressLevel"]]) {
      const value = biofeedback[key] ?? biofeedback[camel] ?? storedBio[key];
      if (nullableNumber(value) != null) trio[key] = Number(value);
    }

    const evalInput = {
      primary_goal: primaryGoal,
      weight_kg: weeklyWeight,
      daily_weights_kg: dailyWeights,
      logged_workouts_completed: loggedWorkoutsCompleted,
      previous_weight_kg: prevWeight,
      waist_circumference_cm: waist_circumference_cm ? Number(waist_circumference_cm) : null,
      previous_waist_circumference_cm: prevWaist,
      hip_circumference_cm: hip_circumference_cm ? Number(hip_circumference_cm) : null,
      // B2-3: null passes through — Number(null) is 0, which would
      // fabricate 0% adherence. The engine reads null as "not chosen".
      nutrition_adherence_percent: parsedAdherence,
      workouts_completed: Number(workouts_completed),
      workouts_scheduled: effectiveWorkoutsScheduled,
      biofeedback: {
        ...trio,
        // C37: the sent 1-10 values, for the coach review page's "/10"
        // cells and for reopening the form. Absent when the client never chose, or the input was
        // not on the 1-10 scale — never fabricated, never a fallback.
        ...raw10,
        // B37-4: the optional actual average daily steps, stored only
        // when answered — absence is never fabricated into a number.
        ...(actualSteps.value != null ? { average_daily_steps: actualSteps.value } : {}),
      },
      pain_reports: Array.isArray(pain_reports) ? pain_reports : [],
      is_consecutive_plateau: isConsecutivePlateau,
      // Deep check-in v3 fields
      lifestyle_variance,
      bowel_regularity,
      sleep_stress_composite: nullableNumber(sleep_stress_composite),
      menstrual_phase,
      occupation_type: traineeOccupation,
      next_week_travel: triState(next_week_travel),
      next_week_gym_available: triState(next_week_gym_available),
      next_week_realistic_days: next_week_realistic_days ? Number(next_week_realistic_days) : null,
      next_week_notes,
      client_notes: client_notes || req.body.notes || "",
      exertional_chest_pain: triState(exertional_chest_pain ?? req.body.exertional_chest_pain),
      syncope: triState(syncope ?? req.body.syncope ?? req.body.fainting),
      concerning_dizziness: triState(concerning_dizziness ?? req.body.concerning_dizziness),
      cardiac_symptoms: cardiac_symptoms || req.body.cardiac_symptoms || null,
    };

    // Clinical Safety Invariant: Check if trainee has an active clinical lockout from an earlier check-in
    const priorLock = await getActiveClinicalLockout(targetUserId);
    if (priorLock.locked && !evalInput.cardiac_symptoms && !evalInput.exertional_chest_pain) {
      evalInput.has_prior_clinical_lock = true;
      evalInput.prior_clinical_lock_week = priorLock.week_number;
    }

    const baseAnalysis = evaluateCheckin(evalInput);

    // Adaptive TDEE: measured expenditure from this and previous check-ins replaces the formula once
    // 2 weeks of trend exist. The plan target at submission time is stored for later weeks.
    const activeProgram = await findPlanInUse(targetUserId);
    const programData = activeProgram?.program_data || {};
    const planTargetKcal = Number(
      programData.nutrition?.targets?.calories ||
      programData.nutrition_program?.macro_targets?.calories_kcal ||
      programData.nutrition_program?.targets?.target_calories,
    ) || null;
    const formulaTdeeKcal = Number(programData.nutrition_program?.targets?.tdee) || null;
    const adaptiveTdee = estimateAdaptiveTdee({
      weeks: [
        ...pastCheckins.map((c) => ({
          week_number: c.week_number,
          average_weight_kg: c.average_weight_kg,
          adherence_percent: c.nutrition_adherence_percent,
          // P1-B10: no backfill. A past row without a stored target
          // contributes null intake (trend not ready) instead of silently
          // borrowing today's target — the target at submit time is the
          // only honest intake for that week. Clients with pre-fix history
          // need 3 fresh check-ins before observed TDEE activates.
          planned_target_kcal: c.analysis_output?.plan_target_kcal ?? null,
          reported_intake_kcal: c.analysis_output?.reported_intake_kcal ?? null,
        })),
        {
          week_number: targetWeekNumber,
          average_weight_kg: weeklyWeight,
          // B2-3: null passes through (see evalInput) — a 0 here would
          // mark the week low-adherence instead of unknown.
          adherence_percent: parsedAdherence,
          planned_target_kcal: planTargetKcal,
          reported_intake_kcal: reportedIntakeKcal,
        },
      ],
      formula_tdee_kcal: formulaTdeeKcal,
      current_target_kcal: planTargetKcal,
      primary_goal: primaryGoal,
      is_female: await resolveClientIsFemale(targetUserId),
    });
    const adaptiveApplies = adaptiveTdee.ready && ADAPTIVE_TDEE_STATUSES.has(baseAnalysis.analysis_status);
    // Early-deload recommendation for the coach (never applied automatically): logged performance
    // dropping on 2+ exercises confirmed by this check-in's fatigue signals, or joint pain >= 7/10.
    const maxPainLevel = (Array.isArray(evalInput.pain_reports) ? evalInput.pain_reports : [])
      .reduce((max, p) => Math.max(max, Number(p?.pain_level ?? p?.score ?? p?.severity) || 0), 0);
    // Gap #19 (F2): evaluateDeloadTrigger reads Number(biofeedback.energy_level)
    // <= 2 — Number(null) is 0, which would fabricate "low energy / poor
    // sleep" fatigue signals. Drop explicitly-null trio keys so the callee
    // sees undefined (Number(undefined) is NaN, never <= 2). The engine
    // input itself keeps the nulls (stored record + unknown rule).
    const deloadBiofeedback = { ...evalInput.biofeedback };
    for (const key of ["hunger_level", "energy_level", "sleep_quality"]) {
      if (deloadBiofeedback[key] === null) delete deloadBiofeedback[key];
    }
    const deloadRecommendation = evaluateDeloadTrigger({
      state: await loadProgressionState(targetUserId),
      biofeedback: deloadBiofeedback,
      sleep_stress_composite: evalInput.sleep_stress_composite,
      max_pain_level: maxPainLevel,
    });
    // Rapid loss two check-ins running, in a client whose file needs medical review (nursing,
    // pregnancy, kidney or liver disease...), is more than a calorie question: the +150 kcal still
    // applies, and the coach is told to review the case now.
    // S3-7 Option C: a rapid loss hidden under POOR_ADHERENCE must still
    // trigger this alert, so the flag is read alongside the status. The
    // status check covers check-ins stored before the flag existed.
    let clinicalAlert = null;
    const isCurrentRapid = baseAnalysis.analysis_status === CheckinAnalysisStatus.RAPID_LOSS_WARNING
      || baseAnalysis.is_rapid_loss === true;
    const isPreviousRapid = previousCheckin?.analysis_status === CheckinAnalysisStatus.RAPID_LOSS_WARNING
      || previousCheckin?.analysis_output?.is_rapid_loss === true;
    if (isCurrentRapid && isPreviousRapid) {
      const review = await resolveIntakeMedicalReview(targetUserId).catch(() => ({ required: false }));
      if (review.required) {
        clinicalAlert = {
          code: "REPEATED_RAPID_LOSS_MEDICAL_CLIENT",
          message_ar: "تنبيه طبي: نزول سريع للمتابعة الثانية على التوالي لمتدرب ملفه يستوجب مراجعة طبية. راجع الحالة الآن (الأكل الفعلي، الرضاعة أو الحمل، الأعراض) وتواصل مع الطبيب المعالج إن لزم.",
        };
      }
    }
    const analysisOutput = {
      ...baseAnalysis,
      ...(clinicalAlert
        ? {
            clinical_alert: clinicalAlert,
            requires_coach_review: true,
            coach_action: `${clinicalAlert.message_ar} ${baseAnalysis.coach_action || ""}`.trim(),
          }
        : {}),
      deload_recommendation: { ...deloadRecommendation, generated_at: new Date().toISOString() },
      // P1-B10: chain logging at submit time. The streak is computed here
      // by walking past check-ins; storing it means the adaptation reads
      // the streak the check-in actually earned, and approval later uses
      // this stored value instead of recomputing from changed history.
      consecutive_high_compliance_weeks: consecutiveHighComplianceWeeks,
      plan_target_kcal: planTargetKcal,
      reported_intake_kcal: reportedIntakeKcal,
      adaptive_tdee: adaptiveTdee,
      ...(adaptiveApplies
        ? {
            suggested_calorie_delta: adaptiveTdee.calorie_delta,
            recommendations_ar: [...baseAnalysis.recommendations_ar, adaptiveTdee.reason_ar],
          }
        : {}),
    };

    // A check-in that takes a three-meal plan past 3200 kcal only rescales the three meals: the coach
    // is told to add a fourth, like the first plan does.
    const mealCountNote = mealCountNoteForCheckin({
      planTargetKcal,
      calorieDelta: adaptiveApplies ? adaptiveTdee.calorie_delta : baseAnalysis.suggested_calorie_delta,
      mealsCount: programData.nutrition_program?.culinary_meals?.length || programData.nutrition_program?.targets?.meals_count,
    });
    if (mealCountNote) {
      analysisOutput.meal_count_note_ar = mealCountNote;
      analysisOutput.coach_action = `${analysisOutput.coach_action || ""} ${mealCountNote}`.trim();
    }

    // B37-4: every 4th check-in week, a steps-only client raises the
    // «راجع ترقية الكارديو» flag for the coach (never weekly, never for
    // a client with formal sessions, and never an automatic upgrade —
    // the decision stays the coach's manual one). The actual steps
    // answer, when given, rides the analysis beside the flag.
    if (actualSteps.value != null) {
      analysisOutput.average_daily_steps_actual = actualSteps.value;
    }
    const cardioStepsReview = resolveCardioStepsReview({
      programData,
      weekNumber: targetWeekNumber,
    });
    if (cardioStepsReview) {
      const stepsNote = actualSteps.value != null
        ? ` متوسط خطوات العميل الفعلي هذا الأسبوع ${actualSteps.value.toLocaleString("en-US")} خطوة يومياً.`
        : "";
      analysisOutput.cardio_steps_review = cardioStepsReview;
      analysisOutput.coach_action = `${analysisOutput.coach_action || ""} ${cardioStepsReview.message_ar}${stepsNote}`.trim();
    }

    // 3. Save Checkin Submission.
    // B29-P2: a resubmit updates the pending row in place — same id, same
    // week — so the review queue still shows exactly one pending item for
    // this client and cycle, and no second row is ever created.
    const checkinData = {
      user_id: targetUserId,
      week_number: targetWeekNumber,
      daily_weights_kg: dailyWeights || [weeklyWeight],
      average_weight_kg: weeklyWeight,
      weight_change_kg: analysisOutput.weight_change_kg,
      waist_circumference_cm: waist_circumference_cm ? Number(waist_circumference_cm) : null,
      // B2-3: null passes through and is stored as NULL (model allows it
      // now) — omitting the key would store the fabricated default 100.
      nutrition_adherence_percent: parsedAdherence,
      workouts_completed: Number(workouts_completed),
      workouts_scheduled: effectiveWorkoutsScheduled,
      // The client's own message is kept beside their readings (no new column), for the coach review.
      biofeedback: {
        ...evalInput.biofeedback,
        ...(String(client_notes || req.body.notes || "").trim()
          ? { client_notes: String(client_notes || req.body.notes).trim().slice(0, 2000) }
          : {}),
      },
      pain_reports: evalInput.pain_reports,
      analysis_status: analysisOutput.analysis_status,
      analysis_output: analysisOutput,
      status: "PENDING_REVIEW",
      lifestyle_variance,
      bowel_regularity,
      sleep_stress_composite: nullableNumber(sleep_stress_composite),
      menstrual_phase,
      next_week_travel: triState(next_week_travel),
      next_week_gym_available: triState(next_week_gym_available),
      next_week_realistic_days: next_week_realistic_days ? Number(next_week_realistic_days) : null,
      next_week_notes,
    };
    let checkin;
    if (isResubmitOfPending) {
      // A pending row never carries an adaptation yet (auto-apply would
      // have flipped it to AUTO_APPLIED), so clearing the link is a
      // no-op safeguard, not a data change.
      await existingCheckin.update({ ...checkinData, adapted_program_id: null });
      checkin = existingCheckin;
    } else {
      checkin = await CheckinSubmission.create(checkinData);
    }

    // 3.1 Save attached progress photos locally to Hostinger file storage
    const savedPhotos = [];
    if (Array.isArray(photos) && photos.length > 0) {
      for (const p of photos) {
        const pUrl = typeof p === 'string' ? p : (p.photo_url || p.data || p.url);
        if (typeof pUrl === 'string' && pUrl.trim()) {
          const pose = (p.pose || 'FRONT').toUpperCase();
          const clientCode = userObj.client_code || userObj.id || targetUserId;
          const savedUrl = saveProgressPhotoToDisk(clientCode, pUrl, targetWeekNumber, pose);
          if (savedUrl) {
            const photoRecord = await ProgressPhoto.create({
              user_id: targetUserId,
              week_number: targetWeekNumber,
              pose,
              photo_url: savedUrl,
              notes: p.notes || null,
            });
            savedPhotos.push(photoRecord);
          }
        }
      }
    }

    // TRIAGE SHADOW MODE (Phase 1): classify only, never apply. The result
    // is stored on the same check-in row for measurement; the status stays
    // PENDING_REVIEW, no adaptation runs, no notification is sent, and any
    // error here is logged without touching the 201 response or the saved
    // check-in. Phase 2 must re-check with the buildAdaptedPlan result
    // before any auto-apply; this block deliberately never calls it.
    try {
      const shadowLockout = await getActiveClinicalLockout(targetUserId);
      let shadowMedicalReview = null;
      let shadowSafetyUnknown = false;
      try {
        shadowMedicalReview = await resolveIntakeMedicalReview(targetUserId);
      } catch (shadowMedicalError) {
        // An unreadable medical-review state is unknown, never clear:
        // the classifier fails closed to YELLOW on unknown safety signals.
        shadowSafetyUnknown = true;
      }
      const shadowStages = [
        programData.nutrition_program?.stages,
        programData.nutrition?.stages,
        programData.stages,
      ];
      const shadowWithheld = shadowStages.some(
        (stages) =>
          stages &&
          typeof stages === "object" &&
          (stages.energy_target?.status === "WITHHELD" ||
            stages.macro_targets?.status === "WITHHELD"),
      );
      // B23-12: the H4 withheld-plan signals, read before the Phase-2
      // merge so the stored triage names the locked plan from the start.
      const shadowPlanLocked = isProgramClinicallyLocked(programData);
      const shadowTriage = classifyFollowUp({
        analysis_status: analysisOutput.analysis_status,
        analysis: analysisOutput,
        // B2-3: null passes through — a 0 in the triage echo would
        // fabricate 0% adherence.
        adherence_percent: parsedAdherence,
        weight_change_percent: analysisOutput.weight_change_percent,
        max_pain_level: maxPainLevel,
        flagged_pains: evalInput.pain_reports,
        clinical_lockout: shadowLockout,
        medical_review_required: shadowMedicalReview
          ? shadowMedicalReview.required === true
          : null,
        clinical_alert: analysisOutput.clinical_alert ?? null,
        previous_analysis_status: previousCheckin?.analysis_status ?? null,
        deficit_locked:
          analysisOutput.female_cycle_buffer?.deficit_adjustment_locked === true,
        safety_signals_unknown: shadowSafetyUnknown,
        withheld_stage: shadowWithheld,
        plan_locked: shadowPlanLocked,
        proposed: {
          calorie_delta: analysisOutput.suggested_calorie_delta,
          steps_delta: analysisOutput.suggested_steps_delta,
        },
      });
      const shadowAnalysisOutput = { ...analysisOutput, triage: shadowTriage };
      await checkin.update({ analysis_output: shadowAnalysisOutput });
      analysisOutput.triage = shadowTriage;
    } catch (shadowError) {
      console.error(
        "Triage shadow classification failed (check-in saved unchanged):",
        shadowError,
      );
    }
    // END TRIAGE SHADOW MODE

    // TRIAGE PHASE 2 AUTO-APPLY: GREEN only, and only after the adapted
    // plan itself is built and re-checked. A shadow GREEN prediction is
    // never applied on its own: buildAdaptedPlan runs, its flags feed
    // classifyFollowUp again, and decideFollowUpAutoApply gates the merge.
    // Any error here leaves the check-in PENDING_REVIEW and never touches
    // the 201 response; the program is only updated after the gate passes,
    // and the check-in is only marked AUTO_APPLIED after that update.
    try {
      // P1-B10: no adaptation after a cycle ends. Submission still works
      // as review + notes (the 201 above already saved it); only the
      // adaptation is held, with a flag naming the new cycle the coach
      // must start. Without this, the last week was rewritten forever.
      const cycleForEndedCheck = activeProgram ? resolveTrainingCycleStatus(activeProgram) : null;
      const cycleEnded = cycleForEndedCheck?.status === CYCLE_STATUS.ENDED;
      if (analysisOutput.triage?.tier === "GREEN" && activeProgram && !checkin.adapted_program_id && cycleEnded) {
        analysisOutput.cycle_ended_hold = {
          needs_new_cycle: true,
          status: cycleForEndedCheck.status,
          message_ar: cycleForEndedCheck.message_ar || "انتهت الدورة التدريبية الحالية؛ لا يمكن تكييف أسبوع جديد حتى يبدأ الكوتش دورة جديدة.",
        };
        await checkin.update({ analysis_output: { ...analysisOutput } });
      }
      if (analysisOutput.triage?.tier === "GREEN" && activeProgram && !checkin.adapted_program_id && !cycleEnded) {
        const progData = typeof activeProgram.program_data === "string"
          ? JSON.parse(activeProgram.program_data)
          : JSON.parse(JSON.stringify(activeProgram.program_data || {}));
        const cycle = cycleForEndedCheck;
        const cycleWeek = Math.min(cycle.current_week, Math.max(1, cycle.total_weeks - 1));
        const bio = checkin.biofeedback || {};
        const painReports = Array.isArray(checkin.pain_reports) ? checkin.pain_reports : [];
        const firstPain = painReports[0] || {};
        const jointLocation = firstPain.location || firstPain.joint || bio.joint_pain_location || bio.joint_location || analysisOutput.joint_pain_location;
        const painScore = firstPain.score || firstPain.severity || bio.pain_score || analysisOutput.pain_score;
        const fatigueScore = bio.fatigue_score || bio.fatigue || analysisOutput.fatigue_score;
        const adapted = buildAdaptedPlan({
          currentMasterProgram: progData,
          checkinAnalysis: analysisOutput,
          options: {
            currentWeekNumber: cycleWeek,
            // P1-B10: the current check weight (never a default), ALL
            // pain reports (never just the first), and the streak stored
            // at submit time — the adaptation must see what the check-in
            // actually measured.
            weight_kg: checkin.average_weight_kg,
            pain_reports: painReports,
            consecutive_high_compliance_weeks: consecutiveHighComplianceWeeks,
            joint_pain_location: jointLocation,
            pain_score: painScore,
            accumulated_fatigue_score: fatigueScore,
            // B23-11: the date this score was measured — the new check-in's
            // own date, so the 7-day expiry reads it as fresh.
            fatigue_measured_at: checkin.createdAt || new Date().toISOString(),
            weeks_of_accumulated_training: cycle.current_week,
            isFemale: Boolean(userObj && String(userObj.gender).toLowerCase() === "female"),
            experience:
              progData.training_program?.experience ||
              progData.training_program?.experience_level ||
              progData.training?.experience ||
              progData.training?.experience_level ||
              progData.client_profile?.experience ||
              progData.client_profile?.experience_level ||
              progData.client?.experience ||
              progData.client?.experience_level ||
              progData.intake_decision?.profile?.experience ||
              undefined,
          },
        });
        // H1 (CB8): a diet-break week raises calories while the analysis
        // recommended a cut. The stored analysis must agree with what
        // was actually applied: the cut is deferred to the return week,
        // and the applied delta replaces the analysis delta on this row.
        if (adapted?.analysis_delta_override) {
          analysisOutput.suggested_calorie_delta = adapted.analysis_delta_override.applied_delta_kcal;
          analysisOutput.diet_break_analysis_note_ar = `تحليل المتابعة اقترح خفض ${Math.abs(adapted.analysis_delta_override.analysis_delta_kcal)} سعرة، لكن أسبوع استراحة الدايت رفع السعرات للصيانة؛ الخفض مؤجل للأسبوع القادم مع استئناف العجز.`;
        }
        if (adapted) {
          const baseTargets = baseTargetsFromProgram(progData);
          const derived = deriveEngineProposed({
            adapted,
            baseCaloriesKcal: baseTargets.baseCaloriesKcal,
            baseSteps: baseTargets.baseSteps,
          });
          const phase2Lockout = await getActiveClinicalLockout(targetUserId);
          let phase2MedicalReview = null;
          let phase2SafetyUnknown = false;
          try {
            phase2MedicalReview = await resolveIntakeMedicalReview(targetUserId);
          } catch (phase2MedicalError) {
            phase2SafetyUnknown = true;
          }
          const phase2Stages = [
            progData.nutrition_program?.stages,
            progData.nutrition?.stages,
            progData.stages,
          ];
          const phase2Withheld = phase2Stages.some(
            (stages) =>
              stages &&
              typeof stages === "object" &&
              (stages.energy_target?.status === "WITHHELD" ||
                stages.macro_targets?.status === "WITHHELD"),
          );
          // B23-12: same H4 read as the shadow triage — the recheck must
          // see the locked plan too, or the merge would run on a YELLOW file.
          const phase2PlanLocked = isProgramClinicallyLocked(progData);
          const recheckedTriage = classifyFollowUp({
            analysis_status: analysisOutput.analysis_status,
            analysis: analysisOutput,
            // B2-3: null passes through (see shadow triage above).
            adherence_percent: parsedAdherence,
            weight_change_percent: analysisOutput.weight_change_percent,
            max_pain_level: maxPainLevel,
            flagged_pains: evalInput.pain_reports,
            clinical_lockout: phase2Lockout,
            medical_review_required: phase2MedicalReview
              ? phase2MedicalReview.required === true
              : null,
            clinical_alert: analysisOutput.clinical_alert ?? null,
            previous_analysis_status: previousCheckin?.analysis_status ?? null,
            deficit_locked:
              analysisOutput.female_cycle_buffer?.deficit_adjustment_locked === true,
            safety_signals_unknown: phase2SafetyUnknown,
            withheld_stage: phase2Withheld,
            plan_locked: phase2PlanLocked,
            proposed: derived.proposed,
          });
          if (recheckedTriage.tier !== "GREEN") {
            await checkin.update({ analysis_output: { ...analysisOutput, triage: recheckedTriage } });
            analysisOutput.triage = recheckedTriage;
          } else {
            const gate = decideFollowUpAutoApply({
              triage: recheckedTriage,
              adapted,
              baseCaloriesKcal: baseTargets.baseCaloriesKcal,
              baseSteps: baseTargets.baseSteps,
              alreadyApplied: false,
              withheldStage: phase2Withheld,
            });
            const mergedProgramData = gate.eligible ? mergeAdaptedPlanIntoProgram(progData, adapted, null) : null;
            // The merged plan passes the same checks as any other save onto the live plan.
            if (mergedProgramData) refreshStoredCulinaryPreflight(mergedProgramData);
            const refusal = mergedProgramData ? await refusePlanDelivery(targetUserId, mergedProgramData) : null;
            if (gate.eligible && !refusal) {
              const appliedTriage = {
                ...recheckedTriage,
                auto_apply: {
                  applied_at: new Date().toISOString(),
                  program_id: activeProgram.id,
                  adapted_week: adapted.adapted_week_number,
                  calorie_delta: gate.calorie_delta,
                  steps_delta: gate.steps_delta,
                },
              };
              // Atomic apply: program, waiting draft and check-in update in
              // one transaction, so a failure in any step rolls all of them
              // back instead of leaving a changed program behind a still
              // pending check-in that a later coach approval would merge again.
              await sequelize.transaction(async (t) => {
                // P0-A12 stage 3: bump the version with the merge, so the
                // client meal cache (keyed on version) drops stale meals.
                await activeProgram.update({ program_data: mergedProgramData, version: (Number(activeProgram.version) || 1) + 1 }, { transaction: t });
                const waitingDraft = await Program.findOne({ where: { user_id: targetUserId, status: "DRAFT" }, order: [["id", "DESC"]], transaction: t });
                if (waitingDraft && waitingDraft.id !== activeProgram.id && Number(waitingDraft.id) > Number(activeProgram.id) && waitingDraft.program_data) {
                  const draftData = JSON.parse(JSON.stringify(waitingDraft.program_data));
                  if (mergedProgramData.nutrition) draftData.nutrition = mergedProgramData.nutrition;
                  if (mergedProgramData.nutrition_program) draftData.nutrition_program = mergedProgramData.nutrition_program;
                  await waitingDraft.update({ program_data: draftData }, { transaction: t });
                }
                await checkin.update({
                  status: "AUTO_APPLIED",
                  adapted_program_id: activeProgram.id,
                  analysis_output: { ...analysisOutput, triage: appliedTriage },
                }, { transaction: t });
              });
              checkin.status = "AUTO_APPLIED";
              checkin.adapted_program_id = activeProgram.id;
              analysisOutput.triage = appliedTriage;
            } else {
              // Gate refused an otherwise GREEN re-check (deload and refeed
              // are engine-only flags the classifier does not carry): the
              // stored triage must become YELLOW with the blocked reasons,
              // never stay GREEN in the coach digest.
              const blockedTriage = buildBlockedTriage({
                triage: recheckedTriage,
                blockedReasons: refusal ? ["PLAN_NOT_SERVABLE"] : gate.blocked_reasons,
              });
              await checkin.update({ analysis_output: { ...analysisOutput, triage: blockedTriage } });
              analysisOutput.triage = blockedTriage;
            }
          }
        }
      }
    } catch (phase2Error) {
      console.error(
        "Triage Phase 2 auto-apply failed (check-in stays PENDING_REVIEW):",
        phase2Error,
      );
    }
    // END TRIAGE PHASE 2

    return res.status(201).json({
      success: true,
      message: isResubmitOfPending
        ? "Check-in updated and resubmitted successfully"
        : "Check-in evaluated and saved successfully",
      resubmitted: isResubmitOfPending,
      checkin,
      photos: savedPhotos,
      analysis: analysisOutput,
    });
  } catch (error) {
    if (error?.name === "SequelizeUniqueConstraintError" || error?.original?.code === "ER_DUP_ENTRY" || error?.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        success: false,
        error: "تم إرسال متابعة لنفس الأسبوع مسبقاً، قيد التفرد يمنع تسجيل متابعة مكررة",
        code: "DUPLICATE_CHECKIN_SUBMISSION",
      });
    }
    console.error("Error evaluating check-in:", error);
    return res.status(500).json({ success: false, error: safeCheckinErrorMessage(error) });
  }
}

/**
 * Coach decision on an early-deload recommendation: approve (7-day deload window starting now, shown in
 * the client app and used by the post-deload reset) or dismiss. Coaches and admins only.
 */
export async function decideDeload(req, res) {
  try {
    const requester = req.user?.role
      ? req.user
      : (req.user?.id ? await User.findByPk(req.user.id) : null);
    if (!requester || !['COACH', 'ADMIN'].includes(requester.role)) {
      return res.status(403).json({ success: false, error: "اعتماد الديلود متاح للكوتش فقط" });
    }
    const checkin = await CheckinSubmission.findByPk(req.params.checkinId);
    if (!checkin) {
      return res.status(404).json({ success: false, error: "المتابعة غير موجودة" });
    }
    const recommendation = checkin.analysis_output?.deload_recommendation || {};
    const decision = buildDeloadDecision({
      approved: req.body?.approve === true,
      reason: recommendation.reason || 'PERFORMANCE_FATIGUE',
      affected_exercises: recommendation.affected_exercises || [],
      approved_by: requester.id,
    });
    checkin.analysis_output = { ...(checkin.analysis_output || {}), deload_decision: decision };
    if (typeof checkin.changed === "function") checkin.changed("analysis_output", true);
    await checkin.save();
    return res.status(200).json({ success: true, deload_decision: decision, progression: await loadProgressionState(checkin.user_id) });
  } catch (error) {
    console.error("Error deciding deload:", error);
    return res.status(500).json({ success: false, error: safeCheckinErrorMessage(error) });
  }
}

/**
 * Get client check-in history
 */
export async function getClientCheckins(req, res) {
  try {
    const { userId } = req.params;
    const cleanCode = normalizeClientCode(userId);
    let userObj = await User.findOne({ where: { client_code: cleanCode } });
    if (!userObj && !isNaN(cleanCode)) {
      userObj = await User.findByPk(parseInt(cleanCode, 10));
    }
    const resolvedId = userObj ? userObj.id : (!isNaN(cleanCode) ? parseInt(cleanCode, 10) : null);
    if (!resolvedId) {
      return res.status(404).json({ success: false, error: "Client not found" });
    }

    // فحص الملكية: المتدرب يطّلع على سجل متابعاته وصوره فقط، والمدرب له حق الوصول لكافة السجلات
    if (req.user && req.user.id !== resolvedId) {
      const requester = await User.findByPk(req.user.id);
      const isCoach = requester && (requester.role === 'COACH' || requester.role === 'ADMIN');
      if (!isCoach) {
        return res.status(403).json({ success: false, error: "غير مصرح لك بعرض متابعات متدرب آخر" });
      }
    }

    const checkins = await CheckinSubmission.findAll({
      where: { user_id: resolvedId },
      order: [["week_number", "DESC"], ["id", "DESC"]],
    });

    const photos = await ProgressPhoto.findAll({
      where: { user_id: resolvedId },
      order: [["createdAt", "DESC"]],
    });

    return res.status(200).json({
      success: true,
      user: userObj,
      checkins,
      photos
    });
  } catch (error) {
    return res.status(500).json({ success: false, error: safeCheckinErrorMessage(error) });
  }
}

/**
 * Update and correct check-in measurements with authoritative cascade and audit trail.
 * Solves Competitor Disconnect (WF26-06 to WF26-09 & B-06).
 * Ensures weight, waist, and hip corrections propagate to:
 * 1. CheckinSubmission record and delta calculations.
 * 2. Active Program client_profile (for latest checkin).
 * 3. Audit trail stored in analysis_output.measurement_corrections.
 */
export async function updateCheckinMeasurements(req, res) {
  try {
    if ('user' in req || req.headers) {
      const requester = req.user?.role
        ? req.user
        : (req.user?.id ? await User.findByPk(req.user.id) : null);
      if (requester && !['COACH', 'ADMIN'].includes(requester.role)) {
        return res.status(403).json({ success: false, error: "تعديل القياسات مصرح به للمدربين فقط" });
      }
    }

    const { checkinId } = req.params;
    const checkin = await CheckinSubmission.findByPk(checkinId);
    if (!checkin) {
      return res.status(404).json({ success: false, error: "لم يتم العثور على سجل المتابعة" });
    }

    const {
      average_weight_kg,
      weight_kg,
      waist_circumference_cm,
      hip_circumference_cm,
      daily_weights_kg,
      correction_reason
    } = req.body;

    const newWeightRaw = average_weight_kg !== undefined ? average_weight_kg : weight_kg;
    let parsedWeight = null;
    if (newWeightRaw !== undefined && newWeightRaw !== null) {
      parsedWeight = typeof newWeightRaw === 'number' ? newWeightRaw : parseFloat(newWeightRaw);
      if (isNaN(parsedWeight) || parsedWeight <= 20 || parsedWeight > 300) {
        return res.status(400).json({ success: false, error: "يجب إدخال وزن حقيقي وصالح بين 20 و 300 كجم" });
      }
      parsedWeight = Math.round(parsedWeight * 100) / 100;
    }

    let parsedWaist = undefined;
    if (waist_circumference_cm !== undefined) {
      const pw = typeof waist_circumference_cm === 'number' ? waist_circumference_cm : parseFloat(waist_circumference_cm);
      parsedWaist = (!isNaN(pw) && pw > 0) ? Math.round(pw * 10) / 10 : null;
    }

    let parsedHip = undefined;
    if (hip_circumference_cm !== undefined) {
      const ph = typeof hip_circumference_cm === 'number' ? hip_circumference_cm : parseFloat(hip_circumference_cm);
      parsedHip = (!isNaN(ph) && ph > 0) ? Math.round(ph * 10) / 10 : null;
    }

    const oldWeight = checkin.average_weight_kg;
    const oldWaist = checkin.waist_circumference_cm;
    const effectiveWeight = parsedWeight !== null ? parsedWeight : oldWeight;

    // Load all user checkins to resolve sequence and recompute deltas
    const allCheckins = await CheckinSubmission.findAll({
      where: { user_id: checkin.user_id },
      order: [["week_number", "ASC"]]
    });

    const currentIndex = allCheckins.findIndex(c => c.id === checkin.id);
    const prevCheckin = currentIndex > 0 ? allCheckins[currentIndex - 1] : null;
    const nextCheckin = (currentIndex >= 0 && currentIndex < allCheckins.length - 1) ? allCheckins[currentIndex + 1] : null;
    const isLatest = currentIndex === allCheckins.length - 1 || currentIndex === -1;

    let newWeightDelta = 0;
    if (prevCheckin && prevCheckin.average_weight_kg) {
      newWeightDelta = Math.round((effectiveWeight - prevCheckin.average_weight_kg) * 100) / 100;
    }

    // Apply updates to current checkin
    if (parsedWeight !== null) {
      checkin.average_weight_kg = parsedWeight;
      checkin.weight_change_kg = newWeightDelta;
      if (Array.isArray(daily_weights_kg) && daily_weights_kg.length === 7) {
        checkin.daily_weights_kg = daily_weights_kg.map(w => Number(w));
      } else {
        checkin.daily_weights_kg = [parsedWeight];
      }
    }

    if (parsedWaist !== undefined) {
      checkin.waist_circumference_cm = parsedWaist;
    }

    // Append to immutable audit trail inside analysis_output
    const analysisObj = typeof checkin.analysis_output === 'string'
      ? JSON.parse(checkin.analysis_output)
      : (checkin.analysis_output || {});

    const history = Array.isArray(analysisObj.measurement_corrections)
      ? [...analysisObj.measurement_corrections]
      : [];

    const auditEntry = {
      previous_weight_kg: oldWeight,
      corrected_weight_kg: effectiveWeight,
      previous_waist_cm: oldWaist,
      corrected_waist_cm: checkin.waist_circumference_cm,
      previous_hip_cm: analysisObj.hip_circumference_cm || null,
      corrected_hip_cm: parsedHip !== undefined ? parsedHip : (analysisObj.hip_circumference_cm || null),
      corrected_by: req.user?.id || 'COACH',
      corrected_at: new Date().toISOString(),
      reason: String(correction_reason || 'تصحيح قراءة القياس بواسطة الكوتش').trim()
    };
    history.push(auditEntry);

    analysisObj.measurement_corrections = history;
    analysisObj.is_measurement_corrected = true;
    analysisObj.latest_corrected_weight = effectiveWeight;
    analysisObj.weight_change_kg = newWeightDelta;
    if (parsedWaist !== undefined) analysisObj.waist_circumference_cm = checkin.waist_circumference_cm;
    if (parsedHip !== undefined) analysisObj.hip_circumference_cm = parsedHip;

    // P1-B10: re-evaluate on correction. A typo fix used to change the
    // stored weight while the stored verdict (status, deltas, alerts,
    // triage input) kept describing the typo — the coach saw a corrected
    // number with a stale conclusion. The corrected numbers now run
    // through the evaluation again, and the check-in is flagged for
    // re-review: triage computed from the old numbers is stale by
    // definition. SAFETY INVARIANT: if the original analysis carried a
    // clinical lock or a cardiac flag, the re-evaluation must NOT clear
    // it — the original notes/cardiac inputs are not stored on the row,
    // so a re-run cannot reconstruct them, and a weight typo fix must
    // never unlock a cardiac client. In that case the original status,
    // lock and directive are preserved and only the measurement fields
    // are refreshed. For an AUTO_APPLIED row the flag is all that
    // happens: the applied program is never silently rewritten by a
    // correction (owner Q5 — whether re-running should update an applied
    // program — stays open).
    const originallyLocked = analysisObj.training_locked === true
      || analysisObj.analysis_status === "CRITICAL_CARDIAC_FLAG";
    try {
      const reevalInput = buildReevaluationInput({
        checkin,
        prevCheckin,
        primaryGoal: await resolveClientPrimaryGoal(checkin.user_id).catch(() => analysisObj.primary_goal || null),
        isFemale: await resolveClientIsFemale(checkin.user_id).catch(() => (analysisObj.is_female ?? null)),
      });
      const reevaluated = evaluateCheckin(reevalInput);
      analysisObj.weight_change_kg = reevaluated.weight_change_kg;
      analysisObj.weight_change_percent = reevaluated.weight_change_percent;
      analysisObj.waist_change_cm = reevaluated.waist_change_cm;
      analysisObj.hip_change_cm = reevaluated.hip_change_cm;
      analysisObj.is_rapid_loss = reevaluated.is_rapid_loss;
      if (!originallyLocked) {
        analysisObj.analysis_status = reevaluated.analysis_status;
        analysisObj.suggested_calorie_delta = reevaluated.suggested_calorie_delta;
        analysisObj.suggested_carb_delta_g = reevaluated.suggested_carb_delta_g;
        analysisObj.suggested_steps_delta = reevaluated.suggested_steps_delta;
        analysisObj.biofeedback_alerts = reevaluated.biofeedback_alerts;
        analysisObj.flagged_pains = reevaluated.flagged_pains;
        // B2-3: keep the unknown-adherence flag visible after a
        // correction (same display-fidelity gap as biofeedback_without_level
        // today — not safety: review is forced and deltas are 0 anyway).
        analysisObj.adherence_without_level = reevaluated.adherence_without_level;
        analysisObj.recommendations_ar = reevaluated.recommendations_ar;
        analysisObj.recommendations_en = reevaluated.recommendations_en;
        analysisObj.training_locked = reevaluated.training_locked;
        analysisObj.emergency_directive_ar = reevaluated.emergency_directive_ar;
        analysisObj.emergency_directive_en = reevaluated.emergency_directive_en;
      }
    } catch (reevalError) {
      console.error("P1-B10 correction re-evaluation failed (flags still set):", reevalError?.message || reevalError);
    }
    analysisObj.requires_coach_review = true;
    analysisObj.measurement_corrected_re_review = true;
    analysisObj.re_review_required = true;
    analysisObj.triage_stale_after_correction = true;

    checkin.analysis_output = analysisObj;
    checkin.changed('analysis_output', true);
    await checkin.save();

    // Cascade delta to the subsequent checkin if present
    if (nextCheckin && nextCheckin.average_weight_kg) {
      nextCheckin.weight_change_kg = Math.round((nextCheckin.average_weight_kg - effectiveWeight) * 100) / 100;
      const nextAnalysis = typeof nextCheckin.analysis_output === 'string'
        ? JSON.parse(nextCheckin.analysis_output)
        : (nextCheckin.analysis_output || {});
      nextAnalysis.weight_change_kg = nextCheckin.weight_change_kg;
      // P1-B10: the percent moves with the kg delta (same formula as the
      // evaluation), otherwise the next check-in keeps a percent computed
      // against the uncorrected weight.
      nextAnalysis.weight_change_percent = effectiveWeight > 0
        ? Math.round((nextCheckin.weight_change_kg / effectiveWeight) * 10000) / 100
        : nextAnalysis.weight_change_percent;
      // B10-5 (#12): re-evaluate the next row the same way as the
      // corrected row. Updating only the deltas left the next row's
      // verdict (status, alerts, triage input) describing the
      // pre-correction weight — the coach saw a corrected delta with a
      // stale conclusion. The same safety invariant applies: a clinical
      // lock / cardiac flag on the next row is never cleared by a weight
      // correction (its original inputs are not stored either), and the
      // stored triage is flagged stale, never silently rewritten.
      const nextOriginallyLocked = nextAnalysis.training_locked === true
        || nextAnalysis.analysis_status === "CRITICAL_CARDIAC_FLAG";
      try {
        const nextReevalInput = buildReevaluationInput({
          checkin: nextCheckin,
          prevCheckin: checkin,
          primaryGoal: await resolveClientPrimaryGoal(nextCheckin.user_id).catch(() => nextAnalysis.primary_goal || null),
          isFemale: await resolveClientIsFemale(nextCheckin.user_id).catch(() => (nextAnalysis.is_female ?? null)),
        });
        const nextReevaluated = evaluateCheckin(nextReevalInput);
        nextAnalysis.weight_change_kg = nextReevaluated.weight_change_kg;
        nextAnalysis.weight_change_percent = nextReevaluated.weight_change_percent;
        nextAnalysis.waist_change_cm = nextReevaluated.waist_change_cm;
        nextAnalysis.hip_change_cm = nextReevaluated.hip_change_cm;
        nextAnalysis.is_rapid_loss = nextReevaluated.is_rapid_loss;
        if (!nextOriginallyLocked) {
          nextAnalysis.analysis_status = nextReevaluated.analysis_status;
          nextAnalysis.suggested_calorie_delta = nextReevaluated.suggested_calorie_delta;
          nextAnalysis.suggested_carb_delta_g = nextReevaluated.suggested_carb_delta_g;
          nextAnalysis.suggested_steps_delta = nextReevaluated.suggested_steps_delta;
          nextAnalysis.biofeedback_alerts = nextReevaluated.biofeedback_alerts;
          nextAnalysis.flagged_pains = nextReevaluated.flagged_pains;
          nextAnalysis.adherence_without_level = nextReevaluated.adherence_without_level;
          nextAnalysis.recommendations_ar = nextReevaluated.recommendations_ar;
          nextAnalysis.recommendations_en = nextReevaluated.recommendations_en;
          nextAnalysis.training_locked = nextReevaluated.training_locked;
          nextAnalysis.emergency_directive_ar = nextReevaluated.emergency_directive_ar;
          nextAnalysis.emergency_directive_en = nextReevaluated.emergency_directive_en;
        }
      } catch (nextReevalError) {
        console.error("B10-5 next-row re-evaluation failed (flags still set):", nextReevalError?.message || nextReevalError);
      }
      nextAnalysis.requires_coach_review = true;
      nextAnalysis.measurement_corrected_re_review = true;
      nextAnalysis.re_review_required = true;
      nextAnalysis.triage_stale_after_correction = true;
      nextCheckin.analysis_output = nextAnalysis;
      nextCheckin.changed('analysis_output', true);
      await nextCheckin.save();
    }

    // Synchronize Trainee's Active Program client_profile if this is the latest checkin
    let programUpdated = false;
    if (isLatest) {
      const activeProg = await Program.findOne({
        where: { user_id: checkin.user_id, status: "ACTIVE" },
        order: [["id", "DESC"]]
      });
      if (activeProg) {
        const pData = typeof activeProg.program_data === 'string'
          ? JSON.parse(activeProg.program_data)
          : (activeProg.program_data || {});
        if (!pData.client_profile) pData.client_profile = {};
        if (parsedWeight !== null) {
          await keepStartingWeight(pData.client_profile, checkin.user_id);
          pData.client_profile.weight = parsedWeight;
          pData.client_profile.weight_kg = parsedWeight;
          pData.client_profile.latest_checkin_weight = parsedWeight;
        }
        if (parsedWaist !== undefined && parsedWaist !== null) {
          pData.client_profile.waist_cm = parsedWaist;
        }
        pData.client_profile.measurement_source = {
          source: 'CHECKIN',
          week_number: checkin.week_number,
          checkin_id: checkin.id,
          is_corrected: true,
          updated_at: auditEntry.corrected_at
        };
        activeProg.program_data = pData;
        activeProg.changed('program_data', true);
        await activeProg.save();
        programUpdated = true;
      }
    }

    recordAuditEvent({
      event: "MEASUREMENT_CORRECTION",
      req,
      status: "SUCCESS",
      userId: req.user?.id || 'COACH',
      userRole: req.user?.role || 'COACH',
      details: {
        checkin_id: checkin.id,
        target_user_id: checkin.user_id,
        previous_weight_kg: oldWeight,
        corrected_weight_kg: effectiveWeight,
        previous_waist_cm: oldWaist,
        corrected_waist_cm: checkin.waist_circumference_cm,
        reason: auditEntry.reason
      }
    });

    return res.status(200).json({
      success: true,
      message: "تم حفظ وتوثيق قياسات المتابعة وتزامنها مع ملف المتدرب بنجاح",
      checkin,
      is_latest_measurement: isLatest,
      program_updated: programUpdated,
      audit: auditEntry
    });
  } catch (error) {
    console.error("Error updating checkin measurements:", error);
    return res.status(500).json({ success: false, error: safeCheckinErrorMessage(error) });
  }
}

/**
 * P0-A6: read the four macro targets from a program object across the
 * known schema shapes, for audit old/new values. Returns null for a
 * missing field (never an invented number).
 */
function readProgramMacroTargets(programData) {
  const macroTargets = programData?.nutrition_program?.macro_targets || null;
  const targets = programData?.nutrition_program?.targets || programData?.nutrition?.targets || null;
  const num = (v) => (v === null || v === undefined || v === "" ? null : (Number.isFinite(Number(v)) ? Number(v) : null));
  return {
    calories: num(macroTargets?.calories_kcal ?? targets?.target_calories_kcal ?? targets?.calories_kcal ?? targets?.calories),
    protein: num(macroTargets?.protein_g ?? macroTargets?.total_protein_g ?? targets?.protein_g ?? targets?.protein),
    carbs: num(macroTargets?.carbohydrate_g ?? macroTargets?.carb_g ?? targets?.carbohydrate_g ?? targets?.carb_g ?? targets?.carbs),
    fats: num(macroTargets?.fat_g ?? macroTargets?.total_fat_g ?? targets?.fat_g ?? targets?.fats),
  };
}

/**
 * client_profile.weight_kg means "current weight" and check-ins overwrite it,
 * so the starting weight is stored once, before the first overwrite: the intake
 * weight, else the profile weight as long as no check-in has written it.
 */
async function keepStartingWeight(clientProfile, userId) {
  if (Number(clientProfile.starting_weight) > 0) return;
  const answers = await loadLatestIntakeAnswers(userId).catch(() => null);
  const intakeWeight = Number(answers?.body?.weightKg ?? answers?.weight_kg ?? answers?.body?.weight_kg);
  const fromCheckin = clientProfile.measurement_source?.source === "CHECKIN"
    || clientProfile.latest_checkin_weight !== undefined;
  const start = intakeWeight > 0 ? intakeWeight
    : (fromCheckin ? NaN : Number(clientProfile.weight_kg ?? clientProfile.weight));
  if (start > 0) clientProfile.starting_weight = start;
}

/**
 * C38 (batch 25): an approved check-in's measurements reach the client
 * file. When the approved check-in is the latest one for the client, its
 * weight and waist are written into the ACTIVE program — both the
 * client_profile (same cascade updateCheckinMeasurements applies on a
 * coach correction) and the editor-written client block the panel and the
 * plan file read first — so every reader sees the approved numbers
 * instead of the frozen generation-time ones. An older check-in approved
 * late never regresses newer measurements. Best effort by design: a sync
 * failure is logged and never fails the approval itself, because the
 * serve path also resolves the latest approved check-in directly.
 */
async function syncApprovedCheckinMeasurementsToProgram(userId, checkin) {
  try {
    const latest = await CheckinSubmission.findOne({
      where: { user_id: userId },
      order: [["week_number", "DESC"], ["id", "DESC"]],
      attributes: ["id"],
    });
    if (!latest || latest.id !== checkin.id) return false;
    const activeProg = await Program.findOne({
      where: { user_id: userId, status: "ACTIVE" },
      order: [["id", "DESC"]],
    });
    if (!activeProg) return false;
    const pData = JSON.parse(JSON.stringify(activeProg.program_data || {}));
    if (!pData.client_profile) pData.client_profile = {};
    const weight = Number(checkin.average_weight_kg);
    if (Number.isFinite(weight) && weight > 0) {
      await keepStartingWeight(pData.client_profile, userId);
      pData.client_profile.weight = weight;
      pData.client_profile.weight_kg = weight;
      pData.client_profile.latest_checkin_weight = weight;
      if (!pData.client) pData.client = {};
      pData.client.weight_kg = weight;
    }
    const waist = Number(checkin.waist_circumference_cm);
    if (Number.isFinite(waist) && waist > 0) {
      pData.client_profile.waist_cm = waist;
      if (!pData.client) pData.client = {};
      pData.client.waist_cm = waist;
    }
    pData.client_profile.measurement_source = {
      source: "CHECKIN",
      week_number: checkin.week_number,
      checkin_id: checkin.id,
      is_corrected: false,
      updated_at: new Date().toISOString(),
    };
    activeProg.program_data = pData;
    activeProg.changed("program_data", true);
    await activeProg.save();
    return true;
  } catch (syncError) {
    console.warn("C38: approved-measurement sync failed:", syncError?.message || syncError);
    return false;
  }
}

/**
 * 1-Click Coach Approval and Program Auto-Regulation
 */
export async function approveCheckin(req, res) {
  try {
    if ('user' in req || req.headers) {
      const requester = req.user?.role
        ? req.user
        : (req.user?.id ? await User.findByPk(req.user.id) : null);
      if (!requester || !['COACH', 'ADMIN'].includes(requester.role)) {
        return res.status(403).json({ success: false, error: "اعتماد المتابعة متاح للكوتش فقط" });
      }
    }

    const { checkinId } = req.params;
    const {
      coach_notes,
      custom_macros,
      apply_program_adaptation,
      // P1-B11: the deload decision travels inside the approval payload so
      // the check-in record traces the combination (deload decided +
      // approved) instead of leaving it on a separate card decision.
      deload_decision,
      // P1-B10: coach "apply despite lateness" action. The requester is
      // already restricted to COACH/ADMIN by the guard above.
      apply_despite_staleness
    } = req.body;

    const checkin = await CheckinSubmission.findByPk(checkinId);
    if (!checkin) {
      return res.status(404).json({ success: false, error: "Check-in not found" });
    }

    // P0-A12 stage 1: status guard. Only a PENDING_REVIEW row — or an
    // AUTO_APPLIED row — may be approved. H6 (B-API-2): a GREEN check-in
    // auto-applies at submit by the locked P1-B10 design, so its row is
    // AUTO_APPLIED, not PENDING_REVIEW; the coach's approve action must
    // still work on it as a review-only approval (notes saved, status ->
    // APPROVED, no re-merge: requestedAdaptation below is already false
    // for an already-adapted row without custom macros, so the
    // double-merge protection still holds). An APPROVED row still 409s:
    // it is genuinely approved already. Without this, an auto-applied
    // row sat in the coach's queue (the pending endpoint returned
    // status != APPROVED, which includes AUTO_APPLIED) and approving it
    // again merged the same adaptation a second time — week counter and
    // targets re-applied. A second approval is rejected, never merged.
    if (checkin.status !== "PENDING_REVIEW" && checkin.status !== "AUTO_APPLIED") {
      return res.status(409).json({
        success: false,
        error: "هذه المتابعة اعتُمدت من قبل ولا يمكن اعتمادها مرة أخرى؛ اعتماد ثانٍ كان سيُدمج نفس التعديل مرتين",
        code: "CHECKIN_NOT_PENDING",
        checkin_status: checkin.status,
      });
    }

    const latestProgram = await findPlanInUse(checkin.user_id);

    // الفصل التام بين مراجعة المتابعة وتعديل البرامج:
    // لا يتم تعديل البرنامج إلا بطلب صريح معتمد من المدرب (apply_program_adaptation: true)
    // أو عند إرسال تعديل ماكروز صريح ما لم يحدد المدرب عدم التعديل صراحة (apply_program_adaptation === false)
    const hasCustomMacros = Boolean(custom_macros && typeof custom_macros === "object" && Object.keys(custom_macros).length > 0);
    const alreadyAdaptedForThisCheckin = Boolean(checkin.adapted_program_id);
    const requestedAdaptation =
      (apply_program_adaptation === true && (!alreadyAdaptedForThisCheckin || hasCustomMacros)) ||
      (hasCustomMacros && apply_program_adaptation !== false);

    // Phase 3 safety rule, zero stale adaptation merge: a stale check-in
    // is approved as review-and-note only, never merged into the current
    // program, because its analysis is old and its deltas no longer
    // describe the client's current state. The check-in itself is still
    // approved and the coach notes are still saved; only the program
    // merge is blocked. A missing user or missing cadence fails safe in
    // the classifier (no stale flag), so it does not block here.
    let staleApproval = null;
    let staleCheckFailed = false;
    try {
      const approvalUser = await User.findByPk(checkin.user_id);
      const stale = classifyStalePending(
        {
          status: checkin.status,
          created_at: checkin.createdAt || null,
          package_cadence_days: followUpCadenceDays(approvalUser),
          client_active: approvalUser ? isSubscriptionRunning(approvalUser) : null,
          program_superseded: Boolean(
            checkin.adapted_program_id && latestProgram && checkin.adapted_program_id !== latestProgram.id,
          ),
        },
        new Date(),
      );
      if (stale.is_stale) staleApproval = stale;
    } catch (staleCheckError) {
      // P1-B10: a failed stale check used to 500 the whole approval, so
      // the coach could not even save notes. The failure is recorded and
      // the approval proceeds as review-only below (notes saved, no
      // merge): failing closed on the merge, not on the coach's work.
      console.error("Stale check failed in approveCheckin:", staleCheckError.message);
      staleCheckFailed = true;
    }
    // P1-B10: the coach may explicitly override a stale block, and the
    // override is audited below. Without the flag, a stale check-in — or
    // one whose staleness could not even be checked — is review-only.
    const staleOverrideApplied = apply_despite_staleness === true && Boolean(staleApproval) && requestedAdaptation;
    const blockedStaleAdaptation = Boolean((staleApproval || staleCheckFailed) && requestedAdaptation && !staleOverrideApplied);
    // P1-B10: no adaptation after a cycle ends. The submission is still
    // approved as review + notes; only the program merge is blocked,
    // because adapting the last week again would rewrite it forever.
    const approveCycle = latestProgram ? resolveTrainingCycleStatus(latestProgram) : null;
    const blockedCycleEndedAdaptation = approveCycle?.status === CYCLE_STATUS.ENDED && requestedAdaptation;
    // B23-12: a clinically locked client is review-only — the plan stops
    // until the coach reviews it (unlock with medical clearance via
    // unlockClinicalSafety, or review the withheld program itself), and
    // only then adapts. Lock A is a prior clinical lockout; Lock B is
    // the H4 withheld-plan signals on the active program. There is no
    // override: the custom-macros default must not adapt a locked
    // client either way. The H4 PROGRAM_WITHHELD 409 stays as the
    // backstop for a merge that reaches it anyway.
    const approvalLockout = await getActiveClinicalLockout(checkin.user_id);
    const approvalPlanLocked = isProgramClinicallyLocked(latestProgram?.program_data);
    const blockedLockedAdaptation = Boolean(requestedAdaptation) && (approvalLockout?.locked === true || approvalPlanLocked);
    const shouldAdaptProgram = requestedAdaptation && !blockedStaleAdaptation && !blockedCycleEndedAdaptation && !blockedLockedAdaptation;

    // P0-A12: carried out of the adaptation block into the transaction
    // below (null when this approval merges nothing).
    let pendingMerge = null;
    let safetyCorrectionApplied = false;

    if (shouldAdaptProgram && latestProgram && latestProgram.program_data) {
      const progData = typeof latestProgram.program_data === "string"
        ? JSON.parse(latestProgram.program_data)
        : JSON.parse(JSON.stringify(latestProgram.program_data));

      let adapted = null;
      let adaptationFailed = false;
      let adaptationErrorCode = null;
      let adaptationErrorMessage = null;
      try {
        const bio = checkin.biofeedback || {};
        const painReports = Array.isArray(checkin.pain_reports) ? checkin.pain_reports : [];
        const firstPain = painReports[0] || {};
        const jointLocation = firstPain.location || firstPain.joint || bio.joint_pain_location || bio.joint_location || checkin.analysis_output?.joint_pain_location;
        const painScore = firstPain.score || firstPain.severity || bio.pain_score || checkin.analysis_output?.pain_score;
        const fatigueScore = bio.fatigue_score || bio.fatigue || checkin.analysis_output?.fatigue_score;

        // The check-in's week_number counts weeks of the whole subscription; the plan's weeks count
        // weeks of the current cycle. Passing the first as the second made the adaptation append
        // "week 14" to a five-week cycle on every check-in, so the cycle never ended, and turned
        // every week after the first month into a deload. The adapted week is always a week of this
        // cycle, never one past its end.
        const cycle = resolveTrainingCycleStatus(latestProgram);
        const cycleWeek = Math.min(cycle.current_week, Math.max(1, cycle.total_weeks - 1));
        adapted = buildAdaptedPlan({
          currentMasterProgram: progData,
          checkinAnalysis: checkin.analysis_output || {},
          options: {
            currentWeekNumber: cycleWeek,
            // P1-B10: same three inputs as Phase-2 — current check
            // weight, ALL pain reports, and the streak stored at submit
            // (never recomputed from possibly-changed history).
            weight_kg: checkin.average_weight_kg,
            pain_reports: painReports,
            consecutive_high_compliance_weeks: checkin.analysis_output?.consecutive_high_compliance_weeks,
            joint_pain_location: jointLocation,
            pain_score: painScore,
            accumulated_fatigue_score: fatigueScore,
            // B23-11: the date this score was measured — the stored
            // check-in's createdAt. A late approval must NOT refresh a
            // stale score: the expiry is read against this date.
            fatigue_measured_at: checkin.createdAt,
            weeks_of_accumulated_training: cycle.current_week,
            experience:
              progData.training_program?.experience ||
              progData.training_program?.experience_level ||
              progData.training?.experience ||
              progData.training?.experience_level ||
              progData.client_profile?.experience ||
              progData.client_profile?.experience_level ||
              progData.client?.experience ||
              progData.client?.experience_level ||
              progData.intake_decision?.profile?.experience ||
              undefined
          }
        });
      } catch (e) {
        console.warn("buildAdaptedPlan fallback in checkin.controller:", e.message);
        adaptationFailed = true;
        adaptationErrorCode = e?.code || null;
        adaptationErrorMessage = e?.message || null;
      }

      // P1-B10: unreadable base targets fail closed with a clear 409, not
      // a generic 500: the check-in stays PENDING_REVIEW and the coach
      // fixes the program targets in the editor, then re-approves. The
      // program is never computed against invented bases.
      if (adaptationErrorCode === "BASE_TARGETS_UNREADABLE" && !alreadyAdaptedForThisCheckin) {
        return res.status(409).json({
          success: false,
          error: adaptationErrorMessage || "أهداف الخطة الحالية غير مقروءة؛ لا يمكن اعتماد التكييف على أرقام مخترعة.",
          code: "BASE_TARGETS_UNREADABLE",
        });
      }

      // S3-6: a failed adaptation engine fails the approval instead of
      // silently merging the raw analysis_output as if it were an
      // adaptation result (suggested deltas with no adapted_nutrition,
      // no week discipline, no requires_coach_approval). Nothing has
      // been written yet, so the check-in stays PENDING_REVIEW and the
      // coach can retry. When this check-in was already adapted and only
      // custom macros are being re-applied, the engine result is
      // discarded by the merge below, so its failure does not block.
      if ((adaptationFailed || adapted == null) && !alreadyAdaptedForThisCheckin) {
        return res.status(500).json({
          success: false,
          error: "فشل حساب التكييف، لم يتم اعتماد المتابعة ولم يتغير البرنامج",
          code: "ADAPTATION_ENGINE_FAILED",
        });
      }

      // P0-A12 stage 7: the triage safety correction (+150) recorded for a
      // rapid-loss check-in evaporates when the adaptation branch returns
      // MAINTAIN (low adherence). Apply it here, on coach approval only,
      // unless the adaptation already applied a rapid-loss surplus (the
      // helper returns the adaptation untouched then, never double).
      // Skipped for already-adapted rows, whose merge input is {} below.
      if (!alreadyAdaptedForThisCheckin && adapted && typeof adapted === "object") {
        const storedTriage = checkin.analysis_output?.triage;
        if (storedTriage?.safety_correction) {
          // In effect either way: the helper applies it now, or the
          // engine's own rapid-loss branch already applied it (the
          // helper then returns the adaptation untouched, never double).
          const alreadyHadSurplus = adapted.adaptation_action === "INCREASE_CALORIES_RAPID_LOSS"
            || (adapted.adaptation_reasons || []).some((r) => r?.code === "RAPID_LOSS_SURPLUS_APPLIED");
          const corrected = applySafetyCorrectionToAdaptation(adapted, storedTriage);
          safetyCorrectionApplied = alreadyHadSurplus || corrected !== adapted;
          adapted = corrected;
        }
      }

      // H1 (CB8): same correction as the submit path — a diet-break
      // approval raises calories while the analysis recommended a cut,
      // so the stored analysis must carry the applied delta and the
      // deferral note instead of contradicting the program.
      if (!alreadyAdaptedForThisCheckin && adapted?.analysis_delta_override) {
        const prevAnalysis = (checkin.analysis_output && typeof checkin.analysis_output === "object")
          ? checkin.analysis_output
          : {};
        checkin.analysis_output = {
          ...prevAnalysis,
          suggested_calorie_delta: adapted.analysis_delta_override.applied_delta_kcal,
          diet_break_analysis_note_ar: `تحليل المتابعة اقترح خفض ${Math.abs(adapted.analysis_delta_override.analysis_delta_kcal)} سعرة، لكن أسبوع استراحة الدايت رفع السعرات للصيانة؛ الخفض مؤجل للأسبوع القادم مع استئناف العجز.`,
        };
      }

      // Safe, Deterministic, and Idempotent Non-Destructive Deep Merge.
      // S3-2: out-of-range custom macros are a coach-facing 400, not a 500:
      // nothing has been written yet at this point, so the coach fixes the
      // numbers and re-approves. H4: a withheld program is a coach-facing
      // 409, not a 500, for the same reason — the merge engine refuses it
      // and the coach reviews the program itself. Any other merge failure
      // still surfaces as a 500 through the outer handler catch.
      let mergedProgramData;
      let preMergeMacros = null;
      try {
        // P0-A6: snapshot the pre-merge targets for the override audit below.
        preMergeMacros = readProgramMacroTargets(progData);
        mergedProgramData = mergeAdaptedPlanIntoProgram(
          progData,
          alreadyAdaptedForThisCheckin ? {} : (adapted || checkin.analysis_output || {}),
          custom_macros
        );
      } catch (err) {
        if (err?.code === "CUSTOM_MACROS_OUT_OF_RANGE") {
          return res.status(400).json({ success: false, error: safeCheckinErrorMessage(err), code: err.code });
        }
        if (err?.code === "PROGRAM_WITHHELD") {
          return res.status(409).json({ success: false, error: safeCheckinErrorMessage(err), code: err.code });
        }
        throw err;
      }

      // The merged plan passes the same checks as any other save onto the live plan.
      refreshStoredCulinaryPreflight(mergedProgramData);
      const refusal = await refusePlanDelivery(checkin.user_id, mergedProgramData);
      if (refusal) {
        const details = (refusal.body.issues || []).slice(0, 3).map((i) => i.message_ar).join(" ");
        return res.status(refusal.status).json({
          success: false,
          ...refusal.body,
          error: [
            refusal.body.code === "SAFETY_CHECK_UNAVAILABLE"
              ? refusal.body.error
              : "الخطة بعد التعديل مش هتعدي فحص الأمان، فالمتابعة لسه مستنية ومفيش حاجة اتغيرت.",
            "قدامك حلين: صلّح الخطة في المحرر وبعدين اعتمد، أو اعتمد المتابعة كملاحظات بس من غير تعديل الخطة.",
            details,
          ].filter(Boolean).join(" "),
        });
      }

      // P0-A12 stages 1+3: nothing is written yet. The merge result is
      // carried out of the block; all three writes happen in the single
      // transaction below, and the program version bumps so the client
      // meal cache (keyed on version) drops the stale meals.
      pendingMerge = { mergedProgramData, preMergeMacros };
    }

    // P0-A12 stage 1: one transaction for program + waiting draft +
    // check-in, exactly like the auto-apply path. A failure in any step
    // rolls all of them back instead of leaving a changed program behind
    // a still-pending check-in that a later approval would merge again.
    await sequelize.transaction(async (t) => {
      if (pendingMerge && latestProgram) {
        await latestProgram.update({
          program_data: pendingMerge.mergedProgramData,
          version: (Number(latestProgram.version) || 1) + 1,
        }, { transaction: t });

        // The next cycle waiting as a draft was cloned before this check-in: give it the same food
        // targets, so publishing it does not take the client back to last week's calories.
        const waitingDraft = await Program.findOne({ where: { user_id: checkin.user_id, status: "DRAFT" }, order: [["id", "DESC"]], transaction: t });
        if (waitingDraft && waitingDraft.id !== latestProgram.id && Number(waitingDraft.id) > Number(latestProgram.id) && waitingDraft.program_data) {
          const draftData = JSON.parse(JSON.stringify(waitingDraft.program_data));
          if (pendingMerge.mergedProgramData.nutrition) draftData.nutrition = pendingMerge.mergedProgramData.nutrition;
          if (pendingMerge.mergedProgramData.nutrition_program) draftData.nutrition_program = pendingMerge.mergedProgramData.nutrition_program;
          await waitingDraft.update({ program_data: draftData }, { transaction: t });
        }
      }

      checkin.status = "APPROVED";
      if (coach_notes) checkin.coach_notes = coach_notes;
      // P1-B11: trace the deload state known at approval time on the
      // record itself. Only the three explicit states are stored; anything
      // else is ignored rather than recorded as a decision.
      if (["APPROVED", "DISMISSED", "UNDECIDED"].includes(deload_decision)) {
        const prevAnalysis = (checkin.analysis_output && typeof checkin.analysis_output === "object")
          ? checkin.analysis_output
          : {};
        checkin.analysis_output = { ...prevAnalysis, deload_decision_at_approval: deload_decision };
      }
      if (pendingMerge && latestProgram) checkin.adapted_program_id = latestProgram.id;
      await checkin.save({ transaction: t });
    });

    // C38 (batch 25): the approved measurements reach the client file —
    // independent of whether the program itself was adapted. Best effort:
    // the helper logs a sync failure and never fails the approval.
    await syncApprovedCheckinMeasurementsToProgram(checkin.user_id, checkin);

    // P0-A6: a manual macro change is audited with coach identity,
    // client, old/new values, and time (recordAuditEvent stamps the time
    // and the requesting coach from req). A pure engine adaptation is
    // not a manual change and is not logged here. This sits after the
    // transaction, so a stale-blocked approval (no merge) logs nothing,
    // exactly as before, and a rolled-back merge logs nothing either.
    // P1-B10: a stale override is audited with coach identity, check-in,
    // and the stale reasons that were overridden — the same pattern as
    // the macro override above.
    if (staleOverrideApplied && pendingMerge) {
      recordAuditEvent({
        event: "STALE_ADAPTATION_OVERRIDE",
        req,
        status: "SUCCESS",
        userId: req.user?.id || "COACH",
        userRole: req.user?.role || "COACH",
        details: {
          source: "checkin_approval",
          checkin_id: checkin.id,
          target_user_id: checkin.user_id,
          program_id: latestProgram.id,
          stale_reasons: [...(staleApproval?.stale_reasons || [])],
        },
      });
    }

    if (pendingMerge && hasCustomMacros) {
      recordAuditEvent({
        event: "COACH_MACRO_OVERRIDE",
        req,
        status: "SUCCESS",
        userId: req.user?.id || "COACH",
        userRole: req.user?.role || "COACH",
        details: {
          source: "checkin_approval",
          checkin_id: checkin.id,
          target_user_id: checkin.user_id,
          program_id: latestProgram.id,
          custom_macros_applied: custom_macros,
          previous_macros: pendingMerge.preMergeMacros,
          new_macros: readProgramMacroTargets(pendingMerge.mergedProgramData),
        },
      });
    }

    // P0-A12 stages 7+2: surface the safety-correction action and any held
    // training week in the approval response, so the coach sees them on
    // the screen they already use — the dashboard renders the message,
    // and these fields carry the detail.
    const storedSafetyCorrection = checkin.analysis_output?.triage?.safety_correction;
    const safetyCorrectionDelta = storedSafetyCorrection ? (Number(storedSafetyCorrection.calorie_delta) || 150) : null;
    const safetyCorrectionAction = storedSafetyCorrection ? {
      calorie_delta: safetyCorrectionDelta,
      applied: safetyCorrectionApplied,
      message_ar: safetyCorrectionApplied
        ? `تم تطبيق تصحيح السلامة (+${safetyCorrectionDelta} سعرة) على موافقتك لحماية الكتلة العضلية من النزول السريع.`
        : (blockedStaleAdaptation
          ? "تصحيح السلامة لم يُطبق لأن الموافقة كانت مراجعة وملاحظات فقط (متابعة راكدة) ولم يعدّل البرنامج."
          : "تصحيح السلامة لم يُطبق لأن الموافقة كانت حفظ ملاحظات فقط من غير تعديل البرنامج."),
    } : null;
    const lastAdaptation = pendingMerge?.mergedProgramData?._last_adaptation;
    const trainingWeekHeld = lastAdaptation?.training_week_held === true ? {
      message_ar: lastAdaptation.cardiac_lockout_message_ar || "لم يتقدم رقم الأسبوع التدريبي لأن الأسبوع المعدل كان فارغاً أو موقوفاً.",
    } : null;
    // P1-B10: the structural merge decision (REPLACED / IN_PLACE /
    // APPENDED) and its diff travel in the approval response, so the
    // coach sees what the merge actually did to the training week.
    const trainingWeekMerge = lastAdaptation?.training_week_merge_mode ? {
      mode: lastAdaptation.training_week_merge_mode,
      diff: lastAdaptation.training_week_diff || null,
    } : null;
    const approvalMessage = blockedCycleEndedAdaptation
      ? "تم اعتماد المتابعة كمراجعة وملاحظات فقط دون تعديل البرنامج لأن الدورة التدريبية انتهت ويجب بدء دورة جديدة"
      : blockedLockedAdaptation
        ? "تم اعتماد المتابعة كمراجعة وملاحظات فقط دون تعديل البرنامج لأن البرنامج موقوف مؤقتاً لحين مراجعة الكوتش"
        : blockedStaleAdaptation
        ? (staleCheckFailed
          ? "تم اعتماد المتابعة كمراجعة وملاحظات فقط دون تعديل البرنامج لأن فحص حداثة المتابعة فشل ولم يمكن التأكد من حداثتها"
          : "تم اعتماد المتابعة كمراجعة وملاحظات فقط دون تعديل البرنامج لأن المتابعة راكدة")
        : shouldAdaptProgram
          ? "تم اعتماد المتابعة وتحديث البرنامج التدريبي والغذائي بنجاح"
          : "تم اعتماد المتابعة وحفظ الملاحظات بنجاح دون تعديل البرنامج";
    // P1-B12: approvals leave a permanent audit trail (previously only
    // measurement corrections and clinical unlocks were audited here).
    recordAuditEvent({
      event: 'CHECKIN_APPROVED',
      req,
      status: 'SUCCESS',
      details: {
        checkinId: checkin.id,
        userId: checkin.user_id,
        adaptationRequested: !!shouldAdaptProgram,
        cycleEndedBlocked: !!blockedCycleEndedAdaptation,
        staleBlocked: !!blockedStaleAdaptation,
        lockBlocked: !!blockedLockedAdaptation
      }
    });
    // P2-C7: the client is notified inside the app that their check-in was
    // reviewed (coach notes quoted, truncated by the notifier). Fire-and-
    // forget: a notification failure must never undo a successful approval.
    // NOTE: this is outside the TRIAGE SHADOW MODE block, so the triage pin
    // (which asserts non-sending only inside that block) is unaffected.
    User.findByPk(checkin.user_id, { attributes: ["client_code"] }).then((owner) => {
      if (owner?.client_code) {
        return notifyCheckinReviewed(owner.client_code, coach_notes || "", {
          programAdapted: Boolean((shouldAdaptProgram && latestProgram?.program_data) || safetyCorrectionApplied),
        });
      }
      return null;
    }).catch((notifyErr) => {
      console.warn("P2-C7: checkin-reviewed notification failed:", notifyErr.message);
    });
    return res.status(200).json({
      success: true,
      message: safetyCorrectionApplied
        ? `${approvalMessage} وتم تطبيق تصحيح السلامة (+${safetyCorrectionDelta} سعرة).`
        : approvalMessage,
      checkin,
      program: latestProgram,
      program_adapted: shouldAdaptProgram,
      ...(safetyCorrectionAction ? { safety_correction_action: safetyCorrectionAction } : {}),
      ...(trainingWeekHeld ? { training_week_held: trainingWeekHeld } : {}),
      ...(blockedStaleAdaptation
        ? {
            stale_approval_review_only: true,
            stale_reasons: [...(staleApproval?.stale_reasons || [])],
          }
        : {}),
      ...(staleOverrideApplied
        ? {
            stale_override_applied: true,
            stale_reasons: [...(staleApproval?.stale_reasons || [])],
          }
        : {}),
      ...(staleCheckFailed ? { stale_check_failed: true } : {}),
      ...(blockedCycleEndedAdaptation
        ? {
            cycle_ended_review_only: true,
            cycle_ended_message_ar: approveCycle?.message_ar || "انتهت الدورة التدريبية الحالية؛ لا يمكن تكييف أسبوع جديد حتى يبدأ الكوتش دورة جديدة.",
          }
        : {}),
      ...(blockedLockedAdaptation
        ? {
            lock_blocked_review_only: true,
            lock_block_message_ar: "البرنامج موقوف مؤقتاً لحين مراجعة الكوتش؛ اعتماد المتابعة تم للمراجعة فقط دون تعديل البرنامج.",
          }
        : {}),
      ...(trainingWeekMerge ? { training_week_merge: trainingWeekMerge } : {}),
    });
  } catch (error) {
    console.error("Error approving check-in:", error);
    return res.status(500).json({ success: false, error: safeCheckinErrorMessage(error) });
  }
}

/**
 * P1-B10: coach opens a late submission window for one cycle. Until now
 * the schedule reader honored program_data.checkin_overrides but nothing
 * ever wrote one, so a late client had no path at all. Coaches and
 * admins only. The window defaults to 72 hours (the submission window
 * length) and is judged by the same rule the reader uses.
 */
export async function openLateWindow(req, res) {
  try {
    if ('user' in req || req.headers) {
      const requester = req.user?.role
        ? req.user
        : (req.user?.id ? await User.findByPk(req.user.id) : null);
      if (!requester || !['COACH', 'ADMIN'].includes(requester.role)) {
        return res.status(403).json({ success: false, error: "فتح نافذة متأخرة متاح للكوتش فقط" });
      }
    }

    const rawTarget = req.params.userId;
    if (!rawTarget) {
      return res.status(400).json({ success: false, error: "معرف المتدرب مطلوب" });
    }
    const cleanCode = String(rawTarget).replace("#", "").trim();
    let userObj = await User.findOne({ where: { client_code: cleanCode } });
    if (!userObj && !isNaN(cleanCode)) {
      userObj = await User.findByPk(parseInt(cleanCode, 10));
    }
    if (!userObj) {
      userObj = await User.findOne({ where: { phone_number: cleanCode } });
    }
    if (!userObj) {
      return res.status(404).json({ success: false, error: "المتدرب غير موجود" });
    }

    const program = await findPlanInUse(userObj.id);
    if (!program) {
      return res.status(404).json({ success: false, error: "لا يوجد برنامج نشط لهذا المتدرب" });
    }

    let override;
    try {
      override = buildLateWindowOverride({
        cycleSequence: req.body.cycle_sequence ?? req.body.cycleSequence,
        windowHours: req.body.window_hours ?? req.body.windowHours,
        coachId: req.user?.id || null,
        reason: req.body.reason,
      });
    } catch (overrideError) {
      return res.status(400).json({ success: false, error: safeCheckinErrorMessage(overrideError, "بيانات النافذة المتأخرة غير صالحة. راجع رقم الدورة وعدد الساعات وحاول مرة أخرى.") });
    }

    const progData = typeof program.program_data === "string"
      ? JSON.parse(program.program_data)
      : (program.program_data || {});
    if (!progData.checkin_overrides || typeof progData.checkin_overrides !== "object") {
      progData.checkin_overrides = {};
    }
    progData.checkin_overrides[String(override.cycle_sequence)] = override;
    program.program_data = progData;
    program.changed('program_data', true);
    await program.save();

    recordAuditEvent({
      event: "LATE_WINDOW_OPENED",
      req,
      status: "SUCCESS",
      userId: req.user?.id || "COACH",
      userRole: req.user?.role || "COACH",
      details: {
        target_user_id: userObj.id,
        program_id: program.id,
        cycle_sequence: override.cycle_sequence,
        expires_at: override.expires_at,
        reason: override.reason,
      },
    });

    return res.status(200).json({
      success: true,
      message: "تم فتح نافذة متأخرة للمتابعة بنجاح",
      late_window: override,
    });
  } catch (error) {
    console.error("Error opening late window:", error);
    return res.status(500).json({ success: false, error: safeCheckinErrorMessage(error) });
  }
}

/**
 * P1-B10: read-only adaptation preview for the coach review screen. Runs
 * the same adaptation approval would run (same weight, pains, streak,
 * cycle week, fatigue, experience) and returns the adapted plan plus the
 * structural week diff — so the coach sees a replacement BEFORE
 * approving, not after. No writes: the check-in stays PENDING_REVIEW
 * and the program is untouched. Coaches and admins only.
 */
export async function previewAdaptation(req, res) {
  try {
    if ('user' in req || req.headers) {
      const requester = req.user?.role
        ? req.user
        : (req.user?.id ? await User.findByPk(req.user.id) : null);
      if (!requester || !['COACH', 'ADMIN'].includes(requester.role)) {
        return res.status(403).json({ success: false, error: "معاينة التكييف متاحة للكوتش فقط" });
      }
    }

    const { checkinId } = req.params;
    const checkin = await CheckinSubmission.findByPk(checkinId);
    if (!checkin) {
      return res.status(404).json({ success: false, error: "Check-in not found" });
    }
    if (checkin.status !== "PENDING_REVIEW") {
      return res.status(409).json({
        success: false,
        error: "المعاينة متاحة للمتابعات قيد المراجعة فقط",
        code: "CHECKIN_NOT_PENDING",
        checkin_status: checkin.status,
      });
    }

    const program = await findPlanInUse(checkin.user_id);
    if (!program || !program.program_data) {
      return res.status(404).json({ success: false, error: "لا يوجد برنامج نشط لهذه المتابعة" });
    }
    const progData = typeof program.program_data === "string"
      ? JSON.parse(program.program_data)
      : JSON.parse(JSON.stringify(program.program_data));
    const analysisOutput = typeof checkin.analysis_output === "string"
      ? JSON.parse(checkin.analysis_output)
      : (checkin.analysis_output || {});
    const bio = checkin.biofeedback || {};
    const painReports = Array.isArray(checkin.pain_reports) ? checkin.pain_reports : [];
    const firstPain = painReports[0] || {};
    const cycle = resolveTrainingCycleStatus(program);
    const cycleWeek = Math.min(cycle.current_week, Math.max(1, cycle.total_weeks - 1));

    let adapted;
    try {
      adapted = buildAdaptedPlan({
        currentMasterProgram: progData,
        checkinAnalysis: analysisOutput,
        options: {
          currentWeekNumber: cycleWeek,
          weight_kg: checkin.average_weight_kg,
          pain_reports: painReports,
          consecutive_high_compliance_weeks: analysisOutput.consecutive_high_compliance_weeks,
          joint_pain_location: firstPain.location || firstPain.joint || bio.joint_pain_location || bio.joint_location || analysisOutput.joint_pain_location,
          pain_score: firstPain.score || firstPain.severity || bio.pain_score || analysisOutput.pain_score,
          accumulated_fatigue_score: bio.fatigue_score || bio.fatigue || analysisOutput.fatigue_score,
          // B23-11: the date this score was measured — the stored
          // check-in's createdAt, same as the approve path.
          fatigue_measured_at: checkin.createdAt,
          weeks_of_accumulated_training: cycle.current_week,
          experience:
            progData.training_program?.experience ||
            progData.training_program?.experience_level ||
            progData.training?.experience ||
            progData.training?.experience_level ||
            progData.client_profile?.experience ||
            progData.client_profile?.experience_level ||
            progData.client?.experience ||
            progData.client?.experience_level ||
            progData.intake_decision?.profile?.experience ||
            undefined,
        },
      });
    } catch (e) {
      if (e?.code === "BASE_TARGETS_UNREADABLE") {
        return res.status(409).json({ success: false, error: safeCheckinErrorMessage(e), code: "BASE_TARGETS_UNREADABLE" });
      }
      return res.status(500).json({ success: false, error: "فشل حساب التكييف للمعاينة", code: "ADAPTATION_ENGINE_FAILED" });
    }

    // The merge targets the adapted week number, else the next week of
    // the cycle — the same rule mergeAdaptedPlanIntoProgram uses — so
    // the diff previews exactly the week approval would rewrite.
    const targetWeekNumber = Number(adapted.adapted_week_number)
      || (Number(progData.current_training_week) ? Number(progData.current_training_week) + 1 : 2);
    const existingWeek = (progData.training_program?.weeks || []).find(
      (w) => Number(w.week_number) === targetWeekNumber || Number(w.week) === targetWeekNumber,
    ) || null;

    return res.status(200).json({
      success: true,
      checkin_id: checkin.id,
      adapted,
      base_targets: baseTargetsFromProgram(progData),
      training_week_diff: buildTrainingWeekDiff(existingWeek, adapted.adapted_training_week),
      cycle_ended: cycle.status === CYCLE_STATUS.ENDED,
    });
  } catch (error) {
    console.error("Error previewing adaptation:", error);
    return res.status(500).json({ success: false, error: safeCheckinErrorMessage(error) });
  }
}

/**
 * Phase 2 coach digest: read-only grouping of pending and auto-applied
 * check-ins by their stored triage tier. It sends nothing (no WhatsApp,
 * no push): the coach reads it from the review screen. Coaches and
 * admins only. A check-in with no stored triage is grouped as yellow
 * pending by buildCoachDigest, never as green.
 */
export async function getCoachDigest(req, res) {
  try {
    const requester = req.user?.role
      ? req.user
      : (req.user?.id ? await User.findByPk(req.user.id) : null);
    if (!requester || !['COACH', 'ADMIN'].includes(requester.role)) {
      return res.status(403).json({ success: false, error: "ملخص المتابعات متاح للكوتش فقط" });
    }
    const rows = await CheckinSubmission.findAll({
      where: { status: ["PENDING_REVIEW", "AUTO_APPLIED"] },
      order: [["week_number", "DESC"], ["id", "DESC"]],
    });
    // Phase 3 wiring, read-only: feed the pure stale classifier the fields
    // it needs, without writing anything. A missing field fails safe in
    // the classifier (no flag invented), and a failed lookup fails the
    // whole digest with 500 rather than returning a misleading digest.
    const userIds = [...new Set(rows.map((row) => row.user_id).filter((id) => id !== undefined && id !== null))];
    const usersById = new Map();
    const activeProgramIdByUser = new Map();
    if (userIds.length > 0) {
      const users = await User.findAll({ where: { id: userIds } });
      for (const user of users) usersById.set(user.id, user);
      const activePrograms = await Program.findAll({
        where: { user_id: userIds, status: "ACTIVE" },
        order: [["version", "DESC"], ["id", "DESC"]],
      });
      for (const program of activePrograms) {
        if (!activeProgramIdByUser.has(program.user_id)) {
          activeProgramIdByUser.set(program.user_id, program.id);
        }
      }
    }
    const now = new Date();
    const mapped = rows.map((row) => {
      const user = usersById.get(row.user_id) || null;
      const activeProgramId = activeProgramIdByUser.get(row.user_id) || null;
      return {
        id: row.id,
        user_id: row.user_id,
        week_number: row.week_number,
        status: row.status,
        adapted_program_id: row.adapted_program_id,
        analysis_output: row.analysis_output || {},
        created_at: row.createdAt || null,
        package_cadence_days: followUpCadenceDays(user),
        client_active: user ? isSubscriptionRunning(user) : null,
        program_superseded: Boolean(
          row.adapted_program_id && activeProgramId && row.adapted_program_id !== activeProgramId,
        ),
      };
    });
    // Display window only: AUTO_APPLIED rows older than 14 days are not
    // shown in the dashboard digest. They are not deleted, and pending
    // rows are never filtered by this window.
    const displayed = filterDigestRowsForAutoAppliedWindow(mapped, { now, windowDays: 14 });
    const digest = buildCoachDigest(displayed, { now });
    return res.status(200).json({ success: true, digest });
  } catch (error) {
    console.error("Error building coach digest:", error);
    return res.status(500).json({ success: false, error: safeCheckinErrorMessage(error) });
  }
}

/**
 * Phase 2 bulk approve: coaches and admins only, yellow pending check-ins
 * only, selected by selectYellowForBulkApprove. This is a review action
 * only: it marks the selected check-ins APPROVED and saves an optional
 * bulk note. It does not merge any adapted plan, exactly like a single
 * approve without apply_program_adaptation. Skipped ids are reported
 * explicitly, never silently approved, and one failed save does not
 * hide the rest of the batch.
 */
export async function bulkApproveCheckins(req, res) {
  try {
    const requester = req.user?.role
      ? req.user
      : (req.user?.id ? await User.findByPk(req.user.id) : null);
    if (!requester || !['COACH', 'ADMIN'].includes(requester.role)) {
      return res.status(403).json({ success: false, error: "الموافقة الجماعية متاحة للكوتش فقط" });
    }
    const requestedIds = Array.isArray(req.body?.checkin_ids) ? req.body.checkin_ids : [];
    if (requestedIds.length === 0 || requestedIds.length > 100) {
      return res.status(400).json({ success: false, error: "أرسل قائمة checkin_ids غير فارغة بحد أقصى 100" });
    }
    const rows = await CheckinSubmission.findAll({ where: { id: requestedIds } });
    const selection = selectYellowForBulkApprove(rows, requestedIds);
    const approved = [];
    const skipped = [...selection.skipped];
    for (const id of selection.selected_ids) {
      try {
        const checkin = rows.find((row) => row.id === id);
        if (!checkin) {
          skipped.push({ checkin_id: id, reason: "NOT_FOUND" });
          continue;
        }
        if (req.body?.coach_notes) checkin.coach_notes = req.body.coach_notes;
        checkin.status = "APPROVED";
        await checkin.save();
        approved.push(id);
        // C38 (batch 25): same measurement sync as a single approval.
        await syncApprovedCheckinMeasurementsToProgram(checkin.user_id, checkin);
      } catch (saveError) {
        skipped.push({ checkin_id: id, reason: "SAVE_FAILED" });
      }
    }
    // P1-B12: bulk approvals leave a permanent audit trail like single
    // approvals (previously neither was audited).
    recordAuditEvent({
      event: 'CHECKIN_BULK_APPROVED',
      req,
      status: 'SUCCESS',
      details: {
        approvedIds: approved,
        approvedCount: approved.length,
        skippedCount: skipped.length,
        coachId: requester.id
      }
    });
    // P2-C7: one notification PER approved check-in, each to its own client.
    // Never a cross-client summary (a client must not learn another client's
    // approval). Fire-and-forget per client: one failure blocks no other.
    (async () => {
      try {
        const approvedRows = rows.filter((row) => approved.includes(row.id));
        const ownerIds = [...new Set(approvedRows.map((row) => row.user_id))];
        const owners = await User.findAll({ where: { id: ownerIds }, attributes: ["id", "client_code"] });
        const codeById = new Map(owners.map((u) => [u.id, u.client_code]));
        await Promise.allSettled(approvedRows.map((row) => {
          const code = codeById.get(row.user_id);
          if (!code) return Promise.resolve();
          return notifyCheckinReviewed(code, req.body?.coach_notes || "");
        }));
      } catch (notifyErr) {
        console.warn("P2-C7: bulk-approve notifications failed:", notifyErr.message);
      }
    })();
    return res.status(200).json({ success: true, approved, skipped });
  } catch (error) {
    console.error("Error bulk-approving check-ins:", error);
    return res.status(500).json({ success: false, error: safeCheckinErrorMessage(error) });
  }
}

/**
 * Log a Workout Session (Supports 1-Tap Quick Complete or Set-by-Set Logging)
 */
/** JSON text with sorted keys: the database does not keep the key order. */
function stableJson(value) {
  return JSON.stringify(value, (_key, v) => (v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]]))
    : v));
}

/**
 * GET /api/v1/checkin/schedule - when the caller's check-in window opens and
 * closes. A client reads only their own; staff pass ?client_id=. Not behind
 * the subscription guard: an expired client must be told why it is closed.
 */
export async function getCheckinSchedule(req, res) {
  try {
    const requester = req.user?.role ? req.user : await User.findByPk(req.user?.id);
    if (!requester) return res.status(401).json({ success: false, error: "يجب تسجيل الدخول أولاً" });
    const isStaff = requester.role === "COACH" || requester.role === "ADMIN";
    const asked = req.query?.client_id ? normalizeClientCode(String(req.query.client_id)) : "";

    let target = null;
    if (isStaff) {
      if (!asked) return res.status(400).json({ success: false, error: "client_id is required" });
      target = await User.findOne({ where: { client_code: asked } });
      if (!target && /^\d+$/.test(asked)) target = await User.findByPk(Number(asked));
      if (!target) return res.status(404).json({ success: false, error: "المستخدم غير موجود" });
    } else {
      target = await User.findByPk(req.user.id);
      const own = target && [String(target.id), normalizeClientCode(String(target.client_code || "")), String(target.phone_number || "")];
      if (!target || (asked && !own.includes(asked))) {
        return res.status(403).json({ success: false, error: "غير مصرح لك بعرض موعد متابعة متدرب آخر" });
      }
    }

    const { status } = resolveEffectiveSubscription(target);
    if (status === "EXPIRED" || status === "FROZEN") {
      return res.status(200).json({
        success: true,
        schedule: {
          allowed: false,
          code: `SUBSCRIPTION_${status}`,
          message_ar: status === "FROZEN"
            ? "اشتراكك مجمّد مؤقتاً، والمتابعة متوقفة حتى يعاد تفعيله."
            : "انتهى اشتراكك، والمتابعة متوقفة حتى تجدده.",
        },
      });
    }

    const result = await evaluateClientCheckinSchedule(target.client_code || target.id);
    const { user: _user, program: _program, error_ar, ...schedule } = result;
    return res.status(200).json({ success: true, schedule: { ...schedule, message_ar: schedule.message_ar || error_ar } });
  } catch (error) {
    console.error("Error reading check-in schedule:", error);
    return res.status(500).json({ success: false, error: CHECKIN_GENERIC_ERROR_AR });
  }
}

export async function logWorkout(req, res) {
  try {
    const {
      user_id,
      program_id,
      week_number = 1,
      day_number = 1,
      session_title,
      is_quick_completed = false,
      logged_exercises = [],
      duration_minutes = 60,
      session_rpe = 8,
      notes = "",
    } = req.body;

    if (!user_id) {
      return res.status(400).json({ success: false, error: "user_id is required" });
    }

    // Resolve the client (id, client code or phone) and only let the client or a coach write their logs.
    const cleanCode = String(user_id).replace('#', '').trim();
    let userObj = await User.findOne({ where: { client_code: cleanCode } });
    if (!userObj && !isNaN(cleanCode)) userObj = await User.findByPk(parseInt(cleanCode, 10));
    if (!userObj) userObj = await User.findOne({ where: { phone_number: cleanCode } });
    if (!userObj) {
      return res.status(404).json({ success: false, error: "المستخدم غير موجود" });
    }

    // Ownership first: another client's request never reaches the lockout lookup.
    if (!req.user || req.user.id !== userObj.id) {
      const requester = req.user?.role
      ? req.user
      : (req.user?.id ? await User.findByPk(req.user.id) : null);
      if (!requester || !['COACH', 'ADMIN'].includes(requester.role)) {
        return res.status(403).json({ success: false, error: "غير مصرح لك بتسجيل تمارين لمتدرب آخر" });
      }
    }

    // P0 Clinical Safety: Check for active clinical safety lockout (Cardiac / Exertional red flags)
    const clinicalLock = await getActiveClinicalLockout(userObj.id);
    if (clinicalLock.locked) {
      return res.status(403).json({
        success: false,
        code: "CLINICAL_SAFETY_LOCKOUT",
        error: "تم إيقاف تسجيل ومزامنة التمارين وقفل التدريب بقرار أمان سريري (أعراض قلبية أو إغماء مرتبطة بالمجهود). يرجى التوقف الفوري عن المجهود ومراجعة الطبيب المختص وتزويد الكوتش بالتقرير الطبي لإلغاء القفل.",
        details: {
          locked: true,
          locked_since_week: clinicalLock.week_number,
          directive_ar: clinicalLock.directive_ar,
        },
      });
    }

    // One summary per exercise (weight, last-set reps, effort); invalid rows are dropped, not stored.
    const cleanExercises = (Array.isArray(logged_exercises) ? logged_exercises : [])
      .map(normalizeLoggedExercise)
      .filter(Boolean);
    if (!is_quick_completed && cleanExercises.length === 0) {
      return res.status(400).json({ success: false, error: "سجّل وزن وعدات تمرين واحد على الأقل" });
    }

    // The client app's offline queue sends an action_id. When the first attempt
    // was saved but its answer was lost, the replay must not store it twice.
    // There is no action_id column, so a replay is recognised by its content.
    if (req.body.action_id) {
      const sameDay = await WorkoutLog.findAll({
        where: {
          user_id: userObj.id,
          program_id: program_id ?? null,
          week_number,
          day_number,
          is_quick_completed: Boolean(is_quick_completed),
        },
      });
      const wanted = stableJson(cleanExercises);
      const existing = sameDay.find((row) => {
        const stored = typeof row.logged_exercises === "string" ? JSON.parse(row.logged_exercises) : row.logged_exercises;
        return stableJson(stored) === wanted;
      });
      if (existing) {
        return res.status(200).json({
          success: true,
          duplicate: true,
          message: "Workout already logged",
          log: existing,
          progression: await loadProgressionState(userObj.id),
        });
      }
    }

    // The time of training as the client's device saw it (an offline log arrives later). Only a
    // time from the last 14 days, never a future one; otherwise the column's default (now).
    const trainedAt = Date.parse(req.body.completed_at);
    const age = Date.now() - trainedAt;

    const log = await WorkoutLog.create({
      user_id: userObj.id,
      program_id,
      week_number,
      day_number,
      session_title,
      ...(age >= 0 && age <= 14 * 86400000 ? { completed_at: new Date(trainedAt) } : {}),
      is_quick_completed: Boolean(is_quick_completed),
      logged_exercises: cleanExercises,
      duration_minutes,
      session_rpe,
      notes,
    });

    return res.status(201).json({
      success: true,
      message: is_quick_completed ? "Workout completed via 1-Tap Quick Complete" : "Workout logged successfully",
      log,
      progression: await loadProgressionState(userObj.id),
    });
  } catch (error) {
    console.error("Error logging workout:", error);
    return res.status(500).json({ success: false, error: safeCheckinErrorMessage(error) });
  }
}

/**
 * Log a Meal Completion (B2-SYNC — the server end of the offline queue).
 * Mirrors logWorkout's contract: auth, user resolution (client code / id /
 * phone), ownership (own account, or COACH/ADMIN), 201 with the created row.
 * Idempotent by actionId: a replayed queue flush with the same action_id
 * returns the existing row (200, duplicate: true) and never stores a
 * second row. No clinical-lockout check: recording that a meal was eaten
 * is observational adherence data, not exertion and not a program change.
 */
export async function logMeal(req, res) {
  try {
    const {
      user_id,
      action_id,
      day_number = 1,
      week_number = 1,
      meal_id,
      meal_title,
      completed = true,
      logged_at,
    } = req.body;

    if (!user_id) {
      return res.status(400).json({ success: false, error: "user_id is required" });
    }
    if (!action_id) {
      return res.status(400).json({ success: false, error: "action_id is required" });
    }
    if (!meal_id) {
      return res.status(400).json({ success: false, error: "meal_id is required" });
    }

    // Resolve the client (id, client code or phone) and only let the client or a coach write their logs.
    const cleanCode = String(user_id).replace('#', '').trim();
    let userObj = await User.findOne({ where: { client_code: cleanCode } });
    if (!userObj && !isNaN(cleanCode)) userObj = await User.findByPk(parseInt(cleanCode, 10));
    if (!userObj) userObj = await User.findOne({ where: { phone_number: cleanCode } });
    if (!userObj) {
      return res.status(404).json({ success: false, error: "المستخدم غير موجود" });
    }

    if (!req.user || req.user.id !== userObj.id) {
      const requester = req.user?.role
      ? req.user
      : (req.user?.id ? await User.findByPk(req.user.id) : null);
      if (!requester || !['COACH', 'ADMIN'].includes(requester.role)) {
        return res.status(403).json({ success: false, error: "غير مصرح لك بتسجيل وجبات لمتدرب آخر" });
      }
    }

    // Idempotent replay: the offline queue retries a flush after a lost
    // response, so the same action_id must never create a second row.
    const existing = await MealLog.findOne({ where: { user_id: userObj.id, action_id: String(action_id) } });
    if (existing) {
      return res.status(200).json({ success: true, log: existing, duplicate: true });
    }

    const log = await MealLog.create({
      user_id: userObj.id,
      action_id: String(action_id),
      day_number: Number(day_number) || 1,
      week_number: Number(week_number) || 1,
      meal_id: String(meal_id),
      meal_title: meal_title != null ? String(meal_title) : null,
      completed: completed !== false,
      logged_at: logged_at ? new Date(logged_at) : new Date(),
    });

    return res.status(201).json({ success: true, log });
  } catch (error) {
    console.error("Error logging meal:", error);
    return res.status(500).json({ success: false, error: safeCheckinErrorMessage(error) });
  }
}

/**
 * Completed workout days for one program week (B31-P7 / C45).
 * The client app saves a workout log per session (POST /workout-logs)
 * but the read endpoint was deleted in P2-C4, so no screen could show
 * how many of the week's planned sessions are done. This returns only
 * the distinct logged day numbers (1 Sat … 7 Fri) for the program week
 * — the counter needs days, not exercise rows. Ownership is enforced
 * (the deleted endpoint's C18 hole is not reintroduced): the owner
 * reads their own logs, a coach/admin may read any client's.
 */
export async function getCompletedWorkoutDays(req, res) {
  try {
    const programId = Number(req.params.programId);
    if (!Number.isInteger(programId) || programId <= 0) {
      return res.status(404).json({ success: false, error: "Program not found" });
    }
    const program = await Program.findByPk(programId);
    if (!program) {
      return res.status(404).json({ success: false, error: "Program not found" });
    }
    if (req.user && req.user.id !== program.user_id) {
      const requester = await User.findByPk(req.user.id);
      const isCoach = requester && (requester.role === "COACH" || requester.role === "ADMIN");
      if (!isCoach) {
        return res.status(403).json({ success: false, error: "غير مصرح لك بعرض سجلات تمارين متدرب آخر" });
      }
    }
    const weekNumber = Number(req.query.week_number);
    const week = Number.isInteger(weekNumber) && weekNumber >= 1 ? weekNumber : 1;
    const logs = await WorkoutLog.findAll({
      where: { program_id: programId, user_id: program.user_id, week_number: week },
      attributes: ["day_number"],
    });
    const completedDayNumbers = [...new Set(
      logs.map((l) => Number(l.day_number)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 7)
    )].sort((a, b) => a - b);
    return res.status(200).json({
      success: true,
      program_id: programId,
      week_number: week,
      completed_day_numbers: completedDayNumbers,
      completed_count: completedDayNumbers.length,
    });
  } catch (error) {
    return res.status(500).json({ success: false, error: safeCheckinErrorMessage(error) });
  }
}

/**
 * Get Workout Logs for a Program (For smart pre-fill)
 */
// P2-C4: getWorkoutLogs (GET /workout-logs/program/:programId) and
// getCheckinSchedule (GET /schedule[/:userId]) are deleted: zero UI callers
// on any screen. Deleting getWorkoutLogs also removes its C18 ownership
// hole (no ownership check) by removal, not by a new check. Workout-log
// writes and the schedule service itself stay untouched.

/**
 * Coach unlock of clinical safety lockout after verified medical clearance.
 * Coaches and Admins only.
 */
export async function unlockClinicalSafety(req, res) {
  try {
    const requester = req.user?.role
      ? req.user
      : (req.user?.id ? await User.findByPk(req.user.id) : null);
    if (!requester || !['COACH', 'ADMIN'].includes(requester.role)) {
      return res.status(403).json({ success: false, error: "إلغاء القفل السريري متاح للكوتش أو المشرف الطبي فقط" });
    }

    const { checkinId } = req.params;
    const { medical_clearance_confirmed, clearance_notes } = req.body;
    const cleanClearanceNotes = String(clearance_notes || "").trim();

    if (medical_clearance_confirmed !== true) {
      return res.status(400).json({
        success: false,
        error: "يجب تأكيد استلام التقرير والتصريح الطبي من الطبيب المعالج لإلغاء القفل السريري (medical_clearance_confirmed: true)",
      });
    }

    const checkin = await CheckinSubmission.findByPk(checkinId);
    if (!checkin) {
      return res.status(404).json({ success: false, error: "سجل المتابعة غير موجود" });
    }
    if (!cleanClearanceNotes) {
      return res.status(400).json({
        success: false,
        error: "يجب تدوين ملاحظات التصريح الطبي وإخلاء المسؤولية قبل فك القفل السريري",
      });
    }

    const updatedAnalysis = {
      ...(checkin.analysis_output || {}),
      training_locked: false,
      clinical_unlock: {
        unlocked: true,
        unlocked_by: requester.id,
        unlocked_by_name: requester.name || requester.username,
        unlocked_at: new Date().toISOString(),
        clearance_notes: String(clearance_notes || "").trim(),
      },
    };

    checkin.analysis_output = updatedAnalysis;
    checkin.changed("analysis_output", true);
    await checkin.save();

    // Complete trainee clearance: unlock any other locked checkin rows for this client
    const allUserCheckins = await CheckinSubmission.findAll({ where: { user_id: checkin.user_id } });
    for (const c of allUserCheckins) {
      if (c.id !== checkin.id && c.analysis_output?.training_locked === true && (!c.analysis_output.clinical_unlock || c.analysis_output.clinical_unlock.unlocked !== true)) {
        c.analysis_output = {
          ...c.analysis_output,
          training_locked: false,
          clinical_unlock: updatedAnalysis.clinical_unlock,
        };
        c.changed("analysis_output", true);
        await c.save();
      }
    }

    recordAuditEvent({
      event: "CLINICAL_LOCKOUT_UNLOCKED",
      req,
      status: "SUCCESS",
      userId: requester.id,
      userRole: requester.role,
      details: {
        checkin_id: checkin.id,
        target_user_id: checkin.user_id,
        unlocked_by_name: requester.name || requester.username,
        clearance_notes: cleanClearanceNotes
      }
    });

    return res.status(200).json({
      success: true,
      message: "تم إلغاء القفل السريري بنجاح بعد توثيق التصريح الطبي",
      clinical_unlock: updatedAnalysis.clinical_unlock,
    });
  } catch (error) {
    console.error("Error in unlockClinicalSafety:", error);
    return res.status(500).json({ success: false, error: safeCheckinErrorMessage(error) });
  }
}

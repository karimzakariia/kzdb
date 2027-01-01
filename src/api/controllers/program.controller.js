import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { adaptIntakePayloadToCanonicalEngine } from "../../intake-decision-engine/adapters/intake-adapter.js";
import { toEngineInput, unwrapAnswers } from "../../intake-decision-engine/adapters/engine-input.js";
import { evaluateIntake } from "z-coaching-intake-decision-engine";
import { buildMasterEngineV2 } from "../../../src/master-engine-v2/index.js";
import { buildAdaptedPlan } from "../../../src/adaptation-engine/index.js";
import { readAdaptationState, validateStepTarget } from "../../../src/adaptation-engine/diet-break-state.js";
import { User, Program, IntakeSubmission, CheckinSubmission, ProgressPhoto } from "../models/index.js";
import { Op } from "sequelize";
import { encryptMedicalData, decryptMedicalData } from "../../utils/crypto.js";
import { MASTER_EXERCISE_DICTIONARY } from "../../../src/exercise-catalog-v2/index.js";
import { calculateSmartSwap } from "../../../src/nutrition-swap-engine-v2/calculate-smart-swap.js";
import { listSmartSwapCandidates, getSmartFoodRegistryItem, SMART_SWAP_REGISTRY } from "../../../src/nutrition-swap-engine-v2/swap-pool-registry.js";
import { CLINICAL_GUIDELINES } from "../../config/clinical-guidelines.js";
import { loadProgressionState } from "../services/progressionService.js";
import { resolveFastingContext, FASTING_OVERRIDES, applyFastingToMeals, RAMADAN_CARDIO_GUIDANCE_AR } from "../../execution-engines/fasting-calendar-engine.js";
import { getGulfHeatAdvisory, getPracticalCardioPrescription } from "../../execution-engines/cardio-zones-engine.js";
import { calculateSessionDemand, auditWeeklyMuscleVolume, auditDeficitVolumeShield, evaluateProteinSparingRequirement } from "../utils/trainingNutritionCoupling.js";
import { buildClientTargets } from "../utils/calculateClientTargets.js";
import { resolveStoredClientName } from "../utils/clientDisplayName.js";
import { diffPlanDrivingIntakeFields, buildCorrectionFlags } from "../../intake-correction-diff.js";
import { applyDeloadToSession, READINESS_GUIDANCE_AR } from "../../../src/training-engine-v2/progression/index.js";
import { resolveEffectiveSubscription } from "../../execution-engines/subscription-state-engine.js";
import { hasReopenTag } from "../utils/intakeReopen.js";
import { resolveTrainingCycleStatus, CYCLE_STATUS, resolveSubscriptionState, subscriptionNeedsAttention, startCycleOnPublish } from "../services/trainingCycleService.js";
import { buildNextCycle, resolvePainFlaggedExercises, evaluateAutoPublish } from "../services/nextCycleService.js";
import { notifyProgramPublished } from "../services/notification.service.js";
import { compareCoachPriority } from "../../execution-engines/coach-priority.js";
import { syncCoachCardioSessionsIntoProgram } from "../services/cardioStepsReview.js";
import { isSwapFoodSafe, resolveSwapContext, PLAN_FOOD_TO_REGISTRY } from "../services/liveFoodSwapSafety.js";
import { canonicalMacros } from "../../../src/nutrition-food-catalog/canonical-food-table.js";
import { assessServiceScope, outsideScopeResponse } from "../services/serviceScope.js";
import { isLiveSwapEquivalent, liveSwapOilAddition, liveSwapValueWithOil, liveSwapOilText, liveSwapTargetGrams, liveSwapServingText } from "../services/liveFoodSwapValue.js";
import { isNoSwapFood, NO_SWAP_NOTE_AR } from "../../../frontend/src/utils/swapExchangeRules.js";
import { getActiveClinicalLockout } from "../services/clinicalSafetyService.js";
import { recordAuditEvent } from "../services/auditLog.service.js";
import { evaluateCulinaryPreflight, evaluateCulinaryMeal, CulinaryPreflightIssueCode } from "../../../src/nutrition-plan-preflight/evaluate-culinary-preflight.js";
import { listHeldSlots, withoutHeldRows } from "../utils/heldSlots.js";
import { listForbiddenExercises } from "../utils/planSafetyRules.js";
import { trainingProfileFromAnswers } from "../services/clientTrainingProfile.js";
import { kneePainOfPlan } from "../../../frontend/src/utils/exerciseSafety.js";
import { resolveIntakeStatus } from "../utils/intakeStatus.js";
import { evaluateHiitSave, isBetaBlockerMedication, isHiitCardio } from "../utils/hiitSaveGuard.js";
import { buildSessionMobilityProtocol } from "../../../src/mobility-warmup-engine-v2/index.js";
import { buildAllergenContext, retitleMealsToServedProtein } from "../../../src/nutrition-meal-context-v2/build-culinary-meals.js";
import { annotateServedMeals, plateAllergyViolations, ALLERGY_FLAG_LABELS_AR } from "../../../src/nutrition-plate-flags/derive-plate-flags.js";
import { annotateServedMealsLogistics } from "../../../src/nutrition-plate-flags/derive-plate-logistics.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load Food Catalog once on startup for the Nutrition Engine
let nutritionFoodCatalog = null;
const loadFoodCatalog = async () => {
  if (!nutritionFoodCatalog) {
    const catalogPath = path.join(__dirname, "..", "..", "..", "data", "catalogs", "core-global-food-batch-v1.json");
    const data = await fs.readFile(catalogPath, "utf-8");
    nutritionFoodCatalog = JSON.parse(data);
  }
  return nutritionFoodCatalog;
};

// Helper: التحقق من ملكية المشترك لبياناته أو امتلاك صلاحية المدرب/المشرف
async function isAuthorizedUserOrCoach(req, targetUserId) {
  if (!req.user || !req.user.id) return false;
  if (req.user.id === targetUserId) return true;
  const requester = await User.findByPk(req.user.id);
  return !!(requester && (requester.role === 'COACH' || requester.role === 'ADMIN'));
}

// B23-13 + B23-14 (shared): the latest program row for a client, if any.
// Best effort — a lookup failure returns null and never blocks generation.
async function loadLatestProgramRow(userId) {
  try {
    return await Program.findOne({ where: { user_id: userId }, order: [["id", "DESC"]] });
  } catch (err) {
    console.error("loadLatestProgramRow skipped:", err?.message || err);
    return null;
  }
}

// B23-14 (Q2): the coach's intensity-cap clearance, read off the latest
// program's cardio guardrails. The clearance lives ON the program
// (program_data.cardio_program.clinical_guardrails.coach_intensity_clearance,
// Q3) — no migration, JSON column. Generate handlers pass it into the
// engine so a fresh generation keeps it; a missing or invalid record is null.
function readIntensityClearance(programData) {
  const clearance = programData?.cardio_program?.clinical_guardrails?.coach_intensity_clearance
    ?? programData?.cardio_program_v2?.clinical_guardrails?.coach_intensity_clearance
    ?? null;
  if (!clearance || typeof clearance !== "object") return null;
  if (!clearance.cleared_by || !clearance.cleared_at) return null;
  return clearance;
}

// B23-13 (Q7): regeneration over an existing program is COACH/ADMIN only.
// First generation is unchanged. Returns true when the requester may
// regenerate; the caller sends the 403.
async function canRegenerateOverExisting(req, existingProgram) {
  if (!existingProgram) return true;
  const requester = req.user?.id ? await User.findByPk(req.user.id).catch(() => null) : null;
  return Boolean(requester && ["COACH", "ADMIN"].includes(requester.role));
}

// B23-13: the correction diff between the previous submission and the new
// payload, canonicalized on both sides. Returns [] when there is no
// previous submission (first generation) or nothing plan-driving changed.
// Best effort — a lookup failure means "no diff", never a blocked
// generation; the rebuild then proceeds as today.
async function diffAgainstPreviousSubmission(userId, nextCanonicalIntake) {
  try {
    const previousAnswers = await loadLatestIntakeAnswers(userId);
    if (!previousAnswers) return [];
    const previousCanonical = adaptIntakePayloadToCanonicalEngine(previousAnswers);
    return diffPlanDrivingIntakeFields(previousCanonical, nextCanonicalIntake);
  } catch (err) {
    console.error("correction diff skipped:", err?.message || err);
    return [];
  }
}

export const generateProgram = async (req, res) => {
  try {
    const { meta, options, ...intakePayload } = req.body; // Strip meta/options before validation
    
    if (!req.body) {
      return res.status(400).json({ error: "Invalid intake form data" });
    }

    // P0-A2: a case outside the service (pregnancy, kidney disease, a diagnosed
    // heart condition without clearance, too young, severe underweight) is
    // refused here, on the same raw intake the intake controller gates on —
    // never built, never saved, on any generate path.
    const scope = assessServiceScope(intakePayload);
    if (!scope.supported) {
      return res.status(422).json(outsideScopeResponse(scope));
    }

    const evaluationContext = Object.freeze({
      system_time: new Date().toISOString(),
      assessmentDate: (meta && meta.assessmentDate) || new Date().toISOString().split("T")[0]
    });

    // 1. Evaluate Intake on the adapted (canonical) intake, like the preview
    // handler: the gate must see the same intake the master engine builds
    // from, or flat-form safety values never reach it.
    const canonicalIntake = adaptIntakePayloadToCanonicalEngine(intakePayload);
    const intakeDecision = evaluateIntake(canonicalIntake, evaluationContext);

    if (intakeDecision.plan_status === "BLOCKED") {
      return res.status(400).json({
        error: "Intake rejected",
        reasons: intakeDecision.decision_reasons
      });
    }

    // R1: a MEDICAL_REVIEW_REQUIRED plan is a draft for the coach, never an
    // ACTIVE plan the client can follow. Only READY results create ACTIVE.
    const requiresMedicalReview = intakeDecision.plan_status === "MEDICAL_REVIEW_REQUIRED";

    // 2. Load Catalog
    const catalog = await loadFoodCatalog();

    // B23-13 (Q7) + B23-14 (Q2): the regeneration context, read from the
    // latest program BEFORE the build. A regeneration over an existing
    // program is COACH/ADMIN only; the coach's intensity-cap clearance is
    // carried into the build so a fresh generation keeps it.
    const existingProgram = await loadLatestProgramRow(req.user.id);
    if (!(await canRegenerateOverExisting(req, existingProgram))) {
      return res.status(403).json({ error: "إعادة توليد خطة موجودة متاحة للكوتش أو المشرف فقط" });
    }
    const intensityClearance = readIntensityClearance(existingProgram?.program_data);
    // B23-13: the correction diff against the previous submission.
    const correctionChanges = existingProgram
      ? await diffAgainstPreviousSubmission(req.user.id, canonicalIntake)
      : [];
    const isCorrection = existingProgram?.status === "ACTIVE" && correctionChanges.length > 0;

    // 3. Build Master Engine V2
    const masterProgram = buildMasterEngineV2({
      intake: toEngineInput(canonicalIntake, intakePayload),
      evaluationContext,
      nutritionFoodCatalog: catalog,
      options: {
        ...(options || {}),
        ...(intensityClearance ? { coach_intensity_clearance: intensityClearance } : {}),
      },
    });

    // B23-13: persist the intake submission on this path too, so a later
    // regeneration can diff against it. generateAndSaveProgram already
    // does this; without it the correction diff on /generate would always
    // be empty and a correction could never be flagged. Created AFTER the
    // diff (above) so the diff still compares against the PREVIOUS
    // submission, and after the build so a failed generation leaves none.
    await IntakeSubmission.create({
      user_id: req.user.id,
      answers: { _isEncrypted: true, data: encryptMedicalData(intakePayload) },
      status: "PROCESSED",
    });

    // 4. Save to Database with an explicit status: never the ACTIVE default.
    // P0-A7: a program whose served plate failed the culinary preflight is
    // saved DRAFT, never ACTIVE — an invalid plate is never served.
    // P0-A11: same rule for a program whose FINAL training weeks or FINAL
    // cardio sessions failed the final check — an unchecked final plan is
    // never served either.
    const culinaryReviewRequired = masterProgram.nutrition_program?.culinary_preflight?.status === "REVIEW_REQUIRED";
    const finalPreflightReviewRequired =
      masterProgram.training_program?.final_preflight?.status === "REVIEW_REQUIRED" ||
      masterProgram.cardio_program?.final_preflight?.status === "REVIEW_REQUIRED";
    // P0-A16 (Q48): zones computed on an estimated age are held for coach
    // review — the plan saves DRAFT until the age is confirmed.
    const zonesHeldForReview = masterProgram.cardio_program?.heart_rate_zones_held_for_review === true;
    // B23-13 (Q1/Q2/Q3): where the rebuilt plan lands.
    // - No existing program: a new row as today.
    // - Existing DRAFT: overwrite in place, no flag (the draft is not served yet).
    // - Existing ACTIVE + correction: a NEW DRAFT row with the flag; the
    //   ACTIVE row keeps serving byte-identical until the coach publishes.
    // - Existing ACTIVE + identical: as today — a new row via
    //   createProgramRow, no flag.
    // Gap #7: the create goes through the shared save helper, so a second
    // generation archives the previously ACTIVE program instead of leaving
    // two live plans beside each other (only when the new row is ACTIVE —
    // a correction DRAFT archives nothing).
    let savedProgram;
    let programDataToSave = masterProgram;
    let correctionFlags = null;
    if (isCorrection) {
      correctionFlags = buildCorrectionFlags({
        changes: correctionChanges,
        oldTargets: readProgramMacroTargets(existingProgram.program_data),
        newTargets: readProgramMacroTargets(masterProgram),
      });
      programDataToSave = { ...masterProgram, correction_flags: correctionFlags };
      savedProgram = await createProgramRow(req.user.id, programDataToSave, "DRAFT");
    } else if (existingProgram?.status === "DRAFT") {
      existingProgram.program_data = reconcilePlanConsistencyOnSave(masterProgram);
      existingProgram.status = "DRAFT";
      if (typeof existingProgram.changed === "function") existingProgram.changed("program_data", true);
      await existingProgram.save();
      savedProgram = existingProgram;
    } else {
      savedProgram = await createProgramRow(
        req.user.id,
        masterProgram,
        requiresMedicalReview || culinaryReviewRequired || finalPreflightReviewRequired || zonesHeldForReview ? "DRAFT" : "ACTIVE",
      );
    }

    return res.status(201).json({
      message: "Program generated successfully (V2)",
      program_id: savedProgram.id,
      plan_status: intakeDecision.plan_status,
      medical_review_required: requiresMedicalReview,
      culinary_review_required: culinaryReviewRequired,
      culinary_preflight_issues: masterProgram.nutrition_program?.culinary_preflight?.issues || [],
      program_status: savedProgram.status,
      ...(correctionFlags ? { correction_flags: correctionFlags } : {}),
      master_program: programDataToSave
    });

  } catch (err) {
    console.error("generateProgram error:", err);
    return res.status(500).json({ 
      error: "Failed to generate program", 
      details: err.message 
    });
  }
};

/**
 * B9-1 (§0 design — shared shaping for the preview).
 *
 * The display reader (getActiveProgramByUserId) shapes a stored program
 * through steps that each need a different input. This helper runs the
 * SAME shaping on a preview's master program, with the preview's own
 * inputs — the request intake and the freshly built master program:
 *
 * - Targets: readProgramMacroTargets(masterProgram) — pure, same call.
 * - Meals: servedCulinaryMeals -> normalizeCulinaryMealsForDisplay ->
 *   withNoSwapNotes -> applyFastingToMeals -> annotateServedMeals ->
 *   annotateServedMealsLogistics — all pure, same order as the reader.
 *   The fasting context comes from resolveFastingContext on the request
 *   intake (religion/style from the form, override AUTO — no stored
 *   program, so no coach override exists yet; time zone from the intake
 *   phone's country, EG default). Clinical constraints come from
 *   deriveClinicalConstraints on the same raw intake.
 * - Cardio: getPracticalCardioPrescription with the intake-derived inputs
 *   the reader uses (conditions, injuries, pregnancy, meds, weight,
 *   height, age, neat level, occupation, training environment). The
 *   reader's latest-check-in weight is unavailable — a preview intake
 *   was just submitted, so no check-in exists — and the fallback is the
 *   reader's own: the intake weight. Engine sessions, progression and
 *   weekly load pass through from masterProgram.cardio_program, with the
 *   reader's Q48 per-session BPM nulling and beta-blocker nulling.
 * - Training session: the first session of the stored weeks, with the
 *   mobility protocol built the reader's way (pattern from the session
 *   name, injuries from the intake, the engine's mobility-prescription
 *   status). Two reader steps are NOT applied, and cannot be: the deload
 *   needs progression state (workout logs — none exist for a fresh
 *   intake), and the clinical lockout is raised by a check-in (none
 *   exists either). A preview therefore never claims a deload or a
 *   lockout; the response carries no `progression` / `training_cycle`
 *   fields, because no such state exists to report.
 * - Allergy flags: plateAllergyViolations over the served meals with the
 *   allergen context built from the intake — the check the reader runs
 *   for the client (P0-A8). The preview is coach-only, so violations are
 *   NAMED in the response, not withheld from the coach: staff see the
 *   full payload in the reader too.
 * - master_program in the response is the served copy (annotated culinary
 *   meals), exactly like the reader's servedProgramData; the rest of the
 *   master program stays raw, as the reader leaves it.
 *
 * Deliberately NOT extracted from the reader: this batch's manifest is
 * "generateProgramPreview only", so the live reader path does not move.
 * The shaping LOGIC lives in the shared helpers both call; only the
 * wiring is mirrored here (each block cites its reader analog). A shared
 * `shapeClientView` extraction is a follow-up refactor, not this package —
 * if the two wirings ever drift, the batch9 preview test (preview
 * client_view deep-equals the reader's) catches it.
 */
// B37-2: the eating window the client app shows as guidance, read from
// the stored plan itself (targets.fasting_window) — never rebuilt from
// the intake form, so what the client sees is what the plan carries,
// including a window preserved beside a clinical framework. A plan
// with no window serves null; nothing is invented.
export function readPlanEatingWindow(programData) {
  const win = programData?.nutrition_program?.targets?.fasting_window
    || programData?.nutrition_program?.fasting_window
    || null;
  if (!win || typeof win !== "object") return null;
  return {
    protocol: win.protocol || null,
    framework_name_ar: win.framework_name_ar || null,
    fasting_hours: win.fasting_hours ?? null,
    eating_window_hours: win.eating_window_hours ?? null,
    eating_window_schedule_ar: win.eating_window_schedule_ar || null,
    rules_ar: win.rules_ar || null,
  };
}

function buildPreviewClientView({ canonicalIntake, intakePayload, masterProgram, now }) {
  const answers = intakePayload || {};

  // Reader analog: getActiveProgramByUserId targets block (readProgramMacroTargets).
  const readTargets = readProgramMacroTargets(masterProgram);
  const target_macros = {
    calories: Number(readTargets.calories || 0),
    protein_g: Number(readTargets.protein || 0),
    carbs_g: Number(readTargets.carbs || 0),
    fat_g: Number(readTargets.fats || 0),
  };

  // Reader analog: resolveClientFastingContext, but on the request intake
  // (no user row exists to load answers from) with override AUTO.
  const country = resolveCountryFromPhone(
    answers.phone_number || answers.personal?.phone_number || answers.personal?.phone || "",
  );
  const fastingContext = {
    ...resolveFastingContext({
      religion: answers.religion,
      christian_fasting_style: answers.christianFastingStyle,
      override: FASTING_OVERRIDES.AUTO,
      date: now,
      time_zone: COUNTRY_TIME_ZONES[country] || COUNTRY_TIME_ZONES.EG,
    }),
    religion: answers.religion || null,
    country_code: country,
  };
  const clinicalConstraints = deriveClinicalConstraints(answers) || {};

  // Reader analog: display-meals pipeline (served -> normalised -> fasting
  // -> no-swap notes -> annotated).
  const displayMeals = servedCulinaryMeals(masterProgram || {}).length > 0
    ? normalizeCulinaryMealsForDisplay(servedCulinaryMeals(masterProgram || {}))
    : (masterProgram?.nutrition?.meals || []);
  const meals = annotateServedMealsLogistics(annotateServedMeals(withNoSwapNotes(applyFastingToMeals(displayMeals, fastingContext, clinicalConstraints))));

  // Reader analog: Gulf heat advisory + cardio advisories.
  const heatAdvisory = getGulfHeatAdvisory({ country_code: country, date: now });
  const advisories_ar = [];
  if (fastingContext?.mode === "RAMADAN") advisories_ar.push(RAMADAN_CARDIO_GUIDANCE_AR);
  if (heatAdvisory?.active) advisories_ar.push(heatAdvisory.message_ar);

  // Reader analog: cardio card (getPracticalCardioPrescription on the
  // intake answers + engine sessions with the Q48 / beta-blocker nulling).
  const cardioPayload = masterProgram.cardio || {};
  const conditions = [
    ...(answers.medical_conditions?.selected || []),
    ...(Array.isArray(answers.dangerous_symptoms) ? answers.dangerous_symptoms.filter((s) => s !== "NONE") : []),
  ];
  const injuries = answers.injuries_map?.has_injuries === false ? [] : (answers.injuries_map?.selected_areas || []).filter((a) => a && a !== "none");
  const setup = String(answers.training_environment || "").toLowerCase();
  const machinesAvailable = !["calisthenics_bands", "home_bodyweight", "minimal_equipment", "home_gym"].includes(setup);
  const engineStrategy = masterProgram.cardio_program?.plan_specification?.strategy;
  const cardio = {
    ...getPracticalCardioPrescription({
      ...(engineStrategy === "STEPS_ONLY" && !cardioPayload.type ? { type: "RECOVERY_WALK" } : {}),
      ...cardioPayload,
      medicalConditions: [...conditions, ...injuries, ...(answers.is_pregnant === true ? ["PREGNANT"] : [])],
      weight_kg: cardioPayload.weight_kg ?? (Number(answers.weight_kg) || null),
      height_cm: cardioPayload.height_cm ?? (Number(answers.height_cm) || null),
      age: cardioPayload.age ?? (Number(answers.age) || null),
      neat_level: answers.neat_level,
      occupation: answers.occupation_type,
      // B34-E: the client's real goal — without it the practical engine
      // defaulted every client to fat_loss and a gain client was served
      // deficit/fat-burning NEAT wording.
      goal: answers.primary_goal || undefined,
      machines_available: cardioPayload.machines_available ?? machinesAvailable,
    }),
    advisories_ar,
  };

  // P1-B1: the served card shows the prescription's step number, never an
  // invented one (reader analog).
  const prescriptionStepTarget = masterProgram.cardio_program?.prescription?.daily_step_target;
  if (Number.isInteger(prescriptionStepTarget) && prescriptionStepTarget > 0) {
    cardio.daily_steps_target = prescriptionStepTarget;
  }

  // P0-A16 (Q48): zones computed on an estimated age are held for coach
  // review instead of serving guessed BPM numbers (reader analog).
  const v2Sessions = masterProgram.cardio_program?.weekly_schedule?.sessions || [];
  const v2ZonesEstimated = v2Sessions.some((s) => s?.heart_rate_target?.is_age_estimated === true);
  if (v2ZonesEstimated) {
    cardio.heart_rate_zones_held_for_review = true;
    cardio.zones_hold_notice_ar = "مناطق النبض محجوزة لمراجعة المدرب لحد ما السن يتأكد — اعتمد على اختبار الكلام لحد ما يراجعها.";
  }
  const serveMeds = [
    ...(Array.isArray(answers.current_meds_supplements_list) ? answers.current_meds_supplements_list : []),
    String(answers.current_meds_supplements || ""),
  ];
  // P1-B8: serve the V2 progression plan and the joint weekly load with
  // iron training on the card (reader analog).
  const v2Schedule = masterProgram.cardio_program?.weekly_schedule || {};
  if (Array.isArray(v2Schedule.progression)) {
    cardio.progression = v2Schedule.progression;
  }
  if (v2Schedule.weekly_load) {
    cardio.weekly_load = v2Schedule.weekly_load;
  }
  if (isBetaBlockerMedication(serveMeds) && cardio.heart_rate_target) {
    cardio.heart_rate_target = {
      ...cardio.heart_rate_target,
      max_heart_rate_bpm: null,
      target_range_bpm: null,
      range_display: null,
      min_bpm: null,
      max_bpm: null,
      talk_test_only: true,
      guidance_ar: "إرشاد اختبار الكلام فقط: أدوية حاصرات بيتا بتغيّر نبض القلب، فأرقام النبض مش موثوقة — اعتمد على قدرتك على الكلام بجمل كاملة أثناء الكارديو.",
    };
  }
  // B7-1 (#10): serve the engine's weekly sessions on the card, with the
  // per-session estimated-BPM nulling (reader analog).
  if (v2Sessions.length > 0) {
    cardio.sessions = v2Sessions.map((session) => {
      const target = session?.heart_rate_target;
      const carriesEstimatedBpm = target?.is_age_estimated === true
        && (target.estimated_hr_max != null
          || target.target_range_bpm != null
          || target.target_low_bpm != null
          || target.target_high_bpm != null);
      if (!carriesEstimatedBpm) return { ...session };
      return {
        ...session,
        heart_rate_target: {
          ...target,
          estimated_hr_max: null,
          target_range_bpm: null,
          target_low_bpm: null,
          target_high_bpm: null,
          talk_test_only: true,
          guidance_ar: "مناطق النبض محجوزة لمراجعة المدرب لحد ما السن يتأكد — اعتمد على اختبار الكلام لحد ما يراجعها.",
        },
      };
    });
    // B34-C (reader analog, added at the batch-34 full gate): the card's
    // headline numbers are the plan's own session numbers, not the
    // practical rebuild's generic defaults. The reader gained this fill
    // in B34-C; the preview mirror must carry it too or the two
    // client_views drift (the batch9 preview test caught exactly this).
    const coachSetDuration = cardioPayload.duration_minutes ?? cardioPayload.session_duration_min;
    const coachSetSessions = cardioPayload.sessions_per_week ?? cardioPayload.weekly_sessions;
    const sessionDurations = v2Sessions
      .map((s) => Number(s?.duration_minutes))
      .filter((d) => Number.isFinite(d) && d > 0);
    if (sessionDurations.length > 0 && coachSetDuration == null) {
      cardio.duration_minutes = sessionDurations[0];
    }
    if (coachSetSessions == null) {
      cardio.sessions_per_week = v2Sessions.length;
    }
  }

  // Reader analog: first training session + mobility protocol. No deload
  // is applied (no progression state exists for a fresh intake) and no
  // clinical lockout is applied (a lockout is raised by a check-in, and
  // none exists yet) — see the §0 note above.
  const trainingNode = masterProgram.training || masterProgram.training_program || {};
  let sessionRaw = null;
  if (Array.isArray(trainingNode.sessions) && trainingNode.sessions.length > 0) {
    sessionRaw = trainingNode.sessions[0];
  } else if (Array.isArray(trainingNode.weeks) && trainingNode.weeks.length > 0 && Array.isArray(trainingNode.weeks[0].sessions) && trainingNode.weeks[0].sessions.length > 0) {
    sessionRaw = trainingNode.weeks[0].sessions[0];
  }

  let training_session = sessionRaw ? JSON.parse(JSON.stringify(sessionRaw)) : null;
  if (training_session) {
    const sessionPattern = training_session.pattern || training_session.type || (training_session.name?.includes("سفلي") || training_session.name?.includes("أرجل") ? "LOWER" : (training_session.name?.includes("علوي") || training_session.name?.includes("صدر") || training_session.name?.includes("ظهر") ? "UPPER" : "FULL_BODY"));
    const storedMobilityStatus = masterProgram.mobility_program?.prescription?.status;
    const sessionMobility = buildSessionMobilityProtocol(sessionPattern, injuries, {
      ...(storedMobilityStatus ? { mobilityPrescriptionStatus: storedMobilityStatus } : {}),
    });
    training_session.dynamic_warmup = sessionMobility.dynamic_warmup;
    training_session.static_cooldown = sessionMobility.static_cooldown;
    if (!Array.isArray(training_session.pre_workout_mobility) || training_session.pre_workout_mobility.length === 0) {
      training_session.pre_workout_mobility = sessionMobility.dynamic_warmup.exercises;
    }
    if (!Array.isArray(training_session.post_workout_stretches) || training_session.post_workout_stretches.length === 0) {
      training_session.post_workout_stretches = sessionMobility.static_cooldown.exercises;
    }
  }

  const client_view = {
    target_macros,
    meals,
    cardio,
    training_session,
    // B37-2: the plan's eating window, guidance for the client app
    // (reader analog below; the two client_views must not drift).
    eating_window: readPlanEatingWindow(masterProgram),
    readiness_guidance_ar: READINESS_GUIDANCE_AR,
  };

  // Reader analog: the served master-program copy carries its allergy
  // content flags (P0-A8 annotation); the stored row is never mutated,
  // and here there is no row at all — only the response copy is annotated.
  const servedCulinaryForResponse = servedCulinaryMeals(masterProgram || {});
  const servedProgramData = servedCulinaryForResponse.length > 0
    ? {
        ...masterProgram,
        nutrition_program: {
          ...(masterProgram?.nutrition_program || {}),
          culinary_meals: annotateServedMealsLogistics(annotateServedMeals(servedCulinaryForResponse)),
        },
      }
    : masterProgram;

  // Reader analog: the P0-A8 allergy check over the served plate, run on
  // the request intake. Violations are named for the coach (staff see the
  // full payload in the reader too); they do not withhold the preview.
  let allergyViolations = [];
  if (servedCulinaryForResponse.length > 0) {
    let allergyContext = {};
    try {
      allergyContext = buildAllergenContext(canonicalIntake, answers);
    } catch {
      allergyContext = {};
    }
    allergyViolations = plateAllergyViolations(servedCulinaryForResponse, allergyContext);
  }

  // Reader analog: the bedtime hour the client app uses for its static
  // caffeine cutoff guide (resolveClientBedtimeHour, same regex).
  const bedtimeRaw = answers.sleep_schedule?.bedtime_hour;
  const bedtime_hour = typeof bedtimeRaw === "string" && /^([01]?\d|2[0-3]):[0-5]\d$/.test(bedtimeRaw.trim()) ? bedtimeRaw.trim() : null;

  return {
    client_view,
    servedProgramData,
    allergyViolations,
    clinicalConstraints,
    fastingContext,
    heatAdvisory,
    bedtime_hour,
  };
}

export const generateProgramPreview = async (req, res) => {
  try {
    const { meta, options, ...intakePayload } = req.body;

    if (!req.body) {
      return res.status(400).json({ error: "Invalid intake form data" });
    }

    // B9-1 (#4): the preview is a coach review tool, not a plan hand-out.
    // Any logged-in user could call it before — including the client
    // themselves — and get a full program. The role is re-read from the
    // database, same as updateCustomProgram / setFastingOverride in this
    // file: the JWT carries no role claim to trust. Nothing in the web
    // app or the mobile app calls this route, so no UI breaks.
    const requester = req.user?.id ? await User.findByPk(req.user.id).catch(() => null) : null;
    if (!requester || !["COACH", "ADMIN"].includes(requester.role)) {
      return res.status(403).json({ error: "المعاينة متاحة للكوتش فقط" });
    }

    // P0-A2: same scope refusal as generate (a preview is still a plan handed
    // out, so a refused case gets no preview either).
    const scope = assessServiceScope(intakePayload);
    if (!scope.supported) {
      return res.status(422).json(outsideScopeResponse(scope));
    }

    const evaluationContext = Object.freeze({
      system_time: new Date().toISOString(),
      assessmentDate: (meta && meta.assessmentDate) || new Date().toISOString().split("T")[0]
    });

    const canonicalIntake = adaptIntakePayloadToCanonicalEngine(intakePayload);
    const intakeDecision = evaluateIntake(canonicalIntake, evaluationContext);
    if (intakeDecision.plan_status === "BLOCKED") {
      return res.status(400).json({ error: "Intake rejected", reasons: intakeDecision.decision_reasons });
    }

    // B9-1 (#4): a MEDICAL_REVIEW_REQUIRED case is held, not served full —
    // the same treatment as normal generation, which saves such a case as
    // a DRAFT the client never sees. The preview builds nothing for it:
    // the coach gets the hold with its reasons (so they know what to
    // review), and no program content at all — mirroring the reader's
    // client-side hold shape (has_program false, master_program null).
    if (intakeDecision.plan_status === "MEDICAL_REVIEW_REQUIRED") {
      return res.status(200).json({
        message: "الخطة محجوزة للمراجعة الطبية ولم تُعرض — راجع أسباب المراجعة تحت",
        plan_status: intakeDecision.plan_status,
        medical_review_required: true,
        has_program: false,
        is_pending_review: true,
        decision_reasons: intakeDecision.decision_reasons || [],
        review_flags: intakeDecision.review_flags || [],
        master_program: null,
        client_view: null,
      });
    }

    const catalog = await loadFoodCatalog();
    const masterProgram = buildMasterEngineV2({
      intake: toEngineInput(canonicalIntake, intakePayload),
      evaluationContext,
      nutritionFoodCatalog: catalog,
      options: options || {}
    });

    // The DRAFT conditions of generateProgram, restated for the preview so
    // the coach sees whether this intake would save as a draft: a failing
    // served plate (P0-A7), a failing final training/cardio check (P0-A11),
    // or heart-rate zones computed on an estimated age (P0-A16 / Q48).
    const culinaryReviewRequired = masterProgram.nutrition_program?.culinary_preflight?.status === "REVIEW_REQUIRED";
    const finalPreflightReviewRequired =
      masterProgram.training_program?.final_preflight?.status === "REVIEW_REQUIRED" ||
      masterProgram.cardio_program?.final_preflight?.status === "REVIEW_REQUIRED";
    const zonesHeldForReview = masterProgram.cardio_program?.heart_rate_zones_held_for_review === true;

    // Skip DB save for preview — but the coach now sees the same shaped
    // plan the client would see (client_view), not the raw master program.
    const shaped = buildPreviewClientView({
      canonicalIntake,
      intakePayload,
      masterProgram,
      now: new Date(),
    });
    return res.status(200).json({
      message: "Preview program generated successfully (V2)",
      plan_status: intakeDecision.plan_status,
      medical_review_required: false,
      culinary_review_required: culinaryReviewRequired,
      final_preflight_review_required: finalPreflightReviewRequired,
      heart_rate_zones_held_for_review: zonesHeldForReview,
      would_save_as_draft: culinaryReviewRequired || finalPreflightReviewRequired || zonesHeldForReview,
      culinary_preflight: masterProgram.nutrition_program?.culinary_preflight || null,
      allergy_violations: shaped.allergyViolations,
      has_program: true,
      is_pending_review: false,
      program_id: null,
      version: null,
      master_program: shaped.servedProgramData,
      lifestyle: { bedtime_hour: shaped.bedtime_hour },
      clinical_constraints: shaped.clinicalConstraints,
      clinical_lockout: { active: false },
      fasting_context: shaped.fastingContext,
      heat_advisory: shaped.heatAdvisory,
      client_view: shaped.client_view,
    });

  } catch (err) {
    console.error("generateProgramPreview error:", err);
    return res.status(500).json({ error: "Failed to generate preview program", details: err.message });
  }
};

export const generateAndSaveProgram = async (req, res) => {
  try {
    const { client_code, phone_number, full_name, email, ...intakePayload } = req.body;
    
    if (!intakePayload || !intakePayload.personal) {
      return res.status(400).json({ error: "Invalid intake form data" });
    }

    // P0-A2: refuse before any user, submission, or program row is created.
    const scope = assessServiceScope(intakePayload);
    if (!scope.supported) {
      return res.status(422).json(outsideScopeResponse(scope));
    }

    const evaluationContext = Object.freeze({
      system_time: new Date().toISOString(),
      assessmentDate: new Date().toISOString().split("T")[0]
    });

    // 1. Evaluate Intake on the adapted (canonical) intake, like the preview
    // handler: the gate must see the same intake the master engine builds
    // from, or flat-form safety values never reach it.
    const canonicalIntake = adaptIntakePayloadToCanonicalEngine(intakePayload);
    const intakeDecision = evaluateIntake(canonicalIntake, evaluationContext);
    if (intakeDecision.plan_status === "BLOCKED") {
      return res.status(400).json({ error: "Intake rejected", reasons: intakeDecision.decision_reasons });
    }

    // R1: a MEDICAL_REVIEW_REQUIRED plan is a draft for the coach, never an
    // ACTIVE plan the client can follow. Only READY results create ACTIVE.
    const requiresMedicalReview = intakeDecision.plan_status === "MEDICAL_REVIEW_REQUIRED";

    // 2. Load Catalog & Build Master Engine V2
    // H1 (CB4/CB7): regenerating a client who already has a program must
    // not wipe their adaptation history or coach step target. The
    // previous program's state is read first (best effort — a lookup
    // failure never blocks generation) and passed into the build, which
    // re-applies the preserved calorie offset / diet-break state and the
    // coach step target.
    let preservedStateForRegen = null;
    // B23-14 (Q2): the coach's intensity-cap clearance, read off the latest
    // program before the build so a fresh generation keeps it.
    let intensityClearanceForRegen = null;
    try {
      const existingUserForRegen = phone_number && phone_number !== "01000000000"
        ? await User.findOne({ where: { phone_number, role: "CLIENT" } })
        : (client_code ? await User.findOne({ where: { client_code, role: "CLIENT" } }) : null);
      if (existingUserForRegen) {
        const existingProgramForRegen = await Program.findOne({
          where: { user_id: existingUserForRegen.id },
          order: [["id", "DESC"]],
        });
        const prevData = existingProgramForRegen?.program_data;
        if (prevData && typeof prevData === "object" && prevData.adaptation_state) {
          preservedStateForRegen = prevData.adaptation_state;
        }
        intensityClearanceForRegen = readIntensityClearance(prevData);
      }
    } catch (regenStateError) {
      console.error("generateAndSaveProgram preserved-state lookup skipped:", regenStateError?.message || regenStateError);
    }
    const catalog = await loadFoodCatalog();
    const masterProgram = buildMasterEngineV2({
      intake: toEngineInput(canonicalIntake, intakePayload),
      evaluationContext,
      nutritionFoodCatalog: catalog,
      options: {
        ...(preservedStateForRegen ? { adaptation_state: preservedStateForRegen } : {}),
        ...(intensityClearanceForRegen ? { coach_intensity_clearance: intensityClearanceForRegen } : {}),
      },
    });

    // 3. Find or Create User in MariaDB `z`
    // B26-C5: a name is only stored when one is actually supplied. A
    // generic placeholder is never persisted as the client's name: a
    // nameless client is stored with no name (null), and every display
    // falls back to a code-derived label instead.
    const suppliedName = full_name || `${intakePayload.personal.firstName || ""} ${intakePayload.personal.lastName || ""}`.trim();
    const clientPhone = phone_number || "01000000000";
    const clientEmail = email || `${intakePayload.personal.firstName?.toLowerCase() || "client"}.${Date.now()}@example.com`;
    const code = client_code || `CLIENT-${Date.now().toString().slice(-4)}`;

    let user = null;
    if (phone_number && phone_number !== "01000000000") {
      user = await User.findOne({ where: { phone_number, role: "CLIENT" } });
    }
    if (!user && client_code) {
      user = await User.findOne({ where: { client_code, role: "CLIENT" } });
    }

    if (!user) {
      user = await User.create({
        client_code: code,
        full_name: suppliedName || null,
        phone_number: clientPhone,
        email: clientEmail,
        role: "CLIENT",
      });
    } else {
      // B26-A (P2): same rule as submitPublicIntake — a generated draft
      // must not overwrite the stored name when the intake supplies no
      // name. The old fallback used to erase the name the coach entered
      // at creation ("عميل تجريبي" became "متدرب جديد").
      if (suppliedName) user.full_name = suppliedName;
      if (clientPhone && user.phone_number === "01000000000") {
        user.phone_number = clientPhone;
      }
      await user.save();
    }

    // B23-13 (Q7): regeneration over an existing program is COACH/ADMIN
    // only. Checked after the user is resolved and BEFORE any submission
    // or program row is created, so a refused regeneration leaves nothing
    // behind.
    const existingProgram = await loadLatestProgramRow(user.id);
    if (!(await canRegenerateOverExisting(req, existingProgram))) {
      return res.status(403).json({ error: "إعادة توليد خطة موجودة متاحة للكوتش أو المشرف فقط" });
    }
    // B23-13: the correction diff against the previous submission.
    const correctionChanges = existingProgram
      ? await diffAgainstPreviousSubmission(user.id, canonicalIntake)
      : [];
    const isCorrection = existingProgram?.status === "ACTIVE" && correctionChanges.length > 0;

    // 4. Save Intake Submission
    const submission = await IntakeSubmission.create({
      user_id: user.id,
      answers: { _isEncrypted: true, data: encryptMedicalData(intakePayload) },
      status: "PROCESSED"
    });

    // 5. Save or Update Program with an explicit status: never the ACTIVE
    // default, and never keep an existing ACTIVE status for a plan that
    // now requires medical review — or whose served plate failed the
    // culinary preflight (P0-A7: an invalid plate is never served, even
    // when it replaces a previously ACTIVE plan) — or whose FINAL training
    // weeks or FINAL cardio sessions failed the final check (P0-A11).
    const culinaryReviewRequired = masterProgram.nutrition_program?.culinary_preflight?.status === "REVIEW_REQUIRED";
    const finalPreflightReviewRequired =
      masterProgram.training_program?.final_preflight?.status === "REVIEW_REQUIRED" ||
      masterProgram.cardio_program?.final_preflight?.status === "REVIEW_REQUIRED";
    // P0-A16 (Q48): same zones-held rule on the update path — a plan whose
    // zones were computed on an estimated age never keeps ACTIVE.
    const zonesHeldForReview = masterProgram.cardio_program?.heart_rate_zones_held_for_review === true;
    // B23-13 (Q1/Q2/Q3): where the rebuilt plan lands — a NEW DRAFT row
    // with the flag for a correction over ACTIVE (the served row is
    // untouched), an in-place overwrite for a DRAFT (no flag), and as today
    // for an identical regeneration over ACTIVE (in-place overwrite, no flag).
    let program = existingProgram;
    let programDataToSave = masterProgram;
    let correctionFlags = null;
    if (program && isCorrection) {
      correctionFlags = buildCorrectionFlags({
        changes: correctionChanges,
        oldTargets: readProgramMacroTargets(program.program_data),
        newTargets: readProgramMacroTargets(masterProgram),
      });
      programDataToSave = { ...masterProgram, correction_flags: correctionFlags };
      program = await createProgramRow(user.id, programDataToSave, "DRAFT");
    } else if (program && program.status === "DRAFT") {
      program.program_data = reconcilePlanConsistencyOnSave(masterProgram);
      program.status = "DRAFT";
      if (typeof program.changed === "function") program.changed("program_data", true);
      await program.save();
    } else if (program) {
      program.program_data = reconcilePlanConsistencyOnSave(masterProgram);
      if (requiresMedicalReview || culinaryReviewRequired || finalPreflightReviewRequired || zonesHeldForReview) {
        program.status = "DRAFT";
      }
      if (typeof program.changed === "function") program.changed("program_data", true);
      await program.save();
    } else {
      program = await createProgramRow(
        user.id,
        masterProgram,
        requiresMedicalReview || culinaryReviewRequired || finalPreflightReviewRequired ? "DRAFT" : "ACTIVE"
      );
    }

    return res.status(201).json({
      message: "Program generated and saved successfully to MariaDB z",
      user: {
        id: user.id,
        client_code: user.client_code,
        full_name: user.full_name,
        email: user.email,
        phone_number: user.phone_number
      },
      submission_id: submission.id,
      program_id: program.id,
      plan_status: intakeDecision.plan_status,
      medical_review_required: requiresMedicalReview,
      culinary_review_required: culinaryReviewRequired,
      culinary_preflight_issues: masterProgram.nutrition_program?.culinary_preflight?.issues || [],
      program_status: program.status,
      ...(correctionFlags ? { correction_flags: correctionFlags } : {}),
      master_program: programDataToSave
    });

  } catch (err) {
    console.error("generateAndSaveProgram error:", err);
    return res.status(500).json({ error: "Failed to generate and save program", details: err.message });
  }
};

/**
 * B23-14 (Q5): coach-only endpoint to record (or revoke) the cardio
 * intensity-cap clearance. The clearance lives ON the latest program
 * (program_data.cardio_program.clinical_guardrails.coach_intensity_clearance,
 * Q2/Q3) — no migration, JSON column. Generate handlers read the latest
 * program, so the NEXT regeneration serves MODERATE steady cardio; the
 * served ACTIVE plan itself does not change until it is regenerated. The
 * clearance stands until revoked (Q9) and never unblocks HIIT (Q4 — that
 * guard invokes a medical/doctor's clearance, not the coach's).
 *
 * PUT /api/v1/programs/:user_id/intensity-cap-clearance
 * Body: { confirmed: boolean, notes: string }
 * - confirmed true + non-empty notes → record the clearance (level MODERATE).
 * - confirmed false + non-empty notes → revoke it (requires one recorded).
 * Audited as COACH_INTENSITY_CAP_CLEARANCE.
 */
export const setIntensityCapClearance = async (req, res) => {
  try {
    const requester = req.user?.id ? await User.findByPk(req.user.id).catch(() => null) : null;
    if (!requester || !["COACH", "ADMIN"].includes(requester.role)) {
      return res.status(403).json({ success: false, error: "تصريح سقف شدة الكارديو متاح للكوتش أو المشرف فقط" });
    }
    const targetUserId = req.params?.user_id || req.body?.user_id;
    if (!targetUserId) {
      return res.status(400).json({ success: false, error: "user_id is required" });
    }
    const targetUser = await User.findByPk(targetUserId).catch(() => null)
      || await User.findOne({ where: { client_code: String(targetUserId) } }).catch(() => null);
    if (!targetUser) {
      return res.status(404).json({ success: false, error: "المتدرب غير موجود" });
    }
    const notes = String(req.body?.notes || "").trim();
    if (!notes) {
      return res.status(400).json({ success: false, error: "يجب تدوين ملاحظات التصريح قبل تسجيله" });
    }
    const program = await Program.findOne({ where: { user_id: targetUser.id }, order: [["id", "DESC"]] });
    if (!program) {
      return res.status(404).json({ success: false, error: "لا توجد خطة لهذا المتدرب لتسجيل التصريح عليها" });
    }
    const programData = program.program_data && typeof program.program_data === "object" ? program.program_data : {};
    // The guardrails live under cardio_program (the v2 object) in program_data.
    if (!programData.cardio_program || typeof programData.cardio_program !== "object") {
      return res.status(409).json({ success: false, error: "الخطة الحالية لا تحمل برنامج كارديو لتسجيل التصريح عليه" });
    }
    const existingClearance = programData.cardio_program?.clinical_guardrails?.coach_intensity_clearance || null;
    const confirmed = req.body?.confirmed;
    if (confirmed === true) {
      const clearance = {
        cleared_by: requester.id,
        cleared_by_name: requester.full_name || requester.name || requester.username || null,
        cleared_at: new Date().toISOString(),
        notes,
        level: "MODERATE",
      };
      programData.cardio_program = {
        ...programData.cardio_program,
        clinical_guardrails: {
          ...(programData.cardio_program.clinical_guardrails || {}),
          coach_intensity_clearance: clearance,
        },
      };
      program.program_data = programData;
      if (typeof program.changed === "function") program.changed("program_data", true);
      await program.save();
      recordAuditEvent({
        event: "COACH_INTENSITY_CAP_CLEARANCE",
        req,
        status: "SUCCESS",
        userId: requester.id,
        userRole: requester.role,
        details: {
          target_user_id: targetUser.id,
          program_id: program.id,
          action: "CLEARED",
          cleared_by_name: clearance.cleared_by_name,
          notes,
        },
      });
      return res.status(200).json({
        success: true,
        message: "تم تسجيل تصريح رفع سقف شدة الكارديو إلى معتدل. تُطبَّق الشدة الجديدة عند إعادة توليد الخطة.",
        coach_intensity_clearance: clearance,
      });
    }
    if (confirmed === false) {
      if (!existingClearance?.cleared_by) {
        return res.status(400).json({ success: false, error: "لا يوجد تصريح مسجل لإلغائه" });
      }
      programData.cardio_program = {
        ...programData.cardio_program,
        clinical_guardrails: {
          ...(programData.cardio_program.clinical_guardrails || {}),
          coach_intensity_clearance: null,
        },
      };
      program.program_data = programData;
      if (typeof program.changed === "function") program.changed("program_data", true);
      await program.save();
      recordAuditEvent({
        event: "COACH_INTENSITY_CAP_CLEARANCE",
        req,
        status: "SUCCESS",
        userId: requester.id,
        userRole: requester.role,
        details: { target_user_id: targetUser.id, program_id: program.id, action: "REVOKED", notes },
      });
      return res.status(200).json({
        success: true,
        message: "تم إلغاء تصريح رفع سقف شدة الكارديو — عاد السقف إلى منخفض عند إعادة التوليد.",
        coach_intensity_clearance: null,
      });
    }
    return res.status(400).json({ success: false, error: "confirmed must be true (record) or false (revoke)" });
  } catch (error) {
    console.error("Error in setIntensityCapClearance:", error);
    return res.status(500).json({ success: false, error: error.message });
  }
};

export const getUserPrograms = async (req, res) => {
  try {
    const programs = await Program.findAll({
      where: { user_id: req.user.id },
      order: [["createdAt", "DESC"]]
    });
    if (["COACH", "ADMIN"].includes(req.dbUser?.role)) return res.status(200).json({ programs });
    // A client gets what programs/active would give: published rows only (never a DRAFT), once
    // approved, servable, and without the coach's empty (held) exercise slots.
    const served = [];
    const owner = await User.findByPk(req.user.id, { attributes: ["plan_approval_status"] });
    if (["APPROVED", "PUBLISHED"].includes(owner?.plan_approval_status)) {
      for (const program of programs.filter((p) => p.status === "ACTIVE" || p.status === "ARCHIVED")) {
        const { culinaryBlock, allergyViolations, safetyUnknown } = await evaluatePlanServability(req.user.id, program.program_data);
        if (culinaryBlock || allergyViolations.length > 0 || safetyUnknown) continue;
        served.push({ ...program.toJSON(), program_data: withoutHeldRows(program.program_data) });
      }
    }
    return res.status(200).json({ programs: served });
  } catch (err) {
    console.error("getUserPrograms error:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
};

export const getPendingCheckins = async (req, res) => {
  try {
    // H6 (B-API-4): the pending queue is the coach's work list — only
    // rows awaiting a decision belong here. AUTO_APPLIED rows are
    // already decided (auto-applied at submit by the locked P1-B10
    // design); listing them as pending showed work the coach could not
    // do (approving one 409d) and the queue never drained for GREEN
    // clients. AUTO_APPLIED rows stay visible in the coach digest
    // (getCoachDigest, 14-day window), not here.
    const checkins = await CheckinSubmission.findAll({
      where: {
        status: "PENDING_REVIEW"
      },
      include: [
        {
          model: User,
          as: "user",
          attributes: ["id", "client_code", "full_name", "phone_number", "email", "subscription_package", "subscription_price", "subscription_status"],
          include: [
            {
              model: ProgressPhoto,
              as: "progressPhotos",
              attributes: ["id", "week_number", "pose", "photo_url", "notes", "createdAt"]
            },
            {
              model: CheckinSubmission,
              as: "checkinSubmissions",
              attributes: ["id", "week_number", "average_weight_kg", "waist_circumference_cm", "nutrition_adherence_percent", "createdAt"]
            }
          ]
        }
      ],
      order: [["createdAt", "DESC"]]
    });
    // The coach's default queue order: MAX first, then whoever has waited longest.
    checkins.sort(compareCoachPriority);
    // B29 (P3 / C4): the review header needs the client's goal, and this
    // payload never carried one — the review page hardcoded goal_type and
    // target_goal to null, so the badge fell back to plain fat loss and
    // the goal line read "غير محدد". Resolve it the same way the
    // check-in submit does: the plan's own goal wins, then the intake
    // goal. A missing goal never blocks the queue.
    await Promise.all(checkins.map(async (ch) => {
      try {
        const plan = await Program.findOne({ where: { user_id: ch.user_id, status: "ACTIVE" }, order: [["id", "DESC"]] }).catch(() => null);
        const intakeGoal = await resolveClientPrimaryGoal(ch.user_id).catch(() => null);
        const goalCode = plan?.program_data?.nutrition_program?.targets?.effective_goal
          || plan?.program_data?.nutrition_program?.targets?.resolved_goal
          || intakeGoal || null;
        if (goalCode && ch.user) ch.user.dataValues.goal_code = goalCode;
        const answers = await loadLatestIntakeAnswers(ch.user_id).catch(() => null);
        const start = Number(plan?.program_data?.client_profile?.starting_weight ?? answers?.weight_kg ?? answers?.body?.weightKg);
        if (start > 0 && ch.user) ch.user.dataValues.starting_weight = start;
      } catch { /* ignore — the queue must still load */ }
    }));
    return res.status(200).json({ checkins });
  } catch (err) {
    console.error("getPendingCheckins error:", err);
    return res.status(500).json({ error: "فشل جلب المتابعات", details: err.message });
  }
};

/** GET /api/v1/programs/checkin/history: the signed-in client's own check-ins (mobile app, no id in the URL). */
export const getMyCheckinHistory = async (req, res) => {
  const me = req.user?.id ? await User.findByPk(req.user.id, { attributes: ["id", "client_code"] }).catch(() => null) : null;
  if (!me) return res.status(401).json({ error: "Unauthorized: User account not found" });
  return getCheckinHistory({ user: req.user, params: { user_id: String(me.client_code || me.id) } }, res);
};

export const getCheckinHistory = async (req, res) => {
  try {
    const { user_id } = req.params;
    let user = await User.findOne({ where: { client_code: user_id } });
    if (!user && !isNaN(user_id)) {
      user = await User.findByPk(parseInt(user_id, 10));
    }
    if (!user) {
      user = await User.findOne({ where: { phone_number: user_id } });
    }

    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    // التحقق من الملكية: المتدرب يعرض متابعاته فقط والمدرب يعرض للجميع
    const authorized = await isAuthorizedUserOrCoach(req, user.id);
    if (!authorized) {
      return res.status(403).json({ error: "غير مصرح لك بعرض سجل متابعات متدرب آخر" });
    }

    const checkins = await CheckinSubmission.findAll({
      where: { user_id: user.id },
      order: [["createdAt", "ASC"]]
    });

    return res.status(200).json({ user, checkins });
  } catch (err) {
    console.error("getCheckinHistory error:", err);
    return res.status(500).json({ error: "فشل جلب سجل المتابعات", details: err.message });
  }
};

export const adaptProgramHandler = async (req, res) => {
  try {
    const { current_master_program, checkin_analysis, options } = req.body;
    if (!current_master_program || !checkin_analysis) {
      return res.status(400).json({ error: "current_master_program and checkin_analysis are required." });
    }
    const adaptedProgram = buildAdaptedPlan({
      currentMasterProgram: current_master_program,
      checkinAnalysis: checkin_analysis,
      options: options || {},
    });
    return res.status(200).json({ adapted_program: adaptedProgram });
  } catch (err) {
    console.error("adaptProgramHandler error:", err);
    return res.status(400).json({ error: err.message });
  }
};

const ARABIC_FOOD_CODE_MAP = [
  { keywords: ["قريش", "جبن قريش", "cottage"], code: "CHEESE_COTTAGE_LOW_FAT" },
  { keywords: ["بياض", "egg white"], code: "EGG_WHITE" },
  { keywords: ["بيض", "egg", "eggs"], code: "WHOLE_EGG" },
  { keywords: ["زبادي", "يوناني", "greek yogurt"], code: "YOGURT_GREEK_PLAIN_NONFAT" },
  { keywords: ["واي", "بروتين باودر", "whey"], code: "WHEY_PROTEIN_POWDER" },
  { keywords: ["دجاج", "فراخ", "صدور", "chicken"], code: "CHICKEN_BREAST_COOKED" },
  { keywords: ["لحم", "ستيك", "بقري", "beef", "sirloin"], code: "BEEF_TOP_SIRLOIN_LEAN" },
  { keywords: ["بلطي", "فيليه", "سمك", "tilapia"], code: "TILAPIA_COOKED" },
  { keywords: ["سلمون", "salmon"], code: "SALMON_ATLANTIC_COOKED" },
  { keywords: ["تونة", "تونه", "tuna"], code: "TUNA_CANNED_IN_WATER" },
  { keywords: ["شوفان", "oat", "oats", "oatmeal"], code: "OATS_ROLLED_RAW" },
  { keywords: ["توست", "خبز", "عيش", "toast", "bread"], code: "BREAD_WHOLE_WHEAT" },
  { keywords: ["موز", "banana"], code: "BANANA_RAW" },
  { keywords: ["أرز", "ارز", "رز", "rice"], code: "RICE_WHITE_COOKED" },
  { keywords: ["بطاطس", "potato"], code: "POTATO_BAKED" },
  { keywords: ["بطاطا", "sweet potato"], code: "SWEET_POTATO_BAKED" },
  { keywords: ["مكرونة", "مكرونه", "باستا", "pasta"], code: "PASTA_WHOLE_WHEAT_COOKED" },
  { keywords: ["زيت", "olive oil"], code: "OLIVE_OIL" },
  { keywords: ["فول سوداني", "سوداني", "peanut butter"], code: "PEANUT_BUTTER" },
  { keywords: ["لوز", "مكسرات", "almond", "almonds"], code: "ALMONDS_RAW" }
];

const FOOD_CODE_ALIASES = {
  CHEESE_COTTAGE_LOWFAT: "CHEESE_COTTAGE_LOW_FAT",
  CHEESE_COTTAGE: "CHEESE_COTTAGE_LOW_FAT",
  COTTAGE_CHEESE: "CHEESE_COTTAGE_LOW_FAT",
  EGG_WHOLE: "WHOLE_EGG",
  EGG_WHOLE_COOKED: "WHOLE_EGG",
  EGGS: "WHOLE_EGG",
  EGG_WHITES: "EGG_WHITE",
  GREEK_YOGURT: "YOGURT_GREEK_PLAIN_NONFAT",
  GREEK_YOGURT_PLAIN_NONFAT: "YOGURT_GREEK_PLAIN_NONFAT",
  WHEY_PROTEIN: "WHEY_PROTEIN_POWDER",
  CHICKEN_BREAST: "CHICKEN_BREAST_COOKED",
  BEEF_SIRLOIN: "BEEF_TOP_SIRLOIN_LEAN",
  BEEF_LEAN: "BEEF_TOP_SIRLOIN_LEAN",
  TILAPIA: "TILAPIA_COOKED",
  SALMON: "SALMON_ATLANTIC_COOKED",
  TUNA: "TUNA_CANNED_IN_WATER",
  OATS: "OATS_ROLLED_RAW",
  OATMEAL: "OATS_ROLLED_RAW",
  TOAST_WHOLE_WHEAT: "BREAD_WHOLE_WHEAT",
  WHOLE_WHEAT_BREAD: "BREAD_WHOLE_WHEAT",
  BANANA: "BANANA_RAW",
  WHITE_RICE: "RICE_WHITE_COOKED",
  RICE_WHITE: "RICE_WHITE_COOKED",
  POTATO: "POTATO_BAKED",
  SWEET_POTATO: "SWEET_POTATO_BAKED",
  SWEET_POTATO_COOKED: "SWEET_POTATO_BAKED",
  PASTA_WHOLE_WHEAT: "PASTA_WHOLE_WHEAT_COOKED",
  PASTA_WHOLE_WHEAT_COOKED: "PASTA_WHOLE_WHEAT_COOKED",
  OLIVE_OIL: "OLIVE_OIL",
  PEANUT_BUTTER: "PEANUT_BUTTER",
  ALMONDS: "ALMONDS_RAW",
  ALMONDS_RAW: "ALMONDS_RAW"
};

// An unrecognised food returns null. It used to fall back to "WHOLE_EGG", so rice with an unknown
// code was offered egg swaps.
function normalizeFoodCode(codeOrName) {
  if (!codeOrName) return null;
  const str = String(codeOrName).trim();
  const upper = str.toUpperCase();

  if (FOOD_CODE_ALIASES[upper]) return FOOD_CODE_ALIASES[upper];
  if (PLAN_FOOD_TO_REGISTRY[upper]) return PLAN_FOOD_TO_REGISTRY[upper];

  for (const item of SMART_SWAP_REGISTRY) {
    if (item.food_code === upper) return upper;
  }

  const lower = str.toLowerCase();
  for (const mapping of ARABIC_FOOD_CODE_MAP) {
    for (const kw of mapping.keywords) {
      if (lower.includes(kw)) {
        return mapping.code;
      }
    }
  }

  return null;
}

/**
 * P2-C3: grams, oil, and equivalence are judged on the food the client actually has,
 * not on its approximate registry twin. A code with a canonical row (every plan food,
 * including the 9 approximation foods like BASMATI_RICE) uses its own row; anything
 * else keeps the normalized registry code. The twin mapping stays, but only for
 * candidate listing and engine validation — never for the numbers.
 */
function valueCodeFor(originalCode, normalizedCode) {
  const upper = String(originalCode || "").trim().toUpperCase();
  if (upper && canonicalMacros(upper)) return upper;
  return normalizedCode;
}

/** The clinical restrictions of the client a swap request is for (signed-in client, or client_code from a coach). */
async function swapContextFor(req) {
  const requester = req.user?.id ? await User.findByPk(req.user.id).catch(() => null) : null;
  const code = String(req.body?.client_code || "").replace(/^#+/, "").trim();
  const clientForCoach = requester && ["COACH", "ADMIN"].includes(requester.role) && code
    ? await User.findOne({ where: { client_code: code } }).catch(() => null)
    : null;
  const baseCtx = await resolveSwapContext({ requester, clientForCoach, loadAnswers: loadLatestIntakeAnswers });
  const targetClient = requester?.role === "CLIENT" ? requester : clientForCoach;
  if (targetClient) {
    const activeProg = await Program.findOne({ where: { user_id: targetClient.id }, order: [["id", "DESC"]], attributes: ["program_data"] }).catch(() => null);
    const fastCtx = await resolveClientFastingContext(targetClient, activeProg?.program_data || {}).catch(() => null);
    if (fastCtx?.active && fastCtx?.mode === "CHRISTIAN_FAST") {
      return {
        ...baseCtx,
        isChristianFast: true,
        fastingDiet: fastCtx.diet,
        fasting_context: fastCtx,
      };
    }
  }
  return baseCtx;
}

/** Meal items the client cannot swap (protein powder) carry the note saying what to do instead. */
function withNoSwapNotes(meals = []) {
  if (!Array.isArray(meals)) return meals;
  return meals.map((meal) => ({
    ...meal,
    items: Array.isArray(meal?.items)
      ? meal.items.map((item) => (isNoSwapFood(item?.code || item?.food_code) && !item.note ? { ...item, note: NO_SWAP_NOTE_AR } : item))
      : meal?.items,
  }));
}

/** The served culinary meals inside a stored program, in either shape. */
function servedCulinaryMeals(programData = {}) {
  const fromNutritionProgram = programData?.nutrition_program?.culinary_meals;
  if (Array.isArray(fromNutritionProgram) && fromNutritionProgram.length > 0) return fromNutritionProgram;
  const topLevel = programData?.culinary_meals;
  if (Array.isArray(topLevel) && topLevel.length > 0) return topLevel;
  return [];
}

/**
 * B6-4 (#9): normalise served culinary meals to the display shape the
 * fasting pipeline and the phone contract expect (meal id/title/items with
 * code, name, amount in grams, p/c/f/cal). The culinary item fields are
 * aliased, never renamed away: the original object is spread first, so
 * swaps, household measurements and macro totals stay readable downstream.
 * A culinary meal carries no clock time, so `time` stays null instead of
 * an invented hour. Meal order is the stored order (meal_number).
 */
function normalizeCulinaryMealsForDisplay(culinaryMeals = []) {
  if (!Array.isArray(culinaryMeals)) return [];
  return culinaryMeals.map((meal, idx) => {
    const mealNumber = meal?.meal_number || idx + 1;
    return {
      ...meal,
      id: meal?.id || `m${mealNumber}`,
      title: meal?.meal_name_ar || meal?.recipe_title_ar || meal?.title || meal?.name || `الوجبة ${mealNumber}`,
      time: meal?.timing || meal?.time || null,
      items: (meal?.items || []).map((item, itemIdx) => ({
        ...item,
        id: item?.id || `i_${mealNumber}_${itemIdx + 1}`,
        code: item?.food_code || item?.code,
        name: item?.name_ar || item?.name || item?.name_en || "صنف غذائي",
        amount: Number(item?.portion_g ?? item?.amount ?? 100),
        unit: item?.unit || "جم",
        p: Number(item?.protein_g ?? item?.p ?? 0),
        c: Number(item?.carb_g ?? item?.c ?? 0),
        f: Number(item?.fat_g ?? item?.f ?? 0),
        cal: Math.round(item?.calories_kcal ?? item?.cal ?? 0),
        category: item?.category || "MAIN",
      })),
    };
  });
}

/**
 * P0-A7: the meal as it will actually be eaten must still pass the plate
 * check. After a live swap is computed, the meal that contains the swapped
 * food is rebuilt with the new item and checked intrinsically (targets,
 * portions, unsafe flags, protein presence). A failing post-swap meal refuses
 * the swap (409) and the served meal is left untouched — the server never
 * mutates the plan here, so refusing is the whole enforcement.
 * Returns null when the meal cannot be found or checked (the target-safety
 * check already enforced by the caller still applies); a checker error also
 * skips rather than blocking every swap on an internal failure.
 */
async function checkPostSwapMeal({ userId, fromCode, fromGrams, toCode, targetGrams, targetMacros }) {
  try {
    if (!userId || !fromCode || !toCode || !targetMacros) return null;
    const program = await Program.findOne({ where: { user_id: userId, status: "ACTIVE" }, order: [["id", "DESC"]] }).catch(() => null);
    let data = program?.program_data;
    if (typeof data === "string") {
      try { data = JSON.parse(data); } catch { data = null; }
    }
    const meals = servedCulinaryMeals(data || {});
    let best = null;
    meals.forEach((meal) => {
      for (const item of meal?.items || []) {
        if (normalizeFoodCode(item?.food_code || item?.code) !== fromCode) continue;
        const gap = Math.abs((Number(item.portion_g ?? item.amount) || 0) - (Number(fromGrams) || 0));
        if (!best || gap < best.gap) best = { gap, meal, item };
      }
    });
    if (!best) return null;
    const postSwapMeal = {
      ...best.meal,
      items: (best.meal.items || []).map((item) => (item === best.item ? {
        ...item,
        food_code: toCode,
        portion_g: targetGrams,
        protein_g: targetMacros.protein_g,
        carb_g: targetMacros.carbs_g,
        fat_g: targetMacros.fat_g,
        calories_kcal: targetMacros.calories,
      } : item)),
    };
    const result = evaluateCulinaryMeal(postSwapMeal);
    const blocking = result.issues.filter((i) => i.severity !== "note");
    if (blocking.length === 0) return null;
    return {
      blocked: true,
      reason_ar: `البديل ده هيبوظ الوجبة (${blocking.map((i) => i.message_ar).join(" ")}). اختار بديل تاني أو راجع الكوتش.`,
      issues: blocking,
    };
  } catch (err) {
    console.error("checkPostSwapMeal skipped:", err.message);
    return null;
  }
}

/**
 * The meal a food sits in on the client's active plan (the portion closest to the one asked about
 * when it appears more than once), as a swap-registry meal category; null when not found.
 * The mobile app names no meal, and breakfast bread must not be offered rice.
 */
async function mealCategoryFromClientPlan(userId, registryCode, grams) {
  if (!userId || !registryCode) return null;
  const program = await Program.findOne({ where: { user_id: userId, status: "ACTIVE" }, order: [["id", "DESC"]] }).catch(() => null);
  let data = program?.program_data;
  if (typeof data === "string") {
    try { data = JSON.parse(data); } catch { data = null; }
  }
  const meals = data?.nutrition?.meals?.length ? data.nutrition.meals : (data?.nutrition_program?.culinary_meals || []);
  let best = null;
  meals.forEach((meal, index) => {
    for (const item of meal?.items || []) {
      if (normalizeFoodCode(item?.food_code || item?.code) !== registryCode) continue;
      const gap = Math.abs((Number(item.portion_g ?? item.amount) || 0) - (Number(grams) || 0));
      if (!best || gap < best.gap) best = { gap, meal, index };
    }
  });
  if (!best) return null;
  const name = String(best.meal.meal_name_ar || best.meal.title || best.meal.name || "");
  if (/سناك|snack/i.test(name)) return "SNACK";
  if (/فطار|إفطار|افطار|breakfast/i.test(name) || (!name && best.index === 0)) return "BREAKFAST";
  return "MAIN_MEAL";
}

/** The swap registry's meal category for a meal named by the app, or null when none is named. */
function mealCategoryFromContext(mealContext) {
  const raw = String(mealContext || "").trim();
  if (!raw) return null;
  const context = raw.toUpperCase();
  // B23-29: pattern codes (BREAKFAST_SAVORY, BREAKFAST_DAIRY_FRUIT,
  // BREAKFAST_LEGUME, SNACK_*) and the Arabic breakfast/snack names count
  // as their meal — the old exact match sent them all to MAIN_MEAL and
  // the breakfast lock never fired for them.
  if (context === "BREAKFAST" || context.startsWith("BREAKFAST_")) return "BREAKFAST";
  if (context === "SNACK" || context.startsWith("SNACK_")) return "SNACK";
  if (/فطار|إفطار|افطار/.test(raw)) return "BREAKFAST";
  if (/سناك/.test(raw)) return "SNACK";
  return "MAIN_MEAL";
}

export const getSwapCandidatesHandler = async (req, res) => {
  try {
    const { food_code, name_ar, meal_context, source_grams } = req.body;
    const normalizedCode = normalizeFoodCode(food_code) || normalizeFoodCode(name_ar);
    if (!normalizedCode) {
      return res.status(200).json({ candidates: [], message_ar: "لا توجد بدائل مسجلة لهذا الصنف." });
    }
    // Protein powder has no swap (owner rule): the client takes it, or tells the coach it ran out.
    if (isNoSwapFood(normalizedCode) || isNoSwapFood(food_code)) {
      return res.status(200).json({ candidates: [], message_ar: NO_SWAP_NOTE_AR });
    }
    const grams = Number(source_grams) || 100;
    // P2-C3: the numbers use the food the client actually has (see valueCodeFor).
    const valueCode = valueCodeFor(food_code, normalizedCode);
    const clinicalContext = await swapContextFor(req);
    const mealCategory = mealCategoryFromContext(meal_context)
      || (req.user?.id ? await mealCategoryFromClientPlan(req.user.id, normalizedCode, grams) : null);

    // With no meal named (the mobile app sends none) every food of the same macro type is a
    // candidate; the family rule below keeps only what is eaten the same way.
    let candidates = mealCategory ? listSmartSwapCandidates(normalizedCode, mealCategory) : [];
    if (!candidates || candidates.length === 0) {
      const current = getSmartFoodRegistryItem(normalizedCode);
      if (current) {
        candidates = SMART_SWAP_REGISTRY.filter(
          (item) => item.food_code !== normalizedCode && item.macro_type === current.macro_type
        );
      }
    }

    const currentItem = getSmartFoodRegistryItem(normalizedCode);
    const enrichedCandidates = (candidates || []).map((cand) => {
      let targetGrams = 100;
      let displayAr = `${cand.name_ar}`;
      if (currentItem) {
        try {
          const swapCalc = calculateSmartSwap({
            current_food_code: normalizedCode,
            current_portion_g: grams,
            target_food_code: cand.food_code,
            meal_category: mealCategory && cand.meal_categories?.includes(mealCategory) ? mealCategory : cand.meal_categories?.[0]
          });
          targetGrams = swapCalc.target_food.portion_g;
          displayAr = swapCalc.target_food.serving_display_ar;
        } catch (e) {
          // P2-C3: fail closed. The engine refusing a candidate never falls back to
          // a hand-computed portion (the old fallback bypassed the meal-category
          // rule); the candidate is simply not listed.
          return null;
        }
      }
      // Portion from the same food data the value check and the plan use, judged
      // on the food the client actually has (P2-C3 valueCode), not its twin.
      const oneSourceGrams = currentItem ? liveSwapTargetGrams(valueCode, grams, cand.food_code, cand.macro_type) : null;
      if (oneSourceGrams) {
        targetGrams = oneSourceGrams;
        displayAr = liveSwapServingText(cand, oneSourceGrams);
      }
      // A leaner swap comes with the missing fat as olive oil, shown in its line.
      const oil = currentItem ? liveSwapOilAddition(valueCode, grams, cand.food_code, targetGrams) : 0;
      // #34: the row also carries the target's own numbers (protein/carbs/fat/
      // calories, oil included) from the same engine value the executed swap
      // reports, so the client can compare a candidate against what it replaces.
      // The rounding matches calculateSwapHandler's macros exactly.
      const value = currentItem ? liveSwapValueWithOil(valueCode, grams, cand.food_code, targetGrams) : null;
      return {
        food_code: cand.food_code,
        name_ar: cand.name_ar,
        name_en: cand.name_en,
        macro_type: cand.macro_type,
        target_grams: targetGrams,
        oil_addition_g: oil,
        ...(value ? {
          calories: Math.round(value.kcal),
          protein_g: Math.round(value.protein * 10) / 10,
          carbs_g: Math.round(value.carbs * 10) / 10,
          fat_g: Math.round(value.fat * 10) / 10,
        } : {}),
        display_ar: `${displayAr}${liveSwapOilText(oil)}`,
        serving_display_ar: `${displayAr}${liveSwapOilText(oil)}`
      };
    }).filter(Boolean);

    // Only what the client's own meal plan could contain: allergies, conditions, and the diabetic
    // potato portion.
    // ...and eaten the same way with about the same energy (swapExchangeRules).
    const safeCandidates = enrichedCandidates.filter((cand) => isSwapFoodSafe(cand.food_code, clinicalContext, cand.target_grams, mealCategory)
      && isLiveSwapEquivalent(valueCode, grams, cand.food_code, cand.target_grams));
    return res.status(200).json({ candidates: safeCandidates });
  } catch (err) {
    console.error("getSwapCandidatesHandler error:", err);
    return res.status(500).json({ error: "فشل استرجاع البدائل", details: err.message });
  }
};

export const calculateSwapHandler = async (req, res) => {
  try {
    // P0-A4: a client under an active clinical lockout cannot execute a food
    // swap. The target is resolved exactly like swapContextFor does (a client
    // swaps for themselves; a coach/admin swaps for the client_code given).
    // This mirrors the workout-log lockout, which also blocks before any
    // staff exemption: a locked client's plan is not to be changed at all.
    const swapRequester = req.user?.id ? await User.findByPk(req.user.id).catch(() => null) : null;
    const swapCode = String(req.body?.client_code || "").replace(/^#+/, "").trim();
    const swapTarget = swapRequester && ["COACH", "ADMIN"].includes(swapRequester.role) && swapCode
      ? await User.findOne({ where: { client_code: swapCode } }).catch(() => null)
      : (swapRequester?.role === "CLIENT" ? swapRequester : null);
    if (swapTarget) {
      const swapLock = await getActiveClinicalLockout(swapTarget.id);
      if (swapLock?.locked) {
        return res.status(403).json({
          success: false,
          code: "CLINICAL_SAFETY_LOCKOUT",
          error: "تم إيقاف استبدال الأكل بقرار أمان سريري (أعراض قلبية أو إغماء مرتبطة بالمجهود). يرجى التوقف الفوري عن المجهود ومراجعة الطبيب المختص وتزويد الكوتش بالتقرير الطبي لإلغاء القفل.",
          details: { locked: true, directive_ar: swapLock.directive_ar || null },
        });
      }
    }

    const {
      source_food_code,
      current_food_code,
      source_grams,
      current_portion_g,
      target_food_code,
      meal_context,
      meal_category,
    } = req.body;

    const fromCode = normalizeFoodCode(source_food_code || current_food_code);
    const toCode = normalizeFoodCode(target_food_code);
    if (!fromCode || !toCode) {
      return res.status(400).json({ error: "صنف غير معروف في قائمة البدائل" });
    }
    if (isNoSwapFood(fromCode) || isNoSwapFood(source_food_code || current_food_code)) {
      return res.status(409).json({ error: NO_SWAP_NOTE_AR, code: "NO_SWAP_FOR_FOOD" });
    }
    const fromGrams = Number(source_grams || current_portion_g) || 100;
    // P2-C3: the numbers use the food the client actually has (see valueCodeFor).
    // fromCode stays normalized for engine validation and the post-swap meal match.
    const valueCode = valueCodeFor(source_food_code || current_food_code, fromCode);
    // B23-29: the SOURCE meal from the client's plan wins over what the
    // request names — the request may name the wrong meal, and the lock must
    // follow the meal the food actually sits in. The swap is for swapTarget
    // (a coach swaps for the client_code given), so the plan lookup uses
    // that client. When no meal is known the safety category stays null so
    // the server swap layer fails closed for a locked client swapping to
    // dairy; the engine still gets a concrete category the target suits
    // (the same fallback the candidates handler uses).
    const planUserId = swapTarget?.id || req.user?.id;
    const planCategory = planUserId ? await mealCategoryFromClientPlan(planUserId, fromCode, fromGrams) : null;
    const namedCategory = meal_category || mealCategoryFromContext(meal_context);
    const safetyCategory = planCategory || namedCategory || null;
    const targetRegistryItem = getSmartFoodRegistryItem(toCode);
    const category = safetyCategory && targetRegistryItem?.meal_categories?.includes(safetyCategory)
      ? safetyCategory
      : (targetRegistryItem?.meal_categories?.[0] || "MAIN_MEAL");

    // A target the client's restrictions forbid is refused even when sent directly.
    // The context is resolved before computing so the swap engine itself
    // rejects an unsafe target (P0-A7 stage 3), not just the handler filter.
    const clinicalContext = await swapContextFor(req);
    const computed = calculateSmartSwap({
      current_food_code: fromCode,
      current_portion_g: fromGrams,
      target_food_code: toCode,
      meal_category: category,
      isTargetSafe: (code, grams) => isSwapFoodSafe(code, clinicalContext, grams, safetyCategory),
    });
    // Portion from the same food data the value check and the plan use (as in swap-candidates),
    // judged on the food the client actually has (P2-C3 valueCode), not its twin.
    const oneSourceGrams = liveSwapTargetGrams(valueCode, fromGrams, toCode, computed.macro_type);
    const targetItem = getSmartFoodRegistryItem(toCode);
    const result = oneSourceGrams && targetItem
      ? {
          ...computed,
          target_food: {
            ...computed.target_food,
            portion_g: oneSourceGrams,
            unit_count: Math.round((oneSourceGrams / targetItem.grams_per_household_unit) * 2) / 2,
            serving_display_ar: liveSwapServingText(targetItem, oneSourceGrams),
            serving_display_en: `${oneSourceGrams}g ${targetItem.name_en}`,
          },
        }
      : computed;

    if (!isSwapFoodSafe(toCode, clinicalContext, result.target_food.portion_g, safetyCategory)) {
      return res.status(409).json({ error: "البديل ده مش مناسب لحالتك الصحية أو الحساسية المسجلة", code: "SWAP_NOT_CLINICALLY_SAFE" });
    }
    if (!isLiveSwapEquivalent(valueCode, fromGrams, toCode, result.target_food.portion_g)) {
      return res.status(409).json({ error: "البديل ده مش من نفس نوع الأكل أو قيمته مش قريبة؛ اختار بديل من القايمة", code: "SWAP_NOT_EQUIVALENT" });
    }

    // The app shows the new item's calories and macros from these fields (it showed 0 without them),
    // including the olive oil a leaner swap adds.
    const value = liveSwapValueWithOil(valueCode, fromGrams, toCode, result.target_food.portion_g);
    const oil = value?.oil || 0;
    const macros = value ? {
      calories: Math.round(value.kcal),
      protein_g: Math.round(value.protein * 10) / 10,
      carbs_g: Math.round(value.carbs * 10) / 10,
      fat_g: Math.round(value.fat * 10) / 10,
      oil_addition_g: oil,
    } : {};
    const withOil = {
      name_ar: `${result.target_food.name_ar}${liveSwapOilText(oil)}`,
      serving_display_ar: `${result.target_food.serving_display_ar}${liveSwapOilText(oil)}`,
    };

    // P0-A7: the meal as it will actually be eaten must still pass the plate
    // check; a swap that breaks its meal is refused and the served meal stands.
    const mealCheck = await checkPostSwapMeal({
      userId: swapTarget?.id || null,
      fromCode,
      fromGrams,
      toCode,
      targetGrams: result.target_food.portion_g,
      targetMacros: value ? macros : null,
    });
    if (mealCheck?.blocked) {
      return res.status(409).json({ error: mealCheck.reason_ar, code: "SWAP_MEAL_CHECK_FAILED", issues: mealCheck.issues });
    }

    const swappedFood = {
      food_code: result.target_food.food_code,
      name_ar: withOil.name_ar,
      name_en: result.target_food.name_en,
      grams: result.target_food.portion_g,
      portion_g_rounded: result.target_food.portion_g,
      serving_display_ar: withOil.serving_display_ar,
      serving_display_en: result.target_food.serving_display_en,
      ...macros,
    };

    return res.status(200).json({
      swap: { ...result, target_food: { ...result.target_food, ...withOil, ...macros } },
      swapped_food: swappedFood
    });
  } catch (err) {
    console.error("calculateSwapHandler error:", err);
    // The engine itself refused an unsafe target (P0-A7 stage 3): same 409
    // the handler filter used to return, now enforced at the source.
    if (err?.code === "SWAP_NOT_CLINICALLY_SAFE") {
      return res.status(409).json({ error: "البديل ده مش مناسب لحالتك الصحية أو الحساسية المسجلة", code: "SWAP_NOT_CLINICALLY_SAFE" });
    }
    return res.status(400).json({ error: err.message });
  }
};

// Reads only the bedtime (HH:MM) from the client's latest intake, for the static caffeine
// cutoff guide in the client app. Never throws; returns null when unavailable.
/**
 * Latest intake answers for a client, decrypted and unwrapped. The public intake endpoint stores the
 * request body minus identity fields, i.e. { answers: { ...form } }, so the form fields sit one level down.
 */
export async function loadLatestIntakeAnswers(userId) {
  return decodeIntakeAnswers(await latestIntakeSubmission(userId));
}

/**
 * The intake for a safety check: null only when the client has no submission at all. Throws when one
 * exists but cannot be read, so "unreadable" is never taken for "no restrictions".
 */
async function loadIntakeAnswersForSafety(userId) {
  const submission = await latestIntakeSubmission(userId);
  if (!submission) return null;
  const answers = decodeIntakeAnswers(submission);
  const unusable = (v) => !v || typeof v !== "object" || Array.isArray(v);
  if (unusable(answers) || ("answers" in answers && unusable(answers.answers)) || answers._isEncrypted) {
    throw new Error("unusable intake answers");
  }
  return answers;
}

async function latestIntakeSubmission(userId) {
  const latest = (where) => IntakeSubmission.findOne({ where, order: [["id", "DESC"]], attributes: ["answers"] });
  // A half-filled update draft must not replace the answers the plan was built on (allergies
  // included); it is read only when the client has nothing submitted yet.
  return (await latest({ user_id: userId, status: { [Op.or]: [{ [Op.ne]: "IN_PROGRESS" }, { [Op.is]: null }] } }))
    || (await latest({ user_id: userId }));
}

function decodeIntakeAnswers(submission) {
  let stored = submission?.answers;
  if (typeof stored === "string") stored = JSON.parse(stored);
  if (stored && stored._isEncrypted && stored.data) stored = decryptMedicalData(stored.data);
  if (!stored || typeof stored !== "object") return null;
  return stored.answers && typeof stored.answers === "object" ? unwrapAnswers(stored) : stored;
}

/**
 * B34-B: the answers of ONE specific submission of this client (same
 * decrypt/unwrap discipline as loadLatestIntakeAnswers). Returns null
 * when the submission does not exist, belongs to another client, or
 * carries no usable answers — the caller must refuse, never fall back to
 * the latest intake, or the pre-check panel would silently show numbers
 * computed from a different submission than the one on screen.
 */
export async function loadIntakeAnswersBySubmissionId(userId, submissionId) {
  const submission = await IntakeSubmission.findOne({
    where: { id: submissionId, user_id: userId },
    attributes: ["answers"],
  });
  if (!submission) return null;
  let stored = submission.answers;
  if (typeof stored === "string") stored = JSON.parse(stored);
  if (stored && stored._isEncrypted && stored.data) stored = decryptMedicalData(stored.data);
  if (!stored || typeof stored !== "object") return null;
  return stored.answers && typeof stored.answers === "object" ? unwrapAnswers(stored) : stored;
}

/** True when the latest intake says the client is female (User has no sex column). */
export async function resolveClientIsFemale(userId) {
  try {
    const answers = await loadLatestIntakeAnswers(userId);
    const sex = String(answers?.gender ?? answers?.personal?.sex ?? answers?.personal?.gender ?? "").toLowerCase();
    return sex === "female";
  } catch {
    return false;
  }
}

const COUNTRY_TIME_ZONES = Object.freeze({
  EG: "Africa/Cairo", SA: "Asia/Riyadh", AE: "Asia/Dubai", KW: "Asia/Kuwait", QA: "Asia/Qatar", BH: "Asia/Bahrain", OM: "Asia/Muscat",
});

/** Country of a client from the phone number (international prefix, or local Egyptian 01 / Gulf 05 formats). */
export function resolveCountryFromPhone(phone) {
  const digits = String(phone || "").replace(/[^\d+]/g, "").replace(/^00/, "+");
  const prefixes = [["+20", "EG"], ["+966", "SA"], ["+971", "AE"], ["+965", "KW"], ["+974", "QA"], ["+973", "BH"], ["+968", "OM"]];
  for (const [prefix, country] of prefixes) if (digits.startsWith(prefix)) return country;
  if (/^01\d{9}$/.test(digits)) return "EG";
  if (/^05\d{8}$/.test(digits)) return "SA";
  return null;
}

/**
 * Today's religious fasting context for a client: religion and Christian fasting style from the latest
 * intake, the coach override stored in program_data.fasting_override, and the client's time zone.
 */
export async function resolveClientFastingContext(user, programData = {}, now = new Date()) {
  const answers = (await loadLatestIntakeAnswers(user.id).catch(() => null)) || {};
  const country = resolveCountryFromPhone(user.phone_number);
  const override = Object.values(FASTING_OVERRIDES).includes(programData?.fasting_override) ? programData.fasting_override : FASTING_OVERRIDES.AUTO;
  return {
    ...resolveFastingContext({
      religion: answers.religion,
      christian_fasting_style: answers.christianFastingStyle,
      override,
      date: now,
      time_zone: COUNTRY_TIME_ZONES[country] || COUNTRY_TIME_ZONES.EG,
    }),
    religion: answers.religion || null,
    country_code: country,
  };
}

/** Coach toggle: AUTO (calendar), OFF (client not fasting: illness, travel...), FORCE_ON. Coaches/admins only. */
export const setFastingOverride = async (req, res) => {
  try {
    const requester = req.user ? await User.findByPk(req.user.id) : null;
    if (!requester || !["COACH", "ADMIN"].includes(requester.role)) {
      return res.status(403).json({ error: "تعديل وضع الصيام متاح للكوتش فقط" });
    }
    const { client_code, override } = req.body || {};
    if (!Object.values(FASTING_OVERRIDES).includes(override)) {
      return res.status(400).json({ error: "قيمة غير صالحة. المسموح: AUTO أو OFF أو FORCE_ON" });
    }
    const user = await User.findOne({ where: { client_code: String(client_code || "").replace(/^#+/, "").trim() } });
    if (!user) return res.status(404).json({ error: "المتدرب غير موجود" });
    const program = await Program.findOne({ where: { user_id: user.id }, order: [["id", "DESC"]] });
    if (!program) return res.status(404).json({ error: "لا توجد خطة لهذا المتدرب" });
    // The client's day caches follow the version: a changed override on the live plan moves it.
    if (program.status === "ACTIVE" && (program.program_data?.fasting_override || FASTING_OVERRIDES.AUTO) !== override) {
      program.version = (Number(program.version) || 1) + 1;
    }
    program.program_data = { ...(program.program_data || {}), fasting_override: override };
    if (typeof program.changed === "function") program.changed("program_data", true);
    await program.save();
    return res.status(200).json({ fasting_override: override, fasting_context: await resolveClientFastingContext(user, program.program_data) });
  } catch (err) {
    console.error("setFastingOverride error:", err);
    return res.status(500).json({ error: "فشل تعديل وضع الصيام" });
  }
};

export async function resolveClientBedtimeHour(userId) {
  try {
    const answers = await loadLatestIntakeAnswers(userId);
    const bedtime = answers?.sleep_schedule?.bedtime_hour;
    return typeof bedtime === "string" && /^([01]?\d|2[0-3]):[0-5]\d$/.test(bedtime.trim()) ? bedtime.trim() : null;
  } catch {
    return null;
  }
}

/**
 * Canonical primary goal (FAT_LOSS, MUSCLE_GAIN, WEIGHT_MAINTENANCE, ...) from the client's latest intake,
 * so the weekly check-in can tell a fat-loss plateau from a muscle-gain stall. Null when unavailable.
 */
export async function resolveClientPrimaryGoal(userId) {
  try {
    const answers = await loadLatestIntakeAnswers(userId);
    if (!answers) return null;
    // The canonical goal folds recomposition into FAT_LOSS; keep it distinct for the adaptive TDEE (10% deficit).
    const rawGoal = String(answers.goals?.primary ?? answers.primary_goal ?? "").toUpperCase();
    if (rawGoal.includes("RECOMP")) return "BODY_RECOMPOSITION";
    return adaptIntakePayloadToCanonicalEngine(structuredClone(answers)).goals?.primary || null;
  } catch {
    return null;
  }
}

/**
 * Food-relevant clinical constraints from the client's latest intake, for the client app's swap engine
 * (isFoodClinicallySafe): favism/G6PD, gout, celiac, lactose, diabetes, insulin resistance
 * (its own flag since the B38-1 pill split — the high-GI exclusion is shared, the diabetic
 * label is not), IBS/GI, bariatric surgery and the
 * strict allergy list. Null when no intake is available.
 */
export function deriveClinicalConstraints(answers) {
  if (!answers || typeof answers !== "object") return null;
  const med = answers.medical_conditions && typeof answers.medical_conditions === "object" && !Array.isArray(answers.medical_conditions)
    ? answers.medical_conditions
    : {};
  const selected = new Set((Array.isArray(med.selected) ? med.selected : []).map((s) => String(s).toLowerCase()));
  const allergies = (Array.isArray(answers.strict_allergies) ? answers.strict_allergies : [])
    .map((a) => String(a).toLowerCase())
    .filter((a) => a && a !== "none");
  return {
    is_g6pd: selected.has("favism_g6pd") || med.favism_g6pd === true,
    is_gout: selected.has("gout") || med.gout === true,
    is_celiac: allergies.includes("gluten_celiac"),
    is_lactose_intolerant: allergies.includes("dairy_lactose") || allergies.includes("lactose_intolerance"),
    is_diabetic: selected.has("diabetes") || med.diabetes?.uses_insulin === true,
    is_insulin_resistant: selected.has("insulin_resistance"),
    is_ibs: selected.has("gi_tract"),
    is_bariatric: selected.has("bariatric_surgery") || med.bariatric?.is_operated === true,
    has_dumping_syndrome: med.bariatric?.dumping_syndrome === true,
    allergies,
    // The intake's "foods I don't like" labels; the web swap window leaves them out.
    disliked_foods: (Array.isArray(answers.disliked_foods) ? answers.disliked_foods : []).map((f) => String(f)),
  };
}

export async function resolveClientClinicalConstraints(userId) {
  try {
    return deriveClinicalConstraints(await loadLatestIntakeAnswers(userId));
  } catch {
    return null;
  }
}

/**
 * Whether the client's latest intake requires medical review before a plan may be published
 * (kidney/liver disease, dangerous symptoms, injury red flags, unstable conditions).
 */
export async function resolveIntakeMedicalReview(userId) {
  try {
    const answers = await loadLatestIntakeAnswers(userId);
    if (!answers) return { required: false, reasons: [] };
    const decision = evaluateIntake(
      adaptIntakePayloadToCanonicalEngine(structuredClone(answers)),
      { assessmentDate: new Date().toISOString().split("T")[0] },
    );
    const required = decision.plan_status === "MEDICAL_REVIEW_REQUIRED";
    return {
      required,
      reasons: required
        ? (decision.review_flags || []).filter((f) => f.level === "MEDICAL").map((f) => f.code)
        : [],
    };
  } catch {
    // An unreadable intake must not silently allow publishing a medically flagged plan.
    return { required: true, reasons: ["INTAKE_UNREADABLE"] };
  }
}

export const MEDICAL_REVIEW_CONFIRMATION_REQUIRED = "MEDICAL_REVIEW_CONFIRMATION_REQUIRED";
export const PLAN_BLOCKED = "PLAN_BLOCKED";

/** The intake-decision codes that block a plan outright (safety-rules.js). */
const BLOCKED_REASON_CODES = [
  "MINOR_WITHOUT_GUARDIAN_CONSENT",
  "DANGEROUS_SYMPTOM_SCREENING_UNKNOWN",
  "PREGNANCY_STATUS_UNKNOWN",
];

/**
 * The blocked reasons for a BLOCKED intake decision: the BLOCKING-level
 * flag codes, plus any of the known BLOCKED candidate codes found in the
 * decision reasons or the missing-data list. A pregnancy-unknown BLOCKED
 * decision carries no flag at all, so the status alone is what blocks
 * it — the candidate codes are how its reason still surfaces.
 */
function collectBlockedReasons(decision) {
  const found = new Set(
    (decision.review_flags || [])
      .filter((f) => f.level === "BLOCKING")
      .map((f) => f.code),
  );
  const reasonCodes = (decision.decision_reasons || []).map((r) => r.code);
  const missingCodes = (decision.missing_or_uncertain_data || []).map((r) => r.code);
  for (const code of BLOCKED_REASON_CODES) {
    if (reasonCodes.includes(code) || missingCodes.includes(code)) found.add(code);
  }
  return [...found];
}

/**
 * B23-09: whether publishing requires an explicit review confirmation.
 * The gate is narrowed to clinical flags only: it fires when the intake
 * decision is MEDICAL_REVIEW_REQUIRED or carries at least one
 * MEDICAL-level flag. A COACH-level flag alone (a medication flag, an
 * unconfirmed allergy) no longer needs the confirmation click — the
 * coach still sees it in the plan, but it is not a medical review.
 * The MEDICAL_REVIEW_REQUIRED status clause is kept fail-closed even
 * when no MEDICAL-level flag is present, so a medical status never
 * slips through on a flag-shape change. `reasons` carries MEDICAL flag
 * codes only. `blocked` is true when the intake decision is BLOCKED (a
 * missing guardian consent, an unknown pregnancy status, an
 * unconfirmed safety screening): a BLOCKED plan is never publishable,
 * with or without a confirmation — the callers refuse it outright with
 * 409 PLAN_BLOCKED. `has_medical_flag` lets the gate message tell the
 * coach when a treating doctor must be consulted.
 */
export async function resolvePublishMedicalReview(userId) {
  try {
    const answers = await loadLatestIntakeAnswers(userId);
    if (!answers) return { required: false, reasons: [], has_medical_flag: false, blocked: false, blocked_reasons: [] };
    const decision = evaluateIntake(
      adaptIntakePayloadToCanonicalEngine(structuredClone(answers)),
      { assessmentDate: new Date().toISOString().split("T")[0] },
    );
    const flags = decision.review_flags || [];
    const medicalFlags = flags.filter((f) => f.level === "MEDICAL");
    const required = decision.plan_status === "MEDICAL_REVIEW_REQUIRED" || medicalFlags.length > 0;
    const blocked = decision.plan_status === "BLOCKED";
    return {
      required,
      reasons: required ? medicalFlags.map((f) => f.code) : [],
      has_medical_flag: medicalFlags.length > 0,
      blocked,
      blocked_reasons: blocked ? collectBlockedReasons(decision) : [],
    };
  } catch {
    // An unreadable intake must not silently allow publishing a flagged plan.
    return { required: true, reasons: ["INTAKE_UNREADABLE"], has_medical_flag: false, blocked: false, blocked_reasons: [] };
  }
}

/**
 * Gap #11: a client must have exactly one ACTIVE program. Whenever a program
 * becomes ACTIVE (a next cycle auto-publishes, or the coach publishes a
 * draft), every other ACTIVE program for the same client is archived in the
 * same operation, so no reader can ever see two live plans. A draft never
 * archives anything: the old plan stays live until the draft is published.
 * ARCHIVED is the third status in the Program model (DRAFT | ACTIVE |
 * ARCHIVED). No transaction is introduced: this file uses sequential awaits
 * throughout, and the archive runs in the same handler right after the write
 * that makes the new program ACTIVE.
 */
export async function archiveSupersededActivePrograms(userId, keepProgramId) {
  await Program.update(
    { status: "ARCHIVED" },
    { where: { user_id: userId, status: "ACTIVE", id: { [Op.ne]: keepProgramId } } },
  );
}

/**
 * Gap #7: every program row is created through this one helper, so the
 * ACTIVE-uniqueness rule lives in exactly one place. Whenever a new row is
 * created ACTIVE, every other ACTIVE program for the same client is
 * archived in the same operation, so no reader can ever see two live
 * plans. A DRAFT never archives anything: the old plan stays live until
 * the new one is published. No transaction is introduced: this file uses
 * sequential awaits throughout, and the archive runs in the same handler
 * right after the create — the same pattern gap #11 established for the
 * publish paths. The existing-row republish path in updateCustomProgram
 * (status flip + save) is not a create, so it keeps its own archive call.
 */
export async function createProgramRow(userId, programData, status) {
  // Round 2, item 6: every newly created row (generation, regeneration,
  // next cycle) carries a self-consistent plate and note.
  programData = reconcilePlanConsistencyOnSave(programData);
  // B8-1 (#16 backend variant): a new cycle must not restart its version at
  // 1. The version is monotonically increasing per client across ALL of
  // their rows (DRAFT, ACTIVE, ARCHIVED), so a version is never reused for
  // a different row — a discarded draft still consumes its version. This
  // composes with the in-place edit bumps (updateCustomProgram, step-target
  // save): a bumped row raises the max, so the next create starts above it.
  const maxVersion = await Program.max("version", { where: { user_id: userId } });
  const version = (Number(maxVersion) || 0) + 1;
  const created = await Program.create({ user_id: userId, program_data: programData, status, version });
  if (status === "ACTIVE") {
    await archiveSupersededActivePrograms(userId, created.id);
  }
  return created;
}

/**
 * POST /api/v1/programs/next-cycle: prepare the client's next training cycle from the one they just
 * finished — same exercises, starting weights taken from their own logs — and save it as a draft.
 * It is never published here: the coach opens it, deals with anything flagged, and publishes.
 * Coaches and admins only.
 */
export const prepareNextCycle = async (req, res) => {
  try {
    const requester = req.user ? await User.findByPk(req.user.id) : null;
    if (!requester || !["COACH", "ADMIN"].includes(requester.role)) {
      return res.status(403).json({ error: "تجهيز الدورة الجديدة متاح للكوتش فقط" });
    }

    const code = String(req.body?.client_code || "").replace(/^#+/, "").trim();
    const user = code ? await User.findOne({ where: { client_code: code } }) : null;
    if (!user) return res.status(404).json({ error: "المتدرب غير موجود" });

    const program = await Program.findOne({ where: { user_id: user.id }, order: [["id", "DESC"]] });
    if (!program) return res.status(404).json({ error: "لا توجد خطة حالية لبناء الدورة التالية منها" });
    if (program.status !== "ACTIVE") {
      return res.status(409).json({ error: "آخر خطة لهذا المتدرب ما زالت مسودة لم تُنشر بعد", code: "DRAFT_ALREADY_PENDING" });
    }

    // A cycle that is still running is not replaced by accident: one wrong click would restart a
    // client in their second week from scratch. Its last week counts as running too: that is the
    // deload week, and a cycle prepared during it starts at once and skips it. The coach is warned a
    // week ahead in the attention list, and can still force it deliberately.
    const currentCycle = resolveTrainingCycleStatus(program);
    if (currentCycle.status !== CYCLE_STATUS.ENDED && req.body?.force !== true) {
      return res.status(409).json({
        error: `الدورة الحالية ما زالت جارية (الأسبوع ${currentCycle.current_week} من ${currentCycle.total_weeks}، تنتهي ${currentCycle.ends_on}).`,
        code: "CYCLE_STILL_RUNNING",
        training_cycle: currentCycle,
        hint_ar: "لو كنت متأكداً من بناء دورة جديدة الآن أرسل force: true.",
      });
    }

    // S3-1: the clinical lockout is a publish gate, not only a view-time one.
    // getActiveClinicalLockout fails closed (locked:true on lookup error), so
    // it is awaited without a fail-open fallback: an unchecked lockout must
    // wait for the coach. runDueCycles and the daily scheduler both go
    // through this handler, so this one check covers every publish path.
    // B23-09: the same handler also reads the publish gate, so a BLOCKED
    // intake decision forces the next cycle to DRAFT (evaluateAutoPublish
    // `blocked`). A failed publish-gate lookup is not a silent pass
    // either: resolveIntakeMedicalReview fails closed (required:true on
    // error) and blocks auto-publish through medical_review_required.
    const [progression, checkins, medicalReview, clinicalLockout, publishReview] = await Promise.all([
      loadProgressionState(user.id),
      CheckinSubmission.findAll({ where: { user_id: user.id }, order: [["id", "DESC"]], limit: 4, attributes: ["analysis_output", "pain_reports", "createdAt"] }),
      resolveIntakeMedicalReview(user.id).catch(() => ({ required: false })),
      getActiveClinicalLockout(user.id),
      resolvePublishMedicalReview(user.id).catch(() => ({ blocked: false })),
    ]);

    const { program_data, summary } = buildNextCycle({
      program,
      progression,
      flagged_exercises: resolvePainFlaggedExercises(checkins),
    });

    // Contract 5a: what the client could not be served, or what has held slots, does not go live
    // by itself. Same check as the coach's own publish.
    const refusal = await refusePlanDelivery(
      user.id,
      reconcilePlanConsistencyOnSave(structuredClone(program_data)),
      { publish: true },
    );
    const delivery_reasons_ar = [
      ...(refusal?.body.issues || []).map((issue) => issue.message_ar),
      ...(refusal?.body.held_slots || []).map((slot) => `خانة تمرين فاضية «${slot.name}» (يوم ${slot.day}): ${slot.reason_ar || "تحتاج اختيارك."}`),
      // A refusal that lists nothing (the intake could not be read) still holds the cycle.
      ...(refusal?.body.code === "SAFETY_CHECK_UNAVAILABLE"
        ? ["مقدرناش نقرا استمارة العميل، فالحساسية والإصابات متفحصتش. راجع الاستمارة قبل النشر."]
        : []),
    ];

    const decision = evaluateAutoPublish({
      delivery_reasons_ar,
      summary,
      medical_review_required: medicalReview?.required === true,
      last_checkin_at: checkins[0]?.createdAt || null,
      deload_active: progression?.deload?.status === "ACTIVE",
      subscription_active: !["EXPIRED", "DEACTIVATED", "PERMANENTLY_PURGED"].includes(resolveEffectiveSubscription(user).status),
      clinical_lockout: clinicalLockout,
      blocked: publishReview?.blocked === true,
    });

    // Gap #7: the create goes through the shared save helper — an
    // auto-published cycle archives the previous cycle, and a draft
    // archives nothing (the old plan stays live until the coach publishes
    // the draft, see updateCustomProgram).
    const created = await createProgramRow(
      user.id,
      program_data,
      decision.allowed ? "ACTIVE" : "DRAFT",
    );
    if (decision.allowed) notifyClientOfPublishedPlan(user.client_code);

    return res.status(201).json({
      message: `${summary.message_ar} ${decision.message_ar}`,
      program_id: created.id,
      client_code: user.client_code,
      published: decision.allowed,
      waiting_reasons_ar: decision.reasons_ar,
      summary,
      previous_cycle: resolveTrainingCycleStatus(program),
    });
  } catch (err) {
    console.error("prepareNextCycle error:", err);
    return res.status(500).json({ error: "فشل تجهيز الدورة التدريبية الجديدة" });
  }
};

/**
 * POST /api/v1/programs/cycles/run-due: go through every client whose cycle has ended or is ending,
 * prepare the next one for each, publish the ones that clear the safety gates and leave the rest as
 * drafts with the reason stated. This is the one action that carries a long subscription forward.
 * Coaches and admins only.
 */
export const runDueCycles = async (req, res) => {
  try {
    const requester = req.user ? await User.findByPk(req.user.id) : null;
    if (!requester || !["COACH", "ADMIN"].includes(requester.role)) {
      return res.status(403).json({ error: "تشغيل الدورات المستحقة متاح للكوتش فقط" });
    }

    const programs = await Program.findAll({
      where: { status: "ACTIVE" },
      order: [["id", "DESC"]],
      include: [{ model: User, as: "user", attributes: ["id", "client_code", "full_name", "subscription_status"] }],
    });

    const seen = new Set();
    const published = [];
    const waiting = [];

    for (const program of programs) {
      const client = program.user;
      if (!client || seen.has(client.id)) continue;
      seen.add(client.id);
      if (client.subscription_status === "DEACTIVATED") continue;
      // Only cycles that have ended: one in its last (deload) week is left to finish.
      if (resolveTrainingCycleStatus(program).status !== CYCLE_STATUS.ENDED) continue;

      const pendingDraft = await Program.findOne({ where: { user_id: client.id, status: "DRAFT", id: { [Op.gt]: program.id } }, attributes: ["id"] });
      if (pendingDraft) {
        waiting.push({ client_code: client.client_code, full_name: client.full_name, program_id: pendingDraft.id, reasons_ar: ["مسودة دورة جاهزة بالفعل تنتظر قرارك."] });
        continue;
      }

      const single = { status: 200, body: null };
      const innerRes = { status(c) { single.status = c; return innerRes; }, json(b) { single.body = b; return innerRes; } };
      await prepareNextCycle({ user: req.user, body: { client_code: client.client_code } }, innerRes);
      if (single.status !== 201) continue;

      const entry = {
        client_code: client.client_code,
        full_name: client.full_name,
        program_id: single.body.program_id,
        cycle_number: single.body.summary.cycle_number,
        reasons_ar: single.body.waiting_reasons_ar,
      };
      (single.body.published ? published : waiting).push(entry);
    }

    return res.status(200).json({
      published_count: published.length,
      waiting_count: waiting.length,
      published,
      waiting,
      message_ar: `تم تجهيز ${published.length + waiting.length} دورة: ${published.length} نُشرت تلقائياً و${waiting.length} تنتظر قرارك.`,
    });
  } catch (err) {
    console.error("runDueCycles error:", err);
    return res.status(500).json({ error: "فشل تشغيل الدورات المستحقة" });
  }
};

/**
 * GET /api/v1/programs/cycles/attention: the clients whose training cycle ends within a week or has
 * already ended. This is what stops a client on a long subscription from training a finished plan.
 * Coaches and admins only.
 */
export const getCyclesNeedingAttention = async (req, res) => {
  try {
    const requester = req.user ? await User.findByPk(req.user.id) : null;
    if (!requester || !["COACH", "ADMIN"].includes(requester.role)) {
      return res.status(403).json({ error: "هذه القائمة متاحة للكوتش فقط" });
    }

    const programs = await Program.findAll({
      where: { status: "ACTIVE" },
      order: [["id", "DESC"]],
      include: [{ model: User, as: "user", attributes: ["id", "client_code", "full_name", "subscription_status", "subscription_end_date", "subscription_package"] }],
    });

    const seen = new Set();
    const clients = [];
    for (const program of programs) {
      const client = program.user;
      if (!client || seen.has(client.id)) continue;
      seen.add(client.id);
      if (client.subscription_status === "DEACTIVATED") continue;
      const cycle = resolveTrainingCycleStatus(program);
      // One list to look at: a plan that ran out, and a subscription about to, are both things the
      // coach has to act on this week.
      const subscription = resolveSubscriptionState(client);
      const renewalDue = subscriptionNeedsAttention(client);
      if (!cycle.needs_new_cycle && !renewalDue) continue;
      clients.push({
        client_code: client.client_code,
        full_name: client.full_name,
        // B34-E: the coach queue's tier badge reads the package from the
        // item itself; without it every client fell back to a guessed
        // ELITE label in the queue.
        subscription_package: client.subscription_package || null,
        program_id: program.id,
        ...cycle,
        subscription,
        renewal_due: renewalDue,
      });
    }

    clients.sort((a, b) => a.days_remaining - b.days_remaining);
    return res.status(200).json({
      count: clients.length,
      ended_count: clients.filter((c) => c.status === CYCLE_STATUS.ENDED).length,
      renewal_count: clients.filter((c) => c.renewal_due).length,
      clients,
    });
  } catch (err) {
    console.error("getCyclesNeedingAttention error:", err);
    return res.status(500).json({ error: "فشل جلب قائمة الدورات المنتهية" });
  }
};

/** GET /api/v1/programs/active: the signed-in client's own program (mobile app; no id in the URL). */
export const getMyActiveProgram = async (req, res) => {
  const me = req.user?.id ? await User.findByPk(req.user.id, { attributes: ["id", "client_code"] }).catch(() => null) : null;
  if (!me) return res.status(401).json({ error: "Unauthorized: User account not found" });
  return getActiveProgramByUserId({ user: req.user, params: { user_id: String(me.client_code || me.id) } }, res);
};

/**
 * Why the client's own read would withhold this plan, or nothing: the one check shared by that read
 * and by every save that goes live. Two layers for the plate (the stored build-time flag, then an
 * intrinsic re-check of the stored meals) and the client's own allergy exclusions.
 * `safetyUnknown` means the intake could not be read, so nothing personal was checked.
 */
export async function evaluatePlanServability(userId, programData) {
  const meals = servedCulinaryMeals(programData || {});
  const stored = programData?.nutrition_program?.culinary_preflight;
  let culinaryBlock = null;
  if (stored?.status === "REVIEW_REQUIRED") {
    culinaryBlock = stored;
  } else if (meals.length > 0) {
    const intrinsic = evaluateCulinaryPreflight(meals);
    if (intrinsic.status === "REVIEW_REQUIRED") culinaryBlock = intrinsic;
  }

  let answers = null;
  let context = {};
  let safetyUnknown = false;
  let step = "intake read";
  try {
    answers = await loadIntakeAnswersForSafety(userId);
    step = "allergen context";
    context = buildAllergenContext(adaptIntakePayloadToCanonicalEngine(structuredClone(answers || {})), answers || {});
  } catch (err) {
    // With nothing submitted there are no restrictions to lose. The message is not logged: a parse
    // error can quote the health data.
    if (step === "intake read" || answers) {
      safetyUnknown = true;
      console.error(`Plan safety check unavailable for user ${userId}: ${step} failed (${err?.name || "Error"})`);
    }
  }
  const allergyViolations = safetyUnknown ? [] : plateAllergyViolations(meals, context);
  return { culinaryBlock, allergyViolations, safetyUnknown, answers };
}

/** The plate's day target, when the plan records one that is not a positive number. */
function calorieTargetIssues(programData) {
  if (servedCulinaryMeals(programData || {}).length === 0) return [];
  const nutrition = programData?.nutrition_program;
  const targets = nutrition?.targets || programData?.nutrition?.targets;
  const recorded = [nutrition?.macro_targets?.calories_kcal, targets?.target_calories_kcal, targets?.calories_kcal, targets?.calories]
    .some((v) => v !== undefined);
  if (!recorded || readProgramMacroTargets(programData).calories > 0) return [];
  return [{ meal: null, code: "CALORIE_TARGET_INVALID", message_ar: "هدف السعرات في الخطة مش رقم صحيح أكبر من صفر. اكتب الهدف تاني." }];
}

/** The knee rule on the plan about to be saved, for a client with a recorded knee injury. */
function forbiddenExerciseIssues(programData, answers) {
  // The plan and the intake can disagree after an intake update: the higher known pain decides.
  const pains = [kneePainOfPlan(programData), answers?.injuries_map?.pain_level ?? answers?.injuries_map?.painLevel]
    .filter((v) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v))).map(Number);
  const kneePain = pains.length > 0 ? Math.max(...pains) : null;
  return listForbiddenExercises(programData, { injuries: trainingProfileFromAnswers(answers).injuries, kneePain })
    .map((row) => ({
      meal: null,
      day: row.day,
      code: "FORBIDDEN_EXERCISE",
      message_ar: `اليوم ${row.day}: «${row.name}» ممنوع لأن العميل عنده إصابة ركبة (${/LEG_EXT/.test(row.code)
        ? "الرفرفة الأمامية مسموحة بس لو ألم الركبة معروف و6 من 10 أو أقل"
        : "ضغط الأرجل والنورديك ممنوعين"}). استبدله بتمرين تاني.`,
    }));
}

const allergyLabels = (violation) => violation.matched_flags.map((f) => ALLERGY_FLAG_LABELS_AR[f] || f).join("، ");

/**
 * The refusal ({ status, body }) for a save the client would see, or null. Nothing is saved on a
 * refusal. Held exercise slots only stop a publish, until the coach acknowledges them.
 */
export async function refusePlanDelivery(userId, programData, { publish = false, acknowledgeHeldSlots = false } = {}) {
  const { culinaryBlock, allergyViolations, safetyUnknown, answers } = await evaluatePlanServability(userId, programData);
  if (safetyUnknown) {
    return {
      status: 503,
      body: {
        code: "SAFETY_CHECK_UNAVAILABLE",
        error: "مقدرناش نقرا استمارة العميل، فالحساسية والإصابات متفحصتش ومفيش حاجة اتحفظت. افتح الاستمارة وحاول تاني.",
      },
    };
  }
  const plateIssues = [
    ...(culinaryBlock?.issues || [])
      .filter((i) => i.severity !== "note")
      .map((i) => ({ meal: i.meal_number ?? null, code: i.code, message_ar: i.message_ar })),
    ...allergyViolations.map((v) => ({
      meal: v.meal_index + 1,
      code: "ALLERGY_VIOLATION",
      message_ar: `الوجبة ${v.meal_index + 1}: «${v.item_name || v.item_code}» فيه ${allergyLabels(v)} وهو من حساسيات العميل المسجلة. استبدله أو احذفه.`,
    })),
    ...calorieTargetIssues(programData),
  ];
  const issues = [...plateIssues, ...forbiddenExerciseIssues(programData, answers)];
  if (culinaryBlock || issues.length > 0) {
    return {
      status: 422,
      body: {
        code: "PLAN_NOT_SERVABLE",
        error: culinaryBlock || plateIssues.length > 0
          ? "الخطة دي مش هتظهر للعميل بوضعها الحالي، ولذلك لم يتم حفظها. صحّح النقاط المذكورة ثم أعد المحاولة."
          : "الخطة فيها تمرين ممنوع على العميل، ولذلك لم يتم حفظها. استبدل التمارين المذكورة ثم أعد المحاولة.",
        issues,
      },
    };
  }
  if (publish && !acknowledgeHeldSlots) {
    const held = listHeldSlots(programData);
    if (held.length > 0) {
      return {
        status: 409,
        body: {
          code: "HELD_SLOTS_UNFILLED",
          error: "في الخطة خانات تمارين فاضية محجوزة للمدرب. املأها، أو أكّد النشر بدونها.",
          held_slots: held,
        },
      };
    }
  }
  return null;
}

/**
 * A build-time REVIEW_REQUIRED flag describes the plate as generated. After a coach edit the plate
 * is checked again; a forbidden-food finding stays while that food is still on it.
 */
export function refreshStoredCulinaryPreflight(programData) {
  const stored = programData?.nutrition_program?.culinary_preflight;
  if (stored?.status !== "REVIEW_REQUIRED") return;
  const meals = servedCulinaryMeals(programData);
  const present = new Set();
  for (const meal of meals) {
    for (const item of meal?.items || []) {
      present.add(String(item.food_code || item.code || ""));
      for (const swap of item.swaps || []) present.add(String(typeof swap === "string" ? swap : swap?.food_code || swap?.code || ""));
    }
  }
  const forbidden = (stored.issues || []).filter((i) =>
    [CulinaryPreflightIssueCode.MEAL_FORBIDDEN_FOOD, CulinaryPreflightIssueCode.MEAL_UNSAFE_SWAP].includes(i.code)
    && (i.codes || []).some((code) => present.has(String(code))));
  const fresh = evaluateCulinaryPreflight(meals);
  programData.nutrition_program = {
    ...programData.nutrition_program,
    culinary_preflight: {
      ...fresh,
      status: forbidden.length > 0 ? "REVIEW_REQUIRED" : fresh.status,
      issues: [...fresh.issues, ...forbidden],
    },
  };
}

export const getActiveProgramByUserId = async (req, res) => {
  try {
    const rawTarget = req.params.user_id || req.params.code || "";
    const rawCode = String(rawTarget).trim();
    const cleanCode = rawCode.replace(/^#+/, '').replace(/^client[-_]?/i, '').trim();

    // 1. Look up user by client_code (clean and raw)
    let user = await User.findOne({ where: { client_code: cleanCode } });
    if (!user && rawCode !== cleanCode) {
      user = await User.findOne({ where: { client_code: rawCode } });
    }

    // 2. Look up user by primary key ID (if numeric)
    if (!user && !isNaN(cleanCode) && cleanCode !== "") {
      user = await User.findByPk(parseInt(cleanCode, 10));
    }

    // 3. Look up user by phone_number
    if (!user) {
      user = await User.findOne({ where: { phone_number: cleanCode } });
    }
    if (!user && rawCode !== cleanCode) {
      user = await User.findOne({ where: { phone_number: rawCode } });
    }

    if (!user) {
      return res.status(404).json({ error: "المتدرب غير موجود" });
    }

    // التحقق من الملكية: المتدرب يطلع على برنامجه فقط والمدرب يطلع على برامج الجميع
    const authorized = await isAuthorizedUserOrCoach(req, user.id);
    if (!authorized) {
      return res.status(403).json({ error: "غير مصرح لك بعرض برنامج متدرب آخر" });
    }

    // P0-A3: an unapproved client's own request never receives plan content.
    // Anyone who passed the ownership check for another user's program is
    // staff, and staff still see unapproved plans for review. Approval means
    // plan_approval_status APPROVED or PUBLISHED; anything else is pending,
    // and the response carries no master_program, no client_view, and no
    // computed plan fields at all.
    const isStaffRequest = String(req.user?.id) !== String(user.id);
    const isClientApproved = user.plan_approval_status === "APPROVED" || user.plan_approval_status === "PUBLISHED";
    // Every answer to the client says whether their intake is still to be filled.
    const intakeStatus = isStaffRequest ? undefined : await resolveIntakeStatus(user).catch(() => undefined);
    const intakeField = intakeStatus ? { intake_status: intakeStatus } : {};
    if (!isStaffRequest && !isClientApproved) {
      return res.status(200).json({
        ...intakeField,
        has_program: false,
        is_pending_review: true,
        plan_approval_status: user.plan_approval_status || "PENDING_COACH_REVIEW",
        program_id: null,
        user: {
          id: user.id,
          client_code: user.client_code,
          full_name: user.full_name || `متدرب #${user.client_code}`,
          phone_number: user.phone_number,
          email: user.email,
          subscription_package: user.subscription_package,
          plan_approval_status: user.plan_approval_status,
          role: user.role,
        },
        master_program: null,
        message: "الخطة قيد مراجعة الكوتش ولم يتم اعتمادها بعد",
      });
    }

    // The published plan wins over anything newer: a prepared next cycle sits as a DRAFT until the
    // coach releases it, and must never reach the client's app by being the most recent row.
    const clientAttributes = ["id", "client_code", "full_name", "phone_number", "email", "role", "subscription_package", "plan_approval_status"];
    const program =
      (await Program.findOne({
        where: { user_id: user.id, status: "ACTIVE" },
        order: [["id", "DESC"]],
        include: [{ model: User, as: "user", attributes: clientAttributes }],
      })) ||
      (await Program.findOne({
        where: { user_id: user.id },
        order: [["id", "DESC"]],
        include: [{ model: User, as: "user", attributes: clientAttributes }],
      }));
    const pendingDraft = program?.status === "ACTIVE"
      ? await Program.findOne({ where: { user_id: user.id, status: "DRAFT", id: { [Op.gt]: program.id } }, order: [["id", "DESC"]], attributes: ["id"] })
      : null;

    if (!program) {
      const latestIntake = await IntakeSubmission.findOne({
        where: { user_id: user.id },
        order: [["id", "DESC"]],
        attributes: ["id", "status", "created_at", "submitted_at"]
      }).catch(() => null);

      return res.status(200).json({
        ...intakeField,
        has_program: false,
        is_pending_review: true,
        plan_approval_status: user.plan_approval_status || "PENDING_COACH_REVIEW",
        program_id: null,
        latest_intake: latestIntake ? {
          id: latestIntake.id,
          status: latestIntake.status,
          created_at: latestIntake.submitted_at || latestIntake.created_at
        } : null,
        user: {
          id: user.id,
          client_code: user.client_code,
          full_name: user.full_name || `متدرب #${user.client_code}`,
          phone_number: user.phone_number,
          email: user.email,
          subscription_package: user.subscription_package,
          plan_approval_status: user.plan_approval_status,
          role: user.role
        },
        master_program: null,
        message: "No active program found for this client yet"
      });
    }

    // P0-A7: an invalid served plate never reaches the client, even when
    // the program row is ACTIVE or the user is approved. Staff still see
    // the full payload (coach review needs it). Two layers: the stored
    // build-time flag (full check, incl. forbidden foods and swap lists),
    // and an intrinsic re-check of the stored meals (covers editor saves
    // and pre-fix programs that carry no flag). See evaluatePlanServability.
    const servability = isStaffRequest ? null : await evaluatePlanServability(user.id, program.program_data);
    if (servability) {
      const { culinaryBlock } = servability;
      if (culinaryBlock) {
        return res.status(200).json({
          ...intakeField,
          has_program: false,
          is_pending_review: true,
          culinary_review_required: true,
          culinary_preflight_issues: culinaryBlock.issues || [],
          plan_approval_status: user.plan_approval_status || "PENDING_COACH_REVIEW",
          program_id: program.id,
          user: {
            id: user.id,
            client_code: user.client_code,
            full_name: user.full_name || `متدرب #${user.client_code}`,
            phone_number: user.phone_number,
            email: user.email,
            subscription_package: user.subscription_package,
            plan_approval_status: user.plan_approval_status,
            role: user.role,
          },
          master_program: null,
          message: "الخطة تحت مراجعة الكوتش: وجباتها لم تجتز فحص الطبق المقدم، ومش هتظهر للعميل لحد ما تتظبط.",
        });
      }
    }

    // An unreadable intake means allergies could not be checked: the plan waits.
    if (servability?.safetyUnknown) {
      return res.status(200).json({
        ...intakeField,
        has_program: false,
        is_pending_review: true,
        safety_check_unavailable: true,
        plan_approval_status: user.plan_approval_status || "PENDING_COACH_REVIEW",
        program_id: program.id,
        user: {
          id: user.id,
          client_code: user.client_code,
          full_name: user.full_name || `متدرب #${user.client_code}`,
          phone_number: user.phone_number,
          email: user.email,
          subscription_package: user.subscription_package,
          plan_approval_status: user.plan_approval_status,
          role: user.role,
        },
        master_program: null,
        message: "الخطة تحت مراجعة الكوتش: مقدرناش نتأكد من بياناتك الصحية، ومش هتظهر لحد ما يراجعها.",
      });
    }

    // P0-A8: an allergen on the served plate never reaches the client, even
    // when the program row is ACTIVE or the user is approved. Staff still see
    // the full payload (coach review needs it). This covers editor saves and
    // pre-fix programs, which no build-time check ever saw: the served meals
    // are checked against the client's own allergy exclusions, and any match
    // withholds the plate with the offending items named.
    const allergyViolations = servability?.allergyViolations || [];
    if (allergyViolations.length > 0) {
      const violationDesc = allergyViolations
        .map((v) => `${v.item_name || v.item_code} (يحتوي على: ${allergyLabels(v)})`)
        .join("؛ ");
      return res.status(200).json({
        ...intakeField,
        has_program: false,
        is_pending_review: true,
        allergy_review_required: true,
        allergy_violations: allergyViolations,
        plan_approval_status: user.plan_approval_status || "PENDING_COACH_REVIEW",
        program_id: program.id,
        user: {
          id: user.id,
          client_code: user.client_code,
          full_name: user.full_name || `متدرب #${user.client_code}`,
          phone_number: user.phone_number,
          email: user.email,
          subscription_package: user.subscription_package,
          plan_approval_status: user.plan_approval_status,
          role: user.role,
        },
        master_program: null,
        message: `الخطة تحت مراجعة الكوتش: فيها أصناف تتعارض مع حساسية مسجلة عندك (${violationDesc})، ومش هتظهر لحد ما تتظبط.`,
      });
    }

    const isApproved = program.status === "ACTIVE" || user.plan_approval_status === "APPROVED";

    // B6-4 (#9): the display reader looked for targets under a top-level
    // `nutrition` key, which the V2 master engine never writes — every fresh
    // V2 plan served target_macros all zeros. The file already owns a
    // V2-aware reader (readProgramMacroTargets: macro_targets first, then
    // nutrition_program.targets, then the legacy nutrition.targets), so the
    // display uses it; legacy programs keep serving their stored numbers.
    const readTargets = readProgramMacroTargets(program.program_data);
    const target_macros = {
      calories: Number(readTargets.calories || 0),
      protein_g: Number(readTargets.protein || 0),
      carbs_g: Number(readTargets.carbs || 0),
      fat_g: Number(readTargets.fats || 0),
    };

    const nowStr = req.query?.now;
    const now = nowStr ? new Date(nowStr) : new Date();

    const fastingContext = await resolveClientFastingContext(user, program.program_data, now);
    const clinicalConstraints = await resolveClientClinicalConstraints(user.id) || {};
    // B6-4 (#9): same key mismatch for meals — the reader took
    // `nutrition.meals`, which V2 never writes, so client_view.meals was
    // empty for every V2 plan. The served culinary meals are read first
    // (servedCulinaryMeals, same helper the preflight/allergy gates use)
    // and normalised to the display shape the fasting pipeline and the
    // phone expect; legacy `nutrition.meals` is the fallback for pre-fix
    // programs. No time is invented: a culinary meal carries no clock time.
    const displayMeals = servedCulinaryMeals(program.program_data || {}).length > 0
      ? normalizeCulinaryMealsForDisplay(servedCulinaryMeals(program.program_data || {}))
      : (program.program_data?.nutrition?.meals || []);
    const meals = annotateServedMealsLogistics(annotateServedMeals(withNoSwapNotes(applyFastingToMeals(displayMeals, fastingContext, clinicalConstraints))));

    const heatAdvisory = getGulfHeatAdvisory({ country_code: resolveCountryFromPhone(user.phone_number), date: now });
    
    const advisories_ar = [];
    if (fastingContext?.mode === "RAMADAN") advisories_ar.push(RAMADAN_CARDIO_GUIDANCE_AR);
    if (heatAdvisory?.active) advisories_ar.push(heatAdvisory.message_ar);

    const cardioPayload = program.program_data?.cardio || {};
    const answers = (await loadLatestIntakeAnswers(user.id).catch(() => null)) || {};
    const conditions = [
      ...(answers.medical_conditions?.selected || []),
      ...(Array.isArray(answers.dangerous_symptoms) ? answers.dangerous_symptoms.filter((s) => s !== "NONE") : [])
    ];
    // The client's injuries, body and equipment reach the cardio rules (they did not: the BMI and
    // knee/back impact rules never fired), and a steps-only plan is shown as daily walking.
    const injuries = answers.injuries_map?.has_injuries === false ? [] : (answers.injuries_map?.selected_areas || []).filter((a) => a && a !== "none");
    const latestWeight = Number((await CheckinSubmission.findOne({ where: { user_id: user.id }, order: [["week_number", "DESC"], ["id", "DESC"]], attributes: ["average_weight_kg"] }).catch(() => null))?.average_weight_kg);
    const setup = String(answers.training_environment || "").toLowerCase();
    const machinesAvailable = !["calisthenics_bands", "home_bodyweight", "minimal_equipment", "home_gym"].includes(setup);
    const engineStrategy = program.program_data?.cardio_program?.plan_specification?.strategy;
    const cardio = {
      ...getPracticalCardioPrescription({
        // P0-A16 (S1): only STEPS_ONLY maps to a walking card. A
        // NO_ADDITIONAL_CARDIO client gets no card at all (the hook hides
        // it by strategy); mapping it to a walk here would invent a target.
        ...(engineStrategy === "STEPS_ONLY" && !cardioPayload.type ? { type: "RECOVERY_WALK" } : {}),
        ...cardioPayload,
        // B34-C: the coach editor writes its cardio edits under its own
        // key names (weekly_sessions / session_duration_min); translate
        // them into the practical engine's inputs or a coach-prescribed
        // session count/duration never reached the served card and the
        // generic defaults (25 min x 3) were served instead.
        ...(cardioPayload.weekly_sessions != null && cardioPayload.sessions_per_week == null
          ? { sessions_per_week: cardioPayload.weekly_sessions }
          : {}),
        ...(cardioPayload.session_duration_min != null && cardioPayload.duration_minutes == null
          ? { duration_minutes: cardioPayload.session_duration_min }
          : {}),
        medicalConditions: [...conditions, ...injuries, ...(answers.is_pregnant === true ? ["PREGNANT"] : [])],
        weight_kg: cardioPayload.weight_kg ?? (Number.isFinite(latestWeight) && latestWeight > 0 ? latestWeight : Number(answers.weight_kg) || null),
        height_cm: cardioPayload.height_cm ?? (Number(answers.height_cm) || null),
        age: cardioPayload.age ?? (Number(answers.age) || Number(user.age) || null),
        neat_level: answers.neat_level,
        occupation: answers.occupation_type,
        // B34-E: the client's real goal (see the reader analog above).
        goal: answers.primary_goal || undefined,
        machines_available: cardioPayload.machines_available ?? machinesAvailable,
      }),
      advisories_ar
    };

    // P1-B1: the served card shows the prescription's step number, never
    // an invented one. (The card reads daily_steps_target; the prescription
    // field is daily_step_target.) Pre-fix programs without a target keep
    // the card's generic text — no number is fabricated for them.
    const prescriptionStepTarget =
      program.program_data?.cardio_program?.prescription?.daily_step_target;
    if (Number.isInteger(prescriptionStepTarget) && prescriptionStepTarget > 0) {
      cardio.daily_steps_target = prescriptionStepTarget;
    }

    // P0-A16 (Q48): pre-fix ACTIVE programs may carry zones computed on an
    // estimated age. Surface the hold on the served card instead of
    // silently serving guessed BPM numbers.
    const v2Sessions = program.program_data?.cardio_program?.weekly_schedule?.sessions || [];
    const v2ZonesEstimated = v2Sessions.some((s) => s?.heart_rate_target?.is_age_estimated === true);
    if (v2ZonesEstimated) {
      cardio.heart_rate_zones_held_for_review = true;
      cardio.zones_hold_notice_ar = "مناطق النبض محجوزة لمراجعة المدرب لحد ما السن يتأكد — اعتمد على اختبار الكلام لحد ما يراجعها.";
    }
    // P0-A16: beta-blocker clients never get served BPM numbers, even when
    // the practical prescription computed them from a known age.
    const serveMeds = [
      ...(Array.isArray(answers.current_meds_supplements_list) ? answers.current_meds_supplements_list : []),
      String(answers.current_meds_supplements || ""),
    ];
    // P1-B8: serve the V2 progression plan and the joint weekly load with
    // iron training on the card (additive pass-through; pre-fix programs
    // without them keep the card as-is, nothing fabricated).
    const v2Schedule = program.program_data?.cardio_program?.weekly_schedule || {};
    if (Array.isArray(v2Schedule.progression)) {
      cardio.progression = v2Schedule.progression;
    }
    if (v2Schedule.weekly_load) {
      cardio.weekly_load = v2Schedule.weekly_load;
    }
    if (isBetaBlockerMedication(serveMeds) && cardio.heart_rate_target) {
      cardio.heart_rate_target = {
        ...cardio.heart_rate_target,
        max_heart_rate_bpm: null,
        target_range_bpm: null,
        range_display: null,
        min_bpm: null,
        max_bpm: null,
        talk_test_only: true,
        guidance_ar: "إرشاد اختبار الكلام فقط: أدوية حاصرات بيتا بتغيّر نبض القلب، فأرقام النبض مش موثوقة — اعتمد على قدرتك على الكلام بجمل كاملة أثناء الكارديو.",
      };
    }
    // B7-1 (#10): serve the engine's weekly sessions on the card. The
    // reader used to rebuild the card from intake answers only, so the
    // client never saw the actual sessions (modality, duration, day,
    // gated heart-rate target). The engine already gated them at
    // generation (HIIT->LISS overlay, LOW cap, beta-blocker sessions carry
    // null BPMs + talk_test_only), so they are served as stored. One
    // serve-time transform remains (Q48): a session whose zones were
    // computed on an estimated age still carries estimated BPM numbers —
    // including inside its guidance_ar text — so those numbers are nulled
    // per session and the guidance is replaced with the same hold sentence
    // the card-level flag already uses, mirroring the beta-blocker nulling
    // above. Sessions that already carry null BPMs (beta-blocker) pass
    // through untouched. STEPS_ONLY / NO_ADDITIONAL_CARDIO clients have no
    // stored sessions, so no `sessions` key is added for them and the card
    // stays exactly as before. The stored program row is never mutated:
    // each session is copied before serving.
    if (v2Sessions.length > 0) {
      cardio.sessions = v2Sessions.map((session) => {
        const target = session?.heart_rate_target;
        const carriesEstimatedBpm = target?.is_age_estimated === true
          && (target.estimated_hr_max != null
            || target.target_range_bpm != null
            || target.target_low_bpm != null
            || target.target_high_bpm != null);
        if (!carriesEstimatedBpm) return { ...session };
        return {
          ...session,
          heart_rate_target: {
            ...target,
            estimated_hr_max: null,
            target_range_bpm: null,
            target_low_bpm: null,
            target_high_bpm: null,
            talk_test_only: true,
            guidance_ar: "مناطق النبض محجوزة لمراجعة المدرب لحد ما السن يتأكد — اعتمد على اختبار الكلام لحد ما يراجعها.",
          },
        };
      });
      // B34-C: the card's headline numbers are the PLAN's own session
      // numbers, not the practical rebuild's generic defaults. Before
      // this, a plan prescribing 3 x 24-minute sessions was served as
      // "25 minutes | 3 sessions" (the rebuild's defaults) and the actual
      // sessions below the headline were never rendered by the app, so
      // the prescribed cardio effectively never reached the client. A
      // coach's explicit flat-cardio edit (either key naming) outranks
      // the stored sessions — it is the later, deliberate instruction.
      const coachSetDuration = cardioPayload.duration_minutes ?? cardioPayload.session_duration_min;
      const coachSetSessions = cardioPayload.sessions_per_week ?? cardioPayload.weekly_sessions;
      const sessionDurations = v2Sessions
        .map((s) => Number(s?.duration_minutes))
        .filter((d) => Number.isFinite(d) && d > 0);
      if (sessionDurations.length > 0 && coachSetDuration == null) {
        cardio.duration_minutes = sessionDurations[0];
      }
      if (coachSetSessions == null) {
        cardio.sessions_per_week = v2Sessions.length;
      }
    }

    const progression = await loadProgressionState(user.id, now);
    // The client never receives the coach's empty (held) exercise slots; staff see them.
    const viewerProgramData = isStaffRequest ? program.program_data : withoutHeldRows(program.program_data);
    const trainingNode = viewerProgramData?.training || viewerProgramData?.training_program || {};
    let sessionRaw = null;
    if (Array.isArray(trainingNode.sessions) && trainingNode.sessions.length > 0) {
      sessionRaw = trainingNode.sessions[0];
    } else if (Array.isArray(trainingNode.weeks) && trainingNode.weeks.length > 0 && Array.isArray(trainingNode.weeks[0].sessions) && trainingNode.weeks[0].sessions.length > 0) {
      sessionRaw = trainingNode.weeks[0].sessions[0];
    }
    
    let training_session = sessionRaw ? JSON.parse(JSON.stringify(sessionRaw)) : null;
    if (training_session && progression?.deload?.status === "ACTIVE") {
       // P1-B9: the internal deload guard requires the active window itself.
       training_session = applyDeloadToSession(training_session, { deload: progression.deload });
    }

    if (training_session) {
      const sessionPattern = training_session.pattern || training_session.type || (training_session.name?.includes("سفلي") || training_session.name?.includes("أرجل") ? "LOWER" : (training_session.name?.includes("علوي") || training_session.name?.includes("صدر") || training_session.name?.includes("ظهر") ? "UPPER" : "FULL_BODY"));
      // P0-A10 (Q36): a weekly mobility prescription held for coach review
      // withholds the automatic warm-up/cool-down here too, including for
      // pre-fix stored programs whose sessions already carry a concrete
      // routine. No stored status means no evidence of a hold, so serving
      // continues unchanged for those programs.
      const storedMobilityStatus = program.program_data?.mobility_program?.prescription?.status;
      const sessionMobility = buildSessionMobilityProtocol(sessionPattern, injuries, {
        ...(storedMobilityStatus ? { mobilityPrescriptionStatus: storedMobilityStatus } : {}),
      });
      training_session.dynamic_warmup = sessionMobility.dynamic_warmup;
      training_session.static_cooldown = sessionMobility.static_cooldown;
      if (!Array.isArray(training_session.pre_workout_mobility) || training_session.pre_workout_mobility.length === 0) {
        training_session.pre_workout_mobility = sessionMobility.dynamic_warmup.exercises;
      }
      if (!Array.isArray(training_session.post_workout_stretches) || training_session.post_workout_stretches.length === 0) {
        training_session.post_workout_stretches = sessionMobility.static_cooldown.exercises;
      }
    }

    // P0 Clinical Safety: Ensure active clinical lockout suspends active session delivery to mobile app
    const clinicalLock = await getActiveClinicalLockout(user.id);
    if (clinicalLock?.locked) {
      training_session = null;
    }

    const client_view = {
      target_macros,
      meals,
      cardio,
      training_session,
      // B37-2: the stored plan's eating window as client guidance.
      eating_window: readPlanEatingWindow(program.program_data),
      // نص الجاهزية يأتي من المحرك حتى لا يُكتب مرة ثانية داخل التطبيق
      readiness_guidance_ar: READINESS_GUIDANCE_AR,
    };

    // P0-A8: the served plate carries its allergy content flags. The stored
    // program row is never mutated: only the response copy is annotated, so
    // an editor save or a cache refresh still sees the raw stored meals.
    const servedCulinaryForResponse = servedCulinaryMeals(program.program_data || {});
    const servedProgramData = servedCulinaryForResponse.length > 0
      ? {
          ...viewerProgramData,
          nutrition_program: {
            ...(viewerProgramData?.nutrition_program || {}),
            culinary_meals: annotateServedMealsLogistics(annotateServedMeals(servedCulinaryForResponse)),
          },
        }
      : viewerProgramData;

    // B34-A: a newer DRAFT beside the ACTIVE plan (a fresh intake draft or
    // a prepared next cycle) is the row updateCustomProgram overwrites on
    // save/publish — so staff must review THAT data in the editor, not the
    // active plan's. Before this, the reader reported only the draft's id
    // and the editor silently loaded (and then published) the ACTIVE
    // plan's numbers over the fresh draft. The draft's full data goes to
    // staff only; the client's own response never carries unpublished data.
    let pendingDraftProgram = null;
    if (isStaffRequest && pendingDraft) {
      const draftRow = await Program.findByPk(pendingDraft.id).catch(() => null);
      if (draftRow?.program_data) {
        const draftMeals = servedCulinaryMeals(draftRow.program_data || {});
        pendingDraftProgram = draftMeals.length > 0
          ? {
              ...draftRow.program_data,
              nutrition_program: {
                ...(draftRow.program_data?.nutrition_program || {}),
                culinary_meals: annotateServedMealsLogistics(annotateServedMeals(draftMeals)),
              },
            }
          : draftRow.program_data;
      }
    }

    // B26-A (P1): serve the measurements too. The user row carries no
    // age/height/weight, so the editor and the client app used to fall back
    // to invented constants (26 / 180 / 80). The plan's own client_profile
    // (built by the engine from the submitted intake) is the source; the
    // stored client block is the fallback for plans built before the profile
    // existed; a missing measurement stays null.
    const servedUserRow = program.user || user;
    const servedUserBase = servedUserRow && typeof servedUserRow.toJSON === "function" ? servedUserRow.toJSON() : servedUserRow;
    // B26-C5: the served user object carries the stored name, or a
    // code-derived label when the account has no name — never a generic
    // placeholder. (The early-return branches above already fall back to
    // the code; this success branch spread the row as-is, so a nameless
    // client reached the dashboard and the editor with a null name.)
    if (servedUserBase) {
      servedUserBase.full_name = resolveStoredClientName(servedUserBase) || `متدرب #${servedUserBase.client_code}`;
    }
    const servedProfile = program.program_data?.client_profile || {};
    const servedBlock = program.program_data?.client || {};
    // C38 (batch 25): live measurements for the client panel and the plan
    // file. The latest APPROVED (or auto-applied) check-in outranks the
    // frozen generation-time profile — so a check-in approved before this
    // fix still displays correctly — and the intake circumferences fill
    // the gaps the engine never stored (neck/waist/hips). A missing value
    // stays null, never an invented number.
    const servedApprovedCheckin = await CheckinSubmission.findOne({
      where: { user_id: user.id, status: { [Op.in]: ["APPROVED", "AUTO_APPLIED"] } },
      order: [["week_number", "DESC"], ["id", "DESC"]],
      attributes: ["average_weight_kg", "waist_circumference_cm"],
    }).catch(() => null);
    const servedIntakeAnswers = (await loadLatestIntakeAnswers(user.id).catch(() => null)) || {};
    const servedCircumferences = servedIntakeAnswers.circumferences || {};
    const firstPositiveMeasurement = (...values) => {
      for (const value of values) {
        const num = Number(value);
        if (Number.isFinite(num) && num > 0) return num;
      }
      return null;
    };
    const servedUser = {
      ...servedUserBase,
      age: servedProfile.age ?? servedBlock.age ?? null,
      height_cm: servedProfile.height_cm ?? servedBlock.height_cm ?? null,
      weight_kg: firstPositiveMeasurement(
        servedApprovedCheckin?.average_weight_kg,
        servedProfile.weight_kg,
        servedBlock.weight_kg,
        servedIntakeAnswers.weight_kg,
      ),
      waist_cm: firstPositiveMeasurement(
        servedApprovedCheckin?.waist_circumference_cm,
        servedProfile.waist_cm,
        servedBlock.waist_cm,
        servedCircumferences.waist_cm,
      ),
      hips_cm: firstPositiveMeasurement(
        servedProfile.hips_cm,
        servedBlock.hips_cm,
        servedCircumferences.hips_cm,
      ),
      neck_cm: firstPositiveMeasurement(
        servedProfile.neck_cm,
        servedBlock.neck_cm,
        servedCircumferences.neck_cm,
      ),
      // B31 (C41): the coach's client-app preview needs the real
      // subscription dates to replace its demo dates row. The user row
      // stores them, but the limited-attribute include above never
      // carries them — read them from the full user row instead.
      subscription_start_date: user.subscription_start_date || null,
      subscription_end_date: user.subscription_end_date || null,
    };

    return res.status(200).json({
      ...intakeField,
      has_program: isApproved,
      is_pending_review: !isApproved,
      plan_approval_status: user.plan_approval_status || (isApproved ? "APPROVED" : "PENDING_COACH_REVIEW"),
      program_id: program.id,
      version: program.version || 1,
      updated_at: program.updatedAt || program.updated_at,
      // Decided from the signed-in user, so the page can tell a coach's preview from a client's view.
      staff_view: isStaffRequest,
      user: servedUser,
      master_program: servedProgramData,
      lifestyle: { bedtime_hour: await resolveClientBedtimeHour(user.id) },
      clinical_constraints: await resolveClientClinicalConstraints(user.id),
      clinical_lockout: clinicalLock?.locked ? {
        active: true,
        checkin_id: clinicalLock.checkin_id || null,
        week_number: clinicalLock.week_number || null,
        locked_at: clinicalLock.locked_at || null,
        reason_ar: clinicalLock.directive_ar,
        emergency_directive: clinicalLock.directive_ar,
        requires_medical_clearance: true,
      } : { active: false },
      progression: await loadProgressionState(user.id),
      training_cycle: resolveTrainingCycleStatus(program),
      pending_draft_id: pendingDraft ? pendingDraft.id : null,
      pending_draft_program: pendingDraftProgram,
      fasting_context: await resolveClientFastingContext(user, program.program_data),
      heat_advisory: getGulfHeatAdvisory({ country_code: resolveCountryFromPhone(user.phone_number) }),
      client_view
    });
  } catch (err) {
    console.error("getActiveProgramByUserId error:", err);
    return res.status(500).json({ error: "Failed to fetch active program", details: err.message });
  }
};

function syncProgramDataNutritionTargets(programData, previousData = null, preferStages = false) {
  if (!programData || typeof programData !== "object") return programData;
  const stagesEnergy = programData.nutrition_program?.stages?.energy_target;
  const stagesMacros = programData.nutrition_program?.stages?.macro_targets;
  const navTargets = programData.nutrition?.targets;

  // S2-1 (A1): stage numbers exist in both key shapes; change detection must
  // read either, preferring the flat shape the editor writes.
  const prevStagesCal = Number(previousData?.nutrition_program?.stages?.energy_target?.target_calories_kcal || previousData?.nutrition_program?.stages?.energy_target?.calories_kcal || previousData?.nutrition_program?.stages?.energy_target?.target_calories || 0);
  const prevNavCal = Number(previousData?.nutrition?.targets?.calories || 0);

  const stagesCal = Number(stagesEnergy?.target_calories_kcal || stagesEnergy?.calories_kcal || stagesEnergy?.target_calories || 0);
  const navCal = Number(navTargets?.calories || navTargets?.target_calories_kcal || 0);

  const stagesChanged = stagesCal > 0 && stagesCal !== prevStagesCal;
  const navChanged = navCal > 0 && navCal !== prevNavCal;

  const useStages = stagesCal > 0 && ((stagesChanged && !navChanged) || (preferStages && !navChanged) || navCal === 0);
  const useNav = !useStages && navCal > 0;

  if (!useStages && !useNav) return programData;

  const calories = useStages ? stagesCal : navCal;
  const protein = useStages
    ? Number(stagesMacros?.protein_g ?? stagesMacros?.protein ?? navTargets?.protein ?? navTargets?.protein_g ?? 0)
    : Number(navTargets?.protein ?? navTargets?.protein_g ?? stagesMacros?.protein_g ?? 0);
  const carbs = useStages
    ? Number(stagesMacros?.carbs_g ?? stagesMacros?.carbohydrate_g ?? stagesMacros?.carbs ?? navTargets?.carbs ?? navTargets?.carbs_g ?? 0)
    : Number(navTargets?.carbs ?? navTargets?.carbs_g ?? navTargets?.carbohydrate_g ?? stagesMacros?.carbs_g ?? stagesMacros?.carbohydrate_g ?? 0);
  const fats = useStages
    ? Number(stagesMacros?.fats_g ?? stagesMacros?.fat_g ?? stagesMacros?.fats ?? navTargets?.fats ?? navTargets?.fat_g ?? 0)
    : Number(navTargets?.fats ?? navTargets?.fat_g ?? stagesMacros?.fats_g ?? stagesMacros?.fat_g ?? 0);

  if (!programData.nutrition || typeof programData.nutrition !== "object") {
    programData.nutrition = {};
  }
  programData.nutrition.targets = {
    ...(programData.nutrition.targets || {}),
    calories,
    target_calories_kcal: calories,
    protein,
    protein_g: protein,
    carbs,
    carbs_g: carbs,
    carbohydrate_g: carbs,
    fats,
    fat_g: fats,
    fats_g: fats,
  };

  if (!programData.nutrition_program || typeof programData.nutrition_program !== "object") {
    programData.nutrition_program = {};
  }
  programData.nutrition_program.targets = {
    ...(programData.nutrition_program.targets || {}),
    calories_kcal: calories,
    target_calories_kcal: calories,
    protein_g: protein,
    carbohydrate_g: carbs,
    carbs_g: carbs,
    fat_g: fats,
    fats_g: fats,
  };
  programData.nutrition_program.macro_targets = {
    ...(programData.nutrition_program.macro_targets || {}),
    calories_kcal: calories,
    target_calories_kcal: calories,
    protein_g: protein,
    carbohydrate_g: carbs,
    carb_g: carbs,
    carbs_g: carbs,
    fat_g: fats,
    fats_g: fats,
  };
  if (!programData.nutrition_program.stages || typeof programData.nutrition_program.stages !== "object") {
    programData.nutrition_program.stages = {};
  }
  // S2-1 (A1): the winning numbers are written into the stage keys in BOTH
  // shapes, so the pipeline keys (target_calories, nested target_g) can never
  // again carry stale pipeline numbers next to the edited ones. Stage
  // metadata (status, reasons, pipeline diagnostics) is preserved, and a
  // WITHHELD stage is left untouched.
  const stageEnergy = programData.nutrition_program.stages.energy_target || {};
  if (stageEnergy.status !== "WITHHELD") {
    programData.nutrition_program.stages.energy_target = {
      ...stageEnergy,
      target_calories: calories,
      target_calories_kcal: calories,
      calories_kcal: calories,
      target_source: "UNIVERSAL_TARGETS",
    };
  }
  const stageMacros = programData.nutrition_program.stages.macro_targets || {};
  if (stageMacros.status !== "WITHHELD") {
    const macroCaloriesTotal = protein * 4 + carbs * 4 + fats * 9;
    const round1 = (value) => Math.round(value * 10) / 10;
    programData.nutrition_program.stages.macro_targets = {
      ...stageMacros,
      target_calories: calories,
      protein: {
        ...(stageMacros.protein || {}),
        target_g: protein,
        calories: protein * 4,
        percent_of_calories: round1((protein * 4 / calories) * 100),
      },
      fat: {
        ...(stageMacros.fat || {}),
        target_g: fats,
        calories: fats * 9,
        percent_of_calories: round1((fats * 9 / calories) * 100),
      },
      carbohydrate: {
        ...(stageMacros.carbohydrate || {}),
        target_g: carbs,
        calories: carbs * 4,
        percent_of_calories: round1((carbs * 4 / calories) * 100),
      },
      protein_g: protein,
      carbs_g: carbs,
      carbohydrate_g: carbs,
      fats_g: fats,
      fat_g: fats,
      macro_calories_total: macroCaloriesTotal,
      calorie_difference: macroCaloriesTotal - calories,
      target_source: "UNIVERSAL_TARGETS",
    };
  }

  return programData;
}

// S4-7: unified target calculation for the coach macro calculator. The page
// used to compute its own numbers in the browser and save them into the
// stored program; this endpoint runs the same engine program generation uses,
// with the client's stored intake as the clinical context and only the
// coach's fresh measurements overlaid. It writes nothing: the coach reviews
// the numbers and applies them through update-custom as before. Coach-only,
// with the role re-read from the database like updateCustomProgram. The
// intake, service-scope, and medical-review gates all fail closed: no intake,
// an out-of-scope case, or a medical-review flag means no numbers at all.
export const calculateTargetsHandler = async (req, res) => {
  try {
    const requester = req.user ? await User.findByPk(req.user.id) : null;
    if (!requester || !["COACH", "ADMIN"].includes(requester.role)) {
      return res.status(403).json({ error: "حساب الأهداف متاح للكوتش فقط" });
    }
    const { user_id, client_code } = req.body || {};
    const lookup = user_id || client_code;
    if (!lookup) {
      return res.status(400).json({ error: "user_id or client_code is required" });
    }
    let user = await User.findOne({ where: { client_code: lookup } });
    if (!user && !isNaN(lookup)) {
      user = await User.findByPk(parseInt(lookup, 10));
    }
    if (!user) {
      user = await User.findOne({ where: { phone_number: lookup } });
    }
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    // S4-7 review fix: do not swallow intake read failures. loadLatestIntakeAnswers
    // returns null only when there is no stored intake (409 INTAKE_REQUIRED
    // below); a database, parse, or decrypt failure throws and must reach
    // the 500 path so it is logged instead of masquerading as a missing form.
    //
    // B34-B: an optional submission_id pins the calculation to THAT
    // submission's answers (the coach's pre-check panel reviews one
    // specific submission; the latest intake may already be a newer one).
    // A pinned submission that is not this client's is a 404 — never a
    // silent fallback to the latest intake.
    const pinnedSubmissionId = req.body?.submission_id;
    let answers;
    if (pinnedSubmissionId !== undefined && pinnedSubmissionId !== null && pinnedSubmissionId !== "") {
      answers = await loadIntakeAnswersBySubmissionId(user.id, pinnedSubmissionId);
      if (!answers) {
        return res.status(404).json({
          code: "SUBMISSION_NOT_FOUND",
          error: "الاستمارة المطلوبة غير موجودة لهذا المتدرب.",
        });
      }
    } else {
      answers = await loadLatestIntakeAnswers(user.id);
    }
    if (!answers) {
      return res.status(409).json({
        code: "INTAKE_REQUIRED",
        error: "لا توجد استمارة مكتملة لهذا المتدرب؛ لا يمكن حساب أهداف من غير الملف الصحي. اطلب منه إكمال الاستمارة أولاً.",
      });
    }
    const scope = assessServiceScope(answers);
    if (!scope.supported) {
      return res.status(422).json(outsideScopeResponse(scope));
    }
    const medicalReview = await resolveIntakeMedicalReview(user.id);
    if (medicalReview.required) {
      return res.status(409).json({
        code: "MEDICAL_REVIEW_REQUIRED",
        error: "هذا المتدرب يحتاج مراجعة طبية قبل حساب أهداف جديدة. راجع الحالة مع الطبيب المعالج.",
        reasons: medicalReview.reasons,
      });
    }

    const result = buildClientTargets({
      answers,
      measurements: {
        weight_kg: req.body?.weight_kg,
        height_cm: req.body?.height_cm,
        age: req.body?.age,
        body_fat_percent: req.body?.body_fat_percent,
        average_daily_steps: req.body?.average_daily_steps,
      },
    });
    return res.status(200).json({
      target_source: "UNIVERSAL_TARGETS",
      client_code: user.client_code,
      ...result,
    });
  } catch (err) {
    if (err?.code === "INVALID_MEASUREMENTS") {
      return res.status(400).json({ code: err.code, error: err.message });
    }
    if (err?.code === "MEDICAL_REVIEW_REQUIRED" || err?.code === "BLOCKED") {
      return res.status(409).json({ code: err.code, error: err.message, reasons: err.reasons || [] });
    }
    if (err instanceof RangeError) {
      return res.status(400).json({ code: "INVALID_MEASUREMENTS", error: err.message });
    }
    // S4-7 review fix: the detail stays in the server log above. Returning
    // err.message to the client leaked internal error text.
    console.error("calculateTargetsHandler error:", err);
    return res.status(500).json({ error: "فشل حساب الأهداف" });
  }
};

// P0-A6: read the four macro targets from a program object across the
// known schema shapes, for audit old/new values. Returns null for a
// missing field (never an invented number). Twin of the helper in
// checkin.controller.js, kept local so each controller stays
// self-contained.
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

// B26-A (P1): repair-only rewrite of the plan's client block from the
// plan's own client_profile (built by the engine from the submitted
// intake). The editor used to save invented constants (26 years / 180 cm /
// 80 kg) into the stored plan whenever the user row had no measurements —
// the live trial plan still carries that baked wrong block. On every editor
// save, a missing measurement, or a value equal to the old template
// constant, is replaced by the profile's real value; any other value the
// editor sends (a coach correction) is kept untouched. A plan with no
// profile is left as-is.
const TEMPLATE_MEASUREMENT_DEFAULTS = { age: 26, height_cm: 180, weight_kg: 80 };
export function reconcileClientBlockFromProfile(programData) {
  if (!programData || typeof programData !== "object") return programData;
  const profile = programData.client_profile;
  if (!profile || typeof profile !== "object") return programData;
  const client = (programData.client && typeof programData.client === "object") ? programData.client : {};
  const repaired = { ...client };
  const fields = [
    { key: "age", profileKey: "age", min: 10, max: 110 },
    { key: "height_cm", profileKey: "height_cm", min: 50, max: 260 },
    { key: "weight_kg", profileKey: "weight_kg", min: 20, max: 350 },
  ];
  for (const { key, profileKey, min, max } of fields) {
    const pv = Number(profile[profileKey]);
    if (!Number.isFinite(pv) || pv < min || pv > max) continue;
    const cvNum = Number(client[key]);
    const isMissing = client[key] === null || client[key] === undefined || client[key] === "" || !Number.isFinite(cvNum);
    const isTemplateDefault = Number.isFinite(cvNum) && cvNum === TEMPLATE_MEASUREMENT_DEFAULTS[key];
    if (isMissing || isTemplateDefault) repaired[key] = key === "weight_kg" ? Math.round(pv * 10) / 10 : Math.round(pv);
  }
  if (typeof profile.gender === "string" && profile.gender && !client.gender) repaired.gender = profile.gender;
  programData.client = repaired;
  return programData;
}

/**
 * B26-A (P5-C9): the editor's plan object has no nutrition_program key —
 * the editor flattens the culinary meals into nutrition.meals — so a plain
 * editor save used to wipe the engine-built culinary meals from the stored
 * program and the client fell back to the flattened legacy meals (and the
 * "old version" banner). When the incoming save carries no culinary meals
 * of its own, carry the stored plate forward, same pattern as the
 * fasting_override / coach_notes carry-over below. The carried meals are
 * the engine's own output, with their allergy flags, logistics and swaps.
 * The editor DOES edit individual foods (grams, deletions) on its flat
 * view — syncCoachEditorEditsIntoProgram below merges those edits into
 * this carried plate on the same save, so carrying it never resurrects
 * the pre-edit grams. An
 * incoming save that DOES carry culinary meals (a regeneration) is never
 * overwritten. A stored program with no culinary meals (a genuinely
 * pre-fix program) carries nothing — the legacy fallback and its banner
 * stay honest for those. The stored culinary_preflight is NOT carried: it
 * audited the old plate, and a stale preflight must not outlive the save.
 */
export function preserveCulinaryMealsOnSave(programData, previousData) {
  if (!programData || typeof programData !== "object") return programData;
  const previousMeals = previousData?.nutrition_program?.culinary_meals;
  const incomingMeals = programData.nutrition_program?.culinary_meals;
  if (Array.isArray(previousMeals) && previousMeals.length > 0
    && !(Array.isArray(incomingMeals) && incomingMeals.length > 0)) {
    if (!programData.nutrition_program || typeof programData.nutrition_program !== "object") {
      programData.nutrition_program = {};
    }
    programData.nutrition_program.culinary_meals = previousMeals;
  }
  return programData;
}

/**
 * Pre-launch item 1: the coach's gram and set edits must survive a
 * refresh. The editor loads its meals from
 * nutrition_program.culinary_meals and its training from
 * training_program.weeks — the canonical v2 objects, which ride through
 * the editor untouched — but the edit handlers write only the flat
 * editor views (nutrition.meals / training.weeks). Storing both copies
 * as-is meant the reload re-derived the editor from the stale canonical
 * objects and every gram/set edit vanished behind a success message.
 * Cardio and steps never had this bug: they already sync into their
 * canonical objects on save (syncCoachCardioSessionsIntoProgram here,
 * mirrorEditedStepsIntoProgram in the editor). This is the same sync
 * for meals and training, run on editor saves only — a save carrying
 * master_program (the macro calculator posting the stored master
 * object) never rewrites the plate from its possibly stale flat copy.
 *
 * The editor view is the composition truth (items/meals/exercises the
 * coach deleted stay deleted, added ones appear); canonical metadata
 * the editor never shows (allergy flags, logistics, muscle groups,
 * rest days) is preserved by merging each edited row into its canonical
 * twin, matched by food/exercise code. A plan with no canonical plate
 * or weeks (genuinely legacy) is left alone: there the flat view is
 * what every reader serves, so edits already persist.
 */
/**
 * Round 2, item 6: a stored plan must not keep contradicting itself.
 * Generation was fixed in round 1 (titles name the served protein, the
 * low-carb note states the meals' actual carbohydrate), but client
 * 1018's already-stored plan still showed a chicken dinner title over
 * fish and a 205 g note over 177 g of meals. Every save — editor edit,
 * regeneration, master-object save — runs this reconcile on the final
 * plate, so the old plan is repaired the first time it is saved again:
 * culinary and flat meal titles are re-derived when they name a
 * protein the meal does not serve, and every targeted_low_carb note
 * is rewritten to the meals' actual carbohydrate total. A plan that
 * is already consistent is left byte-for-byte alone.
 */
export function reconcilePlanConsistencyOnSave(programData) {
  if (!programData || typeof programData !== "object") return programData;
  // Engine output is frozen in places, so touched containers are
  // cloned, never assigned into; callers use the returned object.
  let out = programData;

  const culinaryMeals = out.nutrition_program?.culinary_meals;
  if (Array.isArray(culinaryMeals) && culinaryMeals.length > 0) {
    const retitled = retitleMealsToServedProtein(culinaryMeals);
    if (retitled.some((meal, idx) => meal !== culinaryMeals[idx])) {
      out = { ...out, nutrition_program: { ...out.nutrition_program, culinary_meals: retitled } };
    }
  }
  const flatMeals = out.nutrition?.meals;
  if (Array.isArray(flatMeals) && flatMeals.length > 0) {
    const retitled = retitleMealsToServedProtein(flatMeals.map((meal, idx) => ({
      meal_number: meal?.meal_number || idx + 1,
      meal_name_ar: meal?.meal_name_ar || "",
      recipe_title_ar: typeof meal?.name === "string" ? meal.name : "",
      items: (meal?.items || []).map((item) => ({
        food_code: item?.food_code || item?.code || "",
        name_ar: item?.name_ar || item?.name || "",
      })),
    })));
    if (retitled.some((meal, idx) => meal.recipe_title_ar !== flatMeals[idx]?.name)) {
      out = {
        ...out,
        nutrition: {
          ...out.nutrition,
          meals: flatMeals.map((meal, idx) => (
            retitled[idx]?.recipe_title_ar && retitled[idx].recipe_title_ar !== meal?.name
              ? { ...meal, name: retitled[idx].recipe_title_ar }
              : meal
          )),
        },
      };
    }
  }

  const carbOf = (item) => Number(item?.carb_g ?? item?.c) || 0;
  const servedMeals = (Array.isArray(out.nutrition_program?.culinary_meals)
    && out.nutrition_program.culinary_meals.length > 0)
    ? out.nutrition_program.culinary_meals
    : (Array.isArray(out.nutrition?.meals) ? out.nutrition.meals : []);
  if (servedMeals.length === 0) return out;
  const servedCarbG = Math.round(servedMeals.reduce(
    (total, meal) => total + (meal?.items || []).reduce((sum, item) => sum + carbOf(item), 0),
    0,
  ));
  const note = `${servedCarbG} جم كاربوهيدرات يومياً من مصادر بطيئة الامتصاص، والجزء الأكبر منها في الوجبة قبل التمرين وبعده.`;
  const seen = new Set();
  const walk = (node) => {
    if (!node || typeof node !== "object" || seen.has(node)) return node;
    seen.add(node);
    let next = node;
    if (node.targeted_low_carb && typeof node.targeted_low_carb === "object"
      && typeof node.targeted_low_carb.carb_timing_ar === "string"
      && node.targeted_low_carb.carb_timing_ar !== note) {
      next = { ...next, targeted_low_carb: { ...node.targeted_low_carb, carb_timing_ar: note } };
    }
    for (const [key, value] of Object.entries(node)) {
      const walked = walk(value);
      if (walked !== value) {
        if (next === node) next = Array.isArray(node) ? [...node] : { ...node };
        next[key] = walked;
      }
    }
    return next;
  };
  return walk(out);
}

/**
 * Pre-launch item 1: the coach's gram and set edits must survive a
 * refresh. The editor loads its meals from
 * nutrition_program.culinary_meals and its training from
 * training_program.weeks — the canonical v2 objects, which ride through
 * the editor untouched — but the edit handlers write only the flat
 * editor views (nutrition.meals / training.weeks). Storing both copies
 * as-is meant the reload re-derived the editor from the stale canonical
 * objects and every gram/set edit vanished behind a success message.
 * Cardio and steps never had this bug: they already sync into their
 * canonical objects on save (syncCoachCardioSessionsIntoProgram here,
 * mirrorEditedStepsIntoProgram in the editor). This is the same sync
 * for meals and training, run on editor saves only — a save carrying
 * master_program (the macro calculator posting the stored master
 * object) never rewrites the plate from its possibly stale flat copy.
 *
 * The editor view is the composition truth (items/meals/exercises the
 * coach deleted stay deleted, added ones appear); canonical metadata
 * the editor never shows (allergy flags, logistics, muscle groups,
 * rest days) is preserved by merging each edited row into its canonical
 * twin, matched by food/exercise code. A plan with no canonical plate
 * or weeks (genuinely legacy) is left alone: there the flat view is
 * what every reader serves, so edits already persist.
 */
export function syncCoachEditorEditsIntoProgram(programData) {
  if (!programData || typeof programData !== "object") return programData;
  syncEditorMealsIntoCulinaryMeals(programData);
  syncEditorTrainingIntoTrainingProgram(programData);
  return programData;
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function syncEditorMealsIntoCulinaryMeals(programData) {
  const editorMeals = programData.nutrition?.meals;
  const canonicalMeals = programData.nutrition_program?.culinary_meals;
  if (!Array.isArray(editorMeals) || editorMeals.length === 0) return;
  if (!Array.isArray(canonicalMeals) || canonicalMeals.length === 0) return;

  const itemCode = (item) => String(item?.food_code || item?.code || "");
  // Canonical items by code, consumed once, so an edited row merges into
  // its own twin (keeping allergy flags/logistics) wherever it sits.
  const canonicalItemsByCode = new Map();
  for (const meal of canonicalMeals) {
    for (const item of meal?.items || []) {
      const code = itemCode(item);
      if (!code) continue;
      if (!canonicalItemsByCode.has(code)) canonicalItemsByCode.set(code, []);
      canonicalItemsByCode.get(code).push(item);
    }
  }
  // Canonical meals matched to editor meals by shared item codes, so a
  // deleted meal does not shift the surviving meals' titles/targets.
  const usedCanonicalMeals = new Set();
  const matchCanonicalMeal = (editorMeal, editorIdx) => {
    const editorCodes = new Set((editorMeal?.items || []).map(itemCode).filter(Boolean));
    let best = null;
    let bestShared = 0;
    canonicalMeals.forEach((meal, idx) => {
      if (usedCanonicalMeals.has(idx)) return;
      const shared = (meal?.items || []).filter((item) => editorCodes.has(itemCode(item))).length;
      if (shared > bestShared) { best = idx; bestShared = shared; }
    });
    if (best === null && !usedCanonicalMeals.has(editorIdx) && canonicalMeals[editorIdx]) best = editorIdx;
    if (best !== null) usedCanonicalMeals.add(best);
    return best === null ? null : canonicalMeals[best];
  };

  programData.nutrition_program.culinary_meals = editorMeals.map((editorMeal, mealIdx) => {
    const canonicalMeal = matchCanonicalMeal(editorMeal, mealIdx);
    const items = (editorMeal?.items || []).map((editorItem) => {
      const code = itemCode(editorItem);
      const twin = code ? canonicalItemsByCode.get(code)?.shift() : null;
      const merged = { ...(twin || {}) };
      if (code) merged.food_code = code;
      const amount = finiteNumber(editorItem?.amount ?? editorItem?.portion_g);
      if (amount !== null) merged.portion_g = amount;
      const protein = finiteNumber(editorItem?.p ?? editorItem?.protein_g);
      if (protein !== null) merged.protein_g = protein;
      const carbs = finiteNumber(editorItem?.c ?? editorItem?.carb_g);
      if (carbs !== null) merged.carb_g = carbs;
      const fats = finiteNumber(editorItem?.f ?? editorItem?.fat_g);
      if (fats !== null) merged.fat_g = fats;
      const calories = finiteNumber(editorItem?.cal ?? editorItem?.calories_kcal);
      if (calories !== null) merged.calories_kcal = calories;
      if (editorItem?.name) merged.name_ar = editorItem.name;
      if (editorItem?.category) merged.category = editorItem.category;
      return merged;
    });
    const mergedMeal = { ...(canonicalMeal || {}), meal_number: mealIdx + 1, items };
    // A rename is an editor name that matches neither canonical title;
    // an untouched name (derived from the canonical titles on load)
    // must not overwrite meal_name_ar with the recipe title.
    const editorName = typeof editorMeal?.name === "string" ? editorMeal.name.trim() : "";
    if (editorName && editorName !== canonicalMeal?.meal_name_ar && editorName !== canonicalMeal?.recipe_title_ar) {
      mergedMeal.meal_name_ar = editorName;
      if (!canonicalMeal) mergedMeal.recipe_title_ar = editorName;
    }
    const macros = editorMeal?.macros;
    if (macros && typeof macros === "object") {
      mergedMeal.actual_macros = {
        protein_g: finiteNumber(macros.protein ?? macros.protein_g) ?? mergedMeal.actual_macros?.protein_g ?? 0,
        carb_g: finiteNumber(macros.carbs ?? macros.carb_g) ?? mergedMeal.actual_macros?.carb_g ?? 0,
        fat_g: finiteNumber(macros.fats ?? macros.fat_g) ?? mergedMeal.actual_macros?.fat_g ?? 0,
        calories_kcal: finiteNumber(macros.calories ?? macros.calories_kcal) ?? mergedMeal.actual_macros?.calories_kcal ?? 0,
      };
    }
    return mergedMeal;
  });
}

function syncEditorTrainingIntoTrainingProgram(programData) {
  const editorWeeks = programData.training?.weeks;
  const canonicalWeeks = programData.training_program?.weeks;
  if (!Array.isArray(editorWeeks) || editorWeeks.length === 0) return;
  if (!Array.isArray(canonicalWeeks) || canonicalWeeks.length === 0) return;

  const exerciseCode = (ex) => String(ex?.exercise_code || ex?.code || ex?.id || "");
  const doseFromEditor = (editorEx) => {
    const sets = finiteNumber(editorEx?.sets);
    const rir = finiteNumber(editorEx?.rir);
    const rest = finiteNumber(editorEx?.restSec ?? editorEx?.rest_seconds);
    const repNumbers = String(editorEx?.reps ?? "").match(/\d+/g)?.map(Number) || [];
    // Sent and empty means the coach cleared it; absent (older clients) keeps the stored value.
    const cleared = (key) => !exerciseCode(editorEx).startsWith("HELD_SLOT")
      && key in (editorEx || {}) && (editorEx[key] === null || String(editorEx[key]).trim() === "");
    return {
      clearSets: cleared("sets"),
      clearReps: cleared("reps"),
      sets: sets !== null && sets > 0 ? sets : null,
      rir: rir !== null && rir >= 0 ? rir : null,
      rest: rest !== null && rest > 0 ? rest : null,
      repsText: typeof editorEx?.reps === "string" && editorEx.reps.trim() ? editorEx.reps.trim() : null,
      targetMin: repNumbers.length > 0 ? repNumbers[0] : null,
      targetMax: repNumbers.length > 1 ? repNumbers[1] : (repNumbers.length > 0 ? repNumbers[0] : null),
    };
  };
  const applyDose = (exercise, dose) => {
    const prescription = { ...(exercise.prescription && typeof exercise.prescription === "object" ? exercise.prescription : {}) };
    if (dose.clearSets) {
      for (const key of ["sets", "target_sets"]) { delete exercise[key]; delete prescription[key]; }
    }
    if (dose.clearReps) {
      for (const key of ["reps", "target_reps"]) { delete exercise[key]; delete prescription[key]; }
      delete prescription.target_min;
      delete prescription.target_max;
    }
    if (dose.sets !== null) {
      prescription.sets = dose.sets;
      exercise.sets = dose.sets;
      exercise.target_sets = dose.sets;
    }
    if (dose.targetMin !== null) {
      prescription.target_min = dose.targetMin;
      prescription.target_max = dose.targetMax;
    }
    if (dose.repsText) {
      exercise.reps = dose.repsText;
      exercise.target_reps = dose.repsText;
    }
    if (dose.rir !== null) {
      prescription.target_rir = dose.rir;
      exercise.rir = dose.rir;
      exercise.target_rir = dose.rir;
    }
    if (dose.rest !== null) {
      prescription.rest_seconds = dose.rest;
      exercise.rest_seconds = dose.rest;
      exercise.restSec = dose.rest;
    }
    if (Object.keys(prescription).length > 0 || dose.clearSets || dose.clearReps) exercise.prescription = prescription;
    return exercise;
  };
  // A swapped/added exercise is built from the editor row alone: the
  // canonical twin at that slot describes a different exercise, so its
  // muscle/video metadata must not ride onto the coach's pick.
  const freshExercise = (editorEx) => {
    const code = exerciseCode(editorEx);
    const exercise = {
      exercise_code: code,
      code,
      name_ar: editorEx?.name_ar || editorEx?.name || code,
      name_en: editorEx?.name_en || editorEx?.name || code,
    };
    if (editorEx?.equipment) exercise.equipment = editorEx.equipment;
    if (editorEx?.safetyNote || editorEx?.cues_ar) exercise.cues_ar = editorEx.safetyNote || editorEx.cues_ar;
    if (editorEx?.video_url) exercise.video_url = editorEx.video_url;
    return applyDose(exercise, doseFromEditor(editorEx));
  };
  const mergeSession = (editorSession, canonicalSession) => {
    const canonicalExercises = canonicalSession?.exercises || [];
    const twinsByCode = new Map();
    canonicalExercises.forEach((ex, idx) => {
      const code = exerciseCode(ex);
      if (!code) return;
      if (!twinsByCode.has(code)) twinsByCode.set(code, []);
      twinsByCode.get(code).push(idx);
    });
    const exercises = (editorSession?.exercises || []).map((editorEx) => {
      const code = exerciseCode(editorEx);
      const twinIdx = code ? twinsByCode.get(code)?.shift() : undefined;
      if (twinIdx === undefined) return freshExercise(editorEx);
      const merged = { ...canonicalExercises[twinIdx] };
      if (editorEx?.name_ar) merged.name_ar = editorEx.name_ar;
      if (editorEx?.name_en) merged.name_en = editorEx.name_en;
      if (editorEx?.safetyNote || editorEx?.cues_ar) merged.cues_ar = editorEx.safetyNote || editorEx.cues_ar;
      return applyDose(merged, doseFromEditor(editorEx));
    });
    const mergedSession = { ...(canonicalSession || {}), exercises };
    const editorName = typeof editorSession?.name === "string" ? editorSession.name.trim() : "";
    if (editorName && editorName !== canonicalSession?.session_name_ar
      && editorName !== canonicalSession?.session_name && editorName !== canonicalSession?.name) {
      mergedSession.session_name_ar = editorName;
    }
    if (editorSession?.target_muscles) mergedSession.target_muscles = editorSession.target_muscles;
    if (Array.isArray(editorSession?.pre_workout_mobility)) mergedSession.pre_workout_mobility = editorSession.pre_workout_mobility;
    if (Array.isArray(editorSession?.post_workout_stretches)) mergedSession.post_workout_stretches = editorSession.post_workout_stretches;
    return mergedSession;
  };

  const usedCanonicalWeeks = new Set();
  const syncedWeeks = editorWeeks.map((editorWeek, weekIdx) => {
    let canonicalIdx = canonicalWeeks.findIndex(
      (week, idx) => !usedCanonicalWeeks.has(idx)
        && editorWeek?.week_number !== undefined
        && Number(week?.week_number) === Number(editorWeek.week_number)
    );
    if (canonicalIdx === -1 && !usedCanonicalWeeks.has(weekIdx) && canonicalWeeks[weekIdx]) canonicalIdx = weekIdx;
    if (canonicalIdx !== -1) usedCanonicalWeeks.add(canonicalIdx);
    const canonicalWeek = canonicalIdx === -1 ? null : canonicalWeeks[canonicalIdx];

    const canonicalSessions = canonicalWeek?.sessions || [];
    const usedCanonicalSessions = new Set();
    const sessions = (editorWeek?.sessions || []).map((editorSession, sessionIdx) => {
      const editorCodes = new Set((editorSession?.exercises || []).map(exerciseCode).filter(Boolean));
      let best = null;
      let bestShared = 0;
      canonicalSessions.forEach((session, idx) => {
        if (usedCanonicalSessions.has(idx)) return;
        const shared = (session?.exercises || []).filter((ex) => editorCodes.has(exerciseCode(ex))).length;
        if (shared > bestShared) { best = idx; bestShared = shared; }
      });
      if (best === null && !usedCanonicalSessions.has(sessionIdx) && canonicalSessions[sessionIdx]) best = sessionIdx;
      if (best !== null) usedCanonicalSessions.add(best);
      return mergeSession(editorSession, best === null ? null : canonicalSessions[best]);
    });

    const mergedWeek = { ...(canonicalWeek || {}), sessions };
    if (editorWeek?.week_number !== undefined) mergedWeek.week_number = editorWeek.week_number;
    if (editorWeek?.phase) mergedWeek.phase = editorWeek.phase;
    if (editorWeek?.focus_note) mergedWeek.focus_note = editorWeek.focus_note;
    const weekRir = finiteNumber(editorWeek?.target_rir);
    if (weekRir !== null) mergedWeek.target_rir = weekRir;
    return mergedWeek;
  });

  programData.training_program.weeks = syncedWeeks;
  // Some saves carry a flat sessions mirror on the canonical object;
  // keep it on the synced first week instead of the stale copy.
  if (Array.isArray(programData.training_program.sessions)) {
    programData.training_program.sessions = syncedWeeks[0]?.sessions || [];
  }
}

// Tells the client a new plan is live. Fire-and-forget: a delivery problem never fails a publish.
function notifyClientOfPublishedPlan(clientCode) {
  if (!clientCode) return;
  notifyProgramPublished(clientCode).catch((err) => {
    console.error("program published notification failed:", err.message);
  });
}

export const updateCustomProgram = async (req, res) => {
  try {
    // S4-1: the editor save path is coach-only. Any authenticated account
    // could previously overwrite and publish any client's program by
    // passing that client's user_id/client_code in the body. The role is
    // re-read from the database, same as setFastingOverride in this file:
    // the JWT carries no role claim to trust.
    const requester = req.user ? await User.findByPk(req.user.id) : null;
    if (!requester || !["COACH", "ADMIN"].includes(requester.role)) {
      return res.status(403).json({ error: "تعديل البرنامج متاح للكوتش فقط" });
    }
    const { user_id, client_code, program_data: rawProgramData, master_program, coach_notes, is_published, publish } = req.body;
    let program_data = rawProgramData ?? master_program;
    const hasPublishAction = Boolean(is_published || publish);
    if (!program_data && coach_notes === undefined && !hasPublishAction) {
      return res.status(400).json({ error: "program_data or master_program is required" });
    }
    const lookup = user_id || client_code;

    if (!lookup) {
      return res.status(400).json({ error: "user_id or client_code is required" });
    }

    let user = await User.findOne({ where: { client_code: lookup } });
    if (!user && !isNaN(lookup)) {
      user = await User.findByPk(parseInt(lookup, 10));
    }
    if (!user) {
      user = await User.findOne({ where: { phone_number: lookup } });
    }

    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    const shouldPublish = Boolean(is_published || publish);

    // B28 (P13 / K4): a subscription past its end date publishes nothing
    // new until the coach renews it. The reminder to renew lives in the
    // attention queue; this gate enforces it at the moment of publishing.
    // Draft saves still pass, the paid plan already served stays visible,
    // and a missing end date never blocks (it is incomplete data, not an
    // expiry). A frozen subscription is paused, not expired.
    if (shouldPublish) {
      if (resolveEffectiveSubscription(user).status === "EXPIRED") {
        return res.status(409).json({
          code: "SUBSCRIPTION_EXPIRED",
          error: "انتهى اشتراك هذا المتدرب؛ جدّد الاشتراك أولاً قبل نشر خطة جديدة.",
        });
      }
    }

    // A case outside the service (pregnancy, kidney disease, a diagnosed heart condition...) is not
    // published from the editor either, with or without a medical confirmation.
    // P0-A2: fail closed — an intake that cannot be loaded never passes this
    // gate. A missing intake is a 409 (same as the macro calculator); a load
    // failure is a 500, never a silent pass.
    if (shouldPublish) {
      let latestAnswers;
      try {
        latestAnswers = await loadLatestIntakeAnswers(user.id);
      } catch (err) {
        console.error("updateCustomProgram intake load error:", err);
        return res.status(500).json({ error: "فشل قراءة الاستمارة؛ لم يتم النشر." });
      }
      if (!latestAnswers) {
        return res.status(409).json({
          code: "INTAKE_REQUIRED",
          error: "لا توجد استمارة مكتملة لهذا المتدرب؛ لا يمكن النشر من غير الملف الصحي.",
        });
      }
      const scope = assessServiceScope(latestAnswers);
      if (!scope.supported) {
        return res.status(422).json(outsideScopeResponse(scope));
      }
    }

    // B23-09: the publish gate is narrowed to clinical flags only, and
    // a BLOCKED intake decision is never publishable — not even with a
    // confirmation. A COACH-level flag (a medication flag, an unconfirmed
    // allergy) no longer gates publishing; only a MEDICAL-level flag or
    // a MEDICAL_REVIEW_REQUIRED status does, and that still needs the
    // coach's explicit confirmation (medical_review_confirmed: true).
    let medicalReviewConfirmation = null;
    if (shouldPublish) {
      const medicalReview = await resolvePublishMedicalReview(user.id);
      if (medicalReview.blocked) {
        return res.status(409).json({
          code: PLAN_BLOCKED,
          error: "الاستمارة مرفوضة ويجب استكمالها أولاً، فلا يمكن نشر الخطة.",
          reasons: medicalReview.blocked_reasons,
        });
      }
      if (medicalReview.required && req.body.medical_review_confirmed !== true) {
        return res.status(409).json({
          code: MEDICAL_REVIEW_CONFIRMATION_REQUIRED,
          error: medicalReview.has_medical_flag
            ? "هذا المتدرب يحتاج مراجعة طبية قبل اعتماد الخطة (أمراض كلى أو كبد أو أعراض خطرة أو إصابة بعلامة تحذير). راجع الحالة مع الطبيب المعالج ثم أكد المراجعة لنشر الخطة."
            : "هذه الخطة تحمل ملاحظات مراجعة يجب تأكيدها قبل النشر. راجع الملاحظات المرفقة ثم أكد المراجعة لنشر الخطة.",
          reasons: medicalReview.reasons,
        });
      }
      if (medicalReview.required) {
        medicalReviewConfirmation = {
          confirmed: true,
          confirmed_by_user_id: req.user?.id ?? null,
          confirmed_at: new Date().toISOString(),
          reasons: medicalReview.reasons,
        };
      }
    }
    if (medicalReviewConfirmation && program_data && typeof program_data === "object") {
      program_data.medical_review_confirmation = medicalReviewConfirmation;
    }

    // B34-G: the editor can only ever load a withheld stub for a
    // medical-review client (the engine strips meals and training until
    // the review is confirmed). Publishing that stub would serve the
    // client an empty plan, so on a confirmed publish the full plan is
    // rebuilt here from the client's latest intake with the
    // confirmed-review context, and the rebuilt plan is what saves. The
    // coach's notes survive; the confirmation stamp is re-applied to the
    // rebuilt plan below. A confirmed evaluation that still carries a
    // blocked candidate refuses — a confirmation never unblocks a
    // refused intake.
    if (shouldPublish && program_data?.nutrition_program?.withheld === true) {
      if (!medicalReviewConfirmation) {
        return res.status(409).json({
          code: MEDICAL_REVIEW_CONFIRMATION_REQUIRED,
          error: "هذه الخطة محجوبة لمراجعة طبية؛ أكّد المراجعة الطبية أولاً حتى تُبنى الخطة الكاملة وتُنشر.",
          reasons: [],
        });
      }
      let rebuildAnswers;
      try {
        rebuildAnswers = await loadLatestIntakeAnswers(user.id);
      } catch (err) {
        console.error("updateCustomProgram rebuild intake load error:", err);
        return res.status(500).json({ error: "فشل قراءة الاستمارة؛ لم يتم النشر." });
      }
      if (!rebuildAnswers) {
        return res.status(409).json({
          code: "INTAKE_REQUIRED",
          error: "لا توجد استمارة مكتملة لهذا المتدرب؛ لا يمكن النشر من غير الملف الصحي.",
        });
      }
      const rebuildContext = Object.freeze({
        system_time: new Date().toISOString(),
        assessmentDate: new Date().toISOString().split("T")[0],
        medical_review_confirmed: true,
      });
      const rebuildCanonical = adaptIntakePayloadToCanonicalEngine(rebuildAnswers);
      const confirmedDecision = evaluateIntake(rebuildCanonical, rebuildContext);
      if (confirmedDecision.plan_status === "BLOCKED") {
        return res.status(409).json({
          code: PLAN_BLOCKED,
          error: "الاستمارة مرفوضة ويجب استكمالها أولاً، فلا يمكن نشر الخطة.",
          reasons: confirmedDecision.decision_reasons,
        });
      }
      const catalog = await loadFoodCatalog();
      // The engine returns frozen stage objects; the save path mutates
      // the program (target syncs, cycle stamps), so the build is cloned
      // into a plain JSON object, exactly as it will be stored.
      const rebuiltProgram = JSON.parse(JSON.stringify(buildMasterEngineV2({
        intake: toEngineInput(rebuildCanonical, rebuildAnswers, resolveCountryFromPhone(user.phone_number)),
        evaluationContext: rebuildContext,
        nutritionFoodCatalog: catalog,
        options: {},
      })));
      // The legacy display wrapper takes the draft build's failsafe
      // bounds, same as generateDraftFromIntake applies.
      const wrapperCalories = Math.max(1200, Math.min(rebuiltProgram.nutrition_program?.macro_targets?.calories_kcal || 2000, 5000));
      const wrapperProtein = Math.max(50, Math.min(rebuiltProgram.nutrition_program?.macro_targets?.protein_g || 150, 300));
      const wrapperCarbs = Math.max(20, Math.min(rebuiltProgram.nutrition_program?.macro_targets?.carbohydrate_g || 150, 600));
      const wrapperFats = Math.max(30, Math.min(rebuiltProgram.nutrition_program?.macro_targets?.fat_g || 50, 150));
      program_data = {
        ...rebuiltProgram,
        nutrition: {
          targets: {
            calories: wrapperCalories,
            protein: wrapperProtein,
            carbs: wrapperCarbs,
            fats: wrapperFats,
          },
          meals: rebuiltProgram.nutrition_program?.culinary_meals || [],
        },
        training: {
          weeks: rebuiltProgram.training_program?.weeks || [],
          sessions: rebuiltProgram.training_program?.weeks?.[0]?.sessions || [],
        },
        ...(program_data.coach_notes !== undefined ? { coach_notes: program_data.coach_notes } : {}),
        medical_review_confirmation: medicalReviewConfirmation,
      };
    }

    // B26-A (P1): repair the client block from the plan's own profile
    // before any audit or save reads it (see reconcileClientBlockFromProfile).
    if (program_data && typeof program_data === "object") {
      reconcileClientBlockFromProfile(program_data);
    }

    // Clinical Guard: Comprehensive Tier CS-0 Check during Coach Manual Updates (Kidney, Hypertension, Asthma, Diabetes)
    const clinicalWarnings = [];
    const userConditions = [
      ...(Array.isArray(user.medical_conditions) ? user.medical_conditions : []),
      ...(Array.isArray(program_data?.client?.injuries) ? program_data.client.injuries : []),
      ...(Array.isArray(program_data?.client?.allergies) ? program_data.client.allergies : []),
      ...(Array.isArray(program_data?.client?.medical_conditions) ? program_data.client.medical_conditions : []),
    ];

    // P0-A16: HIIT save guard (owner decision: HIIT stays for HEALTHY
    // clients only). The old code only warned for asthma and saved anyway;
    // a HIIT save for an at-risk client is now refused before any write.
    // The guard runs on every editor save carrying HIIT, publish or not,
    // because the PDF reads legacy program.cardio after approval.
    if (program_data?.cardio) {
      const legacyCardio = program_data.cardio;
      const wantsHiit = isHiitCardio(legacyCardio);
      if (wantsHiit) {
        let guardAnswers;
        try {
          guardAnswers = await loadLatestIntakeAnswers(user.id);
        } catch (err) {
          console.error("updateCustomProgram HIIT-guard intake load error:", err);
          return res.status(500).json({ error: "فشل قراءة الاستمارة؛ لم يتم حفظ HIIT." });
        }
        if (!guardAnswers) {
          return res.status(409).json({
            code: "INTAKE_REQUIRED",
            error: "لا توجد استمارة مكتملة لهذا المتدرب؛ لا يمكن حفظ HIIT من غير الملف الصحي.",
          });
        }
        const guardConditions = [
          ...userConditions,
          ...(Array.isArray(guardAnswers.medical_conditions?.selected) ? guardAnswers.medical_conditions.selected : []),
          ...(Array.isArray(guardAnswers.dangerous_symptoms) ? guardAnswers.dangerous_symptoms.filter((s) => s !== "NONE") : []),
        ];
        const guardAge = Number(guardAnswers.age) || Number(user.age) || null;
        const guardWeight = Number(guardAnswers.weight_kg) || Number(user.weight_kg) || Number(user.weight) || null;
        const guardHeight = Number(guardAnswers.height_cm) || Number(user.height_cm) || Number(user.height) || null;
        const guardEval = evaluateHiitSave({
          cardio: legacyCardio,
          conditions: guardConditions,
          age: guardAge,
          weightKg: guardWeight,
          heightCm: guardHeight,
          isPregnant: guardAnswers.is_pregnant === true,
          smokingStatus: guardAnswers.smoking_status || guardAnswers.medical?.smokingStatus || null,
        });
        if (guardEval.blocked) {
          return res.status(400).json({ code: guardEval.reason_code, error: guardEval.reason_ar });
        }
      }
    }

    // 1. A protein cap the bloodwork asked for: the coach may still type past it, and that is
    // written into the clinical review log. A declared kidney diagnosis is outside the service
    // and never reaches here (src/api/services/serviceScope.js).
    const cappedProtein = Number(program_data?.clinical_guardrails?.max_protein_g) ||
      Number(program_data?.nutrition?.targets?.clinical_guardrails?.max_protein_g) || 0;
    const hasProteinCap = cappedProtein > 0 && Boolean(
      program_data?.clinical_guardrails?.kidney_protein_capped ||
      program_data?.nutrition?.targets?.clinical_guardrails?.kidney_protein_capped ||
      program_data?.nutrition?.clinical_guardrails?.kidney_protein_capped
    );

    if (hasProteinCap && program_data) {
      const maxAllowedProtein = cappedProtein;

      const targetProtein = Number(program_data?.nutrition?.targets?.protein || program_data?.nutrition?.targets?.protein_g || 0);
      const mealsProtein = (program_data?.nutrition?.meals || []).reduce((sum, m) => sum + (Number(m.macros?.protein) || 0), 0);
      const suppsProtein = (program_data?.cardio?.supplements || []).reduce((sum, s) => sum + (Number(s.protein ?? s.p) || 0), 0);
      const effectiveProtein = Math.max(targetProtein, mealsProtein + suppsProtein);

      if (effectiveProtein > maxAllowedProtein) {
        clinicalWarnings.push(`تنبيه سريري (وظائف الكلى في التحاليل): تم رصد تجاوز يدوي لسقف البروتين (البروتين المسجل: ${effectiveProtein} جم، السقف المحسوب من التحاليل: ${maxAllowedProtein} جم).`);
        if (typeof program_data === "object" && program_data !== null) {
          program_data.clinical_guardrails = {
            ...(program_data.clinical_guardrails || {}),
            kidney_protein_capped: true,
            max_protein_g: maxAllowedProtein,
            coach_override_protein_g: effectiveProtein,
          };
        }
      }
    }

    // 2. Hypertension & Heart Failure Prevention Check (ACSM/AHA)
    const hasHypertension = Boolean(
      program_data?.clinical_guardrails?.hypertension_guard_active ||
      userConditions.some(c => {
        const s = typeof c === 'string' ? c : (c?.conditionCode || c?.name || c?.area || '');
        return /hypertension|ضغط|ارتفاع.*الضغط/i.test(s);
      })
    );

    if (hasHypertension && program_data?.training) {
      const allExercises = [];
      if (Array.isArray(program_data.training.weeks)) {
        program_data.training.weeks.forEach(w => {
          (w.sessions || []).forEach(s => {
            (s.exercises || []).forEach(e => allExercises.push(e));
          });
        });
      }
      if (Array.isArray(program_data.training.sessions)) {
        program_data.training.sessions.forEach(s => {
          (s.exercises || []).forEach(e => allExercises.push(e));
        });
      }

      // The guideline list plus the short catalog code of the hack squat.
      const bannedList = [...CLINICAL_GUIDELINES.HYPERTENSION.CONTRAINDICATED_EXERCISES, "HACK_SQUAT"];

      const foundBanned = allExercises.filter(e => {
        const code = String(e.code || e.exercise_code || '');
        return bannedList.includes(code);
      });

      const foundLowRir = allExercises.filter(e => {
        const rir = e.rir ?? e.prescription?.target_rir;
        return rir !== undefined && rir !== null && Number(rir) < (CLINICAL_GUIDELINES?.HYPERTENSION?.MIN_RIR || 2);
      });

      if (foundBanned.length > 0 || foundLowRir.length > 0) {
        const details = [];
        if (foundBanned.length > 0) {
          const names = foundBanned.map(e => e.name_ar || e.name || e.code).slice(0, 3).join('، ');
          details.push(`تمارين محظورة ترفع الضغط الشرياني ومناورة فالسافا: (${names})`);
        }
        if (foundLowRir.length > 0) {
          details.push(`شدة تدريبية قصوى دون الحد الآمن (RIR < 2)`);
        }
        clinicalWarnings.push(`تنبيه سريري (ضغط الدم): تم رصد مخالفة لمعايير ACSM/AHA لمرضى الضغط: ${details.join(' مع ')}.`);
        if (typeof program_data === "object" && program_data !== null) {
          program_data.clinical_guardrails = {
            ...(program_data.clinical_guardrails || {}),
            hypertension_guard_active: true,
            coach_override_hypertension: true,
          };
        }
      }
    }

    // 3. Asthma & Respiratory Conditions Check (GINA Protocol)
    const hasAsthma = Boolean(
      userConditions.some(c => {
        const s = typeof c === 'string' ? c : (c?.conditionCode || c?.name || c?.area || '');
        return /asthma|ربو|تنفسي|respiratory/i.test(s);
      })
    );

    if (hasAsthma && program_data?.cardio) {
      const modality = String(program_data.cardio.modality || '');
      const zone = String(program_data.cardio.target_heart_rate_zone || '');
      const isHiit = /hiit|sprint|كثافة عالية/i.test(modality) || /hiit|zone 4/i.test(zone);

      if (isHiit) {
        clinicalWarnings.push(`تنبيه سريري (الربو): تم رصد كارديو عالي الشدة (HIIT / Zone 4) لمتدرب مصاب بالربو، مما يرفع خطر نوبات تضيق القصبات الهوائية الناجم عن الجهد (EIB) الممنوعة ببروتوكول GINA.`);
        if (typeof program_data === "object" && program_data !== null) {
          program_data.clinical_guardrails = {
            ...(program_data.clinical_guardrails || {}),
            coach_override_asthma: true,
          };
        }
      }
    }

    // 5. B23-14: hypertension/asthma cardio LOW-cap check (warn-only, Q7).
    // The cap lives in the v2 cardio guardrails (program_data.cardio_program
    // — the engine's cardio_program_v2). Raising the edited cardio to
    // MODERATE (Zone 3) while the cap is active and no coach clearance is
    // recorded is allowed but warned, with a flag — the same warn-only
    // pattern as checks #2/#3, NOT a 409. HIIT stays a hard block (the
    // HIIT guard above): this check never authorizes it, and a recorded
    // clearance silences the warning entirely.
    const capGuardrails = program_data?.cardio_program?.clinical_guardrails
      || program_data?.cardio_program_v2?.clinical_guardrails
      || null;
    const lowCapActive = capGuardrails?.htn_asthma_low_cap_active === true
      && !capGuardrails?.coach_intensity_clearance?.cleared_by;
    if (lowCapActive && program_data?.cardio) {
      const modality = String(program_data.cardio.modality || "");
      const zone = String(program_data.cardio.target_heart_rate_zone || "");
      const isHiit = /hiit|sprint|كثافة عالية/i.test(modality) || /hiit|zone 4/i.test(zone);
      const isModerate = /zone 3|zone3|معتدل|متوسط/i.test(zone) || /moderate|معتدل/i.test(modality);
      if (isModerate && !isHiit) {
        clinicalWarnings.push(`تنبيه سريري (سقف شدة الكارديو): تم رفع الكارديو إلى شدة معتدلة (Zone 3) رغم أن سقف الشدة المنخفض ما زال فعالاً لهذا المتدرب (ضغط/ربو/تدخين) ولم يُسجَّل تصريح كوتش برفع السقف. راجع التصريح قبل النشر.`);
        if (typeof program_data === "object" && program_data !== null) {
          program_data.clinical_guardrails = {
            ...(program_data.clinical_guardrails || {}),
            coach_override_cardio_intensity: true,
          };
        }
      }
    }

    // 4. Training-Nutrition Dynamic Coupling, Deficit Volume Shield & Volume Landmarks Audit
    if (typeof program_data === "object" && program_data !== null && program_data.training) {
      const activeSessions = (program_data.training.sessions && program_data.training.sessions.length > 0)
        ? program_data.training.sessions
        : (Array.isArray(program_data.training.weeks) && program_data.training.weeks.length > 0)
          ? (program_data.training.weeks[0]?.sessions || [])
          : [];

      if (activeSessions.length > 0) {
        const resolvedExperienceLevel = program_data.client?.experience_level || program_data.client_profile?.experience_level || program_data.training?.experience_level || program_data.training_program?.experience_level || program_data.training_program?.experience || user.experience_level || "INTERMEDIATE";
        const volumeAudit = auditWeeklyMuscleVolume(activeSessions, resolvedExperienceLevel);
        const sessionDemand = calculateSessionDemand(activeSessions[0]?.exercises || []);

        const targetCalories = Number(program_data.nutrition?.targets?.calories || program_data.nutrition?.energy_target || 2000);
        const clientTdee = Number(user.tdee || program_data.client?.tdee || targetCalories);
        // B26-A (P1): no invented 80 kg. An unknown weight skips the
        // protein-sparing check instead of scoring a stranger's body.
        const rawWeight = Number(user.weight || user.weight_kg || program_data.client?.weight_kg || program_data.client_profile?.weight_kg);
        const clientWeight = Number.isFinite(rawWeight) && rawWeight > 20 && rawWeight <= 350 ? rawWeight : null;
        const currentProtein = Number(program_data.nutrition?.targets?.protein || 150);

        const deficitShield = auditDeficitVolumeShield({
          sessions: activeSessions,
          targetCalories,
          tdee: clientTdee,
          experienceLevel: resolvedExperienceLevel
        });

        const proteinSparing = evaluateProteinSparingRequirement({
          targetCalories,
          tdee: clientTdee,
          experienceLevel: resolvedExperienceLevel,
          clientWeightKg: clientWeight,
          currentProteinG: currentProtein,
        });

        program_data._training_coupling = {
          session_demand: sessionDemand,
          volume_audit: volumeAudit,
          deficit_volume_shield: deficitShield,
          protein_sparing: proteinSparing,
          last_synced_at: new Date().toISOString()
        };

        if (volumeAudit.has_mrv_exceeded) {
          const mrvWarnings = volumeAudit.warnings.filter(w => w.includes('يتجاوز الحد الأقصى'));
          if (mrvWarnings.length > 0) {
            clinicalWarnings.push(`تنبيه حجم تدريبي: ${mrvWarnings.join(' و ')}`);
          }
        }

        if (deficitShield.requires_volume_consolidation && deficitShield.warnings.length > 0) {
          clinicalWarnings.push(deficitShield.warnings[0]);
        }

        if (proteinSparing.is_deficient) {
          clinicalWarnings.push(proteinSparing.message_ar);
        }
      }
    }

    let clinicalWarning = null;
    if (clinicalWarnings.length > 0) {
      clinicalWarning = clinicalWarnings.join(' — ');
      if (typeof program_data === "object" && program_data !== null) {
        program_data.clinical_guardrails = {
          ...(program_data.clinical_guardrails || {}),
          coach_override_warning: clinicalWarning,
          coach_override_warnings: clinicalWarnings,
          coach_override_at: new Date().toISOString(),
        };
      }
    }

    // B37-4: the coach's manual cardio session count from the editor
    // (flat cardio.weekly_sessions, zero included) syncs into the
    // official plan — prescription, weekly schedule and strategy — so
    // the client app and the client-list summary agree with the editor.
    // An untouched count leaves the engine's own schedule alone, and the
    // step target is never touched. This is the ONLY upgrade path from
    // steps-only to formal sessions: the coach's manual decision.
    if (program_data && typeof program_data === "object") {
      syncCoachCardioSessionsIntoProgram(program_data);
    }

    // P0-A6: snapshot the stored targets before any overwrite, for the
    // macro-change audit below (a newly created program has no previous
    // targets, so it logs nothing).
    let previousMacros = null;
    let program = await Program.findOne({
      where: { user_id: user.id },
      order: [["id", "DESC"]]
    });
    const acknowledgeHeldSlots = req.body.acknowledge_held_slots === true;

    if (!program) {
      // Pre-launch item 1: an editor save's gram/set edits live on the
      // flat views; sync them into the canonical objects the reload
      // reads (see syncCoachEditorEditsIntoProgram). A master-object
      // save (macro calculator) is never rewritten from its flat copy.
      if (!master_program && program_data && typeof program_data === "object") {
        syncCoachEditorEditsIntoProgram(program_data);
        refreshStoredCulinaryPreflight(program_data);
      }
      if (program_data && typeof program_data === "object") {
        program_data = reconcilePlanConsistencyOnSave(program_data);
      }
      const newData = syncProgramDataNutritionTargets(program_data || {}, null, Boolean(master_program && !rawProgramData));
      if (shouldPublish) {
        const refusal = await refusePlanDelivery(user.id, newData, { publish: true, acknowledgeHeldSlots });
        if (refusal) return res.status(refusal.status).json(refusal.body);
      }
      // Gap #7: the create goes through the shared save helper, so a
      // published first draft archives any ACTIVE program beside it.
      program = await createProgramRow(
        user.id,
        shouldPublish ? startCycleOnPublish(newData) : newData,
        shouldPublish ? "ACTIVE" : "DRAFT"
      );
    } else {
      previousMacros = program.program_data ? readProgramMacroTargets(program.program_data) : null;
      if (program_data) {
        // The coach's fasting toggle lives in program_data but is not part of the editor's plan object.
        const previousOverride = program.program_data?.fasting_override;
        if (previousOverride && typeof program_data === "object" && program_data.fasting_override === undefined) {
          program_data.fasting_override = previousOverride;
        }
        const previousCoachNotes = program.program_data?.coach_notes;
        if (previousCoachNotes !== undefined && typeof program_data === "object" && program_data.coach_notes === undefined) {
          program_data.coach_notes = previousCoachNotes;
        }
        // B26-A (P5-C9): carry the stored culinary meals forward when the
        // editor's save has none (see preserveCulinaryMealsOnSave).
        if (typeof program_data === "object") {
          preserveCulinaryMealsOnSave(program_data, program.program_data);
        }
        // Pre-launch item 1: sync the editor's gram/set edits (flat
        // views only) into the canonical culinary meals / training
        // weeks the reload reads, or they vanish behind the success
        // message. Runs after the carry-forward so edits land on the
        // carried plate too. A master-object save (macro calculator)
        // is never rewritten from its possibly stale flat copy.
        if (!master_program && typeof program_data === "object") {
          syncCoachEditorEditsIntoProgram(program_data);
          refreshStoredCulinaryPreflight(program_data);
        }
        if (typeof program_data === "object") {
          program_data = reconcilePlanConsistencyOnSave(program_data);
        }
        syncProgramDataNutritionTargets(program_data, program.program_data, Boolean(master_program && !rawProgramData));
        program.program_data = program_data;
        if (typeof program.changed === "function") {
          program.changed("program_data", true);
        }
      }
      // A save that the client will see (a publish, or a change to the live plan) passes the same
      // checks as the client's own read, before anything is written.
      const wasLive = program.status === "ACTIVE";
      if (shouldPublish || (wasLive && program_data)) {
        const refusal = await refusePlanDelivery(user.id, program.program_data, { publish: shouldPublish, acknowledgeHeldSlots });
        if (refusal) return res.status(refusal.status).json(refusal.body);
      }
      // The client's day caches follow the version, so a change to the live plan moves it too.
      if (!shouldPublish && wasLive && (program_data || coach_notes !== undefined)) {
        program.version = (Number(program.version) || 1) + 1;
      }
      if (shouldPublish) {
        // A draft going live starts its cycle today; re-publishing a live plan keeps its dates.
        if (program.status !== "ACTIVE") {
          program.program_data = startCycleOnPublish(program.program_data);
          program.changed("program_data", true);
        }
        program.status = "ACTIVE";
        program.version = (Number(program.version) || 1) + 1;
      }
      await program.save();

      // Gap #11: publishing this row must not leave another ACTIVE program
      // beside it (the usual case is a prepared draft going live while the
      // previous cycle is still ACTIVE). Re-publishing an already live plan
      // archives nothing of its own — only other rows are archived.
      // The create branch above already archives through createProgramRow;
      // this call guards the existing-row republish path (status flip).
      if (shouldPublish) {
        await archiveSupersededActivePrograms(user.id, program.id);
      }
    }

    // P0-A6: audit a manual macro change (editor and macro calculator
    // saves both flow through this path) with coach identity, client,
    // old/new values, and time. Unchanged targets log nothing.
    if (program_data && previousMacros) {
      const newMacros = readProgramMacroTargets(program.program_data);
      const macroChanged = ["calories", "protein", "carbs", "fats"].some((k) => previousMacros[k] !== newMacros[k]);
      if (macroChanged) {
        recordAuditEvent({
          event: "COACH_MACRO_OVERRIDE",
          req,
          status: "SUCCESS",
          userId: req.user?.id || "COACH",
          userRole: req.user?.role || "COACH",
          details: {
            source: "program_editor",
            target_user_id: user.id,
            program_id: program.id,
            previous_macros: previousMacros,
            new_macros: newMacros,
          },
        });
      }
    }

    if (coach_notes !== undefined) {
      if (typeof program.program_data === "object" && program.program_data !== null) {
        program.program_data.coach_notes = coach_notes;
        if (typeof program.changed === "function") {
          program.changed("program_data", true);
        }
        await program.save();
      }
    }

    if (shouldPublish) {
      user.plan_approval_status = "APPROVED";
      await user.save();

      await IntakeSubmission.update(
        { status: "APPROVED", coach_notes: coach_notes || "تم اعتماد الخطة ونشرها" },
        // A reopened form the client is still filling stays a draft, never "approved".
        { where: { user_id: user.id, status: hasReopenTag(user.notes) ? ["PENDING_COACH_REVIEW", "DRAFT_GENERATED"] : ["PENDING_COACH_REVIEW", "DRAFT_GENERATED", "IN_PROGRESS"] } }
      );

      // P1-B12: program approvals leave a permanent audit trail.
      recordAuditEvent({
        event: 'PROGRAM_APPROVED',
        req,
        status: 'SUCCESS',
        details: {
          target_user_id: user.id,
          program_id: program.id,
          source: "program_editor"
        }
      });

      notifyClientOfPublishedPlan(user.client_code);
    }

    return res.status(200).json({
      message: shouldPublish 
        ? "تم اعتماد ونشر خطة المتدرب بنجاح وتفعيلها في التطبيق"
        : "تم تحديث وحفظ مسودة خطة المتدرب بنجاح في MariaDB",
      user,
      program_id: program.id,
      master_program: program.program_data,
      clinical_warning: clinicalWarning
    });
  } catch (err) {
    console.error("updateCustomProgram error:", err);
    return res.status(500).json({ error: "فشل تحديث الخطة", details: err.message });
  }
};

// H1 (CB7): the dedicated step-target control. The only route to a step
// target used to be saving a whole edited program_data through
// update-custom, and every regeneration wiped it. This endpoint writes
// one number — the daily step target — into the stored program and into
// adaptation_state.coach_step_target, so later adaptations and
// regenerations keep it. Coach-only, validated (1000–30000), audited,
// and it touches nothing else in the program.
export const setStepTarget = async (req, res) => {
  try {
    const requester = req.user ? await User.findByPk(req.user.id) : null;
    if (!requester || !["COACH", "ADMIN"].includes(requester.role)) {
      return res.status(403).json({ error: "تحديد هدف الخطوات متاح للكوتش فقط" });
    }
    const { user_id, client_code, daily_step_target } = req.body || {};
    const stepTarget = validateStepTarget(daily_step_target);
    if (stepTarget === null) {
      return res.status(400).json({
        code: "INVALID_STEP_TARGET",
        error: "هدف الخطوات اليومي لازم يكون رقم صحيح بين 1000 و 30000 خطوة.",
      });
    }
    const lookup = user_id || client_code;
    if (!lookup) {
      return res.status(400).json({ error: "user_id or client_code is required" });
    }
    let user = await User.findOne({ where: { client_code: lookup } });
    if (!user && !isNaN(lookup)) user = await User.findByPk(parseInt(lookup, 10));
    if (!user) user = await User.findOne({ where: { phone_number: lookup } });
    if (!user) return res.status(404).json({ error: "User not found" });

    const program = await Program.findOne({ where: { user_id: user.id }, order: [["id", "DESC"]] });
    if (!program || !program.program_data) {
      return res.status(404).json({ error: "لا توجد خطة حالية لهذا المتدرب" });
    }
    const programData = typeof program.program_data === "string"
      ? JSON.parse(program.program_data)
      : JSON.parse(JSON.stringify(program.program_data));
    const previousStepTarget = Number(
      programData.cardio_program?.prescription?.daily_step_target ?? NaN,
    );
    if (!programData.cardio_program) programData.cardio_program = {};
    if (!programData.cardio_program.prescription) programData.cardio_program.prescription = {};
    programData.cardio_program.prescription.daily_step_target = stepTarget;
    const state = readAdaptationState(programData);
    programData.adaptation_state = { ...state, coach_step_target: stepTarget };
    await program.update({
      program_data: programData,
      version: (Number(program.version) || 1) + 1,
    });
    recordAuditEvent({
      event: "COACH_STEP_TARGET_SET",
      req,
      status: "SUCCESS",
      userId: req.user?.id || "COACH",
      userRole: req.user?.role || "COACH",
      details: {
        source: "step_target_control",
        target_user_id: user.id,
        program_id: program.id,
        previous_daily_step_target: Number.isFinite(previousStepTarget) ? previousStepTarget : null,
        daily_step_target: stepTarget,
      },
    });
    return res.status(200).json({
      message: `تم تحديد هدف الخطوات اليومي (${stepTarget} خطوة) وحفظه في الخطة؛ هيستمر مع المتابعات والتجديدات الجاية.`,
      program_id: program.id,
      daily_step_target: stepTarget,
      previous_daily_step_target: Number.isFinite(previousStepTarget) ? previousStepTarget : null,
    });
  } catch (err) {
    console.error("setStepTarget error:", err);
    return res.status(500).json({ error: "فشل تحديد هدف الخطوات", details: err.message });
  }
};

export const getExercisesCatalog = async (req, res) => {
  try {
    const exercises = Object.entries(MASTER_EXERCISE_DICTIONARY).map(([code, info]) => ({
      code,
      name_en: info.name_en || info.en || code,
      name_ar: info.name_ar || info.ar || code,
      muscle: info.muscle || "GENERAL"
    }));
    return res.status(200).json({ exercises });
  } catch (err) {
    console.error("getExercisesCatalog error:", err);
    return res.status(500).json({ error: "فشل تحميل كتالوج التمارين" });
  }
};

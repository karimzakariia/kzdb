/**
 * Building the client's next training cycle from the one they just finished.
 *
 * The plan stays the same plan: same split, same exercises, same order. A client who trained the
 * same lifts for six weeks knows them, and the only way to keep adding load is to keep measuring the
 * same movement. What carries over is the number that matters: the weight each exercise actually
 * finished at, taken from the client's own logs (the progression engine already resolves the right
 * starting load after a deload, including the lighter restart for a lift that stalled).
 *
 * What this deliberately does NOT do is swap an exercise for a client who reported pain in it.
 * Replacing a movement for a painful joint is a clinical decision, so the exercise is flagged and
 * the cycle waits for the coach instead of quietly changing the plan.
 */

import { resolveCardioStepsReview } from "./cardioStepsReview.js";
import { severePainJoints, painReviewExercises } from "../../training-engine-v2/progression/index.js";
import { findProgressionEntry } from "../../execution-engines/joint-safety.js";

// A severe-pain joint travels in the flagged list as "JOINT:<AREA>" next to the exercise codes.
const JOINT_MARKER = "JOINT:";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The weeks of a plan, whichever of the two shapes the training block uses. */
function readWeeks(programData = {}) {
  const training = programData.training_program || programData.training || {};
  return Array.isArray(training.weeks) ? training.weeks : [];
}

function writeWeeks(programData, weeks) {
  if (programData.training_program) programData.training_program = { ...programData.training_program, weeks };
  else if (programData.training) programData.training = { ...programData.training, weeks };
  return programData;
}

/**
 * @param {object} args
 * @param {object} args.program        the Program row the client just finished
 * @param {object} args.progression    loadProgressionState(user.id) for that client
 * @param {string[]} [args.flagged_exercises]  exercise codes the client reported joint pain in
 * @param {Date} [args.now]
 * @returns {{program_data: object, summary: object}}
 */
export function buildNextCycle({ program, progression = {}, flagged_exercises = [], now = new Date() }) {
  const previous = program?.program_data || {};
  const programData = JSON.parse(JSON.stringify(previous));
  // H1 (CB4/CB7): the deep clone above already carries adaptation_state
  // (diet-break state, preserved calorie offset, coach step target) and
  // the step target into the next cycle. Re-assert it explicitly: a
  // future change to the clone must never silently drop the history
  // that keeps the next cycle from restarting at formula targets.
  if (previous.adaptation_state && !programData.adaptation_state) {
    programData.adaptation_state = JSON.parse(JSON.stringify(previous.adaptation_state));
  }
  const states = progression.exercises || {};
  const stalled = new Set([...(progression.stalled_exercises || []), ...(progression.dropping_exercises || [])]);
  const markers = flagged_exercises.map((code) => String(code).toUpperCase());
  const painJointList = markers.filter((m) => m.startsWith(JOINT_MARKER)).map((m) => m.slice(JOINT_MARKER.length));
  const flagged = new Set(markers.filter((m) => !m.startsWith(JOINT_MARKER)));
  const planCodes = readWeeks(programData)
    .flatMap((week) => week.sessions || [])
    .flatMap((session) => session.exercises || [])
    .map((exercise) => exercise.exercise_code || exercise.code);
  for (const code of painReviewExercises({ codes: planCodes, joints: painJointList, exercises: states })) flagged.add(code);

  const carried = [];
  const lighter = [];
  const needsReview = [];

  const weeks = readWeeks(programData).map((week) => ({
    ...week,
    sessions: (week.sessions || []).map((session) => ({
      ...session,
      exercises: (session.exercises || []).map((exercise) => {
        const code = String(exercise.exercise_code || exercise.code || "").toUpperCase();
        const target = findProgressionEntry(states, code)?.target;
        const next = { ...exercise };

        if (target?.weight_kg) {
          next.start_weight_kg = target.weight_kg;
          next.start_weight_rule = target.rule || target.decision || null;
          next.start_weight_directive_ar = target.directive_ar || null;
          carried.push(code);
          if (stalled.has(code)) lighter.push(code);
        }

        if (flagged.has(code)) {
          // Kept in the plan, marked for the coach: swapping a movement for a painful joint is theirs to decide.
          next.needs_coach_review = true;
          next.coach_review_reason_ar = "المتدرب سجّل ألماً في هذا التمرين؛ راجع استبداله ببديل آمن قبل اعتماد الدورة.";
          needsReview.push(code);
        }

        return next;
      }),
    })),
  }));

  writeWeeks(programData, weeks);

  // A deload recommended in the last cycle ended with it; the new cycle starts with its own loading weeks.
  for (const key of ["training_program", "training"]) {
    if (programData[key] && typeof programData[key] === "object") {
      programData[key].is_deload = false;
      delete programData[key].deload_note;
    }
  }

  const previousCycle = Number(previous.cycle_number) > 0 ? Number(previous.cycle_number) : 1;
  programData.cycle_number = previousCycle + 1;
  programData.cycle_started_at = new Date(now.getTime()).toISOString();
  programData.previous_cycle = {
    cycle_number: previousCycle,
    ended_on: new Date(now.getTime() - DAY_MS).toISOString().slice(0, 10),
  };

  // B37-4: a steps-only client starts the new cycle still steps-only —
  // the upgrade to formal sessions is the coach's manual decision, never
  // automatic. The new cycle stamps the «راجع ترقية الكارديو» flag on
  // the plan (client list + editor read it) and into the summary message.
  // A client who already has sessions gets no flag.
  const cardioStepsReview = resolveCardioStepsReview({ programData, isNewCycle: true });
  if (cardioStepsReview) {
    programData.cardio_steps_review = {
      ...cardioStepsReview,
      flagged_at: new Date(now.getTime()).toISOString(),
    };
  } else if (programData.cardio_steps_review?.due === true) {
    delete programData.cardio_steps_review;
  }

  const baseMessage = needsReview.length > 0
    ? `تم تجهيز الدورة ${programData.cycle_number} بنفس التمارين وأوزان المتدرب الفعلية، مع ${needsReview.length} تمرين يحتاج مراجعتك بسبب ألم مسجّل.`
    : `تم تجهيز الدورة ${programData.cycle_number} بنفس التمارين، والأوزان محمولة من سجلات المتدرب الفعلية.`;

  return {
    program_data: programData,
    summary: {
      cycle_number: programData.cycle_number,
      weeks: weeks.length,
      exercises_carried: [...new Set(carried)],
      exercises_starting_lighter: [...new Set(lighter)],
      exercises_needing_coach_review: [...new Set(needsReview)],
      severe_pain_joints: painJointList,
      cardio_steps_review: cardioStepsReview,
      message_ar: cardioStepsReview
        ? `${baseMessage} ${cardioStepsReview.message_ar}`
        : baseMessage,
    },
  };
}

/**
 * Exercise codes the client reported joint pain in, from the analysis stored on their check-ins,
 * plus "JOINT:<AREA>" for every joint at 7/10 or more in their latest pain report.
 */
export function resolvePainFlaggedExercises(checkins = []) {
  const codes = new Set();
  for (const checkin of checkins) {
    const analysis = checkin?.analysis_output;
    const parsed = typeof analysis === "string" ? JSON.parse(analysis) : analysis;
    const recommendation = parsed?.deload_recommendation;
    if (recommendation?.reason !== "JOINT_PAIN") continue;
    for (const code of recommendation.affected_exercises || []) codes.add(String(code).toUpperCase());
  }
  return [...codes, ...severePainJoints(checkins).map((joint) => JOINT_MARKER + joint)];
}

const AUTO_PUBLISH_MAX_CHECKIN_AGE_DAYS = 21;

/**
 * Whether the prepared cycle may go straight to the client, or has to wait for the coach.
 *
 * The system is meant to carry a client through a long subscription without the coach remembering
 * anything. It is not meant to decide for a client whose file says a doctor should look, who is in
 * pain, who stopped reporting, or whose training is under an active clinical lockout: in those
 * cases the plan is ready and waiting, and the coach is told exactly why.
 *
 * clinical_lockout is the result of getActiveClinicalLockout for the client. Callers MUST pass
 * it: omitting it means the lockout was not checked. A locked result blocks publishing even when
 * the lookup itself failed (getActiveClinicalLockout returns locked:true on error), because an
 * unchecked lockout must wait for the coach, never publish.
 *
 * blocked is the B23-09 publish-gate result for the client (resolvePublishMedicalReview):
 * a BLOCKED intake decision (a missing guardian consent, an unknown pregnancy status, an
 * unconfirmed safety screening) never auto-publishes — the next cycle is saved as a draft
 * with the reason stated, and the coach completes the intake first.
 */
export function evaluateAutoPublish({
  summary = {},
  medical_review_required = false,
  last_checkin_at = null,
  deload_active = false,
  subscription_active = true,
  clinical_lockout = null,
  blocked = false,
  delivery_reasons_ar = [],
  now = new Date(),
} = {}) {
  const reasons = [...delivery_reasons_ar];

  if (blocked) {
    reasons.push("الاستمارة مرفوضة ويجب استكمالها أولاً، فلا تُنشر دورة جديدة.");
  }
  if (clinical_lockout === true || clinical_lockout?.locked === true) {
    const directive = clinical_lockout.directive_ar || "إيقاف النشاط التدريبي فوراً والرجوع للطبيب المعالج.";
    const week = clinical_lockout.week_number ? ` (متابعة الأسبوع ${clinical_lockout.week_number})` : "";
    reasons.push(`قفل سريري نشط${week}: ${directive}`);
  }
  if (medical_review_required) {
    reasons.push("ملف المتدرب يستوجب مراجعة طبية، فالنشر التلقائي موقوف لحالته.");
  }
  if ((summary.exercises_needing_coach_review || []).length > 0) {
    reasons.push(`${summary.exercises_needing_coach_review.length} تمرين مسجّل عليه ألم ويحتاج قرارك قبل النشر.`);
  }
  if ((summary.severe_pain_joints || []).length > 0) {
    reasons.push("المتدرب سجّل ألم مفصلي 7/10 أو أكثر في آخر متابعة، فالدورة تنتظر قرارك في البدائل.");
  }
  if (deload_active) {
    reasons.push("المتدرب في أسبوع استشفاء لم ينتهِ بعد.");
  }
  if (!subscription_active) {
    reasons.push("اشتراك المتدرب غير سارٍ، فلا تُنشر له دورة جديدة.");
  }
  if (!last_checkin_at) {
    reasons.push("لا توجد متابعة أسبوعية مسجّلة، فحالة المتدرب الحالية غير معروفة.");
  } else {
    const ageDays = Math.floor((now.getTime() - new Date(last_checkin_at).getTime()) / DAY_MS);
    if (ageDays > AUTO_PUBLISH_MAX_CHECKIN_AGE_DAYS) {
      reasons.push(`آخر متابعة للمتدرب منذ ${ageDays} يوماً، وحالته الحالية غير معروفة.`);
    }
  }

  return {
    allowed: reasons.length === 0,
    reasons_ar: reasons,
    message_ar: reasons.length === 0
      ? "الدورة الجديدة نُشرت للمتدرب تلقائياً."
      : "الدورة الجديدة جاهزة كمسودة وتنتظر قرارك.",
  };
}

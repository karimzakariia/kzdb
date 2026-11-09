// B23-26 — rest-day field in the plan.
// The weekly schedule and the mesocycle program both carry a top-level
// `rest_days`: the complement of the scheduled training days (FIXED_DAYS),
// null when the pattern is unknown (SESSION_SEQUENCE, WITHHELD). A cardio
// day is still a rest day: the field means "no resistance session".
// The preflight fails closed when rest_days disagrees with the sessions.
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";

import {
  DayOfWeek,
  ScheduleMode,
} from "../src/intake-decision-engine/index.js";
import { TrainingPlanStatus } from "../src/training-plan-specification/index.js";
import { ExerciseSlotSelectionStatus } from "../src/exercise-selection/index.js";
import { ExercisePrescriptionUnit } from "../src/exercise-catalog/index.js";
import {
  buildWeeklyTrainingSchedule,
  ScheduleReasonCode,
  WEEKLY_TRAINING_SCHEDULE_VERSION,
  WeeklySportLoad,
} from "../src/weekly-training-schedule/index.js";
import {
  evaluateTrainingPlanPreflight,
} from "../src/training-plan-preflight/index.js";
import { buildTrainingMesoCycle } from "../src/training-engine-v2/index.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { buildAdaptedPlan } from "../src/adaptation-engine/index.js";
import { evaluateCheckin } from "../src/checkin-engine/index.js";
import {
  completeIntake,
  ASSESSMENT_CONTEXT,
} from "./fixtures/complete-intake.js";
import {
  resolveSessionDayInfo,
} from "../frontend/src/pages/ClientInteractiveApp/utils/sessionDayInfo.js";

const ALL_DAYS = [
  DayOfWeek.MONDAY,
  DayOfWeek.TUESDAY,
  DayOfWeek.WEDNESDAY,
  DayOfWeek.THURSDAY,
  DayOfWeek.FRIDAY,
  DayOfWeek.SATURDAY,
  DayOfWeek.SUNDAY,
];

const evaluationContext = Object.freeze({
  system_time: new Date(ASSESSMENT_CONTEXT.assessmentDate).toISOString(),
  assessmentDate: ASSESSMENT_CONTEXT.assessmentDate,
});

const nutritionFoodCatalog = JSON.parse(
  fs.readFileSync(new URL("../data/catalogs/core-global-food-batch-v1.json", import.meta.url), "utf8"),
);

function buildBaseProgram() {
  return buildMasterEngineV2({
    intake: completeIntake(),
    evaluationContext,
    nutritionFoodCatalog,
  });
}

function makeDraft(sessionCount, mode = ScheduleMode.FIXED_DAYS, status = TrainingPlanStatus.READY) {
  return {
    draft_version: "training-draft-v1",
    pipeline_versions: {
      plan_spec: "training-plan-spec-v1",
      session_blueprint: "training-session-blueprint-v1",
      exercise_selection: "exercise-selection-v1",
      training_prescription: "training-prescription-v1",
    },
    prescription_version: "training-prescription-v1",
    status,
    recommended_days: sessionCount,
    split_code: "FULL_BODY",
    schedule_mode: mode,
    intro_week_required: false,
    volume_start: "NORMAL",
    sessions: Array.from({ length: sessionCount }, (_, i) => ({
      sequence: i + 1,
      session_code: `FULL_BODY_${String.fromCharCode(65 + i)}`,
      focus: "FULL_BODY",
      exercises: [],
    })),
    constraints: [],
    reasons: [],
  };
}

function assertRestComplement(schedule, sessionCount) {
  const scheduled = schedule.sessions.map((s) => s.scheduled_day);
  const rest = schedule.rest_days;
  assert.ok(Array.isArray(rest), "rest_days must be an array for a FIXED_DAYS plan");
  assert.equal(rest.length, 7 - sessionCount, `rest_days.length must be 7 - ${sessionCount}`);
  assert.deepEqual(
    [...new Set([...scheduled, ...rest])].sort(),
    [...ALL_DAYS].sort(),
    "rest_days ∪ scheduled_day must be all 7 days",
  );
  assert.equal(
    scheduled.filter((d) => rest.includes(d)).length,
    0,
    "rest_days and scheduled_day must be disjoint",
  );
  // Monday-first order, the canonical order the builder emits.
  assert.deepEqual(
    rest,
    ALL_DAYS.filter((d) => !scheduled.includes(d)),
    "rest_days must be the complement in Monday-first order",
  );
}

test("B23-26: 3-day FIXED_DAYS schedule carries the 4 complement days as rest_days", () => {
  const schedule = buildWeeklyTrainingSchedule(makeDraft(3));
  assert.deepEqual(
    schedule.sessions.map((s) => s.scheduled_day),
    [DayOfWeek.MONDAY, DayOfWeek.WEDNESDAY, DayOfWeek.FRIDAY],
    "3-day plan trains Mon/Wed/Fri",
  );
  assert.deepEqual(
    schedule.rest_days,
    [DayOfWeek.TUESDAY, DayOfWeek.THURSDAY, DayOfWeek.SATURDAY, DayOfWeek.SUNDAY],
    "rest_days is the complement: Tue/Thu/Sat/Sun",
  );
});

test("B23-26: rest_days ∪ scheduled_day = all 7 days, disjoint, length 7 − n, for 2/3/4/5/6-day plans", () => {
  for (const n of [2, 3, 4, 5, 6]) {
    assertRestComplement(buildWeeklyTrainingSchedule(makeDraft(n)), n);
  }
});

test("B23-26: SESSION_SEQUENCE schedule carries rest_days null (not applicable, not an empty array)", () => {
  const schedule = buildWeeklyTrainingSchedule(makeDraft(3, ScheduleMode.SESSION_SEQUENCE));
  assert.equal(schedule.rest_days, null, "sequence mode has no weekday pattern, so rest days are unknown");
  assert.ok(schedule.sessions.every((s) => s.scheduled_day === null));
});

test("B23-26: WITHHELD schedule carries rest_days null (no decided weekly pattern)", () => {
  const schedule = buildWeeklyTrainingSchedule(makeDraft(0, ScheduleMode.FIXED_DAYS, TrainingPlanStatus.WITHHELD));
  assert.equal(schedule.rest_days, null, "a held plan has no decided weekly pattern");
  assert.deepEqual(schedule.sessions, []);
});

// --- Preflight gate (hand-built schedules, same shape as training-plan-preflight.test.js) ---

function validPrescription(overrides = {}) {
  return {
    sets: 3,
    unit: ExercisePrescriptionUnit.REPS,
    target_min: 8,
    target_max: 12,
    rest_seconds: 90,
    ...overrides,
  };
}

function selectedExercise(order, overrides = {}) {
  return {
    order,
    slot_code: "HORIZONTAL_PUSH",
    selection_status: ExerciseSlotSelectionStatus.SELECTED,
    exercise_code: "PUSH_UP",
    name_en: "Push Up",
    reason_code: "SELECTED_BODYWEIGHT_FALLBACK",
    source_constraint_codes: [],
    prescription: validPrescription(),
    ...overrides,
  };
}

function fixedSession(sequence, scheduledDay, overrides = {}) {
  return {
    sequence,
    session_code: sequence === 1 ? "FULL_BODY_A" : "FULL_BODY_B",
    focus: "FULL_BODY",
    exercises: [selectedExercise(1)],
    scheduled_day: scheduledDay,
    sport_load: WeeklySportLoad.NONE,
    schedule_reason_code: ScheduleReasonCode.SELECTED_FIXED_TRAINING_DAY,
    ...overrides,
  };
}

function sequenceSession(sequence, overrides = {}) {
  return {
    sequence,
    session_code: sequence === 1 ? "FULL_BODY_A" : "FULL_BODY_B",
    focus: "FULL_BODY",
    exercises: [selectedExercise(1)],
    scheduled_day: null,
    sport_load: WeeklySportLoad.NONE,
    schedule_reason_code: ScheduleReasonCode.SESSION_SEQUENCE_REQUIRED,
    ...overrides,
  };
}

function makeSchedule(overrides = {}) {
  return {
    schedule_version: WEEKLY_TRAINING_SCHEDULE_VERSION,
    draft_version: "training-draft-v1",
    pipeline_versions: {
      plan_spec: "training-plan-spec-v1",
      session_blueprint: "training-session-blueprint-v1",
      exercise_selection: "exercise-selection-v1",
      training_prescription: "training-prescription-v1",
    },
    prescription_version: "training-prescription-v1",
    status: TrainingPlanStatus.READY,
    recommended_days: 2,
    split_code: "FULL_BODY",
    schedule_mode: ScheduleMode.FIXED_DAYS,
    intro_week_required: false,
    volume_start: "NORMAL",
    schedule_review_required: false,
    schedule_reasons: [],
    sessions: [
      fixedSession(1, DayOfWeek.MONDAY),
      fixedSession(2, DayOfWeek.THURSDAY),
    ],
    constraints: [],
    reasons: [],
    rest_days: [
      DayOfWeek.TUESDAY,
      DayOfWeek.WEDNESDAY,
      DayOfWeek.FRIDAY,
      DayOfWeek.SATURDAY,
      DayOfWeek.SUNDAY,
    ],
    ...overrides,
  };
}

test("B23-26: preflight passes a correct rest_days and fails closed on a wrong, missing, or mistyped one", () => {
  assert.doesNotThrow(
    () => evaluateTrainingPlanPreflight(makeSchedule()),
    "the correct complement must pass the gate",
  );

  assert.throws(
    () => evaluateTrainingPlanPreflight(makeSchedule({
      rest_days: [DayOfWeek.TUESDAY, DayOfWeek.WEDNESDAY, DayOfWeek.FRIDAY, DayOfWeek.SATURDAY],
    })),
    TypeError,
    "a rest_days that drops a day must fail the gate",
  );
  assert.throws(
    () => evaluateTrainingPlanPreflight(makeSchedule({
      rest_days: [DayOfWeek.TUESDAY, DayOfWeek.WEDNESDAY, DayOfWeek.FRIDAY, DayOfWeek.SATURDAY, DayOfWeek.SUNDAY, DayOfWeek.MONDAY],
    })),
    TypeError,
    "a rest_days that claims a training day must fail the gate",
  );
  const { rest_days: _dropped, ...withoutRestDays } = makeSchedule();
  assert.throws(
    () => evaluateTrainingPlanPreflight(withoutRestDays),
    TypeError,
    "a schedule with no rest_days field at all must fail the gate (old data never slips through)",
  );
  assert.throws(
    () => evaluateTrainingPlanPreflight(makeSchedule({ rest_days: "TUESDAY" })),
    TypeError,
    "a non-array rest_days must fail the gate",
  );

  // SESSION_SEQUENCE and WITHHELD both require null.
  assert.doesNotThrow(
    () => evaluateTrainingPlanPreflight(makeSchedule({
      schedule_mode: ScheduleMode.SESSION_SEQUENCE,
      sessions: [sequenceSession(1), sequenceSession(2)],
      rest_days: null,
    })),
    "sequence mode with rest_days null must pass",
  );
  assert.throws(
    () => evaluateTrainingPlanPreflight(makeSchedule({
      schedule_mode: ScheduleMode.SESSION_SEQUENCE,
      sessions: [sequenceSession(1), sequenceSession(2)],
      rest_days: [DayOfWeek.TUESDAY],
    })),
    TypeError,
    "sequence mode with a non-null rest_days must fail the gate",
  );
  assert.doesNotThrow(
    () => evaluateTrainingPlanPreflight(makeSchedule({
      status: TrainingPlanStatus.WITHHELD,
      recommended_days: 0,
      sessions: [],
      rest_days: null,
    })),
    "withheld plan with rest_days null must pass",
  );
  assert.throws(
    () => evaluateTrainingPlanPreflight(makeSchedule({
      status: TrainingPlanStatus.WITHHELD,
      recommended_days: 0,
      sessions: [],
      rest_days: [],
    })),
    TypeError,
    "withheld plan with an empty-array rest_days must fail the gate (null is the honest value)",
  );
});

// --- Engine level: mesocycle, master engine, adaptation ---

test("B23-26: mesocycle carries rest_days from the weekly schedule; withheld mesocycle carries null", () => {
  const baseProgram = buildBaseProgram();
  const mesocycle = buildTrainingMesoCycle(baseProgram.intake_decision, {
    rawIntake: completeIntake(),
  });
  const week1Days = mesocycle.weeks[0].sessions.map((s) => s.scheduled_day);
  assert.ok(Array.isArray(mesocycle.rest_days), "served mesocycle must carry rest_days");
  assert.deepEqual(
    [...new Set([...week1Days, ...mesocycle.rest_days])].sort(),
    [...ALL_DAYS].sort(),
    "mesocycle rest_days ∪ week-1 scheduled_day = all 7 days",
  );
  assert.equal(mesocycle.rest_days.length, 7 - week1Days.length);

  // BLOCKED is the intake plan_status that withholds the training plan
  // ("WITHHELD" is a training-plan status, never an intake decision one).
  const withheld = buildTrainingMesoCycle(
    { ...baseProgram.intake_decision, plan_status: "BLOCKED" },
    { rawIntake: completeIntake() },
  );
  assert.equal(withheld.rest_days, null, "withheld mesocycle has no decided weekly pattern");
  assert.equal(withheld.total_weeks, 0);
});

test("B23-26: master engine carries training_program.rest_days; withheld program carries null", () => {
  const baseProgram = buildBaseProgram();
  const week1Days = baseProgram.training_program.weeks[0].sessions.map((s) => s.scheduled_day);
  assert.equal(week1Days.length, 3, "the fixture client trains 3 days a week");
  assert.deepEqual(
    baseProgram.training_program.rest_days,
    ALL_DAYS.filter((d) => !week1Days.includes(d)),
    "training_program.rest_days is the complement of the week-1 training days",
  );

  // T1D alone forces MEDICAL_REVIEW_REQUIRED, so the whole program is withheld.
  const t1Intake = completeIntake();
  t1Intake.medical.conditions = [{ conditionCode: "TYPE_1_DIABETES", stability: "STABLE" }];
  const withheldProgram = buildMasterEngineV2({
    intake: t1Intake,
    evaluationContext,
    nutritionFoodCatalog,
  });
  assert.equal(withheldProgram.intake_decision.plan_status, "MEDICAL_REVIEW_REQUIRED");
  assert.equal(withheldProgram.training_program.status, "WITHHELD");
  assert.equal(withheldProgram.training_program.rest_days, null);
});

test("B23-26: adaptation carries the stored rest_days unchanged into the adapted output", () => {
  const baseProgram = buildBaseProgram();
  const plateauCheckin = evaluateCheckin({
    daily_weights_kg: [85.0, 85.0, 85.1, 85.0, 85.0, 85.0, 85.0],
    previous_week_average_weight_kg: 85.0,
    nutrition_adherence_percent: 95,
    workouts_completed: 4,
    workouts_scheduled: 4,
    biofeedback: { hunger_level: 2, energy_in_gym: 4, sleep_quality: 4, stress_level: 2 },
  });
  const adapted = buildAdaptedPlan({
    currentMasterProgram: baseProgram,
    checkinAnalysis: plateauCheckin,
    options: { currentWeekNumber: 2 },
  });
  // The base program must actually carry the field — otherwise the
  // equality below would pass vacuously with both sides undefined.
  assert.ok(Array.isArray(baseProgram.training_program.rest_days));
  assert.equal(baseProgram.training_program.rest_days.length, 4);
  assert.deepEqual(
    adapted.rest_days,
    baseProgram.training_program.rest_days,
    "the adapted output keeps the stored weekly pattern verbatim",
  );
});

// --- Client day-map (pure helper; the hook and the tab both read it) ---

test("B23-26: client day-map marks a rest weekday from rest_days and keeps the modulo map on training days", () => {
  // Client day buttons run Saturday-first: 1 Sat, 2 Sun, 3 Mon, 4 Tue, 5 Wed, 6 Thu, 7 Fri.
  const sessions = [{ sequence: 1 }, { sequence: 2 }, { sequence: 3 }];
  const restDays = [DayOfWeek.TUESDAY, DayOfWeek.THURSDAY, DayOfWeek.SATURDAY, DayOfWeek.SUNDAY];

  const saturday = resolveSessionDayInfo({ sessions, restDays, selectedDay: 1 });
  assert.equal(saturday.isRestDay, true, "day 1 is Saturday, a rest day");
  assert.equal(saturday.sessionIndex, null, "no session is shown on a rest day");

  const monday = resolveSessionDayInfo({ sessions, restDays, selectedDay: 3 });
  assert.equal(monday.isRestDay, false, "day 3 is Monday, a training day");
  assert.equal(monday.sessionCount, 3);
  assert.equal(monday.sessionIndex, 2, "training days keep the existing modulo map");
  assert.equal(monday.isRepeat, false);

  const friday = resolveSessionDayInfo({ sessions, restDays, selectedDay: 7 });
  assert.equal(friday.isRestDay, false, "day 7 is Friday, a training day");
  assert.equal(friday.sessionIndex, 0, "day 7 repeats session 1 by modulo");
  assert.equal(friday.isRepeat, true);

  // Unknown pattern (null) never marks a rest day — it must not invent one.
  const unknown = resolveSessionDayInfo({ sessions, restDays: null, selectedDay: 1 });
  assert.equal(unknown.isRestDay, false, "rest_days null means no rest day is known");
  assert.equal(unknown.sessionIndex, 0);
});

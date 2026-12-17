import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { evaluateCheckin } from "../src/checkin-engine/index.js";
import { buildAdaptedPlan } from "../src/adaptation-engine/index.js";
import { mergeAdaptedPlanIntoProgram } from "../src/api/utils/planMergeEngine.js";
import { buildNextCycle } from "../src/api/services/nextCycleService.js";
import { resolveClientCardioSummary } from "../src/api/controllers/client.controller.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

// B37-4 (Karim's decisions): a steps-only client is upgraded to formal
// cardio sessions ONLY by the coach's manual decision — never by a
// check-in adaptation and never by the next cycle. The coach gets a
// «راجع ترقية الكارديو» flag at the start of a new cycle or every
// 4 weeks (not weekly, never for a client who already has sessions).
// The weekly check-in asks the actual average daily steps optionally.

const STEPS_INTAKE = {
  gender: "male", age: "28", height_cm: "178", weight_kg: "92",
  circumferences: { neck_cm: "38", waist_cm: "100", hips_cm: "102" },
  primary_goal: "fat_loss", neat_level: "sedentary", occupation_type: "DESK_OFFICE",
  dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: ["none"] },
  injuries_map: { has_injuries: false, selected_areas: ["none"] },
  religion: "MUSLIM", strict_allergies: ["none"],
  meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
  training_environment: "commercial_gym",
  training_logistics: { days_per_week: 3, experience_level: "intermediate" },
  recent_training: "ACTIVE",
  // 3000 steps/day: below the 5000 low-movement threshold, so the engine
  // starts this client steps-only even though he stated cardio capacity.
  cardio: { walkingAbility: "EASY", averageDailySteps: 3000, maxSessionsPerWeek: 3, maxDurationMinutes: 30 },
};

function stepsPlan() {
  return JSON.parse(JSON.stringify(buildMasterEngineV2({
    intake: STEPS_INTAKE,
    evaluationContext: { system_time: "2026-10-01T08:00:00.000Z", assessmentDate: "2026-10-01" },
    nutritionFoodCatalog: CATALOG,
    options: {},
  })));
}

function officialSessions(plan) {
  return {
    recommended: plan.cardio_program?.prescription?.recommended_sessions,
    prescription: plan.cardio_program?.prescription?.sessions?.length,
    schedule: plan.cardio_program?.weekly_schedule?.sessions?.length,
    strategy: plan.cardio_program?.plan_specification?.strategy,
    stepTarget: plan.cardio_program?.prescription?.daily_step_target,
  };
}

const checkin = (weights, prev) => evaluateCheckin({
  daily_weights_kg: weights,
  previous_week_average_weight_kg: prev,
  nutrition_adherence_percent: 95,
  workouts_completed: 3,
  workouts_scheduled: 3,
  biofeedback: { hunger_level: 2, energy_level: 4, sleep_quality: 4, stress_level: 2 },
});

test("B37-4: a steps-only client stays session-free across two check-ins and the next cycle; the step target rises only on a plateau", () => {
  const plan = stepsPlan();
  assert.deepEqual(officialSessions(plan), {
    recommended: 0, prescription: 0, schedule: 0, strategy: "STEPS_ONLY", stepTarget: 5000,
  });

  // Check-in 1: on track (steady loss) — no sessions appear, target holds.
  const adapted1 = buildAdaptedPlan({
    currentMasterProgram: plan,
    checkinAnalysis: checkin([91.4, 91.4, 91.3, 91.3, 91.2, 91.2, 91.2], 92),
    options: { currentWeekNumber: 1 },
  });
  const merged1 = mergeAdaptedPlanIntoProgram(plan, adapted1);
  assert.equal(adapted1.adapted_cardio.sessions.length, 0, "adaptation invents no sessions");
  assert.equal(officialSessions(merged1).recommended, 0);
  assert.equal(officialSessions(merged1).schedule, 0);
  assert.equal(officialSessions(merged1).strategy, "STEPS_ONLY");
  assert.equal(officialSessions(merged1).stepTarget, 5000, "on-track week keeps the step target");

  // Check-in 2: plateau — the step target rises (current behavior), but
  // still no formal sessions: the upgrade is the coach's decision alone.
  const adapted2 = buildAdaptedPlan({
    currentMasterProgram: merged1,
    checkinAnalysis: checkin([91.2, 91.2, 91.3, 91.2, 91.2, 91.2, 91.2], 91.2),
    options: { currentWeekNumber: 2 },
  });
  const merged2 = mergeAdaptedPlanIntoProgram(merged1, adapted2);
  assert.equal(adapted2.adapted_cardio.sessions.length, 0, "a plateau never adds formal sessions");
  assert.equal(officialSessions(merged2).recommended, 0);
  assert.equal(officialSessions(merged2).schedule, 0);
  assert.equal(officialSessions(merged2).strategy, "STEPS_ONLY");
  assert.equal(officialSessions(merged2).stepTarget, 5500, "the plateau raises the step target by 500");

  // Next cycle: same — steps only, no automatic upgrade.
  const { program_data: nextCycle } = buildNextCycle({
    program: { program_data: merged2 },
    now: new Date("2026-11-05T08:00:00.000Z"),
  });
  assert.equal(officialSessions(nextCycle).recommended, 0);
  assert.equal(officialSessions(nextCycle).schedule, 0);
  assert.equal(officialSessions(nextCycle).strategy, "STEPS_ONLY");
  assert.equal(officialSessions(nextCycle).stepTarget, 5500);
});

test("B37-4: the upgrade-review flag is due every 4 weeks or at a new cycle — never weekly, never for a session client", async () => {
  const { resolveCardioStepsReview } = await import("../src/api/services/cardioStepsReview.js");
  const plan = stepsPlan();
  for (const week of [1, 2, 3, 5, 6, 7]) {
    assert.equal(
      resolveCardioStepsReview({ programData: plan, weekNumber: week }),
      null,
      `week ${week} raises no flag (not weekly)`,
    );
  }
  for (const week of [4, 8, 12]) {
    const flag = resolveCardioStepsReview({ programData: plan, weekNumber: week });
    assert.equal(flag?.label_ar, "راجع ترقية الكارديو", `week ${week} raises the flag`);
    assert.equal(flag?.due_reason, "FOUR_WEEKS");
  }
  const newCycle = resolveCardioStepsReview({ programData: plan, weekNumber: 1, isNewCycle: true });
  assert.equal(newCycle?.label_ar, "راجع ترقية الكارديو", "a new cycle raises the flag at its start");
  assert.equal(newCycle?.due_reason, "NEW_CYCLE");

  const sessionPlan = stepsPlan();
  sessionPlan.cardio_program.plan_specification.strategy = "CARDIO_SESSIONS";
  sessionPlan.cardio_program.prescription.recommended_sessions = 2;
  sessionPlan.cardio_program.prescription.sessions = [{ sequence: 1 }, { sequence: 2 }];
  sessionPlan.cardio_program.weekly_schedule.sessions = [{ sequence: 1 }, { sequence: 2 }];
  assert.equal(resolveCardioStepsReview({ programData: sessionPlan, weekNumber: 4 }), null);
  assert.equal(resolveCardioStepsReview({ programData: sessionPlan, weekNumber: 1, isNewCycle: true }), null);

  // A flag already showing from the new cycle is not raised again on the
  // 4-week check-in, and it expires after the cycle's first week so a
  // coach who decided to keep steps is not nagged forever.
  const { resolveStoredCardioStepsReview } = await import("../src/api/services/cardioStepsReview.js");
  const flagged = stepsPlan();
  flagged.cycle_started_at = "2026-11-05T08:00:00.000Z";
  flagged.cardio_steps_review = {
    due: true, label_ar: "راجع ترقية الكارديو", due_reason: "NEW_CYCLE",
    flagged_at: "2026-11-05T08:00:00.000Z",
  };
  assert.equal(
    resolveCardioStepsReview({ programData: flagged, weekNumber: 4, now: new Date("2026-11-08T08:00:00.000Z") }),
    null,
    "no duplicate flag while the new-cycle flag is showing",
  );
  assert.equal(
    resolveStoredCardioStepsReview(flagged, new Date("2026-11-08T08:00:00.000Z"))?.label_ar,
    "راجع ترقية الكارديو",
  );
  assert.equal(
    resolveStoredCardioStepsReview(flagged, new Date("2026-11-20T08:00:00.000Z")),
    null,
    "the flag expires after the first week of the cycle",
  );
});

test("B37-4: the next cycle stamps the review flag for the coach (steps client only)", () => {
  const { program_data, summary } = buildNextCycle({
    program: { program_data: stepsPlan() },
    now: new Date("2026-11-05T08:00:00.000Z"),
  });
  assert.equal(program_data.cardio_steps_review?.due, true);
  assert.equal(program_data.cardio_steps_review?.label_ar, "راجع ترقية الكارديو");
  assert.equal(summary.cardio_steps_review?.label_ar, "راجع ترقية الكارديو");
  assert.match(summary.message_ar, /راجع ترقية الكارديو/);

  const sessionPlan = stepsPlan();
  sessionPlan.cardio_program.plan_specification.strategy = "CARDIO_SESSIONS";
  sessionPlan.cardio_program.prescription.recommended_sessions = 2;
  sessionPlan.cardio_program.prescription.sessions = [{ sequence: 1 }, { sequence: 2 }];
  sessionPlan.cardio_program.weekly_schedule.sessions = [{ sequence: 1 }, { sequence: 2 }];
  const sessionNext = buildNextCycle({
    program: { program_data: sessionPlan },
    now: new Date("2026-11-05T08:00:00.000Z"),
  });
  assert.notEqual(sessionNext.program_data.cardio_steps_review?.due, true);
  assert.equal(sessionNext.summary.cardio_steps_review ?? null, null);
});

test("B37-4: a manual session from the editor syncs into the official plan and the client-list summary; zero syncs back to steps only", async () => {
  const { syncCoachCardioSessionsIntoProgram } = await import("../src/api/services/cardioStepsReview.js");
  const plan = stepsPlan();
  // The coach raises the editor counter from 0 to 2 (30-minute sessions).
  const edited = {
    ...plan,
    cardio: { weekly_sessions: 2, session_duration_min: 30, modality: "مشي مائل على السير (Incline Treadmill)", target_heart_rate_zone: "Zone 2", neat_target_steps: 5000 },
  };
  const saved = syncCoachCardioSessionsIntoProgram(JSON.parse(JSON.stringify(edited)));
  assert.equal(saved.cardio_program.prescription.recommended_sessions, 2, "official prescription carries the manual sessions");
  assert.equal(saved.cardio_program.prescription.sessions.length, 2);
  assert.equal(saved.cardio_program.prescription.sessions[0].duration_minutes, 30);
  assert.equal(saved.cardio_program.weekly_schedule.sessions.length, 2, "the weekly schedule the client app reads carries them");
  assert.equal(saved.cardio_program.weekly_schedule.recommended_sessions, 2);
  assert.equal(saved.cardio_program.plan_specification.strategy, "CARDIO_SESSIONS");
  assert.equal(saved.cardio_program.prescription.daily_step_target, 5000, "the step target is untouched");
  const summary = resolveClientCardioSummary(saved);
  assert.equal(summary.sessions, 2, "the client-list summary shows the manual sessions");
  assert.equal(summary.strategy, "CARDIO_SESSIONS");

  // The coach takes the counter back to zero: steps only again, everywhere.
  const zeroed = syncCoachCardioSessionsIntoProgram({
    ...saved,
    cardio: { ...saved.cardio, weekly_sessions: 0 },
  });
  assert.equal(zeroed.cardio_program.prescription.recommended_sessions, 0);
  assert.equal(zeroed.cardio_program.prescription.sessions.length, 0);
  assert.equal(zeroed.cardio_program.weekly_schedule.sessions.length, 0);
  assert.equal(zeroed.cardio_program.plan_specification.strategy, "STEPS_ONLY");
  assert.equal(resolveClientCardioSummary(zeroed).sessions, 0);
});

test("B37-4: an untouched save never rewrites the engine's own session schedule", async () => {
  const { syncCoachCardioSessionsIntoProgram } = await import("../src/api/services/cardioStepsReview.js");
  const plan = stepsPlan();
  plan.cardio_program.plan_specification.strategy = "CARDIO_SESSIONS";
  plan.cardio_program.prescription.recommended_sessions = 2;
  plan.cardio_program.prescription.sessions = [
    { sequence: 1, modality_type: "LISS", duration_minutes: 24, intensity: "LOW" },
    { sequence: 2, modality_type: "LISS", duration_minutes: 24, intensity: "LOW" },
  ];
  plan.cardio_program.weekly_schedule.sessions = [
    { sequence: 1, scheduled_day: "MONDAY", duration_minutes: 24 },
    { sequence: 2, scheduled_day: "THURSDAY", duration_minutes: 24 },
  ];
  const saved = syncCoachCardioSessionsIntoProgram({ ...plan, cardio: { weekly_sessions: 2, session_duration_min: 30 } });
  assert.equal(saved.cardio_program.weekly_schedule.sessions[0].scheduled_day, "MONDAY", "engine days survive an untouched save");
  assert.equal(saved.cardio_program.prescription.sessions[0].duration_minutes, 24);
});

test("B37-4: the editor cardio tab is honest for a steps client — banner, reason, no invented modality, counter accepts zero", () => {
  const tab = read("frontend/src/pages/CoachEditor/components/CoachCardioHabitsTab.jsx");
  assert.ok(tab.includes("خطوات فقط — لا جلسات رسمية"), "the tab names the steps-only state");
  assert.ok(tab.includes("strategy_reason_ar"), "the tab shows the decision reason");
  assert.ok(!tab.includes("مشي على سير مائل (Incline Treadmill)"), "no invented modality fallback in the tab");
  assert.ok(!tab.includes("Math.max(1, (Number(program.cardio?.weekly_sessions)"), "the counter can go down to zero");
  const hook = read("frontend/src/pages/CoachEditor/hooks/useCoachEditorData.js");
  assert.ok(hook.includes("strategy_reason_ar"), "the editor data carries the decision reason");
  assert.ok(hook.includes("cardio_steps_review"), "the editor data carries the review flag");
});

test("B37-4: the actual-steps check-in answer is optional — absent stays absent, answered is kept, garbage is refused", async () => {
  const { resolveActualAverageDailySteps } = await import("../src/api/services/cardioStepsReview.js");
  assert.deepEqual(resolveActualAverageDailySteps({}), { value: null, invalid: false });
  assert.deepEqual(resolveActualAverageDailySteps({ average_daily_steps: "" }), { value: null, invalid: false });
  assert.deepEqual(resolveActualAverageDailySteps({ average_daily_steps: null }), { value: null, invalid: false });
  assert.deepEqual(resolveActualAverageDailySteps({ average_daily_steps: 6500 }), { value: 6500, invalid: false });
  assert.deepEqual(resolveActualAverageDailySteps({ biofeedback: { average_daily_steps: "7200" } }), { value: 7200, invalid: false });
  assert.equal(resolveActualAverageDailySteps({ average_daily_steps: -5 }).invalid, true);
  assert.equal(resolveActualAverageDailySteps({ average_daily_steps: "abc" }).invalid, true);
  assert.equal(resolveActualAverageDailySteps({ average_daily_steps: 200000 }).invalid, true);
});

test("B37-4: wiring — check-in stores the optional steps and the 4-week flag; the form asks optionally; the list and the save carry the flag/sync", () => {
  const controller = read("src/api/controllers/checkin.controller.js");
  assert.ok(controller.includes("resolveActualAverageDailySteps"), "check-in parses the optional steps answer");
  assert.ok(controller.includes("average_daily_steps"), "the answer is stored with the check-in");
  assert.ok(controller.includes("cardio_steps_review"), "the 4-week flag lands on the check-in analysis for the coach");

  const form = read("frontend/src/pages/WeeklyCheckinForm.jsx");
  assert.ok(form.includes("average_daily_steps"), "the weekly form asks the actual average steps");
  assert.ok(form.includes("متوسط خطواتك اليومية الفعلي"), "the question is labelled in Arabic");
  assert.ok(form.includes("اختياري"), "the question is marked optional");

  const clientController = read("src/api/controllers/client.controller.js");
  assert.ok(clientController.includes("cardioStepsReview"), "the client-list summary carries the review flag");
  const customers = read("frontend/src/pages/Customers.jsx");
  assert.ok(customers.includes("راجع ترقية الكارديو"), "the client list shows the flag to the coach");

  const programController = read("src/api/controllers/program.controller.js");
  assert.ok(programController.includes("syncCoachCardioSessionsIntoProgram"), "the editor save syncs manual sessions into the official plan");
});

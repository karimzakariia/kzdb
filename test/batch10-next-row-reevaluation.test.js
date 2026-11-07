import test from "node:test";
import assert from "node:assert/strict";

import { updateCheckinMeasurements } from "../src/api/controllers/checkin.controller.js";
import { CheckinSubmission, User } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";
import { evaluateCheckin } from "../src/checkin-engine/evaluate-checkin.js";
import { buildReevaluationInput } from "../src/checkin-engine/build-reevaluation-input.js";
import { classifyFollowUp } from "../src/execution-engines/coach-triage-engine.js";

/**
 * Batch 10 B10-5 (#12, re-hunt RH-9): the row after a weight-corrected
 * check-in row is never re-judged.
 *
 * On the base, updateCheckinMeasurements fully re-evaluates the corrected
 * row (P1-B10) but the NEXT row only gets weight_change_kg /
 * weight_change_percent updated — its status, alerts and triage keep
 * describing the pre-correction weight, and it is never flagged for
 * re-review. The fix re-evaluates the next row the same way (status /
 * alerts / deltas + re-review flags, triage marked stale) when a weight
 * correction lands.
 *
 * Scenario (measured on the engine, no DB): week 1 weighs 80 kg (a typo;
 * the true weight is 84 kg), week 2 weighs 79.5 kg. At submit time week 2
 * reads -0.5 kg (-0.62%) against week 1 and is ON_TRACK. After the week-1
 * correction to 84 kg, week 2's true change is -4.5 kg (-5.36%) — a
 * RAPID_LOSS_WARNING with the RAPID_LOSS_DETECTED alert and a +150 kcal
 * suggestion. On the base the next row keeps ON_TRACK.
 */
const COACH_CODE = "TEST_B10_5_COACH";
const COACH_PHONE = "01099001118";
const CLIENT_CODE = "TEST_B10_5_CLIENT";
const CLIENT_PHONE = "01099001119";

const call = async (fn, req) => {
  const out = {};
  await fn(req, {
    status(c) { out.status = c; return this; },
    json(b) { out.body = b; return this; },
  });
  return out;
};

async function cleanup() {
  for (const code of [COACH_CODE, CLIENT_CODE]) {
    const user = await User.findOne({ where: { client_code: code } }).catch(() => null);
    if (user) {
      await CheckinSubmission.destroy({ where: { user_id: user.id } }).catch(() => {});
      await user.destroy().catch(() => {});
    }
  }
}

test("next row is re-evaluated when a weight correction lands", async (t) => {
  // Pool-close rule: register the close BEFORE any setup, so a setup
  // failure can never hang the runner.
  t.after(async () => {
    await cleanup().catch(() => {});
    await sequelize.close().catch(() => {});
  });

  await cleanup();
  const coach = await User.create({ client_code: COACH_CODE, phone_number: COACH_PHONE, full_name: "Next Row Coach", role: "COACH" });
  const client = await User.create({ client_code: CLIENT_CODE, phone_number: CLIENT_PHONE, full_name: "Next Row Client", role: "CLIENT" });

  const week1Input = {
    average_weight_kg: 80,
    daily_weights_kg: [80],
    waist_circumference_cm: 90,
    nutrition_adherence_percent: 95,
    workouts_completed: 3,
    workouts_scheduled: 3,
    pain_reports: [],
    biofeedback: {},
  };
  const week2Input = {
    average_weight_kg: 79.5,
    daily_weights_kg: [79.5],
    waist_circumference_cm: 90,
    nutrition_adherence_percent: 95,
    workouts_completed: 3,
    workouts_scheduled: 3,
    pain_reports: [],
    biofeedback: {},
  };

  // Stored rows mirror what submit time writes: the engine evaluation
  // plus a stored triage (classifyFollowUp), plus the goal/sex fields the
  // correction handler falls back to when no intake exists.
  const week1Eval = evaluateCheckin(buildReevaluationInput({
    checkin: week1Input, prevCheckin: null, primaryGoal: "FAT_LOSS", isFemale: false,
  }));
  const week1 = await CheckinSubmission.create({
    user_id: client.id,
    week_number: 1,
    daily_weights_kg: [80],
    average_weight_kg: 80,
    weight_change_kg: 0,
    waist_circumference_cm: 90,
    nutrition_adherence_percent: 95,
    workouts_completed: 3,
    workouts_scheduled: 3,
    biofeedback: {},
    pain_reports: [],
    analysis_status: week1Eval.analysis_status,
    analysis_output: { ...week1Eval, primary_goal: "FAT_LOSS", is_female: false },
    status: "PENDING_REVIEW",
  });

  const week2Eval = evaluateCheckin(buildReevaluationInput({
    checkin: week2Input, prevCheckin: week1Input, primaryGoal: "FAT_LOSS", isFemale: false,
  }));
  assert.equal(week2Eval.analysis_status, "ON_TRACK");
  assert.equal(week2Eval.weight_change_kg, -0.5);
  assert.equal(week2Eval.weight_change_percent, -0.62);
  const week2Triage = classifyFollowUp({
    analysis_status: week2Eval.analysis_status,
    analysis: week2Eval,
    adherence_percent: 95,
    weight_change_percent: week2Eval.weight_change_percent,
    max_pain_level: 0,
    flagged_pains: [],
    clinical_lockout: null,
    medical_review_required: null,
    clinical_alert: null,
    previous_analysis_status: "ON_TRACK",
    deficit_locked: false,
    safety_signals_unknown: false,
    withheld_stage: false,
    proposed: { calorie_delta: 0, steps_delta: 0 },
  });
  const week2 = await CheckinSubmission.create({
    user_id: client.id,
    week_number: 2,
    daily_weights_kg: [79.5],
    average_weight_kg: 79.5,
    weight_change_kg: -0.5,
    waist_circumference_cm: 90,
    nutrition_adherence_percent: 95,
    workouts_completed: 3,
    workouts_scheduled: 3,
    biofeedback: {},
    pain_reports: [],
    analysis_status: week2Eval.analysis_status,
    analysis_output: { ...week2Eval, primary_goal: "FAT_LOSS", is_female: false, triage: week2Triage },
    status: "PENDING_REVIEW",
  });

  // Coach corrects the week-1 typo: 80 -> 84 kg.
  const out = await call(updateCheckinMeasurements, {
    params: { checkinId: week1.id },
    body: { average_weight_kg: 84, correction_reason: "B10-5 probe: scale typo" },
    user: { id: coach.id },
    headers: {},
  });
  assert.equal(out.status, 200, JSON.stringify(out.body));

  // The corrected row keeps its existing behaviour: weight corrected.
  const correctedWeek1 = await CheckinSubmission.findByPk(week1.id);
  assert.equal(correctedWeek1.average_weight_kg, 84);

  // The NEXT row must be re-judged on the corrected weight, not left
  // describing the typo.
  const next = await CheckinSubmission.findByPk(week2.id);
  const nextAnalysis = typeof next.analysis_output === "string"
    ? JSON.parse(next.analysis_output)
    : next.analysis_output;

  // Deltas already moved on the base; the verdict did not.
  assert.equal(next.weight_change_kg, -4.5);
  assert.equal(nextAnalysis.weight_change_kg, -4.5);
  assert.equal(nextAnalysis.weight_change_percent, -5.36);

  // Status, alerts and deltas re-evaluated on the corrected weight.
  assert.equal(nextAnalysis.analysis_status, "RAPID_LOSS_WARNING");
  assert.equal(nextAnalysis.is_rapid_loss, true);
  assert.ok(
    (nextAnalysis.biofeedback_alerts || []).includes("RAPID_LOSS_DETECTED"),
    `alerts still describe the typo: ${JSON.stringify(nextAnalysis.biofeedback_alerts)}`,
  );
  assert.equal(nextAnalysis.suggested_calorie_delta, 150);
  assert.equal(nextAnalysis.suggested_carb_delta_g, 35);

  // Flagged for re-review, exactly like the corrected row.
  assert.equal(nextAnalysis.requires_coach_review, true);
  assert.equal(nextAnalysis.measurement_corrected_re_review, true);
  assert.equal(nextAnalysis.re_review_required, true);
  assert.equal(nextAnalysis.triage_stale_after_correction, true);

  // The stored triage is NOT silently rewritten — it is stale by
  // definition and flagged above, the same treatment the corrected row
  // gets (P1-B10).
  assert.deepEqual(nextAnalysis.triage, week2Triage);
});

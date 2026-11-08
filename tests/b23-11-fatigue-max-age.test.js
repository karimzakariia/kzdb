import { describe, it, expect } from "vitest";
import fs from "node:fs";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import {
  buildAdaptedPlan,
  readAdaptationState,
  isFatigueScoreExpired,
  resolveStoredFatigueScore,
  FATIGUE_SCORE_MAX_AGE_DAYS,
} from "../src/adaptation-engine/index.js";
import { mergeAdaptedPlanIntoProgram } from "../src/api/utils/planMergeEngine.js";
import { completeIntake, ASSESSMENT_CONTEXT } from "../test/fixtures/complete-intake.js";

/**
 * B23-11: a stored fatigue score expires after 7 days (Karim, decided).
 *
 * Boundary semantics (pinned here): exactly 7 days old is VALID; older
 * is EXPIRED; a missing/invalid timestamp with a score is EXPIRED
 * (fail-closed — a dateless score cannot prove freshness); a future-dated
 * timestamp is VALID (clock skew, not expired). Expired means "treated as
 * absent": it only ever REMOVES a deload trigger, never forces one.
 *
 * Two "now" clocks, by design:
 * - The regen path (master engine) reads the score against the regen run
 *   date — the evaluation context date (2026-07-14 in this harness), so
 *   exact-boundary dates are deterministic there.
 * - The adapt path (buildAdaptedPlan) reads the incoming score against
 *   the wall clock, so its tests use dates relative to Date.now() with a
 *   1-hour margin either side of the 7-day boundary (an exact-boundary
 *   date built from Date.now() would be a millisecond stale by the time
 *   the function reads the clock).
 */
const evaluationContext = Object.freeze({
  system_time: new Date(ASSESSMENT_CONTEXT.assessmentDate).toISOString(),
  assessmentDate: ASSESSMENT_CONTEXT.assessmentDate,
});
const nutritionFoodCatalog = JSON.parse(
  fs.readFileSync(new URL("../data/catalogs/core-global-food-batch-v1.json", import.meta.url), "utf8"),
);

// Regen "now" is the evaluation date 2026-07-14.
const REGEN_NOW = "2026-07-14T08:00:00.000Z";
const EIGHT_DAYS_BEFORE_REGEN = "2026-07-06T08:00:00.000Z";
const SEVEN_DAYS_BEFORE_REGEN = "2026-07-07T08:00:00.000Z";
const FRESH_BEFORE_REGEN = "2026-07-13T08:00:00.000Z";

// A beginner first plan: week 5 is CONSOLIDATION by the experience
// heuristic, so a stored fatigue score >= 7 flipping it to DELOAD is
// observable and unambiguous. An advanced plan's week-4 RIR (2 when
// fatigued, else 1) is the second observable — advanced week 5 deloads
// by heuristic either way, so its phase cannot distinguish.
function buildProgram(adaptationState, experience) {
  const intake = JSON.parse(JSON.stringify(completeIntake()));
  intake.training = { ...(intake.training || {}), experience };
  intake.goals = { ...(intake.goals || {}), primary: "FAT_LOSS" };
  const options = adaptationState ? { adaptation_state: adaptationState } : {};
  return buildMasterEngineV2({ intake, evaluationContext, nutritionFoodCatalog, options });
}

function onTrackCheckin(extra = {}) {
  return {
    status: "ON_TRACK",
    analysis_status: "ON_TRACK",
    consecutive_high_compliance_weeks: 1,
    ...extra,
  };
}

function daysAgo(days, marginMs = 0) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000 + marginMs).toISOString();
}

describe("B23-11: fatigue score max age is 7 days", () => {
  it("pins the max age at 7 days", () => {
    expect(FATIGUE_SCORE_MAX_AGE_DAYS).toBe(7);
  });

  it("helper: exactly 7 days old is valid, older is expired", () => {
    const now = new Date("2026-07-14T08:00:00.000Z");
    expect(isFatigueScoreExpired("2026-07-07T08:00:00.000Z", now)).toBe(false);
    expect(isFatigueScoreExpired("2026-07-07T07:59:59.000Z", now)).toBe(true);
    expect(isFatigueScoreExpired("2026-07-06T08:00:00.000Z", now)).toBe(true);
    expect(isFatigueScoreExpired("2026-07-13T08:00:00.000Z", now)).toBe(false);
  });

  it("helper: missing/invalid timestamp with a score is expired (fail-closed), future is valid", () => {
    const now = new Date("2026-07-14T08:00:00.000Z");
    expect(isFatigueScoreExpired(null, now)).toBe(true);
    expect(isFatigueScoreExpired(undefined, now)).toBe(true);
    expect(isFatigueScoreExpired("", now)).toBe(true);
    expect(isFatigueScoreExpired("not-a-date", now)).toBe(true);
    expect(isFatigueScoreExpired("2026-07-20T08:00:00.000Z", now)).toBe(false);
  });

  it("helper: resolveStoredFatigueScore returns the score or null", () => {
    const now = new Date(REGEN_NOW);
    expect(resolveStoredFatigueScore(
      { accumulated_fatigue_score: 8, accumulated_fatigue_score_measured_at: SEVEN_DAYS_BEFORE_REGEN },
      { now },
    )).toBe(8);
    expect(resolveStoredFatigueScore(
      { accumulated_fatigue_score: 8, accumulated_fatigue_score_measured_at: EIGHT_DAYS_BEFORE_REGEN },
      { now },
    )).toBe(null);
    expect(resolveStoredFatigueScore({ accumulated_fatigue_score: 8 }, { now })).toBe(null);
    expect(resolveStoredFatigueScore(
      { accumulated_fatigue_score: 8, accumulated_fatigue_score_measured_at: "garbage" },
      { now },
    )).toBe(null);
    expect(resolveStoredFatigueScore({}, { now })).toBe(null);
  });

  it("readAdaptationState carries the measured-at timestamp (null on legacy states)", () => {
    const state = readAdaptationState({
      adaptation_state: {
        accumulated_fatigue_score: 8,
        accumulated_fatigue_score_measured_at: FRESH_BEFORE_REGEN,
      },
    });
    expect(state.accumulated_fatigue_score).toBe(8);
    expect(state.accumulated_fatigue_score_measured_at).toBe(FRESH_BEFORE_REGEN);
    const legacy = readAdaptationState({ adaptation_state: { accumulated_fatigue_score: 8 } });
    expect(legacy.accumulated_fatigue_score).toBe(8);
    expect(legacy.accumulated_fatigue_score_measured_at).toBe(null);
    const bad = readAdaptationState({
      adaptation_state: { accumulated_fatigue_score: 8, accumulated_fatigue_score_measured_at: "garbage" },
    });
    expect(bad.accumulated_fatigue_score_measured_at).toBe(null);
  });

  it("regen: a stored score 8 days old does NOT deload week 5 (beginner)", () => {
    const regen = buildProgram(
      { accumulated_fatigue_score: 8, accumulated_fatigue_score_measured_at: EIGHT_DAYS_BEFORE_REGEN },
      "BEGINNER",
    );
    expect(regen.training_program.weeks[4].phase).toBe("CONSOLIDATION");
  });

  it("regen: a stored score exactly 7 days old still deloads week 5 (beginner)", () => {
    const regen = buildProgram(
      { accumulated_fatigue_score: 8, accumulated_fatigue_score_measured_at: SEVEN_DAYS_BEFORE_REGEN },
      "BEGINNER",
    );
    expect(regen.training_program.weeks[4].phase).toBe("DELOAD");
  });

  it("regen: a stored score with no timestamp is treated as expired", () => {
    const regen = buildProgram({ accumulated_fatigue_score: 8 }, "BEGINNER");
    expect(regen.training_program.weeks[4].phase).toBe("CONSOLIDATION");
  });

  it("regen: an 8-day-old stored score leaves week-4 advanced RIR at 1", () => {
    const regen = buildProgram(
      { accumulated_fatigue_score: 8, accumulated_fatigue_score_measured_at: EIGHT_DAYS_BEFORE_REGEN },
      "ADVANCED",
    );
    expect(regen.training_program.weeks[3].target_rir).toBe(1);
  });

  it("regen: a 7-day-old stored score still lifts week-4 advanced RIR to 2", () => {
    const regen = buildProgram(
      { accumulated_fatigue_score: 8, accumulated_fatigue_score_measured_at: SEVEN_DAYS_BEFORE_REGEN },
      "ADVANCED",
    );
    expect(regen.training_program.weeks[3].target_rir).toBe(2);
  });

  it("adapt: a stale approve/preview score does NOT trigger a deload", () => {
    const base = buildProgram(null, "BEGINNER");
    const adapted = buildAdaptedPlan({
      currentMasterProgram: base,
      checkinAnalysis: onTrackCheckin(),
      options: {
        currentWeekNumber: 2,
        consecutive_high_compliance_weeks: 1,
        accumulated_fatigue_score: 8,
        // 8 days ago (1-hour margin past the boundary, so the wall clock
        // cannot flip the result between the test and the function).
        fatigue_measured_at: daysAgo(8, -60 * 60 * 1000),
      },
    });
    expect(adapted.adapted_training_week).not.toBe(null);
    expect(adapted.adapted_training_week.phase).not.toBe("DELOAD");
    expect((adapted.reasons || []).some((r) => r.code === "AUTO_DELOAD_FATIGUE_PRESCRIBED")).toBe(false);
  });

  it("adapt: a fresh score >= 7 still triggers a deload (regression guard)", () => {
    const base = buildProgram(null, "BEGINNER");
    const adapted = buildAdaptedPlan({
      currentMasterProgram: base,
      checkinAnalysis: onTrackCheckin(),
      options: {
        currentWeekNumber: 2,
        consecutive_high_compliance_weeks: 1,
        accumulated_fatigue_score: 8,
        fatigue_measured_at: daysAgo(1),
      },
    });
    expect(adapted.adapted_training_week.phase).toBe("DELOAD");
  });

  it("adapt: a fresh score stores its measured date alongside the score", () => {
    const base = buildProgram(null, "BEGINNER");
    // Fresh against the wall clock (the adapt path's "now") — a July date
    // would be months stale here, even though it is fresh against the
    // regen harness's July evaluation date.
    const measuredAt = daysAgo(1);
    const adapted = buildAdaptedPlan({
      currentMasterProgram: base,
      checkinAnalysis: onTrackCheckin(),
      options: {
        currentWeekNumber: 2,
        consecutive_high_compliance_weeks: 1,
        accumulated_fatigue_score: 8,
        fatigue_measured_at: measuredAt,
      },
    });
    expect(adapted.adaptation_state.accumulated_fatigue_score).toBe(8);
    expect(adapted.adaptation_state.accumulated_fatigue_score_measured_at).toBe(measuredAt);
  });

  it("adapt: a stale score is never stored (storing it would refresh it)", () => {
    const base = buildProgram(null, "BEGINNER");
    const adapted = buildAdaptedPlan({
      currentMasterProgram: base,
      checkinAnalysis: onTrackCheckin(),
      options: {
        currentWeekNumber: 2,
        consecutive_high_compliance_weeks: 1,
        accumulated_fatigue_score: 8,
        fatigue_measured_at: daysAgo(8, -60 * 60 * 1000),
      },
    });
    expect(adapted.adaptation_state.accumulated_fatigue_score).toBe(null);
    expect(adapted.adaptation_state.accumulated_fatigue_score_measured_at).toBe(null);
  });

  it("adapt: with no measured date the stored timestamp falls back to the adaptation run date", () => {
    const base = buildProgram(null, "BEGINNER");
    const before = Date.now();
    const adapted = buildAdaptedPlan({
      currentMasterProgram: base,
      checkinAnalysis: onTrackCheckin(),
      options: {
        currentWeekNumber: 2,
        consecutive_high_compliance_weeks: 1,
        accumulated_fatigue_score: 8,
      },
    });
    const stored = adapted.adaptation_state.accumulated_fatigue_score_measured_at;
    expect(Number.isFinite(Date.parse(stored))).toBe(true);
    expect(Math.abs(Date.now() - Date.parse(stored))).toBeLessThan(5 * 60 * 1000);
    expect(Date.parse(stored)).toBeGreaterThanOrEqual(before - 1000);
  });

  it("round-trip: score + timestamp survive adapt + merge and drive the next regen", () => {
    // The adapt path reads "now" off the wall clock while the regen path
    // reads it off the evaluation context date, so the round-trip runs
    // both ends on today: the score is measured yesterday, stored, merged,
    // and the regen (evaluated today) still sees it as fresh.
    const todayCtx = Object.freeze({
      system_time: new Date().toISOString(),
      assessmentDate: new Date().toISOString().slice(0, 10),
    });
    const buildProgramToday = (adaptationState, experience) => {
      const intake = JSON.parse(JSON.stringify(completeIntake()));
      intake.training = { ...(intake.training || {}), experience };
      intake.goals = { ...(intake.goals || {}), primary: "FAT_LOSS" };
      const options = adaptationState ? { adaptation_state: adaptationState } : {};
      return buildMasterEngineV2({ intake, evaluationContext: todayCtx, nutritionFoodCatalog, options });
    };
    const measuredAt = daysAgo(1);
    const base = buildProgramToday(null, "BEGINNER");
    const adapted = buildAdaptedPlan({
      currentMasterProgram: base,
      checkinAnalysis: onTrackCheckin(),
      options: {
        currentWeekNumber: 2,
        consecutive_high_compliance_weeks: 1,
        accumulated_fatigue_score: 8,
        fatigue_measured_at: measuredAt,
      },
    });
    const merged = mergeAdaptedPlanIntoProgram(base, adapted);
    expect(merged.adaptation_state.accumulated_fatigue_score).toBe(8);
    expect(merged.adaptation_state.accumulated_fatigue_score_measured_at).toBe(measuredAt);
    const regen = buildProgramToday(merged.adaptation_state, "BEGINNER");
    expect(regen.training_program.weeks[4].phase).toBe("DELOAD");
  });
});

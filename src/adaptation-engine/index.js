export {
  ADAPTATION_ENGINE_VERSION,
  AdaptationAction,
  AdaptationReasonCode,
} from "./domain/enums.js";

export { buildAdaptedPlan } from "./build-adapted-plan.js";
export {
  DIET_BREAK_WEEKS,
  DIET_BREAK_MIN_STREAK,
  DIET_BREAK_COOLDOWN_WEEKS,
  FATIGUE_SCORE_MAX_AGE_DAYS,
  advanceDeficitWeeksSinceBreak,
  endDietBreakState,
  isDietBreakGoalEligible,
  isFatigueScoreExpired,
  isNewDietBreakEligible,
  normalizeGoal as normalizeDietBreakGoal,
  preservedCalorieOffset,
  readAdaptationState,
  resolveDietBreakMaintenance,
  resolveStoredFatigueScore,
  startDietBreakState,
  validateStepTarget,
} from "./diet-break-state.js";

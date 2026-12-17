// B37-4 (UI): the coach editor's cardio tab must read honestly for a
// steps-only client — «خطوات فقط — لا جلسات رسمية» with the decision
// reason, no invented modality, and a session counter that accepts zero
// (the upgrade to formal sessions is the coach's manual decision only).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isStepsOnlyCardio,
  nextWeeklySessions,
  resolveCardioStrategyReasonAr,
} from '../frontend/src/utils/cardioStepsDisplay.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('isStepsOnlyCardio', () => {
  it('zero sessions with a steps strategy is steps only', () => {
    expect(isStepsOnlyCardio({ weekly_sessions: 0, strategy: 'STEPS_ONLY' })).toBe(true);
    expect(isStepsOnlyCardio({ weekly_sessions: 0, strategy: 'NO_ADDITIONAL_CARDIO' })).toBe(true);
  });
  it('a client with sessions is never steps only', () => {
    expect(isStepsOnlyCardio({ weekly_sessions: 2, strategy: 'STEPS_ONLY' })).toBe(false);
    expect(isStepsOnlyCardio({ weekly_sessions: 2, strategy: 'CARDIO_SESSIONS' })).toBe(false);
  });
  it('missing data does not invent a steps-only state', () => {
    expect(isStepsOnlyCardio(null)).toBe(false);
    expect(isStepsOnlyCardio({})).toBe(false);
  });
});

describe('nextWeeklySessions — the counter accepts zero', () => {
  it('stepping down from one reaches zero and stays there', () => {
    expect(nextWeeklySessions(1, -1)).toBe(0);
    expect(nextWeeklySessions(0, -1)).toBe(0);
  });
  it('stepping up from zero adds the coach manual session', () => {
    expect(nextWeeklySessions(0, 1)).toBe(1);
    expect(nextWeeklySessions(2, 1)).toBe(3);
  });
});

describe('resolveCardioStrategyReasonAr — the decision reason in Arabic', () => {
  it('low daily movement reads as the steps-first reason, not the generic fat-loss note', () => {
    const reason = resolveCardioStrategyReasonAr([
      { code: 'FAT_LOSS_DOES_NOT_REQUIRE_CARDIO_SESSIONS' },
      { code: 'STEPS_ONLY_LOW_DAILY_MOVEMENT' },
    ]);
    expect(reason).toContain('أقل من 5000 خطوة');
  });
  it('unknown steps and high sport load have their own reasons', () => {
    expect(resolveCardioStrategyReasonAr([{ code: 'STEPS_ONLY_UNKNOWN_DAILY_STEPS' }])).toContain('غير مسجلة');
    expect(resolveCardioStrategyReasonAr([{ code: 'STEPS_ONLY_LOW_STEPS_WITH_HIGH_SPORT_LOAD' }])).toContain('الحمل الرياضي');
  });
  it('no recorded reason still says the upgrade is the coach decision', () => {
    expect(resolveCardioStrategyReasonAr([])).toContain('قرار يدوي للكوتش');
    expect(resolveCardioStrategyReasonAr(null)).toContain('قرار يدوي للكوتش');
  });
});

describe('wiring — tab and editor data', () => {
  it('the tab shows the banner, the reason and the review flag, with no invented modality', () => {
    const tab = read('frontend/src/pages/CoachEditor/components/CoachCardioHabitsTab.jsx');
    expect(tab).toContain('خطوات فقط — لا جلسات رسمية');
    expect(tab).toContain('strategy_reason_ar');
    expect(tab).toContain('راجع ترقية الكارديو');
    expect(tab).not.toContain('مشي على سير مائل (Incline Treadmill)');
    expect(tab).toContain('nextWeeklySessions');
  });
  it('the editor data derives sessions from the official plan and carries strategy + reason + flag', () => {
    const hook = read('frontend/src/pages/CoachEditor/hooks/useCoachEditorData.js');
    expect(hook).toContain('strategy_reason_ar');
    expect(hook).toContain('cardio_steps_review');
    expect(hook).toContain('resolveCardioStrategyReasonAr');
  });
  it('the weekly check-in form asks the actual steps optionally', () => {
    const form = read('frontend/src/pages/WeeklyCheckinForm.jsx');
    expect(form).toContain('متوسط خطواتك اليومية الفعلي');
    expect(form).toContain('average_daily_steps');
  });
});

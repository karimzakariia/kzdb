// @vitest-environment jsdom
// B31-P7 (C45): the client app has no session-completion counter — the
// retest (Batch 27) saw only session numbering ("جلسة 1 من 3") and the one
// training day from the check-in marked nowhere. The client saves a
// workout log per session (POST /workout-logs) but nothing ever read the
// logs back, so no counter could exist.
//
// The fix: a pure week-progress resolver over the saved log days, plus
// the counter on the workout tab (completed of planned sessions this
// week) and a check mark on the logged training days in the day strip.
// Only logged TRAINING days count — a log on a rest day never inflates
// the counter, and the count never exceeds the planned sessions.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';

import {
  resolveSessionDayInfo,
  resolveWeekSessionProgress,
} from '../frontend/src/pages/ClientInteractiveApp/utils/sessionDayInfo.js';
import WorkoutTab from '../frontend/src/pages/ClientInteractiveApp/components/WorkoutTab.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Trial persona: 3 sessions, Mon / Wed / Fri. Saturday-first buttons:
// 1 Sat, 2 Sun, 3 Mon, 4 Tue, 5 Wed, 6 Thu, 7 Fri.
const TRIAL_SESSIONS = [
  { scheduled_day: 'MONDAY' },
  { scheduled_day: 'WEDNESDAY' },
  { scheduled_day: 'FRIDAY' },
];
const TRIAL_REST = ['SATURDAY', 'SUNDAY', 'TUESDAY', 'THURSDAY'];

describe('B31-P7 C45: week session progress from saved log days', () => {
  it('counts only logged training days against the planned sessions', () => {
    const p = resolveWeekSessionProgress({
      sessions: TRIAL_SESSIONS, restDays: TRIAL_REST, completedDayNumbers: [3, 5],
    });
    expect(p.planned).toBe(3);
    expect(p.completed).toBe(2);
    expect(p.completedTrainingDays).toEqual([3, 5]);
  });

  it('a log on a rest day never inflates the counter', () => {
    const p = resolveWeekSessionProgress({
      sessions: TRIAL_SESSIONS, restDays: TRIAL_REST, completedDayNumbers: [3, 4, 5],
    });
    expect(p.completed).toBe(2);
    expect(p.completedTrainingDays).toEqual([3, 5]);
  });

  it('a day logged twice still counts once', () => {
    const p = resolveWeekSessionProgress({
      sessions: TRIAL_SESSIONS, restDays: TRIAL_REST, completedDayNumbers: [3, 3, 5],
    });
    expect(p.completed).toBe(2);
    expect(p.completedTrainingDays).toEqual([3, 5]);
  });

  it('a rest-day log next to a full training week still counts only the training days', () => {
    const p = resolveWeekSessionProgress({
      sessions: TRIAL_SESSIONS, restDays: TRIAL_REST, completedDayNumbers: [1, 3, 5, 7],
    });
    // Day 1 (Sat) is a rest day; 3 (Mon), 5 (Wed), 7 (Fri) are training.
    expect(p.completed).toBe(3);
    expect(p.completedTrainingDays).toEqual([3, 5, 7]);
  });

  it('no logs means zero completed, never an invented completion', () => {
    const p = resolveWeekSessionProgress({
      sessions: TRIAL_SESSIONS, restDays: TRIAL_REST, completedDayNumbers: [],
    });
    expect(p).toEqual({ planned: 3, completed: 0, completedTrainingDays: [] });
  });

  it('no sessions means no counter at all', () => {
    const p = resolveWeekSessionProgress({
      sessions: [], restDays: null, completedDayNumbers: [3],
    });
    expect(p).toEqual({ planned: 0, completed: 0, completedTrainingDays: [] });
  });

  it('sequence mode (no scheduled weekdays) counts logged days, capped at planned', () => {
    const p = resolveWeekSessionProgress({
      sessions: [{}, {}, {}], restDays: null, completedDayNumbers: [1, 2, 3, 4],
    });
    expect(p.planned).toBe(3);
    expect(p.completed).toBe(3);
  });
});

describe('B31-P7 C45: the workout tab shows the counter', () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const renderTab = (progress) => {
    const sessionDayInfo = resolveSessionDayInfo({
      sessions: TRIAL_SESSIONS, restDays: TRIAL_REST, selectedDay: 3,
    });
    act(() => {
      root.render(React.createElement(WorkoutTab, {
        trainingWeeks: [],
        currentTrainingWeek: 1,
        setCurrentTrainingWeek: () => {},
        selectedWeekData: null,
        workoutSession: { title: 'اليوم التدريبي 1', exercises: [], warmupProtocol: '' },
        sessionDayInfo,
        dailyReadiness: 'OPTIMAL',
        handleSetDailyReadiness: () => {},
        clientData: {},
        prehabCompleted: false,
        setPrehabCompleted: () => {},
        cardioPrescription: null,
        cardioAdvisories: [],
        setExerciseSwapTarget: () => {},
        handleToggleExerciseCompleted: () => {},
        setActiveVideoExercise: () => {},
        selectedDay: 3,
        setSelectedDay: () => {},
        progression: null,
        isDeloadActive: false,
        sessionProgress: progress,
      }));
    });
    return container.textContent;
  };

  it('shows "أنجزت 1 من 3 جلسات هذا الأسبوع" for one logged training day', () => {
    const text = renderTab({ planned: 3, completed: 1, completedTrainingDays: [3] });
    expect(text).toContain('أنجزت 1 من 3 جلسات هذا الأسبوع');
  });

  it('shows the all-done line when every planned session is logged', () => {
    const text = renderTab({ planned: 3, completed: 3, completedTrainingDays: [3, 5, 7] });
    expect(text).toContain('أكملت كل جلسات هذا الأسبوع');
  });

  it('shows zero completed honestly when nothing is logged', () => {
    const text = renderTab({ planned: 3, completed: 0, completedTrainingDays: [] });
    expect(text).toContain('أنجزت 0 من 3 جلسات هذا الأسبوع');
  });

  it('shows no counter when there is no plan to count against', () => {
    const text = renderTab(null);
    expect(text).not.toContain('جلسات هذا الأسبوع');
  });
});

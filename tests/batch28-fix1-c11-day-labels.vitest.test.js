import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { resolveSessionDayInfo } from "../frontend/src/pages/ClientInteractiveApp/utils/sessionDayInfo.js";
import { adaptSessionToInteractiveWorkout } from "../frontend/src/pages/ClientInteractiveApp/utils/programAdapters.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

// B28-F1 (C11 remainder) — the training-day cards showed the rest header.
// Live evidence (Batch 27 re-test, client 1001's new plan): a training day
// (Mon/Wed/Fri) showed the green "يوم راحة واستشفاء" header with a "راحة"
// badge while its title and session line said "اليوم التدريبي 1 / جلسة 1
// من 3" — the day-type labels contradicted each other on the same card.

// --- 1. The rest flag must not survive switching to a training day --------
describe("B28-F1 C11: a training session is never a rest day", () => {
  const restSession = {
    is_rest_day: true,
    title: "يوم راحة واستشفاء",
    exercises: [],
    warmupProtocol: "",
  };
  const trainingSession = {
    session_name: "اليوم التدريبي 1",
    scheduled_day: "MONDAY",
    exercises: [
      {
        id: "BARBELL_BACK_SQUAT",
        code: "BARBELL_BACK_SQUAT",
        prescription: { sets: 3, target_min: 8, target_max: 10, rest_seconds: 90, target_rir: 2 },
      },
    ],
  };

  it("the adapted training session spells out is_rest_day: false", () => {
    const adapted = adaptSessionToInteractiveWorkout(trainingSession, 0, null);
    expect(adapted).not.toBeNull();
    expect(adapted.exercises.length).toBe(1);
    expect(adapted.is_rest_day).toBe(false);
  });

  it("merging a training session over a rest session clears the rest flag (the hook's exact merge)", () => {
    const adapted = adaptSessionToInteractiveWorkout(trainingSession, 0, null);
    // The hook does setWorkoutSession(prev => ({ ...prev, ...adapted })).
    const merged = { ...restSession, ...adapted };
    expect(merged.is_rest_day).toBe(false);
    expect(merged.title).toBe("اليوم التدريبي 1");
    expect(merged.exercises.length).toBe(1);
  });
});

// --- 2. The day-map the label reads (trial persona: Mon/Wed/Fri) ---------
describe("B28-F1 C11: day-map for the trial persona plan", () => {
  // Saturday-first buttons: 1 Sat, 2 Sun, 3 Mon, 4 Tue, 5 Wed, 6 Thu, 7 Fri.
  const sessions = [
    { scheduled_day: "MONDAY" },
    { scheduled_day: "WEDNESDAY" },
    { scheduled_day: "FRIDAY" },
  ];
  const restDays = ["TUESDAY", "THURSDAY", "SATURDAY", "SUNDAY"];

  it("training days are Mon/Wed/Fri with session 1/2/3, never rest", () => {
    expect(resolveSessionDayInfo({ sessions, restDays, selectedDay: 3 })).toEqual(
      { sessionIndex: 0, sessionCount: 3, isRepeat: false, isRestDay: false },
    );
    expect(resolveSessionDayInfo({ sessions, restDays, selectedDay: 5 })).toEqual(
      { sessionIndex: 1, sessionCount: 3, isRepeat: false, isRestDay: false },
    );
    expect(resolveSessionDayInfo({ sessions, restDays, selectedDay: 7 })).toEqual(
      { sessionIndex: 2, sessionCount: 3, isRepeat: false, isRestDay: false },
    );
  });

  it("rest days are Tue/Thu/Sat/Sun", () => {
    for (const day of [1, 2, 4, 6]) {
      expect(resolveSessionDayInfo({ sessions, restDays, selectedDay: day }).isRestDay).toBe(true);
    }
  });

  it("the same map holds when stored rest_days is missing (complement of the scheduled weekdays)", () => {
    expect(resolveSessionDayInfo({ sessions, restDays: null, selectedDay: 3 }).isRestDay).toBe(false);
    expect(resolveSessionDayInfo({ sessions, restDays: null, selectedDay: 7 }).isRestDay).toBe(false);
    expect(resolveSessionDayInfo({ sessions, restDays: null, selectedDay: 1 }).isRestDay).toBe(true);
    expect(resolveSessionDayInfo({ sessions, restDays: null, selectedDay: 4 }).isRestDay).toBe(true);
  });

  it("a sequence-mode plan (no scheduled weekday, no rest days) invents no rest day", () => {
    const sequence = [{}, {}, {}];
    for (let day = 1; day <= 7; day++) {
      expect(resolveSessionDayInfo({ sessions: sequence, restDays: null, selectedDay: day }).isRestDay).toBe(false);
    }
  });
});

// --- 3. The banner label has one source: the day-map -----------------------
describe("B28-F1 C11: the workout banner reads the day-map, not a stale session flag", () => {
  it("WorkoutTab derives the rest header from sessionDayInfo when it exists", () => {
    const src = read("frontend/src/pages/ClientInteractiveApp/components/WorkoutTab.jsx");
    expect(src).toContain("sessionDayInfo ? sessionDayInfo.isRestDay === true");
    expect(src).not.toContain(
      "sessionDayInfo?.isRestDay === true || workoutSession?.is_rest_day === true",
    );
  });
});

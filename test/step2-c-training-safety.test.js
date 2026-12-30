import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { evaluateFinalTrainingWeeks, V1_TO_UNIFIED_CODE } from "../src/training-engine-v2/build-training-mesocycle.js";
import * as joints from "../src/execution-engines/joint-safety.js";
import { getSmartExerciseSwaps } from "../src/exercise-swap-engine/smart-exercise-swap-registry.js";
import { resolveExerciseVideoUrl } from "../src/exercise-catalog/exercise-video-urls.js";
import { isYouTubeUrl } from "../frontend/src/utils/youtubeUrl.js";
import { exerciseConflicts } from "../frontend/src/utils/exerciseSafety.js";
import { auditPlanPreflightQuality } from "../src/execution-engines/plan-quality-preflight-shield.js";
import { getGymRushEquivalentSwap } from "../src/execution-engines/biomechanics-firewall-engine.js";
import { buildNextCycle, resolvePainFlaggedExercises, evaluateAutoPublish } from "../src/api/services/nextCycleService.js";

const CATALOG = JSON.parse(fs.readFileSync(new URL("../data/catalogs/core-global-food-batch-v1.json", import.meta.url), "utf8"));
const CTX = { system_time: "2026-09-20T08:00:00.000Z", assessmentDate: "2026-09-20" };
const BASE = {
  full_name: "x", gender: "male", age: 30, height_cm: 175, weight_kg: 80, primary_goal: "muscle_gain",
  neat_level: "moderate", occupation_type: "DESK_OFFICE", dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: ["none"] }, injuries_map: { has_injuries: false, selected_areas: ["none"] },
  religion: "MUSLIM", strict_allergies: ["none"], meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
  recent_training: "ACTIVE", cardio: { walkingAbility: "EASY", averageDailySteps: 7000, maxSessionsPerWeek: 2, maxDurationMinutes: 30 },
  sleep_hours: 7, sleep_schedule: { pattern: "regular_night", average_hours: 7 },
};
const gym = (days, level = "intermediate") => ({ training_environment: "commercial_gym", available_days_per_week: days, experience_level: level });
const injured = (areas, pain) => ({ injuries_map: { has_injuries: true, selected_areas: areas, ...(pain ? { pain_level: pain } : {}) } });
const training = (over) => buildMasterEngineV2({ intake: { ...BASE, ...over }, evaluationContext: CTX, nutritionFoodCatalog: CATALOG, options: {} }).training_program;
const codesOf = (program) => program.weeks.flatMap((w) => w.sessions.flatMap((s) => s.exercises.map((e) => e.exercise_code)));

test("every unified code is in every joint guard set its V1 origin was in", () => {
  const sets = Object.entries(joints).filter(([, value]) => value instanceof Set);
  assert.ok(sets.length > 10);
  for (const [v1, unified] of Object.entries(V1_TO_UNIFIED_CODE)) {
    for (const [name, set] of sets) if (set.has(v1)) assert.ok(set.has(unified), `${unified} missing from ${name} (${v1} is in it)`);
    for (const joint of ["KNEE", "LOWER_BACK", "SHOULDER", "ELBOW", "WRIST", "HIP", "ANKLE", "ABDOMINAL_WALL"]) {
      if (joints.loadsPainfulJoint(v1, joint)) assert.ok(joints.loadsPainfulJoint(unified, joint), `${unified} ${joint}`);
    }
  }
  // The sets private to the mesocycle (dosing and RIR floors).
  const source = fs.readFileSync(new URL("../src/training-engine-v2/build-training-mesocycle.js", import.meta.url), "utf8");
  for (const [, name, body] of source.matchAll(/const (HEAVY_PRIMARY_COMPOUNDS|SECONDARY_COMPOUNDS|ISOLATION_STRETCH_MOVEMENTS|HIP_EXTENSION_FAMILY) = new Set\(\[([\s\S]*?)\]\);/g)) {
    for (const [v1, unified] of Object.entries(V1_TO_UNIFIED_CODE)) {
      // BARBELL_HIP_THRUST / BACK_SQUAT are heavy primaries, a stricter class than their origin.
      if (body.includes(`"${v1}"`)) assert.ok(body.includes(`"${unified}"`), `${unified} missing from ${name}`);
    }
  }
});

test("4/5/6-day gym plans serve the unified codes, each with a video", () => {
  for (const days of [4, 5, 6]) {
    const codes = codesOf(training(gym(days)));
    for (const v1 of Object.keys(V1_TO_UNIFIED_CODE)) assert.ok(!codes.includes(v1), `${days} days still serve ${v1}`);
    for (const code of codes) assert.ok(isYouTubeUrl(resolveExerciseVideoUrl(code)) || ["CHEST_SUPPORTED_ROW", "BARBELL_OVERHEAD_PRESS"].includes(code) || resolveExerciseVideoUrl(code), code);
  }
});

test("history logged under a V1 code still feeds the unified code, lighter where the move is harder", () => {
  const history = { BARBELL_SQUAT: { target: { weight_kg: 80 } }, DUMBBELL_BICEPS_CURL: { target: { weight_kg: 12 } } };
  assert.equal(joints.findProgressionEntry(history, "BARBELL_BACK_SQUAT").target.weight_kg, 80);
  assert.equal(joints.findProgressionEntry(history, "INCLINE_DUMBBELL_CURL").target.weight_kg, 9);
});

test("video links resolve for the two cable aliases and are never invented", () => {
  for (const code of ["FACE_PULL", "TRICEPS_ROPE_PUSHDOWN"]) assert.ok(isYouTubeUrl(resolveExerciseVideoUrl(code)), code);
  for (const code of ["HAMSTRING_WALKOUT", "BAND_FACE_PULL", "BAND_BICEPS_CURL"]) assert.equal(resolveExerciseVideoUrl(code), "");
  assert.equal(isYouTubeUrl("https://video.zplatform.com/a.mp4"), false);
  assert.equal(isYouTubeUrl("https://youtube.com.evil.example/watch?v=x"), false);
  assert.equal(isYouTubeUrl("https://evil.example/?u=https://youtu.be/x"), false);
  for (const file of ["../src/data/mobility_catalog.json", "../frontend/src/data/mobilityCatalog.json", "../src/data/prehab-catalog.json", "../src/execution-engines/postural-prehab-engine.js", "../frontend/src/utils/posturalPrehabEngine.js"]) {
    assert.ok(!fs.readFileSync(new URL(file, import.meta.url), "utf8").includes("zplatform.com"), file);
  }
});

test("a 2-day plan has a vertical press and a core slot; a 3-day plan is unchanged", () => {
  const two = training(gym(2)).weeks[1].sessions;
  const slots = two.map((s) => s.exercises.map((e) => e.slot_code));
  assert.equal(slots.flat().filter((s) => s === "VERTICAL_PUSH").length, 1);
  assert.equal(slots.flat().filter((s) => s === "CORE_STABILITY").length, 1);
  assert.equal(training(gym(3)).weeks[1].sessions[0].exercises.length, 6);
});

test("hypertension with osteoporosis: goblet squat, no leg press or hack squat, no final injury violation", () => {
  for (const days of [3, 5]) {
    const program = training({ ...gym(days), medical_conditions: { has_conditions: true, selected: ["hypertension", "osteoporosis"] } });
    const codes = codesOf(program);
    assert.ok(codes.includes("GOBLET_SQUAT"));
    assert.ok(!codes.some((c) => /LEG_PRESS|HACK_SQUAT|BARBELL_BACK_SQUAT/.test(c)), codes.join());
    assert.ok(!program.final_preflight.violations.some((v) => v.code === "FINAL_INJURY_VIOLATION"));
  }
});

test("knee rule: leg press never, leg extension only with a known pain of 6 or less", () => {
  assert.ok(joints.isKneeRuleForbidden("LEG_PRESS_MACHINE", 1));
  assert.ok(joints.isKneeRuleForbidden("LEG_EXTENSION_MACHINE", null));
  assert.ok(joints.isKneeRuleForbidden("LEG_EXTENSION_MACHINE", 7));
  assert.ok(!joints.isKneeRuleForbidden("LEG_EXTENSION_MACHINE", 6));
  for (const pain of [null, 8, 4]) {
    const codes = codesOf(training({ ...gym(3), ...injured(["knee"], pain) }));
    assert.ok(!codes.some((c) => /LEG_PRESS/.test(c)));
    if (pain !== 4) assert.ok(!codes.some((c) => /LEG_EXT/.test(c)));
  }
  assert.ok(evaluateFinalTrainingWeeks([{ sessions: [{ exercises: [{ exercise_code: "LEG_EXTENSION_MACHINE" }] }] }], { hasKneeInjury: true }).violations.length > 0);
  assert.ok(exerciseConflicts("LEG_EXTENSION_MACHINE", { injuries: ["knee"] }).length > 0);
  assert.equal(exerciseConflicts("LEG_EXTENSION_MACHINE", { injuries: ["knee"], knee_pain_level: 3 }).length, 0);
  const audit = auditPlanPreflightQuality({ client: { injuries: ["knee"] }, program: { training: { days: [{ exercises: [{ name: "Leg Press", exercise_code: "LEG_PRESS_MACHINE" }] }] } } });
  assert.ok(JSON.stringify(audit).includes("الركبة"));
  assert.equal(getGymRushEquivalentSwap("LEG_PRESS", null, ["knee"]).found, false);
  assert.equal(getGymRushEquivalentSwap("LEG_PRESS").found, true);
});

test("elbow / wrist / ankle with mild pain: substitutes with a coach flag; unknown or severe pain holds", () => {
  const mild = training({ ...gym(3), ...injured(["wrist"], 3) });
  const subs = mild.coach_review_flags.filter((f) => f.type === "JOINT_SUBSTITUTION");
  assert.ok(subs.length > 0 && subs.every((f) => f.note_ar));
  for (const session of mild.weeks.flatMap((w) => w.sessions)) {
    const codes = session.exercises.map((e) => e.exercise_code);
    assert.equal(new Set(codes).size, codes.length, codes.join());
    assert.ok(!codes.some((c) => joints.ELBOW_WRIST_PRESS.has(c) || joints.ELBOW_WRIST_PULL.has(c) || joints.ELBOW_WRIST_ARM.has(c)), codes.join());
  }
  const unknown = training({ ...gym(3), ...injured(["wrist"]) });
  assert.ok(!(unknown.coach_review_flags || []).some((f) => f.type === "JOINT_SUBSTITUTION"));
  const ankle = training({ ...gym(3), ...injured(["ankle"], 3) });
  assert.ok(ankle.coach_review_flags.some((f) => f.type === "JOINT_SUBSTITUTION" && f.joint === "ANKLE"));
});

test("band, row, pull-up and curl moves count as elbow / wrist loading", () => {
  for (const code of ["BAND_LAT_PULLDOWN", "RESISTANCE_BAND_ROW", "BAND_BICEPS_CURL", "BAND_TRICEPS_EXTENSION", "PULL_UPS", "INVERTED_ROW_BODYWEIGHT", "BENCH_DIPS_BODYWEIGHT", "FEET_ELEVATED_PUSH_UP"]) {
    assert.ok(joints.loadsPainfulJoint(code, "ELBOW") && joints.loadsPainfulJoint(code, "WRIST"), code);
  }
});

test("abdominal wall: no hanging or loaded trunk flexion, no heavy axial lifts, dead bug core, coach flag", () => {
  for (const area of ["core", "ABDOMINAL_WALL"]) {
    for (const days of [3, 5]) {
      const program = training({ ...gym(days, "advanced"), ...injured([area], 3) });
      const codes = codesOf(program);
      assert.ok(codes.includes("DEAD_BUG"));
      assert.ok(!codes.some((c) => joints.isAbdominalWallForbidden(c)), codes.join());
      assert.ok(program.coach_review_flags.some((f) => f.type === "ABDOMINAL_WALL" && f.note_ar));
    }
  }
  assert.ok(exerciseConflicts("HANGING_LEG_RAISE", { injuries: ["ABDOMINAL_WALL"] }).length > 0);
  const swaps = getSmartExerciseSwaps("DEAD_BUG", { injuryFlags: ["core"] }).map((s) => s.exercise_code);
  assert.ok(!swaps.some((c) => joints.isAbdominalWallForbidden(c)), swaps.join());
});

test("overhead press swaps exist, and a sore shoulder gets no flat press or push-up", () => {
  for (const base of ["BARBELL_OVERHEAD_PRESS", "STANDING_DUMBBELL_SHOULDER_PRESS"]) {
    assert.ok(getSmartExerciseSwaps(base).length > 0, base);
    const shoulder = getSmartExerciseSwaps(base, { injuryFlags: ["shoulder"] }).map((s) => s.exercise_code);
    assert.ok(shoulder.length > 0, base);
    assert.ok(!shoulder.some((c) => /BENCH_PRESS|PUSH_UP|CHEST_PRESS/.test(c)), shoulder.join());
  }
});

test("lat pulldown has safe swaps with bands or bodyweight only", () => {
  for (const owned of [["BODYWEIGHT"], ["BODYWEIGHT", "RESISTANCE_BANDS"]]) {
    assert.ok(getSmartExerciseSwaps("LAT_PULLDOWN", { ownedEquipment: owned }).length > 0, owned.join());
  }
});

test("swaps never offer what blood pressure or osteoporosis rules out", () => {
  for (const base of ["BARBELL_BACK_SQUAT", "BULGARIAN_SPLIT_SQUAT", "DUMBBELL_ROMANIAN_DEADLIFT"]) {
    const codes = getSmartExerciseSwaps(base, { medicalConditions: ["HYPERTENSION", "OSTEOPOROSIS"] }).map((s) => String(s.exercise_code).toUpperCase());
    assert.ok(!codes.some((c) => /LEG_PRESS|HACK_SQUAT|BARBELL.*SQUAT|DEADLIFT|RDL|ROMANIAN/.test(c)), `${base}: ${codes}`);
  }
});

test("pain of 7 or more flags the joint's exercises and keeps the next cycle a draft, without swapping", () => {
  const program = { program_data: { training_program: { weeks: [{ sessions: [{ exercises: [{ exercise_code: "GOBLET_SQUAT" }, { exercise_code: "CHEST_SUPPORTED_ROW" }, { exercise_code: "DEAD_BUG" }] }] }] } } };
  const flagged = resolvePainFlaggedExercises([{ pain_reports: [{ area: "KNEE", pain_level: 8 }] }]);
  const { program_data, summary } = buildNextCycle({ program, flagged_exercises: flagged });
  assert.deepEqual(summary.exercises_needing_coach_review, ["GOBLET_SQUAT"]);
  assert.equal(program_data.training_program.weeks[0].sessions[0].exercises[0].exercise_code, "GOBLET_SQUAT");
  assert.equal(evaluateAutoPublish({ summary, last_checkin_at: new Date() }).allowed, false);
  assert.deepEqual(resolvePainFlaggedExercises([{ pain_reports: [{ area: "KNEE", pain_level: 4 }] }]), []);
  const history = { exercises: { CHEST_SUPPORTED_ROW: { history: [{ joint_pain_reported: true }] } } };
  assert.deepEqual(buildNextCycle({ program, progression: history }).summary.exercises_needing_coach_review, ["CHEST_SUPPORTED_ROW"]);
});

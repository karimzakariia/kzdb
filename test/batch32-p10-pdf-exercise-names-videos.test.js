import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { getExerciseDisplayNames } from "../frontend/src/utils/exerciseTranslator.js";
import { resolveExerciseVideoUrl } from "../src/exercise-catalog/exercise-video-urls.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));

// The trial persona: man, 28y, 92 kg, 178 cm, fat loss + shape, gym 3x/week
// intermediate, ~8000 steps/day (same intake as batch26b-cardio-derivation).
const PERSONA_INTAKE = {
  gender: "male", age: "28", height_cm: "178", weight_kg: "92",
  circumferences: { neck_cm: "38", waist_cm: "100", hips_cm: "102" },
  primary_goal: "recomposition", neat_level: "moderate", occupation_type: "DESK_OFFICE", dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: ["none"] }, injuries_map: { has_injuries: false, selected_areas: ["none"] },
  religion: "MUSLIM", strict_allergies: ["none"], meal_structure: { meals_count: "4_meals", intermittent_fasting: "none" },
  training_environment: "commercial_gym", training_logistics: { days_per_week: 3, experience_level: "intermediate" }, recent_training: "ACTIVE",
  cardio: { walkingAbility: "EASY", averageDailySteps: 8000 },
};

function enginePlan() {
  return JSON.parse(JSON.stringify(buildMasterEngineV2({
    intake: PERSONA_INTAKE,
    evaluationContext: { system_time: "2026-10-01T08:00:00.000Z", assessmentDate: "2026-10-01" },
    nutritionFoodCatalog: CATALOG,
    options: {},
  })));
}

function week1Exercises() {
  const plan = enginePlan();
  const sessions = plan.training_program.weeks[0].sessions;
  assert.equal(sessions.length, 3, "trial persona trains 3 days/week");
  const exercises = sessions.flatMap((s) => s.exercises || []);
  assert.equal(exercises.length, 20, "week 1 has 20 exercises (the Batch 27 PDF count)");
  return exercises;
}

// The 6 trial-persona codes that exist in NO video catalog in the repo
// (not as id, code or alias in src/data/exercises-catalog.json, and not in
// the admin seed list). They genuinely have no video — the engine must not
// invent a link for them.
// B39: the former no-video codes are all linked now, so this list is empty
// and the test below asserts the linked behaviour instead.
const NO_VIDEO_CODES = [];
const FORMER_NO_VIDEO_CODES = [
  "BARBELL_BENCH_PRESS",
  "BARBELL_OVERHEAD_PRESS",
  "CHEST_SUPPORTED_ROW",
  "LAT_PULLDOWN",
  "SEATED_LEG_CURL",
  "STANDING_CALF_RAISE",
];

test("B32-P10: no exercise name is doubled in the PDF display names", () => {
  const exercises = week1Exercises();
  for (const ex of exercises) {
    const names = getExerciseDisplayNames(ex);
    assert.notEqual(
      names.nameEn, names.nameAr,
      `${ex.code}: the Arabic line must not repeat the English name (was "${names.nameEn}" twice)`
    );
    assert.match(
      names.nameAr, /[\u0600-\u06FF]/,
      `${ex.code}: the Arabic line must be real Arabic, not the English title`
    );
  }
});

test("B32-P10: the MACHINE_CHEST_PRESS doubling from the Batch 27 re-test is gone", () => {
  const exercises = week1Exercises();
  const chestPress = exercises.find((ex) => ex.code === "MACHINE_CHEST_PRESS");
  assert.ok(chestPress, "trial plan contains MACHINE_CHEST_PRESS");
  const names = getExerciseDisplayNames(chestPress);
  assert.notEqual(names.nameEn, names.nameAr);
  assert.match(names.nameAr, /[\u0600-\u06FF]/);
});

test("B32-P10: every exercise that has a video in the catalog carries its link", () => {
  const exercises = week1Exercises();
  const withVideo = exercises.filter((ex) => ex.video_url);
  // B39 linked every plan code: all 20 trial exercises carry a video.
  assert.equal(withVideo.length, 20, "20 of 20 trial exercises have a catalog video");
  for (const ex of withVideo) {
    assert.equal(
      ex.video_url, resolveExerciseVideoUrl(ex.code),
      `${ex.code}: the plan must carry the catalog video URL`
    );
    assert.match(ex.video_url, /^https:\/\/www\.youtube\.com\/watch\?v=[\w-]+$/, `${ex.code}: video link must be a real YouTube watch URL`);
  }
});

test("B32-P10: exercises with no video anywhere carry no invented link", () => {
  const exercises = week1Exercises();
  for (const code of FORMER_NO_VIDEO_CODES) {
    const ex = exercises.find((e) => e.code === code);
    assert.ok(ex, `trial plan contains ${code}`);
    assert.match(ex.video_url, /^https:\/\/www\.youtube\.com\/watch\?v=/, `${code} now carries a catalog video`);
    assert.equal(resolveExerciseVideoUrl(code), ex.video_url, `${code} resolves to its catalog URL`);
  }
});

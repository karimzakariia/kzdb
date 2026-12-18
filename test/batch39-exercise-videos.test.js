import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveExerciseVideoUrl } from "../src/exercise-catalog/exercise-video-urls.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const A = fs.readFileSync(path.join(ROOT, "data/settings/exercises_catalog.json"), "utf8");
const B = fs.readFileSync(path.join(ROOT, "src/data/exercises-catalog.json"), "utf8");
const catalog = JSON.parse(A);

test("B39 videos: catalog mirrors are byte-identical", () => {
  assert.equal(A, B);
});

test("B39 videos: every entry has a YouTube URL whose id matches video_id", () => {
  for (const e of catalog) {
    assert.match(e.video_url, /^https:\/\/www\.youtube\.com\/watch\?v=[\w-]+$/, e.id);
    assert.equal(e.video_url, `https://www.youtube.com/watch?v=${e.video_id}`, e.id);
  }
});

test("B39 videos: zero duplicate video URLs across different exercises", () => {
  const seen = new Map();
  for (const e of catalog) {
    assert.ok(!seen.has(e.video_url), `${e.id} shares a video with ${seen.get(e.video_url)}`);
    seen.set(e.video_url, e.id);
  }
});

test("B39 videos: every plan code resolves to a video (zero without)", () => {
  const codes = [
    "BARBELL_BENCH_PRESS", "BARBELL_OVERHEAD_PRESS", "CHEST_SUPPORTED_ROW",
    "LAT_PULLDOWN", "SEATED_LEG_CURL", "STANDING_CALF_RAISE", "GLUTE_BRIDGE",
    "INCLINE_PUSH_UP", "DUMBBELL_GLUTE_BRIDGE", "STANDING_DUMBBELL_SHOULDER_PRESS",
    "SIDE_LYING_LATERAL_RAISE", "SUPINATED_INVERTED_ROW", "DUMBBELL_TRICEPS_KICKBACK",
    ...catalog.map((e) => e.id),
  ];
  for (const code of codes) {
    assert.match(resolveExerciseVideoUrl(code), /^https:\/\/www\.youtube\.com\/watch\?v=/, code);
  }
});

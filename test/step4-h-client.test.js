// Step 4, group H: swaps under an elbow or wrist injury, equipment the client owns, and swap videos.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { getSmartExerciseSwaps, SMART_EXERCISE_SWAP_REGISTRY } from "../src/exercise-swap-engine/smart-exercise-swap-registry.js";

const catalog = JSON.parse(fs.readFileSync(new URL("../src/data/exercises-catalog.json", import.meta.url), "utf8"));
const CODES = [...new Set([...Object.keys(SMART_EXERCISE_SWAP_REGISTRY), ...catalog.map((e) => String(e.id || "").toUpperCase()), "DEAD_BUG"])].filter(Boolean);
const BODY = ["BODYWEIGHT"];
const BANDS = ["BODYWEIGHT", "RESISTANCE_BANDS"];
const MINIMAL = ["DUMBBELLS", "RESISTANCE_BANDS", "BODYWEIGHT"];
const HOME_GYM = ["DUMBBELLS", "ADJUSTABLE_BENCH", "RESISTANCE_BANDS", "BODYWEIGHT"];
const GYM = ["DUMBBELLS", "BARBELL_AND_PLATES", "CABLE_STATION", "SELECTORIZED_MACHINES", "ROMAN_CHAIR", "BODYWEIGHT"];

const offered = (ownedEquipment, injuryFlags = [], codes = CODES) => [...new Set(codes.flatMap((code) =>
  getSmartExerciseSwaps(code, { environment: "GYM", ownedEquipment, injuryFlags }).map((s) => String(s.exercise_code).toUpperCase())))];

test("a dead bug is never swapped for the ab wheel or a bird dog with an elbow or wrist injury", () => {
  for (const owned of [BODY, GYM]) {
    for (const injury of ["elbow_wrist", "الرسغ"]) {
      assert.deepEqual(offered(owned, [injury], ["DEAD_BUG"]).filter((c) => /AB_WHEEL|BIRD_DOG/.test(c)), []);
    }
  }
});

test("no swap needs a wheel or a ball the client does not own", () => {
  for (const owned of [BODY, BANDS, MINIMAL, HOME_GYM]) {
    assert.deepEqual(offered(owned).filter((c) => /AB_WHEEL|SWISS_BALL/.test(c)), []);
  }
  assert.ok(offered(GYM).includes("AB_WHEEL_ROLLOUT"));
});

test("elbow, shoulder and lower back lose the movements that load them, and keep leg and trunk work", () => {
  for (const owned of [BODY, BANDS, MINIMAL, HOME_GYM, GYM]) {
    assert.deepEqual(offered(owned, ["elbow_wrist"]).filter((c) => /ROLLOUT|BIRD_DOG|CAPTAINS|CHEST_FLY|CABLE_FLY|CROSSOVER|PEC_DECK_MACHINE|OVERHEAD_EXTENSION|CROSS_EXTENSION/.test(c)), []);
    assert.deepEqual(offered(owned, ["shoulder"]).filter((c) => /PUSH_?UP|LATERAL_RAISE|ROLLOUT|INCLINE_.*PRESS|CAPTAINS/.test(c)), []);
    assert.deepEqual(offered(owned, ["spine_back"]).filter((c) => /ROLLOUT|CRUNCH|LEG_RAISE(?!.*LATERAL)/.test(c)), []);
  }
  const elbow = offered(BODY, ["elbow_wrist"]);
  for (const code of ["DEAD_BUG", "BODYWEIGHT_AIR_SQUAT", "BODYWEIGHT_GLUTE_BRIDGE", "BODYWEIGHT_SPLIT_SQUAT"]) assert.ok(elbow.includes(code), code);
});

test("a swap carries its own catalogue video, and none when the catalogue has none", () => {
  const byId = new Map(catalog.flatMap((e) => [e.id, e.code, ...(e.aliases || [])].filter(Boolean).map((k) => [String(k).toUpperCase(), e])));
  let withVideo = 0;
  for (const code of CODES) {
    for (const swap of getSmartExerciseSwaps(code, { environment: "GYM", ownedEquipment: GYM })) {
      const record = byId.get(String(swap.exercise_code).toUpperCase());
      assert.equal(typeof swap.video_url, "string", swap.exercise_code);
      if (record?.video_url || record?.video_id) {
        assert.ok(swap.video_url, swap.exercise_code);
        withVideo += 1;
      } else assert.equal(swap.video_url, "", swap.exercise_code);
    }
  }
  assert.ok(withVideo > 0);
});

// Step 4, group D: exercise swaps under joint injuries, the CSP frame rule and the training time.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { getSmartExerciseSwaps } from "../src/exercise-swap-engine/index.js";
import { SMART_EXERCISE_SWAP_REGISTRY } from "../src/exercise-swap-engine/smart-exercise-swap-registry.js";
import { getGymRushEquivalentSwap, GYM_RUSH_EQUIVALENCE_CATALOG, ownedEquipmentForSetup } from "../src/execution-engines/biomechanics-firewall-engine.js";
import { loadsPainfulJoint, realInjuries } from "../src/execution-engines/joint-safety.js";
import { securityHeaders } from "../src/api/middlewares/securityHeaders.js";
import { logWorkout } from "../src/api/controllers/checkin.controller.js";
import { User, WorkoutLog } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

const catalog = JSON.parse(fs.readFileSync(new URL("../src/data/exercises-catalog.json", import.meta.url), "utf8"));
const CODES = [...new Set([...Object.keys(SMART_EXERCISE_SWAP_REGISTRY), ...catalog.map((e) => String(e.id || e.code || "").toUpperCase()),
  "DEAD_BUG", "PUSH_UPS_STANDARD", "LAT_PULLDOWN"])].filter(Boolean);
const ARM_WORK = /PUSH_?UP|PLANK|DIPS|PULLDOWN|PULL_?UP|(^|_)ROWS?($|_)|BENCH_PRESS|SHOULDER_PRESS|BICEPS|TRICEPS/;

for (const injury of ["elbow_wrist", "ELBOW_WRIST", "الكوع", "الرسغ"]) {
  test(`no swap loads the elbow or wrist, planks included (${injury})`, () => {
    const leaks = [];
    for (const code of CODES) {
      for (const environment of ["GYM", "BANDS"]) {
        for (const swap of getSmartExerciseSwaps(code, { environment, injuryFlags: [injury] })) {
          const next = String(swap.exercise_code).toUpperCase();
          if (ARM_WORK.test(next) || loadsPainfulJoint(next, "ELBOW")) leaks.push(`${code} -> ${next}`);
        }
      }
    }
    assert.deepEqual([...new Set(leaks)], []);
  });
}

test("no swap offers what the generator's shared rule forbids for that joint", () => {
  const leaks = [];
  for (const joint of ["KNEE", "LOWER_BACK", "SHOULDER"]) {
    for (const code of CODES) {
      for (const swap of getSmartExerciseSwaps(code, { environment: "GYM", injuryFlags: [joint] })) {
        if (loadsPainfulJoint(swap.exercise_code, joint)) leaks.push(`${joint}: ${code} -> ${swap.exercise_code}`);
      }
    }
  }
  assert.deepEqual(leaks, []);
});

test("a calf raise is never swapped with the shin, and no movement is listed twice", () => {
  const calf = getSmartExerciseSwaps("BODYWEIGHT_STANDING_CALF_RAISE", { environment: "BANDS" });
  assert.deepEqual(calf.filter((s) => /TIBIALIS/.test(s.exercise_code)), []);
  const names = getSmartExerciseSwaps("DEAD_BUG", { environment: "BANDS" }).map((s) => String(s.name_en).toLowerCase());
  assert.equal(new Set(names).size, names.length);
});

test("the gym rush card respects elbow, wrist and shoulder, and fails closed", () => {
  const all = ownedEquipmentForSetup("commercial_gym");
  for (const machine of Object.keys(GYM_RUSH_EQUIVALENCE_CATALOG)) {
    for (const injury of ["الكوع", "elbow_wrist"]) {
      const result = getGymRushEquivalentSwap(machine, all, [injury]);
      if (result.found) assert.doesNotMatch(result.swap_id, /pulldown|row|press/, `${machine} -> ${result.swap_id}`);
    }
    assert.equal(getGymRushEquivalentSwap(machine, all, ["إصابة غير معروفة"]).found, false, machine);
  }
  assert.equal(getGymRushEquivalentSwap("PEC_DECK_FLY", all, ["الكتف"]).found, false);
  assert.equal(getGymRushEquivalentSwap("LAT_PULLDOWN", all, ["سليم / متابعة سريرية"]).found, true);
  assert.equal(getGymRushEquivalentSwap("LAT_PULLDOWN", ownedEquipmentForSetup(undefined), []).found, false);
  assert.deepEqual(realInjuries(["سليم / متابعة سريرية", "لا يوجد", "none", "الركبة"]), ["الركبة"]);
});

test("the page may frame YouTube's no-cookie player and nothing else new", () => {
  const headers = {};
  securityHeaders({ headers: {} }, { setHeader: (k, v) => { headers[k] = v; }, removeHeader() {} }, () => {});
  const csp = headers["Content-Security-Policy"].split("; ");
  assert.ok(csp.includes("frame-src 'self' https://www.youtube-nocookie.com"), csp.join("; "));
  assert.ok(csp.includes("default-src 'self'") && csp.includes("frame-ancestors 'self'"));
});

test("a workout keeps the time of training only when it is recent and not in the future", async (t) => {
  const CODE = "TEST_D_TIME_930";
  const cleanup = async () => {
    const user = await User.findOne({ where: { client_code: CODE } });
    if (!user) return;
    await WorkoutLog.destroy({ where: { user_id: user.id } });
    await user.destroy();
  };
  t.after(() => sequelize.close().catch(() => {}));
  await cleanup();
  const client = await User.create({ client_code: CODE, phone_number: "01099000930", full_name: "Time", role: "CLIENT", plan_approval_status: "APPROVED" });
  const DAY = 86400000;
  const post = async (offset) => {
    const out = { status: 200 };
    const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; return res; } };
    const sentAt = new Date(Date.now() + offset).toISOString();
    await logWorkout({ body: { user_id: CODE, week_number: 1, day_number: 1, completed_at: sentAt, logged_exercises: [{ exercise_code: "BARBELL_BENCH_PRESS", weight_kg: 40, last_set_reps: 8 }] }, user: { id: client.id } }, res);
    assert.equal(out.status, 201, JSON.stringify(out.body));
    return { stored: new Date(out.body.log.completed_at).getTime(), sent: new Date(sentAt).getTime() };
  };
  try {
    const recent = await post(-3 * DAY);
    assert.ok(Math.abs(recent.stored - recent.sent) < 2000);
    for (const offset of [2 * DAY, -20 * DAY]) {
      const refused = await post(offset);
      assert.ok(Math.abs(refused.stored - Date.now()) < 60000, `offset ${offset}`);
    }
  } finally {
    await cleanup();
  }
});

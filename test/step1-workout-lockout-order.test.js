// The ownership check comes before the clinical lockout lookup on POST /workout-logs.
import test from "node:test";
import assert from "node:assert/strict";

import { logWorkout } from "../src/api/controllers/checkin.controller.js";
import { User, CheckinSubmission, WorkoutLog } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";
import { call, removeUsers } from "./step1-helpers.js";

const CODES = ["S1_LOCKED", "S1_FREE", "S1_OUTSIDER", "S1_LOCK_COACH"];
let locked, free, outsider, coach;

test.before(async () => {
  await removeUsers({ client_code: CODES });
  const make = (i, role = "CLIENT") => User.create({ client_code: CODES[i], phone_number: `0109810004${i}`, role });
  [locked, free, outsider, coach] = [await make(0), await make(1), await make(2), await make(3, "COACH")];
  await CheckinSubmission.create({
    user_id: locked.id, week_number: 1, daily_weights_kg: [80], average_weight_kg: 80,
    nutrition_adherence_percent: 90, workouts_completed: 0, workouts_scheduled: 4, biofeedback: {}, pain_reports: [],
    analysis_status: "CRITICAL", analysis_output: { training_locked: true }, status: "PENDING_REVIEW",
  });
});
test.after(async () => {
  await removeUsers({ client_code: CODES });
  await sequelize.close().catch(() => {});
});

const log = (caller, target) => call(logWorkout, { user: { id: caller.id }, body: { user_id: target.client_code, is_quick_completed: true } });

test("another client gets the same answer whether or not the target is locked", async () => {
  const a = await log(outsider, locked);
  const b = await log(outsider, free);
  assert.equal(a.status, 403);
  assert.deepEqual(a.body, b.body);
  assert.equal(a.body.code, undefined);
  assert.equal(await WorkoutLog.count({ where: { user_id: [locked.id, free.id] } }), 0);
});

test("the owner and a coach still meet the lockout; an unlocked owner still logs", async () => {
  for (const caller of [locked, coach]) {
    const out = await log(caller, locked);
    assert.equal(out.status, 403);
    assert.equal(out.body.code, "CLINICAL_SAFETY_LOCKOUT");
  }
  assert.equal((await log(free, free)).status, 201);
});

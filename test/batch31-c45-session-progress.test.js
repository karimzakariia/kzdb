import test from "node:test";
import assert from "node:assert/strict";

import { logWorkout, getCompletedWorkoutDays } from "../src/api/controllers/checkin.controller.js";
import { User, WorkoutLog, Program } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

const CODE = "TEST_C45_920";
const OTHER = "TEST_C45_921";
const COACH = "TEST_C45_922";

function mockRes() {
  const out = { status: 200, body: null };
  const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; return res; } };
  return { res, out };
}

async function cleanup(code) {
  const u = await User.findOne({ where: { client_code: code } });
  if (!u) return;
  await WorkoutLog.destroy({ where: { user_id: u.id } }).catch(() => {});
  await Program.destroy({ where: { user_id: u.id } }).catch(() => {});
  await u.destroy().catch(() => {});
}

const bench = (w, r) => ({ exercise_code: "BARBELL_BENCH_PRESS", name: "بنش", weight_kg: w, last_set_reps: r, effort: "OK", rep_min: 8, rep_max: 10, sets: 3 });

// B31-P7 (C45): the client app saves a workout log per session
// (POST /workout-logs) but nothing ever reads the logs back — the GET
// endpoint was deleted in P2-C4, so no screen can show how many of this
// week's planned sessions are done. This endpoint returns the distinct
// logged day numbers for one program week, with the same ownership rule
// as the check-in history (a client reads only their own logs; a coach
// or admin may read any client's).
test("B31-P7 C45: completed workout days for a program week", async (t) => {
  await cleanup(CODE); await cleanup(OTHER); await cleanup(COACH);
  const client = await User.create({ client_code: CODE, phone_number: "01099000920", full_name: "C45", role: "CLIENT", plan_approval_status: "APPROVED" });
  const other = await User.create({ client_code: OTHER, phone_number: "01099000921", full_name: "Other", role: "CLIENT" });
  const coach = await User.create({ client_code: COACH, phone_number: "01099000922", full_name: "Coach", role: "COACH" });
  const program = await Program.create({ user_id: client.id, status: "ACTIVE", program_data: { training: { weeks: [] } } });

  const post = async (body, userId) => {
    const r = mockRes();
    await logWorkout({ body, user: { id: userId } }, r.res);
    return r.out;
  };
  const get = async (programId, week, user) => {
    const r = mockRes();
    await getCompletedWorkoutDays({ params: { programId: String(programId) }, query: { week_number: String(week) }, user }, r.res);
    return r.out;
  };

  try {
    await t.test("the owner reads their own logged days for the week", async () => {
      // Trial persona week: Mon (day 3), Wed (day 5) logged; Mon logged
      // twice (still one completed day); Tue (day 4, a rest day) logged too.
      assert.equal((await post({ user_id: CODE, program_id: program.id, week_number: 2, day_number: 3, logged_exercises: [bench(60, 10)] }, client.id)).status, 201);
      assert.equal((await post({ user_id: CODE, program_id: program.id, week_number: 2, day_number: 5, logged_exercises: [bench(60, 10)] }, client.id)).status, 201);
      assert.equal((await post({ user_id: CODE, program_id: program.id, week_number: 2, day_number: 3, logged_exercises: [bench(62.5, 8)] }, client.id)).status, 201);
      assert.equal((await post({ user_id: CODE, program_id: program.id, week_number: 2, day_number: 4, logged_exercises: [bench(60, 10)] }, client.id)).status, 201);
      // A log in another week must not leak into week 2.
      assert.equal((await post({ user_id: CODE, program_id: program.id, week_number: 1, day_number: 3, logged_exercises: [bench(60, 10)] }, client.id)).status, 201);

      const out = await get(program.id, 2, { id: client.id });
      assert.equal(out.status, 200, JSON.stringify(out.body));
      assert.deepEqual(out.body.completed_day_numbers, [3, 4, 5]);
      assert.equal(out.body.completed_count, 3);
      assert.equal(out.body.week_number, 2);
    });

    await t.test("another week reads only its own logs", async () => {
      const out = await get(program.id, 1, { id: client.id });
      assert.equal(out.status, 200);
      assert.deepEqual(out.body.completed_day_numbers, [3]);
    });

    await t.test("a week with no logs reads empty, never invented", async () => {
      const out = await get(program.id, 3, { id: client.id });
      assert.equal(out.status, 200);
      assert.deepEqual(out.body.completed_day_numbers, []);
      assert.equal(out.body.completed_count, 0);
    });

    await t.test("another client cannot read these logs (ownership, no C18 hole)", async () => {
      const out = await get(program.id, 2, { id: other.id });
      assert.equal(out.status, 403);
    });

    await t.test("a coach may read a client's logs", async () => {
      const out = await get(program.id, 2, { id: coach.id, role: "COACH" });
      assert.equal(out.status, 200);
      assert.deepEqual(out.body.completed_day_numbers, [3, 4, 5]);
    });

    await t.test("an unknown program is 404, never an empty list", async () => {
      const out = await get(999999, 2, { id: client.id });
      assert.equal(out.status, 404);
    });
  } finally {
    await cleanup(CODE); await cleanup(OTHER); await cleanup(COACH);
    // Close the pool so the file exits (same pattern as the other
    // controller tests — open pool sockets otherwise keep the runner
    // waiting and the file fails with a pending-promise error).
    await sequelize.close().catch(() => {});
  }
});

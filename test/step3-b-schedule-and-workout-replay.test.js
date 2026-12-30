// Step 3, section B: the client's own check-in schedule and the workout queue replay.
import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import app from '../src/api/server.js';
import { User, Program, WorkoutLog } from '../src/api/models/index.js';
import sequelize from '../src/api/config/database.js';

const CODES = ['7361', '7362', '7363', '7369'];

test('step3 B: check-in schedule and replayed workout logs', async (t) => {
  const secret = process.env.JWT_SECRET;
  await User.destroy({ where: { client_code: CODES } });
  const make = (code, extra = {}) => User.create({
    client_code: code,
    phone_number: `0107777${code}`,
    full_name: 'متدرب اختبار',
    role: 'CLIENT',
    token_version: 1,
    subscription_status: 'ACTIVE',
    subscription_package: 'MAX_4_MONTHS',
    plan_approval_status: 'APPROVED',
    ...extra,
  });
  const own = await make('7361');
  const other = await make('7362');
  const expired = await make('7363', { subscription_end_date: new Date(Date.now() - 10 * 86400000) });
  const coach = await make('7369', { role: 'ADMIN' });
  const program = await Program.create({
    user_id: own.id,
    version: 1,
    status: 'ACTIVE',
    approved_at: new Date(),
    program_data: { training_program: { days: [] } },
  });

  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await WorkoutLog.destroy({ where: { user_id: own.id } });
    await Program.destroy({ where: { user_id: own.id } });
    await User.destroy({ where: { client_code: CODES } });
    await sequelize.close();
  });

  const tokenOf = (u) => jwt.sign({ id: u.id, role: u.role, token_version: u.token_version }, secret, { expiresIn: '1h' });
  const get = async (path, user) => {
    const res = await fetch(`${base}${path}`, user ? { headers: { Authorization: `Bearer ${tokenOf(user)}` } } : {});
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };

  await t.test('needs a session', async () => {
    assert.equal((await get('/api/v1/checkin/schedule')).status, 401);
  });

  await t.test('a client reads their own window, without the user or program rows', async () => {
    const { status, body } = await get('/api/v1/checkin/schedule', own);
    assert.equal(status, 200);
    assert.equal(body.schedule.allowed, true);
    assert.ok(body.schedule.window_opens_at && body.schedule.window_closes_at && body.schedule.message_ar);
    assert.equal(body.schedule.user, undefined);
    assert.equal(body.schedule.program, undefined);
  });

  await t.test('a client cannot read another client', async () => {
    assert.equal((await get('/api/v1/checkin/schedule?client_id=7362', own)).status, 403);
    assert.equal((await get('/api/v1/checkin/schedule?client_id=7361', other)).status, 403);
  });

  await t.test('staff pass a client id', async () => {
    assert.equal((await get('/api/v1/checkin/schedule', coach)).status, 400);
    const { status, body } = await get('/api/v1/checkin/schedule?client_id=7361', coach);
    assert.equal(status, 200);
    assert.equal(body.schedule.user_id, own.id);
  });

  await t.test('an expired client is told why, not refused', async () => {
    const { status, body } = await get('/api/v1/checkin/schedule', expired);
    assert.equal(status, 200);
    assert.equal(body.schedule.allowed, false);
    assert.equal(body.schedule.code, 'SUBSCRIPTION_EXPIRED');
  });

  await t.test('a replayed queued workout is stored once', async () => {
    const csrf = await fetch(`${base}/api/v1/auth/csrf-token`).then((r) => r.json()).catch(() => ({}));
    const send = async (reps) => {
      const res = await fetch(`${base}/api/v1/checkin/workout-logs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenOf(own)}`,
          ...(csrf.csrf_token ? { 'X-CSRF-Token': csrf.csrf_token } : {}),
        },
        body: JSON.stringify({
          user_id: '7361', action_id: 'act-1', program_id: program.id, week_number: 1, day_number: 2,
          logged_exercises: [{ code: 'BARBELL_SQUAT', weight: 60, reps, rpe: 8 }],
        }),
      });
      return { status: res.status, body: await res.json() };
    };
    const first = await send(8);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const replay = await send(8);
    assert.equal(replay.status, 200);
    assert.equal(replay.body.duplicate, true);
    assert.equal(await WorkoutLog.count({ where: { user_id: own.id } }), 1);
    // A different result for the same day is a new log, not a replay.
    assert.equal((await send(10)).status, 201);
    assert.equal(await WorkoutLog.count({ where: { user_id: own.id } }), 2);
  });
});

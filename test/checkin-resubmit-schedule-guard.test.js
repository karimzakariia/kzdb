/* B29-P2 (Karim's decision 2026-11-12): one check-in per week stays, but
   the client may edit and resubmit the same week's check-in until the coach
   approves it; after approval it is locked for the week.
   The schedule guard is the first refusal a live client hits (it runs
   before the controller's duplicate check), so it must allow a resubmit
   while the week's row is still PENDING_REVIEW and keep refusing once the
   row is APPROVED or AUTO_APPLIED. */
import test from 'node:test';
import assert from 'node:assert/strict';

import { evaluateClientCheckinSchedule } from '../src/api/services/checkinScheduleService.js';
import { User, Program, CheckinSubmission } from '../src/api/models/index.js';
import sequelize from '../src/api/config/database.js';

const DAY_MS = 24 * 60 * 60 * 1000;

test('B29-P2: schedule guard allows editing a pending check-in, locks an approved one', async (suite) => {
  const mockUser = {
    id: 9991,
    client_code: 'CLIENT_9991',
    phone_number: '01012345678',
    full_name: 'كابتن عمر',
    subscription_package: 'MAX',
  };

  // Activation 9 days ago: cycle 1 (due at activation + 7d, window closes
  // at activation + 10d), so "now" (activation + 9d) is inside the window
  // and the authoritative week is 1.
  const activation = new Date(Date.now() - 9 * DAY_MS);
  const now = new Date(activation.getTime() + 9 * DAY_MS);
  const mockProgram = {
    id: 500,
    user_id: 9991,
    status: 'ACTIVE',
    createdAt: activation,
    program_data: {},
  };

  let rows = [];

  const origUserFindOne = User.findOne;
  const origUserFindByPk = User.findByPk;
  const origProgramFindOne = Program.findOne;
  const origCheckinFindAll = CheckinSubmission.findAll;

  suite.beforeEach(() => {
    rows = [];
    User.findOne = async ({ where }) => {
      if (where.client_code === 'CLIENT_9991' || where.client_code === '9991') return mockUser;
      return null;
    };
    User.findByPk = async (id) => (Number(id) === 9991 ? mockUser : null);
    Program.findOne = async ({ where }) => {
      if (Number(where.user_id) === 9991 && where.status === 'ACTIVE') return mockProgram;
      return null;
    };
    CheckinSubmission.findAll = async () => rows;
  });

  suite.afterEach(() => {
    User.findOne = origUserFindOne;
    User.findByPk = origUserFindByPk;
    Program.findOne = origProgramFindOne;
    CheckinSubmission.findAll = origCheckinFindAll;
  });

  suite.after(async () => {
    await sequelize.close().catch(() => {});
  });

  await suite.test('1. Pending check-in for the current week: resubmit allowed', async () => {
    rows = [{
      id: 8001,
      user_id: 9991,
      week_number: 1,
      status: 'PENDING_REVIEW',
      createdAt: new Date(activation.getTime() + 8 * DAY_MS),
    }];

    const schedule = await evaluateClientCheckinSchedule(9991, now);

    assert.equal(schedule.allowed, true, 'A pending check-in must be editable');
    assert.equal(schedule.code, 'CHECKIN_EDITABLE_PENDING');
    assert.equal(schedule.expected_week_number, 1);
    assert.equal(schedule.editable_checkin_id, 8001);
    assert.equal(schedule.existing_checkin_status, 'PENDING_REVIEW');
  });

  await suite.test('2. Approved check-in for the current week: still refused', async () => {
    rows = [{
      id: 8001,
      user_id: 9991,
      week_number: 1,
      status: 'APPROVED',
      createdAt: new Date(activation.getTime() + 8 * DAY_MS),
    }];

    const schedule = await evaluateClientCheckinSchedule(9991, now);

    assert.equal(schedule.allowed, false, 'An approved check-in must stay locked');
    assert.equal(schedule.code, 'DUPLICATE_CHECKIN_SUBMISSION');
    assert.equal(schedule.editable_checkin_id, null);
  });

  await suite.test('3. Auto-applied check-in for the current week: still refused', async () => {
    rows = [{
      id: 8001,
      user_id: 9991,
      week_number: 1,
      status: 'AUTO_APPLIED',
      createdAt: new Date(activation.getTime() + 8 * DAY_MS),
    }];

    const schedule = await evaluateClientCheckinSchedule(9991, now);

    assert.equal(schedule.allowed, false, 'An auto-applied check-in must stay locked');
    assert.equal(schedule.code, 'DUPLICATE_CHECKIN_SUBMISSION');
  });

  await suite.test('4. No check-in yet: window opens normally (unchanged behaviour)', async () => {
    rows = [];

    const schedule = await evaluateClientCheckinSchedule(9991, now);

    assert.equal(schedule.allowed, true);
    assert.equal(schedule.code, 'CHECKIN_WINDOW_OPEN');
    assert.equal(schedule.expected_week_number, 1);
  });

  await suite.test('5. Approved week 1 does not block week 2', async () => {
    // Activation 16 days ago: cycle 2 (due at activation + 14d, window
    // closes at activation + 17d); "now" is activation + 16d, inside it.
    const nowWeek2 = new Date(activation.getTime() + 16 * DAY_MS);
    rows = [{
      id: 8001,
      user_id: 9991,
      week_number: 1,
      status: 'APPROVED',
      createdAt: new Date(activation.getTime() + 8 * DAY_MS),
    }];

    const schedule = await evaluateClientCheckinSchedule(9991, nowWeek2);

    assert.equal(schedule.allowed, true, 'A new week must open even when the previous week is approved');
    assert.equal(schedule.expected_week_number, 2);
    assert.equal(schedule.code, 'CHECKIN_WINDOW_OPEN');
  });
});

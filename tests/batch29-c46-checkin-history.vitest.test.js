// @vitest-environment jsdom
// C46 (batch 29): the client app had no check-in history section anywhere
// — an approved check-in showed nowhere on the client side, and the
// check-in area kept its empty state even after a submission. The plan tab
// now renders a history list (one entry per submitted check-in, newest
// first) from the existing GET /api/v1/checkin/client/:code endpoint.
//
// Rows below are the real Batch 27 re-test values for client 1001: week 1
// submitted (92 / 100 / 85% / 7 / 7 / 3 days, still pending) and week 2
// approved (91.0 / 98 / 90% / 8 / 8 / 1 day).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import CheckinHistorySection from '../frontend/src/pages/ClientInteractiveApp/components/CheckinHistorySection.jsx';
import {
  buildCheckinHistoryRows,
  normalizeCheckinHistoryRow,
} from '../frontend/src/utils/checkinHistoryRows.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const WEEK_2_APPROVED = {
  id: 12,
  week_number: 2,
  createdAt: '2026-11-12T14:46:55.000Z',
  average_weight_kg: 91.0,
  waist_circumference_cm: 98,
  nutrition_adherence_percent: 90,
  workouts_completed: 1,
  workouts_scheduled: 3,
  biofeedback: { energy_level: 4, sleep_quality: 4, energy_10: 8, sleep_10: 8 },
  status: 'APPROVED',
};

const WEEK_1_PENDING = {
  id: 11,
  week_number: 1,
  createdAt: '2026-11-05T14:30:00.000Z',
  average_weight_kg: 92,
  waist_circumference_cm: 100,
  nutrition_adherence_percent: 85,
  workouts_completed: 3,
  workouts_scheduled: 3,
  biofeedback: { energy_level: 4, sleep_quality: 4, energy_10: 7, sleep_10: 7 },
  status: 'PENDING_REVIEW',
};

// A row stored before C37: engine trio only, the sent 1-10 values are gone.
const WEEK_1_PRE_C37 = {
  id: 10,
  week_number: 1,
  createdAt: '2026-10-29T14:30:00.000Z',
  average_weight_kg: 93,
  waist_circumference_cm: 101,
  nutrition_adherence_percent: 80,
  workouts_completed: 2,
  workouts_scheduled: 3,
  biofeedback: { energy_level: 4, sleep_quality: 4 },
  status: 'APPROVED',
};

describe('checkin history rows (C46)', () => {
  it('orders newest first and reads the stored values, never invented ones', () => {
    const rows = buildCheckinHistoryRows([WEEK_1_PENDING, WEEK_2_APPROVED]);
    expect(rows.map((r) => r.weekNumber)).toEqual([2, 1]);
    expect(rows[0]).toMatchObject({
      weightKg: 91,
      waistCm: 98,
      adherencePercent: 90,
      energy: 8,
      sleep: 8,
      workoutsCompleted: 1,
      statusLabel: 'معتمدة',
      isApproved: true,
    });
    expect(rows[1]).toMatchObject({
      weightKg: 92,
      statusLabel: 'بانتظار المراجعة',
      isApproved: false,
    });
  });

  it('shows nothing for energy/sleep on a pre-C37 row instead of a guessed 7/10', () => {
    const row = normalizeCheckinHistoryRow(WEEK_1_PRE_C37);
    expect(row.energy).toBeNull();
    expect(row.sleep).toBeNull();
  });

  it('shows nothing for a missing biofeedback object', () => {
    const row = normalizeCheckinHistoryRow({ ...WEEK_2_APPROVED, biofeedback: null });
    expect(row.energy).toBeNull();
    expect(row.sleep).toBeNull();
  });
});

describe('CheckinHistorySection (C46)', () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(async () => {
    await act(async () => {
      if (root) root.unmount();
    });
    container.remove();
    root = null;
  });

  async function renderSection(checkins) {
    await act(async () => {
      root = createRoot(container);
      root.render(React.createElement(CheckinHistorySection, { checkins }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
  }

  it('shows the approved check-in with its real values, newest first', async () => {
    await renderSection([WEEK_1_PENDING, WEEK_2_APPROVED]);
    const text = container.textContent;
    expect(text).toContain('سجل المتابعات الأسبوعية');
    expect(text).toContain('الأسبوع 2');
    expect(text).toContain('الأسبوع 1');
    // Newest first: week 2 renders before week 1.
    expect(text.indexOf('الأسبوع 2')).toBeLessThan(text.indexOf('الأسبوع 1'));
    // The approved week-2 values from the re-test.
    expect(text).toContain('91 كجم');
    expect(text).toContain('98 سم');
    expect(text).toContain('90%');
    expect(text).toContain('8/10');
    expect(text).toContain('1 أيام');
    expect(text).toContain('معتمدة');
    // The pending week-1 entry is visible too, with its badge.
    expect(text).toContain('بانتظار المراجعة');
    expect(text).toContain('92 كجم');
  });

  it('shows the empty state only when no check-in exists', async () => {
    await renderSection([]);
    expect(container.textContent).toContain('لا توجد متابعات مسجلة بعد');
    // No entry at all: no week row and no value cells.
    expect(container.textContent).not.toContain('كجم');
    expect(container.textContent).not.toContain('معتمدة');
  });

  it('shows a dash for energy/sleep on a pre-C37 row, never a guessed number', async () => {
    await renderSection([WEEK_1_PRE_C37]);
    const text = container.textContent;
    expect(text).toContain('الأسبوع 1');
    expect(text).toContain('93 كجم');
    // No "/10" value at all for this row — the 1-10 values are gone.
    expect(text).not.toContain('/10');
  });
});

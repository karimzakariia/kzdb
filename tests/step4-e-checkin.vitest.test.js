// @vitest-environment jsdom
// Step 4, group E: the check-in form and the coach's review (T3-10, T3-13, T3-14, form refused by the server).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { MemoryRouter } from '../frontend/node_modules/react-router-dom/dist/index.js';
import WeeklyCheckinForm from '../frontend/src/pages/WeeklyCheckinForm.jsx';
import CheckinReviewDashboard from '../frontend/src/pages/CheckinReviewDashboard.jsx';
import { calculateTransformationStats } from '../frontend/src/utils/transformationCardGenerator.js';
import { resolveMilestoneMetrics } from '../frontend/src/utils/milestoneMetrics.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container; let root; let routes; let calls;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem('kz_client_token', 't');
  localStorage.setItem('kz_client_code', '1004');
  calls = [];
  routes = [];
  window.fetch = global.fetch = vi.fn((url, options = {}) => {
    calls.push({ url: String(url), options });
    const hit = routes.find(([part]) => String(url).includes(part));
    return Promise.resolve({ ok: true, status: 200, json: async () => (hit ? hit[1] : {}) });
  });
  window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  Element.prototype.scrollIntoView = () => {};
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
async function render(element, url = '/') {
  await act(async () => { root.render(React.createElement(MemoryRouter, { initialEntries: [url] }, element)); });
  await settle();
}
const buttons = (label) => [...container.querySelectorAll('button')].filter((b) => b.textContent.trim() === label);
const click = async (el) => { await act(async () => { el.click(); }); await settle(); };

const stored = {
  id: 12, week_number: 1, status: 'PENDING_REVIEW', average_weight_kg: 80.4, daily_weights_kg: [80.4],
  waist_circumference_cm: 85, nutrition_adherence_percent: 90, workouts_completed: 3, pain_reports: [],
  biofeedback: { energy_level: 4, energy_10: 8, sleep_quality: 4, sleep_10: 7, hunger_level: 2, client_notes: 'رسالتي' },
  analysis_output: {}, lifestyle_variance: null, next_week_travel: null,
};

describe('check-in form', () => {
  it('opens prefilled from the pending check-in and resends it without wiping (T3-13, T3-10)', async () => {
    routes.push(['/checkin/schedule', { schedule: { allowed: true, code: 'CHECKIN_EDITABLE_PENDING', editable_checkin_id: 12, message_ar: 'يمكنك تعديلها', window_opens_at: '2027-01-06T00:00:00Z', window_closes_at: '2027-01-09T00:00:00Z' } }]);
    routes.push(['/checkin/client/1004', { checkins: [stored] }]);
    await render(React.createElement(WeeklyCheckinForm), '/check-in');
    const values = [...container.querySelectorAll('input')].map((i) => i.value);
    expect(values).toContain('80.4');
    expect(values).toContain('85');
    expect(container.textContent).not.toContain('تفتح:');

    // The safety questions are not stored: they are asked again.
    const no = buttons('لا');
    expect(no.length).toBe(3);
    for (const b of no) await click(b);
    await click(buttons('إرسال التقييم للكوتش')[0]);
    const sent = JSON.parse(calls.find((c) => c.options.method === 'POST').options.body);
    expect(sent.waist_circumference_cm).toBe(85);
    expect(sent.client_notes).toBe('رسالتي');
    expect(sent.concerning_dizziness).toBe(false);
    expect(sent.biofeedback.energy_level).toBe(8);
    // Never stored on a 1-10 scale: not sent, so the server keeps what it has.
    expect('hunger_level' in sent.biofeedback).toBe(false);
    expect('lifestyle_variance' in sent).toBe(false);
  });

  it('is not offered when the server would refuse it', async () => {
    routes.push(['/checkin/schedule', { schedule: { allowed: false, code: 'DUPLICATE_CHECKIN_SUBMISSION', message_ar: 'تم إرسال متابعة الدورة (1) مسبقاً' } }]);
    await render(React.createElement(WeeklyCheckinForm), '/check-in');
    expect(container.textContent).toContain('تم إرسال متابعة الدورة (1) مسبقاً');
    expect(buttons('إرسال التقييم للكوتش')).toHaveLength(0);
    expect(container.querySelectorAll('input')).toHaveLength(0);
  });
});

describe('coach review (T3-14)', () => {
  it('shows what was not answered as not answered and invents no waist change', async () => {
    routes.push(['/programs/checkin/pending', { checkins: [{
      id: 41, user_id: 9, week_number: 1, status: 'PENDING_REVIEW', createdAt: '2026-06-20T10:00:00Z',
      average_weight_kg: 80, waist_circumference_cm: null, weight_change_kg: null, nutrition_adherence_percent: 90,
      workouts_completed: 3, workouts_scheduled: 3, biofeedback: {}, pain_reports: [], analysis_output: {},
      lifestyle_variance: null, bowel_regularity: null, sleep_stress_composite: null,
      next_week_travel: null, next_week_gym_available: null, next_week_realistic_days: null, next_week_notes: null,
      user: { id: 9, client_code: '1009', full_name: 'عميل تجريبي', subscription_package: 'MAX_3_PLUS_1', progressPhotos: [], checkinSubmissions: [{ week_number: 1, average_weight_kg: 80, waist_circumference_cm: null, nutrition_adherence_percent: 90 }] },
    }] }]);
    await render(React.createElement(CheckinReviewDashboard));
    const text = container.textContent;
    expect(text).toContain('لم يُجب');
    expect(text).toContain('لا يوجد وزن سابق للمقارنة');
    for (const invented of ['جاهز للالتزام التام', 'مستقر محلياً', 'متوفرة بانتظام', 'كامل الخطة', 'غير متوفرة', 'معتدل', '/undefined', '-5 سم', 'undefined/10']) {
      expect(text).not.toContain(invented);
    }
  });

  it('the transformation and milestone cards compute no change without two readings', () => {
    const stats = calculateTransformationStats({ beforeWeight: 82, afterWeight: 80, beforeWaist: null, afterWaist: 80 });
    expect(stats.weightDiff).toBe(-2);
    expect(stats.waistDiff).toBeNull();
    expect(stats.waistText).toBe('غير معروف');
    expect(stats.adherenceRate).toBeNull();
    const metrics = resolveMilestoneMetrics({ history: [{ weight: 82, waist: 90 }, { weight: 80, waist: null }] });
    expect(metrics.waistDropCm).toBeNull();
  });
});

// @vitest-environment jsdom
// Step 3, section C: coach screens. MAX-first order, deep links, the measurement id, the ±150 presets,
// the review card fields, no invented figures, the post-publish card and the draft PDF preview.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { MemoryRouter } from '../frontend/node_modules/react-router-dom/dist/index.js';

vi.mock('../frontend/src/components/layout/AdminLayout', () => ({ default: ({ children }) => children }));

import { sortByCoachPriority, priorityTier } from '../frontend/src/utils/coachPriority.js';
import { MESSAGE_TEMPLATES, selectTemplateText, compileReminderMessage } from '../frontend/src/utils/whatsappRemindersEngine.js';
import { generateMesocycleDebriefReport } from '../frontend/src/utils/mesocycleDebriefEngine.js';
import { CorrectMeasurementsModal } from '../frontend/src/components/checkin/CorrectMeasurementsModal.jsx';
import CheckinReviewDashboard from '../frontend/src/pages/CheckinReviewDashboard.jsx';
import IntakeSubmissions from '../frontend/src/pages/IntakeSubmissions.jsx';
import NotificationsDropdown from '../frontend/src/components/NotificationsDropdown.jsx';
import WhatsAppRemindersHub from '../frontend/src/pages/WhatsAppRemindersHub.jsx';
import ProgramPdfView from '../frontend/src/pages/ProgramPdfView.jsx';
import PublishedPlanCard from '../frontend/src/pages/CoachEditor/components/modals/PublishedPlanCard.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container, root, calls, routes;
const json = (status, body) => Promise.resolve({ ok: status < 300, status, json: async () => body });

beforeEach(() => {
  calls = [];
  routes = [];
  localStorage.clear();
  window.fetch = global.fetch = vi.fn((url, options) => {
    calls.push({ url: String(url), options });
    const hit = routes.find(([part]) => String(url).includes(part));
    return hit ? json(200, hit[1]) : json(200, {});
  });
  window.open = vi.fn();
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

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
async function render(element, url = '/') {
  await act(async () => {
    root.render(React.createElement(MemoryRouter, { initialEntries: [url] }, element));
  });
  await settle();
}
const button = (text) => [...document.querySelectorAll('button')].find((b) => b.textContent.includes(text));
const click = async (el) => { await act(async () => { el.click(); }); await settle(); };
const text = () => document.body.textContent;

describe('priority order', () => {
  it('puts MAX first, then whoever has waited longest', () => {
    const rows = [
      { id: 1, user: { subscription_package: 'ELITE_3_PLUS_1' }, createdAt: '2026-01-01' },
      { id: 2, user: { subscription_package: 'MAX_3_PLUS_1' }, createdAt: '2026-01-05' },
      { id: 3, user: { subscription_package: 'MAX_3_PLUS_1' }, createdAt: '2026-01-02' },
    ];
    expect(sortByCoachPriority(rows).map((r) => r.id)).toEqual([3, 2, 1]);
    expect(priorityTier({ subscription_package: null })).toBe('ELITE');
  });
});

describe('no invented figures', () => {
  it('a template missing a figure uses its plain wording', () => {
    const entry = MESSAGE_TEMPLATES.NUTRITION_MACROS_UPDATE;
    const data = { client_name: 'منى', app_url: 'https://x/app' };
    const message = compileReminderMessage(selectTemplateText(entry, data), data);
    expect(message).toContain('منى');
    expect(message).not.toMatch(/\{|2150|150g/);
    expect(selectTemplateText(entry, { calories: '1', protein: '1', carbs: '1', fats: '1' })).toBe(entry.template);
  });

  it('the hub shows and writes nothing numeric for a client without a plan', async () => {
    routes.push(['/api/v1/clients', { clients: [{ id: 5, client_code: '1005', full_name: 'بلا خطة', phone_number: '01000000005', plan_summary: {} }] }]);
    await render(React.createElement(WhatsAppRemindersHub));
    expect(text()).toContain('لا توجد خطة منشورة');
    expect(text()).not.toMatch(/2150|2,150|علوي \/ سفلي|160g|150g/);
  });

  it('the debrief report leaves unread figures empty', () => {
    const report = generateMesocycleDebriefReport({ client: { full_name: 'س' }, checkins: [{ date: '2026-01-01' }] });
    expect(report.biometrics.initial_weight_kg).toBeNull();
    expect(report.adherence.combined_adherence_pct).toBeNull();
    expect(report.strength_milestones).toEqual([]);
  });
});

const pendingCheckin = {
  id: 41, user_id: 9, week_number: 3, status: 'PENDING_REVIEW', createdAt: '2026-06-20T10:00:00Z',
  average_weight_kg: 80, waist_circumference_cm: 90, nutrition_adherence_percent: 90, workouts_completed: 3, workouts_scheduled: 3,
  biofeedback: { client_notes: 'نمت قليلاً هذا الأسبوع', average_daily_steps: 7400 }, pain_reports: [], analysis_output: {},
  coach_notes: 'ملاحظة داخلية للكوتش',
  user: {
    id: 9, client_code: '1009', full_name: 'سارة', phone_number: '01000000009', subscription_package: 'MAX_3_PLUS_1', progressPhotos: [],
    checkinSubmissions: [{ week_number: 2, average_weight_kg: 81.5 }, { week_number: 3, average_weight_kg: 80 }],
  },
};

describe('check-in review', () => {
  beforeEach(() => {
    routes.push(['/programs/checkin/pending', { checkins: [pendingCheckin] }]);
    routes.push(['/programs/active/1009', { master_program: {}, client_view: { target_macros: { calories: 2000, protein_g: 150, carbs_g: 200, fat_g: 60 } } }]);
    routes.push(['/approve', { success: true }]);
  });

  it('shows the previous week, the client note and the steps, with no Refeed or Deload button', async () => {
    await render(React.createElement(CheckinReviewDashboard), '/coach/checkin-review?review_checkin=41');
    expect(text()).toContain('81.5');
    expect(text()).toContain('نمت قليلاً هذا الأسبوع');
    expect(text()).toContain((7400).toLocaleString());
    expect(button('Refeed')).toBeUndefined();
    expect(button('Deload')).toBeUndefined();
  });

  it('sends the -150 numbers to the server, where the safety floors apply', async () => {
    await render(React.createElement(CheckinReviewDashboard));
    await click(button('-150'));
    await click(button('اعتماد وتحديث الخطة'));
    const approve = calls.find((c) => c.url.includes('/checkin/41/approve'));
    const body = JSON.parse(approve.options.body);
    expect(body.apply_program_adaptation).toBe(true);
    expect(body.custom_macros).toEqual({ calories: 1855, protein: 150, carbs: 175, fats: 55 });
  });

  it('sends the +150 numbers', async () => {
    await render(React.createElement(CheckinReviewDashboard));
    await click(button('+150'));
    await click(button('اعتماد وتحديث الخطة'));
    const approve = calls.find((c) => c.url.includes('/checkin/41/approve'));
    expect(JSON.parse(approve.options.body).custom_macros).toEqual({ calories: 2140, protein: 155, carbs: 230, fats: 60 });
  });

  it('corrects measurements by the numeric check-in id', async () => {
    routes.push(['/measurements', { success: true }]);
    await render(React.createElement(CorrectMeasurementsModal, { isOpen: true, onClose: vi.fn(), onSaved: vi.fn(), checkin: { id: 'CHK_41', raw_id: 41, metrics: { current_weight: 80 } } }));
    await act(async () => { container.querySelector('form').requestSubmit(); });
    await settle();
    expect(calls.some((c) => c.url.endsWith('/api/v1/checkin/41/measurements'))).toBe(true);
  });
});

describe('deep links and badges', () => {
  const submissions = [
    { id: 70, status: 'PENDING_COACH_REVIEW', createdAt: '2026-06-01', user: { id: 1, client_code: '1001', full_name: 'أمل الأولى', subscription_package: 'ELITE_3_PLUS_1' }, answers: {} },
    { id: 71, status: 'APPROVED', createdAt: '2026-05-01', user: { id: 2, client_code: '1002', full_name: 'هدى المعتمدة', subscription_package: 'ELITE_3_PLUS_1' }, answers: {} },
  ];

  it('notifications list waiting forms only and link straight to the item', async () => {
    routes.push(['/intake/submissions/pending', { submissions }]);
    routes.push(['/programs/checkin/pending', { checkins: [pendingCheckin] }]);
    routes.push(['/subscriptions/overview', { clients: [{ id: 3, client_code: '1003', status: 'EXPIRED', days_remaining: -2 }] }]);
    await render(React.createElement(NotificationsDropdown));
    await click(container.querySelector('button[title="الإشعارات والمهام"]'));
    expect(text()).toContain('أمل الأولى');
    expect(text()).not.toContain('هدى المعتمدة');
  });

  it('?review opens that form once the list has arrived', async () => {
    routes.push(['/intake/submissions', { submissions }]);
    await render(React.createElement(IntakeSubmissions), '/intake/submissions');
    const before = text().split('أمل الأولى').length;
    act(() => root.unmount());
    root = createRoot(container);
    await render(React.createElement(IntakeSubmissions), '/intake/submissions?review=70');
    expect(text().split('أمل الأولى').length).toBeGreaterThan(before);
  });
});

describe('after publishing', () => {
  it('offers to tell the client, copy the app link or go back', async () => {
    const onBack = vi.fn();
    await render(React.createElement(PublishedPlanCard, { plan: { clientCode: '1001', clientName: 'أمل', phone: '01000000001' }, onBack, onClose: vi.fn() }));
    await click(button('إبلاغ العميل على واتساب'));
    const url = window.open.mock.calls[0][0];
    expect(url).toContain('wa.me/201000000001');
    expect(decodeURIComponent(url)).toContain('أمل');
    expect(button('نسخ رابط التطبيق')).toBeTruthy();
    await click(button('العودة للوحة القيادة'));
    expect(onBack).toHaveBeenCalled();
  });
});

describe('plan document preview', () => {
  const draftOnly = (staffView) => ({
    has_program: false, staff_view: staffView, plan_approval_status: 'PENDING_COACH_REVIEW',
    master_program: { client: { full_name: 'أمل', client_code: '1001' }, training: { sessions: [] }, nutrition: {} },
    user: { full_name: 'أمل', client_code: '1001' },
  });

  it('a coach previews a draft, clearly marked', async () => {
    window.history.pushState({}, '', '/pdf?user_id=1001&preview=draft');
    routes.push(['/programs/active/1001', draftOnly(true)]);
    await render(React.createElement(ProgramPdfView));
    expect(text()).toContain('مسودة للمعاينة فقط');
    expect(text()).not.toContain('لا يمكن عرض الوثيقة');
  });

  it('asking for a preview gives a client nothing', async () => {
    window.history.pushState({}, '', '/pdf?user_id=1001&preview=draft');
    routes.push(['/programs/active/1001', draftOnly(false)]);
    await render(React.createElement(ProgramPdfView));
    expect(text()).toContain('لا يمكن عرض الوثيقة');
  });
});

// @vitest-environment jsdom
// B30 (C36): review counters stay "1 pending" after approval even though
// the queue is 0. The retest (Batch 27) saw, right after approving client
// 1001's check-in: the digest strip still said "إجمالي: 1 / معلق أصفر: 1"
// and the sidebar badge still showed "1", while the live queue was 0.
// Before approval it also saw the Customers quick filter
// "ينتظر مراجعة متابعة" say 0 while the queue was 1.
//
// Root cause (three counters, one disease — each fetched once, never
// refreshed):
//  1. CheckinReviewDashboard.handleApprove only dropped the row from the
//     local list; it never refetched GET /checkin/digest, so the strip
//     kept the pre-approval counts. (Bulk approve already refetched both.)
//  2. Sidebar badges refresh on mount + a 60s tick only, so the badge
//     stayed "1" for up to a minute after an approval.
//  3. Customers fetched its list once on mount, so a tab left open kept
//     the count from before the check-in arrived (or after it was
//     approved).
//
// The fix: approve refetches queue + digest from the server and dispatches
// 'z-checkins-changed'; the sidebar refetches its badges on that event;
// Customers refetches when its tab becomes visible again.
//
// This harness renders the REAL components with fetch stubbed to the real
// server shapes and proves:
//  1. the digest strip shows the live pending count on load;
//  2. approving a check-in refreshes the strip to zero (a fresh digest
//     GET happens after the approve POST);
//  3. approving dispatches 'z-checkins-changed' for the sidebar;
//  4. the sidebar badge drops from 1 to nothing when that event fires;
//  5. the Customers quick-filter count refreshes when its tab becomes
//     visible again.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { MemoryRouter } from '../frontend/node_modules/react-router-dom/dist/index.js';
import CheckinReviewDashboard from '../frontend/src/pages/CheckinReviewDashboard.jsx';
import Sidebar from '../frontend/src/components/layout/Sidebar.jsx';
import Customers from '../frontend/src/pages/Customers.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Presentational shells only — the logic under test stays real.
// (The @/shared alias lives in frontend/vite.config.js, which this root
// vitest run does not read, so the shared modules are mocked by resolved
// path; heavy child studios/modals are stubbed to keep the render focused.)
vi.mock('../frontend/src/shared/components/page-header', () => ({
  PageHeader: ({ title, description, actions }) => React.createElement('div', null,
    React.createElement('div', null, title),
    description ? React.createElement('p', null, description) : null,
    actions),
}));
vi.mock('../frontend/src/shared/components/form-section', () => ({
  FormSection: ({ title, description, children }) => React.createElement('section', null,
    React.createElement('div', null, title),
    description ? React.createElement('p', null, description) : null,
    children),
}));
vi.mock('../frontend/src/shared/components/table-search', () => ({
  TableSearch: () => React.createElement('input', { type: 'text', 'aria-label': 'بحث' }),
}));
vi.mock('../frontend/src/shared/components/refresh-button', () => ({
  RefreshButton: ({ onClick }) => React.createElement('button', { type: 'button', onClick }, 'تحديث'),
}));
vi.mock('../frontend/src/shared/components/tier-filter', () => ({
  TierFilter: () => React.createElement('div', null),
}));
vi.mock('../frontend/src/components/layout/AdminLayout', () => ({
  default: ({ children }) => React.createElement('div', null, children),
}));
vi.mock('../frontend/src/components/checkin/InteractivePhotoComparisonStudio', () => ({
  default: () => null,
}));
vi.mock('../frontend/src/components/clinical/LabBiomarkersReviewStudio', () => ({
  default: () => null,
}));
vi.mock('../frontend/src/components/checkin/MilestoneProgressCardModal', () => ({
  MilestoneProgressCardModal: () => null,
}));
vi.mock('../frontend/src/components/checkin/CorrectMeasurementsModal', () => ({
  CorrectMeasurementsModal: () => null,
}));
vi.mock('../frontend/src/components/checkin/DeloadRecommendationCard', () => ({
  default: () => null,
}));
vi.mock('../frontend/src/components/modals/WhatsAppModal', () => ({
  default: () => null,
}));
vi.mock('../frontend/src/components/modals/FlexibleRenewalModal', () => ({
  default: () => null,
}));
vi.mock('../frontend/src/components/modals/NewClientQuickModal', () => ({
  default: () => null,
}));
vi.mock('../frontend/src/components/customers/ClientSlideOverDrawer', () => ({
  default: () => null,
}));
vi.mock('../frontend/src/utils/tierBadgeHelper', () => ({
  ClientCodeBadge: () => null,
  ClientPackageBadge: () => null,
  getClientTier: () => 'MAX',
}));
vi.mock('../frontend/src/utils/searchUtils', () => ({
  arabicSearchMatch: () => true,
}));
vi.mock('../frontend/src/utils/clientCardioLabel', () => ({
  resolveCardioSessionsLabel: () => '',
}));
// seasonalFastingRadar is NOT mocked: the real extractClientFastingProfile
// always returns an object (badges null when no fasting applies). Mocking
// it to null crashes both pages — they read fasting.primaryFastingBadge /
// fasting.intermittentBadge without a null check.

// --- Server shapes, faithful to the live trial ---------------------------
// Pending queue row for the trial client 1002 (one submitted check-in).
const PENDING_CHECKIN = {
  id: 101,
  user_id: 7,
  week_number: 1,
  average_weight_kg: 91.4,
  waist_circumference_cm: 99,
  weight_change_kg: -0.6,
  nutrition_adherence_percent: 90,
  workouts_completed: 3,
  workouts_scheduled: 3,
  biofeedback: { sleep_quality: 8, energy_in_gym: 8, hunger_level: 3, stress_level: 2, fatigue_score: 3 },
  analysis_output: { coach_action: 'الاستمرار بالخطة الحالية مع مراقبة مؤشرات الأسبوع القادم.', is_deload_recommended: false },
  analysis_status: 'ON_TRACK',
  coach_notes: '',
  createdAt: new Date().toISOString(),
  user: {
    full_name: 'عميل تجريبي',
    client_code: '1002',
    phone_number: '01099001190',
    subscription_package: 'MAX_4_MONTHS',
    gender: 'male',
    injuries: [],
    progressPhotos: [],
    checkinSubmissions: [],
  },
};

// GET /api/v1/programs/active/1002 for the trial plan (2533 / 180 / 314 / 62).
const ACTIVE_PROGRAM = {
  has_program: true,
  program_id: 55,
  user: { id: 7, client_code: '1002', full_name: 'عميل تجريبي' },
  master_program: {
    client_profile: { age: 28, height_cm: 178, weight_kg: 92 },
    nutrition_program: {
      macro_targets: {
        calories_kcal: 2533, target_calories_kcal: 2533, protein_g: 180,
        carbohydrate_g: 314, carb_g: 314, carbs_g: 314, fat_g: 62, fats_g: 62,
      },
      targets: { target_calories_kcal: 2533, protein_g: 180, carbohydrate_g: 314, fat_g: 62 },
      stages: {
        energy_target: { target_calories: 2533, target_calories_kcal: 2533, calories_kcal: 2533, target_source: 'UNIVERSAL_TARGETS' },
        macro_targets: {
          target_calories: 2533,
          protein: { target_g: 180, calories: 720, percent_of_calories: 28.4 },
          fat: { target_g: 62, calories: 558, percent_of_calories: 22 },
          carbohydrate: { target_g: 314, calories: 1256, percent_of_calories: 49.6 },
        },
      },
      culinary_meals: [],
    },
    cardio_program: {},
    training: {},
  },
  client_view: {
    target_macros: { calories: 2533, protein_g: 180, carbs_g: 314, fat_g: 62 },
    meals: [],
    cardio: null,
    training_session: null,
  },
};

const ONE_DIGEST = {
  counts: { total: 1, auto_applied: 0, yellow_pending: 1, red_pending: 0, green_pending: 0, stale_pending: 0 },
  auto_applied: [],
  yellow_pending: [{ id: 101 }],
  red_pending: [],
  green_pending: [],
  stale_pending: [],
};

const EMPTY_DIGEST = {
  counts: { total: 0, auto_applied: 0, yellow_pending: 0, red_pending: 0, green_pending: 0, stale_pending: 0 },
  auto_applied: [],
  yellow_pending: [],
  red_pending: [],
  green_pending: [],
  stale_pending: [],
};

// Enriched client row as GET /api/v1/clients returns it.
function pendingClient() {
  return {
    id: 3,
    client_code: '1002',
    full_name: 'عميل تجريبي',
    phone_number: '01099001190',
    role: 'CLIENT',
    subscription_package: 'MAX_4_MONTHS',
    subscription_status: 'ACTIVE',
    subscription_price: 3500,
    payment_status: 'PAID',
    subscription_start_date: new Date(Date.now() - 30 * 86400000).toISOString(),
    subscription_end_date: new Date(Date.now() + 90 * 86400000).toISOString(),
    has_pending_checkin: true,
    pending_checkins_count: 1,
    needs_first_plan: false,
    daysRemaining: 90,
    days_remaining: 90,
    weight_kg: 92,
    height_cm: 178,
    age: 28,
    gender: 'MALE',
    status: 'ACTIVE',
    plan_summary: {
      trainingDays: 3, trainingSplit: 'كامل الجسم',
      nutritionCalories: 2533, nutritionProtein: 180, nutritionCarbs: 314, nutritionFat: 62,
      cardioSessions: 3, cardioStepsTarget: 8000, cardioStrategy: 'مشي', cardioHasPlan: true,
      cleanGoal: 'نزول دهون ووزن', hasMedical: false,
    },
    latest_measurement_source: { type: 'INTAKE', label_ar: 'استمارة المتدرب — 92 كجم' },
    is_measurement_corrected: false,
  };
}

const fetchCalls = [];

function findButton(container, text) {
  const buttons = Array.from(container.querySelectorAll('button'));
  const found = buttons.find((b) => b.textContent.includes(text));
  if (!found) throw new Error(`button not found: ${text}`);
  return found;
}

function setInputValue(input, value) {
  const proto = input.tagName === 'TEXTAREA'
    ? window.HTMLTextAreaElement.prototype
    : window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

async function flush(times = 4) {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
  }
}

// Condition-based waiting with a generous budget instead of fixed sleeps.
async function waitFor(check, tries = 80) {
  let lastError;
  for (let i = 0; i < tries; i++) {
    try {
      return check();
    } catch (e) {
      lastError = e;
    }
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
  }
  throw lastError;
}

function digestStripText(container) {
  const el = Array.from(container.querySelectorAll('div')).find((d) =>
    d.textContent.includes('ملخص المتابعات')
  );
  if (!el) throw new Error('digest strip not found');
  return el.textContent;
}

function pendingFilterPill(container) {
  const btn = Array.from(container.querySelectorAll('button')).find((b) =>
    b.textContent.includes('ينتظر مراجعة متابعة')
  );
  if (!btn) throw new Error('pending-checkin filter pill not found');
  return btn;
}

function reviewNavLink(container) {
  const link = Array.from(container.querySelectorAll('a')).find((a) =>
    a.textContent.includes('مراجعة التقييمات')
  );
  if (!link) throw new Error('review nav link not found');
  return link;
}

describe('B30 C36: review counters after approval', () => {
  let container;
  let root;
  let approved;
  let dispatchedEvents;

  function stubFetch(resource, config = {}) {
    const url = String(resource);
    fetchCalls.push({ url, method: String(config?.method || 'GET').toUpperCase(), body: config?.body });
    const json = (data, ok = true, status = 200) => ({ ok, status, json: async () => data });
    if (url.includes('/api/v1/auth/csrf-token')) return Promise.resolve(json({ csrfToken: 'test-csrf-token' }));
    if (url.includes('/api/v1/programs/checkin/pending')) return Promise.resolve(json({ checkins: approved ? [] : [PENDING_CHECKIN] }));
    if (url.includes('/api/v1/checkin/digest')) return Promise.resolve(json({ digest: approved ? EMPTY_DIGEST : ONE_DIGEST }));
    if (url.includes('/api/v1/programs/active/')) return Promise.resolve(json(ACTIVE_PROGRAM));
    if (url.includes('/adaptation-preview')) return Promise.resolve(json({ suggested: { calories: 2533, protein: 180, carbs: 314, fats: 62 } }));
    if (url.includes('/checkin/') && url.endsWith('/approve')) {
      approved = true;
      return Promise.resolve(json({ success: true }));
    }
    return Promise.resolve(json({}, false, 404));
  }

  beforeEach(() => {
    fetchCalls.length = 0;
    approved = false;
    dispatchedEvents = [];
    window.alert = vi.fn();
    globalThis.fetch = vi.fn(stubFetch);
    window.addEventListener('z-checkins-changed', (e) => dispatchedEvents.push(e));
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

  async function renderReview() {
    await act(async () => {
      root = createRoot(container);
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/'] },
          React.createElement(CheckinReviewDashboard)
        )
      );
    });
    await flush();
    await waitFor(() => {
      if (!container.textContent.includes('عميل تجريبي')) throw new Error('queue not loaded');
      if (!digestStripText(container).includes('إجمالي: 1')) throw new Error('digest strip not loaded yet');
      return true;
    });
  }

  async function approveReviewOnly() {
    await act(async () => {
      const reply = container.querySelector('textarea[placeholder*="اكتب التوجيه"]');
      if (!reply) throw new Error('coach reply textarea not found');
      setInputValue(reply, 'استمر يا بطل.');
    });
    await act(async () => {
      findButton(container, 'اعتماد المراجعة فقط').click();
    });
  }

  it('the digest strip shows the live pending count on load', async () => {
    await renderReview();
    const strip = digestStripText(container);
    expect(strip).toContain('إجمالي: 1');
    expect(strip).toContain('معلق أصفر: 1');
  }, 30000);

  it('approving refreshes the digest strip to zero from the server', async () => {
    await renderReview();
    expect(digestStripText(container)).toContain('إجمالي: 1');
    await approveReviewOnly();
    // The strip must flip to the zero state only after a FRESH digest
    // GET that ran after the approve POST — a locally filtered queue is
    // not enough (that was the bug: the strip kept the old counts).
    await waitFor(() => {
      if (!digestStripText(container).includes('لا توجد متابعات معلقة أو مطبقة تلقائياً.')) {
        throw new Error(`strip still shows old counts: ${digestStripText(container)}`);
      }
      return true;
    });
    const approveIdx = fetchCalls.findIndex((c) => c.url.includes('/approve'));
    const digestIdx = fetchCalls.map((c) => c.url).lastIndexOf(
      fetchCalls.map((c) => c.url).filter((u) => u.includes('/api/v1/checkin/digest')).pop()
    );
    expect(approveIdx).toBeGreaterThanOrEqual(0);
    expect(digestIdx).toBeGreaterThan(approveIdx);
    expect(digestStripText(container)).not.toContain('معلق أصفر: 1');
  }, 30000);

  it('approving dispatches z-checkins-changed so the sidebar badge refreshes', async () => {
    await renderReview();
    expect(dispatchedEvents.length).toBe(0);
    await approveReviewOnly();
    await waitFor(() => {
      if (dispatchedEvents.length === 0) throw new Error('z-checkins-changed not dispatched yet');
      return true;
    });
    expect(dispatchedEvents.length).toBeGreaterThanOrEqual(1);
  }, 30000);
});

describe('B30 C36: sidebar badge refreshes on z-checkins-changed', () => {
  let container;
  let root;
  let sidebarPending;

  function stubFetch(resource) {
    const url = String(resource);
    fetchCalls.push({ url, method: 'GET' });
    const json = (data, ok = true, status = 200) => ({ ok, status, json: async () => data });
    if (url.includes('/api/v1/programs/checkin/pending')) {
      return Promise.resolve(json({ checkins: sidebarPending ? [PENDING_CHECKIN] : [] }));
    }
    if (url.includes('/api/v1/intake/submissions/pending')) return Promise.resolve(json({ submissions: [] }));
    return Promise.resolve(json({}, false, 404));
  }

  beforeEach(() => {
    fetchCalls.length = 0;
    sidebarPending = true;
    window.alert = vi.fn();
    globalThis.fetch = vi.fn(stubFetch);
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

  it('badge shows 1 while a check-in waits, then clears on the event', async () => {
    await act(async () => {
      root = createRoot(container);
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/'] },
          React.createElement(Sidebar, { isCollapsed: false })
        )
      );
    });
    await waitFor(() => {
      if (!reviewNavLink(container).textContent.includes('1')) throw new Error('sidebar badge not loaded yet');
      return true;
    });
    // The queue is now empty on the server; the badge must clear the
    // moment the event fires — not up to 60s later on the next tick.
    sidebarPending = false;
    const pendingBefore = fetchCalls.filter((c) => c.url.includes('/programs/checkin/pending')).length;
    await act(async () => {
      window.dispatchEvent(new CustomEvent('z-checkins-changed'));
    });
    await waitFor(() => {
      if (reviewNavLink(container).textContent.includes('1')) throw new Error('sidebar badge still shows 1');
      return true;
    });
    const pendingAfter = fetchCalls.filter((c) => c.url.includes('/programs/checkin/pending')).length;
    expect(pendingAfter).toBeGreaterThan(pendingBefore);
  }, 30000);
});

describe('B30 C36: customers filter count refreshes on tab visible', () => {
  let container;
  let root;
  let clientPending;

  function stubFetch(resource) {
    const url = String(resource);
    fetchCalls.push({ url, method: 'GET' });
    const json = (data, ok = true, status = 200) => ({ ok, status, json: async () => data });
    if (url.includes('/api/v1/clients')) {
      const client = pendingClient();
      client.has_pending_checkin = clientPending;
      client.pending_checkins_count = clientPending ? 1 : 0;
      return Promise.resolve(json({ clients: [client] }));
    }
    return Promise.resolve(json({}, false, 404));
  }

  beforeEach(() => {
    fetchCalls.length = 0;
    clientPending = true;
    window.alert = vi.fn();
    globalThis.fetch = vi.fn(stubFetch);
    container = document.createElement('div');
    document.body.appendChild(container);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });

  afterEach(async () => {
    await act(async () => {
      if (root) root.unmount();
    });
    container.remove();
    root = null;
  });

  it('the pending-checkin pill follows the live count when the tab becomes visible', async () => {
    await act(async () => {
      root = createRoot(container);
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/customers'] },
          React.createElement(Customers)
        )
      );
    });
    await waitFor(() => {
      const pill = pendingFilterPill(container);
      if (!pill.textContent.includes('1')) throw new Error(`pill count not 1 yet: ${pill.textContent}`);
      return true;
    });
    // The check-in was approved elsewhere; returning to the tab must
    // refetch the list so the pill drops to 0.
    clientPending = false;
    const clientsBefore = fetchCalls.filter((c) => c.url.includes('/api/v1/clients')).length;
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => {
      const pill = pendingFilterPill(container);
      if (pill.textContent.includes('1')) throw new Error(`pill still shows 1: ${pill.textContent}`);
      return true;
    });
    const clientsAfter = fetchCalls.filter((c) => c.url.includes('/api/v1/clients')).length;
    expect(clientsAfter).toBeGreaterThan(clientsBefore);
    expect(pendingFilterPill(container).textContent).toContain('0');
  }, 30000);
});

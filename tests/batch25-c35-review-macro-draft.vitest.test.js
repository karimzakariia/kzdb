// @vitest-environment jsdom
// B25 (C35): the coach review macro draft never auto-fills — the fields
// stay zero on every load (even a fresh coach session) and the
// "تطبيق المقترح" button does nothing at all, with no message. The coach
// has to type next week's numbers by hand every time, and approving while
// the draft is zero sends the plan out with zeros.
//
// Root cause (proven by the mock below, which mirrors the real server
// shape): the lazy program fetch reads
// master.nutrition_program.stages.macro_targets FIRST — a nested
// { target_calories, protein: { target_g }, ... } shape — so the flat
// numbers the V2 engine actually stores
// (nutrition_program.macro_targets: calories_kcal / protein_g /
// carbohydrate_g / fat_g, and the server-computed
// client_view.target_macros) are never reached, hasAnyTarget stays false,
// baseline_macros stays null forever, safeMacros stays null, and every
// button guarded by `if (!safeMacros) return` silently does nothing.
//
// This harness renders the REAL CheckinReviewDashboard with fetch stubbed
// to the real server shapes (pending queue + V2 active program for the
// trial client 1002: 2533 / 180 / 314 / 62) and proves:
//  1. opening a pending review fills the draft with the real numbers;
//  2. "تطبيق المقترح" visibly applies them and confirms it;
//  3. approving an update while the draft is zero is blocked with a clear
//     warning and no approve request is sent.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { MemoryRouter } from '../frontend/node_modules/react-router-dom/dist/index.js';
import CheckinReviewDashboard from '../frontend/src/pages/CheckinReviewDashboard.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Presentational shells only — the review logic under test stays real.
// (The @/shared alias lives in frontend/vite.config.js, which this root
// vitest run does not read, so the shared modules are mocked by resolved
// path; heavy child studios/modals are stubbed to keep the render focused
// on the draft.)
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

// GET /api/v1/programs/active/1002 for the trial plan. The stored V2
// program carries BOTH the flat macro_targets (real numbers) and the
// nested stages.macro_targets ({ target_g } objects) — the server's own
// reader (readProgramMacroTargets) reads the flat one and serves the same
// numbers again as client_view.target_macros (2533 / 180 / 314 / 62).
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

const fetchCalls = [];

function stubFetch(resource, config = {}) {
  const url = String(resource);
  fetchCalls.push({ url, method: String(config?.method || 'GET').toUpperCase(), body: config?.body });
  const json = (data, ok = true, status = 200) => ({ ok, status, json: async () => data });
  if (url.includes('/api/v1/auth/csrf-token')) return Promise.resolve(json({ csrfToken: 'test-csrf-token' }));
  if (url.includes('/api/v1/programs/checkin/pending')) return Promise.resolve(json({ checkins: [PENDING_CHECKIN] }));
  if (url.includes('/api/v1/checkin/digest')) return Promise.resolve(json({ digest: null }));
  if (url.includes('/api/v1/programs/active/')) return Promise.resolve(json(ACTIVE_PROGRAM));
  if (url.includes('/adaptation-preview')) return Promise.resolve(json({ suggested: { calories: 2533, protein: 180, carbs: 314, fats: 62 } }));
  if (url.includes('/checkin/') && url.endsWith('/approve')) return Promise.resolve(json({ success: true }));
  return Promise.resolve(json({}, false, 404));
}

function findButton(container, text) {
  const buttons = Array.from(container.querySelectorAll('button'));
  const found = buttons.find((b) => b.textContent.includes(text));
  if (!found) throw new Error(`button not found: ${text}`);
  return found;
}

function macroSection(container) {
  const section = Array.from(container.querySelectorAll('section')).find((s) =>
    s.textContent.includes('تعديل الماكروز للأسبوع القادم')
  );
  if (!section) throw new Error('macro draft section not found');
  return section;
}

function macroInputs(container) {
  const inputs = Array.from(macroSection(container).querySelectorAll('input[type="number"]'));
  if (inputs.length !== 4) throw new Error(`expected 4 macro inputs, found ${inputs.length}`);
  return inputs; // DOM order: calories, protein, carbs, fats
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

// The review page is heavy and the fetch chain (queue -> program ->
// draft) takes several render passes under a shared-CPU VM, so waiting
// is condition-based with a generous budget instead of fixed sleeps.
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

describe('B25 C35: coach review macro draft', () => {
  let container;
  let root;

  beforeEach(() => {
    fetchCalls.length = 0;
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
    // Wait for the queue to load and the lazy program fetch to fill the
    // draft — the condition the fix guarantees.
    await waitFor(() => {
      if (!container.textContent.includes('عميل تجريبي')) throw new Error('queue not loaded');
      const values = macroInputs(container).map((i) => i.value);
      if (values.some((v) => v === '')) throw new Error(`draft not filled yet: ${values.join(',')}`);
      return values;
    });
  }

  it('opening a pending review auto-fills the draft with the current plan numbers', async () => {
    await renderReview();
    // The trial plan's real targets — never invented numbers.
    expect(macroInputs(container).map((i) => i.value)).toEqual(['2533', '180', '314', '62']);
  }, 30000);

  it('applying the suggestion visibly changes the draft and confirms it', async () => {
    await renderReview();
    const [, protein] = macroInputs(container);
    await act(async () => {
      setInputValue(protein, '200');
    });
    expect(protein.value).toBe('200');
    await act(async () => {
      findButton(container, 'تطبيق المقترح').click();
    });
    await waitFor(() => {
      expect(macroInputs(container).map((i) => i.value)).toEqual(['2533', '180', '314', '62']);
      expect(container.textContent).toContain('تم تطبيق');
    });
  }, 30000);

  it('approving a plan update while the draft is zero is blocked with a clear warning', async () => {
    await renderReview();
    // The coach zeroes the draft by hand (clears every field).
    const inputs = macroInputs(container);
    for (const input of inputs) {
      await act(async () => {
        setInputValue(input, '');
      });
    }
    await act(async () => {
      const reply = container.querySelector('textarea[placeholder*="اكتب التوجيه"]');
      setInputValue(reply, 'استمر يا بطل.');
    });
    await act(async () => {
      findButton(container, 'اعتماد وتحديث الخطة').click();
    });
    const alert = await waitFor(() => {
      const el = container.querySelector('[role="alert"]');
      if (!el) throw new Error('no approve warning yet');
      return el;
    });
    expect(alert.textContent).toContain('صفر');
    expect(fetchCalls.some((c) => c.url.includes('/approve'))).toBe(false);
  }, 30000);
});

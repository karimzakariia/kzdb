// @vitest-environment jsdom
// Edit-name button on the Customers page (coach UI): the Customers page
// has NO way to edit a client's name, so a stored name that is wrong (the
// trial client 1002 shows the generic fallback "مشترك جديد" in the list)
// can only be fixed by hand elsewhere. The page must offer a small inline
// edit next to the client name: Save calls the EXISTING admin endpoint
// POST /api/v1/coach/update-client with { client_id, full_name } (the
// internal user id, NOT the client_code), Cancel leaves the name alone,
// an empty name is never sent, and a failed save shows a clear error and
// keeps the old name. The list updates in place — no refetch, no reload.
//
// This harness renders the REAL Customers page with fetch stubbed to the
// real server shapes (GET /api/v1/clients list shape; the update-client
// POST shape from src/api/server.js) and proves:
//  1. every listed client row has an edit-name control (the defect: none
//     exists on base, so this test FAILS on base and passes after the fix);
//  2. saving calls update-client with the right internal id + new name
//     and the list shows the new name without refetching the list;
//  3. cancel leaves the name unchanged and sends nothing;
//  4. an empty/whitespace-only name is never sent and shows an error;
//  5. a failed save shows an error and keeps the old name.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { MemoryRouter } from '../frontend/node_modules/react-router-dom/dist/index.js';
import Customers from '../frontend/src/pages/Customers.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Presentational shells only — the rename logic under test stays real.
vi.mock('../frontend/src/components/layout/AdminLayout', () => ({
  default: ({ children }) => React.createElement('div', null, children),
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
vi.mock('../frontend/src/shared/components/table-search', () => ({
  TableSearch: ({ value, onChange }) => React.createElement('input', {
    type: 'text',
    'aria-label': 'بحث',
    value: value ?? '',
    onChange: (e) => onChange && onChange(e.target.value),
  }),
}));
vi.mock('../frontend/src/shared/components/tier-filter', () => ({
  TierFilter: () => React.createElement('div', null),
}));
vi.mock('../frontend/src/shared/components/refresh-button', () => ({
  RefreshButton: ({ onClick }) => React.createElement('button', { type: 'button', onClick }, 'تحديث'),
}));

// --- Server shapes, faithful to the live trial ---------------------------
// GET /api/v1/clients row shape. 1002 is the trial client whose stored
// name is poisoned (shows the generic fallback); 1001 is untouched.
const CLIENT_1002 = {
  id: 3,
  client_code: '1002',
  full_name: 'متدرب جديد',
  phone_number: '01099001190',
  subscription_package: 'MAX_4_MONTHS',
  subscription_status: 'ACTIVE',
  days_remaining: 100,
  plan_summary: {
    cleanGoal: 'تنشيف ونزول دهون',
    trainingSplit: 'علوي / سفلي',
    trainingDays: 3,
    nutritionCalories: 2533,
    nutritionProtein: 180,
    cardioSessions: 0,
    cardioStepsTarget: 8000,
    cardioStrategy: 'STEPS_ONLY',
    cardioHasPlan: true,
  },
};
const CLIENT_1001 = {
  id: 2,
  client_code: '1001',
  full_name: 'حوده زيكو',
  phone_number: '01018017523',
  subscription_package: 'MAX_4_MONTHS',
  subscription_status: 'ACTIVE',
  days_remaining: 90,
  plan_summary: {
    cleanGoal: 'تنشيف ونزول دهون',
    trainingSplit: 'علوي / سفلي',
    trainingDays: 3,
    nutritionCalories: 2500,
    nutritionProtein: 175,
    cardioSessions: 0,
    cardioStepsTarget: 8000,
    cardioStrategy: 'STEPS_ONLY',
    cardioHasPlan: true,
  },
};

const fetchCalls = [];
// Flip in a test to make the rename endpoint fail.
const updateBehaviour = { fail: false };

function stubFetch(resource, config = {}) {
  const url = String(resource);
  const method = String(config?.method || 'GET').toUpperCase();
  let parsedBody = null;
  try { parsedBody = config?.body ? JSON.parse(config.body) : null; } catch { parsedBody = null; }
  fetchCalls.push({ url, method, body: parsedBody, headers: config?.headers || {} });
  const json = (data, ok = true, status = 200) => ({ ok, status, json: async () => data });
  if (url.includes('/api/v1/clients')) return Promise.resolve(json({ clients: [CLIENT_1002, CLIENT_1001] }));
  if (url.includes('/api/v1/coach/update-client')) {
    if (updateBehaviour.fail) return Promise.resolve(json({ success: false, message: 'تعذر حفظ الاسم' }, false, 500));
    return Promise.resolve(json({ success: true, message: 'تم تحديث بيانات المشترك بنجاح' }));
  }
  return Promise.resolve(json({}, false, 404));
}

function findButton(container, text) {
  const buttons = Array.from(container.querySelectorAll('button'));
  const found = buttons.find((b) => b.textContent.trim() === text);
  if (!found) throw new Error(`button not found: ${text}`);
  return found;
}

function listShowsName(container, name) {
  return Array.from(container.querySelectorAll('strong')).some((s) => s.textContent.trim() === name);
}

function setInputValue(input, value) {
  const proto = window.HTMLInputElement.prototype;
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

describe('Customers page: edit client name', () => {
  let container;
  let root;

  beforeEach(() => {
    fetchCalls.length = 0;
    updateBehaviour.fail = false;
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

  async function renderCustomers() {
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
    await flush();
    await waitFor(() => {
      if (!listShowsName(container, 'متدرب جديد')) throw new Error('client list not loaded yet');
      if (!listShowsName(container, 'حوده زيكو')) throw new Error('second client not loaded yet');
    });
  }

  function openEditFor(containerEl, displayedName) {
    const nameEl = Array.from(containerEl.querySelectorAll('strong'))
      .find((s) => s.textContent.trim() === displayedName);
    if (!nameEl) throw new Error(`name not found in list: ${displayedName}`);
    const cell = nameEl.closest('td');
    if (!cell) throw new Error('name cell not found');
    const btn = Array.from(cell.querySelectorAll('button'))
      .find((b) => (b.getAttribute('aria-label') || '').includes('تعديل اسم'));
    if (!btn) throw new Error(`no edit-name control in the row of "${displayedName}"`);
    return btn;
  }

  it('every listed client row has an edit-name control (defect: none exists on base)', async () => {
    await renderCustomers();
    // Both rows — the poisoned-name trial client and the untouched one.
    expect(() => openEditFor(container, 'متدرب جديد')).not.toThrow();
    expect(() => openEditFor(container, 'حوده زيكو')).not.toThrow();
  }, 30000);

  it('saving calls update-client with the internal id + new name and updates the list in place', async () => {
    await renderCustomers();
    const listFetchesBefore = fetchCalls.filter((c) => c.url.includes('/api/v1/clients')).length;

    await act(async () => {
      openEditFor(container, 'متدرب جديد').click();
    });
    const input = await waitFor(() => {
      const el = container.querySelector('input[aria-label="اسم المشترك"]');
      if (!el) throw new Error('rename input not open yet');
      return el;
    });
    await act(async () => {
      setInputValue(input, 'عميل تجريبي');
    });
    await act(async () => {
      findButton(container, 'حفظ').click();
    });
    await waitFor(() => {
      if (!listShowsName(container, 'عميل تجريبي')) throw new Error('new name not in list yet');
    });

    // The POST went to the existing endpoint with the INTERNAL user id
    // (3), not the client_code ('1002'), and the trimmed new name.
    const updateCalls = fetchCalls.filter((c) => c.url.includes('/api/v1/coach/update-client'));
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0].method).toBe('POST');
    expect(updateCalls[0].body).toEqual({ client_id: 3, full_name: 'عميل تجريبي' });
    // The old name is gone from the list, and the list was NOT refetched
    // (in-place update, no reload).
    expect(listShowsName(container, 'متدرب جديد')).toBe(false);
    const listFetchesAfter = fetchCalls.filter((c) => c.url.includes('/api/v1/clients')).length;
    expect(listFetchesAfter).toBe(listFetchesBefore);
  }, 30000);

  it('cancel leaves the name unchanged and sends nothing', async () => {
    await renderCustomers();
    await act(async () => {
      openEditFor(container, 'متدرب جديد').click();
    });
    const input = await waitFor(() => {
      const el = container.querySelector('input[aria-label="اسم المشترك"]');
      if (!el) throw new Error('rename input not open yet');
      return el;
    });
    await act(async () => {
      setInputValue(input, 'اسم لن يحفظ');
    });
    await act(async () => {
      findButton(container, 'إلغاء').click();
    });
    await flush();
    expect(listShowsName(container, 'متدرب جديد')).toBe(true);
    expect(listShowsName(container, 'اسم لن يحفظ')).toBe(false);
    expect(fetchCalls.some((c) => c.url.includes('/api/v1/coach/update-client'))).toBe(false);
  }, 30000);

  it('an empty name is never sent and shows an error', async () => {
    await renderCustomers();
    await act(async () => {
      openEditFor(container, 'متدرب جديد').click();
    });
    const input = await waitFor(() => {
      const el = container.querySelector('input[aria-label="اسم المشترك"]');
      if (!el) throw new Error('rename input not open yet');
      return el;
    });
    await act(async () => {
      setInputValue(input, '   ');
    });
    await act(async () => {
      findButton(container, 'حفظ').click();
    });
    await flush();
    expect(fetchCalls.some((c) => c.url.includes('/api/v1/coach/update-client'))).toBe(false);
    const alert = container.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert.textContent.length).toBeGreaterThan(0);
    // Closing the editor shows the list again with the old name intact.
    await act(async () => {
      findButton(container, 'إلغاء').click();
    });
    await flush();
    expect(listShowsName(container, 'متدرب جديد')).toBe(true);
  }, 30000);

  it('a failed save shows an error and keeps the old name', async () => {
    updateBehaviour.fail = true;
    await renderCustomers();
    await act(async () => {
      openEditFor(container, 'متدرب جديد').click();
    });
    const input = await waitFor(() => {
      const el = container.querySelector('input[aria-label="اسم المشترك"]');
      if (!el) throw new Error('rename input not open yet');
      return el;
    });
    await act(async () => {
      setInputValue(input, 'عميل تجريبي');
    });
    await act(async () => {
      findButton(container, 'حفظ').click();
    });
    const alert = await waitFor(() => {
      const el = container.querySelector('[role="alert"]');
      if (!el) throw new Error('no rename error shown yet');
      return el;
    });
    expect(alert.textContent.length).toBeGreaterThan(0);
    // The editor stays open on the failed row (the typed name is still
    // in the input, unsaved). Closing it shows the list again with the
    // old name intact — nothing was written.
    await act(async () => {
      findButton(container, 'إلغاء').click();
    });
    await flush();
    expect(listShowsName(container, 'متدرب جديد')).toBe(true);
    expect(listShowsName(container, 'عميل تجريبي')).toBe(false);
  }, 30000);
});

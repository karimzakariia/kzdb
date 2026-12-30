// @vitest-environment jsdom
// Step 3, section B: the client web app's daily screens.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { MemoryRouter } from '../frontend/node_modules/react-router-dom/dist/index.js';
import { enqueueLog, flushQueue, loadQueue } from '../frontend/src/pages/ClientInteractiveApp/utils/clientOfflineQueue.js';
import { logoutClient } from '../frontend/src/pages/ClientInteractiveApp/utils/clientSession.js';
import { useClientInteractiveData } from '../frontend/src/pages/ClientInteractiveApp/hooks/useClientInteractiveData.js';
import { SubscriptionBanner, SubscriptionLockScreen } from '../frontend/src/pages/ClientInteractiveApp/components/SubscriptionNotices.jsx';
import { ChangePasswordForm } from '../frontend/src/pages/ClientInteractiveApp/components/AccountActions.jsx';
import ExerciseSwapModal from '../frontend/src/pages/ClientInteractiveApp/components/ExerciseSwapModal.jsx';
import CheckinHistorySection from '../frontend/src/pages/ClientInteractiveApp/components/CheckinHistorySection.jsx';
import { resolvePrehabSessionType } from '../frontend/src/pages/ClientInteractiveApp/utils/prehabSessionType.js';
import { todayClientDayNumber } from '../frontend/src/pages/ClientInteractiveApp/utils/sessionDayInfo.js';
import ExerciseVideoModal from '../frontend/src/components/modals/ExerciseVideoModal.jsx';
import ClientOnlineRenewal from '../frontend/src/pages/ClientOnlineRenewal.jsx';
import ClientLogin from '../frontend/src/pages/ClientLogin.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const h = React.createElement;
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

const SETTINGS = {
  success: true,
  whatsappNumber: '201000000000',
  instapayAddress: '',
  bankDetails: '',
  packages: [
    { id: 'MAX_X', tier: 'MAX', name_ar: 'ماكس تجريبي', total_days: 90, price_egp: 5000, renewal_price_egp: 4100, active: true, order: 1 },
    { id: 'ELITE_X', tier: 'ELITE', name_ar: 'إيليت تجريبي', total_days: 60, price_egp: 3000, active: true, order: 2 },
  ],
};

let calls;
let routes;
let container;
let root;

beforeEach(() => {
  calls = [];
  routes = {};
  localStorage.clear();
  sessionStorage.clear();
  globalThis.fetch = vi.fn(async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
    const key = Object.keys(routes).find((k) => String(url).includes(k));
    if (!key) return json({}, 404);
    return typeof routes[key] === 'function' ? routes[key](url, opts) : routes[key];
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
});

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const render = async (el) => {
  await act(async () => { root.render(h(MemoryRouter, null, el)); });
  await flush();
};
const type = async (input, value) => act(async () => {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
});
const submit = async () => {
  await act(async () => { container.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); });
  await flush();
};
const sent = (part) => calls.filter((c) => c.url.includes(part));

const meal = (clientId = '1001') => enqueueLog({ actionType: 'CHECK_MEAL', clientId, payload: { mealId: 'm1', completed: true } });

describe('offline queue', () => {
  it('keeps a log on a network failure or 5xx and sends it once later', async () => {
    meal();
    routes['meal-logs'] = () => { throw new Error('offline'); };
    await flushQueue('1001');
    routes['meal-logs'] = json({ error: 'x' }, 503);
    await flushQueue('1001');
    expect(loadQueue()).toHaveLength(1);
    routes['meal-logs'] = json({ success: true }, 201);
    await Promise.all([flushQueue('1001'), flushQueue('1001')]);
    expect(loadQueue()).toHaveLength(0);
    const ids = sent('meal-logs').map((c) => c.body.action_id);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(1);
  });

  it('stops retrying a refused log, and keeps a subscription-blocked one', async () => {
    meal();
    routes['meal-logs'] = json({ error: 'bad' }, 400);
    await flushQueue('1001');
    await flushQueue('1001');
    expect(sent('meal-logs')).toHaveLength(1);
    expect(loadQueue()[0].syncStatus).toBe('REJECTED');
    localStorage.clear();
    meal();
    routes['meal-logs'] = json({ code: 'SUBSCRIPTION_EXPIRED' }, 403);
    const res = await flushQueue('1001');
    expect(res.blocked.code).toBe('SUBSCRIPTION_EXPIRED');
    expect(loadQueue()).toHaveLength(1);
  });

  it('never sends another client\'s log', async () => {
    meal('1001');
    routes['meal-logs'] = json({ success: true }, 201);
    await flushQueue('1002');
    expect(sent('meal-logs')).toHaveLength(0);
    expect(loadQueue()).toHaveLength(1);
  });
});

describe('logout', () => {
  const seed = () => {
    for (const [k, v] of Object.entries({
      kz_client_token: 't', token: 't', user: '{}', kz_client_code: '1001',
      kz_cached_program_1001: '{}', kz_meals_1001_day_1: '[]',
    })) localStorage.setItem(k, v);
  };

  it('ends the server session, clears the device and the saved API answers', async () => {
    seed();
    meal();
    routes['meal-logs'] = () => { throw new Error('offline'); };
    routes['logout-all'] = json({ success: true });
    const deleted = [];
    window.caches = globalThis.caches = { keys: async () => ['z-coaching-api-v2', 'z-coaching-static-v2'], delete: async (k) => deleted.push(k) };
    const redirect = vi.fn();
    await logoutClient({ redirect });
    expect(sent('logout-all')[0].method).toBe('POST');
    expect(Object.keys(localStorage)).toEqual(['kz_offline_queue']);
    expect(loadQueue()[0].clientId).toBe('1001');
    expect(deleted).toEqual(['z-coaching-api-v2']);
    expect(redirect).toHaveBeenCalled();
    delete window.caches;
    delete globalThis.caches;
  });

  it('a coach preview never signs the real client out', async () => {
    seed();
    localStorage.setItem('z_coach_user', JSON.stringify({ role: 'ADMIN' }));
    localStorage.setItem('z_auth_token', 'coach');
    await logoutClient({ redirect: () => {} });
    expect(sent('logout-all')).toHaveLength(0);
    expect(localStorage.getItem('kz_client_code')).toBeNull();
  });
});

describe('change password', () => {
  it('posts both passwords and stores the fresh token', async () => {
    routes['change-password'] = json({ success: true, token: 'fresh' });
    await render(h(ChangePasswordForm));
    const inputs = container.querySelectorAll('input[type="password"]');
    await type(inputs[0], 'Old-Dummy-1234');
    await type(inputs[1], 'New-Dummy-1234');
    await type(inputs[2], 'New-Dummy-1234');
    await submit();
    expect(sent('change-password')[0].body).toEqual({ current_password: 'Old-Dummy-1234', new_password: 'New-Dummy-1234' });
    expect(localStorage.getItem('kz_client_token')).toBe('fresh');
  });
});

describe('subscription screens', () => {
  it('shows the frozen and expired screens, and the banner only in the last 7 days', async () => {
    routes['public/settings'] = json(SETTINGS);
    await render(h(SubscriptionLockScreen, { subscription: { status: 'FROZEN' } }));
    expect(container.textContent).toContain('اشتراكك مجمّد مؤقتاً');
    await render(h(SubscriptionLockScreen, { subscription: { status: 'EXPIRED', end_date: '2026-12-01' } }));
    expect(container.textContent).toContain('انتهى اشتراكك');
    expect(container.querySelector('[data-testid="lock-packages"]').textContent).toContain('ماكس تجريبي');
    await render(h(SubscriptionBanner, { subscription: { status: 'EXPIRING_SOON', days_remaining: 3 } }));
    expect(container.querySelector('[data-testid="subscription-banner"]')).not.toBeNull();
    await render(h(SubscriptionBanner, { subscription: { status: 'ACTIVE', days_remaining: 30 } }));
    expect(container.querySelector('[data-testid="subscription-banner"]')).toBeNull();
  });
});

describe('the daily app hook', () => {
  let app;
  const Probe = () => { app = useClientInteractiveData(); return null; };
  const item = { id: 'i1', code: 'CHICKEN_BREAST', name: 'دجاج', p: 30, c: 0, f: 3, cal: 150 };

  const start = async () => {
    localStorage.setItem('kz_client_code', '1001');
    localStorage.setItem(`kz_meals_1001_day_${todayClientDayNumber()}`,
      JSON.stringify([{ id: 'm1', title: 'فطور', completed: false, items: [item], macros: { calories: 150 } }]));
    await render(h(Probe));
  };

  it('sends a ticked meal at once, and keeps it when the network is down', async () => {
    routes['meal-logs'] = json({ success: true }, 201);
    await start();
    await act(async () => { app.handleToggleMealCompleted('m1'); });
    await flush();
    expect(sent('meal-logs')[0].body).toMatchObject({ user_id: '1001', meal_id: 'm1', completed: true });
    expect(loadQueue()).toHaveLength(0);
    routes['meal-logs'] = () => { throw new Error('offline'); };
    await act(async () => { app.handleToggleMealCompleted('m1'); });
    await flush();
    expect(loadQueue()).toHaveLength(1);
  });

  it('recomputes the meal header after a food swap', async () => {
    await start();
    await act(async () => { app.setActiveSwapItem(item); app.setSwapMealId('m1'); });
    await act(async () => {
      app.handleExecuteSwap({ replacement_food: { code: 'WHITE_RICE', name_ar: 'أرز', portion_g: 200, macros: { protein_g: 5, carbs_g: 56, fat_g: 1, calories_kcal: 260 } } });
    });
    expect(app.meals[0].macros).toEqual({ calories: 260, protein: 5, carbs: 56, fats: 1 });
  });
});

describe('exercise screens', () => {
  it('sends the injuries, shows an honest empty state and no fixed substitutes', async () => {
    routes['exercises/swaps'] = json({ success: true, swaps: [] });
    await render(h(ExerciseSwapModal, {
      exerciseSwapTarget: { exercise: { code: 'UNKNOWN_MOVE' }, exIdx: 0 },
      exerciseSwapFilter: 'ALL', setExerciseSwapFilter: () => {}, clientInjuries: ['KNEE'],
      workoutSession: { exercises: [] }, setWorkoutSession: () => {}, onClose: () => {},
    }));
    expect(sent('exercises/swaps')[0].url).toContain('injury=KNEE');
    expect(container.textContent).toContain('لا يوجد بديل آمن');
    expect(container.textContent).not.toContain('دمبلز بريس مسطح');
  });

  it('replaces every name after a swap', async () => {
    routes['exercises/swaps'] = json({ success: true, swaps: [{ exercise_code: 'LEG_PRESS', name_ar: 'ضغط الأرجل', name_en: 'Leg Press' }] });
    let session = { exercises: [{ code: 'BARBELL_SQUAT', id: 'BARBELL_SQUAT', name: 'Squat', nameAr: 'سكوات', nameEn: 'Squat', video_url: 'old' }] };
    await render(h(ExerciseSwapModal, {
      exerciseSwapTarget: { exercise: session.exercises[0], exIdx: 0 },
      exerciseSwapFilter: 'ALL', setExerciseSwapFilter: () => {},
      workoutSession: session, setWorkoutSession: (next) => { session = typeof next === 'function' ? next(session) : next; }, onClose: () => {},
    }));
    const approve = [...container.querySelectorAll('button')].find((b) => b.textContent.includes('اعتماد البديل'));
    await act(async () => { approve.click(); });
    const swapped = session.exercises[0];
    expect(swapped.code).toBe('LEG_PRESS');
    expect(swapped.nameAr).toBe(swapped.name_ar);
    expect(swapped.nameAr).not.toBe('سكوات');
    expect(swapped.nameEn).not.toBe('Squat');
    expect(swapped.video_url).toBe('');
  });

  it('the video modal titles a plan exercise and its muscle and equipment', async () => {
    await render(h(ExerciseVideoModal, {
      exercise: { code: 'BARBELL_SQUAT', nameAr: 'سكوات بالبار', nameEn: 'Barbell Squat', muscle_group: 'QUADS', equipment_ar: 'بار' },
      onClose: () => {},
    }));
    expect(document.body.textContent).toContain('سكوات بالبار');
    expect(document.body.textContent).toContain('عضلة: QUADS');
    expect(document.body.textContent).toContain('أداة: بار');
  });

  it('picks the leg warm-up on leg days', () => {
    expect(resolvePrehabSessionType({ sessionCode: 'LOWER_A' })).toBe('LOWER');
    expect(resolvePrehabSessionType({ title: 'تمرين الأرجل' })).toBe('LOWER');
    expect(resolvePrehabSessionType({ exercises: [{ code: 'BARBELL_SQUAT' }, { code: 'LEG_CURL' }] })).toBe('LOWER');
    expect(resolvePrehabSessionType({ sessionCode: 'FULL_BODY_A' })).toBe('FULL_BODY');
    expect(resolvePrehabSessionType({ sessionCode: 'UPPER_B' })).toBe('UPPER');
  });

  it('shows the coach reply in the check-in history', async () => {
    await render(h(CheckinHistorySection, {
      checkins: [{ id: 1, week_number: 1, status: 'APPROVED', coach_notes: 'زود الماء', createdAt: '2026-12-01' }],
    }));
    for (const b of container.querySelectorAll('button')) await act(async () => { b.click(); });
    expect(container.textContent).toContain('زود الماء');
  });
});

describe('renewal page', () => {
  it('offers the live packages, calls no staff route and prints no invented account', async () => {
    routes['public/settings'] = json(SETTINGS);
    await render(h(ClientOnlineRenewal));
    expect(container.textContent).toContain('ماكس تجريبي');
    expect(container.textContent).toContain('4,100');
    expect(container.textContent).not.toContain('EG12');
    expect(sent('/api/v1/clients')).toHaveLength(0);
    const elite = [...container.querySelectorAll('button')].find((b) => b.textContent.includes('ELITE'));
    await act(async () => { elite.click(); });
    expect(container.textContent).toContain('3,000');
  });
});

describe('login', () => {
  it('moves to the password step without spending a login attempt', async () => {
    await render(h(ClientLogin, { onLoginSuccess: () => {} }));
    const inputs = container.querySelectorAll('input');
    await type(inputs[0], '01000001001');
    await type(inputs[1], '1001');
    await submit();
    expect(sent('login-fast')).toHaveLength(0);
    expect(container.querySelectorAll('input[type="password"]')).toHaveLength(1);
    expect(container.textContent).toContain('أنشئ كلمة مرور');
  });
});

describe('service worker', () => {
  const load = (network) => {
    const stores = new Map();
    const store = (name) => stores.get(name) || stores.set(name, new Map()).get(name);
    const caches = {
      open: async (name) => ({
        put: async (req, res) => store(name).set(req.url, res),
        match: async (req) => store(name).get(req.url),
        delete: async (req) => store(name).delete(req.url),
        addAll: async () => {},
      }),
      match: async () => undefined,
      keys: async () => [...stores.keys()],
      delete: async (k) => stores.delete(k),
    };
    const on = {};
    new Function('self', 'caches', 'fetch', readFileSync('frontend/public/sw.js', 'utf8'))(
      { addEventListener: (t, fn) => { on[t] = fn; }, skipWaiting() {}, clients: { claim() {} } }, caches, network);
    const get = (path) => {
      let answer;
      on.fetch({ request: { method: 'GET', url: `https://app.test${path}` }, respondWith: (p) => { answer = p; } });
      return answer;
    };
    return { get, stores, on };
  };

  it('asks the network first for the plan and falls back only offline', async () => {
    let answer = { status: 200, clone: () => 'v1', v: 1 };
    const sw = load(async () => { if (!answer) throw new Error('offline'); return answer; });
    await sw.get('/api/v1/programs/active/1001');
    answer = { status: 200, clone: () => 'v2', v: 2 };
    expect((await sw.get('/api/v1/programs/active/1001')).v).toBe(2);
    answer = null;
    expect(await sw.get('/api/v1/programs/active/1001')).toBe('v2');
  });

  it('never stores auth, profile or notification answers, and drops old caches', async () => {
    const sw = load(async () => ({ status: 200, clone: () => 'x' }));
    for (const p of ['/api/v1/auth/profile', '/api/v1/profile', '/api/v1/notifications']) expect(sw.get(p)).toBeUndefined();
    sw.stores.set('z-coaching-v1', new Map());
    let done;
    sw.on.activate({ waitUntil: (p) => { done = p; } });
    await done;
    expect(sw.stores.has('z-coaching-v1')).toBe(false);
  });
});

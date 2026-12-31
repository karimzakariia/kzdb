// @vitest-environment jsdom
// Step 4, group D: the daily client app - swaps and marks that survive a refresh, meals of today,
// signed-out devices, typed numbers and the offline list.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { MemoryRouter } from '../frontend/node_modules/react-router-dom/dist/index.js';
import { useClientInteractiveData } from '../frontend/src/pages/ClientInteractiveApp/hooks/useClientInteractiveData.js';
import ExerciseSwapModal from '../frontend/src/pages/ClientInteractiveApp/components/ExerciseSwapModal.jsx';
import RejectedLogsNotice from '../frontend/src/pages/ClientInteractiveApp/components/RejectedLogsNotice.jsx';
import { adaptProgramToInteractiveMeals, adaptSessionToInteractiveWorkout } from '../frontend/src/pages/ClientInteractiveApp/utils/programAdapters.js';
import { cleanDecimal, cleanInteger } from '../frontend/src/pages/ClientInteractiveApp/utils/numberInput.js';
import { enqueueLog, flushQueue, loadQueue } from '../frontend/src/pages/ClientInteractiveApp/utils/clientOfflineQueue.js';
import { todayClientDayNumber } from '../frontend/src/pages/ClientInteractiveApp/utils/sessionDayInfo.js';
import { cacheGymRushCatalogLocally } from '../frontend/src/utils/offlineWorkoutSync.js';
import { GYM_RUSH_EQUIVALENCE_CATALOG } from '../frontend/src/utils/biomechanicsFirewallEngine.js';
import { formatItemPortionDisplay } from '../frontend/src/utils/foodSwapEngine.js';
import { getPrepOptionsForFood } from '../frontend/src/utils/culinaryRecipes.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const h = React.createElement;
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

let calls; let routes; let container; let root; let app;
beforeEach(() => {
  calls = []; routes = {}; app = null;
  localStorage.clear(); sessionStorage.clear();
  localStorage.setItem('kz_client_code', '1001');
  globalThis.fetch = vi.fn(async (url, opts = {}) => {
    calls.push({ url: String(url), body: opts.body ? JSON.parse(opts.body) : null });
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

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const render = async (el) => {
  await act(async () => { root.render(h(MemoryRouter, null, el)); });
  await flush();
};
const Probe = () => { app = useClientInteractiveData(); return null; };

const session = (name) => ({ session_name: name, exercises: [{ exercise_code: 'BARBELL_BENCH_PRESS', name_en: 'Barbell Bench Press', sets: 3, reps: '8-10' }] });
const plan = (version = 1) => ({
  has_program: true,
  program_id: 6,
  version,
  plan_approval_status: 'APPROVED',
  user: { full_name: 'متدرب', plan_approval_status: 'APPROVED' },
  master_program: {
    client_profile: { training_environment: 'commercial_gym', injuries: [] },
    training_program: { rest_days: [], weeks: [{ week_number: 1, sessions: [session('A'), session('B'), session('C'), session('D'), session('E'), session('F'), session('G')] }] },
    nutrition: { meals: [{ title: 'فطور', items: [{ code: 'WHITE_RICE', name: 'أرز', cal: 100 }] }] },
  },
});
const start = async () => {
  routes['programs/active'] = () => json(plan(app?.version || 1));
  await render(h(Probe));
  await flush();
};
const remount = async () => {
  await act(async () => { root.unmount(); });
  root = createRoot(container);
  await render(h(Probe));
  await flush();
};
const swapFirst = () => act(async () => {
  app.setWorkoutSession((prev) => {
    const exercises = [...prev.exercises];
    exercises[0] = { ...exercises[0], id: 'DUMBBELL_BENCH_PRESS', code: 'DUMBBELL_BENCH_PRESS', nameEn: 'Dumbbell Bench Press' };
    return { ...prev, exercises };
  });
});

describe('a swap and a done mark', () => {
  it('survive a refresh, a day change and a reload, and the swapped code is what gets logged', async () => {
    await start();
    await swapFirst();
    await act(async () => { app.handleToggleExerciseCompleted('DUMBBELL_BENCH_PRESS'); });
    const today = app.selectedDay;
    await act(async () => { window.dispatchEvent(new window.Event('focus')); });
    await flush();
    expect(app.workoutSession.exercises[0]).toMatchObject({ code: 'DUMBBELL_BENCH_PRESS', completed: true });
    await act(async () => { app.setSelectedDay((today % 7) + 1); });
    await flush();
    expect(app.workoutSession.exercises[0].code).toBe('BARBELL_BENCH_PRESS');
    await act(async () => { app.setSelectedDay(today); });
    await flush();
    expect(app.workoutSession.exercises[0].code).toBe('DUMBBELL_BENCH_PRESS');
    await remount();
    expect(app.workoutSession.exercises[0]).toMatchObject({ code: 'DUMBBELL_BENCH_PRESS', completed: true, targetSets: 3 });

    routes['workout-logs'] = json({ success: true }, 201);
    await act(async () => { app.updateLogDraft('DUMBBELL_BENCH_PRESS', 'weight_kg', '20'); app.updateLogDraft('DUMBBELL_BENCH_PRESS', 'last_set_reps', '8'); });
    await act(async () => { await app.submitSessionLog(); });
    await flush();
    const body = calls.find((c) => c.url.endsWith('/workout-logs')).body;
    expect(body.logged_exercises[0].exercise_code).toBe('DUMBBELL_BENCH_PRESS');
    expect(body.completed_at).toBeTruthy();
    // The saved message is still there after the response updated the screen.
    expect(app.sessionLogStatus?.type).toBe('success');
  });

  it('are dropped when the plan changes', async () => {
    await start();
    await swapFirst();
    routes['programs/active'] = json(plan(2));
    await act(async () => { window.dispatchEvent(new window.Event('focus')); });
    await flush();
    expect(app.workoutSession.exercises[0].code).toBe('BARBELL_BENCH_PRESS');
  });
});

describe('meals', () => {
  it('are ticked and logged for today, whatever day the workout tab shows', async () => {
    await start();
    const today = todayClientDayNumber();
    await act(async () => { app.setSelectedDay((today % 7) + 1); });
    await flush();
    routes['meal-logs'] = json({ success: true }, 201);
    await act(async () => { app.handleToggleMealCompleted('m1'); });
    await flush();
    expect(calls.find((c) => c.url.includes('meal-logs')).body.day_number).toBe(today);
    expect(app.meals[0].completed).toBe(true);
  });

  it('start unticked on another date, keeping the swapped food', async () => {
    localStorage.setItem(`kz_meals_1001_day_${todayClientDayNumber()}`, JSON.stringify([
      { id: 'm1', title: 'فطور', completed: true, completed_on: '2000-1-1', items: [{ id: 'i1', code: 'BOILED_POTATOES', name: 'بطاطس' }] },
    ]));
    await render(h(Probe));
    expect(app.meals[0].completed).toBe(false);
    expect(app.meals[0].items[0].code).toBe('BOILED_POTATOES');
  });
});

describe('a signed-out device', () => {
  it('drops the cached plan, goes to the login page and keeps the unsent logs', async () => {
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { ...original, assign } });
    try {
      localStorage.setItem('kz_cached_program_1001', JSON.stringify({ program: plan() }));
      enqueueLog({ actionType: 'CHECK_MEAL', clientId: '1001', payload: { mealId: 'm1' } });
      routes['programs/active'] = json({ error: 'x' }, 401);
      routes['meal-logs'] = json({ error: 'x' }, 401);
      await render(h(Probe));
      await flush();
      expect(assign).toHaveBeenCalledWith('/login');
      expect(app.clientProgram).toBeNull();
      expect(localStorage.getItem('kz_cached_program_1001')).toBeNull();
      expect(loadQueue()).toHaveLength(1);
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
    }
  });
});

describe('refused logs', () => {
  it('are told to the client', async () => {
    await render(h(RejectedLogsNotice));
    enqueueLog({ actionType: 'CHECK_MEAL', clientId: '1001', payload: { mealId: '', mealTitle: 'الغداء' } });
    routes['meal-logs'] = json({ error: 'bad' }, 400);
    await act(async () => { await flushQueue('1001'); });
    expect(container.textContent).toContain('الغداء');
    await act(async () => { container.querySelector('button').click(); });
    expect(container.textContent).toBe('');
    expect(loadQueue()).toHaveLength(0);
  });
});

describe('typed numbers', () => {
  it('reads Arabic digits and every decimal separator', () => {
    expect(cleanDecimal('17,5')).toBe('17.5');
    expect(cleanDecimal('١٧٫٥')).toBe('17.5');
    expect(cleanDecimal('۱۷.۵')).toBe('17.5');
    expect(cleanInteger('٨')).toBe('8');
  });
});

describe('the offline list', () => {
  const open = async (injuries, ownedEquipment) => {
    cacheGymRushCatalogLocally({ catalog: GYM_RUSH_EQUIVALENCE_CATALOG });
    routes['exercises/swaps'] = () => { throw new Error('offline'); };
    await render(h(ExerciseSwapModal, {
      exerciseSwapTarget: { exercise: { code: 'LAT_PULLDOWN', name: 'Lat Pulldown', ownedEquipment }, exIdx: 0 },
      clientInjuries: injuries, setWorkoutSession: () => {}, onClose: () => {},
    }));
  };
  const approvals = () => [...container.querySelectorAll('button')].filter((b) => b.textContent.includes('اعتماد البديل'));

  it('reads the saved catalogue for a healthy client', async () => {
    await open(['سليم / متابعة سريرية'], ['CABLE_STATION', 'BODYWEIGHT']);
    expect(approvals()).toHaveLength(1);
  });
  it('offers nothing with a real injury or without the equipment', async () => {
    await open(['الكوع'], ['CABLE_STATION']);
    expect(approvals()).toHaveLength(0);
    expect(container.textContent).not.toContain('بديل زحمة الجيم الفوري');
  });
});

describe('what the client reads', () => {
  it("shows the coach's technique note and never an engine reason", () => {
    const [noted, coded] = adaptSessionToInteractiveWorkout({ exercises: [
      { exercise_code: 'A', cues_ar: 'انزل بالبار ببطء' },
      { exercise_code: 'B', cues_ar: 'HELD_SLOT: ELBOW_INJURY_HELD' },
    ] }).exercises;
    expect(noted.safetyNote).toBe('انزل بالبار ببطء');
    expect(coded.safetyNote).not.toContain('ELBOW_INJURY');
  });

  it('copes with a session that has no exercises', () => {
    expect(() => adaptSessionToInteractiveWorkout({ exercises: [] })).not.toThrow();
  });

  it('drops a meal title naming a food that was removed', () => {
    const title = (recipe, names) => adaptProgramToInteractiveMeals({ nutrition_program: { culinary_meals: [
      { meal_number: 2, recipe_title_ar: recipe, items: names.map((name_ar) => ({ name_ar })) },
    ] } })[0].title;
    expect(title('أوراك دجاج مع أرز', ['صدر دجاج', 'أرز أبيض'])).toBe('وجبة الغداء');
    expect(title('صدر دجاج مع أرز', ['صدر دجاج', 'أرز أبيض'])).toBe('صدر دجاج مع أرز');
  });

  it('measures eggs as eggs and gives vegetables no egg tip', () => {
    expect(formatItemPortionDisplay({ food_code: 'EGG_WHOLE_HARD_BOILED', amount_g: 100, macro_type: 'VEGGIES' }).hand_text).toContain('بيض');
    expect(getPrepOptionsForFood('SAUTEED_VEGGIES')).not.toBe(getPrepOptionsForFood('EGGS'));
  });
});

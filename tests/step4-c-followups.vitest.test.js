// @vitest-environment jsdom
// Step 4, coordinator follow-ups: swaps across weeks, refused saves in the macro calculator,
// recipe ideas and exclusions, and the coach's gym rush card.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';

import { replaceExerciseAcrossWeeks } from '../frontend/src/pages/CoachEditor/utils/replaceExercise.js';
import { getPrepOptionsForFood } from '../frontend/src/utils/culinaryRecipes.js';
import { CoachSwapExerciseModal } from '../frontend/src/pages/CoachEditor/components/modals/CoachExerciseModals.jsx';
import { getGymRushEquivalentSwap, GYM_RUSH_EQUIVALENCE_CATALOG } from '../frontend/src/utils/biomechanicsFirewallEngine.js';
import FoodPrepModal from '../frontend/src/pages/ClientInteractiveApp/components/FoodPrepModal.jsx';

vi.mock('../frontend/src/components/layout/AdminLayout', () => ({ default: ({ children }) => children }));
vi.mock('../frontend/src/components/common/CurvedSelect', async () => {
  const R = await import('../frontend/node_modules/react/index.js');
  return { default: ({ value, onChange, children }) => R.createElement('select', { value, onChange }, children) };
});

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container, root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});
const render = (element) => act(async () => { root.render(element); });

describe('T2-12: a replacement covers the shown week and the later ones', () => {
  const week = (n, rows) => ({ week_number: n, sessions: [{ exercises: rows }] });
  const row = (code, sets) => ({ code, sets });
  const weeks = [
    week(1, [row('LEG_PRESS', 3), row('CURL', 3)]),
    week(2, [row('LEG_PRESS', 4), row('CURL', 3)]),
    week(3, [row('CURL', 3), row('LEG_PRESS', 5)]),
    week(4, [row('CURL', 3)]),
  ];
  const patch = (old) => ({ ...old, code: 'GOBLET_SQUAT' });
  it('matches by code, keeps each week dose, skips weeks without it and leaves earlier weeks', () => {
    const out = replaceExerciseAcrossWeeks(weeks, 2, 0, 0, patch);
    const codes = out.map((w) => w.sessions[0].exercises.map((e) => `${e.code}:${e.sets}`));
    expect(codes).toEqual([
      ['LEG_PRESS:3', 'CURL:3'],
      ['GOBLET_SQUAT:4', 'CURL:3'],
      ['CURL:3', 'GOBLET_SQUAT:5'],
      ['CURL:3'],
    ]);
  });
  it('fills a held row in every following week', () => {
    const held = [1, 2].map((n) => week(n, [row('HELD_SLOT_HORIZONTAL_PUSH', null), row('HELD_SLOT_VERTICAL_PUSH', null)]));
    const out = replaceExerciseAcrossWeeks(held, 1, 0, 1, patch);
    expect(out.map((w) => w.sessions[0].exercises.map((e) => e.code))).toEqual([
      ['HELD_SLOT_HORIZONTAL_PUSH', 'GOBLET_SQUAT'],
      ['HELD_SLOT_HORIZONTAL_PUSH', 'GOBLET_SQUAT'],
    ]);
  });
});

describe('recipe ideas respect exclusions', () => {
  const texts = (r) => JSON.stringify(r || {});
  it('a lactose intolerant client is not offered milk or yogurt', () => {
    expect(texts(getPrepOptionsForFood('OATS'))).toContain('حليب');
    const out = texts(getPrepOptionsForFood('OATS', { is_lactose_intolerant: true }));
    expect(out).not.toContain('حليب');
    expect(out).not.toContain('زبادي');
  });
  it('egg and fish allergies drop those ingredients, and nothing left means no ideas', () => {
    expect(getPrepOptionsForFood('EGGS', { allergies: ['بيض'] })).toBeNull();
    const rice = getPrepOptionsForFood('RICE', { allergies: ['fish'] });
    expect(texts(rice)).not.toMatch(/سمك|تونة|جمبري/);
    expect(getPrepOptionsForFood('OATS', {})).toBe(getPrepOptionsForFood('OATS'));
  });
  it('the client prep window passes the profile through', async () => {
    const item = { code: 'OATS', name: 'شوفان', amount: 50, unit: 'جم' };
    await render(React.createElement(FoodPrepModal, { activePrepItem: item, onClose: () => {}, clinicalProfile: { allergies: ['dairy'] } }));
    expect(container.textContent).not.toContain('حليب خالي الدسم');
  });
});

describe('the coach gym rush card follows the injury rules', () => {
  const key = Object.keys(GYM_RUSH_EQUIVALENCE_CATALOG)
    .find((k) => getGymRushEquivalentSwap(k).found && !getGymRushEquivalentSwap(k, null, ['shoulder']).found);
  const open = (clientInjuries) => render(React.createElement(CoachSwapExerciseModal, {
    key: String(clientInjuries), swapExModal: { open: true, sessionIdx: 0, exIdx: 0, currentEx: { code: key, name: key } },
    setSwapExModal: () => {}, swapExSearch: '', setSwapExSearch: () => {}, allExercisesList: [],
    handleExecuteExerciseSwap: () => {}, clientInjuries, clientTrainingEnvironment: 'commercial_gym',
  }));
  it('is not offered when it loads an injured joint', async () => {
    expect(key).toBeTruthy();
    await open([]);
    expect(container.textContent).toContain('تطبيق بديل الزحمة');
    await open(['shoulder']);
    expect(container.textContent).not.toContain('تطبيق بديل الزحمة');
  });
});

describe('the macro calculator and a refused save', () => {
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  const click = async (label) => {
    const el = [...document.querySelectorAll('button')].find((b) => b.textContent.includes(label));
    await act(async () => { el.click(); });
    await settle();
  };
  it('shows the reasons, reports success only after the server saved', async () => {
    const sent = [];
    let answer = { status: 422, body: { code: 'PLAN_NOT_SERVABLE', error: 'لم يتم الحفظ', issues: [{ message_ar: 'وجبة فيها حساسية' }] } };
    const json = (status, body) => Promise.resolve({ ok: status < 300, status, json: async () => body });
    window.fetch = global.fetch = vi.fn((url, options) => {
      if (String(url).includes('update-custom')) { sent.push(JSON.parse(options.body)); return json(answer.status, answer.body); }
      if (String(url).includes('calculate-targets')) return json(200, { targets: { target_calories_kcal: 2000, calories: 2000, calories_kcal: 2000, protein_g: 150, carbs_g: 200, carbohydrate_g: 200, fat_g: 60, fats_g: 60, bmr_kcal: 1700, tdee_kcal: 2400 } });
      if (String(url).includes('/programs/active/')) return json(200, { master_program: {} });
      if (String(url).includes('/clients')) return json(200, { clients: [{ id: 1, client_code: '1001', full_name: 'متدرب', first_name: 'متدرب', weight_kg: 80, height_cm: 175, weight: 80, height: 175, age: 30 }] });
      return json(200, {});
    });
    window.alert = vi.fn();
    const { default: MacroCalculator } = await import('../frontend/src/pages/MacroCalculator.jsx');
    await render(React.createElement(MacroCalculator));
    await settle();
    await click('حاسبة');
    const select = [...document.querySelectorAll('select')].find((el) => el.textContent.includes('لتطبيق الخطة'));
    const option = [...select.options].find((o) => o.value && o.textContent.includes('متدرب'));
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(select, option.value);
      select.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    const calculate = [...document.querySelectorAll('button')].find((b) => /احسب/.test(b.textContent));
    await act(async () => { calculate.click(); });
    await settle();
    const apply = [...document.querySelectorAll('button')].find((b) => /تطبيق/.test(b.textContent) && !b.disabled);
    await act(async () => { apply.click(); });
    await settle();
    expect(document.body.textContent).toContain('وجبة فيها حساسية');
    expect(window.alert).not.toHaveBeenCalled();

    answer = { status: 409, body: { code: 'HELD_SLOTS_UNFILLED', held_slots: [{ day: 1, name: 'خانة', reason_ar: 'إصابة' }] } };
    await act(async () => { apply.click(); });
    await settle();
    answer = { status: 200, body: { success: true } };
    await click('احفظ بدونها');
    expect(sent.at(-1).acknowledge_held_slots).toBe(true);
    expect(window.alert).toHaveBeenCalledTimes(1);
  });
});

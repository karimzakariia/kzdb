// @vitest-environment jsdom
// Step 4, final verification: the review notice, a deload week without a dose, the missing-dose
// publish stop and a food amount typed again in the editor.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { MemoryRouter } from '../frontend/node_modules/react-router-dom/dist/index.js';
import { useClientInteractiveData } from '../frontend/src/pages/ClientInteractiveApp/hooks/useClientInteractiveData.js';
import { useCoachEditorData } from '../frontend/src/pages/CoachEditor/hooks/useCoachEditorData.js';
import PublishBlockedModal from '../frontend/src/pages/CoachEditor/components/modals/PublishBlockedModal.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const h = React.createElement;
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

let calls; let routes; let container; let root; let app;
beforeEach(() => {
  calls = []; routes = {}; app = null;
  localStorage.clear(); sessionStorage.clear();
  localStorage.setItem('kz_client_code', '1001');
  globalThis.fetch = vi.fn(async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
    const key = Object.keys(routes).find((k) => String(url).includes(k));
    return key ? routes[key]() : json({}, 404);
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
});

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
const render = async (Probe) => {
  await act(async () => { root.render(h(MemoryRouter, null, h(Probe))); });
  await flush();
  await flush();
};
const refocus = async () => {
  await act(async () => { window.dispatchEvent(new window.Event('focus')); });
  await flush();
};

const ClientProbe = () => { app = useClientInteractiveData(); return null; };
const clientPlan = (exercises, extra = {}) => ({
  has_program: true,
  program_id: 6,
  version: 1,
  plan_approval_status: 'APPROVED',
  user: { full_name: 'متدرب', plan_approval_status: 'APPROVED' },
  master_program: {
    client_profile: { training_environment: 'commercial_gym', injuries: [] },
    training_program: {
      rest_days: [],
      weeks: [{ week_number: 1, sessions: Array.from({ length: 7 }, (_, i) => ({ session_name: `S${i + 1}`, exercises })) }],
    },
    nutrition: { meals: [] },
  },
  ...extra,
});

describe('a plan held for review', () => {
  it('shows the review status, and approved again with the next normal answer', async () => {
    let answer = { has_program: false, is_pending_review: true, user: { full_name: 'متدرب', plan_approval_status: 'APPROVED' } };
    routes['programs/active'] = () => json(answer);
    await render(ClientProbe);
    expect(app.clientData.plan_approval_status).toBe('PENDING_COACH_REVIEW');
    answer = clientPlan([{ exercise_code: 'DEAD_BUG', sets: 3, reps: '8-10' }]);
    await refocus();
    expect(app.clientData.plan_approval_status).toBe('APPROVED');
  });
});

describe('an active deload week', () => {
  it('invents no sets or RIR for an exercise without a dose', async () => {
    routes['programs/active'] = () => json(clientPlan(
      [{ exercise_code: 'DEAD_BUG' }, { exercise_code: 'BARBELL_BENCH_PRESS', sets: 5, reps: '8-10' }],
      { progression: { deload: { status: 'ACTIVE' } } },
    ));
    await render(ClientProbe);
    const [empty, dosed] = app.workoutSession.exercises;
    expect(app.workoutSession.is_deload).toBe(true);
    expect(dosed.targetSets).toBe(3);
    expect(empty.targetSets).toBeNull();
    expect(empty.targetRir).toBeNull();
  });
});

const EditorProbe = () => { app = useCoachEditorData(); return null; };
const editorPlan = {
  training_program: {
    weeks: [{
      week_number: 1,
      sessions: [{ exercises: [{ exercise_code: 'BARBELL_BENCH_PRESS', sets: 3, reps: '8-10' }, { exercise_code: 'DEAD_BUG' }] }],
    }],
  },
  nutrition_program: {
    culinary_meals: [{
      meal_number: 1,
      items: [{ food_code: 'CHICKEN_BREAST', name_ar: 'فراخ', portion_g: 100, protein_g: 20, carb_g: 4, fat_g: 6, calories_kcal: 150 }],
    }],
  },
};
const openEditor = async () => {
  routes['programs/active/'] = () => json({
    has_program: true,
    master_program: editorPlan,
    user: { full_name: 'متدرب', client_code: '1001' },
  });
  routes['programs/update-custom'] = () => json({ success: true });
  await render(EditorProbe);
};
const saves = () => calls.filter((c) => c.url.includes('update-custom'));

describe('publishing with an exercise that has no sets', () => {
  it('stops with the missing-dose dialog and sends only after the coach confirms', async () => {
    await openEditor();
    await act(async () => { await app.handleSaveDraft(true); });
    expect(saves()).toHaveLength(0);
    expect(app.publishBlock?.code).toBe('DOSE_MISSING');

    const dialog = document.createElement('div');
    const dialogRoot = createRoot(dialog);
    await act(async () => {
      dialogRoot.render(h(PublishBlockedModal, { block: app.publishBlock, onClose: () => {}, onPublishWithout: app.publishWithoutHeldSlots }));
    });
    expect(dialog.textContent).toContain('فيه تمارين من غير جولات أو تكرارات');
    const confirm = [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'انشر كده');
    await act(async () => { confirm.click(); });
    await flush();
    expect(saves()).toHaveLength(1);
    expect(saves()[0].body.publish).toBe(true);
    await act(async () => { dialogRoot.unmount(); });
  });
});

describe('a food amount typed again in the editor', () => {
  it('scales from the density of the item itself after being cleared', async () => {
    await openEditor();
    const mealId = app.program.nutrition.meals[0].id;
    await act(async () => { app.handleUpdateFoodAmount(mealId, 0, ''); });
    await act(async () => { app.handleUpdateFoodAmount(mealId, 0, '200'); });
    const item = app.program.nutrition.meals[0].items[0];
    expect({ amount: item.amount, p: item.p, c: item.c, f: item.f, cal: item.cal })
      .toEqual({ amount: 200, p: 40, c: 8, f: 12, cal: 300 });
  });
});

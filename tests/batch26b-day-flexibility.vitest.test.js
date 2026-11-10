// @vitest-environment jsdom
// B26-B (P12 / C29): the "مرونة اليوم" button was dead in the live trial —
// three clicks (the button twice, its chevron once) opened nothing: no
// panel, no modal, no navigation. This harness renders the REAL
// ClientInteractiveApp with only the data hook mocked, clicks the real
// button, and proves the modal opens and a scenario takes effect.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { MemoryRouter } from '../frontend/node_modules/react-router-dom/dist/index.js';
import ClientInteractiveApp from '../frontend/src/pages/ClientInteractiveApp.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const hookBox = vi.hoisted(() => ({ current: null }));
vi.mock('../frontend/src/pages/ClientInteractiveApp/hooks/useClientInteractiveData.js', () => ({
  useClientInteractiveData: () => hookBox.current,
}));

const setMealsMock = vi.fn();

function mockClient() {
  return {
    clientData: {
      code: '1002',
      name: 'عميل تجريبي',
      full_name: 'عميل تجريبي',
      package: 'MAX_3_PLUS_1',
      plan_approval_status: 'PUBLISHED',
      streak: 12,
    },
    clientProgram: { client: { weight_kg: 92 } },
    currentTrainingWeek: 1,
    setCurrentTrainingWeek: vi.fn(),
    trainingWeeks: [],
    selectedWeekData: null,
    selectedDay: 1,
    setSelectedDay: vi.fn(),
    meals: [
      { name: 'الفطار', items: [{ name: 'بيض', c: 1, amount: 100 }, { name: 'شوفان', c: 30, amount: 60 }] },
      { name: 'الغدا', items: [{ name: 'رز', c: 40, amount: 150 }] },
    ],
    setMeals: setMealsMock,
    fastingContext: null,
    // The trial plan's real targets: a travel adaptation must be computed
    // from these (maintenance 2533 + 300 = 2833), never from invented numbers.
    targetMacros: { cal: 2533, p: 180, c: 314, f: 62 },
    consumedMacros: null,
    supplementsList: [],
    supplementsTaken: [],
    toggleSupplementTaken: vi.fn(),
    handleToggleMealCompleted: vi.fn(),
    handleExecuteSwap: vi.fn(),
    activeSwapItem: null,
    setActiveSwapItem: vi.fn(),
    setSwapMealId: vi.fn(),
    isOffline: false,
    isSyncing: false,
    syncStatus: { is_fully_synced: true, pending_count: 0 },
    handleTriggerSync: vi.fn(),
    workoutSession: null,
    sessionDayInfo: null,
    setWorkoutSession: vi.fn(),
    dailyReadiness: null,
    handleSetDailyReadiness: vi.fn(),
    handleToggleExerciseCompleted: vi.fn(),
    prehabCompleted: false,
    setPrehabCompleted: vi.fn(),
    cardioPrescription: null,
    clientStepsTarget: 8000,
    cardioAdvisories: [],
    progression: null,
    isDeloadActive: false,
    sessionLogDraft: {},
    sessionLogStatus: null,
    updateLogDraft: vi.fn(),
    repeatLastLog: vi.fn(),
    submitSessionLog: vi.fn(),
    clinicalLockout: null,
  };
}

function findButton(container, text) {
  const buttons = Array.from(container.querySelectorAll('button'));
  const found = buttons.find((b) => b.textContent.includes(text));
  if (!found) throw new Error(`button not found: ${text}`);
  return found;
}

describe('B26-B P12: day flexibility', () => {
  let container;
  let root;

  beforeEach(() => {
    hookBox.current = mockClient();
    setMealsMock.mockClear();
    window.alert = vi.fn();
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ success: true, notifications: [], unread_count: 0 }),
    }));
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

  async function renderPlanTab() {
    await act(async () => {
      root = createRoot(container);
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/client/today?tab=plan'] },
          React.createElement(ClientInteractiveApp)
        )
      );
    });
    // Flush the notifications effect.
    await act(async () => {});
  }

  it('the plan tab shows the flexibility button', async () => {
    await renderPlanTab();
    expect(() => findButton(container, 'مرونة اليوم')).not.toThrow();
  });

  it('no scenario computes from invented base numbers', () => {
    const modal = fs.readFileSync(
      path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'frontend/src/pages/ClientInteractiveApp/components/EmergencyScenarioModal.jsx'),
      'utf8'
    );
    expect(modal).not.toContain('base_calories: 1870');
    expect(modal).not.toContain('base_protein_g: 155');
    expect(modal).toContain('targetMacros');
  });

  it('one click opens the emergency modal', async () => {
    await renderPlanTab();
    expect(container.textContent).not.toContain('تكييف الخطة مع الظروف والطارئ');
    await act(async () => {
      findButton(container, 'مرونة اليوم').click();
    });
    expect(document.body.textContent).toContain('تكييف الخطة مع الظروف والطارئ');
    expect(document.body.textContent).toContain('وضع السفر - جيم فندق محدود');
  });

  it('picking the travel scenario closes the modal and confirms it', async () => {
    await renderPlanTab();
    await act(async () => {
      findButton(container, 'مرونة اليوم').click();
    });
    await act(async () => {
      findButton(container, 'وضع السفر - جيم فندق محدود').click();
    });
    expect(document.body.textContent).not.toContain('تكييف الخطة مع الظروف والطارئ');
    expect(window.alert).toHaveBeenCalledWith(expect.stringContaining('وضع السفر'));
  });

  it('the activated travel mode stays visible with the real maintenance calories', async () => {
    await renderPlanTab();
    await act(async () => {
      findButton(container, 'مرونة اليوم').click();
    });
    await act(async () => {
      findButton(container, 'وضع السفر - جيم فندق محدود').click();
    });
    // Maintenance from the client's own 2533 kcal, not an invented base.
    expect(container.textContent).toContain('وضع السفر مفعّل');
    expect(container.textContent).toContain('2,833');
    expect(container.textContent).not.toContain('2,170');
  });

  it('clearing the mode removes the banner', async () => {
    await renderPlanTab();
    await act(async () => {
      findButton(container, 'مرونة اليوم').click();
    });
    await act(async () => {
      findButton(container, 'وضع السفر - جيم فندق محدود').click();
    });
    expect(container.textContent).toContain('وضع السفر مفعّل');
    await act(async () => {
      findButton(container, 'إلغاء الوضع').click();
    });
    expect(container.textContent).not.toContain('وضع السفر مفعّل');
  });

  it('picking the dining-out scenario adjusts the daytime meals', async () => {
    await renderPlanTab();
    await act(async () => {
      findButton(container, 'مرونة اليوم').click();
    });
    await act(async () => {
      findButton(container, 'عزومة أو وجبة مطعم مسائية').click();
    });
    expect(setMealsMock).toHaveBeenCalledTimes(1);
    const updater = setMealsMock.mock.calls[0][0];
    const next = updater(mockClient().meals);
    // The high-carb items (oats 30g, rice 40g) are cut to 60%; the egg (1g) is untouched.
    expect(next[0].items[1].amount).toBe(36);
    expect(next[1].items[0].amount).toBe(90);
    expect(next[0].items[0].amount).toBe(100);
    expect(window.alert).toHaveBeenCalledWith(expect.stringContaining('العزومة'));
  });
});

// @vitest-environment jsdom
// The swap windows suggest the same muscle group only, and no Nordic curl for an injured knee.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { CoachSwapExerciseModal, CoachAddExerciseModal } from '../frontend/src/pages/CoachEditor/components/modals/CoachExerciseModals.jsx';
import { muscleGroupOf } from '../frontend/src/utils/exerciseMuscleGroup.js';
import { getGymRushEquivalentSwap } from '../frontend/src/utils/biomechanicsFirewallEngine.js';
import { getSmartExerciseSwaps } from '../src/exercise-swap-engine/index.js';

vi.mock('../frontend/src/components/common/CurvedSelect', () => ({ default: () => null }));
// Each card shows its catalogue id, so the list can be read back.
vi.mock('../frontend/src/utils/exerciseTranslator', async (original) => ({
  ...(await original()),
  getExerciseDisplayNames: (e) => ({ nameEn: `#${e?.id || e?.code}#`, nameAr: '' }),
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const LIBRARY = JSON.parse(fs.readFileSync('src/data/exercises-catalog.json', 'utf8'));
const groupOf = (id) => muscleGroupOf(LIBRARY, id);

async function openSwap(currentEx, { injuries = [], search = '', library = LIBRARY, showUnsuitable = false } = {}) {
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => root.render(React.createElement(CoachSwapExerciseModal, {
    swapExModal: { open: true, sessionIdx: 0, exIdx: 0, currentEx }, setSwapExModal: () => {},
    swapExSearch: search, setSwapExSearch: () => {}, allExercisesList: library,
    handleExecuteExerciseSwap: () => {}, clientInjuries: injuries, clientTrainingEnvironment: 'commercial_gym',
  })));
  const box = container.querySelector('input[type="checkbox"]');
  if (showUnsuitable && box) await act(async () => box.click());
  const text = container.textContent;
  const ids = [...text.matchAll(/#([A-Z0-9_]+)#/g)].map((m) => m[1]).filter((id) => id !== (currentEx.code || currentEx.id));
  await act(async () => root.unmount());
  return { ids, text };
}

describe('swap windows stay on the same muscle group', () => {
  it('Lat Pulldown of a healthy full-gym client: back exercises only', async () => {
    for (const currentEx of [{ id: 'LAT_PULLDOWN', code: 'LAT_PULLDOWN', name: 'Lat Pulldown' }, { code: 'LAT_PULLDOWN' }]) {
      const { ids } = await openSwap(currentEx);
      expect(ids.length).toBeGreaterThan(3);
      expect(ids.filter((id) => groupOf(id) !== 'BACK')).toEqual([]);
      expect(ids).not.toContain('WIDE_GRIP_LAT_PULLDOWN'); // the same record under its alias
    }
  });

  it('the client window list (server) is back only', () => {
    const swaps = getSmartExerciseSwaps('LAT_PULLDOWN', { environment: 'GYM', injuryFlags: [], ownedEquipment: ['CABLE_STATION', 'SELECTORIZED_MACHINES', 'DUMBBELLS', 'BARBELL_AND_PLATES', 'BODYWEIGHT'] });
    expect(swaps.length).toBeGreaterThan(0);
    // Some registry entries have no library record, so the movement is read from the code.
    expect(swaps.map((s) => s.exercise_code).filter((code) => !/LAT_PULLDOWN|PULL_?UP|_ROW/.test(code))).toEqual([]);
  });

  it('every library exercise and old plan code', async () => {
    const codes = [...LIBRARY.map((e) => e.id), 'LAT_PULLDOWN', 'BARBELL_SQUAT', 'HIP_THRUST', 'SPLIT_SQUAT', 'STANDING_CALF_RAISE',
      'DUMBBELL_CALF_RAISE', 'DUMBBELL_BICEPS_CURL', 'CLOSE_GRIP_PUSH_UP', 'RESISTANCE_BAND_ROW', 'BAND_FACE_PULL', 'BAND_BICEPS_CURL', 'BAND_TRICEPS_EXTENSION'];
    const wrong = [];
    for (const code of codes) {
      expect(groupOf(code), code).toBeTruthy();
      const { ids } = await openSwap({ id: code, code, name: code });
      expect(ids.length, code).toBeGreaterThan(0);
      const other = ids.filter((id) => groupOf(id) !== groupOf(code));
      if (other.length) wrong.push(`${code}: ${other.join()}`);
    }
    expect(wrong).toEqual([]);
  }, 120000);

  it('an unknown exercise gets no library suggestions, and the search still covers the whole library', async () => {
    const unknown = { id: 'EX_999', code: 'EX_999', name: 'Coach movement' };
    expect((await openSwap(unknown)).ids).toEqual([]);
    expect((await openSwap({ code: 'LAT_PULLDOWN' }, { search: 'squat' })).ids).toContain('BARBELL_BACK_SQUAT');
  });

  it('a squat shows no back row on the joint card', async () => {
    const { text } = await openSwap({ code: 'BARBELL_BACK_SQUAT', name: 'Squat' });
    expect(text).toContain('Bulgarian');
    expect(text).not.toContain('Chest-Supported Row');
  });

  it('a reverse pec deck gets no chest rush swap', () => {
    expect(getGymRushEquivalentSwap('REVERSE_PEC_DECK_FLY').found).toBe(false);
    expect(getGymRushEquivalentSwap('CHEST_PEC_DECK_FLY').found).toBe(true);
  });
});

describe('coach window and the Nordic curl', () => {
  const curl = { code: 'LYING_LEG_CURL_MACHINE', name: 'Lying Leg Curl' };
  const custom = [...LIBRARY, { id: 'EX_77', name_ar: 'نورديك على الأرض', name_en: 'Floor curl', muscle_group: 'LEGS', equipment: 'BODYWEIGHT' }];

  it('is suggested to a healthy client', async () => {
    const { ids } = await openSwap(curl, { search: 'nordic' });
    expect(ids).toContain('NORDIC_HAMSTRING_CURL');
    expect((await openSwap(curl, { search: 'نورديك', library: custom })).ids).toContain('EX_77');
  });

  it('is not suggested for a knee injury, under either name', async () => {
    const injuries = ['knee'];
    expect((await openSwap(curl, { injuries, search: 'nordic' })).ids).not.toContain('NORDIC_HAMSTRING_CURL');
    expect((await openSwap(curl, { injuries, search: 'نورديك', library: custom })).ids).toEqual([]);
    expect((await openSwap(curl, { injuries })).ids).not.toContain('NORDIC_HAMSTRING_CURL');
  });

  it('cannot be revealed by "show unsuitable", and is not counted among the hidden ones', async () => {
    const injuries = [{ area: 'KNEE' }];
    const without = custom.filter((e) => !['NORDIC_HAMSTRING_CURL', 'EX_77'].includes(e.id));
    for (const search of ['', 'curl', 'nordic', 'نورديك']) {
      for (const showUnsuitable of [false, true]) {
        const shown = await openSwap(curl, { injuries, search, showUnsuitable, library: custom });
        expect(shown.ids, search).not.toContain('NORDIC_HAMSTRING_CURL');
        expect(shown.ids, search).not.toContain('EX_77');
        // Exactly the window of a library that never had a Nordic curl, counters included.
        expect(shown.text, search).toBe((await openSwap(curl, { injuries, search, showUnsuitable, library: without })).text);
      }
    }
  });

  it('is recognised by alias, and stays listed for other injuries', async () => {
    const aliased = [...LIBRARY, { id: 'EX_78', aliases: ['NORDIC_CURL'], name_en: 'Floor curl', name_ar: 'ثني على الأرض', muscle_group: 'LEGS' }];
    expect((await openSwap(curl, { injuries: ['ركبة'], search: 'floor curl', library: aliased, showUnsuitable: true })).ids).not.toContain('EX_78');
    expect((await openSwap(curl, { injuries: ['shoulder'], search: 'nordic', showUnsuitable: true })).ids).toContain('NORDIC_HAMSTRING_CURL');
  });

  it('is left out of the add window for a knee injury only, with nothing else filtered', async () => {
    const listed = async (clientInjuries, search) => {
      const container = document.createElement('div');
      const root = createRoot(container);
      await act(async () => root.render(React.createElement(CoachAddExerciseModal, {
        addExModal: { open: true, sessionIdx: 0 }, setAddExModal: () => {}, program: {}, allExercisesList: custom,
        addExMuscleFilter: 'ALL', setAddExMuscleFilter: () => {}, addExEquipmentFilter: 'ALL', setAddExEquipmentFilter: () => {},
        exModalSearch: search, setExModalSearch: () => {}, handleAddExerciseToSession: () => {},
        clientTrainingEnvironment: 'commercial_gym', clientInjuries,
      })));
      const ids = [...container.textContent.matchAll(/#([A-Z0-9_]+)#/g)].map((m) => m[1]);
      const count = Number(container.textContent.match(/النتائج المتاحة: (\d+)/)[1]);
      await act(async () => root.unmount());
      return { ids, count };
    };
    expect((await listed([], 'nordic')).ids).toContain('NORDIC_HAMSTRING_CURL');
    expect((await listed(['shoulder'], 'nordic')).ids).toContain('NORDIC_HAMSTRING_CURL');
    expect((await listed(['knee'], 'nordic')).ids).toEqual([]);
    expect((await listed(['knee'], 'نورديك')).ids).toEqual([]);
    expect((await listed(['knee'], '')).count).toBe((await listed([], '')).count - 2);
  });
});

// @vitest-environment jsdom
// Leg extension swaps stay on the quadriceps, and the joint card lists what spares an injured knee.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { CoachSwapExerciseModal } from '../frontend/src/pages/CoachEditor/components/modals/CoachExerciseModals.jsx';
import { swapUnsuitableReasons, kneePainOfPlan, ownedEquipmentForEnvironment } from '../frontend/src/utils/exerciseSafety.js';
import { legTargetOf } from '../frontend/src/utils/jointSafety.js';
import { getSmartExerciseSwaps } from '../src/exercise-swap-engine/index.js';

vi.mock('../frontend/src/components/common/CurvedSelect', () => ({ default: () => null }));
vi.mock('../frontend/src/utils/exerciseTranslator', async (original) => ({
  ...(await original()),
  getExerciseDisplayNames: (e) => ({ nameEn: `#${e?.id || e?.code}#`, nameAr: '' }),
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const LIBRARY = JSON.parse(fs.readFileSync('src/data/exercises-catalog.json', 'utf8'));
const record = (id) => LIBRARY.find((e) => e.id === id);
const FIVE = ['LAT_PULLDOWN', 'LEG_EXTENSION', 'BARBELL_HIP_THRUST', 'BARBELL_ROMANIAN_DEADLIFT', 'LYING_LEG_CURL_MACHINE'];
const MUSCLE = { LAT_PULLDOWN: 'BACK', BARBELL_HIP_THRUST: 'GLUTES', BARBELL_ROMANIAN_DEADLIFT: 'HAMSTRINGS', LYING_LEG_CURL_MACHINE: 'HAMSTRINGS' };

/** Opens the window, then optionally the joint card: its ids, its counter and the unsuitable lines. */
async function open(code, { injuries = ['knee'], pain = 5, tab = null, environment = 'commercial_gym', showUnsuitable = false } = {}) {
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => root.render(React.createElement(CoachSwapExerciseModal, {
    swapExModal: { open: true, sessionIdx: 0, exIdx: 0, currentEx: { code, name: code } }, setSwapExModal: () => {},
    swapExSearch: '', setSwapExSearch: () => {}, allExercisesList: LIBRARY,
    handleExecuteExerciseSwap: () => {}, clientInjuries: injuries, clientTrainingEnvironment: environment, clientKneePain: pain,
  })));
  const box = container.querySelector('input[type="checkbox"]');
  if (showUnsuitable && box) await act(async () => box.click());
  const card = [...container.querySelectorAll('button')].find((b) => b.textContent.startsWith('أمان المفاصل'));
  const count = Number(card.textContent.match(/\((\d+)\)/)[1]);
  if (tab === 'JOINT_SAFE') await act(async () => card.click());
  const text = container.textContent;
  const ids = [...text.matchAll(/#([A-Z0-9_]+)#/g)].map((m) => m[1]).filter((id) => id !== code);
  const spanish = text.includes('Spanish Squat with Resistance Band');
  await act(async () => root.unmount());
  return { ids, count, text, spanish };
}

const target = (id) => (record(id).muscle_group === 'LEGS' ? legTargetOf(record(id)) : record(id).muscle_group);

describe('leg extension suggestions are quadriceps only', () => {
  it.each(['LEG_EXTENSION', 'LEG_EXTENSION_MACHINE', 'QUADS_SEATED_LEG_EXTENSION'])('%s', async (code) => {
    for (const options of [{ pain: 5 }, { pain: 8 }, { pain: null }, { injuries: [] }, { showUnsuitable: true }]) {
      const { ids } = await open(code, options);
      expect(ids.filter((id) => record(id) && legTargetOf(record(id)) !== 'QUADS')).toEqual([]);
      if (options.injuries) expect(ids).toContain('GOBLET_SQUAT');
    }
  });

  it('the client window list (server) offers no hamstring or glute move', () => {
    const ownedEquipment = ['CABLE_STATION', 'SELECTORIZED_MACHINES', 'DUMBBELLS', 'BARBELL_AND_PLATES', 'BODYWEIGHT', 'RESISTANCE_BANDS'];
    for (const code of ['LEG_EXTENSION', 'LEG_EXTENSION_MACHINE', 'QUADS_SEATED_LEG_EXTENSION']) {
      for (const injuryFlags of [['KNEE'], []]) {
        const swaps = getSmartExerciseSwaps(code, { environment: 'GYM', injuryFlags, ownedEquipment });
        expect(swaps.filter((s) => /BRIDGE|THRUST|RDL|ROMANIAN|DEADLIFT|CURL|KICKBACK|ABDUCT/.test(s.exercise_code))).toEqual([]);
      }
    }
    // A squat on a sore knee still falls back to hip work.
    const squat = getSmartExerciseSwaps('BARBELL_BACK_SQUAT', { environment: 'GYM', injuryFlags: ['KNEE'], ownedEquipment });
    expect(squat.some((s) => /BRIDGE|THRUST/.test(s.exercise_code))).toBe(true);
  });
});

describe('the joint card of a knee client, commercial gym', () => {
  it.each([5, 8, null])('knee pain %s', async (pain) => {
    for (const code of FIVE) {
      const { ids, count, spanish } = await open(code, { pain, tab: 'JOINT_SAFE', showUnsuitable: false });
      const rows = ids.filter(record);
      for (const id of rows) {
        expect(target(id), `${code} ${id}`).toBe(code === 'LEG_EXTENSION' ? 'QUADS' : MUSCLE[code]);
        expect(swapUnsuitableReasons(id, record(id).equipment, { injuries: ['knee'], knee_pain_level: pain }), `${code} ${id}`).toEqual([]);
        expect(id).not.toMatch(/NORDIC|LEG_PRESS/);
      }
      if (code === 'LEG_EXTENSION') {
        // No library quadriceps move spares the knee; the banded squat does, up to pain 6.
        expect(spanish).toBe(pain === 5);
        expect(count).toBe(pain === 5 ? 1 : 0);
      } else {
        expect(count, code).toBeGreaterThan(0);
        expect(rows.length, code).toBe(count);
      }
    }
  });

  it('lists no unsuitable library row even with "show unsuitable" on', async () => {
    const { text } = await open('BARBELL_HIP_THRUST', { tab: 'JOINT_SAFE', showUnsuitable: true });
    expect(text).not.toContain('غير مناسب:');
  });

  it('the banded squat needs a band, and stays unsuitable with no known pain', async () => {
    expect((await open('LEG_EXTENSION', { environment: 'machines_only' })).spanish).toBe(false);
    const profile = { injuries: ['knee'] };
    expect(swapUnsuitableReasons('SPANISH_SQUAT_BANDED', 'RESISTANCE_BAND', { ...profile, knee_pain_level: 6 }, ownedEquipmentForEnvironment('home_gym'))).toEqual([]);
    expect(swapUnsuitableReasons('SPANISH_SQUAT_BANDED', null, { ...profile, knee_pain_level: 7 })).not.toEqual([]);
    expect(swapUnsuitableReasons('SPANISH_SQUAT_BANDED', null, profile)).not.toEqual([]);
  });

  it('a client with no injury has no extra rows', async () => {
    for (const code of FIVE) expect((await open(code, { injuries: [], pain: null })).count, code).toBe(code === 'LEG_EXTENSION' ? 1 : 0);
  });

  it('reads the knee pain the plan records', () => {
    const constraint = { code: 'MOBILITY_INJURY_RESTRICTION', value: { area: 'KNEE', painLevel: 5 } };
    expect(kneePainOfPlan({ nutrition_program: { stages: { intake_decision: { hard_constraints: [{ value: { area: 'KNEE' } }, constraint] } } } })).toBe(5);
    expect(kneePainOfPlan({ client_profile: { injuries: ['knee'] } })).toBeNull();
  });
});

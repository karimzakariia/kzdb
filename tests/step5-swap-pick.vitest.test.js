// @vitest-environment jsdom
// The coach swap window puts in the plan the movement the coach clicked, never another one.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { CoachSwapExerciseModal } from '../frontend/src/pages/CoachEditor/components/modals/CoachExerciseModals.jsx';

vi.mock('../frontend/src/components/common/CurvedSelect', () => ({ default: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const LIBRARY = JSON.parse(fs.readFileSync('src/data/exercises-catalog.json', 'utf8'));
const BUTTONS = { joint: 'تطبيق البديل الآمن', rush: 'تطبيق بديل الزحمة', torque: 'استبدال ميكانيكياً' };

/** Opens the window for `code`, clicks the row of `kind` whose title has `title`, returns what was inserted. */
async function pick(code, kind, title, library = LIBRARY) {
  let inserted;
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => root.render(React.createElement(CoachSwapExerciseModal, {
    swapExModal: { open: true, sessionIdx: 0, exIdx: 0, currentEx: { id: code, code, name: code } }, setSwapExModal: () => {},
    swapExSearch: '', setSwapExSearch: () => {}, allExercisesList: library,
    handleExecuteExerciseSwap: (s, i, target) => { inserted = target; }, clientInjuries: [], clientTrainingEnvironment: 'commercial_gym',
  })));
  const button = [...container.querySelectorAll('button')]
    .find((b) => b.textContent.trim() === BUTTONS[kind] && b.parentElement.querySelector('strong').textContent.includes(title));
  expect(button, `${code} ${kind} ${title}`).toBeTruthy();
  await act(async () => button.click());
  await act(async () => root.unmount());
  return { ...inserted, text: `${inserted.name} ${inserted.name_en} ${inserted.name_ar}` };
}

describe('joint card rows (id and Arabic name only)', () => {
  it.each([
    ['SISSY_SQUAT', 'Spanish Squat', 'knee'],
    ['BARBELL_BACK_SQUAT', 'Bulgarian Split Squat', 'back'],
    ['BENT_OVER_BARBELL_ROW', 'Chest-Supported Row', 'back'],
    ['BARBELL_BACK_SQUAT', 'Belt Squat', 'back'],
    ['FLAT_BARBELL_BENCH_PRESS', 'Floor DB Press', 'shoulder'],
    ['FLAT_BARBELL_BENCH_PRESS', 'Low Incline Neutral DB Press', 'shoulder'],
    ['SKULLCRUSHERS', 'Dual Cable Cross-Body Triceps Extension', 'elbow'],
  ])('%s -> %s (%s card)', async (code, title) => {
    const inserted = await pick(code, 'joint', title);
    expect(inserted.text).toContain(title);
    expect(inserted.id).not.toBe('BARBELL_BACK_SQUAT');
  });
});

describe('rush and torque rows', () => {
  it('a rush row with a library code takes the library record', async () => {
    const inserted = await pick('HACK_SQUAT_MACHINE', 'rush', 'Bulgarian Split Squat');
    expect(inserted).toEqual(expect.objectContaining(LIBRARY.find((e) => e.id === 'BULGARIAN_SPLIT_SQUAT')));
  });

  it('a rush row unknown to the library keeps the picked name', async () => {
    const inserted = await pick('LAT_PULLDOWN', 'rush', 'Single-Arm Cable Pulldown');
    expect(inserted.name).toContain('Single-Arm Cable Pulldown');
  });

  it('a torque row takes the record of exactly that name', async () => {
    expect((await pick('SEATED_LEG_CURL', 'torque', 'Lying Leg Curl Machine')).id).toBe('LYING_LEG_CURL_MACHINE');
  });

  it('a longer library name containing every picked word is not taken', async () => {
    const trap = [{ id: 'EX_1', name_en: 'Single-Leg Swiss Ball Hamstring Curl', name: 'Single-Leg Swiss Ball Hamstring Curl', name_ar: 'ثني فردي على الكرة', muscle_group: 'LEGS' }, ...LIBRARY];
    const inserted = await pick('SEATED_LEG_CURL', 'torque', 'Swiss Ball Hamstring Curl', trap);
    expect(inserted.name).toBe('Swiss Ball Hamstring Curl');
    expect(inserted.id).not.toBe('EX_1');
  });
});

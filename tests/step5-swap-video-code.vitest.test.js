// @vitest-environment jsdom
// After a swap the row shows only the new movement's video, and a pick with no library record has its own code.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { CoachSwapExerciseModal } from '../frontend/src/pages/CoachEditor/components/modals/CoachExerciseModals.jsx';
import { swappedRow } from '../frontend/src/pages/CoachEditor/utils/swappedRow.js';
import { adaptSessionToInteractiveWorkout } from '../frontend/src/pages/ClientInteractiveApp/utils/programAdapters.js';
import { resolveExerciseVideoUrl, resolveExerciseNote, resolveExerciseMuscleName } from '../frontend/src/utils/pdfPlanResolvers.js';
import { hasExerciseVideo } from '../frontend/src/utils/youtubeUrl.js';
import { getExerciseDisplayNames } from '../frontend/src/utils/exerciseTranslator.js';
import { getTorqueMatchedSwaps, TORQUE_EXERCISE_DATABASE } from '../frontend/src/utils/biomechanicalSwapEngine.js';
import { swapCodeFor } from '../frontend/src/utils/swapCode.js';
import { muscleGroupOf, findCatalogExercise } from '../frontend/src/utils/exerciseMuscleGroup.js';
import { buildProgressionState, resolveIncrementKg } from '../frontend/src/utils/progressionEngine.js';
import { applyGymRushSwapToProgram } from '../frontend/src/utils/biomechanicsFirewallEngine.js';

vi.mock('../frontend/src/components/common/CurvedSelect', () => ({ default: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const LIBRARY = JSON.parse(fs.readFileSync('src/data/exercises-catalog.json', 'utf8'));

const oldRow = {
  id: 'BARBELL_BACK_SQUAT', code: 'BARBELL_BACK_SQUAT', name: 'Barbell Back Squat', sets: 4, reps: '8 - 10', rir: 2, restSec: 120,
  video_url: 'https://www.youtube.com/watch?v=bEv6CCg2BC8', video_id: 'bEv6CCg2BC8', youtube_url: 'https://youtu.be/bEv6CCg2BC8',
  cues: 'old cue', cues_ar: 'تعليمة السكوات', mistakes_ar: 'خطأ السكوات', muscle_ar: 'الفخذ الأمامي', equipment_ar: 'بار',
  substitute: 'سكوات سميث', images: ['/exercises/BARBELL_BACK_SQUAT/0.jpg'],
};
const swapTo = (target) => swappedRow(oldRow, target, { id: target.id, code: target.code || target.id, names: getExerciseDisplayNames(target) }, [oldRow]);
const forClient = (row) => adaptSessionToInteractiveWorkout({ exercises: [JSON.parse(JSON.stringify(row))] }).exercises[0];

describe('video and notes after a swap', () => {
  it('a new exercise without a video leaves none, in the row, the client screen and the PDF', () => {
    const row = swapTo({ id: 'swiss', code: 'SWISS_BALL_HAMSTRING_CURL', name: 'Swiss Ball Hamstring Curl' });
    for (const shown of [row, forClient(row)]) {
      expect(hasExerciseVideo(shown)).toBe(false);
      expect(resolveExerciseVideoUrl(shown)).toBe('');
      expect(JSON.stringify(shown)).not.toMatch(/bEv6CCg2BC8|old cue|تعليمة السكوات|خطأ السكوات|الفخذ الأمامي|سكوات سميث|"بار"/);
    }
    expect(resolveExerciseNote(row)).toBe(row.safetyNote);
    expect(resolveExerciseMuscleName(row)).not.toBe('الفخذ الأمامي');
    expect(row).toEqual(expect.objectContaining({ sets: 4, reps: '8 - 10', rir: 2, restSec: 120 }));
  });

  it('a new exercise with a video shows its own', () => {
    const target = LIBRARY.find((e) => e.id === 'BARBELL_HIP_THRUST');
    const row = swapTo(target);
    expect(forClient(row).video_url).toBe(target.video_url);
    expect(resolveExerciseVideoUrl(row)).toBe(target.video_url);
    expect(row.muscle_ar).toBe(target.muscle_ar);
  });

  it('the server rush swap drops the old video too', () => {
    const data = { training_program: { weeks: [{ week_number: 1, sessions: [{ exercises: [{ ...oldRow, code: 'LAT_PULLDOWN' }] }] }] } };
    const swapped = applyGymRushSwapToProgram(data).swapped_exercise;
    expect(hasExerciseVideo({ ...swapped, youtube_url: '' })).toBe(false);
  });
});

/** Clicks the torque row titled `title` in the coach window of `code` and returns the inserted target. */
async function pickTorque(code, title) {
  let inserted;
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => root.render(React.createElement(CoachSwapExerciseModal, {
    swapExModal: { open: true, sessionIdx: 0, exIdx: 0, currentEx: { id: code, code, name: code } }, setSwapExModal: () => {},
    swapExSearch: '', setSwapExSearch: () => {}, allExercisesList: LIBRARY,
    handleExecuteExerciseSwap: (s, i, target) => { inserted = target; }, clientInjuries: [], clientTrainingEnvironment: 'commercial_gym',
  })));
  const button = [...container.querySelectorAll('button')]
    .find((b) => b.textContent.trim() === 'استبدال ميكانيكياً' && b.parentElement.querySelector('strong').textContent.includes(title));
  await act(async () => button.click());
  await act(async () => root.unmount());
  return inserted;
}

describe('code of a torque pick', () => {
  it('two picks get two codes and two histories; the same pick gets the same code', async () => {
    const swiss = await pickTorque('SEATED_LEG_CURL', 'Swiss Ball');
    const rdl = await pickTorque('ROMANIAN_DEADLIFT', 'B-Stance');
    expect([swiss.code, rdl.code]).toEqual(['SWISS_BALL_HAMSTRING_CURL', 'SINGLE_LEG_B_STANCE_RDL']);
    expect([swiss.id, rdl.id]).toEqual([swiss.code, rdl.code]);
    expect((await pickTorque('SEATED_LEG_CURL', 'Swiss Ball')).code).toBe(swiss.code);
    const log = (code, weight) => ({ exercise_code: code, weight_kg: weight, last_set_reps: 10, rep_min: 8, rep_max: 12, effort: 'OK' });
    const state = buildProgressionState({ logs: [{ created_at: new Date(), week_number: 1, logged_exercises: [log(swiss.code, 10), log(rdl.code, 40)] }] });
    expect(Object.keys(state.exercises).sort()).toEqual([rdl.code, swiss.code].sort());
  });

  it('a generic variation names the original exercise, without piling up', async () => {
    const lat = await pickTorque('LAT_PULLDOWN', 'Dumbbell Variation');
    expect(lat.code).toBe('DUMBBELL_VARIATION_LAT_PULLDOWN');
    expect((await pickTorque('BARBELL_BACK_SQUAT', 'Dumbbell Variation')).code).toBe('DUMBBELL_VARIATION_BARBELL_BACK_SQUAT');
    expect((await pickTorque(lat.code, 'Cable Variation')).code).toBe('CABLE_VARIATION_LAT_PULLDOWN');
    expect(muscleGroupOf(LIBRARY, lat.code)).toBe('BACK');
    expect(resolveIncrementKg('DUMBBELL_VARIATION_BARBELL_BACK_SQUAT')).toBe(2);
  });

  it('an Arabic-only name has a stable code of its own', () => {
    const codes = ['سحب بالحبل', 'سحب بالحبل', 'دفع بالحبل'].map((name_ar) => swapCodeFor({ name_ar }, 'X'));
    expect(codes[0]).toMatch(/^CUSTOM_[0-9A-F]+$/);
    expect(codes[1]).toBe(codes[0]);
    expect(codes[2]).not.toBe(codes[0]);
  });

  it('every torque row of every exercise: no other movement\'s code, name or muscle group', () => {
    const currents = [...LIBRARY.map((e) => e.id), ...Object.keys(TORQUE_EXERCISE_DATABASE)];
    const seen = new Map();
    const wrong = [];
    for (const current of currents) {
      for (const swap of getTorqueMatchedSwaps(current).matched_swaps) {
        if (findCatalogExercise(LIBRARY, swap.name) || LIBRARY.some((e) => e.name_en === swap.name)) continue;
        const code = swapCodeFor(swap, current);
        const movement = /Variation/.test(swap.name) ? `${swap.name}|${current}` : swap.name;
        if (!/^[A-Z0-9_]+$/.test(code) || code === 'SWAP') wrong.push(`bad ${code}`);
        if ((seen.get(code) || movement) !== movement) wrong.push(`shared ${code}`);
        seen.set(code, movement);
        if (findCatalogExercise(LIBRARY, code) || fs.existsSync(`frontend/public/exercises/${code}`)) wrong.push(`library ${code}`);
        const names = getExerciseDisplayNames({ code, name: swap.name, name_en: swap.name, name_ar: swap.name });
        if (names.nameEn !== swap.name || names.nameAr !== swap.name) wrong.push(`renamed ${code}: ${names.nameAr}`);
        const group = muscleGroupOf(LIBRARY, current);
        const read = muscleGroupOf(LIBRARY, code);
        if (read && group && read !== group) wrong.push(`group ${code}: ${read} not ${group}`);
      }
    }
    expect([...new Set(wrong)]).toEqual([]);
  });
});

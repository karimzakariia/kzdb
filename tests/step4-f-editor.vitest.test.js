// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { act } from '../frontend/node_modules/react/index.js';

import { scaleItem, dynamicRippleRebalanceDailyPlan } from '../frontend/src/utils/mealPortionBalancer.js';
import { doseForEditorExercise, withProposedDose, fillEmptyWeeks, listMissingDoses, withoutEditorMarks } from '../frontend/src/pages/CoachEditor/utils/exerciseDose.js';
import { adaptSessionToInteractiveWorkout } from '../frontend/src/pages/ClientInteractiveApp/utils/programAdapters.js';
import { resolveExerciseAlternative } from '../frontend/src/utils/pdfPlanResolvers.js';
import { buildPdfSwapRows } from '../frontend/src/utils/pdfSwapTable.js';
import { swapUnsuitableReasons, ownedEquipmentForEnvironment } from '../frontend/src/utils/exerciseSafety.js';
import { arabizeExerciseCodes } from '../frontend/src/pages/CoachEditor/utils/arabicCodes.js';
import { CoachSwapExerciseModal } from '../frontend/src/pages/CoachEditor/components/modals/CoachExerciseModals.jsx';

import { isEggText } from '../frontend/src/utils/eggText.js';
import { isCountUnit } from '../frontend/src/utils/mealPortionBalancer.js';
import { newFoodItem } from '../frontend/src/pages/CoachEditor/utils/newFoodItem.js';
import { commitAmountEdit } from '../frontend/src/pages/CoachEditor/utils/commitAmount.js';
import { FOOD_DATABASE_LIST } from '../frontend/src/pages/CoachEditor/constants/coachEditorConstants.js';
import { CoachAddFoodModal } from '../frontend/src/pages/CoachEditor/components/modals/CoachFoodModals.jsx';
import { swapLoadsJoint } from '../frontend/src/utils/jointSafety.js';
import { getSmartExerciseSwaps } from '../src/exercise-swap-engine/index.js';
import { resolveGoalLabelAr } from '../frontend/src/utils/goalLabel.js';

vi.mock('../frontend/src/components/common/CurvedSelect', () => ({ default: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const bread = { code: 'SAJ_BREAD_WHOLEWHEAT', unit: 'جم', amount: 108, p: 10, c: 61, f: 2, cal: 301 };
const veg = { code: 'SAUTEED_VEGGIES', unit: 'جم', amount: 150, p: 2, c: 4, f: 0, cal: 25 };
const macros = ({ p, c, f, cal }) => ({ p, c, f, cal });

describe('food amounts scale from the item itself', () => {
  it('typing 1, 12, 120 gives exactly 120/108 of the original', () => {
    const out = [0, 1, 12, 120].reduce((item, amount) => scaleItem(item, amount), bread);
    expect(macros(out)).toEqual({ p: 11.1, c: 67.8, f: 2.2, cal: 334 });
  });
  it('clear then retype returns the original, a real zero stays zero', () => {
    const cleared = scaleItem(bread, 0);
    expect(macros(cleared)).toEqual({ p: 0, c: 0, f: 0, cal: 0 });
    expect(macros(scaleItem(cleared, 108))).toEqual(macros(bread));
    expect(scaleItem({ code: 'CHICKEN_BREAST', unit: 'جم', amount: 100, p: 31, c: 0, f: 3.6, cal: 165 }, 200).c).toBe(0);
  });
  it('one more gram changes about one gram worth, also where the catalogue differs', () => {
    expect(scaleItem({ ...bread, amount: 128, cal: 351 }, 129).cal).toBe(354);
    expect(scaleItem(veg, 151).cal).toBe(25);
  });
  it('pieces still scale by the piece', () => {
    expect(scaleItem({ code: 'WHOLE_EGG', unit: 'بيضة', amount: 2, p: 13, c: 1, f: 10, cal: 144 }, 3).cal).toBe(216);
  });
  it('a live rebalance neither refills an emptied item nor re-reads the catalogue', () => {
    const meals = [
      { id: 'a', items: [bread] },
      { id: 'b', items: [veg, scaleItem({ ...bread, code: 'BALADI_BREAD' }, 0)] },
    ];
    const [, other] = dynamicRippleRebalanceDailyPlan({ meals, anchorMealId: 'a', targets: { calories: 800, protein: 40, carbs: 150, fats: 10 } });
    expect(other.items[0].cal).toBe(Math.round(25 * other.items[0].amount / 150));
    expect(other.items[1].amount).toBe(0);
    expect(scaleItem(other.items[1], 108).cal).toBe(301);
  });
});

const dosed = (code) => ({ code, name_ar: code, sets: 3, reps: '8 - 10', rir: 2, restSec: 90 });
const held = { code: 'HELD_SLOT_HORIZONTAL_PUSH', sets: null, reps: '', rir: null, restSec: null };
const filled = { code: 'DEAD_BUG', name_ar: 'ديد بج', sets: null, reps: '', rir: null, restSec: null };

describe('a filled slot never gets a silent dose', () => {
  it('proposes the session own dose, marked, or leaves it empty', () => {
    expect(withProposedDose(filled, [held, dosed('A'), dosed('B')])).toMatchObject({ sets: 3, reps: '8 - 10', rir: 2, restSec: 90, dose_proposed: true });
    expect(withProposedDose(filled, [held])).toMatchObject({ sets: null, reps: '', rir: null });
    expect(doseForEditorExercise({ code: 'DEAD_BUG' })).toEqual({ sets: null, reps: null });
  });
  it('a typed dose fills the empty weeks, not the weeks that have their own', () => {
    let weeks = [1, 2, 3].map((n) => ({ week_number: n, sessions: [{ exercises: [n === 3 ? dosed('DEAD_BUG') : filled] }] }));
    for (const reps of ['1', '12']) weeks = fillEmptyWeeks(weeks, 1, 0, 0, 'reps', reps);
    expect(weeks[1].sessions[0].exercises[0].reps).toBe('12');
    expect(weeks[2].sessions[0].exercises[0].reps).toBe('8 - 10');
  });
  it('lists exercises without a dose for the publish warning, held slots apart', () => {
    const weeks = [1, 2].map((n) => ({ week_number: n, sessions: [{ exercises: [held, filled, dosed('A')] }] }));
    expect(listMissingDoses({ weeks })).toEqual([{ day: 1, name: 'ديد بج', weeks: [1, 2] }]);
    const marked = { items: [{ basis: {}, amount: 1 }], exercises: [{ dose_proposed: true, dose_copied: ['reps'], sets: 3 }] };
    expect(withoutEditorMarks(marked)).toEqual({ items: [{ amount: 1 }], exercises: [{ sets: 3 }] });
  });
  it('the client app is given no numbers', () => {
    const [ex] = adaptSessionToInteractiveWorkout({ exercises: [{ code: 'DEAD_BUG', rir: 0 }] }, 0, { target_rir: 2 }).exercises;
    expect(ex).toMatchObject({ doseMissing: true, targetSets: null, targetReps: '', restDurationSec: null, targetRir: null, sets: [] });
  });
});

const elbow = { injuries: ['elbow_wrist', 'knee'], training_environment: 'calisthenics_bands' };

describe('coach suggestions follow injuries and equipment', () => {
  it('gives reasons from the shared rules', () => {
    const owned = ownedEquipmentForEnvironment(elbow.training_environment);
    expect(swapUnsuitableReasons('BARBELL_BENCH_PRESS', 'BARBELL', elbow, owned).length).toBeGreaterThan(0);
    expect(swapUnsuitableReasons('DEAD_BUG', 'BODYWEIGHT', elbow, owned)).toEqual([]);
  });
  it('the PDF gym-busy line is omitted or trimmed', () => {
    const deadBug = { code: 'DEAD_BUG', name_en: 'Dead Bug' };
    expect(resolveExerciseAlternative(deadBug)).toContain('Pallof');
    expect(resolveExerciseAlternative(deadBug, elbow)).toBeNull();
    const squat = { code: 'BARBELL_BACK_SQUAT', name_en: 'Barbell Back Squat' };
    expect(resolveExerciseAlternative(squat, { training_environment: 'home_gym' })).not.toContain('هاك');
  });
  it('the PDF swap table drops dairy for a lactose intolerant client', () => {
    const text = JSON.stringify(buildPdfSwapRows({ clinical_constraints: { is_lactose_intolerant: true } }));
    for (const dairy of ['قريش', 'زبادي', 'واي']) expect(text).not.toContain(dairy);
  });
  it('raw slot and exercise codes read in Arabic', () => {
    expect(arabizeExerciseCodes('خانة HORIZONTAL_PUSH و ELBOW_EXTENSION (BODYWEIGHT_STANDING_CALF_RAISE)')).not.toMatch(/[A-Z]_/);
  });
});

describe('the coach swap window', () => {
  let container, root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('hides unsuitable movements behind a toggle that shows the reason', async () => {
    const list = [
      { id: 'BARBELL_BENCH_PRESS', code: 'BARBELL_BENCH_PRESS', name_en: 'Barbell Bench Press', equipment: 'BARBELL', muscle_group: 'CORE' },
      { id: 'DEAD_BUG', code: 'DEAD_BUG', name_en: 'Dead Bug', equipment: 'BODYWEIGHT', muscle_group: 'CORE' },
    ];
    await act(async () => root.render(React.createElement(CoachSwapExerciseModal, {
      swapExModal: { open: true, sessionIdx: 0, exIdx: 0, currentEx: { code: 'PLANK', name: 'Plank' } },
      setSwapExModal: () => {}, swapExSearch: '', setSwapExSearch: () => {}, allExercisesList: list,
      handleExecuteExerciseSwap: () => {}, clientInjuries: elbow.injuries, clientTrainingEnvironment: elbow.training_environment,
    })));
    expect(container.textContent).not.toContain('Barbell Bench Press');
    expect(container.textContent).not.toContain('Cable Variation');
    await act(async () => container.querySelector('input[type="checkbox"]').click());
    expect(container.textContent).toContain('Barbell Bench Press');
    expect(container.textContent).toContain('غير مناسب');
  });
});

describe('retest leftovers', () => {
  it('white rice and white beans are not eggs, eggplant neither', () => {
    for (const text of ['أرز أبيض', 'فاصوليا بيضاء', 'سمك (قشر بياض)', 'EGGPLANT_VEG']) expect(isEggText(text)).toBe(false);
    for (const text of ['بيض مسلوق', 'بياض البيض', 'WHOLE_EGG', 'EGGS_OMELETTE', 'شكشوكة']) expect(isEggText(text)).toBe(true);
  });

  it('every catalogue food is added as previewed and agrees with its density', () => {
    const nutrition = { meals: [{ id: 'm', items: [] }] };
    const outliers = [];
    for (const food of FOOD_DATABASE_LIST) {
      const item = newFoodItem(food, nutrition, 'm');
      const count = isCountUnit(item.unit);
      const grams = count ? item.amount * 50 : item.amount;
      const bad = Math.abs(item.cal - (food.cal * grams) / 100) > 1
        || (count ? item.amount > 4 || !isEggText(`${food.code} ${food.name}`) : item.amount < 5 || item.amount > 300);
      // Millilitres are for oils and milks only (boiled potatoes and olives used to be poured).
      if (bad || (item.unit === 'مل' && !/(_|^)(OIL|MILK|LABAN)(_|$)/.test(food.code))) outliers.push(`${food.code} ${item.amount} ${item.unit} ${item.cal}`);
    }
    expect(outliers).toEqual([]);
  });

  it('the add-food window shows the item it adds', async () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    const nutrition = { meals: [{ id: 'm', items: [] }] };
    await act(async () => root.render(React.createElement(CoachAddFoodModal, {
      addFoodModal: { open: true, mealId: 'm' }, setAddFoodModal: () => {}, foodModalSearch: 'WHOLE_EGG',
      setFoodModalSearch: () => {}, handleAddFoodToMeal: () => {}, nutrition,
    })));
    const item = newFoodItem(FOOD_DATABASE_LIST.find((f) => f.code === 'WHOLE_EGG'), nutrition, 'm');
    expect(container.textContent).toContain(`${item.amount} ${item.unit} (${item.cal} kcal)`);
    act(() => root.unmount());
  });

  it('typing moves no other item; an unchanged amount rebalances nothing on commit', () => {
    const program = { nutrition: { targets: { calories: 900, protein: 60, carbs: 100, fats: 20 }, meals: [
      { id: 'a', items: [bread] }, { id: 'b', items: [{ code: 'TILAPIA_FISH', unit: 'جم', amount: 149, p: 39, c: 0, f: 4, cal: 190 }] },
    ] } };
    expect(commitAmountEdit(program, { mealId: 'a', itemIdx: 0, original: 108 })).toBe(program);
    expect(commitAmountEdit(program, { mealId: 'a', itemIdx: 0, original: 107 })).not.toBe(program);
  });

  it('hanging work is not offered to an injured elbow, wrist or shoulder, nor without a bar', () => {
    for (const code of ['HANGING_LEG_RAISE', 'DEAD_HANGS', 'TOES_TO_BAR']) {
      for (const joint of ['ELBOW', 'WRIST', 'SHOULDER']) expect(swapLoadsJoint(code, joint)).toBe(true);
      const owned = ownedEquipmentForEnvironment('home_bodyweight');
      expect(swapUnsuitableReasons(code, 'BODYWEIGHT', {}, owned).join()).toContain('بار عقلة');
    }
    const swaps = getSmartExerciseSwaps('CABLE_KNEELING_CRUNCH', { environment: 'GYM', injuryFlags: [], ownedEquipment: ['BODYWEIGHT'] });
    expect(JSON.stringify(swaps)).not.toContain('HANGING');
  });

  it('the engine held title and the stored goal code read in Arabic', () => {
    expect(arabizeExerciseCodes('Coach to fill — HORIZONTAL_PUSH (held: ELBOW_INJURY_HELD)')).toBe('خانة محجوزة للمدرب — دفع أفقي');
    expect(resolveGoalLabelAr('MUSCLE_GAIN')).not.toMatch(/[A-Z]/);
  });
});

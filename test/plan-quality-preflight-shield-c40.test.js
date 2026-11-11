/* C40 (Batch 26 — re-test defect): the quality shield judged the REAL
 * editor-shaped plan with WRONG keys, so it blocked a live plan as empty.
 *
 * Live evidence (client 1002, re-test 2026-11-11): the shield showed
 * 82/100 + "publishing temporarily blocked" for "البرنامج التدريبي فارغ"
 * though the plan has 3 days / 20 exercises / 68 sets; it also said water
 * was unset though it is 3.5 L/day, and protein 1.63 g/kg though
 * 180 / 92 = 1.96.
 *
 * Root cause: the editor passes its own flat program to the shield —
 * training lives in `training.sessions` / `training.weeks[].sessions`
 * (never `days`/`workout_days`), macros live under
 * `nutrition.targets.{calories,protein}` (never `target_protein` /
 * `protein_g` at the top), and water lives in
 * `cardio.daily_water_target_liters` (3.5 L/day). The old keys fell back
 * to the invented 2000 kcal / 150 g protein / no water, which is exactly
 * 150/92 = 1.63 and the 82/100 score (5 + 20 + 20 + 15 + 12 + 10).
 *
 * These tests build the plan in the EDITOR shape above (the shape the
 * CoachEditor modal actually hands the shield) and require the shield to
 * read it. The empty-program case must STILL block.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { auditPlanPreflightQuality, AUDIT_STATUS } from '../src/execution-engines/plan-quality-preflight-shield.js';

const EMPTY_BLOCKER = 'فارغ';

// Editor-shaped exercise: the editor maps every exercise to sets (Number),
// restSec and safetyNote — it never carries target_muscle.
function editorExercise(nameAr, sets) {
  return {
    id: `ex_${nameAr}`,
    code: `ex_${nameAr}`,
    name: nameAr,
    name_ar: nameAr,
    name_en: nameAr,
    sets,
    reps: '8 - 12',
    rir: 2,
    restSec: 90,
    safetyNote: 'تحكم كامل في النزول',
    equipment: '',
  };
}

let nameCursor = 0;
function editorSession(id, nameAr, setList) {
  const names = [
    'بنش برس بالبار', 'تفتيح دمبل مائل', 'سحب أرضي بالبار', 'سحب عالٍ واسع',
    'سكوات حر', 'ليج بريس', 'رفرفة كتف جانبي', 'ترايسبس بالحبل',
    'بايسبس بار', 'ضغط كتف دمبل', 'رومانيان ديدليفت', 'سحب دمبل بذراع واحدة',
    'طعن أمامي', 'سمانة واقف', 'بطن كرنش', 'بلانك', 'سحب كابل',
    'تمديد ترايسبس', 'كيرل دمبل', 'ضغط صدر آلة',
  ];
  return {
    id,
    name: nameAr,
    target_muscles: 'full_body',
    exercises: setList.map((sets) => editorExercise(names[nameCursor++], sets)),
  };
}

// Client 1002's real plan, in the editor shape:
// 3 sessions / 20 exercises / 68 sets, 2533 kcal, P180 / C314 / F62,
// weight 92 kg from the intake, water 3.5 L/day.
function program1002Editor() {
  const s1 = editorSession('sess_1', 'اليوم التدريبي 1', [4, 4, 3, 3, 3, 3, 3]); // 23 sets
  const s2 = editorSession('sess_2', 'اليوم التدريبي 2', [4, 3, 3, 3, 3, 4, 3]); // 23 sets
  const s3 = editorSession('sess_3', 'اليوم التدريبي 3', [4, 4, 4, 3, 4, 3]); // 22 sets
  const sessions = [s1, s2, s3];
  return {
    client: {
      id: 2,
      full_name: 'عميل تجريبي',
      client_code: '1002',
      weight_kg: 92,
      height_cm: 178,
      injuries: [],
    },
    client_profile: { weight_kg: 92, height_cm: 178, age: 28 },
    training: {
      split: 'full_body',
      weeks: [{ week_number: 1, sessions }],
      sessions,
    },
    nutrition: {
      targets: { calories: 2533, protein: 180, carbs: 314, fats: 62 },
      meals: [
        { name: 'الوجبة 1', items: [{ name: 'بيض وشوفان' }] },
        { name: 'الوجبة 2', items: [{ name: 'دجاج وأرز' }] },
        { name: 'الوجبة 3', items: [{ name: 'زبادي ومكسرات' }] },
        { name: 'الوجبة 4', items: [{ name: 'سمك وخبز' }] },
      ],
    },
    cardio: { daily_water_target_liters: 3.5, weekly_sessions: 3 },
    // Master v2 pass-through the editor also carries.
    training_program: { weeks: [{ week_number: 1, sessions }] },
    nutrition_program: {
      targets: {
        target_calories: 2533, protein_g: 180, carb_g: 314, fat_g: 62,
        water_liters: 3.5, hydration: { rest_day_water_liters: 3.5, training_day_water_liters: 4.0 },
      },
      macro_targets: { calories_kcal: 2533, protein_g: 180, carbohydrate_g: 314, fat_g: 62 },
      water_liters: 3.5,
      hydration: { rest_day_water_liters: 3.5, training_day_water_liters: 4.0 },
    },
    cardio_program: { daily_water_liters: 3.5 },
  };
}

describe('C40 — quality shield reads the real editor-shaped plan', () => {

  test('1. 1002 live plan: no false empty-program blocker, real protein 1.96 and real water 3.5', () => {
    const audit = auditPlanPreflightQuality({ program: program1002Editor() });

    assert.ok(
      !audit.blockers.some((b) => b.includes(EMPTY_BLOCKER)),
      `Expected no empty-program blocker, got: ${JSON.stringify(audit.blockers)}`
    );
    assert.strictEqual(audit.status, AUDIT_STATUS.READY);
    assert.strictEqual(audit.is_deployable, true);
    assert.strictEqual(audit.blockers.length, 0);
    assert.strictEqual(audit.total_score, 100);
    const volume = audit.checks.find((c) => c.id === 'volume_landmarks');
    assert.strictEqual(volume.score, 20);
    assert.strictEqual(volume.status, 'PASSED');
    assert.ok(
      audit.passed_items.some((p) => p.includes('1.96 جم/كجم')),
      `Expected the real protein rate 1.96 g/kg, got: ${JSON.stringify(audit.passed_items)}`
    );
    assert.ok(
      audit.passed_items.some((p) => p.includes('3.5 لتر/اليوم')),
      `Expected the real water 3.5 L/day, got: ${JSON.stringify(audit.passed_items)}`
    );
  });

  test('2. A truly empty program (editor shape) is still BLOCKED', () => {
    const empty = program1002Editor();
    empty.training = { split: 'full_body', weeks: [], sessions: [] };
    empty.training_program = { weeks: [] };

    const audit = auditPlanPreflightQuality({ program: empty });

    assert.ok(
      audit.blockers.some((b) => b.includes(EMPTY_BLOCKER)),
      `Expected the empty-program blocker, got: ${JSON.stringify(audit.blockers)}`
    );
    assert.strictEqual(audit.status, AUDIT_STATUS.BLOCKED);
    assert.strictEqual(audit.is_deployable, false);
  });

  test('3. Training stored only in weeks (mesocycle) counts as a real program', () => {
    const weeksOnly = program1002Editor();
    // Flat sessions gone (e.g. a fresh load that only kept the mesocycle).
    weeksOnly.training = { split: 'full_body', weeks: weeksOnly.training.weeks, sessions: [] };

    const audit = auditPlanPreflightQuality({ program: weeksOnly });

    assert.ok(
      !audit.blockers.some((b) => b.includes(EMPTY_BLOCKER)),
      `Expected no empty-program blocker for a weeks-only plan, got: ${JSON.stringify(audit.blockers)}`
    );
    assert.notStrictEqual(audit.status, AUDIT_STATUS.BLOCKED);
  });

  test('4. Calories + protein are read from nutrition.targets, not the 2000/150 fallbacks', () => {
    const low = program1002Editor();
    low.nutrition.targets.calories = 900;
    low.nutrition.targets.protein = 100; // 100/92 = 1.09 g/kg
    low.nutrition_program.targets.target_calories = 900;
    low.nutrition_program.targets.protein_g = 100;
    low.nutrition_program.macro_targets.calories_kcal = 900;
    low.nutrition_program.macro_targets.protein_g = 100;

    const audit = auditPlanPreflightQuality({ program: low });

    assert.ok(
      audit.blockers.some((b) => b.includes('900')),
      `Expected the 900 kcal blocker from targets.calories, got: ${JSON.stringify(audit.blockers)}`
    );
    assert.ok(
      audit.warnings.some((w) => w.includes('1.09 جم/كجم')),
      `Expected the 1.09 g/kg protein warning from targets.protein, got: ${JSON.stringify(audit.warnings)}`
    );
  });

  test('5. A raw master program (no flat editor views) is read from its own keys', () => {
    const masterOnly = {
      client: { id: 2, full_name: 'عميل تجريبي', client_code: '1002', weight_kg: 92, injuries: [] },
      training_program: program1002Editor().training_program,
      nutrition_program: program1002Editor().nutrition_program,
      cardio_program: { daily_water_liters: 3.5 },
    };

    const audit = auditPlanPreflightQuality({ program: masterOnly });

    assert.ok(
      !audit.blockers.some((b) => b.includes(EMPTY_BLOCKER)),
      `Expected no empty-program blocker for a master-only plan, got: ${JSON.stringify(audit.blockers)}`
    );
    assert.ok(
      audit.passed_items.some((p) => p.includes('1.96 جم/كجم')),
      `Expected the real protein rate 1.96 g/kg, got: ${JSON.stringify(audit.passed_items)}`
    );
    assert.ok(
      audit.passed_items.some((p) => p.includes('3.5 لتر/اليوم')),
      `Expected the real water 3.5 L/day, got: ${JSON.stringify(audit.passed_items)}`
    );
  });

});

// B34-E (retest-3 small parity items), frontend half:
//
// (1) Meal times +30: the client app invented meal times from its own
// index table (lunch 02:00 م, dinner 09:30 م) while the coach editor used
// a different one (01:30 م / 09:00 م), so the client saw lunch and dinner
// 30 minutes later than the times the coach reviewed. Both surfaces now
// read the one shared table in frontend/src/utils/mealTimes.js.
//
// (2) Queue tier label: CoachCommandCenter passed the client CODE (a
// string) to getClientTier, so the helper never saw the client's package
// and every real client (codes 1001+, outside the canonical 1–15 table)
// fell back to a guessed ELITE label — MAX clients showed as ELITE in the
// coach's Today queue. The call sites now pass the item object itself,
// whose subscription_package the helper inspects first.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { adaptProgramToInteractiveMeals } from '../frontend/src/pages/ClientInteractiveApp/utils/programAdapters.js';
import { defaultMealTimeByIndex, DEFAULT_MEAL_TIMES } from '../frontend/src/utils/mealTimes.js';
import { getClientTier } from '../frontend/src/utils/tierBadgeHelper.jsx';
import { resolveNeatStepTarget } from '../frontend/src/utils/cardioInterferenceEngine.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('B34-E meal times', () => {
  it('the shared table matches the coach editor table', () => {
    expect(DEFAULT_MEAL_TIMES).toEqual(['08:30 ص', '01:30 م', '05:30 م', '09:00 م']);
    expect(defaultMealTimeByIndex(1)).toBe('01:30 م');
    expect(defaultMealTimeByIndex(3)).toBe('09:00 م');
  });

  it('the client app shows the same times as the editor for stored meals without a timing', () => {
    const program = {
      nutrition_program: {
        culinary_meals: [1, 2, 3, 4].map((n) => ({
          meal_number: n,
          recipe_title_ar: `وجبة ${n}`,
          items: [{ food_code: 'EGGS_OMELETTE', name_ar: 'بيض', portion_g: 100, protein_g: 12, carb_g: 1, fat_g: 10, calories_kcal: 143, category: 'PROTEIN' }],
        })),
      },
    };
    const meals = adaptProgramToInteractiveMeals(program);
    expect(meals.map((m) => m.time)).toEqual(['08:30 ص', '01:30 م', '05:30 م', '09:00 م']);
  });

  it('a stored meal timing still wins over the default table', () => {
    const program = {
      nutrition_program: {
        culinary_meals: [{ meal_number: 1, recipe_title_ar: 'وجبة 1', timing: '07:15 ص', items: [] }],
      },
    };
    expect(adaptProgramToInteractiveMeals(program)[0].time).toBe('07:15 ص');
  });
});

describe('B34-E queue tier label', () => {
  it('an item object carrying a MAX package resolves to MAX, not the ELITE fallback', () => {
    expect(getClientTier({ client_code: '1007', subscription_package: 'MAX' })).toBe('MAX');
    expect(getClientTier({ user: { subscription_package: 'MAX_4_MONTHS' } })).toBe('MAX');
    expect(getClientTier({ client_code: '1008', subscription_package: 'ELITE' })).toBe('ELITE');
  });

  it('CoachCommandCenter no longer passes a bare code string to getClientTier', () => {
    const src = fs.readFileSync(path.join(repoRoot, 'frontend/src/pages/CoachCommandCenter.jsx'), 'utf8');
    expect(src).not.toMatch(/getClientTier\(cleanCode/);
  });

  it('the cycles-attention endpoint carries the package to the queue', () => {
    const src = fs.readFileSync(path.join(repoRoot, 'src/api/controllers/program.controller.js'), 'utf8');
    const section = src.slice(src.indexOf('getCyclesNeedingAttention'), src.indexOf('getCyclesNeedingAttention') + 6000);
    expect(section).toContain('"subscription_package"');
    expect(section).toContain('subscription_package: client.subscription_package');
  });
});

describe('B34-E NEAT wording follows the goal', () => {
  it('a gain client is not told his movement supports a calorie deficit', () => {
    const gain = resolveNeatStepTarget({ neat_level: 'moderate', goal: 'muscle_gain', occupation: 'OTHER' });
    expect(gain.recommendation_ar).not.toContain('العجز');
    expect(gain.recommendation_ar).not.toContain('حرق الدهون');
    const loss = resolveNeatStepTarget({ neat_level: 'moderate', goal: 'fat_loss', occupation: 'OTHER' });
    expect(loss.recommendation_ar).toContain('العجز');
    // The step numbers themselves are goal-independent.
    expect(gain.min_steps).toBe(loss.min_steps);
    expect(gain.max_steps).toBe(loss.max_steps);
  });

  it('the reader passes the intake goal into the practical cardio prescription', () => {
    const src = fs.readFileSync(path.join(repoRoot, 'src/api/controllers/program.controller.js'), 'utf8');
    expect(src.match(/goal: answers\.primary_goal \|\| undefined/g)?.length).toBe(2);
  });
});

describe('B34-E editor water, match labels, dates, and app refresh', () => {
  it('the editor water target comes from the plan, never an invented 3.5', () => {
    const src = fs.readFileSync(path.join(repoRoot, 'frontend/src/pages/CoachEditor/hooks/useCoachEditorData.js'), 'utf8');
    expect(src).not.toMatch(/daily_water_target_liters:[^\n]*\|\| 3\.5/);
    expect(src).toContain('targets?.hydration?.rest_day_water_liters');
  });

  it('the nutrition tab says «مطابق» only at an exact zero delta', () => {
    const src = fs.readFileSync(path.join(repoRoot, 'frontend/src/features/coach/components/CoachEditorNutritionTab.jsx'), 'utf8');
    expect(src).not.toContain("<= 25 ? 'مطابق للتارجت'");
    expect(src).not.toContain("<= 2 ? 'مطابق'");
    expect(src).not.toContain("<= 3 ? 'مطابق'");
    expect(src).toContain("diffCal === 0 ? 'مطابق للتارجت'");
  });

  it('the confirmation screen shows the server submission time, localized', () => {
    const src = fs.readFileSync(path.join(repoRoot, 'frontend/src/pages/FullIntakeForm.jsx'), 'utf8');
    expect(src).not.toContain("new Date().toLocaleDateString('en-US')");
    // T1-09: createdAt is when the draft was started; the submit writes updatedAt.
    expect(src).toContain('submittedSuccess.updatedAt');
    expect(src).not.toContain('submittedSuccess.createdAt');
  });

  it('the coach modal renders the consent stamp localized, not raw UTC text', () => {
    const src = fs.readFileSync(path.join(repoRoot, 'frontend/src/components/intake/IntakeAuditDetailModal.jsx'), 'utf8');
    expect(src).not.toContain('تاريخ الموافقة: {answers.health_data_consent.accepted_at}');
    expect(src).toContain('new Date(answers.health_data_consent.accepted_at).toLocaleString');
  });

  it('the client app refetches program and check-ins with no-store', () => {
    const src = fs.readFileSync(path.join(repoRoot, 'frontend/src/pages/ClientInteractiveApp/hooks/useClientInteractiveData.js'), 'utf8');
    expect(src).toContain("programs/active/${rawCode}`, { cache: 'no-store' }");
    expect(src).toContain("checkin/client/${rawCode}`, { cache: 'no-store' }");
  });
});

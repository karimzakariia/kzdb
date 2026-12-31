// @vitest-environment jsdom
// Step 4, section C: coach screens and the PDF, as found in the live trial.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { MemoryRouter } from '../frontend/node_modules/react-router-dom/dist/index.js';

vi.mock('../frontend/src/components/layout/AdminLayout', () => ({ default: ({ children }) => children }));

import { balanceMealItems, dynamicRippleRebalanceDailyPlan, isCountItem } from '../frontend/src/utils/mealPortionBalancer.js';
import { buildPdfSwapRows } from '../frontend/src/utils/pdfSwapTable.js';
import { resolveExerciseDose, resolveExerciseNote } from '../frontend/src/utils/pdfPlanResolvers.js';
import { calculateClientRetentionHealth } from '../frontend/src/utils/clientRetentionRadarEngine.js';
import { evaluateFreezeEligibility } from '../frontend/src/utils/subscriptionFreezeEngine.js';
import { arabizeExerciseCodes } from '../frontend/src/pages/CoachEditor/components/CoachTrainingTab.jsx';
import { useUnsavedGuard, confirmNavigation } from '../frontend/src/pages/CoachEditor/hooks/useUnsavedGuard.js';
import PublishBlockedModal from '../frontend/src/pages/CoachEditor/components/modals/PublishBlockedModal.jsx';
import EditPackageModal from '../frontend/src/components/modals/EditPackageModal.jsx';
import FlexibleRenewalModal from '../frontend/src/components/modals/FlexibleRenewalModal.jsx';
import ProgramPdfView from '../frontend/src/pages/ProgramPdfView.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container, root, routes;
const json = (status, body) => Promise.resolve({ ok: status < 300, status, json: async () => body });

beforeEach(() => {
  routes = [];
  localStorage.clear();
  window.fetch = global.fetch = vi.fn((url) => {
    const hit = routes.find(([part]) => String(url).includes(part));
    return hit ? json(hit[2] || 200, hit[1]) : json(200, {});
  });
  window.alert = vi.fn();
  window.open = vi.fn();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
async function render(element) {
  await act(async () => { root.render(React.createElement(MemoryRouter, null, element)); });
  await settle();
}
const button = (label) => [...document.querySelectorAll('button')].find((b) => b.textContent.includes(label));
const click = async (el) => { await act(async () => { el.click(); }); await settle(); };
const text = () => document.body.textContent;
const daysFromNow = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

describe('T2-06: eggs stored in grams stay grams', () => {
  const egg = { code: 'WHOLE_EGG', name: 'بيض كامل مسلوق', unit: 'جم', amount: 112, grams: 112 };
  const toast = { code: 'WHOLE_WHEAT_TOAST', name: 'توست أسمر', unit: 'جم', amount: 60, grams: 60 };

  it('balancing never turns 112 grams into a handful of grams', () => {
    expect(isCountItem(egg)).toBe(false);
    expect(isCountItem({ ...egg, unit: 'بيضة', amount: 2 })).toBe(true);
    const [balanced] = balanceMealItems([egg, toast], { p: 14, c: 28, f: 11, cal: 270 });
    expect(Number(balanced.amount)).toBeGreaterThanOrEqual(30);
  });

  it('a whole-day rebalance keeps the egg portion in grams', () => {
    const meals = [{ name: 'فطار', items: [egg, toast] }];
    const out = dynamicRippleRebalanceDailyPlan({ meals, dailyTarget: { calories: 300, protein: 18, carbs: 28, fats: 12 } });
    const list = Array.isArray(out) ? out : out.meals;
    expect(Number(list[0].items[0].amount)).toBeGreaterThanOrEqual(30);
  });
});

describe('T2-08: the PDF swap table respects exclusions', () => {
  it('is absent when exclusions are unknown and drops allergens otherwise', () => {
    expect(buildPdfSwapRows({})).toBeNull();
    const all = JSON.stringify(buildPdfSwapRows({ clinical_constraints: {} }));
    expect(all).toContain('جمبري');
    const safe = JSON.stringify(buildPdfSwapRows({ clinical_constraints: { allergies: ['seafood', 'fish', 'peanut'] } }));
    expect(safe).not.toContain('جمبري');
    expect(safe).not.toContain('سمك');
    expect(safe).not.toContain('فول سوداني');
  });
});

describe('T2-09/10: exercise dose', () => {
  it('reads rest from the prescription and never prints null', () => {
    expect(resolveExerciseDose({ sets: 3, reps: '10', prescription: { rest_seconds: 90 } }).rest).toContain('90');
    expect(resolveExerciseDose({ reps: null })).toEqual({ sets: '—', reps: '—', rest: '—' });
  });
});

describe('T2-11: the exercise note', () => {
  it('keeps the technique cue and drops engine clinical reasons', () => {
    expect(resolveExerciseNote({ safetyNote: 'كوع ثابت بجانب الجسم' })).toBe('كوع ثابت بجانب الجسم');
    expect(resolveExerciseNote({ cues_ar: 'ظهر مستقيم — توجيه سريري إلزامي: ممنوع حبس النفس لتفادي ارتفاع ضغط الدم' })).toBe('ظهر مستقيم');
    for (const reason of [
      'بديل بيوميكانيكي آمن لحماية المفصل: مسند للصدر',
      'تخفيف الحمل العصبي ومراعاة طور الدورة الشهرية',
      'Coach to fill (held: ELBOW_INJURY_HELD)',
      'HORIZONTAL_PUSH held for review',
      'تمرين ممنوع على إصابة الكتف',
    ]) expect(resolveExerciseNote({ safety_note: reason })).toBe('');
    expect(resolveExerciseNote({ held_note_ar: 'سبب', coach_review_reason_ar: 'سبب' })).toBe('');
  });
});

describe('PDF page', () => {
  it('never prints the general coach note, and leaves held slots out', async () => {
    window.history.pushState({}, '', '/pdf?user_id=1001');
    routes.push(['/programs/active/1001', {
      has_program: true,
      user: { full_name: 'متدرب تجريبي' },
      program: {
        coach_notes: 'اشرب مياه كويس قبل التمرين',
        training_program: { weeks: [{ sessions: [{ day_name: 'يوم 1', exercises: [
          { name_ar: 'سكوات', sets: 3, reps: '10' },
          { name_ar: 'خانة فاضية للمدرب', held_for_review: true, sets: 0, reps: null },
        ] }] }] },
        nutrition_program: { culinary_meals: [] },
      },
    }]);
    await render(React.createElement(ProgramPdfView));
    expect(text()).not.toContain('اشرب مياه كويس');
    expect(text()).toContain('سكوات');
    expect(text()).not.toContain('خانة فاضية للمدرب');
    expect(text()).not.toContain('null');
  });

  it('says why when the subscription is frozen', async () => {
    window.history.pushState({}, '', '/pdf?user_id=1001');
    routes.push(['/programs/active/1001', { code: 'SUBSCRIPTION_FROZEN' }, 403]);
    await render(React.createElement(ProgramPdfView));
    expect(text()).toContain('مجمّد');
  });
});

describe('T2-15: the radar warns only about check-ins that were due', () => {
  const late = (client, checkinHistory = []) => calculateClientRetentionHealth({ client, checkinHistory })
    .risk_factors.some((r) => r.includes('تسليم تقارير'));
  it('not for a client who joined today, nor when no check-in data was given', () => {
    expect(late({ subscription_start_date: daysFromNow(0) })).toBe(false);
    expect(late({ subscription_start_date: daysFromNow(-60) }, null)).toBe(false);
  });
  it('still for a client weeks in with nothing sent', () => {
    expect(late({ subscription_start_date: daysFromNow(-60) })).toBe(true);
  });
});

describe('T4-12 and T2-m3', () => {
  it('a package with no freeze days does not say the balance was used up', () => {
    const audit = evaluateFreezeEligibility({ subscription_status: 'ACTIVE', subscription_package: 'X' }, { allowanceDays: 0 });
    expect(audit.message_ar || '').not.toContain('(0 يوم)');
  });
  it('shows the Arabic exercise name for a code and leaves unknown codes', () => {
    expect(arabizeExerciseCodes('تمرين DEAD_BUG ممنوع')).not.toContain('DEAD_BUG');
    expect(arabizeExerciseCodes('NOT_A_REAL_CODE')).toBe('NOT_A_REAL_CODE');
  });
});

describe('T2-07: unsaved editor changes', () => {
  function Page({ dirty }) {
    useUnsavedGuard(dirty);
    return React.createElement('a', { href: '/coach/customers' }, 'العملاء');
  }
  it('asks before following a link, and only when something changed', async () => {
    window.confirm = vi.fn(() => false);
    await render(React.createElement(Page, { dirty: false }));
    await click(container.querySelector('a'));
    expect(window.confirm).not.toHaveBeenCalled();
    await render(React.createElement(Page, { dirty: true }));
    await click(container.querySelector('a'));
    expect(window.confirm).toHaveBeenCalledTimes(1);
    // Buttons that call navigate() ask through the same helper.
    expect(confirmNavigation()).toBe(false);
    await render(React.createElement(Page, { dirty: false }));
    expect(confirmNavigation()).toBe(true);
  });
});

describe('T2-05/17: a refused publish', () => {
  it('lists held slots and lets the coach go on; plan issues have no override', async () => {
    const onPublishWithout = vi.fn();
    const held = { code: 'HELD_SLOTS_UNFILLED', heldSlots: [{ day: 'يوم 1', name: 'دفع أمامي', reason_ar: 'إصابة كوع' }], isPublish: true };
    await render(React.createElement(PublishBlockedModal, { block: held, onClose: () => {}, onPublishWithout }));
    expect(text()).toContain('إصابة كوع');
    await click(button('انشر بدونها'));
    expect(onPublishWithout).toHaveBeenCalled();
    await render(React.createElement(PublishBlockedModal, { block: { code: 'PLAN_NOT_SERVABLE', issues: [{ message_ar: 'وجبة فيها حساسية' }] }, onClose: () => {}, onPublishWithout }));
    expect(text()).toContain('وجبة فيها حساسية');
    expect(button('بدونها')).toBeUndefined();
  });
});

describe('T4-13: package price before discount', () => {
  const save = async (original) => {
    const onSave = vi.fn();
    await render(React.createElement(EditPackageModal, {
      isOpen: true, onClose: () => {}, onSave,
      packageData: { id: 'P', name_ar: 'باقة', tier: 'ELITE', price_egp: 1000, original_price_egp: original, duration_months: 3 },
      pkg: { id: 'P', name_ar: 'باقة', tier: 'ELITE', price_egp: 1000, original_price_egp: original, duration_months: 3 },
      initialData: { id: 'P', name_ar: 'باقة', tier: 'ELITE', price_egp: 1000, original_price_egp: original, duration_months: 3 },
    }));
    await act(async () => { document.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); });
    return onSave;
  };
  it('is refused unless greater than the price', async () => {
    expect(await save(900)).not.toHaveBeenCalled();
    expect(window.alert).toHaveBeenCalled();
  });
  it('is accepted when greater', async () => {
    expect(await save(1500)).toHaveBeenCalled();
  });
});

describe('T4-06/10/15: renewal window', () => {
  const open = async (client) => {
    await render(React.createElement(FlexibleRenewalModal, { key: client.client_code, isOpen: true, client, onClose: () => {}, onSuccess: () => {} }));
    return text().slice(text().indexOf('تم تأكيد استلام تحويلك'), text().indexOf('لتحقيق أفضل نتيجة') + 40);
  };
  it('previews the message as text, with the freeze days credited to a frozen account', async () => {
    routes.push(['/public/settings', { success: true, coachName: 'سامي', packages: [] }]);
    const active = await open({ client_code: '1001', full_name: 'أ', subscription_status: 'ACTIVE', subscription_end_date: daysFromNow(30) });
    expect(active).toContain('حتى ');
    expect(active).not.toContain('=>');
    expect(active).not.toContain('كريم');
    const frozen = await open({
      client_code: '1002', full_name: 'أ', subscription_status: 'FROZEN', subscription_end_date: daysFromNow(20),
      freeze_info: { allowance_days: 30, used_days: 0, active_freeze_start: daysFromNow(-10) },
    });
    expect(frozen).toBe(active);
  });
});

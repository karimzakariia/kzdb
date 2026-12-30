// @vitest-environment jsdom
// Step 2 (intake form): draft unwrap, lock screen, inline errors, return to the form
// after set-password, attachment allow-list and Arabic labels in the coach modal.
import { describe, it, expect, vi, afterEach } from 'vitest';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { renderToStaticMarkup } from '../frontend/node_modules/react-dom/server.node.js';
import { MemoryRouter, Routes, Route, useLocation } from '../frontend/node_modules/react-router-dom/dist/index.js';
import ClientLogin from '../frontend/src/pages/ClientLogin.jsx';
import FullIntakeForm from '../frontend/src/pages/FullIntakeForm.jsx';
import IntakeAuditDetailModal from '../frontend/src/components/intake/IntakeAuditDetailModal.jsx';
import { unwrapIntakeAnswers, isPreNoPreselectDraft, intakeScopeWarnings } from '../frontend/src/utils/intakeDraft.js';
import { parseClientFile } from '../frontend/src/utils/clientFiles.js';
import { EMPTY_MASTER_INTAKE, stripLegacyTemplateDefaults } from '../frontend/src/pages/FullIntakeForm.template.js';
import { assessServiceScope } from '../src/api/services/serviceScope.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container; let root;
const mount = async (element) => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(element); });
};
afterEach(async () => {
  if (root) await act(async () => { root.unmount(); });
  container?.remove();
  root = null;
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

const click = async (text) => {
  const button = [...container.querySelectorAll('button')].find((b) => b.textContent.includes(text));
  expect(button, text).toBeTruthy();
  await act(async () => { button.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
};

const filled = { gender: 'male', age: '30', height_cm: '180', weight_kg: '80', training_logistics: { days_per_week: 4 }, religion: 'MUSLIM' };

describe('draft unwrap', () => {
  it('flattens any depth; blank template values never erase real inner values', () => {
    const stored = { answers: { ...EMPTY_MASTER_INTAKE, weight_kg: '82', answers: { answers: filled } } };
    const flat = unwrapIntakeAnswers(stored);
    expect(flat.answers).toBeUndefined();
    expect(flat.gender).toBe('male');
    expect(flat.age).toBe('30');
    expect(flat.weight_kg).toBe('82'); // a filled outer value wins
    expect(flat.training_logistics.days_per_week).toBe(4);
    expect(flat.religion).toBe('MUSLIM'); // the resting 'OTHER' does not erase it
  });

  it('clears template values only from drafts saved by the pre-filled form', () => {
    const old = { gender: 'male', age: '30', medical_conditions: { diabetes: { type: 'type2' } } };
    expect(isPreNoPreselectDraft(old)).toBe(true);
    expect(isPreNoPreselectDraft({ ...old, form_version: 2 })).toBe(false);
    expect(isPreNoPreselectDraft({ ...filled, medical_conditions: { diabetes: { type: '' } } })).toBe(false);
    const flat = unwrapIntakeAnswers(old, (l) => (isPreNoPreselectDraft(l) ? stripLegacyTemplateDefaults(l) : l));
    expect(flat.gender).toBe('');
    expect(flat.age).toBe('30');
  });
});

describe('form restore, lock and validation', () => {
  const at = '/intake/form?code=1007&phone=01000000007';
  const open = async (draftResponse) => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => draftResponse }));
    await mount(React.createElement(MemoryRouter, { initialEntries: [at] }, React.createElement(FullIntakeForm)));
  };

  it('restores a nested server draft, keeping genuine answers', async () => {
    await open({ isSubmitted: false, submission: { status: 'IN_PROGRESS', answers: { answers: { ...EMPTY_MASTER_INTAKE, answers: { ...filled, medical_conditions: { selected: ['gout'], has_conditions: true } } } } } });
    const values = [...container.querySelectorAll('input')].map((i) => i.value);
    expect(values).toEqual(expect.arrayContaining(['30', '180', '80']));
  });

  it.each([
    ['PENDING_COACH_REVIEW', 'قيد مراجعة الكوتش'],
    ['PAYMENT_CONFIRMED', 'تم تأكيد الدفع'],
    ['DRAFT_GENERATED', 'خطتك قيد الإعداد'],
    ['APPROVED', 'تم اعتماد خطتك'],
  ])('locks the form for %s with an Arabic status', async (status, label) => {
    await open({ isSubmitted: true, submission: { status, answers: {} } });
    expect(container.textContent).toContain(label);
    expect(container.textContent).not.toContain('SUBMITTED');
  });

  it('shows the missing answer inline instead of an alert', async () => {
    window.alert = vi.fn();
    const answers = { ...filled, form_version: 2, health_data_consent: { accepted: true, version: 'v', accepted_at: '2026-12-01T00:00:00Z' }, training_logistics: { days_per_week: 4, training_age: 'never' } };
    await open({ isSubmitted: false, submission: { status: 'IN_PROGRESS', answers: { answers } } });
    for (let i = 0; i < 3; i += 1) await click('التالي');
    await click('إرسال الاستمارة');
    expect(window.alert).not.toHaveBeenCalled();
    const error = container.querySelector('[data-field="primary_goal"] [role="alert"]');
    expect(error.textContent).toContain('هدفك الأساسي');
  });
});

describe('return to the intake form after set-password', () => {
  it('goes back to /intake/form with the same query, with code and phone prefilled', async () => {
    let seen = null;
    const Probe = () => { seen = useLocation(); return React.createElement('div', null, 'FORM'); };
    globalThis.fetch = vi.fn(async (url, opts = {}) => {
      if (String(url).includes('/auth/csrf-token')) return { ok: true, json: async () => ({ csrf_token: 'x' }) };
      if (String(url).includes('/auth/login-fast')) return { ok: false, status: 403, json: async () => ({ code: 'PASSWORD_NOT_SET' }) };
      if (String(url).includes('/auth/set-password')) return { ok: true, status: 200, json: async () => ({ token: 't', user: { role: 'CLIENT' } }) };
      if (opts) return { ok: false, status: 404, json: async () => ({}) };
      return null;
    });
    const from = { pathname: '/intake/form', search: '?code=1007&phone=01000000007' };
    await mount(React.createElement(MemoryRouter, { initialEntries: [{ pathname: '/login', state: { from } }] },
      React.createElement(Routes, null,
        React.createElement(Route, { path: '/login', element: React.createElement(ClientLogin) }),
        React.createElement(Route, { path: '/intake/form', element: React.createElement(Probe) }))));
    const inputs = container.querySelectorAll('input');
    expect([inputs[0].value, inputs[1].value]).toEqual(['01000000007', '1007']);
    const submit = async () => act(async () => {
      container.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    });
    await submit();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    for (const input of container.querySelectorAll('input[type="password"]')) {
      await act(async () => { setter.call(input, 'Dummy-Password-37'); input.dispatchEvent(new window.Event('input', { bubbles: true })); });
    }
    await submit();
    expect(container.textContent).toBe('FORM');
    expect(seen.pathname + seen.search).toBe('/intake/form?code=1007&phone=01000000007');
  });
});

describe('early scope warning agrees with the service scope', () => {
  const heart = (medical) => ({ age: '30', medical_conditions: { selected: ['heart_condition'], heart: medical } });
  it.each([
    [{ age: '13' }], [{ age: '14' }], [{ age: '55' }], [{ age: '56' }],
    [heart(undefined)], [heart({ doctor_clearance: 'NO' })],
    [heart({ doctor_clearance: 'YES', recent_events: ['heart_attack'] })],
    [heart({ doctor_clearance: 'YES', recent_events: ['none'] })],
  ])('%j', (answers) => {
    expect(intakeScopeWarnings(answers).map((w) => w.code)).toEqual(assessServiceScope(answers).cases);
  });
});

describe('attachment allow-list', () => {
  it('accepts only png, jpeg, webp and pdf data URLs', () => {
    for (const mime of ['image/png', 'image/jpeg', 'image/webp', 'application/pdf']) {
      expect(parseClientFile(`data:${mime};base64,QUJD`)?.mime).toBe(mime);
    }
    for (const bad of ['javascript:alert(1)', 'https://x.test/a.png', 'data:text/html;base64,QUJD',
      'data:image/svg+xml;base64,QUJD', 'data:image/png,<svg>', 'DATA:image/png;base64,QUJD', '', null, 5]) {
      expect(parseClientFile(bad)).toBeNull();
    }
  });
});

describe('coach modal', () => {
  const html = (answers) => renderToStaticMarkup(React.createElement(IntakeAuditDetailModal,
    { submission: { id: 1, user: {}, answers: { answers } }, onClose: () => {} }));

  it('has an Arabic label for every stored code and shows the hidden fields', () => {
    const codes = {
      gender: 'female',
      dangerous_symptoms: ['CHEST_PAIN', 'FAINTING', 'SHORTNESS_OF_BREATH', 'PALPITATIONS', 'NONE'],
      medical_conditions: {
        selected: ['bariatric_surgery', 'diabetes', 'insulin_resistance', 'thyroid', 'gi_tract', 'hypertension', 'heart_condition',
          'favism_g6pd', 'hepatic', 'renal', 'gout', 'asthma', 'high_cholesterol', 'osteoporosis', 'epilepsy', 'depression_anxiety', 'arthritis', 'celiac'],
        heart: { doctor_clearance: 'NO', recent_events: ['heart_attack', 'stent_catheter', 'open_heart_surgery', 'heart_failure', 'arrhythmia_pacemaker', 'chest_pain_on_effort'] },
      },
      injuries_map: { selected_areas: ['knee', 'spine_back', 'shoulder', 'core', 'elbow', 'wrist', 'ankle', 'elbow_wrist', 'other_joints'] },
      current_meds_supplements_list: ['beta_blocker', 'pre_workout'],
      strict_allergies: ['milk_allergy', 'lactose_intolerance'],
      meal_structure: { intermittent_fasting: 'ramadan' },
      training_logistics: { sports_name: 'football_padel' },
      smoking_status: 'ex-smoker',
      dietary_preference: 'vegetarian',
    };
    const out = html(codes);
    const all = [codes.gender, ...codes.dangerous_symptoms, ...codes.medical_conditions.selected, codes.medical_conditions.heart.doctor_clearance,
      ...codes.medical_conditions.heart.recent_events, ...codes.injuries_map.selected_areas, ...codes.current_meds_supplements_list,
      ...codes.strict_allergies, 'ramadan', 'football_padel', 'ex-smoker', 'vegetarian'];
    const text = out.replace(/<[^>]*>/g, ' ');
    // PDPL and G6PD are part of the Arabic labels themselves, not stored codes.
    for (const code of all) expect(new RegExp(`(^|[\\s>،])${code}($|[\\s<،])`).test(text), code).toBe(false);
  });

  it('shows guardian, pain, free text and old removed fields; refuses an unsafe attachment', () => {
    const out = html({
      age: '16', guardian: { name: 'ولي', phone: '01000000009', consent: true },
      medical_conditions: { other_condition_text: 'ربو شديد' },
      injuries_map: { pain_level: 7, numbness: true, weakness: false, injury_nature: 'acute' },
      cigarettes_per_day: '12', intake_fatigue_baseline: 0, beverage_sugar_intake: '2_tsp',
      media_uploads: { front_url: 'javascript:alert(1)', medical_reports_urls: ['data:application/pdf;base64,QUJD'] },
    });
    for (const expected of ['01000000009', 'ربو شديد', 'سجائر في اليوم', 'تقييم التعافي', 'ملعقتين', 'Acute', 'تقرير 1', 'صيغة ملف غير مسموح']) {
      expect(out).toContain(expected);
    }
    expect(out).not.toContain('javascript:');
    expect(out).not.toContain('href=');
  });
});

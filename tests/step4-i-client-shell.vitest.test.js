// @vitest-environment jsdom
// Step 4, group I: intake form, client app shell and the new-client window.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { MemoryRouter, Routes, Route, useLocation } from '../frontend/node_modules/react-router-dom/dist/index.js';
import FullIntakeForm from '../frontend/src/pages/FullIntakeForm.jsx';
import ClientInteractiveApp from '../frontend/src/pages/ClientInteractiveApp.jsx';
import ClientLogin from '../frontend/src/pages/ClientLogin.jsx';
import WeeklyCheckinForm from '../frontend/src/pages/WeeklyCheckinForm.jsx';
import PublicPricingJoin from '../frontend/src/pages/PublicPricingJoin.jsx';
import NewClientQuickModal from '../frontend/src/components/modals/NewClientQuickModal.jsx';
import { SubscriptionLockScreen } from '../frontend/src/pages/ClientInteractiveApp/components/SubscriptionNotices.jsx';
import { logoutClient } from '../frontend/src/pages/ClientInteractiveApp/utils/clientSession.js';
import { EMPTY_MASTER_INTAKE } from '../frontend/src/pages/FullIntakeForm.template.js';
import { buildHealthDataConsent } from '../frontend/src/config/healthDataConsent.js';
import { prepareAttachment, dataUrlBytes } from '../frontend/src/utils/imageOptimizer.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const h = React.createElement;
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

let container; let root; let routes; let calls;
beforeEach(() => {
  calls = [];
  routes = {};
  localStorage.clear();
  sessionStorage.clear();
  window.HTMLElement.prototype.scrollIntoView = () => {};
  globalThis.fetch = vi.fn(async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
    const key = Object.keys(routes).find((k) => String(url).includes(k));
    if (!key) return json({}, 404);
    return typeof routes[key] === 'function' ? routes[key](url, opts) : routes[key];
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
});

const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
function Where() {
  const location = useLocation();
  return h('output', { 'data-testid': 'where' }, `${location.pathname}|${location.state?.from?.pathname || ''}|${location.state?.hasPassword === true}`);
}
const render = async (el, at = '/') => {
  await act(async () => {
    root.render(h(MemoryRouter, { initialEntries: [at] }, h(Routes, null, h(Route, { path: '*', element: h(React.Fragment, null, el, h(Where)) }))));
  });
  await wait();
};
const buttons = () => [...container.querySelectorAll('button')];
const button = (text) => buttons().find((b) => b.textContent.trim().includes(text));
const press = async (el) => act(async () => { el.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
const type = async (input, value) => act(async () => {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
});
const pick = async (input, files) => {
  Object.defineProperty(input, 'files', { configurable: true, value: files });
  await act(async () => { input.dispatchEvent(new window.Event('change', { bubbles: true })); });
  await wait(50);
};

const AT = '/intake/form?code=1007&phone=01000000007';
const DRAFT_KEY = 'z_intake_1007_01000000007';
const consented = (extra = {}) => ({ ...EMPTY_MASTER_INTAKE, health_data_consent: buildHealthDataConsent(), form_version: 2, ...extra });
const draft = (answers, extra = {}) => json({ isSubmitted: false, submission: { status: 'IN_PROGRESS', answers, ...extra } });
const heightInput = () => container.querySelector('[data-field="height_cm"] input');

describe('intake draft on the device (T1-13, T4-04)', () => {
  it('writes nothing before the consent', async () => {
    routes['client-draft'] = json({ submission: null });
    await render(h(FullIntakeForm), AT);
    await type(heightInput(), '175');
    await wait(1350);
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(calls.some((c) => c.url.includes('save-draft'))).toBe(false);
  });

  it('removes leftovers once the form is submitted, and at sign-out', async () => {
    localStorage.setItem(DRAFT_KEY, '{"age":"30"}');
    routes['client-draft'] = json({ isSubmitted: true, submission: { status: 'PENDING_COACH_REVIEW', updatedAt: '2026-12-30T15:32:00Z', createdAt: '2026-12-30T15:29:00Z' } });
    await render(h(FullIntakeForm), AT);
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(container.textContent).toContain('٣٢'); // the submit time, not the draft's start
    expect(button('الدخول إلى تطبيقي')).toBeTruthy();

    localStorage.setItem(DRAFT_KEY, '{}');
    localStorage.setItem('z_intake_draft_1007_01000000007', '{}');
    await logoutClient({ redirect: () => {} });
    expect(Object.keys(localStorage).filter((k) => k.startsWith('z_intake_'))).toEqual([]);
  });
});

describe('intake form checks', () => {
  it('asks the client to sign in when the server says so (contract 2)', async () => {
    routes['client-draft'] = json({ user: null, submission: null, login_required: true });
    await render(h(FullIntakeForm), AT);
    expect(container.querySelector('input')).toBeNull();
    await press(button('تسجيل الدخول'));
    expect(container.querySelector('[data-testid="where"]').textContent).toBe('/intake|/intake/form|true');
  });

  it('sends an account with a password straight to the password step', async () => {
    await act(async () => {
      root.render(h(MemoryRouter, { initialEntries: [{ pathname: '/intake', state: { from: { pathname: '/intake/form', search: '?code=1007&phone=01000000007' }, hasPassword: true } }] }, h(ClientLogin)));
    });
    await act(async () => { container.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); });
    expect(container.querySelector('input[autocomplete="current-password"]')).toBeTruthy();
    expect(container.querySelector('input[autocomplete="current-password"]').style.padding).toBe('0px 40px');
  });

  it('stops "next" on an out-of-range height and names the range (T1-02)', async () => {
    routes['client-draft'] = draft(consented());
    await render(h(FullIntakeForm), AT);
    await type(heightInput(), '17');
    await press(button('التالي'));
    expect(heightInput()).toBeTruthy();
    expect(container.textContent).toContain('الطول لازم يكون من 120 إلى 250');
  });

  it('says why "next" does nothing without the consent (T1-10)', async () => {
    routes['client-draft'] = json({ submission: null });
    await render(h(FullIntakeForm), AT);
    await press(button('التالي'));
    expect(container.textContent).toContain('وافق على معالجة البيانات الصحية الأول');
  });

  it('shows the server reason when a save is refused, not a connection message', async () => {
    routes['client-draft'] = draft(consented());
    routes['save-draft'] = json({ code: 'INVALID_ATTACHMENT', error: 'ملف غير مقبول' }, 400);
    await render(h(FullIntakeForm), AT);
    await wait(1350);
    expect(container.textContent).toContain('ملف غير مقبول');
    expect(container.textContent).not.toContain('اتصالك بالإنترنت');
  });

  it('opens a saved draft on the step it reached (T1-11)', async () => {
    routes['client-draft'] = draft(consented(), { progress_percent: 75 });
    await render(h(FullIntakeForm), AT);
    expect(heightInput()).toBeNull();
    expect(container.textContent).toContain('3. ');
  });

  it('refuses a wrong file type, lists the accepted one and removes it (T1-03, T1-04)', async () => {
    routes['client-draft'] = draft(consented(), { progress_percent: 50 });
    await render(h(FullIntakeForm), AT);
    const input = () => container.querySelector('input[type="file"][multiple]');
    await pick(input(), [new window.File(['abc'], 'notes.txt', { type: 'text/plain' })]);
    expect(container.textContent).toContain('notes.txt');
    expect(container.querySelector('[data-testid="attached-reports"]')).toBeNull();
    await pick(input(), [new window.File(['%PDF-1.4 x'], 'lab.pdf', { type: 'application/pdf' })]);
    const list = container.querySelector('[data-testid="attached-reports"]');
    expect(list.textContent).toContain('PDF');
    await press(list.querySelector('button'));
    expect(container.querySelector('[data-testid="attached-reports"]')).toBeNull();
  });

  it('refuses a file over 10 MB', async () => {
    const big = new window.File(['x'], 'scan.pdf', { type: 'application/pdf' });
    Object.defineProperty(big, 'size', { value: 40 * 1024 * 1024 });
    expect((await prepareAttachment(big)).error).toContain('10 ميجابايت');
    expect(dataUrlBytes('data:application/pdf;base64,QUJDRA==')).toBe(4);
  });

  it('offers body weight only and body weight with bands as two choices', async () => {
    routes['client-draft'] = draft(consented(), { progress_percent: 99 });
    await render(h(FullIntakeForm), AT);
    expect(container.textContent).toContain('وزن الجسم + أحبال مقاومة');
    expect(container.textContent).toContain('بدون أي أدوات أو أوزان');
  });
});

describe('client app shell', () => {
  const open = async (intakeStatus, approval) => {
    localStorage.setItem('kz_client_code', '1007');
    localStorage.setItem('token', 't');
    routes['auth/profile'] = json({ user: { role: 'CLIENT', intake_status: intakeStatus } });
    routes['programs/active'] = json(approval === 'APPROVED'
      ? { has_program: true, user: { full_name: 'عميل تجريبي', plan_approval_status: 'APPROVED' } }
      : { has_program: false, plan_approval_status: approval, user: { full_name: 'عميل تجريبي', plan_approval_status: approval } });
    await render(h(ClientInteractiveApp), '/client/today');
    await wait(50);
  };

  it('asks an unfinished client to complete the form and lets them sign out (T1-01, T1-07)', async () => {
    await open('NOT_SUBMITTED', 'PENDING_COACH_REVIEW');
    expect(button('استكمل الاستمارة')).toBeTruthy();
    expect(container.textContent).not.toContain('قيد المراجعة');
    expect(button('تسجيل الخروج')).toBeTruthy();
  });

  it('keeps "under review" for a submitted form', async () => {
    await open('SUBMITTED', 'PENDING_COACH_REVIEW');
    expect(container.textContent).toContain('خطة التغذية قيد المراجعة');
  });

  it('shows the reopen request above a plan that stays visible (T4-03)', async () => {
    await open('REOPENED', 'APPROVED');
    expect(container.querySelector('[data-testid="intake-reopened"]')).toBeTruthy();
    expect(container.textContent).not.toContain('قيد المراجعة');
    await press(button('تحديث الاستمارة'));
    expect(container.querySelector('[data-testid="where"]').textContent).toContain('/intake/form');
  });
});

const PACKAGES = [
  { id: 'MAX_4M', tier: 'MAX', name_ar: 'باقة MAX', total_days: 120, duration_months: 4, free_months: 0, price_egp: 6000, active: true },
  { id: 'MAX_1M', tier: 'MAX', name_ar: 'باقة MAX', total_days: 30, duration_months: 1, free_months: 0, price_egp: 2000, active: true },
];
const settings = () => json({ coachName: 'مدرب تجريبي', whatsappNumber: '201000000000', packages: PACKAGES });

describe('subscription screens', () => {
  it('tells the packages apart on the lock screen (T4-02)', async () => {
    routes['public/settings'] = settings();
    await render(h(SubscriptionLockScreen, { subscription: { status: 'EXPIRED' } }));
    const list = container.querySelector('[data-testid="lock-packages"]').textContent;
    expect(list).toContain('120 يوماً');
    expect(list).toContain('30 يوماً');
  });

  it('shows the lock screen instead of the check-in form when expired (T4-07)', async () => {
    localStorage.setItem('kz_client_code', '1007');
    routes['auth/profile'] = json({ user: { role: 'CLIENT' }, subscription: { status: 'EXPIRED' } });
    routes['public/settings'] = settings();
    await render(h(WeeklyCheckinForm), '/check-in');
    expect(container.textContent).toContain('انتهى اشتراكك');
    expect(container.textContent).not.toContain('استمارة التقييم الأسبوعي');
  });

  it('uses the coach name from the settings on the join page (T4-15)', async () => {
    routes['public/settings'] = settings();
    await render(h(PublicPricingJoin), '/join');
    expect(container.textContent).toContain('كابتن مدرب تجريبي');
    expect(container.querySelector('a').getAttribute('href')).toContain('wa.me/201000000000');
  });
});

describe('new client window', () => {
  const openModal = async () => {
    routes['public/settings'] = settings();
    await render(h(NewClientQuickModal, { isOpen: true, onClose: () => {} }));
    await type(container.querySelector('input[type="tel"]'), '01000000007');
  };
  const create = async () => {
    await act(async () => { container.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); });
    await wait();
  };
  const channel = () => [...container.querySelectorAll('[role="button"]')].find((el) => el.textContent.trim() === 'فيزا');

  it('needs a payment channel to be chosen (T1-15)', async () => {
    await openModal();
    await create();
    expect(container.textContent).toContain('اختر قناة الدفع');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('reports a registered phone instead of a new account (T1-06)', async () => {
    routes['api/v1/clients'] = json({ code: 'PHONE_ALREADY_REGISTERED', error: 'مسجل', existing: { client_code: '1004', full_name: 'عميل أ' } }, 409);
    await openModal();
    await press(channel());
    await create();
    expect(container.textContent).toContain('#1004');
    expect(container.textContent).not.toContain('تم إنشاء حساب المشترك');
  });
});

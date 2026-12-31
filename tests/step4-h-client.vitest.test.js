// @vitest-environment jsdom
// Step 4, group H: unsaved intake edits, Arabic decimals, inputs with an icon and today's ticks.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { MemoryRouter } from '../frontend/node_modules/react-router-dom/dist/index.js';
import FullIntakeForm from '../frontend/src/pages/FullIntakeForm.jsx';
import ClientLogin from '../frontend/src/pages/ClientLogin.jsx';
import { useClientInteractiveData } from '../frontend/src/pages/ClientInteractiveApp/hooks/useClientInteractiveData.js';
import { logoutClient } from '../frontend/src/pages/ClientInteractiveApp/utils/clientSession.js';
import { EMPTY_MASTER_INTAKE } from '../frontend/src/pages/FullIntakeForm.template.js';
import { buildHealthDataConsent } from '../frontend/src/config/healthDataConsent.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const h = React.createElement;
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

let container; let root; let routes; let calls;
beforeEach(() => {
  calls = []; routes = {};
  localStorage.clear(); sessionStorage.clear();
  window.HTMLElement.prototype.scrollIntoView = () => {};
  globalThis.fetch = vi.fn(async (url, opts = {}) => {
    calls.push({ url: String(url), body: opts.body ? JSON.parse(opts.body) : null });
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
const render = async (el, at = '/') => {
  await act(async () => { root.render(h(MemoryRouter, { initialEntries: [at] }, el)); });
  await wait();
};
const type = async (input, value) => act(async () => {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
});

const AT = '/intake/form?code=1007&phone=01000000007';
const weight = () => container.querySelector('[data-field="weight_kg"] input');
const answers = (extra) => ({ ...EMPTY_MASTER_INTAKE, health_data_consent: buildHealthDataConsent(), form_version: 2, ...extra });
const serverDraft = (extra, updatedAt) => () => json({ isSubmitted: false, submission: { status: 'IN_PROGRESS', answers: answers(extra), updatedAt } });
const reopen = async () => {
  await act(async () => { root.unmount(); });
  root = createRoot(container);
  await render(h(FullIntakeForm), AT);
};
const minutes = (n) => new Date(Date.now() + n * 60000).toISOString();

describe('intake edits made after the session was lost', () => {
  const loseSession = async () => {
    routes['client-draft'] = serverDraft({ weight_kg: '82.5' }, minutes(-10));
    routes['save-draft'] = json({ error: 'login', code: 'LOGIN_REQUIRED' }, 401);
    await render(h(FullIntakeForm), AT);
    await type(weight(), '91');
    await wait(1350);
  };

  it('are kept after signing in again, and sent to the server', async () => {
    await loseSession();
    routes['save-draft'] = json({ client_code: '1007' });
    calls = [];
    await reopen();
    expect(weight().value).toBe('91');
    await wait(1350);
    expect(calls.find((c) => c.url.includes('save-draft')).body.answers.weight_kg).toBe('91');
    expect(localStorage.getItem('z_intake_sync_1007_01000000007')).toBeNull();
  });

  it('give way to a server draft saved later', async () => {
    await loseSession();
    routes['client-draft'] = serverDraft({ weight_kg: '77' }, minutes(10));
    await reopen();
    expect(weight().value).toBe('77');
  });

  it('are not shown without this client\'s session, and are wiped at sign-out', async () => {
    await loseSession();
    routes['client-draft'] = json({ submission: null, login_required: true });
    await reopen();
    expect(container.querySelector('input')).toBeNull();
    await logoutClient({ redirect: () => {} });
    expect(Object.keys(localStorage).filter((k) => k.startsWith('z_intake_'))).toEqual([]);
  });
});

describe('Arabic decimals', () => {
  it.each([['٨٢٫٥', '82.5'], ['82،5', '82.5'], ['۸۲,۵', '82.5']])('intake weight %s', async (typed, value) => {
    routes['client-draft'] = serverDraft({}, minutes(-1));
    await render(h(FullIntakeForm), AT);
    await type(weight(), typed);
    expect(weight().value).toBe(value);
  });

  it('the weekly check-in uses the same reader', () => {
    const source = fs.readFileSync('frontend/src/pages/WeeklyCheckinForm.jsx', 'utf8');
    expect(source).toContain("cleanDecimal as cleanArabicNumStr } from './ClientInteractiveApp/utils/numberInput.js'");
    expect(source).not.toContain('function cleanArabicNumStr');
  });
});

describe('inputs with an icon', () => {
  it('are marked, and the style sheet gives them room over the shared rule', async () => {
    await render(h(ClientLogin));
    expect(container.querySelector('input[type="tel"]').className).toContain('has-input-icon');
    const css = fs.readFileSync('frontend/src/styles/app.css', 'utf8');
    expect(css).toMatch(/input\.has-input-icon:not\(#_\) \{ padding-right: 40px !important;/);
  });
});

describe('a coach save in the middle of the day', () => {
  it('keeps what was eaten today on the new plan', async () => {
    localStorage.setItem('kz_client_code', '1001');
    let version = 1;
    let app;
    const Probe = () => { app = useClientInteractiveData(); return null; };
    routes['programs/active'] = () => json({
      has_program: true, program_id: 6, version, plan_approval_status: 'APPROVED',
      user: { full_name: 'متدرب', plan_approval_status: 'APPROVED' },
      master_program: {
        client_profile: { training_environment: 'commercial_gym', injuries: [] },
        training_program: { rest_days: [], weeks: [{ week_number: 1, sessions: [] }] },
        nutrition: { meals: ['فطور', 'غداء'].map((title) => ({ title, items: [{ code: 'WHITE_RICE', name: `أرز ${version}`, cal: 100 }] })) },
      },
    });
    await render(h(Probe));
    await wait();
    await act(async () => { app.handleToggleMealCompleted('m1'); });
    version = 2;
    await act(async () => { root.unmount(); });
    root = createRoot(container);
    await render(h(Probe));
    await wait();
    expect(app.meals[0].items[0].name).toBe('أرز 2');
    expect(app.meals.map((m) => m.completed)).toEqual([true, false]);
  });
});

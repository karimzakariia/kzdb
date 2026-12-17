// @vitest-environment jsdom
// Batch 37 item 1 (client UI): logging in with a temporary password must
// land on a forced change step (no session stored), and completing it
// stores the normal session. There is no optional change screen.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { MemoryRouter } from '../frontend/node_modules/react-router-dom/dist/index.js';
import ClientLogin from '../frontend/src/pages/ClientLogin.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container; let root; let fetchCalls; let loginSuccess;

const setInput = async (input, value) => {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
};
const submitForm = async () => {
  const form = container.querySelector('form');
  await act(async () => {
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  });
};

beforeEach(async () => {
  fetchCalls = [];
  loginSuccess = vi.fn();
  window.localStorage.clear();
  window.sessionStorage.clear();
  globalThis.fetch = vi.fn(async (url, opts = {}) => {
    fetchCalls.push({ url: String(url), opts });
    if (String(url).includes('/auth/csrf-token')) {
      return { ok: true, status: 200, json: async () => ({ csrf_token: 'csrf-dummy' }) };
    }
    if (String(url).includes('/auth/login-fast')) {
      const body = JSON.parse(opts.body || '{}');
      if (!body.password) {
        return { ok: false, status: 401, json: async () => ({ error: 'generic' }) };
      }
      return { ok: false, status: 403, json: async () => ({ code: 'MUST_CHANGE_PASSWORD', error: 'must change' }) };
    }
    if (String(url).includes('/auth/complete-temp-password-change')) {
      return { ok: true, status: 200, json: async () => ({ token: 'session-token-dummy', user: { full_name: 'عميل تجريبي', role: 'CLIENT' } }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(MemoryRouter, null,
      React.createElement(ClientLogin, { onLoginSuccess: loginSuccess })));
  });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  vi.restoreAllMocks();
});

describe('batch37 item1 forced change', () => {
  it('temporary login forces a new password before any session is stored', async () => {
    const inputs = container.querySelectorAll('input');
    await setInput(inputs[0], '01000004321');
    await setInput(inputs[1], '4321');
    await submitForm();
    const pwInputs = container.querySelectorAll('input[type="password"]');
    expect(pwInputs.length).toBe(1);
    await setInput(pwInputs[0], 'TempDummy1234567');
    await submitForm();
    // Forced step: two new-password fields, and still no session anywhere.
    const forcedInputs = container.querySelectorAll('input[type="password"]');
    expect(forcedInputs.length).toBe(2);
    expect(window.localStorage.getItem('token')).toBeNull();
    expect(window.localStorage.getItem('kz_client_token')).toBeNull();
    expect(loginSuccess).not.toHaveBeenCalled();
    await setInput(forcedInputs[0], 'BrandNewDummy-37');
    await setInput(forcedInputs[1], 'BrandNewDummy-37');
    await submitForm();
    const completeCall = fetchCalls.find((c) => c.url.includes('/auth/complete-temp-password-change'));
    expect(completeCall).toBeTruthy();
    const body = JSON.parse(completeCall.opts.body);
    expect(body.temporary_password).toBe('TempDummy1234567');
    expect(body.new_password).toBe('BrandNewDummy-37');
    expect(window.localStorage.getItem('kz_client_token')).toBe('session-token-dummy');
    expect(loginSuccess).toHaveBeenCalled();
  });
});

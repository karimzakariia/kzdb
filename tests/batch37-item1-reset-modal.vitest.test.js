// @vitest-environment jsdom
// Batch 37 item 1 (coach UI): the reset modal must confirm by typing the
// client code, show the server-generated temporary exactly once with a
// copy action, and never write it to browser storage.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import ResetClientPasswordModal from '../frontend/src/components/customers/ResetClientPasswordModal.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const CLIENT = { id: 77, client_code: '4321', full_name: 'عميل تجريبي', phone_number: '01000004321' };
const TEMP = 'AbCdEfGhJkMnPqRs';

let container; let root; let fetchCalls;

const setInput = async (input, value) => {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
};
const clickByText = async (text) => {
  const btn = [...container.querySelectorAll('button')].find((b) => b.textContent.includes(text));
  expect(btn, `button containing ${text}`).toBeTruthy();
  await act(async () => { btn.click(); });
};

beforeEach(async () => {
  fetchCalls = [];
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.localStorage.setItem('token', 'coach-token-dummy');
  globalThis.fetch = vi.fn(async (url, opts = {}) => {
    fetchCalls.push({ url: String(url), opts });
    if (String(url).includes('/auth/csrf-token')) {
      return { ok: true, status: 200, json: async () => ({ csrf_token: 'csrf-dummy' }) };
    }
    if (String(url).includes('/auth/reset-client-password')) {
      return { ok: true, status: 200, json: async () => ({ success: true, temporary_password: TEMP, expires_at: new Date(Date.now() + 48 * 3600000).toISOString() }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(ResetClientPasswordModal, { client: CLIENT, onClose: () => {} }));
  });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  vi.restoreAllMocks();
});

describe('batch37 item1 reset modal', () => {
  it('requires typing the client code, then shows the temporary once without storing it', async () => {
    expect(container.textContent).toContain('4321');
    const input = container.querySelector('input');
    expect(input).toBeTruthy();
    await setInput(input, '9999');
    const confirmBtn = [...container.querySelectorAll('button')].find((b) => b.textContent.includes('تصفير'));
    expect(confirmBtn.disabled).toBe(true);
    await setInput(input, '4321');
    expect(confirmBtn.disabled).toBe(false);
    await clickByText('تصفير');
    const resetCall = fetchCalls.find((c) => c.url.includes('/auth/reset-client-password'));
    expect(resetCall).toBeTruthy();
    const body = JSON.parse(resetCall.opts.body);
    expect(body.confirmation_client_code).toBe('4321');
    expect(body.new_password).toBeUndefined();
    expect(container.textContent).toContain(TEMP);
    expect(container.textContent).toContain('48');
    expect(window.localStorage.getItem('temporary_password')).toBeNull();
    expect(JSON.stringify({ ...window.localStorage })).not.toContain(TEMP);
    expect(JSON.stringify({ ...window.sessionStorage })).not.toContain(TEMP);
  });
});

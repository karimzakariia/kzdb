// @vitest-environment jsdom
// Step 3: the coach screens read the saved packages, and a renewal the server refused is not
// reported as done.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import FlexibleRenewalModal from '../frontend/src/components/modals/FlexibleRenewalModal.jsx';
import { syncCoachConfigFromServer, getStoredCoachConfig } from '../frontend/src/utils/themeAndCoachConfig.js';
import { getClientTier } from '../frontend/src/utils/tierBadgeHelper.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PACKAGES = [
  { id: 'ELITE_3_PLUS_1', tier: 'ELITE', duration_months: 3, free_months: 1, total_days: 120, price_egp: 3100, renewal_price_egp: 4700, checkin_interval_days: 14, active: true, order: 1 },
  { id: 'ELITE_2M', tier: 'ELITE', duration_months: 2, free_months: 0, total_days: 60, price_egp: 2900, renewal_price_egp: null, checkin_interval_days: 14, active: true, order: 2 },
];
const json = (status, body) => Promise.resolve({ ok: status < 300, status, json: async () => body });
const client = { id: 7, client_code: '1007', phone_number: '01055550007', full_name: 'عميل', subscription_package: 'ELITE_3_PLUS_1', days_remaining: 5 };

let container, root, calls, renewal;

beforeEach(() => {
  calls = [];
  renewal = () => json(200, {});
  localStorage.clear();
  window.fetch = global.fetch = vi.fn((url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).includes('/public/settings')) return json(200, { success: true, coachName: 'الكوتش', instapayAddress: '', packages: PACKAGES });
    return renewal();
  });
  window.open = vi.fn();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const button = (text) => [...container.querySelectorAll('button')].find((b) => b.textContent.includes(text));
const click = async (el) => { await act(async () => { el.click(); }); };

async function openModal(props = {}) {
  await act(async () => {
    root.render(React.createElement(FlexibleRenewalModal, { isOpen: true, client, onClose: vi.fn(), onSuccess: vi.fn(), ...props }));
  });
}
const amount = () => container.querySelector('input[aria-label="المبلغ المسدد"]').value;

describe('renewal modal', () => {
  it('offers the saved packages at their renewal price', async () => {
    await openModal();
    expect(amount()).toBe('4700');
    await click(button('شهرين'));
    expect(amount()).toBe('2900');
    expect(container.querySelector('input[type="checkbox"]').checked).toBe(false);
  });

  it('shows the server error and opens no WhatsApp when the save fails', async () => {
    const onClose = vi.fn();
    const onSuccess = vi.fn();
    renewal = () => json(410, { error: 'تم مسح هذا الحساب' });
    await openModal({ onClose, onSuccess });
    const send = [...container.querySelectorAll('button')].find((b) => b.textContent.includes('واتساب') || b.textContent.includes('WhatsApp'));
    await click(send);
    expect(container.querySelector('[role="alert"]').textContent).toContain('تم مسح هذا الحساب');
    expect(window.open).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('sends the chosen package code and lets the server compute the end date', async () => {
    const onSuccess = vi.fn();
    const end = new Date(Date.now() + 125 * 86400000).toISOString();
    renewal = () => json(200, { user: { subscription_package: 'ELITE_3_PLUS_1', subscription_end_date: end } });
    await openModal({ onSuccess });
    const send = [...container.querySelectorAll('button')].find((b) => b.textContent.includes('واتساب') || b.textContent.includes('WhatsApp'));
    await click(send);
    const sent = JSON.parse(calls.find((c) => c.url.includes('/subscriptions/renew/')).options.body);
    expect(sent).toMatchObject({ package_code: 'ELITE_3_PLUS_1', duration_days: 120, amount_paid_egp: 4700, start_mode: 'AFTER_REMAINING', reopen_intake: false });
    expect(sent.new_end_date).toBeUndefined();
    expect(window.open).toHaveBeenCalledTimes(1);
    expect(onSuccess.mock.calls[0][0]).toMatchObject({ days_remaining: 125 });
  });
});

describe('settings and tier', () => {
  it('a visitor reads the public settings, never the admin route, and no placeholder account', async () => {
    localStorage.setItem('z_coach_system_config', JSON.stringify({ instapayAddress: 'karim@instapay', bankDetails: '1000XXXXXXXX' }));
    expect(getStoredCoachConfig()).toMatchObject({ instapayAddress: '', bankDetails: '' });
    const merged = await syncCoachConfigFromServer();
    expect(calls.map((c) => c.url)).toEqual([expect.stringContaining('/api/v1/public/settings')]);
    expect(merged.coachName).toBe('الكوتش');
    expect(merged.packages).toBeUndefined();
  });

  it('ELITE_YEARLY is ELITE, MAX_YEARLY is MAX', () => {
    expect(getClientTier({ subscription_package: 'ELITE_YEARLY' })).toBe('ELITE');
    expect(getClientTier('MAX_YEARLY')).toBe('MAX');
  });
});

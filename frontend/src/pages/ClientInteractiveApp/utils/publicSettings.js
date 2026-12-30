/**
 * Coach contact, payment details and live packages from the public settings
 * endpoint. Nothing here has a built-in number or price: a missing value stays
 * empty and the screen hides it.
 */
import { useEffect, useState } from 'react';
import { API_BASE } from '../../../config/api.js';
import { formatWhatsAppPhone } from '../../../utils/whatsappRemindersEngine.js';

const PLACEHOLDER_PAYMENT = /X{4,}|karim@instapay/i;
const text = (v) => (typeof v === 'string' && v.trim() && !PLACEHOLDER_PAYMENT.test(v) ? v.trim() : '');

export function normalizePublicSettings(data) {
  const s = data?.settings || data || {};
  const packages = Array.isArray(data?.packages) ? data.packages : (Array.isArray(s.packages) ? s.packages : []);
  return {
    coachName: s.coachName || '',
    coachTitle: s.coachTitle || '',
    brandTitle: s.brandTitle || '',
    whatsappNumber: String(s.whatsappNumber || '').trim(),
    instapayAddress: text(s.instapayAddress),
    bankDetails: text(s.bankDetails),
    paymentText: text(s.paymentText || s.paymentInstructions || s.payment_text),
    packages: packages
      .filter((p) => p && p.active !== false)
      .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0)),
  };
}

export function whatsappLink(number, message = '') {
  if (!number) return '';
  return `https://wa.me/${formatWhatsAppPhone(number)}${message ? `?text=${encodeURIComponent(message)}` : ''}`;
}

/** null while loading; { error: true, packages: [] } when it cannot be read. */
export function usePublicSettings() {
  const [settings, setSettings] = useState(null);
  useEffect(() => {
    let cancelled = false;
    Promise.resolve(fetch(`${API_BASE}/api/v1/public/settings`, { cache: 'no-store' }))
      .then(async (res) => {
        if (!res.ok) throw new Error('settings unavailable');
        return res.json();
      })
      .then((data) => { if (!cancelled) setSettings(normalizePublicSettings(data)); })
      .catch(() => { if (!cancelled) setSettings({ ...normalizePublicSettings({}), error: true }); });
    return () => { cancelled = true; };
  }, []);
  return settings;
}

/**
 * The signed-in client's subscription as the server sees it: the profile's
 * `subscription` block, plus any 403 SUBSCRIPTION_* answer from a plan
 * request. A lock is remembered so it still shows with no network.
 */
import { useCallback, useEffect, useState } from 'react';
import { API_BASE } from '../../../config/api.js';
import { clearCachedPlan, clearApiCache } from '../utils/clientSession.js';
import { cleanClientCode } from '../utils/clientIdentity.js';

const LOCK_KEY = 'kz_subscription_lock';
const LOCKING = ['EXPIRED', 'FROZEN'];

const currentCode = () => cleanClientCode(localStorage.getItem('kz_client_code') || sessionStorage.getItem('z_client_code'));

function readLock() {
  try {
    const saved = JSON.parse(localStorage.getItem(LOCK_KEY) || 'null');
    return saved && saved.code === currentCode() ? saved.subscription : null;
  } catch {
    return null;
  }
}

/** The subscription carried by a 403 SUBSCRIPTION_* body, or null. */
export function subscriptionFromRefusal(body) {
  const code = String(body?.code || '');
  if (code !== 'SUBSCRIPTION_EXPIRED' && code !== 'SUBSCRIPTION_FROZEN') return null;
  return { ...(body.subscription || {}), status: code === 'SUBSCRIPTION_FROZEN' ? 'FROZEN' : 'EXPIRED' };
}

export function useClientSubscription() {
  const [subscription, setSubscription] = useState(readLock);

  const apply = useCallback((next) => {
    if (!next?.status) return;
    setSubscription((prev) => ({ ...(prev || {}), ...next }));
    if (LOCKING.includes(next.status)) {
      try {
        localStorage.setItem(LOCK_KEY, JSON.stringify({ code: currentCode(), subscription: next }));
      } catch {
        // Storage blocked: the lock still shows for this visit.
      }
      clearCachedPlan();
      clearApiCache();
    } else {
      localStorage.removeItem(LOCK_KEY);
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/v1/auth/profile`, { cache: 'no-store' });
      if (!res?.ok) {
        const refused = subscriptionFromRefusal(await res?.json?.().catch(() => null));
        if (refused) apply(refused);
        return;
      }
      const data = await res.json();
      // A coach session previewing a client has no client subscription of its own.
      if (data?.user?.role && data.user.role !== 'CLIENT') return;
      apply(data?.subscription || data?.user?.subscription);
    } catch {
      // Offline: keep what we already know.
    }
  }, [apply]);

  const reportRefusal = useCallback((body) => {
    const refused = subscriptionFromRefusal(body);
    if (refused) apply(refused);
    return Boolean(refused);
  }, [apply]);

  useEffect(() => {
    refresh();
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    const timer = setInterval(refresh, 60000);
    return () => {
      window.removeEventListener('focus', onFocus);
      clearInterval(timer);
    };
  }, [refresh]);

  return {
    subscription,
    isLocked: LOCKING.includes(subscription?.status),
    reportRefusal,
    refreshSubscription: refresh,
  };
}

/**
 * Signing a client out and wiping what the app cached for them.
 */
import { API_BASE } from '../../../config/api.js';
import { clearCsrfToken } from '../../../utils/csrfToken.js';
import { restoreCoachSession } from '../../../utils/coachSession.js';
import { cleanClientCode, isCoachPreview } from './clientIdentity.js';
import { flushQueue, keepOnlyUnsent } from './clientOfflineQueue.js';

export const API_CACHE_PREFIX = 'z-coaching-api';

const PLAN_KEY_PREFIXES = ['kz_cached_program_', 'kz_meals_', 'kz_workout_', 'kz_prog_ver_'];
const IDENTITY_KEYS = [
  'token', 'user', 'kz_client_token', 'kz_client_code', 'kz_client_phone', 'kz_client_name',
  'client_code', 'kz_daily_readiness', 'kz_last_weight',
];

function removeKeys(match) {
  try {
    Object.keys(localStorage).filter(match).forEach((key) => localStorage.removeItem(key));
  } catch {
    // Storage blocked: nothing cached to remove.
  }
}

/** The cached plan only (used when the subscription locks the app). */
export function clearCachedPlan() {
  removeKeys((key) => PLAN_KEY_PREFIXES.some((p) => key.startsWith(p)));
}

/** Intake drafts hold health answers and photos: none stays after a submit or a sign-out. */
export function clearIntakeDrafts() {
  removeKeys((key) => key.startsWith('z_intake_'));
}

/** The service worker's saved API answers. */
export async function clearApiCache() {
  try {
    if (typeof caches === 'undefined') return;
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith(API_CACHE_PREFIX)).map((k) => caches.delete(k)));
  } catch {
    // No cache storage in this browser.
  }
}

export function clearClientStorage() {
  clearCachedPlan();
  clearIntakeDrafts();
  removeKeys((key) => IDENTITY_KEYS.includes(key) || key.startsWith('kz_supps_taken_') || key === 'kz_subscription_lock');
  try {
    sessionStorage.removeItem('z_client_code');
    sessionStorage.removeItem('z_client_phone');
  } catch {
    // Ignore.
  }
  keepOnlyUnsent();
}

const withTimeout = (promise, ms) => Promise.race([promise, new Promise((resolve) => setTimeout(resolve, ms))]);

export async function logoutClient({ redirect = () => window.location.assign('/') } = {}) {
  // A coach previewing a client must not sign the real client out of their devices.
  if (!isCoachPreview()) {
    const code = cleanClientCode(localStorage.getItem('kz_client_code'));
    try {
      // Send what is waiting while this account's session still works.
      await withTimeout(flushQueue(code), 5000);
      // Revokes the session on the server, not only on this device.
      await withTimeout(fetch(`${API_BASE}/api/v1/auth/logout-all`, { method: 'POST' }), 8000);
    } catch {
      // Offline: the local sign-out still happens.
    }
  }
  const preview = isCoachPreview();
  clearClientStorage();
  // The preview shares the browser with the coach: give them their session back.
  if (preview) restoreCoachSession(localStorage);
  await clearApiCache();
  clearCsrfToken();
  redirect();
}

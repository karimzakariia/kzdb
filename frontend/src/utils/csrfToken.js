/**
 * B23-25: CSRF token helper.
 *
 * Fetches the token issued by GET /api/v1/auth/csrf-token and caches it
 * (in-memory + sessionStorage, so a page reload within the tab session
 * does not need a new fetch). The token is bound to the caller's IP on
 * the server, so it stays valid after login — no re-fetch is needed when
 * the session changes.
 *
 * The native fetch is captured at module load, BEFORE the global
 * interceptor in config/api.js replaces window.fetch: this module is
 * imported by api.js, so it is evaluated first, while window.fetch is
 * still the original. The token fetch therefore never re-enters the
 * interceptor (no recursion, no token attached to its own fetch).
 *
 * getCsrfToken() never throws: on any failure it returns null and the
 * caller sends the mutation without a token — the server then refuses
 * it with a CSRF 403 (Q4 hard-fail: the failure surfaces as the CSRF
 * error, never as a silent pass or a client-side retry loop).
 */

const STORAGE_KEY = 'kz_csrf_token';

let cachedToken = null;

const nativeFetch = (typeof window !== 'undefined' && typeof window.fetch === 'function')
  ? window.fetch.bind(window)
  : null;

function readStoredToken() {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    return sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeToken(token) {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(STORAGE_KEY, token);
  } catch {
    // Storage unavailable (private mode) — the in-memory cache still works.
  }
}

function clearStoredToken() {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore.
  }
}

/**
 * Return a CSRF token, fetching + caching it on first use.
 * @param {string} apiBase - the API base URL ('' in production, the dev
 * backend origin in development) — passed by the interceptor so this
 * module stays free of the config/api import cycle.
 * @returns {Promise<string|null>} the token, or null when it cannot be fetched.
 */
export async function getCsrfToken(apiBase = '') {
  if (cachedToken) return cachedToken;
  const stored = readStoredToken();
  if (stored) {
    cachedToken = stored;
    return stored;
  }
  const doFetch = nativeFetch
    || (typeof window !== 'undefined' && typeof window.fetch === 'function'
      ? window.fetch.bind(window)
      : null);
  if (!doFetch) return null;
  try {
    const res = await doFetch(`${apiBase}/api/v1/auth/csrf-token`, { method: 'GET' });
    if (!res || !res.ok) return null;
    const data = await res.json();
    const token = data && typeof data.csrf_token === 'string' ? data.csrf_token : null;
    if (token) {
      cachedToken = token;
      storeToken(token);
    }
    return token;
  } catch {
    return null;
  }
}

export function clearCsrfToken() {
  cachedToken = null;
  clearStoredToken();
}

/**
 * FIX-01: headers carrying the CSRF token for a state-changing fetch
 * that cannot rely on the global interceptor in config/api.js (the
 * login calls run before any session exists, and the login page must
 * work even if the interceptor is absent). Returns
 * { 'X-CSRF-Token': <token> } when a token can be fetched, otherwise
 * {} — the caller sends the request without a token and the server
 * refuses it with a CSRF 403 (Q4 hard-fail, same as the interceptor).
 * Never throws.
 * @param {string} apiBase - the API base URL, as for getCsrfToken.
 * @returns {Promise<Object>} the header object (possibly empty).
 */
export async function csrfHeaders(apiBase = '') {
  const token = await getCsrfToken(apiBase);
  return token ? { 'X-CSRF-Token': token } : {};
}

export function refreshCsrfToken(apiBase = '') {
  clearCsrfToken();
  return getCsrfToken(apiBase);
}

/**
 * Dynamic API Base URL configuration.
 * Adapts automatically between local development (Vite dev server) and production deployment on Hostinger.
 */
import { getCsrfToken } from '../utils/csrfToken.js';

const isDev = typeof window !== 'undefined' && (window.location.port === '5173' || window.location.port === '5174' || window.location.port === '3001');

export const API_BASE = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_API_URL) || (
  isDev ? `http://${window.location.hostname}:3000` : ''
);

// Tokens travel only to the page's own origin, or to API_BASE's when set.
const isOwnBackend = (resource) => {
  try {
    const raw = (typeof Request !== 'undefined' && resource instanceof Request) ? resource.url : String(resource);
    const base = window.location.href || window.location.origin;
    const own = [window.location.origin || new URL(base).origin];
    if (API_BASE) own.push(new URL(API_BASE, base).origin);
    return own.includes(new URL(raw, base).origin);
  } catch {
    return false;
  }
};

// Global Fetch Interceptor to inject JWT Token automatically
if (typeof window !== 'undefined' && typeof window.fetch === 'function') {
  try {
    const originalFetch = window.fetch.bind(window);
    const interceptedFetch = async (...args) => {
      let [resource, config] = args;
      
      // Exclude external URLs (like youtube or whatsapp or third-party APIs) from token injection
      if (!isOwnBackend(resource)) {
        return originalFetch(resource, config);
      }

      // Headers passed in `config` replace a Request's own, so start from those.
      const isRequest = typeof Request !== 'undefined' && resource instanceof Request;
      if (isRequest && !config?.headers) {
        config = { ...config, headers: new Headers(resource.headers) };
      }

      // Inject Authorization Header
      // B26-B (K8): the shared `token` key holds whoever logged in last.
      // While the browser sits on a /client page the client token is the
      // right identity — after a coach preview the shared key holds the
      // coach while kz_client_token still holds the client. Coach pages
      // keep preferring the shared key.
      const isClientPath = (typeof window !== 'undefined'
        && typeof window.location?.pathname === 'string'
        && window.location.pathname.startsWith('/client'))
        || (typeof resource === 'string' && resource.startsWith('/client'));
      const token = isClientPath
        ? (localStorage.getItem('kz_client_token') || localStorage.getItem('token'))
        : (localStorage.getItem('token') || localStorage.getItem('kz_client_token'));
      if (token) {
        config = config || {};
        config.headers = config.headers || {};
        // Ensure we don't overwrite it if manually set
        const hasAuthHeader = (config.headers instanceof Headers)
          ? config.headers.has('Authorization')
          : (config.headers['Authorization'] || config.headers.authorization);
        if (!hasAuthHeader) {
          // If headers is a Headers object
          if (config.headers instanceof Headers) {
            config.headers.append('Authorization', `Bearer ${token}`);
          } else {
            config.headers['Authorization'] = `Bearer ${token}`;
          }
        }
      }

      // B23-25: attach the CSRF token to state-changing requests to our
      // backend. Safe methods (GET/HEAD/OPTIONS) never carry it; the
      // token endpoint itself is a GET. If the token fetch fails, the
      // request goes out without a token and the server refuses it with
      // a CSRF 403 (Q4 hard-fail: no silent retry, the failure surfaces
      // as the CSRF error). A token already set by the caller is kept.
      config = config || {};
      config.headers = config.headers || {};
      const method = String(config.method || (isRequest && resource.method) || 'GET').toUpperCase();
      const safeMethods = ['GET', 'HEAD', 'OPTIONS'];
      if (!safeMethods.includes(method)) {
        const hasTokenHeader = (config.headers instanceof Headers)
          ? config.headers.has('X-CSRF-Token')
          : (config.headers['X-CSRF-Token'] || config.headers['x-csrf-token']);
        if (!hasTokenHeader) {
          const csrfToken = await getCsrfToken(API_BASE);
          if (csrfToken) {
            if (config.headers instanceof Headers) {
              config.headers.append('X-CSRF-Token', csrfToken);
            } else {
              config.headers['X-CSRF-Token'] = csrfToken;
            }
          }
        }
      }
      
      const response = await originalFetch(resource, config);
      
      // Handle Global 401 Unauthorized safely without disrupting public or client intake/checkin forms
      if (response.status === 401 && typeof resource === 'string' && !resource.includes('/auth/login') && !resource.includes('/auth/login-fast')) {
        const isPublicOrClientPage = typeof window !== 'undefined' && (
          window.location.pathname.startsWith('/client') ||
          window.location.pathname.startsWith('/check-in') ||
          window.location.pathname.startsWith('/intake') ||
          window.location.pathname.startsWith('/join') ||
          window.location.pathname.startsWith('/pricing') ||
          window.location.pathname.startsWith('/pdf') ||
          window.location.pathname.startsWith('/login')
        );
        if (!isPublicOrClientPage) {
          // Expired or revoked staff session: clear it and send the coach to the email/password login.
          localStorage.removeItem('token');
          localStorage.removeItem('user');
          localStorage.removeItem('z_coach_user');
          localStorage.removeItem('z_auth_token');
          localStorage.removeItem('kz_client_token');
          window.location.href = '/login';
        }
      }
      
      return response;
    };

    // Safely assign interceptedFetch to window.fetch
    try {
      Object.defineProperty(window, 'fetch', {
        value: interceptedFetch,
        writable: true,
        configurable: true,
        enumerable: true
      });
    } catch {
      try {
        window.fetch = interceptedFetch;
      } catch {
        try {
          Object.defineProperty(Object.getPrototypeOf(window), 'fetch', {
            value: interceptedFetch,
            writable: true,
            configurable: true,
            enumerable: true
          });
        } catch (e) {
          console.warn('Could not override fetch property on window:', e);
        }
      }
    }
  } catch (err) {
    console.warn('Failed to initialize fetch interceptor:', err);
  }
}

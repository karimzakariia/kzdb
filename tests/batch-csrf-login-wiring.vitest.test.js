import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';

// CONDITIONAL-file status: none of the files this package touches is a
// CONDITIONAL file — no CONDITIONAL marker exists anywhere in src/,
// frontend/src/, test/ or tests/.

// FIX-01: the login requests (coach login-email, client login-fast,
// set-password — in frontend/src/pages/ClientLogin.jsx and
// frontend/src/contexts/AuthContext.jsx) must carry the CSRF token
// explicitly via csrfHeaders(), fetched first as guest. They must not
// depend on the global fetch interceptor being present on the login
// page — the live login returned 403 "Missing or invalid CSRF token"
// even though the interceptor exists in the bundle. The token fetch
// itself is unchanged (GET /api/v1/auth/csrf-token, cached); the
// server exemption list is untouched — no login route is exempted.

const TOKEN_VALUE = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

describe('FIX-01 login CSRF wiring', () => {
  let fetchCalls;
  let mockFetch;
  let localStore;
  let sessionStore;

  const setupWindow = (tokenImpl) => {
    fetchCalls = [];
    localStore = {};
    sessionStore = {};
    mockFetch = vi.fn(async (url, config = {}) => {
      const u = String(url);
      const method = String(config.method || 'GET').toUpperCase();
      fetchCalls.push({ url: u, method, headers: config.headers || {} });
      if (u.includes('/api/v1/auth/csrf-token')) {
        return tokenImpl
          ? tokenImpl()
          : { ok: true, status: 200, json: async () => ({ csrf_token: TOKEN_VALUE }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    });
    global.window = {
      fetch: mockFetch,
      location: { hostname: 'localhost', port: '3000', pathname: '/', href: 'http://localhost:3000/' },
    };
    global.localStorage = {
      getItem: (k) => (k in localStore ? localStore[k] : null),
      setItem: (k, v) => { localStore[k] = String(v); },
      removeItem: (k) => { delete localStore[k]; },
    };
    global.sessionStorage = {
      getItem: (k) => (k in sessionStore ? sessionStore[k] : null),
      setItem: (k, v) => { sessionStore[k] = String(v); },
      removeItem: (k) => { delete sessionStore[k]; },
    };
  };

  // Fresh module instances per test: csrfToken.js captures the native
  // fetch and caches the token at import/first-use, so it must be
  // re-imported after setupWindow installs a fresh mock fetch.
  const loadCsrfTokenModule = async () => {
    vi.resetModules();
    return import('../frontend/src/utils/csrfToken.js');
  };

  beforeEach(() => {
    setupWindow();
  });

  it('csrfHeaders() returns the token header, fetched once from the token endpoint', async () => {
    const { csrfHeaders } = await loadCsrfTokenModule();
    const headers = await csrfHeaders('');
    expect(headers).toEqual({ 'X-CSRF-Token': TOKEN_VALUE });
    expect(fetchCalls.filter((c) => c.url.includes('/api/v1/auth/csrf-token'))).toHaveLength(1);
  });

  it('csrfHeaders() reuses the cached token — no second token fetch', async () => {
    const { csrfHeaders } = await loadCsrfTokenModule();
    await csrfHeaders('');
    const headers = await csrfHeaders('');
    expect(headers).toEqual({ 'X-CSRF-Token': TOKEN_VALUE });
    expect(fetchCalls.filter((c) => c.url.includes('/api/v1/auth/csrf-token'))).toHaveLength(1);
  });

  it('csrfHeaders() returns {} and never throws when the token cannot be fetched', async () => {
    setupWindow(async () => ({ ok: false, status: 429, json: async () => ({ error: 'rate limited' }) }));
    const { csrfHeaders } = await loadCsrfTokenModule();
    const headers = await csrfHeaders('');
    expect(headers).toEqual({});
  });

  it('every login request site spreads csrfHeaders() into its headers', async () => {
    // The five login call sites are React component internals, so this
    // test pins the wiring at the source: each fetch to a login
    // endpoint must spread the awaited csrfHeaders() into its headers.
    const sites = [
      { file: '../frontend/src/pages/ClientLogin.jsx', url: '/api/v1/auth/login-email' },
      { file: '../frontend/src/pages/ClientLogin.jsx', url: '/api/v1/auth/login-fast' },
      { file: '../frontend/src/pages/ClientLogin.jsx', url: '/api/v1/auth/set-password' },
      { file: '../frontend/src/contexts/AuthContext.jsx', url: '/api/v1/auth/login-fast' },
      { file: '../frontend/src/contexts/AuthContext.jsx', url: '/api/v1/auth/set-password' },
    ];
    expect(sites).toHaveLength(5);
    for (const { file, url } of sites) {
      const src = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(src).toContain("import { csrfHeaders } from '../utils/csrfToken.js'");
      const at = src.indexOf(url);
      expect(at).toBeGreaterThan(-1);
      // The fetch call's headers object sits within a few hundred
      // characters after the URL; the wiring spread must be in it.
      const window_ = src.slice(at, at + 600);
      expect(window_).toContain('...(await csrfHeaders(API_BASE))');
    }
  });

  it('a pre-set X-CSRF-Token is kept by the interceptor with no second token fetch', async () => {
    // Composition proof: the explicitly wired login requests go through
    // window.fetch as usual; the interceptor must keep the caller's
    // token and must NOT fetch one of its own.
    vi.resetModules();
    await import('../frontend/src/config/api.js');
    const res = await window.fetch('/api/v1/auth/login-fast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': TOKEN_VALUE },
      body: '{}',
    });
    expect(res.status).toBe(200);
    expect(fetchCalls.filter((c) => c.url.includes('/api/v1/auth/csrf-token'))).toHaveLength(0);
    const loginCall = fetchCalls.find((c) => c.url === '/api/v1/auth/login-fast');
    expect(loginCall).toBeDefined();
    expect(loginCall.headers['X-CSRF-Token']).toBe(TOKEN_VALUE);
  });
});

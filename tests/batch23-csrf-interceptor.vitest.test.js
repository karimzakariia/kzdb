import { describe, it, expect, beforeEach, vi } from 'vitest';

// CONDITIONAL-file status: none of the files this package touches is a
// CONDITIONAL file — no CONDITIONAL marker exists anywhere in src/,
// frontend/src/, test/ or tests/.

// B23-25: the global fetch interceptor in frontend/src/config/api.js must
// attach X-CSRF-Token to state-changing requests to our backend, fetched
// (and cached) from GET /api/v1/auth/csrf-token via the helper. Safe
// methods never carry it. A CSRF 403 hard-fails (coordinator Q4) — no
// token refresh, no retry; the response is returned to the caller as-is.

const TOKEN_VALUE = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

describe('B23-25 CSRF fetch interceptor', () => {
  let fetchCalls;
  let mockFetch;
  let localStore;
  let sessionStore;

  const setupWindow = () => {
    fetchCalls = [];
    localStore = {};
    sessionStore = {};
    mockFetch = vi.fn(async (url, config = {}) => {
      const u = String(url);
      const method = String(config.method || 'GET').toUpperCase();
      fetchCalls.push({ url: u, method, headers: config.headers || {} });
      if (u.includes('/api/v1/auth/csrf-token')) {
        return { ok: true, status: 200, json: async () => ({ csrf_token: TOKEN_VALUE }) };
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

  // Fresh module instances per test: api.js patches window.fetch at import
  // and csrfToken.js captures the native fetch at import, so both must be
  // re-imported after setupWindow installs a fresh mock fetch.
  const loadInterceptor = async () => {
    vi.resetModules();
    await import('../frontend/src/config/api.js');
  };

  beforeEach(() => {
    setupWindow();
  });

  it('mutation fetch gets X-CSRF-Token attached (fetched once, then cached)', async () => {
    await loadInterceptor();
    const res = await window.fetch('/api/v1/checkin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(200);
    const tokenCalls = fetchCalls.filter((c) => c.url.includes('/api/v1/auth/csrf-token'));
    expect(tokenCalls).toHaveLength(1);
    const mutationCalls = fetchCalls.filter((c) => c.url === '/api/v1/checkin');
    expect(mutationCalls).toHaveLength(1);
    expect(mutationCalls[0].headers['X-CSRF-Token']).toBe(TOKEN_VALUE);

    // Second mutation reuses the cached token — no second token fetch.
    await window.fetch('/api/v1/checkin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(fetchCalls.filter((c) => c.url.includes('/api/v1/auth/csrf-token'))).toHaveLength(1);
    expect(fetchCalls.filter((c) => c.url === '/api/v1/checkin')).toHaveLength(2);
    expect(fetchCalls.filter((c) => c.url === '/api/v1/checkin')[1].headers['X-CSRF-Token']).toBe(TOKEN_VALUE);
  });

  it('safe-method fetch does NOT attach a token and does NOT fetch one', async () => {
    await loadInterceptor();
    const res = await window.fetch('/api/v1/programs/123', { method: 'GET' });
    expect(res.status).toBe(200);
    expect(fetchCalls.filter((c) => c.url.includes('/api/v1/auth/csrf-token'))).toHaveLength(0);
    const getCall = fetchCalls.find((c) => c.url === '/api/v1/programs/123');
    expect(getCall.headers['X-CSRF-Token']).toBeUndefined();
  });

  it('CSRF 403 hard-fails (Q4): response returned as-is, no refresh, no retry', async () => {
    mockFetch.mockImplementation(async (url, config = {}) => {
      const u = String(url);
      fetchCalls.push({ url: u, method: String(config.method || 'GET').toUpperCase(), headers: config.headers || {} });
      if (u.includes('/api/v1/auth/csrf-token')) {
        return { ok: true, status: 200, json: async () => ({ csrf_token: TOKEN_VALUE }) };
      }
      return { ok: false, status: 403, json: async () => ({ error: 'Forbidden: Missing or invalid CSRF token' }) };
    });
    await loadInterceptor();
    const res = await window.fetch('/api/v1/checkin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(403);
    // Exactly one token fetch (the initial attach) and exactly one mutation
    // attempt — no refresh, no retry.
    expect(fetchCalls.filter((c) => c.url.includes('/api/v1/auth/csrf-token'))).toHaveLength(1);
    expect(fetchCalls.filter((c) => c.url === '/api/v1/checkin')).toHaveLength(1);
  });

  it('token-fetch failure: the mutation still goes out WITHOUT a token (no throw)', async () => {
    mockFetch.mockImplementation(async (url, config = {}) => {
      const u = String(url);
      fetchCalls.push({ url: u, method: String(config.method || 'GET').toUpperCase(), headers: config.headers || {} });
      if (u.includes('/api/v1/auth/csrf-token')) {
        return { ok: false, status: 429, json: async () => ({ error: 'rate limited' }) };
      }
      return { ok: false, status: 403, json: async () => ({ error: 'Forbidden: Missing or invalid CSRF token' }) };
    });
    await loadInterceptor();
    const res = await window.fetch('/api/v1/checkin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(403);
    const mutationCall = fetchCalls.find((c) => c.url === '/api/v1/checkin');
    expect(mutationCall).toBeDefined();
    expect(mutationCall.headers['X-CSRF-Token']).toBeUndefined();
  });

  it('JWT injection is unchanged: Authorization rides alongside X-CSRF-Token', async () => {
    localStore.token = 'jwt-test-token';
    await loadInterceptor();
    const res = await window.fetch('/api/v1/checkin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(200);
    const mutationCall = fetchCalls.find((c) => c.url === '/api/v1/checkin');
    expect(mutationCall.headers.Authorization).toBe('Bearer jwt-test-token');
    expect(mutationCall.headers['X-CSRF-Token']).toBe(TOKEN_VALUE);
  });
});

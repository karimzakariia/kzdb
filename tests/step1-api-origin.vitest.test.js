import { describe, it, expect, afterEach, vi } from 'vitest';

// Session and CSRF headers are attached only to requests whose origin is the
// page's own origin, or API_BASE's origin when it is set.

const ORIGIN = 'https://app.example.com';
let sent;

async function load({ apiUrl } = {}) {
  sent = [];
  const nativeFetch = vi.fn(async (resource, config) => {
    sent.push({ resource, config });
    return { ok: true, status: 200, json: async () => ({ csrf_token: 'csrf-value' }) };
  });
  const store = { token: 'jwt-value' };
  global.window = {
    fetch: nativeFetch,
    location: { origin: ORIGIN, href: `${ORIGIN}/coach`, hostname: 'app.example.com', port: '', pathname: '/coach' },
  };
  global.localStorage = { getItem: (k) => store[k] ?? null, setItem: () => {}, removeItem: () => {} };
  global.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  vi.resetModules();
  if (apiUrl) vi.stubEnv('VITE_API_URL', apiUrl);
  await import('../frontend/src/config/api.js');
}

// The request the interceptor handed on, leaving out its own token fetch.
async function headersSent(resource, config) {
  await window.fetch(resource, config);
  const last = sent[sent.length - 1];
  const headers = new Headers(last.config?.headers ?? (last.resource instanceof Request ? last.resource.headers : {}));
  return { headers, resource: last.resource };
}

afterEach(() => vi.unstubAllEnvs());

describe('fetch interceptor origin rule', () => {
  it.each([
    'https://app.example.com.other.test/x',
    'https://other.test/x?next=app.example.com',
    'https://app.example.com@other.test/x',
    '//other.test/x',
    'HTTPS://OTHER.TEST/x',
    'http://app.example.com/x',
    'https://app.example.com:8443/x',
    'http://[unparsable',
    new URL('https://other.test/app.example.com'),
  ])('sends no tokens to %s', async (resource) => {
    await load();
    const { headers } = await headersSent(resource, { method: 'POST' });
    expect(headers.get('Authorization')).toBeNull();
    expect(headers.get('X-CSRF-Token')).toBeNull();
    expect(sent).toHaveLength(1);
  });

  it('sends no tokens with a foreign Request and keeps it as it was', async () => {
    await load();
    const request = new Request('https://other.test/x', { method: 'POST', headers: { 'X-Own': '1' } });
    const { headers, resource } = await headersSent(request);
    expect(resource).toBe(request);
    expect(headers.get('X-Own')).toBe('1');
    expect(headers.get('Authorization')).toBeNull();
  });

  it.each([
    '/api/v1/x',
    'api/v1/x',
    `${ORIGIN}/api/v1/x`,
    'HTTPS://APP.EXAMPLE.COM/api/v1/x',
    '//app.example.com/api/v1/x',
    new URL(`${ORIGIN}/api/v1/x`),
  ])('sends both tokens to %s', async (resource) => {
    await load();
    const { headers } = await headersSent(resource, { method: 'POST' });
    expect(headers.get('Authorization')).toBe('Bearer jwt-value');
    expect(headers.get('X-CSRF-Token')).toBe('csrf-value');
  });

  it('keeps the headers of a same-origin Request and reads its method', async () => {
    await load();
    const request = new Request(`${ORIGIN}/api/v1/x`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Own': '1' } });
    const { headers } = await headersSent(request);
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(headers.get('X-Own')).toBe('1');
    expect(headers.get('Authorization')).toBe('Bearer jwt-value');
    expect(headers.get('X-CSRF-Token')).toBe('csrf-value');
  });

  it('does not add a second Authorization header', async () => {
    await load();
    const { headers } = await headersSent('/api/v1/x', { headers: new Headers({ Authorization: 'Bearer own' }) });
    expect(headers.get('Authorization')).toBe('Bearer own');
  });

  it('trusts the API_BASE origin when set, and nothing that only contains it', async () => {
    await load({ apiUrl: 'https://api.example.net' });
    expect((await headersSent('https://api.example.net/api/v1/x')).headers.get('Authorization')).toBe('Bearer jwt-value');
    expect((await headersSent('https://other.test/https://api.example.net')).headers.get('Authorization')).toBeNull();
  });
});

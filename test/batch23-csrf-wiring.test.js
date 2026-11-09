import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';

import {
  csrfProtection,
  generateCsrfToken,
  verifyCsrfToken,
} from '../src/api/middlewares/csrfProtection.js';
import { getCsrfTokenController } from '../src/api/controllers/auth.controller.js';
import { readRecentAuditEvents } from '../src/api/services/auditLog.service.js';
import app from '../src/api/server.js';
import { User } from '../src/api/models/index.js';

// CONDITIONAL-file status: none of the files this package touches is a
// CONDITIONAL file — no CONDITIONAL marker exists anywhere in src/,
// frontend/src/, test/ or tests/.

// B23-25: activate the CSRF token check. The token machinery
// (generate/verify + the /csrf-token issuer) existed but was never
// enforced: verifyCsrfToken had zero production callers and the global
// middleware only checked Origin/Referer. These tests prove the token
// is now verified on every state-changing request.

const CSRF_PHONE = '01099001184'; // B23-25's only phone — never reuse another batch's.
const CSRF_CLIENT_CODE = 'TEST_B23_CSRF';

let server;
let baseUrl;
let csrfUser;
let jwtToken;

// The pool-close rule: this ONE test.after hook is registered BEFORE setup
// and owns ALL cleanup (server close, test-user destroy, pool close).
test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await User.destroy({ where: { client_code: CSRF_CLIENT_CODE } }).catch(() => {});
  const { default: sequelize } = await import('../src/api/config/database.js');
  await sequelize.close().catch(() => {});
});

test.before(async () => {
  await User.destroy({ where: { client_code: CSRF_CLIENT_CODE } }).catch(() => {});
  await User.destroy({ where: { phone_number: [CSRF_PHONE] } }).catch(() => {});
  csrfUser = await User.create({
    client_code: CSRF_CLIENT_CODE,
    phone_number: CSRF_PHONE,
    full_name: 'B23 CSRF Test',
    role: 'CLIENT',
    token_version: 1,
    subscription_status: 'ACTIVE',
  });
  const secret = process.env.JWT_SECRET || 'zcc-test-jwt-secret-key-at-least-32-chars';
  process.env.JWT_SECRET = secret;
  jwtToken = jwt.sign({ id: csrfUser.id, token_version: 1 }, secret, { expiresIn: '1h' });
  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, () => {
      baseUrl = `http://localhost:${server.address().port}`;
      resolve();
    });
  });
});

function callMiddleware(req) {
  return new Promise((resolve) => {
    let statusCode = null;
    let body = null;
    let nextCalled = false;
    const res = {
      status: (code) => { statusCode = code; return res; },
      json: (data) => { body = data; resolve({ nextCalled, statusCode, body }); return res; },
      setHeader: () => {},
    };
    csrfProtection(req, res, () => { nextCalled = true; resolve({ nextCalled, statusCode, body }); });
  });
}

const trustedPost = (overrides = {}) => ({
  method: 'POST',
  originalUrl: '/api/v1/programs/update',
  path: '/api/v1/programs/update',
  headers: { origin: 'http://localhost:5173', host: 'localhost:3000' },
  ip: '127.0.0.1',
  ...overrides,
});

function countCsrfBlockedForPath(path) {
  return readRecentAuditEvents({ limit: 200 })
    .filter((e) => e.event === 'CSRF_BLOCKED' && e.details && e.details.path === path).length;
}

test('B23-25 CSRF wiring: token verified on state-changing requests', async (t) => {
  await t.test('1. POST from a trusted origin with NO token -> 403 + CSRF_BLOCKED audit (the core proof)', async () => {
    const probePath = '/api/v1/b23-csrf-probe-audit';
    const before = countCsrfBlockedForPath(probePath);
    const { nextCalled, statusCode, body } = await callMiddleware(trustedPost({ originalUrl: probePath, path: probePath }));
    assert.equal(nextCalled, false, 'No token must not call next()');
    assert.equal(statusCode, 403, 'No token must return HTTP 403');
    assert.ok(body && typeof body.error === 'string' && body.error.includes('CSRF'), 'Response must name CSRF');
    assert.equal(countCsrfBlockedForPath(probePath), before + 1, 'Exactly one CSRF_BLOCKED audit event must be recorded');
  });

  await t.test('2. POST with a token for the WRONG identifier -> 403', async () => {
    const token = generateCsrfToken('10.0.0.1');
    const { nextCalled, statusCode, body } = await callMiddleware(trustedPost({
      ip: '10.0.0.2',
      headers: { origin: 'http://localhost:5173', host: 'localhost:3000', 'x-csrf-token': token },
    }));
    assert.equal(nextCalled, false);
    assert.equal(statusCode, 403);
    assert.ok(body && body.error.includes('CSRF'));
  });

  await t.test('3. POST with a TAMPERED token -> 403', async () => {
    const valid = generateCsrfToken('127.0.0.1');
    const [salt, hmac] = valid.split(':');
    const flipped = hmac.slice(0, -1) + (hmac.slice(-1) === 'a' ? 'b' : 'a');
    const { nextCalled, statusCode } = await callMiddleware(trustedPost({
      headers: { origin: 'http://localhost:5173', host: 'localhost:3000', 'x-csrf-token': `${salt}:${flipped}` },
    }));
    assert.equal(nextCalled, false);
    assert.equal(statusCode, 403);
  });

  await t.test('4. POST with a VALID token for the request identifier -> next()', async () => {
    const token = generateCsrfToken('127.0.0.1');
    const { nextCalled, statusCode } = await callMiddleware(trustedPost({
      headers: { origin: 'http://localhost:5173', host: 'localhost:3000', 'x-csrf-token': token },
    }));
    assert.equal(nextCalled, true, 'Valid token must call next()');
    assert.equal(statusCode, null, 'Valid token must not respond');
  });

  await t.test('5. POST with a valid token but UNTRUSTED origin -> 403 (origin check still first)', async () => {
    const token = generateCsrfToken('127.0.0.1');
    const { nextCalled, statusCode } = await callMiddleware(trustedPost({
      headers: { origin: 'http://malicious-attacker.com', host: 'api.zcoaching.com', 'x-csrf-token': token },
    }));
    assert.equal(nextCalled, false);
    assert.equal(statusCode, 403);
  });

  await t.test('6. GET / HEAD / OPTIONS pass with NO token', async () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      const { nextCalled } = await callMiddleware({
        method,
        originalUrl: '/api/v1/programs/update',
        path: '/api/v1/programs/update',
        headers: { origin: 'http://untrusted-site.com', host: 'localhost:3000' },
        ip: '127.0.0.1',
      });
      assert.equal(nextCalled, true, `Method ${method} should bypass the token check`);
    }
  });

  await t.test('7. The 403 body names CSRF (so the frontend can distinguish it)', async () => {
    const { statusCode, body } = await callMiddleware(trustedPost());
    assert.equal(statusCode, 403);
    assert.ok(body && typeof body.error === 'string' && body.error.includes('CSRF'), '403 body must name CSRF');
  });

  await t.test('8. GET /csrf-token issues a token that verifies for the requesting IP', async () => {
    let statusCode = null;
    let body = null;
    const req = { ip: '203.0.113.7', headers: {} };
    const res = {
      status: (code) => { statusCode = code; return res; },
      json: (data) => { body = data; return res; },
    };
    getCsrfTokenController(req, res);
    assert.equal(statusCode, 200);
    assert.ok(body && typeof body.csrf_token === 'string' && body.csrf_token.includes(':'), 'Controller must issue a salt:hmac token');
    assert.equal(verifyCsrfToken(body.csrf_token, '203.0.113.7'), true, 'Issued token must verify for the requesting IP');
    assert.equal(verifyCsrfToken(body.csrf_token, '203.0.113.8'), false, 'Issued token must not verify for another IP');
  });

  await t.test('9. LIVE: real POST to a mutation endpoint WITHOUT a token -> 403', async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/preferences`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwtToken}` },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 403, 'Live mutation without a token must return 403');
    const data = await res.json();
    assert.ok(data && typeof data.error === 'string' && data.error.includes('CSRF'), 'Live 403 body must name CSRF');
  });

  await t.test('10. LIVE: same POST WITH a fetched token -> passes as before (200)', async () => {
    const tokenRes = await fetch(`${baseUrl}/api/v1/auth/csrf-token`);
    assert.equal(tokenRes.status, 200, 'Token endpoint must issue a token');
    const { csrf_token } = await tokenRes.json();
    assert.ok(typeof csrf_token === 'string' && csrf_token.includes(':'));

    const res = await fetch(`${baseUrl}/api/v1/auth/preferences`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwtToken}`, 'X-CSRF-Token': csrf_token },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 200, 'Live mutation with a fetched token must pass the CSRF gate');
  });

  await t.test('11. EXEMPT paths (Q1 stateless compute + Q6 logout): POST with NO token passes', async () => {
    // Q1: the stateless compute POSTs change no state, and CSRF protects
    // state-changing requests — token-gating them adds failure modes for
    // zero security benefit, so they are exempt by design.
    // Q6: POST /logout only clears the local session (nuisance-only harm)
    // and is a no-auth endpoint where the token-bootstrap edge applies.
    for (const path of ['/api/v1/engines/nutrition/calorie-cycling', '/api/v1/pdf/export', '/api/v1/auth/logout']) {
      const { nextCalled, statusCode } = await callMiddleware(trustedPost({ originalUrl: path, path }));
      assert.equal(nextCalled, true, `Exempt path ${path} must call next() without a token`);
      assert.equal(statusCode, null, `Exempt path ${path} must not respond`);
    }
    // And a non-exempt path with no token still refuses (the exemption is narrow).
    const { nextCalled, statusCode } = await callMiddleware(trustedPost());
    assert.equal(nextCalled, false);
    assert.equal(statusCode, 403);
  });
});

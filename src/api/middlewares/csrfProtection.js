import crypto from 'crypto';
import { recordAuditEvent } from '../services/auditLog.service.js';

// P1-B12: the CSRF secret comes ONLY from its own variable. The old chain
// fell back to JWT_SECRET (key reuse across purposes: a JWT compromise
// also broke CSRF) and then to a hardcoded default. Both fallbacks are
// removed: production without CSRF_SECRET fails fast at import, and
// non-production gets a random per-process secret (never deterministic,
// never persisted, so dev tokens simply do not survive a restart).
function resolveCsrfSecret() {
  const configured = process.env.CSRF_SECRET;
  if (configured) return configured;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('FATAL: CSRF_SECRET environment variable is not defined in production');
  }
  return crypto.randomBytes(32).toString('hex');
}

const CSRF_SECRET = resolveCsrfSecret();

/**
 * Generate a cryptographically secure CSRF token
 * @param {string|number} identifier - Unique user/session identifier
 * @returns {string} - Combined salt:hmac token
 */
export function generateCsrfToken(identifier = 'guest') {
  const salt = crypto.randomBytes(16).toString('hex');
  const hmac = crypto.createHmac('sha256', CSRF_SECRET)
    .update(`${identifier}:${salt}`)
    .digest('hex');
  return `${salt}:${hmac}`;
}

/**
 * Verify a CSRF token against an identifier
 * @param {string} token - The salt:hmac token
 * @param {string|number} identifier - The user/session identifier
 * @returns {boolean}
 */
export function verifyCsrfToken(token, identifier = 'guest') {
  if (!token || typeof token !== 'string' || !token.includes(':')) {
    return false;
  }

  const [salt, providedHmac] = token.split(':');
  if (!salt || !providedHmac) return false;

  const expectedHmac = crypto.createHmac('sha256', CSRF_SECRET)
    .update(`${identifier}:${salt}`)
    .digest('hex');

  const expectedBuf = Buffer.from(expectedHmac, 'hex');
  const providedBuf = Buffer.from(providedHmac, 'hex');

  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Check whether an origin is trusted by the server
 * @param {string} originHeader 
 * @param {string} hostHeader 
 * @returns {boolean}
 */
export function isTrustedOrigin(originHeader, hostHeader) {
  if (!originHeader) return true; // Direct non-browser or same-origin requests often omit Origin

  try {
    const originUrl = new URL(originHeader);
    const originHostname = originUrl.hostname.toLowerCase();

    // 1. Outside production only: allow localhost, loopback, and *.local
    // development origins (NODE_ENV is read on every call).
    if (
      process.env.NODE_ENV !== 'production' &&
      (originHostname === 'localhost' ||
      originHostname === '127.0.0.1' ||
      originHostname === '::1' ||
      originHostname.endsWith('.local'))
    ) {
      return true;
    }

    // 2. Check match with server's own Host header
    if (hostHeader) {
      const hostClean = hostHeader.split(':')[0].toLowerCase();
      if (originHostname === hostClean) {
        return true;
      }
    }

    // 3. Check official platform domains and environment-configured allowed domains
    const officialDomains = ['z-coaching.com'];
    const envAllowed = (process.env.ALLOWED_ORIGINS || process.env.CORS_ORIGIN || '')
      .split(',')
      .map(s => s.trim().toLowerCase())
      .filter(Boolean);

    const allowedList = [...officialDomains, ...envAllowed];

    for (const allowed of allowedList) {
      try {
        const allowedHostname = allowed.startsWith('http') ? new URL(allowed).hostname.toLowerCase() : allowed;
        if (originHostname === allowedHostname || originHostname.endsWith(`.${allowedHostname}`)) {
          return true;
        }
      } catch {}
    }

    return false;
  } catch {
    return false;
  }
}

/**
 * CSRF Protection Middleware for state-changing requests
 *
 * B23-25: after the Origin/Referer check, the X-CSRF-Token header is
 * verified on every state-changing request. The token machinery
 * (generate/verify + the /csrf-token issuer) existed for a long time but
 * was never enforced — verifyCsrfToken had zero production callers.
 */
// B23-25: paths exempt from the token check (coordinator decisions).
// Q1: the stateless compute POSTs change no state, and CSRF protects
// state-changing requests — token-gating them adds failure modes for
// zero security benefit. Q6: POST /logout only clears the local session
// (nuisance-only harm) and is a no-auth endpoint where the token
// bootstrap edge applies.
const CSRF_TOKEN_EXEMPT_PATHS = [
  '/api/v1/auth/logout',
  '/api/v1/pdf/export',
];
const CSRF_TOKEN_EXEMPT_PREFIXES = ['/api/v1/engines/'];

function isCsrfTokenExempt(req) {
  const rawPath = req.originalUrl || req.path || '';
  const pathname = rawPath.split('?')[0];
  if (CSRF_TOKEN_EXEMPT_PATHS.includes(pathname)) return true;
  return CSRF_TOKEN_EXEMPT_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

export function csrfProtection(req, res, next) {
  const safeMethods = ['GET', 'HEAD', 'OPTIONS'];
  if (safeMethods.includes(req.method.toUpperCase())) {
    return next();
  }

  const origin = req.headers['origin'];
  const referer = req.headers['referer'];
  const host = req.headers['host'];

  // 1. Validate Origin / Referer against untrusted external domains
  const checkOrigin = origin || (referer ? (() => {
    try {
      const refUrl = new URL(referer);
      return `${refUrl.protocol}//${refUrl.host}`;
    } catch {
      return null;
    }
  })() : null);

  if (checkOrigin && !isTrustedOrigin(checkOrigin, host)) {
    recordAuditEvent({
      event: 'CSRF_BLOCKED',
      req,
      status: 'BLOCKED',
      details: {
        method: req.method,
        path: req.originalUrl || req.path,
        untrustedOrigin: checkOrigin
      }
    });

    return res.status(403).json({
      error: "Forbidden: Cross-Origin Request Blocked by CSRF Protection"
    });
  }

  // 2. B23-25: verify the CSRF token on state-changing requests. The
  // identifier is req.user?.id when set, else the client IP (at global
  // middleware time req.user is unset — requireAuth is route-level — so
  // in practice the identifier is req.ip, the same identifier the
  // /csrf-token issuer binds the token to). The 403 body names CSRF so
  // the frontend can distinguish it from other 403s.
  if (!isCsrfTokenExempt(req)) {
    const token = req.headers['x-csrf-token'];
    const identifier = req.user?.id || req.ip || 'guest';
    if (!verifyCsrfToken(token, identifier)) {
      recordAuditEvent({
        event: 'CSRF_BLOCKED',
        req,
        status: 'BLOCKED',
        details: {
          method: req.method,
          path: req.originalUrl || req.path,
          reason: 'missing_or_invalid_csrf_token'
        }
      });

      return res.status(403).json({
        error: "Forbidden: Missing or invalid CSRF token"
      });
    }
  }

  next();
}

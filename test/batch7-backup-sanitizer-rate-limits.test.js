import test from "node:test";
import assert from "node:assert/strict";

import { sanitizeBackupPayload } from "../src/api/services/backupSanitizer.js";

// B7-4 (#37 residual): the rate-limit log was copied whole into sanitized
// backups (IP + code + count, unfiltered), even though it is ephemeral
// operational state with no restore value — a restored server rebuilds
// rate-limit state from live traffic, and the sanitizer's own docstring says
// a future restore tolerates missing keys. These tests prove the leak first,
// then the fix.

function payloadWithRateLimits(overrides = {}) {
  return {
    users: [
      {
        id: 1,
        name: "Test User",
        email: "test@example.com",
        password: "secret",
        phone_number: "01000000000",
      },
    ],
    orders: [
      {
        id: 10,
        amount: 500,
        currency: "EGP",
        status: "PAID",
        customer_name: "Test User",
        phone_number: "01000000000",
      },
    ],
    notifications: [{ id: 20, title: "Welcome", body: "Hello" }],
    rateLimits: [
      {
        ip: "197.45.12.34",
        code: "LOGIN",
        count: 7,
        window_start: "2026-11-07T10:00:00.000Z",
      },
      {
        ip: "41.234.56.78",
        code: "PASSWORD_CHANGE",
        count: 2,
        window_start: "2026-11-07T10:05:00.000Z",
      },
    ],
    ...overrides,
  };
}

test("B7-4: sanitized backup must not contain a rateLimits key", () => {
  const out = sanitizeBackupPayload(payloadWithRateLimits());
  assert.equal("rateLimits" in out, false);
});

test("B7-4: rate-limit IPs and codes must not leak anywhere in the sanitized output", () => {
  const out = sanitizeBackupPayload(payloadWithRateLimits());
  const serialized = JSON.stringify(out);
  assert.equal(serialized.includes("197.45.12.34"), false);
  assert.equal(serialized.includes("41.234.56.78"), false);
  assert.equal(serialized.includes("PASSWORD_CHANGE"), false);
});

test("B7-4: a payload without rateLimits input gains no rateLimits key", () => {
  const { rateLimits: _dropped, ...withoutRateLimits } = payloadWithRateLimits();
  const out = sanitizeBackupPayload(withoutRateLimits);
  assert.equal("rateLimits" in out, false);
});

test("B7-4: other retained fields are untouched by the drop", () => {
  const out = sanitizeBackupPayload(payloadWithRateLimits());
  // Users are still stripped of secrets (pre-existing rule, unchanged).
  assert.equal("email" in out.users[0], false);
  assert.equal("password" in out.users[0], false);
  assert.equal(out.users[0].name, "Test User");
  // Financial order fields are kept; only contact fields are stripped.
  assert.equal(out.orders[0].amount, 500);
  assert.equal(out.orders[0].status, "PAID");
  assert.equal("customer_name" in out.orders[0], false);
  // Notifications still pass through intact (P2-C7).
  assert.deepEqual(out.notifications, [{ id: 20, title: "Welcome", body: "Hello" }]);
});

// A permanently purged account takes no further writes on these three staff routes.
import test from "node:test";
import assert from "node:assert/strict";

import { isPurged } from "../src/api/services/deletionLifecycle.service.js";
import { resetPasswordRateLimiter } from "../src/api/middlewares/rateLimiter.js";
import { User } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";
import { removeUsers, tokenFor, startApp } from "./step1-helpers.js";

const CODES = ["S1_PURGED_STATUS", "S1_PURGED_MARKER", "S1_LIVE", "S1_PURGE_COACH"];
let byStatus, byMarker, live, coach, app;

test.before(async () => {
  await removeUsers({ client_code: CODES });
  byStatus = await User.create({ client_code: CODES[0], phone_number: "01098100051", role: "CLIENT", subscription_status: "PERMANENTLY_PURGED" });
  byMarker = await User.create({ client_code: CODES[1], phone_number: "01098100052", role: "CLIENT", subscription_status: "DEACTIVATED", notes: "[PERMANENTLY_PURGED:2026-01-01T00:00:00.000Z]" });
  live = await User.create({ client_code: CODES[2], phone_number: "01098100053", role: "CLIENT", subscription_status: "ACTIVE" });
  coach = await User.create({ client_code: CODES[3], phone_number: "01098100054", role: "COACH" });
  app = await startApp();
  resetPasswordRateLimiter.getStore().clear();
});
test.after(async () => {
  await app?.close();
  await removeUsers({ client_code: CODES });
  await sequelize.close().catch(() => {});
});

const requests = (user) => [
  ["POST", "/api/v1/coach/update-client", { client_id: user.id, name: "Renamed", subscription_status: "ACTIVE" }],
  ["PUT", `/api/v1/subscriptions/renew/${user.client_code}`, { package_code: "MAX", price: 1 }],
  ["POST", "/api/v1/auth/reset-client-password", { user_id: user.id, confirmation_client_code: user.client_code }],
];

test("isPurged reads the status or the durable marker", () => {
  assert.equal(isPurged(byStatus), true);
  assert.equal(isPurged(byMarker), true);
  assert.equal(isPurged(live), false);
});

test("purged accounts get 410 and are not written", async () => {
  for (const user of [byStatus, byMarker]) {
    await user.reload();
    const before = JSON.stringify(user.get({ plain: true }));
    for (const [method, url, body] of requests(user)) {
      const out = await app.request(method, url, { token: tokenFor(coach), body });
      assert.equal(out.status, 410, `${url} ${JSON.stringify(out.body)}`);
    }
    await user.reload();
    assert.equal(JSON.stringify(user.get({ plain: true })), before);
  }
});

test("a live client is still updated, renewed and reset", async () => {
  for (const [method, url, body] of requests(live)) {
    const out = await app.request(method, url, { token: tokenFor(coach), body });
    assert.equal(out.status, 200, `${url} ${JSON.stringify(out.body)}`);
  }
});

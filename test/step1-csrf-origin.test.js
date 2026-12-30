// Loopback and *.local origins are trusted only outside production.
import test from "node:test";
import assert from "node:assert/strict";

import { isTrustedOrigin } from "../src/api/middlewares/csrfProtection.js";
import { startApp } from "./step1-helpers.js";
import sequelize from "../src/api/config/database.js";

const LOCAL = ["http://localhost:5173", "http://127.0.0.1:3000", "http://devbox.local"];
let app;
test.before(async () => { app = await startApp(); });
test.after(async () => { await app?.close(); await sequelize.close().catch(() => {}); });

function withEnv(values, fn) {
  const saved = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  Object.assign(process.env, values);
  const restore = () => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
  return Promise.resolve().then(fn).finally(restore);
}

test("production refuses local origins but keeps the same host and allowed origins", () =>
  withEnv({ NODE_ENV: "production", ALLOWED_ORIGINS: "https://app.example.com" }, () => {
    for (const origin of LOCAL) assert.equal(isTrustedOrigin(origin, "z-coaching.com"), false, origin);
    assert.equal(isTrustedOrigin("http://localhost:3000", "localhost:3000"), true);
    assert.equal(isTrustedOrigin("https://z-coaching.com", "z-coaching.com"), true);
    assert.equal(isTrustedOrigin("https://app.example.com", "z-coaching.com"), true);
  }));

test("outside production local origins stay trusted", () =>
  withEnv({ NODE_ENV: "development" }, () => {
    for (const origin of LOCAL) assert.equal(isTrustedOrigin(origin, "z-coaching.com"), true, origin);
  }));

test("the CSRF guard and CORS both follow the rule through the app", () =>
  withEnv({ NODE_ENV: "production" }, async () => {
    const headers = { Origin: "http://localhost:5173" };
    const blocked = await app.request("POST", "/api/v1/auth/login-email", { body: {}, headers });
    assert.equal(blocked.status, 403);
    const same = await app.request("POST", "/api/v1/auth/login-email", { body: {} });
    assert.equal(same.status, 400);
  }));

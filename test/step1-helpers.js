// Shared fixtures for the step1-*.test.js files.
import http from "node:http";
import jwt from "jsonwebtoken";

import {
  User, IntakeSubmission, Program, CheckinSubmission, ProgressPhoto, WorkoutLog, Notification,
} from "../src/api/models/index.js";

export function mockRes() {
  const out = { status: 200, body: null, cookies: {} };
  const res = {
    status(c) { out.status = c; return res; },
    json(b) { out.body = b; return res; },
    cookie(n, v) { out.cookies[n] = v; return res; },
    clearCookie() { return res; },
  };
  return { res, out };
}

export async function call(handler, req) {
  const r = mockRes();
  await handler(req, r.res);
  return r.out;
}

export async function removeUsers(where) {
  for (const user of await User.findAll({ where })) {
    for (const model of [WorkoutLog, CheckinSubmission, ProgressPhoto, IntakeSubmission, Program, Notification]) {
      await model.destroy({ where: { user_id: user.id } }).catch(() => {});
    }
    await user.destroy().catch(() => {});
  }
}

export const tokenFor = (user) =>
  jwt.sign({ id: user.id, token_version: user.token_version || 1 }, process.env.JWT_SECRET, { expiresIn: "1h" });

/** The real app (router + middleware chain) on a free port, with a CSRF token already fetched. */
export async function startApp() {
  const { default: app } = await import("../src/api/server.js");
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const csrf = (await (await fetch(`${base}/api/v1/auth/csrf-token`)).json()).csrf_token;
  return {
    async request(method, url, { token, body, headers = {} } = {}) {
      const res = await fetch(base + url, {
        method,
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrf,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, body: await res.json().catch(() => null) };
    },
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}

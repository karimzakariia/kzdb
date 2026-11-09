import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import jwt from "jsonwebtoken";
import app from "../src/api/server.js";
import { User } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

/**
 * B11-4 (#6 residual, re-hunt RH-10): the exercise-photo upload route was
 * registered twice — once in the exercise router (requireAuth + the
 * controller's COACH/ADMIN check) and once inline in server.js — and
 * neither path checked that the upload is really an image (the controller
 * only limited base64 length to 5MB). The router handler is the live one
 * (mounted first at server.js:475, before the inline handler at :562);
 * the inline handler is dead. The fix removes the dead handler and adds
 * the magic-byte content check (the same validatePhotoPayload progress
 * photos use) to the surviving controller handler.
 *
 * Proof, live over HTTP against the real app:
 * - exactly one registration serves the route (the dead one is gone);
 * - a coach uploading a real image gets the router handler's response
 *   shape (?ts=, no message field) and the file is written;
 * - a non-image upload is rejected with 400 and writes no file;
 * - an admin uploading a real image still succeeds;
 * - a trainee uploading a real image is still refused with 403.
 */

const COACH_CODE = "TEST_B11_UPLOAD_COACH";
const COACH_PHONE = "01099001126"; // B11-4's only phone — never reuse another batch's.
const EX_ID = "TEST_B11_UPLOAD";

// Minimal 1x1 transparent PNG (magic bytes 89 50 4E 47 ...).
const VALID_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
// Minimal JPEG header (magic bytes FF D8 FF ...).
const VALID_JPEG_BASE64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]).toString("base64");
// Plain text, base64 — not an image (no JPEG/PNG/WEBP magic bytes).
const NOT_AN_IMAGE_BASE64 = Buffer.from("this is not an image at all").toString("base64");

const testDir = path.dirname(fileURLToPath(import.meta.url));
const uploadDir = path.resolve(testDir, "..", "frontend", "public", "exercises", EX_ID);

let server;
let baseUrl;
let coach;
let token;
// B23-25: live POSTs need a CSRF token (IP-bound, so one token fetched
// after the server starts covers every call in this file, whatever JWT
// the upload helper carries at the time).
let csrfToken;

const upload = async (body) =>
  fetch(`${baseUrl}/api/v1/exercises/upload-image`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-CSRF-Token": csrfToken },
    body: JSON.stringify(body),
  });

test.before(async () => {
  await User.destroy({ where: { client_code: COACH_CODE } }).catch(() => {});
  fs.rmSync(uploadDir, { recursive: true, force: true });
  coach = await User.create({
    client_code: COACH_CODE,
    phone_number: COACH_PHONE,
    full_name: "B11 Upload Coach",
    role: "COACH",
    token_version: 1,
  });
  const secret = process.env.JWT_SECRET || "zcc-test-jwt-secret-key-at-least-32-chars";
  process.env.JWT_SECRET = secret;
  token = jwt.sign({ id: coach.id, token_version: 1 }, secret, { expiresIn: "1h" });
  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, () => {
      baseUrl = `http://localhost:${server.address().port}`;
      resolve();
    });
  });
  // B23-25: fetch the CSRF token once the server is up (see the note on
  // the csrfToken variable above).
  const csrfRes = await fetch(`${baseUrl}/api/v1/auth/csrf-token`);
  csrfToken = (await csrfRes.json()).csrf_token;
});

test.after(async () => {
  // Pool-close rule: cleanup and the pool close live in this ONE after hook,
  // registered before setup. (A separate db-teardown import would close the
  // pool first — after hooks run in registration order — and the destroy
  // below would silently fail, leaving the test user behind.)
  if (server) await new Promise((resolve) => server.close(resolve));
  fs.rmSync(uploadDir, { recursive: true, force: true });
  await User.destroy({ where: { client_code: COACH_CODE } }).catch(() => {});
  await sequelize.close().catch(() => {});
});

test("B11-4: the upload route is registered exactly once (the dead duplicate is gone)", () => {
  const serverCode = fs.readFileSync(path.resolve(testDir, "..", "src", "api", "server.js"), "utf-8");
  const routesCode = fs.readFileSync(
    path.resolve(testDir, "..", "src", "api", "routes", "exercise.routes.js"),
    "utf-8"
  );
  const inlineCount = (serverCode.match(/app\.post\("\/api\/v1\/exercises\/upload-image"/g) || []).length;
  const routerCount = (routesCode.match(/router\.post\("\/upload-image"/g) || []).length;
  assert.equal(inlineCount, 0, "the dead inline handler in server.js must be gone");
  assert.equal(routerCount, 1, "the router must keep the single live registration");
  assert.equal(inlineCount + routerCount, 1, "exactly one handler must serve the route");
});

test("B11-4: a coach uploading a real image is served by the router handler (live path)", async () => {
  const res = await upload({ exercise_id: EX_ID, image_index: 0, image_base64: VALID_PNG_BASE64 });
  const body = await res.json().catch(() => ({}));
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.equal(body.success, true);
  // The router handler's response shape (?ts=, no message) proves it —
  // and not the dead inline handler (?t= + message) — serves the route.
  assert.ok(String(body.imageUrl).includes("?ts="), `expected the router shape (?ts=), got ${body.imageUrl}`);
  assert.equal(body.message, undefined, "the dead inline handler's message field must not appear");
  assert.equal(fs.existsSync(path.join(uploadDir, "0.jpg")), true, "the image must be written to disk");
  // The data-URI prefix form must keep working too.
  const prefixed = await upload({
    exercise_id: EX_ID,
    image_index: 4,
    image_base64: `data:image/png;base64,${VALID_PNG_BASE64}`,
  });
  const prefixedBody = await prefixed.json().catch(() => ({}));
  assert.equal(prefixed.status, 200, JSON.stringify(prefixedBody));
  assert.equal(fs.existsSync(path.join(uploadDir, "4.jpg")), true);
});

test("B11-4: a non-image upload is rejected (400) and writes no file", async () => {
  const res = await upload({ exercise_id: EX_ID, image_index: 1, image_base64: NOT_AN_IMAGE_BASE64 });
  const body = await res.json().catch(() => ({}));
  assert.equal(res.status, 400, JSON.stringify(body));
  assert.equal(fs.existsSync(path.join(uploadDir, "1.jpg")), false, "a rejected upload must not write a file");
});

test("B11-4: an admin uploading a real image still succeeds", async () => {
  await coach.update({ role: "ADMIN" });
  try {
    const res = await upload({ exercise_id: EX_ID, image_index: 2, image_base64: VALID_JPEG_BASE64 });
    const body = await res.json().catch(() => ({}));
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.success, true);
    assert.equal(fs.existsSync(path.join(uploadDir, "2.jpg")), true, "the image must be written to disk");
  } finally {
    await coach.update({ role: "COACH" });
  }
});

test("B11-4: a trainee uploading a real image is still refused (403)", async () => {
  await coach.update({ role: "CLIENT" });
  try {
    const res = await upload({ exercise_id: EX_ID, image_index: 3, image_base64: VALID_PNG_BASE64 });
    const body = await res.json().catch(() => ({}));
    assert.equal(res.status, 403, JSON.stringify(body));
    assert.equal(fs.existsSync(path.join(uploadDir, "3.jpg")), false, "a refused upload must not write a file");
  } finally {
    await coach.update({ role: "COACH" });
  }
});

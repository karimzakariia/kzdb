import crypto from "crypto";

// Hidden coach entry: the secret path segment lives ONLY in the server
// environment (COACH_LOGIN_SECRET_PATH). It is never written in code or
// shipped to the browser, so making the repository public does not reveal
// it. Visiting /<secret> sets an httpOnly cookie; the login page asks the
// server whether that cookie is present before showing the coach form,
// and staff email login refuses without it.
//
// Safe fallback: when the variable is unset or invalid, the gate is OFF
// (coach form visible, staff login unchanged) so the coach can never be
// locked out by a missing setting. Set the variable BEFORE deploying to
// get the hidden behaviour; a production warning is logged while unset.

export const COACH_ENTRY_COOKIE = "coach_entry";
const MIN_SECRET_LENGTH = 16;
const SECRET_PATTERN = /^[A-Za-z0-9_-]+$/;
let warnedUnset = false;

export function getCoachLoginSecretPath(env = process.env) {
  const raw = String(env.COACH_LOGIN_SECRET_PATH || "").trim().replace(/^\/+|\/+$/g, "");
  if (!raw) {
    if (env.NODE_ENV === "production" && !warnedUnset) {
      warnedUnset = true;
      console.warn(
        "COACH_LOGIN_SECRET_PATH is not set: coach login form stays visible on /login. Set it on the host to hide the coach entry."
      );
    }
    return null;
  }
  if (raw.length < MIN_SECRET_LENGTH || !SECRET_PATTERN.test(raw)) {
    console.warn(
      "COACH_LOGIN_SECRET_PATH is invalid (needs 16+ chars of A-Z a-z 0-9 _ -): hidden coach entry disabled, coach form stays visible."
    );
    return null;
  }
  return raw;
}

function timingSafeStringEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function isCoachEntryPath(candidate, env = process.env) {
  const secret = getCoachLoginSecretPath(env);
  if (!secret || !candidate) return false;
  return timingSafeStringEqual(candidate, secret);
}

function entryToken(secret) {
  // Derived from the secret itself: rotating the secret invalidates every
  // previously issued entry cookie.
  return crypto.createHmac("sha256", secret).update("z-coach-entry-v1").digest("hex");
}

export function coachEntryCookieOptions(env = process.env) {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 12 * 60 * 60 * 1000, // 12 hours
  };
}

export function coachEntryCookieValue(env = process.env) {
  const secret = getCoachLoginSecretPath(env);
  return secret ? entryToken(secret) : null;
}

function parseCookies(req) {
  const header = req?.headers?.cookie || "";
  const out = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

// True when the coach form may be shown / staff login may proceed:
// gate off (unset) OR the request carries a valid entry cookie.
export function isCoachEntryAllowed(req, env = process.env) {
  const secret = getCoachLoginSecretPath(env);
  if (!secret) return true;
  const presented = parseCookies(req)[COACH_ENTRY_COOKIE];
  if (!presented) return false;
  return timingSafeStringEqual(presented, entryToken(secret));
}

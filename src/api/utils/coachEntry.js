// Coach entry: the coach opens the fixed short path /zc, which sets an
// httpOnly cookie and lands on /login, where the coach form then shows.
// The client login page has no coach button, and staff email login
// refuses without the entry cookie, so the coach password alone cannot
// be used from the public login page. No environment setting is needed:
// /zc works out of the box. This hides the door from clients and casual
// probing; the real protection stays the coach password + rate limiter.

export const COACH_ENTRY_PATH = "zc";
export const COACH_ENTRY_COOKIE = "coach_entry";
const COACH_ENTRY_COOKIE_VALUE = "zc-entry-v1";

export function isCoachEntryPath(candidate) {
  return candidate === COACH_ENTRY_PATH;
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

export function coachEntryCookieValue() {
  return COACH_ENTRY_COOKIE_VALUE;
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

// True only when the request carries the entry cookie set by visiting /zc.
export function isCoachEntryAllowed(req) {
  return parseCookies(req)[COACH_ENTRY_COOKIE] === COACH_ENTRY_COOKIE_VALUE;
}

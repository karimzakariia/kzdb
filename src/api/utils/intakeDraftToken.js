import crypto from "node:crypto";

const PURPOSE = "intake-draft:v1";

/** Proof that the holder is the visitor who started this intake draft. Bound to one account. */
export function issueIntakeDraftToken(user) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("FATAL: JWT_SECRET environment variable is not defined");
  const created = user.createdAt || user.created_at;
  return crypto
    .createHmac("sha256", secret)
    .update(`${PURPOSE}:${user.id}:${created ? new Date(created).getTime() : ""}`)
    .digest("base64url");
}

export function isValidIntakeDraftToken(user, token) {
  if (!user?.id || typeof token !== "string" || !token) return false;
  const expected = Buffer.from(issueIntakeDraftToken(user));
  const given = Buffer.from(token);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

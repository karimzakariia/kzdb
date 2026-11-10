// B28 (P13 / K4): server mirror of frontend/src/config/payment-channels.js —
// the same four channels, the same legacy readings. Keep the two lists in
// sync (test/batch28-subscription-lifecycle.test.js pins them equal).
export const PAYMENT_CHANNEL_IDS = ["CASH", "VCASH", "INSTAPAY", "VISA"];

export function normalizePaymentChannel(value) {
  if (value === undefined || value === null) return null;
  const v = String(value).trim().toUpperCase();
  if (!v) return null;
  if (v === "VODAFONE_CASH") return "VCASH";
  if (v === "CARD") return "VISA";
  if (PAYMENT_CHANNEL_IDS.includes(v)) return v;
  return null;
}

// B28 (P13 / K4): the creation modal sends the marketing codes (MAX_4M,
// ELITE_4M, MAX_8M, ELITE_8M) while the server's PACKAGE_CONFIG only knows
// the canonical codes. Canonicalise at the boundary so the stored code
// always resolves to a real package (right tier, right duration) instead of
// falling back to ELITE in the overview. Unknown codes pass through
// untouched — the overview's ELITE fallback stays the backstop, and no
// price is ever changed here.
export const PACKAGE_CODE_ALIASES = {
  MAX_4M: "MAX_3_PLUS_1",
  ELITE_4M: "ELITE_3_PLUS_1",
  MAX_8M: "MAX_6M_PLUS_2",
  ELITE_8M: "ELITE_6M_PLUS_2",
};

export function canonicalizePackageCode(value) {
  if (value === undefined || value === null) return value;
  const v = String(value).trim().toUpperCase();
  return PACKAGE_CODE_ALIASES[v] || value;
}

// The duration the modal sends (base + bonus days) is the subscription's
// duration; a missing or absurd value keeps the old 120-day default.
export function resolveSubscriptionDays(value, fallbackDays = 120) {
  const n = Number(value);
  if (Number.isFinite(n) && n >= 1 && n <= 366) return Math.floor(n);
  return fallbackDays;
}

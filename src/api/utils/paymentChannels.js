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

// The package codes and their aliases live with the catalogue.
export { PACKAGE_CODE_ALIASES, canonicalizePackageCode } from "../services/packageCatalog.js";

// The duration the modal sends (base + bonus days) is the subscription's
// duration; a missing or absurd value keeps the old 120-day default.
export function resolveSubscriptionDays(value, fallbackDays = 120) {
  const n = Number(value);
  // The longest package is three years plus gifts.
  if (Number.isFinite(n) && n >= 1 && n <= 1200) return Math.floor(n);
  return fallbackDays;
}

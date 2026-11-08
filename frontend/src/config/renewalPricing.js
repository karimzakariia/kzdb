// Single source of truth for renewal prices (B16-1).
//
// The client self-service renewal page and the coach renewal modal used to
// carry the same six prices in two separate tables. Both now import this
// table; no other file defines renewal prices and no price changed.
//
// Reconciliation of the two old shapes:
// - The page keyed by months (4/2/1) and carried a label and day count per
//   duration; those live here as `months`, `label` and `days`.
// - The modal keyed by preset ('4_MONTHS'/'2_MONTHS'/'1_MONTH') and carried
//   prices only; those are the canonical keys here.
// - The modal's own duration labels ('4 شهور (الباقة الأساسية)' etc.) and
//   day counts are display strings it derives separately; they were never
//   part of its price table and are left untouched in the modal.
// - The separate new-subscription prices in config/subscription-tiers.js
//   (different amounts, bonus-month offers) are NOT renewal prices and are
//   intentionally not part of this table.
export const RENEWAL_PRICING_MATRIX = Object.freeze({
  '4_MONTHS': Object.freeze({
    MAX: 6000,
    ELITE: 4500,
    label: '4 شهور (الباقة الأساسية الكاملة)',
    days: 120,
    months: 4,
  }),
  '2_MONTHS': Object.freeze({
    MAX: 3500,
    ELITE: 2800,
    label: 'شهرين (نصف باقة)',
    days: 60,
    months: 2,
  }),
  '1_MONTH': Object.freeze({
    MAX: 2000,
    ELITE: 1600,
    label: 'شهر واحد (تجديد شهري)',
    days: 30,
    months: 1,
  }),
});

// Month-count key (client page) -> preset key (coach modal).
export const RENEWAL_PRESET_BY_MONTHS = Object.freeze({
  4: '4_MONTHS',
  2: '2_MONTHS',
  1: '1_MONTH',
});

// Historic fallback price for an unknown duration/tier selection:
// the 4-month MAX price, exactly as both screens used before.
export const RENEWAL_DEFAULT_PRICE_EGP = RENEWAL_PRICING_MATRIX['4_MONTHS'].MAX;

export function getRenewalPrice(preset, tier) {
  return RENEWAL_PRICING_MATRIX[preset]?.[tier];
}

export function getRenewalPriceByMonths(months, tier) {
  const preset = RENEWAL_PRESET_BY_MONTHS[months];
  return preset ? RENEWAL_PRICING_MATRIX[preset]?.[tier] : undefined;
}

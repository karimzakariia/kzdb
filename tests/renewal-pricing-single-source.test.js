/**
 * B16-1: renewal prices have exactly ONE definition.
 *
 * The client self-service renewal page (numeric month keys 4/2/1, with a
 * label and day count per duration) and the coach renewal modal (string
 * preset keys '4_MONTHS'/'2_MONTHS'/'1_MONTH', prices only) used to carry
 * the same six prices in two separate tables. Both now import the single
 * shared table in frontend/src/config/renewalPricing.js. No price changes:
 * every served price and every label/day count is identical to before.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  RENEWAL_PRICING_MATRIX,
  RENEWAL_PRESET_BY_MONTHS,
  RENEWAL_DEFAULT_PRICE_EGP,
  getRenewalPrice,
  getRenewalPriceByMonths,
} from '../frontend/src/config/renewalPricing.js';

const pageSource = readFileSync('frontend/src/pages/ClientOnlineRenewal.jsx', 'utf8');
const modalSource = readFileSync('frontend/src/components/modals/FlexibleRenewalModal.jsx', 'utf8');

describe('B16-1: one shared renewal price table, no price change', () => {
  it('serves the same six prices as before the dedup', () => {
    expect(RENEWAL_PRICING_MATRIX['4_MONTHS']).toMatchObject({ MAX: 6000, ELITE: 4500 });
    expect(RENEWAL_PRICING_MATRIX['2_MONTHS']).toMatchObject({ MAX: 3500, ELITE: 2800 });
    expect(RENEWAL_PRICING_MATRIX['1_MONTH']).toMatchObject({ MAX: 2000, ELITE: 1600 });
  });

  it('keeps the client page label and day count per duration', () => {
    expect(RENEWAL_PRICING_MATRIX['4_MONTHS']).toMatchObject({
      label: '4 شهور (الباقة الأساسية الكاملة)',
      days: 120,
      months: 4,
    });
    expect(RENEWAL_PRICING_MATRIX['2_MONTHS']).toMatchObject({
      label: 'شهرين (نصف باقة)',
      days: 60,
      months: 2,
    });
    expect(RENEWAL_PRICING_MATRIX['1_MONTH']).toMatchObject({
      label: 'شهر واحد (تجديد شهري)',
      days: 30,
      months: 1,
    });
  });

  it('resolves the same price from either consumer key shape', () => {
    // Coach modal shape: preset key + tier.
    expect(getRenewalPrice('4_MONTHS', 'MAX')).toBe(6000);
    expect(getRenewalPrice('2_MONTHS', 'ELITE')).toBe(2800);
    expect(getRenewalPrice('1_MONTH', 'MAX')).toBe(2000);
    // Client page shape: months + tier.
    expect(getRenewalPriceByMonths(4, 'ELITE')).toBe(4500);
    expect(getRenewalPriceByMonths(2, 'MAX')).toBe(3500);
    expect(getRenewalPriceByMonths(1, 'ELITE')).toBe(1600);
    expect(getRenewalPriceByMonths(3, 'MAX')).toBeUndefined();
    expect(RENEWAL_PRESET_BY_MONTHS).toEqual({ 4: '4_MONTHS', 2: '2_MONTHS', 1: '1_MONTH' });
  });

  it('keeps the historic default price (4-month MAX) for an unknown selection', () => {
    expect(RENEWAL_DEFAULT_PRICE_EGP).toBe(6000);
  });

  it('both components import the shared table instead of defining prices', () => {
    expect(pageSource).toContain("from '../config/renewalPricing'");
    expect(modalSource).toContain("from '../../config/renewalPricing'");
    // No price-table literal left in either component.
    expect(pageSource).not.toMatch(/MAX:\s*(6000|4500|3500|2800|2000|1600)/);
    expect(modalSource).not.toMatch(/MAX:\s*(6000|4500|3500|2800|2000|1600)/);
    expect(pageSource).not.toMatch(/ELITE:\s*(6000|4500|3500|2800|2000|1600)/);
    expect(modalSource).not.toMatch(/ELITE:\s*(6000|4500|3500|2800|2000|1600)/);
    expect(modalSource).not.toContain('RENEWAL_PRICING_MATRIX = {');
  });
});

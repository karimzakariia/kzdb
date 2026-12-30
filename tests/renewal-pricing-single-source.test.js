/**
 * B16-1, carried into step 3: renewal prices have exactly ONE definition. It is now the package
 * catalogue the coach edits; its first-boot values are the six prices the old shared table served.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { DEFAULT_PACKAGES, renewalPriceOf, resolvePackageFrom } from '../src/api/services/packageCatalog.js';

const pageSource = readFileSync('frontend/src/pages/ClientOnlineRenewal.jsx', 'utf8');
const modalSource = readFileSync('frontend/src/components/modals/FlexibleRenewalModal.jsx', 'utf8');
const price = (code) => renewalPriceOf(resolvePackageFrom(code, DEFAULT_PACKAGES));

describe('B16-1: one renewal price source, no price change', () => {
  it('serves the same six renewal prices as before', () => {
    expect([price('MAX_4M'), price('ELITE_4M')]).toEqual([6000, 4500]);
    expect([price('MAX_2M'), price('ELITE_2M')]).toEqual([3500, 2800]);
    expect([price('MAX_1M'), price('ELITE_1M')]).toEqual([2000, 1600]);
  });

  it('keeps the day count per duration', () => {
    const days = (code) => resolvePackageFrom(code, DEFAULT_PACKAGES).total_days;
    expect([days('MAX_4M'), days('MAX_2M'), days('MAX_1M'), days('MAX_8M'), days('MAX_YEARLY')]).toEqual([120, 60, 30, 240, 365]);
  });

  it('neither screen defines its own price table', () => {
    expect(pageSource).toContain('usePublicSettings');
    expect(modalSource).toContain('usePublicSettings');
    for (const source of [pageSource, modalSource]) {
      expect(source).not.toContain('renewalPricing');
      expect(source).not.toMatch(/(MAX|ELITE):\s*(6000|4500|3500|2800|2000|1600)/);
    }
  });
});

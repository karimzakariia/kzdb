// Batch 35 (Karim, 2026-11-22): the intake form must pre-select the regular
// option (OTHER = no religious fasting) for the religion field, and must
// never block submission with the "choose a religion" alert. Clients who do
// fast can still change the selection in the nutrition step.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { EMPTY_MASTER_INTAKE } from '../frontend/src/pages/FullIntakeForm.template.js';

describe('batch35: religion defaults to the regular option', () => {
  it('empty intake starts with religion = OTHER (regular, no religious fasting)', () => {
    expect(EMPTY_MASTER_INTAKE.religion).toBe('OTHER');
  });

  it('the intake form no longer blocks submission on a missing religion', () => {
    const src = readFileSync(new URL('../frontend/src/pages/FullIntakeForm.jsx', import.meta.url), 'utf8');
    expect(src.includes('يرجى اختيار الديانة')).toBe(false);
  });
});

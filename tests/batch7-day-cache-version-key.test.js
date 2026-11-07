import { describe, it, expect } from 'vitest';
import { computeProgramVersionKey } from '../frontend/src/pages/ClientInteractiveApp/hooks/useClientInteractiveData.js';

// Batch 7 (#16): a new cycle creates a new program row whose version restarts
// at 1, so the version alone cannot tell two cycles apart. The day-cache
// version key must include the program id so a new row always invalidates
// the per-day caches while the same row keeps them.

describe('computeProgramVersionKey (day-cache version key)', () => {
  it('returns DIFFERENT keys for two different program_ids at equal version', () => {
    const oldCycle = computeProgramVersionKey({ version: 1, program_id: 101 });
    const newCycle = computeProgramVersionKey({ version: 1, program_id: 202 });
    expect(oldCycle).not.toBe(newCycle);
  });

  it('returns the SAME key for the same program_id at the same version', () => {
    const first = computeProgramVersionKey({ version: 1, program_id: 101 });
    const second = computeProgramVersionKey({ version: 1, program_id: 101 });
    expect(first).toBe(second);
  });

  it('returns a DIFFERENT key when the same program row is edited (version bumped)', () => {
    const before = computeProgramVersionKey({ version: 1, program_id: 101 });
    const after = computeProgramVersionKey({ version: 2, program_id: 101 });
    expect(before).not.toBe(after);
  });

  it('falls back to the version-only key when no program_id is present', () => {
    expect(computeProgramVersionKey({ version: 3 })).toBe('3');
    expect(computeProgramVersionKey({})).toBe('v1');
  });

  it('uses master_program.version when the top-level version is missing', () => {
    const key = computeProgramVersionKey({ master_program: { version: 2 }, program_id: 55 });
    expect(key).toBe('2:55');
  });

  it('distinguishes two program rows even when version and updated_at are missing', () => {
    const a = computeProgramVersionKey({ program_id: 101 });
    const b = computeProgramVersionKey({ program_id: 202 });
    expect(a).not.toBe(b);
  });
});

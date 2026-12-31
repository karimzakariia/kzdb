/**
 * C37 (batch 25): the coach review page's "/10" cells and recovery
 * composite read energy/sleep from the stored biofeedback.
 *
 * The page used to render safeBio.energy / safeBio.sleep — keys the server
 * never stored (it stores the engine trio energy_level / sleep_quality,
 * 1-5) — so both cells showed "/10" empty. It now reads the sent 1-10
 * values (energy_10 / sleep_10), and the recovery composite reads
 * energy_level instead of energy_in_gym (an input alias the server never
 * stores, which made the composite a constant 4).
 */
import { describe, it, expect } from 'vitest';
import {
  biofeedbackDisplay10,
  biofeedbackEngineTrio,
} from '../frontend/src/utils/checkinBiofeedbackDisplay.js';

// A row stored after the C37 server fix, from a form that sent 8/10 + 8/10.
const STORED_AFTER_FIX = {
  hunger_level: 3,
  energy_level: 4,
  sleep_quality: 4,
  energy_10: 8,
  sleep_10: 8,
  sleep_hours: 7,
  stress_level: 3,
};

// A row stored before C37: engine trio only, the 1-10 values are gone.
const STORED_BEFORE_FIX = {
  hunger_level: 3,
  energy_level: 4,
  sleep_quality: 4,
  sleep_hours: 7,
  stress_level: 3,
};

describe('biofeedbackDisplay10 (C37)', () => {
  it('shows the sent 8/10 energy and 8/10 sleep', () => {
    expect(biofeedbackDisplay10(STORED_AFTER_FIX)).toEqual({ energy: 8, sleep: 8 });
  });

  it('shows nothing (null) for a pre-fix row instead of inventing a value', () => {
    expect(biofeedbackDisplay10(STORED_BEFORE_FIX)).toEqual({ energy: null, sleep: null });
  });

  it('shows nothing for a missing biofeedback object', () => {
    expect(biofeedbackDisplay10(null)).toEqual({ energy: null, sleep: null });
    expect(biofeedbackDisplay10(undefined)).toEqual({ energy: null, sleep: null });
    expect(biofeedbackDisplay10({})).toEqual({ energy: null, sleep: null });
  });

  it('keeps the page placeholder shape (energy/sleep keys) working', () => {
    expect(biofeedbackDisplay10({ energy: 4, sleep: 4, hunger: 3 })).toEqual({ energy: 4, sleep: 4 });
  });

  it('never mixes the engine trio into the /10 cells', () => {
    // A sent 7/10 maps to engine 4; the cell must not show 4/10.
    expect(biofeedbackDisplay10({ energy_level: 4, sleep_quality: 4, energy_10: 7, sleep_10: 9 }))
      .toEqual({ energy: 7, sleep: 9 });
  });
});

describe('biofeedbackEngineTrio (C37)', () => {
  it('reads the stored energy_level for the recovery composite', () => {
    // Sent energy 2/10 -> engine 1: the old read (energy_in_gym) would
    // have returned the constant fallback 4.
    expect(biofeedbackEngineTrio({ energy_level: 1, sleep_quality: 2, hunger_level: 3, stress_level: 4 }))
      .toEqual({ sleep: 2, energy: 1, hunger: 3, stress: 4 });
  });

  it('reads the stored trio of a post-fix row unchanged', () => {
    expect(biofeedbackEngineTrio(STORED_AFTER_FIX)).toEqual({ sleep: 4, energy: 4, hunger: 3, stress: 3 });
  });

  it('returns unknown, never a default, for a missing biofeedback object', () => {
    expect(biofeedbackEngineTrio(null)).toEqual({ sleep: null, energy: null, hunger: null, stress: null });
    expect(biofeedbackEngineTrio({})).toEqual({ sleep: null, energy: null, hunger: null, stress: null });
  });

  it('still honours the legacy energy_in_gym alias when energy_level is absent', () => {
    expect(biofeedbackEngineTrio({ energy_in_gym: 2, sleep_quality: 4 }).energy).toBe(2);
  });
});

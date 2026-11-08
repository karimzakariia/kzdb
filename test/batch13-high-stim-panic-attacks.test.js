import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SUPPLEMENT_REGISTRY,
  evaluateSingleSupplement,
  evaluateClinicalSupplementSafety
} from '../src/execution-engines/clinical-supplement-safety-engine.js';
import { auditPlanPreflightQuality } from '../src/execution-engines/plan-quality-preflight-shield.js';

// B13-4: PANIC_ATTACKS must carry the same high-stim pre-workout
// contraindication as ANXIETY_DISORDER / DEPRESSION_ANXIETY.
// Yohimbine already blocks PANIC_ATTACKS; high-stim pre-workout does not,
// so a panic-attacks client is served a high-dose stimulant the engine
// would block for the other two anxiety codes.
// Engine-only test: no DB resources, no users, no phone needed.
// On base afca2bf tests 1, 2, 3 and 5 FAIL (HIGH_STIM evaluates SAFE for a
// PANIC_ATTACKS client); the invariants test passes on base too.

function stimPlan() {
  return {
    client: { weight_kg: 80, medical_conditions: ['PANIC_ATTACKS'] },
    training_plan: {
      days: [
        { exercises: [{ sets: 3, target_muscle: 'chest' }, { sets: 3, target_muscle: 'back' }, { sets: 3, target_muscle: 'legs' }] },
        { exercises: [{ sets: 3, target_muscle: 'chest' }] },
        { exercises: [{ sets: 3, target_muscle: 'back' }] }
      ]
    },
    nutrition_plan: { target_calories: 2000, target_protein: 160, hydration_liters: 3.5, meals: [{}, {}] },
    supplements_plan: ['HIGH_STIM_PREWORKOUT']
  };
}

test('B13-4: PANIC_ATTACKS blocks high-stim pre-workout', () => {
  const res = evaluateSingleSupplement('HIGH_STIM_PREWORKOUT', {
    medicalConditions: ['PANIC_ATTACKS']
  });
  assert.strictEqual(res.safety_status, 'CONTRAINDICATED');
  assert.strictEqual(res.severity, 'CRITICAL');
  assert.ok(res.trigger_factors.some((f) => f.includes('PANIC_ATTACKS')));
  // Existing registry action: ban the high-stim product, substitute a
  // moderate coffee or a caffeine-free pump product. No new advice invented.
  assert.strictEqual(
    res.action_required_ar,
    SUPPLEMENT_REGISTRY.HIGH_STIM_PREWORKOUT.action_on_contraindication_ar
  );
});

test('B13-4: batch evaluation flags both stimulants for a PANIC_ATTACKS client', () => {
  const batch = evaluateClinicalSupplementSafety({
    supplements: ['HIGH_STIM_PREWORKOUT', 'YOHIMBINE', 'CREATINE'],
    medicalConditions: ['PANIC_ATTACKS']
  });
  assert.strictEqual(batch.overall_status, 'CONTRAINDICATED');
  assert.strictEqual(batch.is_fully_safe, false);
  assert.strictEqual(batch.contraindicated_count, 2);
  assert.strictEqual(batch.safe_count, 1); // Creatine stays safe.
});

test('B13-4: preflight shield blocks a plan serving high-stim to a PANIC_ATTACKS client', () => {
  const audit = auditPlanPreflightQuality({ program: stimPlan() });
  assert.strictEqual(audit.status, 'BLOCKED_CRITICAL_RISKS');
  assert.strictEqual(audit.is_deployable, false);
  assert.strictEqual(audit.summary.supplement_score, 0);
  assert.ok(audit.blockers.length > 0);
});

test('B13-4: invariants — existing blocks hold, unrelated supplements stay safe', () => {
  // Existing anxiety-code blocks are unchanged.
  assert.strictEqual(
    evaluateSingleSupplement('HIGH_STIM_PREWORKOUT', { medicalConditions: ['ANXIETY_DISORDER'] }).safety_status,
    'CONTRAINDICATED'
  );
  assert.strictEqual(
    evaluateSingleSupplement('HIGH_STIM_PREWORKOUT', { medicalConditions: ['DEPRESSION_ANXIETY'] }).safety_status,
    'CONTRAINDICATED'
  );
  assert.strictEqual(
    evaluateSingleSupplement('YOHIMBINE', { medicalConditions: ['PANIC_ATTACKS'] }).safety_status,
    'CONTRAINDICATED'
  );
  // A client with no condition is unaffected.
  assert.strictEqual(
    evaluateSingleSupplement('HIGH_STIM_PREWORKOUT', { medicalConditions: ['NONE'] }).safety_status,
    'SAFE'
  );
  // PANIC_ATTACKS blocks only the two stimulants: creatine, magnesium
  // and vitamin D3+K2 stay safe for the same client.
  for (const code of ['CREATINE', 'MAGNESIUM_GLYCINATE', 'VITAMIN_D3_K2']) {
    assert.strictEqual(
      evaluateSingleSupplement(code, { medicalConditions: ['PANIC_ATTACKS'] }).safety_status,
      'SAFE',
      `${code} must stay SAFE for a PANIC_ATTACKS client`
    );
  }
  // Matching is case-insensitive (engine normalizes), as for every other code.
  assert.strictEqual(
    evaluateSingleSupplement('HIGH_STIM_PREWORKOUT', { medicalConditions: ['panic_attacks'] }).safety_status,
    'CONTRAINDICATED'
  );
});

test('B13-4: symmetry — all three anxiety codes are blocked for both stimulants', () => {
  // The design claim: after the fix, ANXIETY_DISORDER, DEPRESSION_ANXIETY
  // and PANIC_ATTACKS are each contraindicated for HIGH_STIM_PREWORKOUT
  // and for YOHIMBINE, with no asymmetry left between the two stimulants.
  for (const condition of ['ANXIETY_DISORDER', 'DEPRESSION_ANXIETY', 'PANIC_ATTACKS']) {
    for (const supplement of ['HIGH_STIM_PREWORKOUT', 'YOHIMBINE']) {
      assert.strictEqual(
        evaluateSingleSupplement(supplement, { medicalConditions: [condition] }).safety_status,
        'CONTRAINDICATED',
        `${condition} must block ${supplement}`
      );
    }
  }
});

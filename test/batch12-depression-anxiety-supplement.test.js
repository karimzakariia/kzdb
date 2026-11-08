import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SUPPLEMENT_REGISTRY,
  evaluateSingleSupplement,
  evaluateClinicalSupplementSafety
} from '../src/execution-engines/clinical-supplement-safety-engine.js';
import { auditPlanPreflightQuality } from '../src/execution-engines/plan-quality-preflight-shield.js';

// B12-3: the declared intake code DEPRESSION_ANXIETY must carry the same
// stimulant contraindication as ANXIETY_DISORDER / PANIC_ATTACKS.
// Engine-only test: no DB resources, no users, no phone needed.
// On base e39be8f the first four tests FAIL (both supplements evaluate SAFE
// for a DEPRESSION_ANXIETY client); the invariants test passes on base too.

function stimPlan() {
  return {
    client: { weight_kg: 80, medical_conditions: ['DEPRESSION_ANXIETY'] },
    training_plan: {
      days: [
        { exercises: [{ sets: 3, target_muscle: 'chest' }, { sets: 3, target_muscle: 'back' }, { sets: 3, target_muscle: 'legs' }] },
        { exercises: [{ sets: 3, target_muscle: 'chest' }] },
        { exercises: [{ sets: 3, target_muscle: 'back' }] }
      ]
    },
    nutrition_plan: { target_calories: 2000, target_protein: 160, hydration_liters: 3.5, meals: [{}, {}] },
    supplements_plan: ['HIGH_STIM_PREWORKOUT', 'YOHIMBINE']
  };
}

test('B12-3: DEPRESSION_ANXIETY blocks high-stim pre-workout', () => {
  const res = evaluateSingleSupplement('HIGH_STIM_PREWORKOUT', {
    medicalConditions: ['DEPRESSION_ANXIETY']
  });
  assert.strictEqual(res.safety_status, 'CONTRAINDICATED');
  assert.strictEqual(res.severity, 'CRITICAL');
  assert.ok(res.trigger_factors.some((f) => f.includes('DEPRESSION_ANXIETY')));
  // Existing registry action: ban the high-stim product, substitute a
  // moderate coffee or a caffeine-free pump product. No new advice invented.
  assert.strictEqual(
    res.action_required_ar,
    SUPPLEMENT_REGISTRY.HIGH_STIM_PREWORKOUT.action_on_contraindication_ar
  );
});

test('B12-3: DEPRESSION_ANXIETY blocks yohimbine', () => {
  const res = evaluateSingleSupplement('YOHIMBINE', {
    medicalConditions: ['DEPRESSION_ANXIETY']
  });
  assert.strictEqual(res.safety_status, 'CONTRAINDICATED');
  assert.strictEqual(res.severity, 'CRITICAL');
  assert.ok(res.trigger_factors.some((f) => f.includes('DEPRESSION_ANXIETY')));
  assert.strictEqual(
    res.action_required_ar,
    SUPPLEMENT_REGISTRY.YOHIMBINE.action_on_contraindication_ar
  );
});

test('B12-3: batch evaluation flags both stimulants for a DEPRESSION_ANXIETY client', () => {
  const batch = evaluateClinicalSupplementSafety({
    supplements: ['HIGH_STIM_PREWORKOUT', 'YOHIMBINE', 'CREATINE'],
    medicalConditions: ['DEPRESSION_ANXIETY']
  });
  assert.strictEqual(batch.overall_status, 'CONTRAINDICATED');
  assert.strictEqual(batch.is_fully_safe, false);
  assert.strictEqual(batch.contraindicated_count, 2);
  assert.strictEqual(batch.safe_count, 1); // Creatine stays safe.
});

test('B12-3: preflight shield blocks a plan serving both stimulants to a DEPRESSION_ANXIETY client', () => {
  const audit = auditPlanPreflightQuality({ program: stimPlan() });
  assert.strictEqual(audit.status, 'BLOCKED_CRITICAL_RISKS');
  assert.strictEqual(audit.is_deployable, false);
  assert.strictEqual(audit.summary.supplement_score, 0);
  assert.ok(audit.blockers.length > 0);
});

test('B12-3: invariants — existing blocks hold, unrelated supplements stay safe', () => {
  // Existing anxiety-code blocks are unchanged.
  assert.strictEqual(
    evaluateSingleSupplement('HIGH_STIM_PREWORKOUT', { medicalConditions: ['ANXIETY_DISORDER'] }).safety_status,
    'CONTRAINDICATED'
  );
  assert.strictEqual(
    evaluateSingleSupplement('YOHIMBINE', { medicalConditions: ['ANXIETY_DISORDER'] }).safety_status,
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
  // DEPRESSION_ANXIETY blocks only the two stimulants: creatine, magnesium
  // and vitamin D3+K2 stay safe for the same client.
  for (const code of ['CREATINE', 'MAGNESIUM_GLYCINATE', 'VITAMIN_D3_K2']) {
    assert.strictEqual(
      evaluateSingleSupplement(code, { medicalConditions: ['DEPRESSION_ANXIETY'] }).safety_status,
      'SAFE',
      `${code} must stay SAFE for a DEPRESSION_ANXIETY client`
    );
  }
  // Matching is case-insensitive (engine normalizes), as for every other code.
  assert.strictEqual(
    evaluateSingleSupplement('HIGH_STIM_PREWORKOUT', { medicalConditions: ['depression_anxiety'] }).safety_status,
    'CONTRAINDICATED'
  );
});

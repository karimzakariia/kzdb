import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PHARMACOLOGICAL_RULES,
  isLevothyroxineMedicationList,
  evaluateInsulinSafety
} from '../src/execution-engines/index.js';

test('1. Levothyroxine Enforces 4-Hour Isolation from Calcium, Iron, Dairy', () => {
  assert.equal(isLevothyroxineMedicationList(['Eltroxin 100mcg']), true);
  const thyroxineRule = PHARMACOLOGICAL_RULES.LEVOTHYROXINE;
  assert.equal(thyroxineRule.isolation_hours, 4);
  assert.ok(thyroxineRule.prohibited_during_window.includes('ألبان'));
  assert.ok(thyroxineRule.prohibited_during_window.includes('مكملات كالسيوم'));
});

test('2. Insulin is still detected', () => {
  assert.equal(evaluateInsulinSafety(['Lantus']).requires_insulin_protocol, true);
  assert.equal(evaluateInsulinSafety(['Glucophage 1000mg']).requires_insulin_protocol, false);
});

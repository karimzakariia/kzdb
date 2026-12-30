import test from 'node:test';
import assert from 'node:assert/strict';

import * as backend from '../src/execution-engines/clinical-supplement-safety-engine.js';
import * as frontend from '../frontend/src/utils/clinicalSupplementSafetyEngine.js';
import { auditPlanPreflightQuality as backendAudit } from '../src/execution-engines/plan-quality-preflight-shield.js';
import { auditPlanPreflightQuality as frontendAudit } from '../frontend/src/utils/planQualityPreflightShield.js';
import { filterSupplementRecommendationsBySafety } from '../src/execution-engines/supplement-safety-filter.js';
import { analyzeBloodworkBiomarkers } from '../src/execution-engines/biomarker-engine.js';

const RETIRED = ['YOHIMBINE', 'BERBERINE', 'ASHWAGANDHA', 'CITRULLINE_MALATE', 'IRON'];
const STORED_NAMES = [
  'Iron Bisglycinate + Vitamin C',
  'Chromium Picolinate + Berberine / Cinnamon Extract',
  'Ashwagandha KSM-66',
  'Citrulline Malate',
  'اليوهمبين وحوارق الدهون القاسية',
  'مكمل الحديد (Ferrous Bisglycinate)',
];

test('retired codes are not offered in the catalog, and nothing else was removed', () => {
  for (const engine of [backend, frontend]) {
    assert.deepEqual(
      engine.getStandardSupplementCatalog().map((s) => s.code),
      ['CREATINE', 'HIGH_STIM_PREWORKOUT', 'HIGH_DOSE_OMEGA3', 'WHEY_PROTEIN', 'MAGNESIUM_GLYCINATE', 'VITAMIN_D3_K2']
    );
  }
});

test('a retired code or stored name is never safe for a healthy client', () => {
  for (const engine of [backend, frontend]) {
    for (const value of [...RETIRED, ...STORED_NAMES, 'berberine']) {
      const res = engine.evaluateSingleSupplement(value);
      assert.equal(res.safety_status, 'CONTRAINDICATED', value);
      assert.match(res.clinical_rationale_ar, /لم يعد متاحاً/);
    }
  }
});

test('the recommendation filter withholds retired codes', () => {
  const result = filterSupplementRecommendationsBySafety({
    recommendations: RETIRED.map((code) => ({ supplement: code, supplement_code: code })),
  });
  assert.deepEqual(result.served_supplements, []);
  assert.deepEqual(result.withheld_supplements.map((w) => w.supplement_code), RETIRED);
});

test('both shield copies block a stored plan and leave it untouched', () => {
  for (const audit of [backendAudit, frontendAudit]) {
    for (const program of [
      { cardio: { supplements: [{ code: 'IRON', name: 'مكمل' }, { code: 'CREATINE' }] } },
      { cardio: { supplements: ['ASHWAGANDHA'] } },
      { supplements_plan: ['YOHIMBINE'] },
    ]) {
      const before = JSON.stringify(program);
      const result = audit({ program });
      assert.equal(result.summary.supplement_score, 0);
      assert.equal(result.is_deployable, false);
      assert.equal(JSON.stringify(program), before);
    }
    const clean = audit({ program: { cardio: { supplements: [{ code: 'CREATINE' }] } } });
    assert.equal(clean.summary.supplement_score, 20);
  }
});

test('biomarker analysis no longer recommends a retired supplement, and keeps food advice', () => {
  const result = analyzeBloodworkBiomarkers({ hba1c_percent: 6.2, ferritin_ng_ml: 12 });
  assert.deepEqual(result.supplement_recommendations, []);
  assert.ok(result.whole_food_interventions.length > 0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { buildMasterEngineV2 } from '../src/master-engine-v2/index.js';
import {
  filterSupplementRecommendationsBySafety,
  normalizeBiomarkersForSupplementSafety,
} from '../src/execution-engines/supplement-safety-filter.js';
import { completeIntake, ASSESSMENT_CONTEXT } from './fixtures/complete-intake.js';

const evaluationContext = Object.freeze({
  system_time: new Date(ASSESSMENT_CONTEXT.assessmentDate).toISOString(),
  assessmentDate: ASSESSMENT_CONTEXT.assessmentDate,
});

const nutritionFoodCatalog = JSON.parse(
  fs.readFileSync(new URL('../data/catalogs/core-global-food-batch-v1.json', import.meta.url), 'utf8')
);

function buildProgramWith({ biomarkers = {}, medications = [], conditions = [] } = {}) {
  const intake = completeIntake();
  const modifiedIntake = {
    ...intake,
    medical: {
      ...intake.medical,
      biomarkers,
      medications,
      conditions,
    },
  };
  return buildMasterEngineV2({
    intake: modifiedIntake,
    evaluationContext,
    nutritionFoodCatalog,
  });
}

function servedSupplementNames(program) {
  const served = program?.supplement_safety?.served_supplements || [];
  return served.map((s) => (typeof s === 'string' ? s : (s?.supplement || '')));
}

test('B23-33: supplement-prohibition list is a live consumer in the recommendation path', async (suite) => {
  await suite.test('1. Retired Berberine is never recommended, and a stored one is withheld (recorded for the coach)', () => {
    const program = buildProgramWith({
      biomarkers: { hba1c_percent: 6.2, fasting_glucose_mg_dl: 115 },
      medications: ['Insulin'],
    });

    assert.ok(
      !program.clinical_safety_shield.supplement_recommendations.some((s) => s.supplement.includes('Berberine')),
      'raw biomarker analysis no longer emits Berberine'
    );
    assert.ok(!servedSupplementNames(program).some((name) => name.includes('Berberine')));

    // A recommendation stored before the retirement is still blocked.
    const result = filterSupplementRecommendationsBySafety({
      recommendations: [{ supplement: 'Chromium Picolinate + Berberine / Cinnamon Extract', supplement_code: 'BERBERINE' }],
    });
    assert.deepEqual(result.served_supplements, []);
    const withheld = result.withheld_supplements;
    assert.equal(withheld.length, 1);
    assert.equal(withheld[0].supplement_code, 'BERBERINE');
    assert.equal(withheld[0].safety_status, 'CONTRAINDICATED');
    assert.ok(withheld[0].trigger_factors.length > 0, 'withheld note carries the trigger for the coach');
    assert.equal(result.overall_status, 'CONTRAINDICATED');
  });

  await suite.test('2. High-dose Omega-3 is withheld for a client on warfarin', () => {
    const program = buildProgramWith({
      biomarkers: { total_cholesterol_mg_dl: 235, triglycerides_mg_dl: 220, ldl_mg_dl: 155 },
      medications: ['Warfarin'],
    });

    assert.ok(
      program.clinical_safety_shield.supplement_recommendations.some((s) => s.supplement.includes('Omega-3')),
      'raw biomarker analysis still emits the Omega-3 recommendation'
    );
    assert.ok(
      !servedSupplementNames(program).some((name) => name.includes('Omega-3')),
      'Omega-3 must not be served to a client on warfarin'
    );
    assert.ok(
      program.supplement_safety.withheld_supplements.some((w) => w.supplement_code === 'HIGH_DOSE_OMEGA3'),
      'withheld note records HIGH_DOSE_OMEGA3 for the coach'
    );
    // The served plan itself carries the filtered list.
    const servedPlanSupplements = (program.nutrition_program?.clinical_supplements || [])
      .map((s) => (typeof s === 'string' ? s : (s?.supplement || '')));
    assert.ok(!servedPlanSupplements.some((name) => name.includes('Omega-3')));
  });

  await suite.test('3. Vitamin D3+K2 is withheld for a client on warfarin', () => {
    const program = buildProgramWith({
      biomarkers: { vitamin_d3_ng_ml: 18 },
      medications: ['Warfarin'],
    });

    assert.ok(
      !servedSupplementNames(program).some((name) => name.includes('Vitamin D3')),
      'Vitamin D3+K2 must not be served to a client on warfarin'
    );
    assert.ok(
      program.supplement_safety.withheld_supplements.some((w) => w.supplement_code === 'VITAMIN_D3_K2'),
      'withheld note records VITAMIN_D3_K2 for the coach'
    );
  });

  await suite.test('4. Safe client keeps all recommendations unchanged', () => {
    const program = buildProgramWith({
      biomarkers: {
        hba1c_percent: 6.2,
        fasting_glucose_mg_dl: 115,
        total_cholesterol_mg_dl: 235,
        triglycerides_mg_dl: 220,
        ldl_mg_dl: 155,
        uric_acid_mg_dl: 8.4,
        vitamin_d3_ng_ml: 18,
        ferritin_ng_ml: 20,
      },
    });

    const raw = program.clinical_safety_shield.supplement_recommendations;
    assert.equal(raw.length, 3, 'all three biomarker recommendations are emitted for this client');
    // Served list is byte-identical to the raw list: no annotation, no drop.
    assert.deepEqual(program.supplement_safety.served_supplements, raw);
    assert.equal(program.supplement_safety.overall_status, 'SAFE');
    assert.deepEqual(program.supplement_safety.withheld_supplements, []);
    assert.deepEqual(program.supplement_safety.caution_supplements, []);
    assert.deepEqual(
      program.nutrition_program.clinical_supplements,
      raw,
      'served plan carries the same three recommendations'
    );
  });

  await suite.test('5. CAUTION items are annotated, not dropped (Omega-3 + Aspirin)', () => {
    const program = buildProgramWith({
      biomarkers: { total_cholesterol_mg_dl: 235, triglycerides_mg_dl: 220, ldl_mg_dl: 155 },
      medications: ['Aspirin'],
    });

    const served = program.supplement_safety.served_supplements;
    const omega = served.find((s) => (s?.supplement || '').includes('Omega-3'));
    assert.ok(omega, 'Omega-3 is still served under CAUTION');
    assert.equal(omega.safety_status, 'CAUTION');
    assert.ok(omega.safety_note_ar, 'CAUTION annotation carries the note');
    assert.ok(
      program.supplement_safety.caution_supplements.some((c) => c.supplement_code === 'HIGH_DOSE_OMEGA3'),
      'caution list records HIGH_DOSE_OMEGA3 for the coach'
    );
    assert.equal(program.supplement_safety.overall_status, 'CAUTION');
    assert.deepEqual(program.supplement_safety.withheld_supplements, []);
  });

  await suite.test('6. Non-registry items pass through unchanged (Tart Cherry)', () => {
    const program = buildProgramWith({
      biomarkers: { uric_acid_mg_dl: 8.4 },
    });

    const raw = program.clinical_safety_shield.supplement_recommendations;
    assert.equal(raw.length, 1);
    assert.ok(raw[0].supplement.includes('Tart Cherry'));
    assert.deepEqual(program.supplement_safety.served_supplements, raw);
    assert.equal(program.supplement_safety.overall_status, 'SAFE');
  });

  await suite.test('7. Withheld items are visible to the coach at the top level (survives plan withholding)', () => {
    const program = buildProgramWith({
      biomarkers: { total_cholesterol_mg_dl: 235, triglycerides_mg_dl: 220, ldl_mg_dl: 155 },
      medications: ['Warfarin'],
    });

    // The supplement_safety record sits on the top-level program object,
    // next to biomarker_analysis — it is NOT inside nutrition_program, so
    // the coach sees it even when the plan itself is withheld for review.
    assert.ok(program.supplement_safety, 'top-level supplement_safety present');
    assert.ok(
      program.supplement_safety.withheld_supplements.some((w) => w.supplement_code === 'HIGH_DOSE_OMEGA3'),
      'coach sees the withheld Omega-3 with its reason'
    );
    assert.ok(
      !program.supplement_safety.served_supplements.some((s) => (s?.supplement || '').includes('Omega-3')),
      'served list (top level) carries no Omega-3'
    );
  });
});

test('B23-33: filter unit — the class of bug, not just the named items', async (suite) => {
  await suite.test('Ashwagandha is withheld for rheumatoid arthritis (the brief example)', () => {
    const result = filterSupplementRecommendationsBySafety({
      recommendations: [
        { supplement: 'Ashwagandha KSM-66', supplement_code: 'ASHWAGANDHA', dosage: '300 - 600 mg daily' },
        { supplement: 'Tart Cherry Extract + Vitamin C (500mg)', dosage: '500 - 1000 mg daily' },
      ],
      medicalConditions: ['RHEUMATOID_ARTHRITIS'],
    });

    assert.equal(result.overall_status, 'CONTRAINDICATED');
    assert.equal(result.served_supplements.length, 1);
    assert.ok(result.served_supplements[0].supplement.includes('Tart Cherry'));
    assert.equal(result.withheld_supplements.length, 1);
    assert.equal(result.withheld_supplements[0].supplement_code, 'ASHWAGANDHA');
  });

  await suite.test('Magnesium Glycinate is withheld in severe renal failure (check-in surface, same net)', () => {
    const result = filterSupplementRecommendationsBySafety({
      recommendations: [
        { supplement: 'Magnesium Bisglycinate', supplement_code: 'MAGNESIUM_GLYCINATE', dosage: '200 - 400 mg' },
      ],
      medicalConditions: ['SEVERE_RENAL_FAILURE'],
    });

    assert.equal(result.overall_status, 'CONTRAINDICATED');
    assert.deepEqual(result.served_supplements, []);
    assert.equal(result.withheld_supplements[0].supplement_code, 'MAGNESIUM_GLYCINATE');
  });

  await suite.test('Biomarker rules fire through the alias map (Creatine at eGFR 40); retired Iron stays withheld', () => {
    for (const biomarkers of [{ egfr: 40 }, { egfr_ml_min: 40 }]) {
      const creatine = filterSupplementRecommendationsBySafety({
        recommendations: [{ supplement: 'Creatine', supplement_code: 'CREATINE' }],
        biomarkers,
      });
      assert.equal(creatine.withheld_supplements[0].supplement_code, 'CREATINE');
    }

    const byBareKey = filterSupplementRecommendationsBySafety({
      recommendations: [{ supplement: 'Iron Bisglycinate + Vitamin C', supplement_code: 'IRON' }],
      biomarkers: { ferritin: 350 },
    });
    assert.equal(byBareKey.withheld_supplements[0].supplement_code, 'IRON');

    const bySuffixedKey = filterSupplementRecommendationsBySafety({
      recommendations: [{ supplement: 'Iron Bisglycinate + Vitamin C', supplement_code: 'IRON' }],
      biomarkers: { ferritin_ng_ml: 350 },
    });
    assert.equal(bySuffixedKey.withheld_supplements[0].supplement_code, 'IRON');
    assert.deepEqual(normalizeBiomarkersForSupplementSafety({ ferritin_ng_ml: 350 }), { ferritin: 350 });
  });

  await suite.test('Empty input evaluates SAFE with nothing served or withheld', () => {
    const result = filterSupplementRecommendationsBySafety({ recommendations: [] });
    assert.equal(result.overall_status, 'SAFE');
    assert.equal(result.evaluated_count, 0);
    assert.deepEqual(result.served_supplements, []);
    assert.deepEqual(result.withheld_supplements, []);
  });
});

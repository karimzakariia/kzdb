/**
 * Supplement Safety Filter (B23-33)
 *
 * The clinical supplement-prohibition registry
 * (clinical-supplement-safety-engine.js) existed with no live consumer in
 * the recommendation path: the biomarker engine emitted supplement
 * recommendations from biomarker numbers alone, and the master engine put
 * them straight into the served plan unchecked. This module is the choke
 * point — every biomarker recommendation passes through it before it can
 * reach the served plan.
 *
 * Evaluation is by REGISTRY CODE, never by free-text matching. The
 * registry's own matcher misses two of the four registry-relevant
 * recommendations as display strings ('Pure Omega-3 Fish Oil (High
 * EPA/DHA)' has no 'HIGH DOSE' substring; 'Vitamin D3 + K2 (MK-7)' does
 * not contain 'VITAMIN D3 K2'), so each recommendation carries its
 * registry code from the source (biomarker-engine.js `supplement_code`).
 * Items without a code (e.g. Tart Cherry — no registry entry) evaluate as
 * UNKNOWN and pass through untouched.
 *
 * CONTRAINDICATED items are withheld from the served list and recorded
 * for the coach (what was withheld and why — the coach must see it, the
 * client must not receive the item). CAUTION items are served, annotated
 * with their caution — never dropped.
 */

import { evaluateClinicalSupplementSafety } from './clinical-supplement-safety-engine.js';

// Registry biomarker keys the safety engine understands, with the
// intake/biomarker key aliases that feed them (first hit wins). The
// biomarker engine and the intake use suffixed keys (egfr_ml_min,
// ferritin_ng_ml, vitamin_d3_ng_ml, ...); the registry rules use the
// bare keys (egfr, ferritin, vitamin_d, ...).
const BIOMARKER_KEY_ALIASES = {
  egfr: ['egfr', 'egfr_ml_min'],
  creatinine: ['creatinine', 'creatinine_mg_dl'],
  ferritin: ['ferritin', 'ferritin_ng_ml'],
  calcium: ['calcium', 'calcium_mg_dl'],
  vitamin_d: ['vitamin_d', 'vitamin_d3', 'vitamin_d3_ng_ml', 'vitamin_d_ng_ml'],
  tsh: ['tsh'],
  magnesium: ['magnesium', 'magnesium_mg_dl'],
  inr: ['inr'],
  systolic_bp: ['systolic_bp'],
  diastolic_bp: ['diastolic_bp'],
  fasting_glucose: ['fasting_glucose', 'fasting_glucose_mg_dl'],
};

export function normalizeBiomarkersForSupplementSafety(rawBiomarkers = {}) {
  const out = {};
  if (!rawBiomarkers || typeof rawBiomarkers !== 'object') return out;
  for (const [registryKey, aliases] of Object.entries(BIOMARKER_KEY_ALIASES)) {
    for (const alias of aliases) {
      const val = rawBiomarkers[alias];
      if (val !== undefined && val !== null && val !== '') {
        const num = Number(val);
        if (Number.isFinite(num)) out[registryKey] = num;
        break;
      }
    }
  }
  return out;
}

export function filterSupplementRecommendationsBySafety({
  recommendations = [],
  medicalConditions = [],
  activeMedications = [],
  biomarkers = {},
  weightKg = null,
} = {}) {
  const list = Array.isArray(recommendations) ? recommendations : [];
  // Evaluate by code: each recommendation's registry code (or its display
  // string when it has no code — those evaluate UNKNOWN and pass through).
  const codes = list.map((rec) => {
    if (typeof rec === 'string') return rec;
    return rec?.supplement_code || rec?.supplement || '';
  });
  const safety = evaluateClinicalSupplementSafety({
    supplements: codes,
    medicalConditions,
    activeMedications,
    biomarkers: normalizeBiomarkersForSupplementSafety(biomarkers),
    weightKg: Number.isFinite(Number(weightKg)) && Number(weightKg) > 0 ? Number(weightKg) : 75,
  });

  const servedSupplements = [];
  const withheldSupplements = [];
  const cautionSupplements = [];
  list.forEach((rec, index) => {
    const evaluation = safety.evaluations[index];
    const displayName = typeof rec === 'string' ? rec : (rec?.supplement || rec?.supplement_code || '');
    if (!evaluation || evaluation.safety_status === 'SAFE' || evaluation.safety_status === 'UNKNOWN') {
      servedSupplements.push(rec);
      return;
    }
    if (evaluation.safety_status === 'CONTRAINDICATED') {
      withheldSupplements.push({
        supplement: displayName,
        supplement_code: evaluation.supplement_code,
        safety_status: 'CONTRAINDICATED',
        reason_ar: evaluation.clinical_rationale_ar,
        trigger_factors: evaluation.trigger_factors || [],
        action_required_ar: evaluation.action_required_ar,
      });
      return;
    }
    // CAUTION: served, annotated — never dropped.
    cautionSupplements.push({
      supplement: displayName,
      supplement_code: evaluation.supplement_code,
      safety_status: 'CAUTION',
      reason_ar: evaluation.clinical_rationale_ar,
      trigger_factors: evaluation.trigger_factors || [],
      action_required_ar: evaluation.action_required_ar,
    });
    servedSupplements.push({
      ...(typeof rec === 'object' && rec !== null ? rec : { supplement: displayName }),
      safety_status: 'CAUTION',
      safety_note_ar: (evaluation.trigger_factors || []).join('؛ ') || evaluation.action_required_ar,
    });
  });

  return {
    overall_status: safety.overall_status,
    evaluated_count: list.length,
    served_supplements: servedSupplements,
    withheld_supplements: withheldSupplements,
    caution_supplements: cautionSupplements,
  };
}

// The client's own declared supplements (form ticks), mapped to registry codes. multivitamin has no
// registry entry.
const DECLARED_SUPPLEMENT_CODES = Object.freeze({
  CREATINE: 'CREATINE',
  WHEY_PROTEIN: 'WHEY_PROTEIN',
  OMEGA3: 'HIGH_DOSE_OMEGA3',
  VITAMIN_D: 'VITAMIN_D3_K2',
  MAGNESIUM: 'MAGNESIUM_GLYCINATE',
  PRE_WORKOUT: 'HIGH_STIM_PREWORKOUT',
});

// Canonical condition codes the registry spells differently.
const REGISTRY_CONDITION_ALIASES = Object.freeze({
  HEART_CONDITION: ['HEART_DISEASE'],
  KIDNEY_CONDITION: ['CHRONIC_KIDNEY_DISEASE', 'RENAL_INSUFFICIENCY'],
});

/**
 * Screen what the client says he already takes against his conditions, medications, allergies and
 * bloodwork. Returns only the findings (contraindicated / caution), in the plan's record shape.
 */
export function screenDeclaredSupplements({
  supplements = [],
  medicalConditions = [],
  activeMedications = [],
  allergySubstances = [],
  biomarkers = {},
} = {}) {
  const declared = (Array.isArray(supplements) ? supplements : [])
    .map((s) => String(s || '').trim().toUpperCase())
    .filter((s) => DECLARED_SUPPLEMENT_CODES[s]);
  const conditions = [];
  for (const entry of Array.isArray(medicalConditions) ? medicalConditions : []) {
    const code = String(typeof entry === 'string' ? entry : entry?.conditionCode || entry?.code || entry?.name || '').toUpperCase();
    if (code) conditions.push(code, ...(REGISTRY_CONDITION_ALIASES[code] || []));
  }
  if ((Array.isArray(allergySubstances) ? allergySubstances : []).some((a) => String(a).toUpperCase() === 'MILK')) {
    conditions.push('SEVERE_MILK_ANAPHYLAXIS');
  }
  const meds = (Array.isArray(activeMedications) ? activeMedications : []).map((m) => String(m || '').trim()).filter(Boolean);
  const safety = evaluateClinicalSupplementSafety({
    supplements: declared.map((s) => DECLARED_SUPPLEMENT_CODES[s]),
    medicalConditions: conditions,
    activeMedications: meds,
    biomarkers: normalizeBiomarkersForSupplementSafety(biomarkers),
  });
  const findings = { contraindicated: [], caution: [] };
  safety.evaluations.forEach((evaluation, index) => {
    const bucket = evaluation.safety_status === 'CONTRAINDICATED' ? findings.contraindicated
      : evaluation.safety_status === 'CAUTION' ? findings.caution : null;
    if (!bucket) return;
    bucket.push({
      supplement: declared[index],
      supplement_code: evaluation.supplement_code,
      safety_status: evaluation.safety_status,
      source: 'CLIENT_DECLARED',
      reason_ar: evaluation.clinical_rationale_ar,
      trigger_factors: evaluation.trigger_factors || [],
      action_required_ar: evaluation.action_required_ar,
    });
  });
  return findings;
}

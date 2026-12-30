import { screenDeclaredSupplements } from "../../execution-engines/supplement-safety-filter.js";
import {
  EatingDisorderHistory,
  PlanStatus,
  MovementImpact,
  PregnancyStatus,
  ReviewLevel,
  Scope,
  ScreeningAnswer,
  Stability,
} from "../domain/enums.js";
import {
  constraint,
  emptyRuleResult,
  mergeRuleResults,
  reason,
  reviewFlag,
  statusCandidate,
} from "../domain/rule-result.js";
import { calculateAgeYears } from "../validation/validate-intake.js";

export const HIGH_PAIN_MEDICAL_REVIEW_THRESHOLD = 7;

export function evaluateAgeSafety(input, context) {
  const result = emptyRuleResult();
  const ageYears = calculateAgeYears(input.personal.dateOfBirth, context.assessmentDate);
  // B23-23: there is deliberately NO upper-age block here. The 55 cap lives
  // in serviceScope (the intake gate) only: the engine still serves legacy
  // over-55 clients already in the system (with the Q13 elderly guard), and
  // a block here would stop RC1 (75) and the elderly census clients
  // engine-direct. New over-55 intakes are gated out before they reach the engine.
  if (ageYears >= 18) return result;

  if (input.personal.guardianConsent !== true) {
    result.statusCandidates.push(statusCandidate(PlanStatus.BLOCKED, "MINOR_WITHOUT_GUARDIAN_CONSENT"));
    result.reviewFlags.push(
      reviewFlag(
        "MINOR_WITHOUT_GUARDIAN_CONSENT",
        Scope.GLOBAL,
        ReviewLevel.BLOCKING,
        "The adult planning path is blocked until guardian consent and coach review are recorded.",
        "personal.guardianConsent",
      ),
    );
    result.reasons.push(
      reason(
        "ADULT_PATH_BLOCKED_FOR_MINOR",
        Scope.GLOBAL,
        "A client under 18 cannot enter the normal adult path without guardian consent.",
      ),
    );
    if (input.personal.guardianConsent === null || input.personal.guardianConsent === undefined) {
      result.missingOrUncertainData.push({
        code: "GUARDIAN_CONSENT_NOT_RECORDED",
        path: "personal.guardianConsent",
        message: "Guardian consent must be explicitly recorded for a minor.",
      });
    }
    return result;
  }

  // B23-23: the service starts at 14. Under 14 is out of scope even with
  // guardian consent — a consented 13-year-old is BLOCKED TOO_YOUNG, not
  // coach-reviewed.
  if (ageYears !== null && ageYears < 14) {
    result.statusCandidates.push(statusCandidate(PlanStatus.BLOCKED, "TOO_YOUNG"));
    result.reviewFlags.push(
      reviewFlag(
        "TOO_YOUNG",
        Scope.GLOBAL,
        ReviewLevel.BLOCKING,
        "The service starts at 14: a client under 14 is outside the service even with guardian consent.",
        "personal.dateOfBirth",
      ),
    );
    result.reasons.push(
      reason(
        "TOO_YOUNG_FOR_SERVICE",
        Scope.GLOBAL,
        "A client under 14 cannot enter the service, even with guardian consent.",
      ),
    );
    return result;
  }

  result.statusCandidates.push(statusCandidate(PlanStatus.COACH_REVIEW_REQUIRED, "MINOR_REQUIRES_COACH_REVIEW"));
  result.reviewFlags.push(
    reviewFlag(
      "MINOR_REQUIRES_SEPARATE_PATH",
      Scope.GLOBAL,
      ReviewLevel.COACH,
      "Guardian consent is present, but a coach must use the separate minor pathway.",
      "personal.dateOfBirth",
    ),
  );
  result.reasons.push(
    reason(
      "MINOR_GUARDIAN_CONSENT_PRESENT",
      Scope.GLOBAL,
      "The intake has consent but is not eligible for the adult decision path.",
    ),
  );
  // B23-22 / B23-23: the minor tiers. 14-15 is the supervised tier (light
  // loads, technique-first, direct supervision); 16-17 is the teen tier
  // (adult targets, coach review on the first plan). An unknown age claims
  // no tier — it keeps the separate-path behaviour above.
  if (ageYears !== null) {
    const isSupervised = ageYears < 16;
    const tierCode = isSupervised ? "SUPERVISED_MINOR" : "TEEN_TIER";
    result.reviewFlags.push(
      reviewFlag(
        tierCode,
        Scope.GLOBAL,
        ReviewLevel.COACH,
        isSupervised
          ? "Ages 14-15: supervised tier — light loads, technique-first, direct supervision."
          : "Ages 16-17: teen tier — adult targets, coach review on the first plan.",
        "personal.dateOfBirth",
      ),
    );
    result.reasons.push(
      reason(
        isSupervised ? "SUPERVISED_MINOR_TIER" : "TEEN_TIER",
        Scope.GLOBAL,
        isSupervised
          ? "Ages 14-15 train in the supervised tier: light loads, technique-first, under direct supervision."
          : "Ages 16-17 train in the teen tier: adult targets with coach review on the first plan.",
      ),
    );
  }
  return result;
}

// B23-24: a current smoker waits for the coach. Cardio stays at Zone 2 and
// HIIT is blocked until reviewed; an ex-smoker is recorded only and a
// non-smoker is clean.
export function evaluateSmokingSafety(input) {
  const result = emptyRuleResult();
  if (input.medical?.smokingStatus !== "CURRENT") return result;
  result.statusCandidates.push(statusCandidate(PlanStatus.COACH_REVIEW_REQUIRED, "CURRENT_SMOKER_COACH_REVIEW"));
  result.reviewFlags.push(
    reviewFlag(
      "CURRENT_SMOKER_COACH_REVIEW",
      Scope.GLOBAL,
      ReviewLevel.COACH,
      "The client is a current smoker: cardio stays at Zone 2 and HIIT is blocked until the coach reviews.",
      "medical.smokingStatus",
    ),
  );
  result.reasons.push(
    reason(
      "CURRENT_SMOKER_REQUIRES_COACH_REVIEW",
      Scope.GLOBAL,
      "A current smoker needs coach review before any higher-intensity cardio.",
    ),
  );
  return result;
}

const DANGEROUS_SYMPTOMS = Object.freeze([
  ["chestPainOrPressure", "CHEST_PAIN_OR_PRESSURE"],
  ["fainting", "FAINTING"],
  ["unusualShortnessOfBreath", "UNUSUAL_SHORTNESS_OF_BREATH"],
  ["abnormalPalpitations", "ABNORMAL_PALPITATIONS"],
  ["otherDangerousSymptomsPresent", "OTHER_DANGEROUS_SYMPTOM"],
]);

export function evaluateDangerousSymptoms(input) {
  const result = emptyRuleResult();
  for (const [field, code] of DANGEROUS_SYMPTOMS) {
    const answer = input.medical.dangerousSymptoms[field];
    const sourcePath = `medical.dangerousSymptoms.${field}`;
    if (answer === ScreeningAnswer.YES) {
      result.statusCandidates.push(statusCandidate(PlanStatus.MEDICAL_REVIEW_REQUIRED, code));
      result.reviewFlags.push(
        reviewFlag(
          code,
          Scope.GLOBAL,
          ReviewLevel.MEDICAL,
          "A structured dangerous symptom was reported; no normal plan may be approved before medical review.",
          sourcePath,
        ),
      );
      result.reasons.push(
        reason(
          "DANGEROUS_SYMPTOM_REQUIRES_MEDICAL_REVIEW",
          Scope.GLOBAL,
          `Medical safety screening reported ${code}.`,
        ),
      );
      if (
        field === "otherDangerousSymptomsPresent" &&
        input.medical.dangerousSymptoms.otherDangerousSymptoms.length === 0
      ) {
        result.missingOrUncertainData.push({
          code: "OTHER_DANGEROUS_SYMPTOM_DETAIL_MISSING",
          path: "medical.dangerousSymptoms.otherDangerousSymptoms",
          message: "Medical review is already required; the unclassified symptom detail is still missing.",
        });
      }
    } else if (answer === ScreeningAnswer.UNKNOWN) {
      result.statusCandidates.push(statusCandidate(PlanStatus.BLOCKED, "DANGEROUS_SYMPTOM_SCREENING_UNKNOWN"));
      result.missingOrUncertainData.push({
        code: "SAFETY_SCREENING_ANSWER_UNKNOWN",
        path: sourcePath,
        message: "This safety-screening answer must be confirmed before the normal path can proceed.",
      });
    }
  }
  return result;
}

// Liver disease: the nutrition prescription depends on the type, which the intake does not collect,
// so the plan always needs medical review before approval. Kidney disease was here too and left
// with the case - it is refused outright now (src/api/services/serviceScope.js), as is a diagnosed
// heart condition, whose clearance-before-exercise rule (ACSM, Riebe et al. 2015) left with it.
//
// A stomach that has been operated on is the same kind of question: how far past the surgery the
// client is, and what his surgeon and dietitian allow, decide the calories and the size of a
// plate. The intake collects neither, and the plates that protect the stomach cannot carry the
// calories a body of that size is calculated to need - the plan says so in numbers and waits for
// a person to decide.
// A heart condition reaches the engine only with the cardiologist's clearance (serviceScope):
// the coach still confirms he saw that paper before the plan is published (ACSM preparticipation
// screening, Riebe 2015).
const CLEARANCE_BEFORE_EXERCISE_CONDITIONS = new Set(["HEART_CONDITION"]);
// H4: type 1 diabetes and insulin-dependent diabetes are NOT here — they
// carry their own insulin flag above, with their own message. Sharing this
// set made every diabetes client see the liver/stomach message.
const MANDATORY_MEDICAL_REVIEW_CONDITIONS = new Set(["LIVER_CONDITION", "BARIATRIC_SURGERY"]);

export function evaluateMedicalConditions(input) {
  const result = emptyRuleResult();
  // H4: one insulin flag per intake. A type 1 client on insulin arrives
  // with both TYPE_1_DIABETES and INSULIN_DEPENDENT_DIABETES, and the
  // loop below used to raise the same flag once per entry.
  let insulinFlagRaised = false;
  // B37-3: one PCOS / insulin-resistance flag per intake, same reason.
  let pcosOrIrFlagRaised = false;
  const hasPcosCondition = input.medical.conditions.some((c) => c.conditionCode === "PCOS");
  const hasIrCondition = input.medical.conditions.some((c) => c.conditionCode === "INSULIN_RESISTANCE");
  input.medical.conditions.forEach((condition, index) => {
    const sourcePath = `medical.conditions[${index}]`;
    if (CLEARANCE_BEFORE_EXERCISE_CONDITIONS.has(condition.conditionCode)) {
      result.statusCandidates.push(statusCandidate(PlanStatus.MEDICAL_REVIEW_REQUIRED, "HEART_CLEARANCE_MUST_BE_SEEN"));
      result.reviewFlags.push(
        reviewFlag(
          "HEART_CLEARANCE_MUST_BE_SEEN",
          Scope.GLOBAL,
          ReviewLevel.MEDICAL,
          "Diagnosed heart condition: read the cardiologist's clearance yourself before approving this plan.",
          `${sourcePath}.conditionCode`,
        ),
      );
    }
    if (condition.conditionCode === "TYPE_1_DIABETES" || condition.conditionCode === "INSULIN_DEPENDENT_DIABETES") {
      if (!insulinFlagRaised) {
        insulinFlagRaised = true;
        result.statusCandidates.push(statusCandidate(PlanStatus.MEDICAL_REVIEW_REQUIRED, "INSULIN_SAFETY_REVIEW_REQUIRED"));
        result.reviewFlags.push(
          reviewFlag(
            "INSULIN_SAFETY_REVIEW_REQUIRED",
            Scope.GLOBAL,
            ReviewLevel.MEDICAL,
            "Type 1 diabetes or insulin therapy requires physician coordination before plan publication. The platform does not alter medication doses.",
            `${sourcePath}.conditionCode`,
          ),
        );
        result.reasons.push(
          reason(
            "INSULIN_SAFETY_REVIEW_REQUIRED",
            Scope.GLOBAL,
            "Type 1 diabetes or insulin dependency mandates physician coordination before publishing the plan.",
          ),
        );
      }
    }
    // P0-A2: kidney disease agrees with the service-scope refusal — it never
    // yields a clean READY plan. The scope gate refuses it outright at
    // generation; this mark covers every path that evaluates without gating
    // (publish confirmation, next cycle), and carries no protein number: a
    // cap is the nephrologist's job, never the engine's.
    if (condition.conditionCode === "KIDNEY_CONDITION") {
      result.statusCandidates.push(statusCandidate(PlanStatus.MEDICAL_REVIEW_REQUIRED, "KIDNEY_REQUIRES_MEDICAL_REVIEW"));
      result.reviewFlags.push(
        reviewFlag(
          "KIDNEY_REQUIRES_MEDICAL_REVIEW",
          Scope.GLOBAL,
          ReviewLevel.MEDICAL,
          "Kidney disease: protein and mineral limits depend on lab results and the nephrologist's plan, so no automatic plan is approved until medical review is confirmed.",
          `${sourcePath}.conditionCode`,
        ),
      );
      result.reasons.push(
        reason(
          "KIDNEY_REQUIRES_MEDICAL_REVIEW",
          Scope.GLOBAL,
          "Kidney disease prevents automatic approval until medical review is confirmed.",
        ),
      );
    }
    // H4: one flag code, one message per condition. Liver disease and an
    // operated stomach used to share a single hardcoded message ("Liver
    // disease or a stomach that has been operated on"), so a diabetes
    // client — and a bariatric client — both read the liver wording. The
    // code stays ORGAN_CONDITION_REQUIRES_MEDICAL_REVIEW; only the message
    // and the reason name the client's own condition.
    if (MANDATORY_MEDICAL_REVIEW_CONDITIONS.has(condition.conditionCode)) {
      const isLiver = condition.conditionCode === "LIVER_CONDITION";
      result.statusCandidates.push(statusCandidate(PlanStatus.MEDICAL_REVIEW_REQUIRED, "ORGAN_CONDITION_REQUIRES_MEDICAL_REVIEW"));
      result.reviewFlags.push(
        reviewFlag(
          "ORGAN_CONDITION_REQUIRES_MEDICAL_REVIEW",
          Scope.GLOBAL,
          ReviewLevel.MEDICAL,
          isLiver
            ? "Liver disease: the targets depend on the type of liver disease, and must be confirmed with the treating team."
            : "A stomach that has been operated on: the targets depend on how far past the surgery the client is, and must be confirmed with the treating team.",
          `${sourcePath}.conditionCode`,
        ),
      );
      result.reasons.push(
        reason(
          "ORGAN_CONDITION_REQUIRES_MEDICAL_REVIEW",
          Scope.GLOBAL,
          isLiver
            ? "Liver disease prevents approval until medical review is confirmed."
            : "A stomach that has been operated on prevents approval until medical review is confirmed.",
        ),
      );
    }
    // H8: high cholesterol is a real condition code now. It never blocks
    // the plan on its own, but a coach must see it: the plan carries an
    // egg-yolk cap and a saturated-fat note, and the decision must say so.
    if (condition.conditionCode === "HIGH_CHOLESTEROL") {
      result.statusCandidates.push(statusCandidate(PlanStatus.COACH_REVIEW_REQUIRED, "HIGH_CHOLESTEROL_REQUIRES_COACH_REVIEW"));
      result.reviewFlags.push(
        reviewFlag(
          "HIGH_CHOLESTEROL_REQUIRES_COACH_REVIEW",
          Scope.GLOBAL,
          ReviewLevel.COACH,
          "High cholesterol: the plan caps whole eggs at two a day and limits saturated fat, and a coach confirms the client's own lipid target before approving.",
          `${sourcePath}.conditionCode`,
        ),
      );
      result.reasons.push(
        reason(
          "HIGH_CHOLESTEROL_REQUIRES_COACH_REVIEW",
          Scope.GLOBAL,
          "High cholesterol prevents automatic approval until a coach reviews the diet limits.",
        ),
      );
    }
    // H8: osteoporosis is a real condition code now. A coach must see it:
    // the training guard regresses axial barbell squats and loaded spinal
    // hinges for the whole block, and the decision must say so.
    if (condition.conditionCode === "OSTEOPOROSIS") {
      result.statusCandidates.push(statusCandidate(PlanStatus.COACH_REVIEW_REQUIRED, "OSTEOPOROSIS_REQUIRES_COACH_REVIEW"));
      result.reviewFlags.push(
        reviewFlag(
          "OSTEOPOROSIS_REQUIRES_COACH_REVIEW",
          Scope.GLOBAL,
          ReviewLevel.COACH,
          "Osteoporosis: loaded spinal flexion and axial barbell squats are regressed for the whole block, and a coach confirms the client's own bone-health plan before approving.",
          `${sourcePath}.conditionCode`,
        ),
      );
      result.reasons.push(
        reason(
          "OSTEOPOROSIS_REQUIRES_COACH_REVIEW",
          Scope.GLOBAL,
          "Osteoporosis prevents automatic approval until a coach reviews the training regressions.",
        ),
      );
    }
    // Batch 1: epilepsy is a real condition code now. A coach must see it.
    // No training rule is invented here: the plan is held for coach review
    // with a clear flag, and the coach decides with the treating team.
    if (condition.conditionCode === "EPILEPSY") {
      result.statusCandidates.push(statusCandidate(PlanStatus.COACH_REVIEW_REQUIRED, "EPILEPSY_REQUIRES_COACH_REVIEW"));
      result.reviewFlags.push(
        reviewFlag(
          "EPILEPSY_REQUIRES_COACH_REVIEW",
          Scope.GLOBAL,
          ReviewLevel.COACH,
          "Epilepsy: the plan is held for coach review, and a coach confirms the client's own seizure-safety plan with the treating team before approving.",
          `${sourcePath}.conditionCode`,
        ),
      );
      result.reasons.push(
        reason(
          "EPILEPSY_REQUIRES_COACH_REVIEW",
          Scope.GLOBAL,
          "Epilepsy prevents automatic approval until a coach reviews the plan with the treating team.",
        ),
      );
    }
    // Batch 1: depression/anxiety is a real condition code now. A coach
    // must see it. No nutrition prescription or training rule is invented
    // here: the plan is held for coach review with a clear flag, and the
    // coach decides with the treating team.
    if (condition.conditionCode === "DEPRESSION_ANXIETY") {
      result.statusCandidates.push(statusCandidate(PlanStatus.COACH_REVIEW_REQUIRED, "DEPRESSION_ANXIETY_REQUIRES_COACH_REVIEW"));
      result.reviewFlags.push(
        reviewFlag(
          "DEPRESSION_ANXIETY_REQUIRES_COACH_REVIEW",
          Scope.GLOBAL,
          ReviewLevel.COACH,
          "Depression/anxiety: the plan is held for coach review, and a coach confirms the client's own care plan with the treating team before approving.",
          `${sourcePath}.conditionCode`,
        ),
      );
      result.reasons.push(
        reason(
          "DEPRESSION_ANXIETY_REQUIRES_COACH_REVIEW",
          Scope.GLOBAL,
          "Depression/anxiety prevents automatic approval until a coach reviews the plan with the treating team.",
        ),
      );
    }
    // B23-03: arthritis is a real condition code now. A coach must see it.
    // No per-joint rule is invented here: the plan is held for coach review
    // with a clear flag, and the coach decides with the treating team. The
    // training engine already regresses the affected joint via the injury
    // guards, and the arthritis guidance text rides in clinical_guardrails.
    if (condition.conditionCode === "ARTHRITIS") {
      result.statusCandidates.push(statusCandidate(PlanStatus.COACH_REVIEW_REQUIRED, "ARTHRITIS_REQUIRES_COACH_REVIEW"));
      result.reviewFlags.push(
        reviewFlag(
          "ARTHRITIS_REQUIRES_COACH_REVIEW",
          Scope.GLOBAL,
          ReviewLevel.COACH,
          "Arthritis: the plan is held for coach review, and a coach confirms the client's own joint plan with the treating team before approving.",
          `${sourcePath}.conditionCode`,
        ),
      );
      result.reasons.push(
        reason(
          "ARTHRITIS_REQUIRES_COACH_REVIEW",
          Scope.GLOBAL,
          "Arthritis prevents automatic approval until a coach reviews the plan with the treating team.",
        ),
      );
    }
    // B23-04: celiac is a real condition code now. A coach must see it.
    // The gluten exclusion itself already works and is untouched; this hold
    // exists so the coach confirms the exclusion is complete and understood
    // (certified gluten-free oats only, cross-contamination care).
    if (condition.conditionCode === "CELIAC_DISEASE") {
      result.statusCandidates.push(statusCandidate(PlanStatus.COACH_REVIEW_REQUIRED, "CELIAC_DISEASE_REQUIRES_COACH_REVIEW"));
      result.reviewFlags.push(
        reviewFlag(
          "CELIAC_DISEASE_REQUIRES_COACH_REVIEW",
          Scope.GLOBAL,
          ReviewLevel.COACH,
          "Celiac disease: the plan is held for coach review, and a coach confirms the strict gluten exclusion is complete and understood before approving.",
          `${sourcePath}.conditionCode`,
        ),
      );
      result.reasons.push(
        reason(
          "CELIAC_DISEASE_REQUIRES_COACH_REVIEW",
          Scope.GLOBAL,
          "Celiac disease prevents automatic approval until a coach reviews the strict gluten exclusion.",
        ),
      );
    }
    // B37-3 (Karim, 2026-12-17): PCOS — and insulin resistance on its
    // own, the same flag — is handled nutritionally by the engine (the
    // moderate low-carb framework and the 30% carb cap), but it raised no
    // decision flag, so the plan published like any other and the
    // handling stayed silent. A COACH-level flag makes the coach see it
    // while the plan still completes and publishes with the flag: COACH
    // flags publish without a confirmation click (B23-09), so nothing is
    // held. The message names the client's own condition.
    if (
      (condition.conditionCode === "PCOS" || condition.conditionCode === "INSULIN_RESISTANCE")
      && !pcosOrIrFlagRaised
    ) {
      pcosOrIrFlagRaised = true;
      const isPcos = hasPcosCondition && !hasIrCondition;
      const conditionName = hasPcosCondition && hasIrCondition
        ? "PCOS and insulin resistance"
        : isPcos
          ? "PCOS"
          : "Insulin resistance";
      result.statusCandidates.push(
        statusCandidate(PlanStatus.COACH_REVIEW_REQUIRED, "PCOS_OR_INSULIN_RESISTANCE_REQUIRES_COACH_REVIEW"),
      );
      result.reviewFlags.push(
        reviewFlag(
          "PCOS_OR_INSULIN_RESISTANCE_REQUIRES_COACH_REVIEW",
          Scope.GLOBAL,
          ReviewLevel.COACH,
          `${conditionName}: the plan uses the moderate low-carb framework with a 30% carbohydrate cap, and a coach reviews that handling. The plan still completes and publishes with this flag; it is not held.`,
          `${sourcePath}.conditionCode`,
        ),
      );
      result.reasons.push(
        reason(
          "PCOS_OR_INSULIN_RESISTANCE_REQUIRES_COACH_REVIEW",
          Scope.GLOBAL,
          `${conditionName} is flagged for coach review; the plan is not held and publishes with the flag.`,
        ),
      );
    }
    if (condition.otherConditionText?.trim()) {
      result.statusCandidates.push(
        statusCandidate(PlanStatus.COACH_REVIEW_REQUIRED, "UNCLASSIFIED_MEDICAL_CONDITION"),
      );
      result.reviewFlags.push(
        reviewFlag(
          "UNCLASSIFIED_MEDICAL_CONDITION",
          Scope.GLOBAL,
          ReviewLevel.COACH,
          "The client's original condition text was preserved for review and was not interpreted or mapped to a medical condition.",
          `${sourcePath}.otherConditionText`,
        ),
      );
      result.reasons.push(
        reason(
          "UNCLASSIFIED_MEDICAL_CONDITION_REQUIRES_REVIEW",
          Scope.GLOBAL,
          "A condition outside the structured list prevents automatic approval until a coach reviews the original text.",
        ),
      );
    }

    if (condition.stability === Stability.UNSTABLE || condition.stability === Stability.UNKNOWN) {
      result.statusCandidates.push(statusCandidate(PlanStatus.MEDICAL_REVIEW_REQUIRED, "CONDITION_NOT_STABLE"));
      result.reviewFlags.push(
        reviewFlag(
          "CONDITION_NOT_STABLE",
          Scope.GLOBAL,
          ReviewLevel.MEDICAL,
          "A reported condition is unstable or its stability is unknown.",
          `${sourcePath}.stability`,
        ),
      );
      result.reasons.push(
        reason(
          "CONDITION_REQUIRES_MEDICAL_REVIEW",
          Scope.GLOBAL,
          "An unstable or uncertainty-classified condition prevents normal approval.",
        ),
      );
      if (condition.stability === Stability.UNKNOWN) {
        result.missingOrUncertainData.push({
          code: "CONDITION_STABILITY_UNKNOWN",
          path: `${sourcePath}.stability`,
          message: "Condition stability must be confirmed.",
        });
      }
    }

    const hasUnclassifiedInstructions =
      (condition.physicianInstructions?.length ?? 0) > 0 ||
      Boolean(condition.unclassifiedInstructionsText?.trim());
    if (hasUnclassifiedInstructions) {
      result.statusCandidates.push(
        statusCandidate(PlanStatus.MEDICAL_REVIEW_REQUIRED, "UNCLASSIFIED_PHYSICIAN_INSTRUCTIONS"),
      );
      result.reviewFlags.push(
        reviewFlag(
          "UNCLASSIFIED_PHYSICIAN_INSTRUCTIONS",
          Scope.GLOBAL,
          ReviewLevel.MEDICAL,
          "Physician instructions were preserved for manual classification and were not applied automatically.",
          sourcePath,
        ),
      );
      result.reasons.push(
        reason(
          "PHYSICIAN_INSTRUCTIONS_REQUIRE_CLASSIFICATION",
          Scope.GLOBAL,
          "Free-form physician instructions cannot be interpreted by the deterministic engine.",
        ),
      );
    }
  });
  return result;
}

export function evaluatePregnancySafety(input) {
  const result = emptyRuleResult();
  const status = input.medical.pregnancyStatus;
  if (
    status === PregnancyStatus.PREGNANT ||
    status === PregnancyStatus.POSSIBLY_PREGNANT ||
    status === PregnancyStatus.BREASTFEEDING
  ) {
    result.statusCandidates.push(statusCandidate(PlanStatus.MEDICAL_REVIEW_REQUIRED, "PREGNANCY_OR_BREASTFEEDING"));
    result.reviewFlags.push(
      reviewFlag(
        "PREGNANCY_OR_BREASTFEEDING_REVIEW",
        Scope.GLOBAL,
        ReviewLevel.MEDICAL,
        "V1 requires medical review before approving nutrition, training, or cardio during pregnancy, possible pregnancy, or breastfeeding.",
        "medical.pregnancyStatus",
      ),
    );
    result.reasons.push(
      reason(
        "PREGNANCY_OR_BREASTFEEDING_SAFETY_GATE",
        Scope.GLOBAL,
        "The conservative V1 policy requires medical review for this state.",
      ),
    );
  } else if (status === PregnancyStatus.POSTPARTUM) {
    // Return to exercise after birth is individual (ACOG Committee Opinion 804, 2020): caesarean,
    // pelvic floor and abdominal separation need the obstetrician's clearance first.
    result.statusCandidates.push(statusCandidate(PlanStatus.MEDICAL_REVIEW_REQUIRED, "POSTPARTUM_CLEARANCE"));
    result.reviewFlags.push(
      reviewFlag(
        "POSTPARTUM_CLEARANCE",
        Scope.GLOBAL,
        ReviewLevel.MEDICAL,
        "Gave birth within the last 6 months: confirm the obstetrician cleared exercise before approving the plan.",
        "medical.pregnancyStatus",
      ),
    );
  } else if (status === PregnancyStatus.UNKNOWN) {
    result.statusCandidates.push(statusCandidate(PlanStatus.BLOCKED, "PREGNANCY_STATUS_UNKNOWN"));
    result.missingOrUncertainData.push({
      code: "PREGNANCY_STATUS_UNKNOWN",
      path: "medical.pregnancyStatus",
      message: "Pregnancy/breastfeeding status must be classified; it is never inferred from sex.",
    });
  }
  return result;
}

export function evaluateInjurySafety(input) {
  const result = emptyRuleResult();
  // Batch 1 (HO-3): the non-red-flag injury review is one statement about
  // the client, not one per injury — emit it once, on the first qualifying
  // injury. (The per-injury sourcePath is what defeated the S1 dedupe,
  // which keys on the whole flag object.)
  let injuryReviewEmitted = false;
  input.training.injuries.forEach((injury, index) => {
    const sourcePath = `training.injuries[${index}]`;
    const hasRedFlag =
      injury.movementImpact === MovementImpact.PREVENTS ||
      injury.worsening ||
      injury.numbnessOrWeakness;
    const hasHighPain = injury.painLevel >= HIGH_PAIN_MEDICAL_REVIEW_THRESHOLD;

    if (hasRedFlag) {
      result.statusCandidates.push(statusCandidate(PlanStatus.MEDICAL_REVIEW_REQUIRED, "INJURY_RED_FLAG"));
      result.reviewFlags.push(
        reviewFlag(
          "INJURY_RED_FLAG",
          Scope.GLOBAL,
          ReviewLevel.MEDICAL,
          "The injury prevents movement, is worsening, or includes numbness/weakness.",
          sourcePath,
        ),
      );
      result.reasons.push(
        reason(
          "INJURY_REQUIRES_MEDICAL_REVIEW",
          Scope.TRAINING,
          "A structured injury red flag takes priority over training preferences.",
        ),
      );
    }

    if (hasHighPain) {
      result.statusCandidates.push(
        statusCandidate(PlanStatus.MEDICAL_REVIEW_REQUIRED, "HIGH_PAIN_REQUIRES_MEDICAL_REVIEW"),
      );
      result.reviewFlags.push(
        reviewFlag(
          "HIGH_PAIN_REQUIRES_MEDICAL_REVIEW",
          Scope.GLOBAL,
          ReviewLevel.MEDICAL,
          `Pain level ${HIGH_PAIN_MEDICAL_REVIEW_THRESHOLD} or higher requires medical review without inferring its cause.`,
          `${sourcePath}.painLevel`,
        ),
      );
      result.reasons.push(
        reason(
          "HIGH_PAIN_PREVENTS_AUTOMATIC_APPROVAL",
          Scope.TRAINING,
          "A reported high pain level prevents automatic approval until medical review is completed.",
        ),
      );
    }

    if (!hasRedFlag && !hasHighPain && !injuryReviewEmitted) {
      result.statusCandidates.push(statusCandidate(PlanStatus.COACH_REVIEW_REQUIRED, "ACTIVE_INJURY"));
      result.reviewFlags.push(
        reviewFlag(
          "ACTIVE_INJURY_REQUIRES_COACH_REVIEW",
          Scope.TRAINING,
          ReviewLevel.COACH,
          "A non-red-flag injury must be reviewed while its classified movement constraints are retained.",
          sourcePath,
        ),
      );
      injuryReviewEmitted = true;
    }

    injury.affectedMovements.forEach((movement) => {
      result.hardConstraints.push(
        constraint(
          "INJURY_AFFECTED_MOVEMENT",
          Scope.GLOBAL,
          { area: injury.area, movement },
          "Future exercise selection must respect the reported injury.",
        ),
      );
    });
    injury.medicalRestrictions.forEach((restriction) => {
      result.hardConstraints.push(
        constraint(
          "INJURY_MEDICAL_RESTRICTION",
          Scope.GLOBAL,
          { area: injury.area, ...restriction },
          "A reported medical restriction is mandatory.",
        ),
      );
    });
  });
  return result;
}

export function evaluateMedicalMovementRestrictions(input) {
  const result = emptyRuleResult();
  input.training.medicalMovementRestrictions.forEach((restriction) => {
    result.hardConstraints.push(
      constraint(
        "MEDICAL_MOVEMENT_RESTRICTION",
        Scope.GLOBAL,
        {
          movement: restriction.movement,
          instruction: restriction.instruction,
          source: restriction.source,
        },
        "A classified medical movement restriction must be applied to all future activity selection.",
      ),
    );
  });
  return result;
}

export function evaluateUnclassifiedTextAndMedication(input) {
  const result = emptyRuleResult();
  const freeTextPaths = [];
  input.medical.unclassifiedText.forEach((text, index) => {
    if (text.trim()) freeTextPaths.push(`medical.unclassifiedText[${index}]`);
  });
  (input.unclassifiedNotes ?? []).forEach((text, index) => {
    if (text.trim()) freeTextPaths.push(`unclassifiedNotes[${index}]`);
  });
  input.medical.dangerousSymptoms.otherDangerousSymptoms.forEach((text, index) => {
    if (text.trim()) {
      freeTextPaths.push(`medical.dangerousSymptoms.otherDangerousSymptoms[${index}]`);
    }
  });

  for (const sourcePath of freeTextPaths) {
    result.statusCandidates.push(statusCandidate(PlanStatus.COACH_REVIEW_REQUIRED, "UNCLASSIFIED_FREE_TEXT"));
    result.reviewFlags.push(
      reviewFlag(
        "UNCLASSIFIED_FREE_TEXT",
        Scope.GLOBAL,
        ReviewLevel.COACH,
        "Free text was preserved for a human reviewer and was not interpreted or applied automatically.",
        sourcePath,
      ),
    );
  }

  const INSULIN_MED_KEYS = ["INSULIN", "LANTUS", "NOVORAPID", "APIDRA", "TRESIBA", "MIXTARD", "HUMALOG", "LEVEMIR", "انسولين"];
  const usesInsulin = input.medical.medications.some(m => {
    const s = String(m || "").toUpperCase();
    return INSULIN_MED_KEYS.some(k => s.includes(k));
  });
  // H4: when the conditions already say insulin (type 1 diabetes or
  // insulin-dependent diabetes), the medication scan must not raise the
  // same flag a second time — one insulin flag per intake. The scan stays
  // the sole source when insulin appears only in the medication list.
  const insulinAlreadyFlagged = (input.medical.conditions || []).some(
    (c) => c?.conditionCode === "TYPE_1_DIABETES" || c?.conditionCode === "INSULIN_DEPENDENT_DIABETES"
  );
  if (usesInsulin && !insulinAlreadyFlagged) {
    result.statusCandidates.push(statusCandidate(PlanStatus.MEDICAL_REVIEW_REQUIRED, "INSULIN_SAFETY_REVIEW_REQUIRED"));
    result.reviewFlags.push(
      reviewFlag(
        "INSULIN_SAFETY_REVIEW_REQUIRED",
        Scope.GLOBAL,
        ReviewLevel.MEDICAL,
        "Insulin therapy reported in medications; physician coordination is required before plan approval. The platform does not adjust medication doses.",
        "medical.medications",
      ),
    );
  }
  // B23-05: an insulin pump is a different delivery method, not a different
  // insulin flag. A pump user is visible to the coach as its own COACH-level
  // flag so the decision shows the pump, not only the guardrails guidance.
  // Detection is the meds text — no new form field. The pump carries no new
  // hold (the MEDICAL insulin hold above already exists) and no dose or
  // pump-setting logic anywhere.
  const usesInsulinPump = input.medical.medications.some((m) => /PUMP/i.test(String(m || "")));
  if (usesInsulinPump) {
    result.statusCandidates.push(statusCandidate(PlanStatus.COACH_REVIEW_REQUIRED, "INSULIN_PUMP_REQUIRES_COACH_REVIEW"));
    result.reviewFlags.push(
      reviewFlag(
        "INSULIN_PUMP_REQUIRES_COACH_REVIEW",
        Scope.GLOBAL,
        ReviewLevel.COACH,
        "Insulin pump reported in medications: the pump can be paused or reduced during training if sugar drops, and sugar is checked 15–30 minutes before training with fast sugar at hand. The coach confirms the pump plan with the client before approving.",
        "medical.medications",
      ),
    );
    result.reasons.push(
      reason(
        "INSULIN_PUMP_REQUIRES_COACH_REVIEW",
        Scope.GLOBAL,
        "An insulin pump prevents automatic approval until a coach reviews the pump plan.",
      ),
    );
  }
  const ticked = (code) => input.medical.medications.some((m) => String(m || "").trim().toUpperCase() === code);
  const coachFlag = (code, message, path = "medical.medications") => {
    result.statusCandidates.push(statusCandidate(PlanStatus.COACH_REVIEW_REQUIRED, code));
    result.reviewFlags.push(reviewFlag(code, Scope.GLOBAL, ReviewLevel.COACH, message, path));
  };
  if (ticked("DIABETES_MEDS")) {
    coachFlag(
      "DIABETES_MEDICATION_CONFIRM_INSULIN_OR_ORAL",
      "العميل علّم على أدوية السكر أو الإنسولين من غير تحديد. اسأله: إنسولين ولا أقراص، واسم الدواء، قبل الاعتماد. الخطة اتعاملت معاه كمريض سكري بحماية الهبوط وأرضية كارب 130 جم.",
    );
  }
  if (ticked("THYROID_MEDS")) {
    coachFlag(
      "THYROID_MEDICATION_CONFIRM_DRUG",
      "العميل علّم على علاج الغدة الدرقية من غير اسم الدواء. الخطة منعت الألبان في الفطار احتياطياً (كأنه ليفوثيروكسين). أكّد اسم الدواء قبل الاعتماد.",
    );
  }
  const declaredSupplements = screenDeclaredSupplements({
    supplements: input.medical.supplements,
    medicalConditions: input.medical.conditions,
    activeMedications: input.medical.medications,
    allergySubstances: (input.nutrition?.allergies || []).map((a) => a?.substance),
  });
  if (declaredSupplements.contraindicated.length > 0) {
    coachFlag(
      "CLIENT_SUPPLEMENT_CONTRAINDICATED",
      `مكمل بياخده العميل متعارض مع حالته: ${declaredSupplements.contraindicated.map((f) => `${f.supplement} (${f.trigger_factors.join("، ")})`).join(" | ")}. لازم يوقفه أو يراجع طبيبه.`,
      "medical.supplements",
    );
  }
  if (input.medical.medications.length > 0) {
    result.statusCandidates.push(statusCandidate(PlanStatus.COACH_REVIEW_REQUIRED, "MEDICATION_REPORTED"));
    result.reviewFlags.push(
      reviewFlag(
        "MEDICATION_REPORTED_NO_AUTOMATIC_INTERPRETATION",
        Scope.GLOBAL,
        ReviewLevel.COACH,
        "Medication names are recorded for coach review. Known medication rules (such as the levothyroxine breakfast dairy lock) still apply; no new interaction is inferred from a medication name alone.",
        "medical.medications",
      ),
    );
  }
  return result;
}

export function evaluateElderlySafety(input, context) {
  const result = emptyRuleResult();
  const ageYears = calculateAgeYears(input.personal.dateOfBirth, context.assessmentDate);
  const heightM = Number(input.body?.heightCm) / 100;
  const bmi = heightM > 0 ? Number(input.body?.weightKg) / (heightM * heightM) : null;
  const isBeginner =
    input.training?.experience === "BEGINNER" || input.training?.experience === "NEVER_TRAINED";
  // Q13 (owner-decided): the elderly guard threshold is age 65+ and/or BMI
  // 35+, for BEGINNER clients. It used to live only in the training
  // program's coach_review_flags, so a coach reading only the decision
  // saw nothing. It is a decision-level flag now.
  if (isBeginner && (ageYears >= 65 || (bmi !== null && bmi >= 35))) {
    result.statusCandidates.push(statusCandidate(PlanStatus.COACH_REVIEW_REQUIRED, "ELDERLY_HIGH_BMI"));
    result.reviewFlags.push(
      reviewFlag(
        "ELDERLY_HIGH_BMI",
        Scope.GLOBAL,
        ReviewLevel.COACH,
        "Older or high-BMI beginner: the plan starts conservatively with an intro week, and a coach confirms the starting loads before approving.",
        "personal.dateOfBirth",
      ),
    );
    result.reasons.push(
      reason(
        "ELDERLY_HIGH_BMI",
        Scope.GLOBAL,
        "Age 65+ or BMI 35+ with a beginner prevents automatic approval until a coach reviews the conservative start.",
      ),
    );
  }
  // B23-08: at 65+ kidney function is unknown, so the decision must carry
  // a visible kidney-check flag. Protein is prescribed at the standard
  // rate and flagged for the check — never capped by the system
  // (owner decision Q13).
  if (ageYears >= 65) {
    result.statusCandidates.push(statusCandidate(PlanStatus.COACH_REVIEW_REQUIRED, "ELDERLY_PROTEIN_KIDNEY_CHECK"));
    result.reviewFlags.push(
      reviewFlag(
        "ELDERLY_PROTEIN_KIDNEY_CHECK",
        Scope.GLOBAL,
        ReviewLevel.COACH,
        "Kidney function is unknown at this age; confirm the kidneys with the coach — protein is prescribed at the standard rate and flagged for a kidney check, not capped.",
        "personal.dateOfBirth",
      ),
    );
    result.reasons.push(
      reason(
        "ELDERLY_PROTEIN_KIDNEY_CHECK",
        Scope.GLOBAL,
        "Protein at 65+ needs a kidney check (kidney function unknown); the rate is no longer capped by the system.",
      ),
    );
  }
  return result;
}

export function evaluateSleepSafety(input) {
  const result = emptyRuleResult();
  // Only a REPORTED short sleep fires: the canonical value defaults to
  // 7.5 h when the client reported nothing, and a default must never flag.
  const hours = input.lifestyle?.sleep?.averageHours;
  if (typeof hours === "number" && hours < 6) {
    result.statusCandidates.push(statusCandidate(PlanStatus.COACH_REVIEW_REQUIRED, "SHORT_SLEEP_REQUIRES_COACH_REVIEW"));
    result.reviewFlags.push(
      reviewFlag(
        "SHORT_SLEEP_REQUIRES_COACH_REVIEW",
        Scope.GLOBAL,
        ReviewLevel.COACH,
        `Only ${hours} hours of sleep a night: recovery and readiness are limited, and a coach confirms the sleep plan before approving.`,
        "lifestyle.sleep.averageHours",
      ),
    );
    result.reasons.push(
      reason(
        "SHORT_SLEEP_REQUIRES_COACH_REVIEW",
        Scope.GLOBAL,
        "Less than 6 hours of sleep prevents automatic approval until a coach reviews the recovery plan.",
      ),
    );
  }
  return result;
}

export function evaluateSafetyRules(input, context) {
  const result = mergeRuleResults([
    evaluateAgeSafety(input, context),
    evaluateSmokingSafety(input),
    evaluateDangerousSymptoms(input),
    evaluateMedicalConditions(input),
    evaluateElderlySafety(input, context),
    evaluateSleepSafety(input),
    evaluatePregnancySafety(input),
    evaluateInjurySafety(input),
    evaluateMedicalMovementRestrictions(input),
    evaluateUnclassifiedTextAndMedication(input),
  ]);

  // An eating-disorder history rides the medical-review path, so it must
  // gate every downstream decision exactly like the safety rules' own
  // medical-review candidates (kidney, heart, dangerous symptoms). Only
  // the nutrition rules saw it before: the decision came out
  // MEDICAL_REVIEW_REQUIRED with a CARDIO_SESSIONS prescription, and the
  // cardio validator threw instead of holding. The nutrition rules stay
  // the sole source of the ED candidate, flag and reason — only the
  // boolean gate is added here. Any non-NONE history gates; a missing
  // value never gates.
  const eatingDisorderHistory = input.medical?.eatingDisorderHistory;
  const eatingDisorderGate =
    typeof eatingDisorderHistory === "string" &&
    eatingDisorderHistory !== "" &&
    eatingDisorderHistory !== EatingDisorderHistory.NONE;
  const medicalGate =
    result.statusCandidates.some(
      (candidate) => candidate.status === PlanStatus.MEDICAL_REVIEW_REQUIRED,
    ) || eatingDisorderGate;
  const adultPathBlocked = calculateAgeYears(input.personal.dateOfBirth, context.assessmentDate) < 18;
  const blockingGate = result.statusCandidates.some(
    (candidate) => candidate.status === PlanStatus.BLOCKED,
  );
  const pregnancyGate = [
    PregnancyStatus.PREGNANT,
    PregnancyStatus.POSSIBLY_PREGNANT,
    PregnancyStatus.BREASTFEEDING,
    PregnancyStatus.UNKNOWN,
  ].includes(input.medical.pregnancyStatus);

  return {
    ...result,
    context: {
      medicalGate,
      blockingGate,
      adultPathBlocked,
      pregnancyGate,
    },
  };
}

import { CheckinSubmission } from "../models/index.js";

/**
 * Checks if a trainee has an active, unresolved clinical safety lockout
 * (e.g. exertional chest pain, syncope, or cardiac red flags) across any check-in submissions.
 *
 * @param {number|string} userId - User primary key or client ID
 * @returns {Promise<{ locked: boolean, checkin_id?: number, week_number?: number, directive_ar?: string, locked_at?: string, error?: boolean }>}
 */
export async function getActiveClinicalLockout(userId) {
  try {
    if (!userId) {
      return { locked: false };
    }

    const checkins = await CheckinSubmission.findAll({
      where: { user_id: userId },
      order: [["week_number", "DESC"], ["id", "DESC"]],
    });

    for (const c of checkins) {
      const analysis = c.analysis_output;
      if (analysis?.training_locked === true) {
        if (!analysis.clinical_unlock || analysis.clinical_unlock.unlocked !== true) {
          return {
            locked: true,
            checkin_id: c.id,
            week_number: c.week_number,
            directive_ar: analysis.emergency_directive_ar || "إيقاف النشاط التدريبي فوراً والرجوع للطبيب المعالج.",
            locked_at: c.createdAt || c.created_at || null,
          };
        }
      }
    }

    return { locked: false };
  } catch (err) {
    console.error("getActiveClinicalLockout error:", err);
    // Safe failure: if checking fails due to database/server error, do not assume unlocked
    return {
      locked: true,
      error: true,
      directive_ar: "تعذر التحقق من الأمان السريري نتيجة خطأ تقني. يرجى مراجعة المدرب قبل بدء التمرين.",
      locked_at: new Date().toISOString(),
    };
  }
}

/**
 * B23-12: reads the H4 withheld-plan signals off a program. This is the
 * ONE place that reads them — the check-in controller calls this helper
 * and never duplicates the H4 logic inline. A program is clinically
 * locked when its intake decision holds the plan for medical review, or
 * either program (nutrition / training) is withheld outright. Mirrors the
 * planMergeEngine.js H4 backstop (plan_status MEDICAL_REVIEW_REQUIRED /
 * BLOCKED, or nutrition_program.withheld / training_program.withheld). A WITHHELD
 * stage is NOT covered here: it already has its own triage reason
 * (WITHHELD_STAGE) and stays under it.
 *
 * @param {object|string|null} programData - the active program's program_data
 * @returns {boolean}
 */
export function isProgramClinicallyLocked(programData) {
  let data = programData;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      return false;
    }
  }
  if (!data || typeof data !== "object") return false;
  const status = data.intake_decision?.plan_status;
  if (status === "MEDICAL_REVIEW_REQUIRED" || status === "BLOCKED") return true;
  if (data.nutrition_program?.withheld === true) return true;
  if (data.training_program?.withheld === true) return true;
  return false;
}

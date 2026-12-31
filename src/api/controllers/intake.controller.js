import fs from "node:fs/promises";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { evaluateIntake } from "z-coaching-intake-decision-engine";
import { adaptIntakePayloadToCanonicalEngine } from "../../intake-decision-engine/adapters/intake-adapter.js";
import { toEngineInput, unwrapAnswers } from "../../intake-decision-engine/adapters/engine-input.js";
import { resolveDailySteps, stepsActivityFactor } from "../../steps-source/resolve-daily-steps.js";
import { IntakeValidationError } from "../../intake-decision-engine/validation/intake-validation-error.js";
import { buildMasterEngineV2 } from "../../../src/master-engine-v2/index.js";
import { resolvePublishMedicalReview, MEDICAL_REVIEW_CONFIRMATION_REQUIRED, PLAN_BLOCKED, resolveCountryFromPhone, archiveSupersededActivePrograms, createProgramRow, refusePlanDelivery } from "./program.controller.js";
import { User, Program, IntakeSubmission } from "../models/index.js";
import { startCycleOnPublish } from "../services/trainingCycleService.js";
import { encryptMedicalData, decryptMedicalData } from "../../utils/crypto.js";
import { hasHealthDataConsent } from "../../../frontend/src/config/healthDataConsent.js";
import { recordFailedAttempt, recordIntakeSubmit } from "../middlewares/rateLimiter.js";
import { assessServiceScope, outsideScopeResponse } from "../services/serviceScope.js";
import { recordAuditEvent } from "../services/auditLog.service.js";
import { notifyProgramPublished } from "../services/notification.service.js";
import { compareCoachPriority } from "../../execution-engines/coach-priority.js";
import { createClientWithNextCode } from "../services/clientCode.service.js";
import { issueIntakeDraftToken, isValidIntakeDraftToken } from "../utils/intakeDraftToken.js";
import { evaluateResourceOwnership, normalizeRole } from "../../execution-engines/staff-role-governance-engine.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { isPurged } from "../services/deletionLifecycle.service.js";
import { hasReopenTag, removeReopenTag } from "../utils/intakeReopen.js";
import { SUBMITTED_INTAKE_STATUSES } from "../utils/intakeStatus.js";
import { findInvalidAttachment } from "../utils/intakeAttachments.js";
import { loadAppSettings, resolvePackage } from "../services/appSettings.service.js";
import { canonicalizePackageCode } from "../services/packageCatalog.js";
import { applyFreezeResume } from "../../execution-engines/subscription-freeze-engine.js";
import { freezeAllowanceFor } from "./subscription.controller.js";

const INTAKE_LOCKED = {
  code: "INTAKE_LOCKED",
  error: "استمارتك معتمدة بالفعل. اطلب من الكوتش فتحها للتحديث.",
};

const hasActiveProgram = async (userId) => (await Program.count({ where: { user_id: userId, status: "ACTIVE" } })) > 0;

const HEALTH_DATA_CONSENT_REQUIRED = Object.freeze({
  error: "يجب الموافقة على معالجة البيانات الصحية قبل حفظ أو إرسال الاستمارة",
  code: "HEALTH_DATA_CONSENT_REQUIRED",
});

/** The form sends { answers: {...form} }; older callers send the form fields at the top level. */
const intakeHasConsent = (payload) => hasHealthDataConsent(payload?.answers) || hasHealthDataConsent(payload);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let nutritionFoodCatalog = null;
const loadFoodCatalog = async () => {
  if (!nutritionFoodCatalog) {
    const catalogPath = path.join(__dirname, "..", "..", "..", "data", "catalogs", "core-global-food-batch-v1.json");
    const data = await fs.readFile(catalogPath, "utf-8");
    nutritionFoodCatalog = JSON.parse(data);
  }
  return nutritionFoodCatalog;
};

// Helper: Format and decrypt intake submission answers safely
function formatSubmissionWithDecryptedAnswers(submissionInstance) {
  if (!submissionInstance) return null;
  const sub = submissionInstance.toJSON ? submissionInstance.toJSON() : { ...submissionInstance };
  if (sub.answers && sub.answers._isEncrypted && sub.answers.data) {
    try {
      sub.answers = decryptMedicalData(sub.answers.data);
    } catch (e) {
      console.warn("Failed to decrypt submission answers:", e.message);
    }
  }
  return sub;
}

// Helper: Build Explainable AI Safety & Rationale Audit
function generateAiRationaleAudit(intakePayload, masterProgram) {
  const base = unwrapAnswers(intakePayload);
  const personal = base.personal || base.client || {};
  const training = base.training || {};
  const medical = base.medical || {};
  const nutrition = base.nutrition || {};
  const body = base.body || {};
  const goals = base.goals || {};
  const cardio = base.cardio || {};

  const injuryExclusions = [];
  if (medical.conditions && medical.conditions.length > 0) {
    medical.conditions.forEach(c => {
      injuryExclusions.push(`تم تكييف التمارين لتناسب حالة (${c.conditionCode}) واستبعاد الحركات المجهدة للعمود الفقري والمفاصل المتأثرة.`);
    });
  } else {
    injuryExclusions.push("لم يتم تسجيل إصابات أو موانع حركية حرجة؛ البرنامج يعتمد على التمارين الحرة والمركبة بكامل المدى الحركي.");
  }

  const foodExclusions = [];
  const EXCLUSION_LABELS_AR = {
    EGGS: 'البيض ومنتجاته',
    EGG: 'البيض ومنتجاته',
    DAIRY: 'الألبان والأجبان',
    MILK: 'الألبان والأجبان',
    FISH_SEAFOOD: 'الأسماك والمأكولات البحرية والتونة',
    FISH: 'الأسماك والمأكولات البحرية',
    OATS: 'الشوفان',
    OAT: 'الشوفان',
    RED_MEAT: 'اللحوم الحمراء',
    MEAT: 'اللحوم الحمراء',
    PEANUTS_NUTS: 'المكسرات والفول السوداني',
    GLUTEN_WHEAT: 'القمح والجلوتين',
    WHEAT_GLUTEN: 'القمح والجلوتين',
    LEGUMES: 'البقوليات',
    EGGPLANT_VEG: 'الباذنجان والخضار المطبوخ',
    EGGPLANT: 'الباذنجان'
  };

  const excludedItemsList = Array.isArray(nutrition.excludedFoodsList) ? nutrition.excludedFoodsList.filter(f => f !== 'NONE') : [];
  if (excludedItemsList.length > 0) {
    const labels = excludedItemsList.map(code => EXCLUSION_LABELS_AR[code] || code).join("، ");
    foodExclusions.push(`تم استبعاد مسببات الحساسية والممنوعات بالكامل: (${labels}) واستبدالها ببدائل صحية آمنة 100%.`);
  } else if (nutrition.allergies && nutrition.allergies.length > 0) {
    const allergens = nutrition.allergies.map(a => EXCLUSION_LABELS_AR[a.substance] || a.substance).join("، ");
    foodExclusions.push(`تم استبعاد مسببات الحساسية بالكامل: (${allergens}) واستبدالها بمصادر بروتين وكارب آمنة 100%.`);
  }
  if (nutrition.dislikedFoods && nutrition.dislikedFoods.length > 0 && excludedItemsList.length === 0) {
    const disliked = nutrition.dislikedFoods.map(d => d.foodName || d.foodCode || d).join("، ");
    foodExclusions.push(`تم حذف الأطعمة غير المفضلة (${disliked}) من قائمة الوجبات وخيارات التبديل.`);
  }
  if (foodExclusions.length === 0) {
    foodExclusions.push("النظام الغذائي مرن وشامل لجميع مجموعات الطعام الصحية مع خيارات تبديل ذكية متنوعة.");
  }

  const cardioBpm = "120 - 135 bpm";
  // P1-B1: one step source for the message too — no invented 10000.
  const messageSteps = resolveDailySteps({ averageDailySteps: cardio.averageDailySteps });
  const cardioStrategy = `تم تحديد ${cardio.maxSessionsPerWeek || 3} جلسات كارديو أسبوعياً بنطاق نبضات حرق الدهون Zone 2 (${cardioBpm})${messageSteps.known ? ` بالإضافة إلى مستهدف ${messageSteps.value} خطوة يومياً لتحفيز نزول الدهون دون التأثير على الاستشفاء العضلي.` : ` بالإضافة إلى هدف مشي يومي يحدده المدرب بعد تسجيل خطواتك اليومية لتحفيز نزول الدهون دون التأثير على الاستشفاء العضلي.`}`;

  // P1-B3: no invented demographics here — a missing weight/height/age/sex
  // stays null (never 75 / 175 / 28 / male). The fallback math below runs
  // only when every input is genuinely present; otherwise the numbers stay
  // null and the rationale says the data is missing.
  const weightRaw = body.weightKg || base.weight_kg;
  const heightRaw = body.heightCm || base.height_cm;
  const ageRaw = personal.age || base.age;
  const sexRaw = personal.sex || base.sex || base.gender;
  const weight = weightRaw ? Number(weightRaw) : null;
  const height = heightRaw ? Number(heightRaw) : null;
  const age = ageRaw ? Number(ageRaw)
    : (personal.dateOfBirth ? (new Date().getFullYear() - new Date(personal.dateOfBirth).getFullYear()) : null);
  const isMale = sexRaw ? sexRaw !== 'FEMALE' : null;
  const bodyFat = Number(body.bodyFat || base.body_fat) || null;
  const demographicsPresent = Number.isFinite(weight) && Number.isFinite(height) && Number.isFinite(age) && isMale !== null;

  // Unify with masterProgram deterministic nutrition targets if available
  const targets = masterProgram?.nutrition_program?.targets || {};
  const macroTargets = masterProgram?.nutrition_program?.macro_targets || {};

  // 1. Calculate / Extract BMR
  let bmr = targets.bmr;
  if (!bmr) {
    if (!demographicsPresent) {
      bmr = null;
    } else if (bodyFat && bodyFat > 0 && bodyFat < 50) {
      const lbm = weight * (1 - bodyFat / 100);
      bmr = Math.round(370 + (21.6 * lbm));
    } else {
      bmr = Math.round(10 * weight + 6.25 * height - 5 * age + (isMale ? 5 : -161));
    }
  }

  // 2. Activity multiplier & TDEE
  // P1-B1: one step source — unknown steps take the sedentary floor (1.20)
  // instead of the old silent 6000. (This fallback has no normalized daily
  // activity available, so the activity ladder cannot apply here; the
  // primary TDEE path in the master engine does apply it.)
  let tdee = targets.tdee;
  if (!tdee) {
    if (bmr === null) {
      tdee = null;
    } else {
      const fallbackSteps = resolveDailySteps({ averageDailySteps: cardio.averageDailySteps }).value;
      const trainDays = Number(training.preferredDaysPerWeek) || 3;
      let activityMultiplier = stepsActivityFactor(fallbackSteps);
      if (trainDays >= 4) activityMultiplier += 0.10;
      else if (trainDays >= 3) activityMultiplier += 0.05;
      tdee = Math.round(bmr * (targets.activity_factor || activityMultiplier));
    }
  }

  // 3. Calorie Deficit / Surplus and Target Macros
  const targetCalories = targets.target_calories || macroTargets.calories_kcal || tdee || null;
  const proteinG = targets.protein_g || macroTargets.protein_g || (Number.isFinite(weight) ? Math.round(weight * 2.0) : null);
  const fatG = targets.fat_g || macroTargets.fat_g || (targetCalories ? Math.round((targetCalories * 0.22) / 9) : null);
  const carbG = targets.carbohydrate_g || targets.carb_g || macroTargets.carbohydrate_g || (targetCalories && proteinG !== null && fatG !== null ? Math.max(0, Math.round((targetCalories - (proteinG * 4) - (fatG * 9)) / 4)) : null);
  const proteinPerKg = targets.protein_per_kg || (weight > 0 && proteinG !== null ? (proteinG / weight).toFixed(1) : null);

  const mealCount = targets.meals_count || Number(nutrition.preferredMealCount) || 3;
  const mealProtein = proteinG !== null ? Math.round(proteinG / mealCount) : null;
  const mealFat = fatG !== null ? Math.round(fatG / mealCount) : null;
  const mealCarb = carbG !== null ? Math.round(carbG / mealCount) : null;

  const goalDesc = targets.calorie_adjustment_desc || (goals.primary === 'FAT_LOSS' ? 'عجز 20% للتنشيف' : goals.primary === 'MUSCLE_GAIN' ? 'فائض 10% للبناء العضلي' : 'سعرات صيانة وتثبيت');

  const macroRationale = (tdee === null || targetCalories === null || proteinG === null || fatG === null || carbG === null)
    ? 'بيانات أساسية ناقصة (وزن أو طول أو عمر أو جنس)؛ لم يتم حساب سعرات أو ماكروز حتى يتم توفيرها.'
    : `سعرات الصيانة (TDEE): ~${tdee} kcal. تم تطبيق ${goalDesc} لتصبح السعرات المستهدفة (${targetCalories} kcal) مقسمة بدقة: بروتين (${proteinG} جم بمعدل ${proteinPerKg} جم/كجم) + دهون صحية (${fatG} جم) + كاربوهيدرات (${carbG} جم). متوسط كل وجبة من الوجبات الـ (${mealCount}): ~${mealProtein} جم بروتين، ~${mealCarb} جم كارب، ~${mealFat} جم دهون مع توزيع الوجبات بما يخدم الشبع والأداء الرياضي.`;

  return {
    injury_exclusions: injuryExclusions,
    food_exclusions: foodExclusions,
    cardio_strategy: cardioStrategy,
    macro_rationale: macroRationale,
    target_calories_calculated: targetCalories,
    tdee_calculated: tdee,
    bmr_calculated: bmr,
    protein_g_calculated: proteinG,
    fat_g_calculated: fatG,
    carb_g_calculated: carbG,
    projected_weekly_change: goals.primary === 'FAT_LOSS' ? '-0.5 إلى -0.8 كجم/أسبوع' : '+0.25 إلى +0.4 كجم/أسبوع'
  };
}

/** The caller's IP, read the way the rate limiter reads it. */
const requestIp = (req) => req.headers?.["x-forwarded-for"] || req.socket?.remoteAddress || req.ip || "127.0.0.1";

// Client codes are sequential (1001, 1002 ...): a code alone never writes a client's medical intake.
const CLIENT_PHONE_MISMATCH = Object.freeze({
  code: "CLIENT_PHONE_MISMATCH",
  error: "كود العميل ورقم الموبايل مش متطابقين. ادخل بنفس الرقم المسجل عند الكوتش.",
});

// A submission the coach has already taken into payment or drafting: a stale
// open tab must not overwrite it or send it back to the review queue.
const INTAKE_ALREADY_IN_PROCESS = Object.freeze({
  code: "INTAKE_ALREADY_IN_PROCESS",
  error: "استمارتك مستلمة بالفعل والكوتش بيجهز خطتك، ولذلك لا يمكن إرسالها مرة أخرى. لو محتاج تعدل أي بيانات تواصل مع الكوتش.",
});

/**
 * Whether a client found by code may have their intake written with this phone: the phone on file
 * (same digits, or the same last 8 digits either way). A TEMP_ account has no phone to check, see
 * mayWriteTempAccount.
 */
// Pre-launch item 5: the public intake form must never be filled from,
// or bound to, a staff identity. Opening it without a client code while
// a coach session was active used to adopt the coach code/phone (stored
// browser keys) and the public endpoints then tried to create a CLIENT
// row carrying the coach phone (raw unique-constraint 500) — or link the
// submission to that identity. A staff code or a staff phone is now
// refused cleanly and neutrally before any user resolution or write.
const STAFF_INTAKE_IDENTITY_REFUSED = Object.freeze({
  code: "INTAKE_IDENTITY_NOT_ALLOWED",
  error: "بيانات الاستمارة غير صالحة. تأكد من كود المشترك ورقم الموبايل وحاول مرة أخرى.",
});
async function isStaffIntakeIdentity(cleanClientCode, rawPhone) {
  if (cleanClientCode) {
    const byCode = await User.findOne({ where: { client_code: cleanClientCode } }) ||
      await User.findOne({ where: { id: isNaN(parseInt(cleanClientCode, 10)) ? 0 : parseInt(cleanClientCode, 10) } });
    if (byCode && byCode.role !== 'CLIENT') return true;
  }
  const givenDigits = String(rawPhone || "").replace(/\D/g, "");
  if (givenDigits.length >= 8) {
    const staff = await User.findAll({
      where: { role: ['ADMIN', 'COACH'] },
      attributes: ['phone_number'],
    });
    const givenTail = givenDigits.slice(-8);
    if (staff.some((u) => String(u.phone_number || "").replace(/\D/g, "").endsWith(givenTail))) return true;
  }
  return false;
}

function mayWriteIntake(user, rawPhone) {
  const onFileRaw = String(user?.phone_number || "");
  const given = String(rawPhone || "").replace(/\D/g, "");
  const onFile = onFileRaw.replace(/\D/g, "");
  if (!given || !onFile) return false;
  return onFile === given
    || (given.length >= 8 && onFile.endsWith(given.slice(-8)))
    || (onFile.length >= 8 && given.endsWith(onFile.slice(-8)));
}

const INTAKE_LINK_REQUIRED = Object.freeze({
  code: "INTAKE_LINK_REQUIRED",
  error: "تعذر إكمال الطلب بهذه البيانات. من فضلك افتح الاستمارة من الرابط الذي أرسله لك الكوتش.",
});

/**
 * The session on a public route, if there is a valid one. Runs requireAuth itself (same token
 * sources, revocation and account-status checks); anything it refuses counts as anonymous.
 */
async function readOptionalSession(req) {
  let session = null;
  const probe = { headers: req.headers || {} };
  const sink = { status() { return sink; }, json() { return sink; } };
  await requireAuth(probe, sink, () => { session = probe.dbUser || null; });
  return session;
}

const isTempAccount = (user) => String(user?.phone_number || "").startsWith("TEMP_");

const newTempPhone = () => `TEMP_${String(crypto.randomInt(0, 100000000)).padStart(8, "0")}`;

/** A TEMP_ account is written by whoever started its draft, by its own session or by staff: never by code alone. */
async function mayWriteTempAccount(req, user, draftToken) {
  return isValidIntakeDraftToken(user, draftToken) || mayAttachByPhone(req, user);
}

/** A phone alone never attaches to an existing client: only that account's own session, or staff. */
async function mayAttachByPhone(req, user) {
  const session = await readOptionalSession(req);
  return Boolean(session && (session.id === user.id || session.role === "ADMIN" || session.role === "COACH"));
}

// An account with a password is written only by its own session, staff, or the draft's token.
const LOGIN_REQUIRED = Object.freeze({
  code: "LOGIN_REQUIRED",
  error: "الحساب ده له كلمة مرور. سجّل الدخول الأول علشان تكمل الاستمارة.",
});

// 0. Fetch existing intake draft or submitted status for client
export const getClientIntakeDraft = async (req, res) => {
  try {
    const rawCode = req.query.code || req.query.client_code || "";
    const rawPhone = req.query.phone || req.query.phone_number || "";
    const clientCode = String(rawCode).trim().replace(/^#+/, '').replace(/^client[-_]?/i, '');
    const cleanPhoneDigits = String(rawPhone).replace(/\D/g, '');

    // إحباط التخمين والتعداد: يلزم تمرير الكود ورقم الهاتف معاً
    if (!clientCode || !cleanPhoneDigits) {
      return res.status(200).json({ user: null, submission: null });
    }

    let user = await User.findOne({ where: { client_code: clientCode, role: 'CLIENT' } }) ||
               await User.findOne({ where: { id: isNaN(parseInt(clientCode, 10)) ? 0 : parseInt(clientCode, 10), role: 'CLIENT' } });

    if (!user) {
      await recordFailedAttempt(requestIp(req), clientCode);
      return res.status(200).json({ user: null, submission: null });
    }

    const userPhoneDigits = String(user.phone_number || '').replace(/\D/g, '');
    const isPhoneMatch = (
      user.phone_number === String(rawPhone).trim() ||
      userPhoneDigits === cleanPhoneDigits ||
      (cleanPhoneDigits.length >= 8 && userPhoneDigits.endsWith(cleanPhoneDigits.slice(-8))) ||
      (userPhoneDigits.length >= 8 && cleanPhoneDigits.endsWith(userPhoneDigits.slice(-8)))
    );

    if (!isPhoneMatch) {
      await recordFailedAttempt(requestIp(req), clientCode);
      return res.status(200).json({ user: null, submission: null });
    }

    if (isTempAccount(user) && !(await mayWriteTempAccount(req, user, req.headers?.["x-intake-draft-token"]))) {
      return res.status(200).json({ user: null, submission: null });
    }

    const submission = await IntakeSubmission.findOne({
      where: { user_id: user.id },
      order: [["id", "DESC"]]
    });

    // Reopened by the coach: the form opens again, prefilled with the last answers.
    const reopened = hasReopenTag(user.notes);
    const isSubmitted = !reopened && submission && SUBMITTED_INTAKE_STATUSES.includes(submission.status);
    const isApproved = submission && submission.status === "APPROVED";

    // Code + phone are not a secret (codes are sequential): the answers and the personal data go
    // only to the account's own session, staff, or the holder of the draft's token.
    if (!(await mayWriteTempAccount(req, user, req.headers?.["x-intake-draft-token"]))) {
      return res.status(200).json({
        user: null,
        submission: null,
        isSubmitted: Boolean(isSubmitted),
        isApproved: Boolean(!reopened && isApproved),
        reopened,
        login_required: true
      });
    }
    return res.status(200).json({
      user: {
        id: user.id,
        full_name: user.full_name,
        client_code: user.client_code,
        phone_number: user.phone_number,
        payment_status: user.payment_status
      },
      submission: submission ? formatSubmissionWithDecryptedAnswers(submission) : null,
      isSubmitted,
      isApproved: reopened ? false : isApproved,
      reopened
    });
  } catch (err) {
    console.error("getClientIntakeDraft error:", err);
    return res.status(500).json({ error: "فشل استرجاع بيانات الاستمارة", details: err.message });
  }
};

// 1. Client saves in-progress draft (Auto-save)
export const saveDraftIntake = async (req, res) => {
  try {
    const { client_code, code, phone_number, phone, full_name, progress_percent = 50, draft_token, ...intakePayload } = req.body;

    // Strict validation: reject impossible biometrics or invalid field values even in draft
    adaptIntakePayloadToCanonicalEngine(intakePayload);
    if (!intakeHasConsent(intakePayload)) return res.status(400).json(HEALTH_DATA_CONSENT_REQUIRED);
    const attachmentProblem = findInvalidAttachment(intakePayload);
    if (attachmentProblem) return res.status(400).json({ code: "INVALID_ATTACHMENT", error: attachmentProblem });

    const rawCode = client_code || code || "";
    const cleanClientCode = String(rawCode).replace(/^#+/, '').trim();
    const rawPhone = phone_number || phone || intakePayload.personal?.phone || "";
    const cleanPhone = rawPhone.trim() && rawPhone !== "01000000000" && !rawPhone.startsWith("TEMP_") ? rawPhone.trim() : null;
    // B26-C5: a name is only stored when one is actually supplied. A
    // generic placeholder is never persisted as the client's name: a
    // nameless client is stored with no name (null), and every display
    // falls back to a code-derived label instead.
    const suppliedName = full_name || `${intakePayload.personal?.firstName || ""} ${intakePayload.personal?.lastName || ""}`.trim();

    if (await isStaffIntakeIdentity(cleanClientCode, rawPhone)) {
      return res.status(403).json(STAFF_INTAKE_IDENTITY_REFUSED);
    }

    let user = null;
    let startedHere = false;
    if (cleanClientCode) {
      user = await User.findOne({ where: { client_code: cleanClientCode, role: 'CLIENT' } });
      if (user && isTempAccount(user)) {
        // Without the draft's token the code is ignored: a new visitor, and this account is not touched.
        if (!(await mayWriteTempAccount(req, user, draft_token))) user = null;
      } else if (user && !mayWriteIntake(user, rawPhone)) {
        await recordFailedAttempt(requestIp(req), cleanClientCode);
        return res.status(403).json(CLIENT_PHONE_MISMATCH);
      } else if (user?.password && !(await mayWriteTempAccount(req, user, draft_token))) {
        return res.status(401).json(LOGIN_REQUIRED);
      }
    }
    if (!user && cleanPhone) {
      user = await User.findOne({ where: { phone_number: cleanPhone, role: 'CLIENT' } });
      if (user && !(await mayWriteTempAccount(req, user, draft_token))) {
        await recordFailedAttempt(requestIp(req), cleanClientCode);
        return res.status(403).json(INTAKE_LINK_REQUIRED);
      }
    }

    if (!user) {
      user = await createClientWithNextCode({
        phone_number: cleanPhone || newTempPhone(),
        full_name: suppliedName || null,
        payment_status: 'PENDING',
        plan_approval_status: 'PENDING_COACH_REVIEW'
      });
      await user.reload();
      startedHere = true;
    }

    let submission = await IntakeSubmission.findOne({
      where: { user_id: user.id },
      order: [["id", "DESC"]]
    });

    // A reopened form drafts into a new row; the submitted one stays as it was.
    if (submission && submission.status !== "IN_PROGRESS" && hasReopenTag(user.notes)) submission = null;

    if (submission && ["PENDING_COACH_REVIEW", "PAYMENT_CONFIRMED", "DRAFT_GENERATED", "APPROVED"].includes(submission.status)) {
      // If already submitted or approved, do NOT overwrite answers via background auto-save
      return res.status(200).json({
        message: "الاستمارة معتمدة بالفعل ومحفوظة",
        client_code: user.client_code,
        submission_id: submission.id,
        isLocked: true,
        status: submission.status,
        progress_percent: 100
      });
    }

    if (!submission) {
      submission = await IntakeSubmission.create({
        user_id: user.id,
        answers: { _isEncrypted: true, data: encryptMedicalData(intakePayload) },
        status: "IN_PROGRESS",
        progress_percent: Math.min(Math.max(Number(progress_percent) || 20, 10), 99)
      });
    } else {
      submission.answers = { _isEncrypted: true, data: encryptMedicalData(intakePayload) };
      submission.progress_percent = Math.min(Math.max(Number(progress_percent) || 20, 10), 99);
      await submission.save();
    }

    return res.status(200).json({
      message: "تم حفظ مسودة الاستمارة تلقائياً",
      ...(startedHere || isValidIntakeDraftToken(user, draft_token) ? { draft_token: issueIntakeDraftToken(user) } : {}),
      client_code: user.client_code,
      submission_id: submission.id,
      progress_percent: submission.progress_percent
    });
  } catch (err) {
    if (err instanceof IntakeValidationError || err.name === "IntakeValidationError" || err.code === "INVALID_BIOMETRICS" || err.code === "INVALID_FIELD_VALUE") {
      return res.status(400).json({
        error: err.message,
        code: err.code || "VALIDATION_ERROR",
        field: err.field,
        value: err.value,
        issues: err.issues || []
      });
    }
    console.error("saveDraftIntake error:", err);
    return res.status(500).json({ error: "فشل حفظ المسودة", details: err.message });
  }
};

// 2. Client completes and submits intake form publicly to coach review queue
export const submitPublicIntake = async (req, res) => {
  try {
    const { client_code, code, phone_number, phone, full_name, draft_token, ...intakePayload } = req.body;

    // P1-B12: EVERY public submit counts (success or failure), so the
    // public form cannot be flooded with successful submissions. This
    // single count replaces the failure-only counting below: the phone
    // mismatch branch must not count again, or one submit counts twice.
    await recordIntakeSubmit(requestIp(req), String(client_code || code || ""));

    // Strict validation: reject impossible biometrics or invalid field values
    adaptIntakePayloadToCanonicalEngine(intakePayload);
    if (!intakeHasConsent(intakePayload)) return res.status(400).json(HEALTH_DATA_CONSENT_REQUIRED);
    const attachmentProblem = findInvalidAttachment(intakePayload);
    if (attachmentProblem) return res.status(400).json({ code: "INVALID_ATTACHMENT", error: attachmentProblem });

    const rawCode = client_code || code || "";
    const cleanClientCode = String(rawCode).replace(/^#+/, '').trim();
    const rawPhone = phone_number || phone || intakePayload.personal?.phone || "";
    const cleanPhone = rawPhone.trim() && rawPhone !== "01000000000" && !rawPhone.startsWith("TEMP_") ? rawPhone.trim() : null;
    // B26-C5: a name is only stored when one is actually supplied. A
    // generic placeholder is never persisted as the client's name: a
    // nameless client is stored with no name (null), and every display
    // falls back to a code-derived label instead.
    const suppliedName = full_name || `${intakePayload.personal?.firstName || ""} ${intakePayload.personal?.lastName || ""}`.trim();

    if (await isStaffIntakeIdentity(cleanClientCode, rawPhone)) {
      return res.status(403).json(STAFF_INTAKE_IDENTITY_REFUSED);
    }

    let user = null;
    if (cleanClientCode) {
      user = await User.findOne({ where: { client_code: cleanClientCode, role: 'CLIENT' } });
      if (user && isTempAccount(user)) {
        // Without the draft's token the code is ignored: a new visitor, and this account is not touched.
        if (!(await mayWriteTempAccount(req, user, draft_token))) user = null;
      } else if (user && !mayWriteIntake(user, rawPhone)) {
        // Already counted once at submit entry (recordIntakeSubmit above);
        // counting again here would double-count one submit.
        return res.status(403).json(CLIENT_PHONE_MISMATCH);
      } else if (user?.password && !(await mayWriteTempAccount(req, user, draft_token))) {
        return res.status(401).json(LOGIN_REQUIRED);
      }
    }
    if (!user && cleanPhone) {
      user = await User.findOne({ where: { phone_number: cleanPhone, role: 'CLIENT' } });
      // Already counted once at submit entry (recordIntakeSubmit above).
      if (user && !(await mayWriteTempAccount(req, user, draft_token))) {
        return res.status(403).json(INTAKE_LINK_REQUIRED);
      }
    }

    // Refuse before anything is written, the user row included.
    const reopened = Boolean(user) && hasReopenTag(user.notes);
    if (user && !reopened) {
      const latest = await IntakeSubmission.findOne({
        where: { user_id: user.id },
        order: [["id", "DESC"]],
        attributes: ["status"],
      });
      if (["PAYMENT_CONFIRMED", "DRAFT_GENERATED"].includes(latest?.status)) {
        return res.status(409).json(INTAKE_ALREADY_IN_PROCESS);
      }
      // An approved form is closed until the coach reopens it.
      if (latest?.status === "APPROVED") {
        return res.status(409).json(INTAKE_LOCKED);
      }
    }

    if (!user) {
      user = await createClientWithNextCode({
        phone_number: cleanPhone || newTempPhone(),
        full_name: suppliedName || null,
        payment_status: 'PENDING',
        plan_approval_status: 'PENDING_COACH_REVIEW'
      });
    } else {
      // B26-A (P2): never overwrite a stored name when the intake
      // supplies none. The intake form collects no name for an existing
      // client, so the old fallback used to erase the name the coach
      // entered at creation ("عميل تجريبي" became "متدرب جديد"). Only a
      // name the intake actually supplies replaces the stored one.
      if (suppliedName) user.full_name = suppliedName;
      if (cleanPhone && user.phone_number.startsWith('TEMP_')) {
        user.phone_number = cleanPhone;
      }
      // A client training on a published plan keeps seeing it while the coach reviews.
      if (!(await hasActiveProgram(user.id))) user.plan_approval_status = 'PENDING_COACH_REVIEW';
      if (reopened) user.notes = removeReopenTag(user.notes);
      await user.save();
    }

    let submission = await IntakeSubmission.findOne({
      where: { user_id: user.id },
      order: [["id", "DESC"]]
    });

    if (!submission || submission.status === 'APPROVED' || (reopened && submission.status !== 'IN_PROGRESS')) {
      submission = await IntakeSubmission.create({
        user_id: user.id,
        answers: { _isEncrypted: true, data: encryptMedicalData(intakePayload) },
        status: "PENDING_COACH_REVIEW",
        progress_percent: 100
      });
    } else {
      submission.answers = { _isEncrypted: true, data: encryptMedicalData(intakePayload) };
      submission.status = "PENDING_COACH_REVIEW";
      submission.progress_percent = 100;
      await submission.save();
    }

    return res.status(201).json({
      message: "تم استلام استمارتك بنجاح وإرسالها إلى كابتن كريم زكريا للمراجعة وتصميم الخطة المخصصة",
      client_code: user.client_code,
      user_id: user.id,
      submission_id: submission.id
    });
  } catch (err) {
    if (err instanceof IntakeValidationError || err.name === "IntakeValidationError" || err.code === "INVALID_BIOMETRICS" || err.code === "INVALID_FIELD_VALUE") {
      return res.status(400).json({
        error: err.message,
        code: err.code || "VALIDATION_ERROR",
        field: err.field,
        value: err.value,
        issues: err.issues || []
      });
    }
    console.error("submitPublicIntake error:", err);
    return res.status(500).json({ error: "فشل إرسال الاستمارة", details: err.message });
  }
};

// 3. Coach fetches all incoming intake applications with progress tracking
export const getAllIntakeSubmissions = async (req, res) => {
  try {
    // Gap #38: the JWT carries no role (it signs only { id, token_version }),
    // so reading req.user.role 403s even for the coach. requireAuth already
    // loads the role from the DB into req.dbUser — read it there. Fail-closed:
    // a caller with no DB role (or no DB user at all) is refused.
    const role = req.dbUser?.role;
    if (role !== "ADMIN" && role !== "COACH") {
      return res.status(403).json({ error: "الاطلاع على كافة الاستمارات مقصور على الكوتش والإدارة" });
    }
    const submissions = await IntakeSubmission.findAll({
      include: [
        {
          model: User,
          as: "user",
          attributes: ["id", "client_code", "full_name", "phone_number", "subscription_package", "subscription_price", "payment_status", "payment_method", "plan_approval_status", "createdAt"]
        }
      ],
      order: [["createdAt", "DESC"]]
    });

    const formattedSubmissions = submissions.map(formatSubmissionWithDecryptedAnswers);

    return res.status(200).json({ submissions: formattedSubmissions });
  } catch (err) {
    console.error("getAllIntakeSubmissions error:", err);
    return res.status(500).json({ error: "فشل استرجاع الاستمارات", details: err.message });
  }
};

// The coach's waiting list (sidebar badge): only the forms still awaiting a decision, without
// any health answers.
const AWAITING_COACH_STATUSES = ["PENDING_COACH_REVIEW", "PAYMENT_CONFIRMED", "DRAFT_GENERATED"];

export const getPendingIntakeSubmissions = async (req, res) => {
  try {
    const role = req.dbUser?.role;
    if (role !== "ADMIN" && role !== "COACH") {
      return res.status(403).json({ error: "الاطلاع على كافة الاستمارات مقصور على الكوتش والإدارة" });
    }
    const rows = await IntakeSubmission.findAll({
      where: { status: AWAITING_COACH_STATUSES },
      attributes: ["id", "user_id", "status", "createdAt"],
      include: [{ model: User, as: "user", attributes: ["id", "client_code", "full_name", "subscription_package"] }],
    });
    const submissions = rows.map((row) => row.toJSON()).sort(compareCoachPriority);
    return res.status(200).json({ submissions });
  } catch (err) {
    console.error("getPendingIntakeSubmissions error:", err);
    return res.status(500).json({ error: "فشل استرجاع الاستمارات" });
  }
};

// 4. Coach verifies payment details
export const verifyIntakePayment = async (req, res) => {
  try {
    const { submission_id } = req.params;
    const { subscription_package, subscription_price, payment_method, duration_months } = req.body;

    const submission = await IntakeSubmission.findByPk(submission_id, {
      include: [{ model: User, as: "user" }]
    });

    if (!submission) {
      return res.status(404).json({ error: "الاستمارة غير موجودة" });
    }

    const startDate = new Date();
    const user = submission.user;
    if (isPurged(user)) {
      return res.status(410).json({ error: "تم مسح هذا الحساب نهائياً ولا يمكن تعديله." });
    }
    if (user) {
      await loadAppSettings();
      const pkg = resolvePackage(canonicalizePackageCode(subscription_package || user.subscription_package));
      // A frozen account closes its freeze before the new period replaces the old one.
      if (user.subscription_status === "FROZEN") {
        user.notes = applyFreezeResume({
          client: user,
          now: startDate,
          options: { reason: "تأكيد دفع جديد", performedBy: req.user?.email || "COACH", allowanceDays: freezeAllowanceFor(user.subscription_package) }
        }).updated_notes;
      }
      const endDate = new Date(startDate);
      if (Number(duration_months) > 0) endDate.setMonth(endDate.getMonth() + Number(duration_months));
      else endDate.setDate(endDate.getDate() + pkg.total_days);

      user.payment_status = "PAID";
      user.payment_method = payment_method || "INSTAPAY";
      user.subscription_package = pkg.id;
      user.subscription_price = Number(subscription_price) || pkg.price_egp;
      user.subscription_start_date = startDate;
      user.subscription_end_date = endDate;
      user.subscription_status = "ACTIVE";
      await user.save();
    }

    submission.status = "PAYMENT_CONFIRMED";
    await submission.save();

    return res.status(200).json({
      message: "تم تأكيد دفع العميل وتحديث باقة الاشتراك بنجاح",
      submission,
      user
    });
  } catch (err) {
    console.error("verifyIntakePayment error:", err);
    return res.status(500).json({ error: "فشل تأكيد الدفع", details: err.message });
  }
};

// B34-G: the one draft build, shared by generateDraftFromIntake and by
// the publish-time rebuild in approveAndPublishIntake. A plan built for a
// medical-review client without a confirmation is a withheld stub (no
// meals, no training — by design, see the engine's H4 strip). When the
// coach's medical-review confirmation is on record, the same build runs
// with the confirmed-review context and produces the full plan.
async function buildDraftMasterProgram({ intakePayload, phoneNumber, medicalReviewConfirmed = false }) {
  const evaluationContext = Object.freeze({
    system_time: new Date().toISOString(),
    assessmentDate: new Date().toISOString().split("T")[0],
    ...(medicalReviewConfirmed ? { medical_review_confirmed: true } : {})
  });

  const canonicalIntake = adaptIntakePayloadToCanonicalEngine(intakePayload);
  const intakeDecision = evaluateIntake(canonicalIntake, evaluationContext);

  const catalog = await loadFoodCatalog();

  // B33: the draft is built from the ADAPTED intake, exactly like the
  // published generation paths (program.controller.js generateProgram /
  // preview / generateAndSaveProgram all adapt first). The raw answers
  // carry neck + waist tape measures and bare medical flags the adapter
  // strips, so feeding them to the engine changed the targets: on the
  // trial persona the raw draft gave 2533 / 180 / 314 / 62 (Katch-
  // McArdle, Navy body fat from the raw tape measures) while every other
  // path (review panel, regeneration, preview) gives 2562 / 202 / 297 /
  // 63 (Mifflin-St Jeor). The country key is kept on top of the
  // canonical intake — it only orders local foods first in the swaps
  // and does not move the targets.
  // The engine returns frozen stage objects; the saved program is a JSON
  // document every later step mutates (cycle stamps, target syncs), so
  // the build is cloned into a plain object here, once.
  const rawProgram = JSON.parse(JSON.stringify(buildMasterEngineV2({
    intake: toEngineInput(canonicalIntake, intakePayload, resolveCountryFromPhone(phoneNumber)),
    evaluationContext,
    nutritionFoodCatalog: catalog,
    options: {}
  })));

  let rawCalories = rawProgram.nutrition_program?.macro_targets?.calories_kcal || 2000;
  let rawProtein = rawProgram.nutrition_program?.macro_targets?.protein_g || 150;
  let rawCarbs = rawProgram.nutrition_program?.macro_targets?.carbohydrate_g || 150;
  let rawFats = rawProgram.nutrition_program?.macro_targets?.fat_g || 50;

  // Failsafe Bounds
  rawCalories = Math.max(1200, Math.min(rawCalories, 5000));
  rawProtein = Math.max(50, Math.min(rawProtein, 300));
  rawFats = Math.max(30, Math.min(rawFats, 150));
  rawCarbs = Math.max(20, Math.min(rawCarbs, 600));

  const masterProgram = {
    ...rawProgram,
    ai_rationale: generateAiRationaleAudit(intakePayload, rawProgram),
    nutrition: {
      targets: {
        calories: rawCalories,
        protein: rawProtein,
        carbs: rawCarbs,
        fats: rawFats
      },
      meals: rawProgram.nutrition_program?.culinary_meals || []
    },
    training: {
      weeks: rawProgram.training_program?.weeks || [],
      sessions: rawProgram.training_program?.weeks?.[0]?.sessions || []
    }
  };
  return { masterProgram, intakeDecision };
}

// 5. Coach triggers AI generation of program draft with Explainable AI Rationale
export const generateDraftFromIntake = async (req, res) => {
  try {
    const { submission_id } = req.params;

    const submission = await IntakeSubmission.findByPk(submission_id, {
      include: [{ model: User, as: "user" }]
    });

    if (!submission) {
      return res.status(404).json({ error: "الاستمارة غير موجودة" });
    }

    let intakePayload = submission.answers;
    if (intakePayload && intakePayload._isEncrypted) {
      intakePayload = decryptMedicalData(intakePayload.data);
    }

    // Pregnancy and kidney disease are followed by the client's own doctor: no plan is built.
    const scope = assessServiceScope(intakePayload);
    if (!scope.supported) {
      return res.status(422).json(outsideScopeResponse(scope));
    }

    const { masterProgram, intakeDecision } = await buildDraftMasterProgram({
      intakePayload,
      phoneNumber: submission.user?.phone_number
    });
    if (intakeDecision.plan_status === "BLOCKED") {
      return res.status(400).json({
        error: "الاستمارة تحتاج مراجعة طبية خاصة لوجود موانع حرجة",
        reasons: intakeDecision.decision_reasons
      });
    }

    // Save as DRAFT program — B9-2 (B8-1 residual): route through the shared
    // createProgramRow helper so the version is max(existing versions for
    // this client) + 1 instead of a hardcoded 1. A second intake draft for
    // the same client must stamp version 2, not version 1 again. DRAFT
    // rows never archive anything (the helper archives only ACTIVE creates).
    const savedProgram = await createProgramRow(submission.user_id, masterProgram, "DRAFT");

    submission.status = "DRAFT_GENERATED";
    submission.reviewed_at = new Date();
    await submission.save();

    // With a published plan still running, the client keeps seeing it until the new one is published.
    if (submission.user && !(await hasActiveProgram(submission.user_id))) {
      submission.user.plan_approval_status = "DRAFT";
      await submission.user.save();
    }

    return res.status(200).json({
      message: "تم بناء مسودة الخطة الذكية بنجاح وجاهزة للتخصيص والمراجعة من الكابتن",
      program_id: savedProgram.id,
      submission_id: submission.id,
      user_id: submission.user?.client_code || submission.user_id,
      master_program: masterProgram
    });
  } catch (err) {
    if (err instanceof IntakeValidationError || err.name === "IntakeValidationError" || err.code === "INVALID_BIOMETRICS" || err.code === "INVALID_FIELD_VALUE") {
      return res.status(400).json({
        error: err.message,
        code: err.code || "VALIDATION_ERROR",
        field: err.field,
        value: err.value,
        issues: err.issues || []
      });
    }
    console.error("generateDraftFromIntake error:", err);
    return res.status(500).json({ error: "فشل توليد مسودة الخطة", details: err.message });
  }
};

// 6. Coach approves and publishes the final program to the client's account
export const approveAndPublishIntake = async (req, res) => {
  try {
    const { submission_id } = req.params;
    const { coach_notes } = req.body || {};

    const submission = await IntakeSubmission.findByPk(submission_id, {
      include: [{ model: User, as: "user" }]
    });

    if (!submission) {
      return res.status(404).json({ error: "الاستمارة غير موجودة" });
    }

    // The same gate on the way out: a draft made before this rule is not published either.
    let scopeAnswers = submission.answers;
    if (scopeAnswers && scopeAnswers._isEncrypted) {
      scopeAnswers = decryptMedicalData(scopeAnswers.data);
    }
    const scope = assessServiceScope(scopeAnswers);
    if (!scope.supported) {
      return res.status(422).json(outsideScopeResponse(scope));
    }

    let program = await Program.findOne({
      where: { user_id: submission.user_id },
      order: [["id", "DESC"]]
    });

    if (!program) {
      return res.status(404).json({ error: "لم يتم توليد مسودة خطة لهذا المتدرب بعد" });
    }

    // B23-09: the publish gate is narrowed to clinical flags only — a
    // COACH-level flag (a medication flag, an unconfirmed allergy) no
    // longer needs the confirmation click. A BLOCKED intake decision is
    // never publishable, with or without a confirmation.
    const medicalReview = await resolvePublishMedicalReview(submission.user_id);
    if (medicalReview.blocked) {
      return res.status(409).json({
        code: PLAN_BLOCKED,
        error: "الاستمارة مرفوضة ويجب استكمالها أولاً، فلا يمكن نشر الخطة.",
        reasons: medicalReview.blocked_reasons,
      });
    }
    if (medicalReview.required && req.body?.medical_review_confirmed !== true) {
      return res.status(409).json({
        code: MEDICAL_REVIEW_CONFIRMATION_REQUIRED,
        error: medicalReview.has_medical_flag
          ? "هذا المتدرب يحتاج مراجعة طبية قبل اعتماد الخطة. راجع الحالة مع الطبيب المعالج ثم أكد المراجعة لنشر الخطة."
          : "هذه الخطة تحمل ملاحظات مراجعة يجب تأكيدها قبل النشر. راجع الملاحظات المرفقة ثم أكد المراجعة لنشر الخطة.",
        reasons: medicalReview.reasons,
      });
    }

    // B34-G: the draft of a medical-review client is a withheld stub (no
    // meals, no training) by design. Publishing the stub would serve the
    // client an empty plan, so once the coach's confirmation has passed
    // the gate above, rebuild the full plan from the intake with the
    // confirmed-review context and publish THAT. A confirmed evaluation
    // that still carries a blocked candidate (it hides under the medical
    // status) refuses here too — a confirmation never unblocks a refused
    // intake.
    if (program.program_data?.nutrition_program?.withheld === true) {
      if (req.body?.medical_review_confirmed !== true) {
        return res.status(409).json({
          code: MEDICAL_REVIEW_CONFIRMATION_REQUIRED,
          error: "هذه الخطة محجوبة لمراجعة طبية؛ أكّد المراجعة الطبية أولاً حتى تُبنى الخطة الكاملة وتُنشر.",
          reasons: medicalReview.reasons,
        });
      }
      const { masterProgram: rebuiltProgram, intakeDecision: confirmedDecision } =
        await buildDraftMasterProgram({
          intakePayload: scopeAnswers,
          phoneNumber: submission.user?.phone_number,
          medicalReviewConfirmed: true
        });
      if (confirmedDecision.plan_status === "BLOCKED") {
        return res.status(409).json({
          code: PLAN_BLOCKED,
          error: "الاستمارة مرفوضة ويجب استكمالها أولاً، فلا يمكن نشر الخطة.",
          reasons: confirmedDecision.decision_reasons,
        });
      }
      program.program_data = {
        ...rebuiltProgram,
        medical_review_confirmation: {
          confirmed: true,
          confirmed_by_user_id: req.user?.id ?? null,
          confirmed_at: new Date().toISOString(),
          reasons: medicalReview.reasons,
        },
      };
      program.changed('program_data', true);
    }

    // Same checks as the client's own read, before anything is saved.
    const refusal = await refusePlanDelivery(submission.user_id, program.program_data, {
      publish: true,
      acknowledgeHeldSlots: req.body?.acknowledge_held_slots === true,
    });
    if (refusal) return res.status(refusal.status).json(refusal.body);

    if (program.status !== "ACTIVE") {
      program.program_data = startCycleOnPublish(program.program_data);
      program.changed('program_data', true);
    }
    program.status = "ACTIVE";
    if (coach_notes && typeof program.program_data === 'object' && program.program_data !== null) {
      program.program_data.coach_notes = coach_notes;
      program.changed('program_data', true);
    }
    await program.save();

    // Gap #7 (B6-3): publishing this row must not leave another ACTIVE program
    // beside it (the usual case is a new draft going live while the previous
    // plan is still ACTIVE). The existing-row republish path in
    // updateCustomProgram keeps the same archive call for its status flip;
    // this path is the same shape (status flip + save), not a create, so it
    // uses the shared helper directly instead of createProgramRow.
    await archiveSupersededActivePrograms(submission.user_id, program.id);

    submission.status = "APPROVED";
    submission.coach_notes = coach_notes || "تم اعتماد وتفعيل الخطة من قبل الكابتن";
    await submission.save();

    if (submission.user) {
      submission.user.plan_approval_status = "APPROVED";
      await submission.user.save();
    }

    recordAuditEvent({
      event: "PROGRAM_PUBLISHED",
      req,
      status: "SUCCESS",
      userId: req.user?.id || "COACH",
      userRole: req.user?.role || "COACH",
      details: {
        submission_id,
        program_id: program.id,
        target_user_id: submission.user_id,
        coach_notes: coach_notes || null
      }
    });

    // P2-C7: the client is notified inside the app that their plan is live.
    // Fire-and-forget on purpose: a notification failure must never undo a
    // successful publish, so it is logged and never thrown.
    if (submission.user?.client_code) {
      notifyProgramPublished(submission.user.client_code).catch((notifyErr) => {
        console.warn("P2-C7: program-published notification failed:", notifyErr.message);
      });
    }

    return res.status(200).json({
      message: "تم اعتماد ونشر الخطة لحساب المتدرب بنجاح وتفعيلها في الويب وتطبيق الموبايل",
      submission,
      program,
      user: submission.user
    });
  } catch (err) {
    console.error("approveAndPublishIntake error:", err);
    return res.status(500).json({ error: "فشل اعتماد الخطة", details: err.message });
  }
};

export const submitIntake = submitPublicIntake;
export const getIntakeSubmission = async (req, res) => {
  try {
    const { id } = req.params;
    const submission = await IntakeSubmission.findByPk(id, {
      include: [{ model: User, as: "user" }]
    });
    if (!submission) return res.status(404).json({ error: "Submission not found" });

    if (req.user) {
      // The token carries no role: it is read from the database row requireAuth loaded, so a
      // role claimed by the client is never trusted.
      const ownership = evaluateResourceOwnership({
        requestingUser: { id: req.user.id, role: req.dbUser?.role },
        targetClientId: submission.user_id,
        action: normalizeRole(req.dbUser?.role) === "CLIENT" ? "READ_OWN_PROGRAM" : "READ_ALL_CLIENTS"
      });
      if (!ownership.is_authorized) {
        return res.status(ownership.status_code || 403).json({ error: ownership.message_ar });
      }
    }

    return res.status(200).json({ submission: formatSubmissionWithDecryptedAnswers(submission) });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};

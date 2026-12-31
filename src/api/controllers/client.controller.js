import fs from "fs";
import path from "path";
import sequelize from "../config/database.js";
import { 
  User, 
  IntakeSubmission, 
  Program, 
  CheckinSubmission, 
  ProgressPhoto, 
  WorkoutLog, 
  Order, 
  NutritionPlan, 
  WorkoutPlan,
  MealLog
} from "../models/index.js";
import { recordAuditEvent } from "../services/auditLog.service.js";
import { createClientWithNextCode } from "../services/clientCode.service.js";
import { decryptMedicalData } from "../../utils/crypto.js";
import { canonicalizePackageCode, normalizePaymentChannel, resolveSubscriptionDays } from "../utils/paymentChannels.js";
import { loadAppSettings, resolvePackage } from "../services/appSettings.service.js";
import { resolveEffectiveSubscription } from "../../execution-engines/subscription-state-engine.js";
import { hasReopenTag } from "../utils/intakeReopen.js";
import { normalizePhone } from "../utils/phone.js";
import { resolveStoredCardioStepsReview } from "../services/cardioStepsReview.js";
import { PROGRESS_PHOTOS_DIR } from "../config/storagePaths.js";

// B26-B (K9): the customers list's cardio number, from the published plan.
//
// The old derivation chained `??` and stopped at the engine's 0: the
// engine prescribes NO_ADDITIONAL_CARDIO (0 sessions) for a fat-loss
// client whose steps do the work, but the editor-saved flat cardio says
// 3 sessions a week — and 0 always won, so the list showed a client
// whose published plan has cardio as "0 sessions (pending)". Here a 0 is
// not a prescription, it is the absence of one: the first POSITIVE value
// wins (prescription first, then the weekly schedule, then the editor's
// flat cardio), and a plan that really prescribes nothing keeps 0. No
// plan at all keeps the old 3-session default.
function firstPositive(...values) {
  for (const v of values) {
    const n = typeof v === 'number' ? v : Number(v);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

export function resolveClientCardioSummary(programData) {
  const plan = programData || null;
  if (!plan) return { sessions: 3, stepsTarget: null, strategy: null, hasPlan: false, cardioStepsReview: null };
  const prescription = plan.cardio_program?.prescription || {};
  const scheduleSessions = plan.cardio_program?.weekly_schedule?.sessions;
  const flat = plan.cardio || {};
  const sessions = firstPositive(
    prescription.recommended_sessions,
    Array.isArray(prescription.sessions) ? prescription.sessions.length : null,
    Array.isArray(scheduleSessions) ? scheduleSessions.length : null,
    flat.weekly_sessions,
    flat.frequency_per_week
  ) ?? 0;
  const stepsTarget = firstPositive(
    prescription.daily_step_target,
    flat.neat_target_steps,
    flat.daily_step_target
  );
  const strategy = plan.cardio_program?.plan_specification?.strategy
    || prescription.strategy
    || flat.strategy
    || null;
  // B37-4: the stamped «راجع ترقية الكارديو» flag (new cycle) rides the
  // summary so the client list can show it; a session client never has one.
  const cardioStepsReview = sessions > 0 ? null : resolveStoredCardioStepsReview(plan);
  return { sessions, stepsTarget, strategy, hasPlan: true, cardioStepsReview };
}

export const addClient = async (req, res) => {
  try {
    const { phone_number, full_name, subscription_package = 'ELITE_3_PLUS_1', subscription_price, subscription_duration_days, payment_method = 'INSTAPAY' } = req.body;
    
    if (!phone_number) {
      return res.status(400).json({ error: "phone_number is required" });
    }
    const phone = normalizePhone(phone_number);
    if (!phone) {
      return res.status(400).json({
        code: "INVALID_PHONE",
        error: "رقم الموبايل غير صحيح. اكتب رقم مصري (01 وبعده 9 أرقام) أو رقم دولي يبدأ بـ + وكود الدولة.",
      });
    }

    // The same number typed any other way (+20, 0020, spaces, Arabic digits) is the same account.
    const existingUser = (await User.findAll({ attributes: ['id', 'role', 'client_code', 'full_name', 'phone_number'] }))
      .find((u) => u.phone_number === phone_number || normalizePhone(u.phone_number) === phone);
    if (existingUser) {
      if (existingUser.role === 'CLIENT') {
        return res.status(409).json({
          code: "PHONE_ALREADY_REGISTERED",
          error: `المشترك مسجل بالفعل بكود #${existingUser.client_code}`,
          existing: { client_code: existingUser.client_code, full_name: existingUser.full_name },
        });
      } else {
        return res.status(400).json({ error: "رقم الهاتف مسجل بالفعل كحساب مدرب في المنظومة" });
      }
    }

    // B28 (P13 / K4): creating the code IS the payment — Karim collects the
    // money first, so the subscription activates at creation with the price
    // and duration the package carries. The modal sends the marketing code
    // (MAX_4M ...) and the total days (base + bonus); both are honoured
    // here instead of a fixed 120 days. The channel is the one the coach
    // picked at creation; an unknown value keeps the INSTAPAY default.
    const canonicalPackage = canonicalizePackageCode(subscription_package) || 'ELITE_3_PLUS_1';
    await loadAppSettings();
    const pkg = resolvePackage(canonicalPackage);
    const durationDays = resolveSubscriptionDays(subscription_duration_days, pkg.total_days);
    const startDate = new Date();
    const endDate = new Date();
    endDate.setDate(startDate.getDate() + durationDays);

    const newUser = await createClientWithNextCode({
      phone_number: phone,
      full_name,
      subscription_package: canonicalPackage,
      subscription_price: subscription_price || pkg.price_egp,
      payment_status: 'PAID',
      payment_method: normalizePaymentChannel(payment_method) || 'INSTAPAY',
      subscription_start_date: startDate,
      subscription_end_date: endDate,
      subscription_status: 'ACTIVE'
    });

    return res.status(201).json({ user: newUser, client: newUser });
  } catch (err) {
    console.error("addClient error:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
};

export const getClients = async (req, res) => {
  try {
    const clients = await User.findAll({
      where: { role: 'CLIENT' },
      include: [
        {
          model: IntakeSubmission,
          as: "intakeSubmissions",
          attributes: ['id', 'status', 'answers', 'createdAt']
        },
        {
          model: Program,
          as: "programs",
          where: { status: 'ACTIVE' },
          required: false,
          attributes: ['id', 'status', 'version', 'program_data', 'updatedAt', 'createdAt']
        },
        {
          model: CheckinSubmission,
          as: "checkinSubmissions",
          required: false,
          attributes: ['id', 'status', 'week_number', 'average_weight_kg', 'waist_circumference_cm', 'analysis_output', 'createdAt']
        }
      ],
      order: [['id', 'ASC']]
    });

    await loadAppSettings();
    const now = new Date();
    // Sort clients numerically by client_code
    const sortedClients = clients.slice().sort((a, b) => {
      const codeA = parseInt(a.client_code || a.id, 10);
      const codeB = parseInt(b.client_code || b.id, 10);
      if (!isNaN(codeA) && !isNaN(codeB)) return codeA - codeB;
      return (a.client_code || '').localeCompare(b.client_code || '');
    });

    const enrichedClients = sortedClients.map(client => {
      const c = client.toJSON();
      // days_remaining is null when the account has no end date.
      const { status: calculatedStatus, days_remaining: daysRemaining } = resolveEffectiveSubscription(c, now);

      // 1. Decrypt Intake Answers if encrypted
      // A half-filled update draft does not stand in for the submitted answers.
      const submissionsByAge = (c.intakeSubmissions || []).slice().sort((a, b) => (b.id || 0) - (a.id || 0));
      const intake = submissionsByAge.find((s) => s.status !== 'IN_PROGRESS') || submissionsByAge[0];
      let intakeAns = intake?.answers;
      if (intakeAns) {
        try {
          const raw = intakeAns._isEncrypted ? intakeAns.data : intakeAns;
          const dec = typeof raw === 'string' ? decryptMedicalData(raw) : raw;
          intakeAns = dec?.answers || dec || intakeAns;
        } catch {
          // Keep raw intakeAns if decryption fails
        }
      }

      // 2. Select Latest Active Program
      const activePrograms = (c.programs || []).slice().sort((a, b) => {
        const timeA = new Date(a.updatedAt || a.createdAt || 0).getTime();
        const timeB = new Date(b.updatedAt || b.createdAt || 0).getTime();
        return timeB - timeA;
      });
      const activeProg = activePrograms[0]?.program_data;

      // 3. Training logistics & split. Every figure here is quoted to clients, so it comes from the
      // published plan or stays null: nothing is filled in for a client without one.
      const trainingDays = activeProg?.training_program?.weeks?.[0]?.sessions?.length ||
                           activeProg?.training_program?.sessions?.length ||
                           activeProg?.training?.sessions?.length || null;

      const rawSplit = activeProg?.training_program?.split_code ||
                       activeProg?.training_program?.split ||
                       activeProg?.training?.split || '';

      let trainingSplit = null;
      if (/UPPER|LOWER/i.test(rawSplit)) trainingSplit = 'علوي / سفلي';
      else if (/PPL|PUSH_PULL/i.test(rawSplit)) trainingSplit = 'دفع / سحب / أرجل';
      else if (/FULL_BODY/i.test(rawSplit)) trainingSplit = 'كامل الجسم';
      else if (/BRO|BODY_PART|ARNOLD/i.test(rawSplit)) trainingSplit = 'عضلات منفصلة';

      // 4. Nutrition targets (macro_targets is what an approved adjustment writes).
      const macros = activeProg?.nutrition_program?.macro_targets || {};
      const targets = activeProg?.nutrition_program?.targets || {};
      const daily = activeProg?.nutrition_program?.daily_targets || {};
      const simple = activeProg?.nutrition?.targets || {};
      const nutritionCalories = macros.calories_kcal || targets.target_calories || targets.total_calories ||
                                targets.calories_kcal || daily.calories || simple.calories || null;
      const nutritionProtein = macros.protein_g || targets.protein_g || targets.total_protein_g ||
                               daily.protein || simple.protein || null;
      const nutritionCarbs = macros.carbohydrate_g || targets.carbohydrate_g || targets.carb_g || simple.carbs || null;
      const nutritionFat = macros.fat_g || targets.fat_g || simple.fats || null;

      // 5. Cardio prescription — first positive value wins (see
      // resolveClientCardioSummary above); a 0 never blocks a real number.
      const cardioSummary = resolveClientCardioSummary(activeProg);
      const cardioSessions = cardioSummary.sessions;

      // 6. Fitness Goal
      // B29 (P3 / C4): one canonical wording — the customers list must
      // spell the goal exactly like the editor, the plan tab and the PDF.
      // Recomposition first: its full label contains "نزول دهون" and must
      // not fall through to plain fat loss, and a stored full label must
      // never be re-shortened.
      const rawGoal = c.goal || intakeAns?.primary_goal || activeProg?.client_profile?.goal || '';
      const rawGoalStr = String(rawGoal);
      let cleanGoal = null;
      if (rawGoalStr) cleanGoal = 'نزول دهون ووزن';
      if (/recomp|ريكومب|شد وبناء عضل/i.test(rawGoalStr)) cleanGoal = 'نزول دهون مع شد وبناء عضل';
      else if (/muscle|bulk|hypertrophy|تضخيم|زيادة عضل/i.test(rawGoalStr)) cleanGoal = 'زيادة عضل ووزن';
      else if (/health|fitness|لياقة|صحة/i.test(rawGoalStr)) cleanGoal = 'صحة عامة ولياقة';

      // 7. Clinical & Medical alert
      // The form stores ['none'] for "no condition": that is not a condition.
      const isNone = (entry) => String(entry).toLowerCase() === 'none';
      const selectedConditions = [].concat(intakeAns?.medical_conditions?.selected || []);
      const onlyNone = selectedConditions.length > 0 && selectedConditions.every(isNone);
      const hasMedical = Boolean(
        (intakeAns?.medical_conditions?.has_conditions && !onlyNone) ||
        selectedConditions.some((entry) => !isNone(entry)) ||
        activeProg?.clinical_safety_shield?.status === 'ACTIVE' ||
        [].concat(activeProg?.client_profile?.conditions || []).some((entry) => !isNone(entry))
      );

      // Checkin submissions resolution & triage (authoritative source of truth)
      const allCheckins = (c.checkinSubmissions || []).slice().sort((a, b) => (Number(b.week_number) || 0) - (Number(a.week_number) || 0));
      const pendingCheckins = allCheckins.filter(ch => ch.status === 'PENDING_REVIEW');
      const latestCheckin = allCheckins[0] || null;
      let latestCheckinAnalysis = {};
      try {
        latestCheckinAnalysis = typeof latestCheckin?.analysis_output === 'string'
          ? JSON.parse(latestCheckin.analysis_output)
          : (latestCheckin?.analysis_output || {});
      } catch {
        latestCheckinAnalysis = {};
      }
      const isMeasurementCorrected = Boolean(latestCheckinAnalysis?.is_measurement_corrected);

      // Height and weight resolution (Source of Truth priority: Latest Checkin > Intake > Active Program Profile)
      const clientWeight = latestCheckin?.average_weight_kg != null
        ? Number(latestCheckin.average_weight_kg)
        : (intakeAns?.weight_kg != null
          ? Number(intakeAns.weight_kg)
          : (activeProg?.client_profile?.weight != null ? Number(activeProg.client_profile.weight) : null));

      const clientHeight = intakeAns?.height_cm != null
        ? Number(intakeAns.height_cm)
        : (activeProg?.client_profile?.height != null ? Number(activeProg.client_profile.height) : null);

      const clientAge = intakeAns?.age != null
        ? Number(intakeAns.age)
        : (activeProg?.client_profile?.age != null ? Number(activeProg.client_profile.age) : null);

      const clientGender = c.gender || intakeAns?.gender || activeProg?.client_profile?.gender || 'MALE';

      let measurementSource = { type: 'NONE', label_ar: 'لا توجد قياسات مسجلة' };
      if (latestCheckin && clientWeight) {
        measurementSource = {
          type: 'CHECKIN',
          week_number: latestCheckin.week_number,
          date: latestCheckin.createdAt,
          is_corrected: isMeasurementCorrected,
          corrected_at: latestCheckinAnalysis.measurement_corrections?.[latestCheckinAnalysis.measurement_corrections.length - 1]?.corrected_at || null,
          label_ar: `آخر متابعة (الأسبوع ${latestCheckin.week_number}) — ${clientWeight} كجم${isMeasurementCorrected ? ' (مصحح بواسطة الكوتش)' : ''}`
        };
      } else if (intakeAns?.weight_kg) {
        measurementSource = {
          type: 'INTAKE',
          date: intake?.createdAt || null,
          is_corrected: false,
          label_ar: `استمارة المتدرب — ${clientWeight} كجم`
        };
      }

      return {
        ...c,
        checkin_interval_days: resolvePackage(c.subscription_package).checkin_interval_days,
        intake_reopened: hasReopenTag(c.notes),
        weight_kg: clientWeight,
        // Never a check-in weight: the screens read the first check-in only when this is unknown.
        starting_weight: Number(activeProg?.client_profile?.starting_weight ?? intakeAns?.weight_kg ?? intakeAns?.body?.weightKg) || null,
        height_cm: clientHeight,
        age: clientAge,
        gender: clientGender,
        latest_measurement_source: measurementSource,
        is_measurement_corrected: isMeasurementCorrected,
        days_remaining: daysRemaining,
        daysRemaining: daysRemaining,
        subscription_status: calculatedStatus,
        needs_first_plan: activePrograms.length === 0 || c.plan_approval_status === 'PENDING_COACH_REVIEW',
        has_pending_checkin: pendingCheckins.length > 0,
        pending_checkins_count: pendingCheckins.length,
        status: calculatedStatus,
        plan_summary: {
          trainingDays,
          trainingSplit,
          nutritionCalories,
          nutritionProtein,
          nutritionCarbs,
          nutritionFat,
          cardioSessions,
          cardioStepsTarget: cardioSummary.stepsTarget,
          cardioStrategy: cardioSummary.strategy,
          cardioHasPlan: Boolean(activeProg),
          cardioStepsReview: cardioSummary.cardioStepsReview || null,
          cleanGoal,
          hasMedical
        }
      };
    });

    return res.status(200).json({ clients: enrichedClients });
  } catch (err) {
    console.error("getClients error:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
};

export const deleteClient = async (req, res) => {
  try {
    const { id } = req.params;
    let client = await User.findOne({ where: { id, role: 'CLIENT' } });
    if (!client && !isNaN(id)) {
      client = await User.findOne({ where: { id: parseInt(id, 10), role: 'CLIENT' } });
    }
    if (!client) {
      const cleanCode = String(id).replace(/^#+/, '').replace(/^client[-_]?/i, '').trim();
      client = await User.findOne({ where: { client_code: cleanCode, role: 'CLIENT' } });
    }

    if (!client) {
      return res.status(404).json({ error: "المشترك غير موجود" });
    }

    const clientId = client.id;
    const targetCode = client.client_code;

    // 1. حذف الجداول المرتبطة وحساب المشترك داخل معاملة ذرية متتالية
    await sequelize.transaction(async (t) => {
      await WorkoutLog.destroy({ where: { user_id: clientId }, transaction: t });
      await MealLog.destroy({ where: { user_id: clientId }, transaction: t });
      await ProgressPhoto.destroy({ where: { user_id: clientId }, transaction: t });
      await CheckinSubmission.destroy({ where: { user_id: clientId }, transaction: t });
      await Order.destroy({ where: { client_id: clientId }, transaction: t });
      await NutritionPlan.destroy({ where: { user_id: clientId }, transaction: t });
      await WorkoutPlan.destroy({ where: { user_id: clientId }, transaction: t });
      await IntakeSubmission.destroy({ where: { user_id: clientId }, transaction: t });
      await Program.destroy({ where: { user_id: clientId }, transaction: t });
      await User.destroy({ where: { id: clientId }, transaction: t });
    });

    // 2. حذف المجلد الفيزيائي لصور المشترك إن وجد (بعد نجاح الحذف من قاعدة البيانات)
    if (targetCode) {
      try {
        const clientPhotosDir = path.resolve(PROGRESS_PHOTOS_DIR, String(targetCode));
        if (fs.existsSync(clientPhotosDir)) {
          fs.rmSync(clientPhotosDir, { recursive: true, force: true });
        }
      } catch (fsErr) {
        console.warn("Could not delete physical photos directory:", fsErr.message);
      }
    }

    recordAuditEvent({
      event: 'CLIENT_DELETED_CASCADE',
      req,
      status: 'SUCCESS',
      details: {
        deletedClientId: clientId,
        deletedClientCode: targetCode
      }
    });

    return res.status(200).json({ success: true, message: "تم حذف المشترك وكافة بياناته وصوره بنجاح" });
  } catch (err) {
    console.error("deleteClient error:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
};

export const updateClientFeatureFlags = async (req, res) => {
  try {
    const { id } = req.params;
    const { enable_rest_timer, enable_weight_logging } = req.body;

    let client = await User.findOne({ where: { id, role: 'CLIENT' } });
    if (!client && !isNaN(id)) {
      client = await User.findOne({ where: { id: parseInt(id, 10), role: 'CLIENT' } });
    }
    if (!client) {
      const cleanCode = String(id).replace(/^#+/, '').replace(/^client[-_]?/i, '').trim();
      client = await User.findOne({ where: { client_code: cleanCode, role: 'CLIENT' } });
    }

    if (!client) {
      return res.status(404).json({ success: false, error: "المشترك غير موجود" });
    }

    const updates = {};
    if (typeof enable_rest_timer === 'boolean') {
      updates.enable_rest_timer = enable_rest_timer;
    }
    if (typeof enable_weight_logging === 'boolean') {
      updates.enable_weight_logging = enable_weight_logging;
    }

    await client.update(updates);

    recordAuditEvent({
      event: 'CLIENT_FEATURE_FLAGS_UPDATED',
      req,
      status: 'SUCCESS',
      details: {
        clientId: client.id,
        clientCode: client.client_code,
        flags: updates
      }
    });

    return res.status(200).json({
      success: true,
      message: "تم تحديث إعدادات الميزات للمشترك بنجاح",
      client: {
        id: client.id,
        client_code: client.client_code,
        enable_rest_timer: client.enable_rest_timer,
        enable_weight_logging: client.enable_weight_logging
      }
    });
  } catch (err) {
    console.error("updateClientFeatureFlags error:", err);
    return res.status(500).json({ success: false, error: "Internal server error" });
  }
};

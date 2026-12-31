process.env.TZ = 'Africa/Cairo';

import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

// Database & Existing API Routes
import sequelize from "./config/database.js";
import { assertProductionSecrets } from "./config/productionSecretsGuard.js";
import authRoutes from "./routes/auth.routes.js";
import programRoutes from "./routes/program.routes.js";
import clientRoutes from "./routes/client.routes.js";
import intakeRoutes from "./routes/intake.routes.js";
import subscriptionRoutes from "./routes/subscription.routes.js";
import photoRoutes from "./routes/photo.routes.js";
import exerciseRoutes from "./routes/exercise.routes.js";
import adminSettingsRoutes from "./routes/admin-settings.routes.js";
import checkinRoutes from "./routes/checkin.routes.js";
import legalRoutes from "./routes/legal.routes.js";
import backupRoutes from "./routes/backup.routes.js";
import notificationRoutes from "./routes/notification.routes.js";
import { migrateLegacyNotifications } from "./services/notification.service.js";
import { initDailyBackupScheduler } from "./services/backup.service.js";
import { initDailyCycleScheduler } from "./services/cycleScheduler.service.js";
import { initDailyPurgeScheduler, isPurged } from "./services/deletionLifecycle.service.js";
import { warmUpCatalogCache } from "./services/catalogCache.service.js";
import { getPrivacyPolicy, getTermsOfService, getDeleteAccountPage } from "./controllers/legal.controller.js";
import { requireAuth, requireAdmin } from "./middlewares/auth.middleware.js";
import { securityHeaders } from "./middlewares/securityHeaders.js";
import { csrfProtection, isTrustedOrigin } from "./middlewares/csrfProtection.js";
import { exportRateLimiter, engineCalculatorRateLimiter, publicSettingsRateLimiter } from "./middlewares/rateLimiter.js";
import { recordAuditEvent, readRecentAuditEvents } from "./services/auditLog.service.js";
import { assessServiceScope, outsideScopeResponse } from "./services/serviceScope.js";
import { User } from "./models/index.js";
import { createUploadFileHandler } from "./utils/uploadAccess.js";
import { requirePdfExportOwnership } from "./utils/pdfExportAccess.js";
import { UPLOADS_DIR } from "./config/storagePaths.js";
import { isCoachEntryPath, coachEntryCookieValue, coachEntryCookieOptions, COACH_ENTRY_COOKIE } from "./utils/coachEntry.js";
import { applyFreezeStart, applyFreezeResume } from "../execution-engines/subscription-freeze-engine.js";
import { resolveEffectiveSubscription, daysUntilEnd } from "../execution-engines/subscription-state-engine.js";
import { freezeAllowanceFor } from "./controllers/subscription.controller.js";
import { getPublicSettings } from "./controllers/admin-settings.controller.js";
import { requireActiveSubscription } from "./middlewares/requireActiveSubscription.js";
import { loadAppSettings, getPackages, resolvePackage } from "./services/appSettings.service.js";
import { canonicalizePackageCode } from "./services/packageCatalog.js";
import { initDailySubscriptionSync } from "./services/subscriptionSync.service.js";
import { healExpiredStatus } from "./utils/healExpiredStatus.js";
import { addReopenTag } from "./utils/intakeReopen.js";

// Deterministic Clinical Execution Engines
import { getPrehabRoutine } from "../execution-engines/postural-prehab-engine.js";
import { calculateSubscriptionStatus } from "../execution-engines/subscription-lifecycle-engine.js";
import { generateInitialPlan } from "../execution-engines/onboarding-plan-generator-engine.js";
import { evaluateExerciseProgression, evaluateDeloadNeed, compileDeloadSession } from "../execution-engines/progressive-overload-deload-engine.js";
import { calculateCalorieCycling, evaluateDietBreakNeed, calculateRefeedDay } from "../execution-engines/calorie-cycling-diet-break-engine.js";
import { evaluateDailyHabits, calculateStreakStatus, correlateHabitsWithWeightChange } from "../execution-engines/habit-neat-tracker-engine.js";
// P2-C4: the ADMIN-only /engines/coach/capacity + /triage POST routes are
// deleted (zero UI callers, caller-supplied inputs). The pure engines
// remain in coach-triage-engine.js, covered by tests, for C5 to decide on.
import { calculateWarmupLadder } from "../execution-engines/warmup-ladder-engine.js";
import { generatePrintablePlanHTML } from "../utils/pdf-plan-exporter.js";
import { buildClientsCsv } from "./services/clientsCsv.service.js";

dotenv.config();


const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendDistPath = path.resolve(__dirname, "../../frontend/dist");

const app = express();
app.set('trust proxy', 1);
const PORT = process.env.PORT || 3000;

// Core Middleware & Strict Origin Restriction
const corsOptionsDelegate = (req, callback) => {
  const origin = req.header('Origin');
  const host = req.header('Host');
  const isAllowed = !origin || isTrustedOrigin(origin, host);

  callback(null, {
    origin: isAllowed,
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With", "Accept", "X-CSRF-Token"]
  });
};

app.use(cors(corsOptionsDelegate));
app.use(express.json({ limit: "50mb" }));
// A body over the limit answers in JSON like every other refusal, not with an HTML page.
app.use((err, req, res, next) => {
  if (err?.type !== "entity.too.large") return next(err);
  return res.status(413).json({
    code: "PAYLOAD_TOO_LARGE",
    error: "حجم البيانات المرسلة أكبر من المسموح. قلّل حجم الملفات المرفقة أو عددها ثم حاول مرة أخرى.",
  });
});
app.use(securityHeaders);
app.use(csrfProtection);


// 1. Health Endpoint — REAL status, not a hardcoded HEALTHY (P1-B12).
// The database is checked on every call: a down database must read as
// UNHEALTHY (503) so monitoring sees red while data routes fail, instead
// of green while everything is broken.
app.get("/api/v1/health", async (req, res) => {
  try {
    await sequelize.authenticate();
    res.json({
      status: "HEALTHY",
      environment: process.env.NODE_ENV || "production",
      timezone: process.env.TZ,
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    res.status(503).json({
      status: "UNHEALTHY",
      environment: process.env.NODE_ENV || "production",
      timezone: process.env.TZ,
      timestamp: new Date().toISOString(),
      error: "database unavailable"
    });
  }
});

// 2. High-Density Deterministic Execution Engine Endpoints
app.post("/api/v1/engines/onboarding/generate-plan", engineCalculatorRateLimiter, (req, res) => {
  try {
    // P0-A2: this public endpoint takes a different, smaller shape than the
    // intake form, so the scope gate is fed a translated input. Anything the
    // shape cannot express (notably a heart clearance) fails closed: a heart
    // condition listed here is refused, because no clearance can accompany it.
    const onboardingScopeInput = {
      age: req.body?.age,
      weight_kg: req.body?.weightKg,
      height_cm: req.body?.heightCm,
      female_pregnancy: req.body?.pregnancyTrimester && req.body.pregnancyTrimester !== "NONE" ? "PREGNANT" : undefined,
      medical_conditions: {
        selected: [...(req.body?.medicalConditions || []), ...(req.body?.medicalFlags || [])].map((c) => String(c).toLowerCase()),
      },
    };
    const scope = assessServiceScope(onboardingScopeInput);
    if (!scope.supported) {
      return res.status(422).json({ success: false, ...outsideScopeResponse(scope) });
    }
    const plan = generateInitialPlan(req.body);
    res.json({ success: true, data: plan });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post("/api/v1/engines/training/evaluate-progression", engineCalculatorRateLimiter, (req, res) => {
  try {
    const result = evaluateExerciseProgression(req.body);
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post("/api/v1/engines/training/warmup-ladder", engineCalculatorRateLimiter, (req, res) => {
  try {
    const result = calculateWarmupLadder(req.body.workingWeightKg || req.body.working_weight_kg || 0);
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post("/api/v1/engines/training/deload-check", engineCalculatorRateLimiter, (req, res) => {
  try {
    const result = evaluateDeloadNeed(req.body);
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post("/api/v1/engines/nutrition/calorie-cycling", engineCalculatorRateLimiter, (req, res) => {
  try {
    const result = calculateCalorieCycling(req.body);
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post("/api/v1/engines/nutrition/diet-break-check", engineCalculatorRateLimiter, (req, res) => {
  try {
    const result = evaluateDietBreakNeed(req.body);
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post("/api/v1/engines/habits/evaluate-daily", engineCalculatorRateLimiter, (req, res) => {
  try {
    const result = evaluateDailyHabits(req.body);
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// P2-C3: the GOLD catalog calculator route is deleted (it lived under /api/v1
// with the food-swap path). Every swap now runs through the one engine behind
// /api/v1/programs/swap-candidates and /swap-food; the GOLD path had no UI
// callers and its numbers came from a second food database.

// S3-4/S4-5: the public check-in calculator endpoint was retired with the
// parallel weekly-audit calculator. Check-in evaluation lives in the
// canonical check-in engine (evaluateCheckin), reached via the check-in
// submit route.

// Identity, payment details and active packages for visitors and clients.
app.get("/api/v1/public/settings", publicSettingsRateLimiter, getPublicSettings);

app.post("/api/v1/pdf/export", engineCalculatorRateLimiter, requireAuth, requireActiveSubscription, requirePdfExportOwnership, (req, res) => {
  try {
    const html = generatePrintablePlanHTML(req.body);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(html);
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});


// Coach Update Client Endpoint
app.post('/api/v1/coach/update-client', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { client_id, phone, phone_number, name, full_name, subscription_status } = req.body;
    if (!client_id) return res.status(400).json({ success: false, message: 'Client ID required' });

    const user = await User.findByPk(client_id);
    if (!user) return res.status(404).json({ success: false, message: 'المشترك غير موجود' });
    if (isPurged(user)) return res.status(410).json({ success: false, message: 'تم مسح هذا الحساب نهائياً ولا يمكن تعديله.' });

    const updates = {};
    if (phone || phone_number) updates.phone_number = phone || phone_number;
    if (name || full_name) updates.full_name = name || full_name;
    if (subscription_status) updates.subscription_status = subscription_status;

    await user.update(updates);
    res.json({ success: true, message: 'تم تحديث بيانات المشترك بنجاح' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Coach CSV Export Endpoint
app.get("/api/v1/coach/export-clients-csv", requireAuth, requireAdmin, exportRateLimiter, async (req, res) => {
  try {
    const csv = await buildClientsCsv();

    recordAuditEvent({
      event: 'EXPORT_CLIENTS_CSV',
      req,
      status: 'SUCCESS',
      details: { endpoint: '/api/v1/coach/export-clients-csv', count: csv.count }
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename=antigravity_clients.csv');
    res.send(csv.content);
  } catch (err) {
    recordAuditEvent({
      event: 'EXPORT_CLIENTS_CSV',
      req,
      status: 'FAILURE',
      details: { error: err.message }
    });
    res.status(500).json({ success: false, error: err.message });
  }
});

// CSV Export Endpoint for Clients
app.get("/api/v1/clients/export/csv", requireAuth, requireAdmin, exportRateLimiter, async (req, res) => {
  try {
    const csv = await buildClientsCsv();

    recordAuditEvent({
      event: 'EXPORT_CLIENTS_CSV',
      req,
      status: 'SUCCESS',
      details: { endpoint: '/api/v1/clients/export/csv', count: csv.count }
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="clients_export.csv"');
    res.send(csv.content);
  } catch (err) {
    recordAuditEvent({
      event: 'EXPORT_CLIENTS_CSV',
      req,
      status: 'FAILURE',
      details: { error: err.message }
    });
    res.status(500).json({ success: false, error: err.message });
  }
});


// =========================================================================
// Subscription Management & Coach Quick Actions
// =========================================================================

// 1. Add Gift Days (+7, +14, +30)
app.post('/api/v1/coach/add-gift-days', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { client_id, days = 7 } = req.body;
    if (!client_id) return res.status(400).json({ success: false, message: 'Client ID required' });

    const user = await User.findByPk(client_id);
    if (!user) return res.status(404).json({ success: false, message: 'المشترك غير موجود' });
    if (isPurged(user)) return res.status(410).json({ success: false, message: 'تم مسح هذا الحساب نهائياً ولا يمكن تعديله.' });

    const giftDays = Number(days);
    if (!Number.isInteger(giftDays) || giftDays < 1 || giftDays > 365) {
      return res.status(400).json({ success: false, message: 'عدد الأيام يجب أن يكون رقماً صحيحاً من 1 إلى 365' });
    }

    // An expired subscription counts the gift from today, otherwise the days would land in the past.
    const left = daysUntilEnd(user.subscription_end_date);
    const expired = user.subscription_status !== 'FROZEN' && left !== null && left < 0;
    const currentEnd = user.subscription_end_date && !expired ? new Date(user.subscription_end_date) : new Date();
    currentEnd.setDate(currentEnd.getDate() + giftDays);
    user.subscription_end_date = currentEnd;
    healExpiredStatus(user);
    await user.save();

    res.json({
      success: true,
      message: `تمت إضافة ${giftDays} يوماً مجانية بنجاح`,
      subscription: resolveEffectiveSubscription(user)
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 2. Toggle Freeze / Unfreeze
app.post('/api/v1/coach/toggle-freeze', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { client_id, status } = req.body; // 'FROZEN' or 'ACTIVE'
    if (!client_id) return res.status(400).json({ success: false, message: 'Client ID required' });

    let user = await User.findByPk(client_id);
    if (!user) {
      const cleanCode = String(client_id).replace(/^#+/, '').replace(/^client[-_]?/i, '').trim();
      user = await User.findOne({ where: { client_code: cleanCode } });
    }
    if (!user && !isNaN(client_id)) {
      user = await User.findByPk(parseInt(client_id, 10));
    }
    if (!user) return res.status(404).json({ success: false, message: 'المشترك غير موجود' });

    // P0-A5: a deleted or permanently purged account must never come back as
    // ACTIVE through the freeze toggle. Reactivation belongs to the coach
    // restore flow only (which refuses purged accounts outright).
    if (user.subscription_status === 'DEACTIVATED' || user.subscription_status === 'PERMANENTLY_PURGED') {
      return res.status(400).json({ success: false, message: 'هذا الحساب محذوف أو تم مسحه نهائياً ولا يمكن تغيير حالته من هنا. استخدم مسار الاستعادة الخاص بالكوتش.' });
    }

    const newStatus = status === 'FROZEN' ? 'FROZEN' : 'ACTIVE';
    const now = new Date();

    await loadAppSettings();
    const allowanceDays = freezeAllowanceFor(user.subscription_package);

    if (newStatus === 'FROZEN') {
      const freezeResult = applyFreezeStart({
        client: user,
        allowanceDays,
        reason: req.body.reason || 'طلب المشترك',
        performedBy: req.user?.email || 'COACH',
        now
      });

      if (!freezeResult.success) {
        return res.status(400).json({
          success: false,
          message: freezeResult.error,
          reason_code: freezeResult.reason_code
        });
      }

      await user.update({ subscription_status: 'FROZEN', notes: freezeResult.updated_notes });

      recordAuditEvent({
        event: 'SUBSCRIPTION_FREEZE_TOGGLE',
        req,
        status: 'SUCCESS',
        userId: req.user?.id || req.user?.email || 'COACH',
        userRole: req.user?.role || 'COACH',
        details: {
          client_id: user.id,
          action: 'FREEZE_START',
          remaining_freeze_days: freezeResult.remaining_days,
          reason: req.body.reason || 'طلب المشترك'
        }
      });

      return res.json({
        success: true,
        subscription_status: 'FROZEN',
        remaining_freeze_days: freezeResult.remaining_days,
        user,
        message: freezeResult.message_ar
      });
    } else {
      const resumeResult = applyFreezeResume({
        client: user,
        now,
        options: {
          allowanceDays,
          reason: req.body.reason || 'استئناف الاشتراك',
          performedBy: req.user?.email || 'COACH'
        }
      });

      const updatePayload = {
        subscription_status: 'ACTIVE',
        notes: resumeResult.updated_notes
      };
      if (resumeResult.updated_end_date) {
        updatePayload.subscription_end_date = new Date(resumeResult.updated_end_date);
      }

      await user.update(updatePayload);

      recordAuditEvent({
        event: 'SUBSCRIPTION_FREEZE_TOGGLE',
        req,
        status: 'SUCCESS',
        userId: req.user?.id || req.user?.email || 'COACH',
        userRole: req.user?.role || 'COACH',
        details: {
          client_id: user.id,
          action: 'FREEZE_RESUME',
          freeze_days_added: resumeResult.freeze_days_added,
          reason: req.body.reason || 'استئناف الاشتراك'
        }
      });

      return res.json({
        success: true,
        subscription_status: 'ACTIVE',
        freeze_days_added: resumeResult.freeze_days_added,
        history: resumeResult.history,
        user,
        message: resumeResult.message_ar
      });
    }
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 3. Adjust Tier & Package
app.post('/api/v1/coach/adjust-package', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { client_id, package_code, tier, duration_months } = req.body;
    if (!client_id) return res.status(400).json({ success: false, message: 'Client ID required' });

    const user = await User.findByPk(client_id);
    if (!user) return res.status(404).json({ success: false, message: 'المشترك غير موجود' });
    if (isPurged(user)) return res.status(410).json({ success: false, message: 'تم مسح هذا الحساب نهائياً ولا يمكن تعديله.' });

    await loadAppSettings();
    const months = duration_months === undefined || duration_months === null || duration_months === '' ? null : Number(duration_months);
    const packages = getPackages();
    let pkg = null;
    if (package_code) {
      const code = canonicalizePackageCode(package_code);
      pkg = packages.find((p) => p.id === code) || null;
    } else if (tier) {
      const wantedTier = String(tier).toUpperCase();
      const length = months === null ? resolvePackage(user.subscription_package).total_days : null;
      pkg = packages.find((p) => p.tier === wantedTier && p.active
        && (months === null ? p.total_days === length : p.duration_months + p.free_months === months)) || null;
    }
    if (!pkg) return res.status(400).json({ success: false, message: 'الباقة المطلوبة غير معروفة' });

    // The price the client pays is never changed here.
    user.subscription_package = pkg.id;
    if (months !== null) {
      const end = new Date(user.subscription_start_date || Date.now());
      end.setDate(end.getDate() + pkg.total_days);
      user.subscription_end_date = end;
      healExpiredStatus(user);
    }
    await user.save();

    res.json({
      success: true,
      message: 'تم تحديث باقة المشترك بنجاح',
      package_code: pkg.id,
      subscription: resolveEffectiveSubscription(user)
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Lets the client fill the intake form again (prefilled). The current plan stays visible.
app.post('/api/v1/coach/reopen-intake', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { client_id } = req.body;
    if (!client_id) return res.status(400).json({ success: false, message: 'Client ID required' });

    const user = await User.findByPk(client_id);
    if (!user || user.role !== 'CLIENT') return res.status(404).json({ success: false, message: 'المشترك غير موجود' });
    if (isPurged(user)) return res.status(410).json({ success: false, message: 'تم مسح هذا الحساب نهائياً ولا يمكن تعديله.' });

    await user.update({ notes: addReopenTag(user.notes) });
    recordAuditEvent({
      event: 'INTAKE_REOPENED',
      req,
      status: 'SUCCESS',
      userId: req.user?.id,
      userRole: req.user?.role,
      details: { client_id: user.id }
    });

    res.json({ success: true, message: 'تم فتح الاستمارة للمتدرب لتحديثها' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 3. Application Domain Routes (CRUD, Auth & Submissions)
app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/programs", programRoutes);
app.use("/api/v1/clients", clientRoutes);
app.use("/api/v1/intake", intakeRoutes);
app.use("/api/v1/subscriptions", subscriptionRoutes);
app.use("/api/v1/photos", photoRoutes);
app.use("/api/v1/exercises", exerciseRoutes);
app.use("/api/v1/admin-settings", adminSettingsRoutes);
app.use("/api/v1/checkin", checkinRoutes);
app.use("/api/v1/legal", legalRoutes);
app.use("/api/v1/admin/backup", backupRoutes);
app.use("/api/v1/notifications", notificationRoutes);

// مسارات الامتثال والخصوصية العامة لمتجري Apple App Store و Google Play
app.get("/privacy-policy", getPrivacyPolicy);
app.get("/privacy", getPrivacyPolicy);
app.get("/terms-of-service", getTermsOfService);
app.get("/terms", getTermsOfService);
app.get("/eula", getTermsOfService);
app.get("/delete-account", getDeleteAccountPage);

// Mobility, Stretch & Cardio Catalog API Endpoints
app.get("/api/v1/mobility", async (req, res) => {
  try {
    const catalogPath = path.join(__dirname, "../data/mobility_catalog.json");
    if (fs.existsSync(catalogPath)) {
      const data = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
      return res.json({ success: true, count: data.length, mobility_drills: data });
    }
    return res.json({ success: true, count: 0, mobility_drills: [] });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/v1/mobility", requireAuth, requireAdmin, async (req, res) => {
  try {
    const catalogPath = path.join(__dirname, "../data/mobility_catalog.json");
    let data = [];
    if (fs.existsSync(catalogPath)) {
      data = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
    }
    const newDrill = {
      id: `MOB_CUSTOM_${Date.now()}`,
      ...req.body
    };
    data.push(newDrill);
    fs.writeFileSync(catalogPath, JSON.stringify(data, null, 2), 'utf8');
    res.json({ success: true, message: 'تمت إضافة حركة المرونة بنجاح', drill: newDrill });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.put("/api/v1/mobility/:id", requireAuth, requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const catalogPath = path.join(__dirname, "../data/mobility_catalog.json");
    const frontendCatalogPath = path.resolve(__dirname, "../../frontend/src/data/mobilityCatalog.json");
    
    if (fs.existsSync(catalogPath)) {
      let data = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
      const idx = data.findIndex(d => String(d.id) === String(id));
      if (idx !== -1) {
        // Engine Protection: ID MUST remain invariant!
        const originalId = data[idx].id;
        data[idx] = {
          ...data[idx],
          ...req.body,
          id: originalId
        };
        fs.writeFileSync(catalogPath, JSON.stringify(data, null, 2), 'utf8');
        
        if (fs.existsSync(frontendCatalogPath)) {
          fs.writeFileSync(frontendCatalogPath, JSON.stringify(data, null, 2), 'utf8');
        }
        
        return res.json({ success: true, message: 'تم تحديث الحركة بنجاح', drill: data[idx] });
      }
    }
    res.status(404).json({ success: false, error: 'التمرين غير موجود' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Static Serving for Exercise Images from frontend/public
const publicExercisesPath = path.resolve(__dirname, "../../frontend/public/exercises");
if (fs.existsSync(publicExercisesPath)) {
  app.use("/exercises", express.static(publicExercisesPath));
}

// Administrative Audit Logs Endpoint (Protected with Admin Auth)
app.get("/api/v1/admin/audit-logs", requireAuth, requireAdmin, (req, res) => {
  try {
    const limit = Math.min(100, parseInt(req.query.limit, 10) || 50);
    const dateStr = req.query.date || null;
    const logs = readRecentAuditEvents({ limit, dateStr });
    res.json({ success: true, count: logs.length, logs });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 4. Persistent Static Uploads Directory (Hostinger Local Storage - Protected)
// S4-4: /uploads is NOT served with bare express.static anymore — any
// authenticated account could fetch any client's progress photo by
// guessing its URL. Files go through the ownership-checked handler in
// utils/uploadAccess.js (owner or COACH/ADMIN only, same URLs as before).
const uploadsPath = UPLOADS_DIR;
const progressPhotosPath = path.resolve(uploadsPath, "progress_photos");
if (!fs.existsSync(progressPhotosPath)) {
  fs.mkdirSync(progressPhotosPath, { recursive: true });
}
const serveUploadFile = createUploadFileHandler({
  uploadsRoot: uploadsPath,
  resolveOwner: async (code) => {
    let user = await User.findOne({ where: { client_code: code } });
    if (!user && !isNaN(code)) {
      user = await User.findByPk(parseInt(code, 10));
    }
    if (!user) {
      user = await User.findOne({ where: { phone_number: code } });
    }
    return user;
  },
  isStaff: async (userId) => {
    const requester = await User.findByPk(userId);
    return !!(requester && (requester.role === "COACH" || requester.role === "ADMIN"));
  },
});
app.use("/uploads", requireAuth, serveUploadFile);

// Coach entry: visiting /zc sets the httpOnly entry cookie and lands
// on /login, where the coach form then shows. Any other single segment
// falls through to the SPA untouched.
app.get("/:segment", (req, res, next) => {
  if (!isCoachEntryPath(req.params.segment)) return next();
  res.cookie(COACH_ENTRY_COOKIE, coachEntryCookieValue(), coachEntryCookieOptions());
  return res.redirect("/login");
});

// 5. Production Static Frontend SPA Serving (Hostinger / All-in-One)
if (fs.existsSync(frontendDistPath)) {
  app.use(express.static(frontendDistPath));
  app.use((req, res, next) => {
    if (req.path.startsWith("/api/")) return next();
    res.sendFile(path.join(frontendDistPath, "index.html"));
  });
}

// 5. Database Sync and Server Bootstrap
const startServer = async () => {
  assertProductionSecrets();
  try {
    await sequelize.authenticate();
    console.log("Database connection established successfully.");
    await sequelize.sync();
    console.log("Database synced.");
    // Seeds the settings and packages table on the first boot only.
    await loadAppSettings({ force: true });
    // P2-C7: one-time migration of the pre-C7 JSON notification store into
    // the database. Guarded: a failure logs and never blocks boot.
    try {
      await migrateLegacyNotifications();
    } catch (migrateErr) {
      console.warn("P2-C7: legacy notifications migration failed:", migrateErr.message);
    }
    initDailyBackupScheduler();
    initDailyCycleScheduler();
    initDailySubscriptionSync();
    // Purge needs a live database, so it starts only here (success path),
    // never in the mock-persistence fallback below.
    initDailyPurgeScheduler();
    warmUpCatalogCache();
  } catch (err) {
    // P1-B12: in production, refuse to serve with the database down.
    // Warn-and-run made /health lie (HEALTHY) while every data route
    // failed. PM2 autorestart will retry the boot; a boot loop in the
    // logs is honest, a listening-but-broken server is not.
    // Non-production keeps the old warn path so local dev/tests can run
    // without a database.
    if (process.env.NODE_ENV === "production") {
      console.error("FATAL: database connection failed in production, refusing to start:", err.message);
      process.exit(1);
    }
    console.warn("Database connection notice: running with in-memory / mock persistence if needed.", err.message);
    initDailyBackupScheduler();
    warmUpCatalogCache();
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server is running on port ${PORT} (0.0.0.0)`);
  });
};

const isTestEnv = process.env.NODE_ENV === 'test' || (process.argv[1] && process.argv[1].includes('test'));
if (!isTestEnv) {
  startServer();
}

export default app;

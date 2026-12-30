import { User, IntakeSubmission, CheckinSubmission } from "../models/index.js";
import { computeRenewalDates, resolveTraineeOverallState, resolveEffectiveSubscription } from "../../execution-engines/subscription-state-engine.js";
import { computeMultiCurrencyFinancialLedger } from "../../execution-engines/financial-ledger-engine.js";
import { parseFreezeHistory, getFreezeAllowanceForPackage, freezeAllowanceForDays, applyFreezeResume } from "../../execution-engines/subscription-freeze-engine.js";
import { normalizePaymentChannel } from "../utils/paymentChannels.js";
import { canonicalizePackageCode, renewalPriceOf, tierOfCode } from "../services/packageCatalog.js";
import { getPackages, loadAppSettings, resolvePackage } from "../services/appSettings.service.js";
import { isPurged } from "../services/deletionLifecycle.service.js";
import { addReopenTag } from "../utils/intakeReopen.js";
import { healExpiredStatus } from "../utils/healExpiredStatus.js";

/** Freeze allowance: from the package length, or from the code for legacy values. */
export function freezeAllowanceFor(code) {
  const pkg = resolvePackage(code);
  return pkg.legacy ? getFreezeAllowanceForPackage(code) : freezeAllowanceForDays(pkg.total_days);
}

/** The package shape the dashboards read. */
function packageDetails(code) {
  const pkg = resolvePackage(code);
  return { ...pkg, tier: pkg.tier.toLowerCase(), name: pkg.name_ar, duration_days: pkg.total_days, price: pkg.price_egp };
}

export const getSubscriptionOverview = async (req, res) => {
  try {
    const clients = await User.findAll({
      where: { role: "CLIENT" },
      include: [
        {
          model: IntakeSubmission,
          as: "intakeSubmissions",
          attributes: ["id", "status", "answers", "createdAt"]
        },
        {
          model: CheckinSubmission,
          as: "checkinSubmissions",
          attributes: ["id", "status", "createdAt"]
        }
      ],
      order: [["id", "DESC"]]
    });

    await loadAppSettings();
    const now = new Date();
    let totalMonthlyRevenue = 0;
    let activeCount = 0;
    let expiringSoonCount = 0;
    let expiredCount = 0;
    let frozenCount = 0;

    const enrichedClients = clients.map((c) => {
      const pkgCode = c.subscription_package || "ELITE_3_PLUS_1";
      const config = packageDetails(pkgCode);
      const { status, days_remaining: daysRemaining } = resolveEffectiveSubscription(c, now);

      if (status === "FROZEN") {
        frozenCount++;
      } else if (status === "ACTIVE") {
        activeCount++;
        if (c.subscription_price && c.subscription_end_date) {
          totalMonthlyRevenue += c.subscription_price / (config.duration_days / 30);
        }
      } else if (status === "EXPIRING_SOON") {
        expiringSoonCount++;
      } else if (status === "EXPIRED") {
        expiredCount++;
      }

      const freezeHistory = parseFreezeHistory(c.notes);
      const freezeAllowance = freezeAllowanceFor(pkgCode);
      const remainingFreezeDays = Math.max(0, freezeAllowance - freezeHistory.used_days);
      const overallState = resolveTraineeOverallState({
        subscription_status: c.subscription_status,
        subscription_start_date: c.subscription_start_date,
        subscription_end_date: c.subscription_end_date,
        plan_approval_status: c.plan_approval_status,
        payment_status: c.payment_status,
        now
      });

      return {
        ...c.toJSON(),
        package_details: config,
        days_remaining: daysRemaining,
        status,
        overall_state: overallState,
        freeze_info: {
          allowance_days: freezeAllowance,
          used_days: freezeHistory.used_days,
          remaining_days: remainingFreezeDays,
          records_count: freezeHistory.records.length,
          active_freeze_start: freezeHistory.active_freeze_start
        }
      };
    });

    return res.status(200).json({
      overview: {
        total_monthly_revenue: Math.round(totalMonthlyRevenue),
        active_count: activeCount,
        expiring_soon_count: expiringSoonCount,
        expired_count: expiredCount,
        frozen_count: frozenCount,
        total_clients: clients.length,
        multi_currency_ledger: computeMultiCurrencyFinancialLedger(clients).by_currency
      },
      clients: enrichedClients
    });

  } catch (err) {
    console.error("getSubscriptionOverview error:", err);
    return res.status(500).json({ error: "فشل استرجاع الاشتراكات" });
  }
};

/**
 * The package a renewal is written with: the code sent, or the client's own. A bare tier (MAX,
 * ELITE) or an old code takes the package of that tier with the same length, else the client's
 * current one, else the tier's base package. The stored code is always a full one.
 */
function renewalPackage(requested, currentCode, days) {
  const wanted = resolvePackage(canonicalizePackageCode(requested || currentCode));
  if (!wanted.legacy) return wanted;
  const tier = tierOfCode(requested || currentCode);
  const sameLength = days && getPackages().find((p) => p.tier === tier && p.active && p.total_days === days);
  if (sameLength) return sameLength;
  const current = resolvePackage(currentCode);
  return !current.legacy && current.tier === tier ? current : resolvePackage(tier);
}

const findClient = async (rawId) => {
  const cleanId = String(rawId).replace(/^#+/, '').replace(/^client[-_]?/i, '').trim();
  let user = await User.findOne({ where: { client_code: cleanId } });
  if (!user && !isNaN(cleanId)) {
    user = await User.findByPk(parseInt(cleanId, 10));
  }
  if (!user) {
    user = await User.findOne({ where: { phone_number: cleanId } });
  }
  return user;
};

export const renewSubscription = async (req, res) => {
  try {
    const { user_id } = req.params;
    const {
      package_code,
      price,
      amount_paid_egp,
      payment_method,
      duration_days,
      new_end_date,
      start_mode,
      reopen_intake
    } = req.body;

    const user = await findClient(user_id);
    if (!user) return res.status(404).json({ error: "المشترك غير موجود" });
    if (isPurged(user)) {
      return res.status(410).json({ error: "تم مسح هذا الحساب نهائياً ولا يمكن تعديله." });
    }

    await loadAppSettings();
    const days = duration_days === undefined || duration_days === null || duration_days === "" ? null : Number(duration_days);
    if (days !== null && !(Number.isInteger(days) && days >= 1 && days <= 1200)) {
      return res.status(400).json({ error: "مدة التجديد غير صالحة" });
    }
    const pkg = renewalPackage(package_code, user.subscription_package, days);
    const sentPrice = amount_paid_egp ?? price;
    const actualPrice = sentPrice === undefined ? renewalPriceOf(pkg) : Number(sentPrice);
    if (!Number.isFinite(actualPrice) || actualPrice < 0) {
      return res.status(400).json({ error: "المبلغ غير صالح" });
    }

    const now = new Date();
    // A frozen account closes its freeze first: the unused days are credited and no
    // FREEZE_START marker is left behind.
    if (user.subscription_status === "FROZEN") {
      const resume = applyFreezeResume({
        client: user,
        now,
        options: {
          reason: "تجديد الاشتراك",
          performedBy: req.user?.email || "COACH",
          allowanceDays: freezeAllowanceFor(user.subscription_package)
        }
      });
      user.notes = resume.updated_notes;
      if (resume.updated_end_date) user.subscription_end_date = new Date(resume.updated_end_date);
    }

    const renewalDates = computeRenewalDates({
      currentEndDate: start_mode === "FROM_TODAY" ? null : user.subscription_end_date,
      durationDays: days ?? pkg.total_days,
      explicitEndDate: new_end_date,
      now
    });

    user.subscription_package = pkg.id;
    user.subscription_price = actualPrice;
    user.subscription_start_date = user.subscription_start_date || now;
    user.subscription_end_date = new Date(renewalDates.end_date);
    // B28 (P13 / K4): the renewal records the channel the coach picked, in
    // the same four canonical values as creation; an older stored value is
    // read as its canonical twin (VODAFONE_CASH -> VCASH, CARD -> VISA).
    user.payment_method = normalizePaymentChannel(payment_method) || payment_method || user.payment_method || "INSTAPAY";
    user.payment_status = "PAID";
    user.subscription_status = "ACTIVE";
    if (reopen_intake === true) user.notes = addReopenTag(user.notes, now);

    await user.save();

    return res.status(200).json({
      success: true,
      message: `تم تجديد وتحديث الاشتراك بنجاح إلى (${pkg.tier === 'MAX' ? 'باقة ماكس' : 'باقة إليت'})`,
      user
    });
  } catch (err) {
    console.error("renewSubscription error:", err);
    return res.status(500).json({ error: "فشل تجديد الاشتراك", details: err.message });
  }
};

export const updateSubscription = async (req, res) => {
  try {
    const { user_id } = req.params;
    const { package_code, price, end_date } = req.body;

    const user = await findClient(user_id);
    if (!user) return res.status(404).json({ error: "المشترك غير موجود" });
    if (isPurged(user)) {
      return res.status(410).json({ error: "تم مسح هذا الحساب نهائياً ولا يمكن تعديله." });
    }

    if (package_code) user.subscription_package = canonicalizePackageCode(package_code);
    if (price !== undefined) user.subscription_price = price;
    if (end_date) {
      user.subscription_end_date = end_date;
      healExpiredStatus(user);
    }

    await user.save();
    return res.status(200).json({ message: "تم تعديل الاشتراك", user });
  } catch (err) {
    console.error("updateSubscription error:", err);
    return res.status(500).json({ error: "فشل التعديل" });
  }
};

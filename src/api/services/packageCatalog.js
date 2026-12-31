/**
 * The package catalogue: its shape, the first-boot seed, validation and code resolution.
 * Pure (no database). The stored list lives in app_settings (appSettings.service.js), and every
 * price, duration and check-in cadence on the server is read through resolvePackageFrom().
 */

export const PACKAGE_TIERS = Object.freeze(["MAX", "ELITE"]);

/** Codes older screens sent; the stored code is always the canonical one. */
export const PACKAGE_CODE_ALIASES = Object.freeze({
  MAX_4M: "MAX_3_PLUS_1",
  ELITE_4M: "ELITE_3_PLUS_1",
  MAX_8M: "MAX_6M_PLUS_2",
  ELITE_8M: "ELITE_6M_PLUS_2",
});

export const DEFAULT_CADENCE_DAYS = Object.freeze({ MAX: 7, ELITE: 14 });

export function canonicalizePackageCode(value) {
  if (value === undefined || value === null) return value;
  const v = String(value).trim().toUpperCase();
  return PACKAGE_CODE_ALIASES[v] || value;
}

/** Empty or unknown means ELITE: fortnightly reviews, never the more frequent plan by accident. */
export function tierOfCode(value) {
  const v = String(value ?? "").toUpperCase();
  return v.includes("MAX") || v.includes("ماكس") ? "MAX" : "ELITE";
}

export function computeTotalDays({ duration_months, free_months = 0, free_days = 0 }) {
  const months = Number(duration_months) + Number(free_months);
  if (months === 12 && !Number(free_days)) return 365;
  return months * 30 + Number(free_days);
}

const FEATURES = Object.freeze({
  ELITE: [
    "برنامج تدريب مفصل مخصص لهدفك ومستواك التدريبي",
    "نظام تغذية مرن وحساب دقيق للماكروز يناسب روتينك اليومي",
    "بروتوكول متكامل لـ Cardio - Mobility - Stretching",
    "مكتبة وفيديوهات شرح التكنيك الصحيح لجميع التمارين",
    "مراجعة وتحليل أداء أهم التمارين الأساسية لتصحيح التكنيك",
    "متابعة وتحديث دوري للقياسات والصور لضمان استمرار التطور",
    "تعديل وتحديث مستمر للخطة وموجات السعرات حسب استجابة جسمك",
    "وصول كامل وشامل لتطبيق المتابعة الذكي طوال فترة الاشتراك",
    "تقييم ومراجعة شاملة لمسار خطتك ونتائجك كل 14 يوم",
    "دعم وتواصل مستمر عبر WhatsApp",
    "الرد خلال 24 ساعة عمل",
  ],
  MAX: [
    "برنامج تدريب مفصل مخصص لهدفك ومستواك التدريبي",
    "نظام تغذية مرن وحساب دقيق للماكروز يناسب روتينك اليومي",
    "بروتوكول متكامل لـ Cardio - Mobility - Stretching",
    "مكتبة وفيديوهات شرح التكنيك الصحيح لجميع التمارين",
    "متابعة وتحديث دوري للقياسات والصور لضمان استمرار التطور",
    "وصول كامل وشامل لتطبيق المتابعة الذكي طوال فترة الاشتراك",
    "مراجعة وتحديث شامل لخطتك وتطورك كل أسبوع",
    "تحليل أسبوعي عميق لمؤشرات الاستشفاء، جودة النوم، ومستويات الطاقة",
    "فحص وتصحيح مفتوح لجميع فيديوهات التمارين لضبط التكنيك أولاً بأول",
    "بروتوكول تأهيلي متقدم للوقاية وتحسين المدى الحركي للمفاصل",
    "مرونة وتعديل فوري وسريع للخطة عند السفر أو المناسبات الطارئة",
    "أولوية قصوى في الرد والدعم وتوجيهات مستمرة عبر الرسائل الصوتية المباشرة",
    "دعم صوتي مخصص مع إمكانية تنسيق مكالمة مراجعة مباشرة عند الضرورة",
  ],
});

const seed = (id, tier, months, free, price, original, renewal, label, order, active = true, featured = false) => {
  const pkg = {
    id,
    tier,
    name_ar: `باقة ${tier}`,
    name_en: `${tier} (${months + free} months)`,
    offer_label: label,
    duration_months: months,
    free_months: free,
    free_days: 0,
    price_egp: price,
    original_price_egp: original,
    renewal_price_egp: renewal,
    checkin_interval_days: DEFAULT_CADENCE_DAYS[tier],
    features: [...FEATURES[tier]],
    active,
    is_featured: featured,
    order,
  };
  return { ...pkg, total_days: computeTotalDays(pkg) };
};

const FOUR = "3 شهور + شهر هدية (إجمالي 4 شهور)";
const EIGHT = "6 شهور + شهرين هدية (إجمالي 8 شهور)";

/** Every price a screen showed before the catalogue became editable. */
export const DEFAULT_PACKAGES = Object.freeze([
  seed("MAX_3_PLUS_1", "MAX", 3, 1, 4500, 7500, 6000, FOUR, 1, true, true),
  seed("ELITE_3_PLUS_1", "ELITE", 3, 1, 3000, 5000, 4500, FOUR, 2, true, true),
  seed("MAX_6M_PLUS_2", "MAX", 6, 2, 8000, 13500, null, EIGHT, 3),
  seed("ELITE_6M_PLUS_2", "ELITE", 6, 2, 5500, 9000, null, EIGHT, 4),
  seed("MAX_2M", "MAX", 2, 0, 3500, null, null, "شهرين", 5),
  seed("ELITE_2M", "ELITE", 2, 0, 2800, null, null, "شهرين", 6),
  seed("MAX_1M", "MAX", 1, 0, 2000, null, null, "شهر واحد", 7),
  seed("ELITE_1M", "ELITE", 1, 0, 1600, null, null, "شهر واحد", 8),
  seed("MAX_YEARLY", "MAX", 12, 0, 9500, null, null, "سنوية", 9, false),
  seed("ELITE_YEARLY", "ELITE", 12, 0, 6500, null, null, "سنوية", 10, false),
]);

export class PackageValidationError extends Error {}

function whole(value, label, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new PackageValidationError(`${label}: أدخل رقماً صحيحاً من ${min} إلى ${max}`);
  }
  return n;
}

function money(value, label, { optional = false } = {}) {
  if (optional && (value === null || value === undefined || value === "")) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || n > 1000000) {
    throw new PackageValidationError(`${label}: أدخل سعراً أكبر من صفر`);
  }
  return n;
}

const text = (value, max = 120) => String(value ?? "").trim().slice(0, max);

/**
 * One package as it will be stored. `existing` is the stored row being edited: its id and tier
 * never change (the code is written on clients' accounts). A new code starts with its tier, so
 * every reader of the stored code still knows MAX from ELITE.
 */
export function normalizePackage(input = {}, existing = null, list = []) {
  const src = { ...(existing || {}), ...input };
  const tier = String(src.tier || "").toUpperCase();
  if (!PACKAGE_TIERS.includes(tier)) throw new PackageValidationError("فئة الباقة يجب أن تكون MAX أو ELITE");
  if (existing && tier !== existing.tier) throw new PackageValidationError("لا يمكن تغيير فئة باقة موجودة؛ أنشئ باقة جديدة");

  const duration_months = whole(src.duration_months, "المدة بالشهور", 1, 36);
  const free_months = whole(src.free_months || 0, "الشهور الهدية", 0, 12);
  const free_days = whole(src.free_days || 0, "الأيام الهدية", 0, 90);

  let id = existing?.id || text(src.id, 40).toUpperCase();
  if (!existing) {
    if (!id) id = `${tier}_${duration_months + free_months}M_${Date.now().toString(36).toUpperCase()}`;
    if (!/^[A-Z0-9_]{3,40}$/.test(id) || !id.startsWith(`${tier}_`) || PACKAGE_CODE_ALIASES[id]) {
      throw new PackageValidationError(`كود الباقة يبدأ بـ ${tier}_ ويتكون من حروف إنجليزية كبيرة وأرقام`);
    }
  }

  const features = Array.isArray(src.features) ? src.features : String(src.features || "").split("\n");
  const pkg = {
    id,
    tier,
    name_ar: text(src.name_ar) || `باقة ${tier}`,
    name_en: text(src.name_en) || `${tier} (${duration_months + free_months} months)`,
    offer_label: text(src.offer_label),
    duration_months,
    free_months,
    free_days,
    price_egp: money(src.price_egp, "السعر"),
    original_price_egp: money(src.original_price_egp, "السعر قبل الخصم", { optional: true }),
    renewal_price_egp: money(src.renewal_price_egp, "سعر التجديد", { optional: true }),
    checkin_interval_days: whole(src.checkin_interval_days ?? DEFAULT_CADENCE_DAYS[tier], "المتابعة كل (يوم)", 1, 60),
    features: features.map((f) => text(f, 200)).filter(Boolean).slice(0, 30),
    active: src.active !== false,
    is_featured: Boolean(src.is_featured),
    order: Number.isFinite(Number(src.order)) && Number(src.order) > 0 ? Number(src.order) : list.length + 1,
  };
  if (pkg.original_price_egp !== null && pkg.original_price_egp <= pkg.price_egp) {
    throw new PackageValidationError("السعر قبل الخصم لازم يكون أكبر من السعر، أو اتركه فارغاً");
  }
  return { ...pkg, total_days: computeTotalDays(pkg) };
}

/**
 * The package behind a stored code. Never null: a code that is not in the list (MAX, ELITE,
 * MAX_1M_TRIAL, 3_MONTHS_MAX, anything unknown) reads as its tier's base package, flagged legacy.
 */
export function resolvePackageFrom(code, packages = DEFAULT_PACKAGES) {
  const raw = String(code ?? "").trim().toUpperCase();
  const canonical = PACKAGE_CODE_ALIASES[raw] || raw;
  const found = packages.find((p) => String(p.id).toUpperCase() === canonical);
  if (found) return { ...found, legacy: false };

  const tier = tierOfCode(canonical);
  const baseId = canonical === "MAX_1M_TRIAL" ? "MAX_1M" : `${tier}_3_PLUS_1`;
  const base = packages.find((p) => p.id === baseId)
    || DEFAULT_PACKAGES.find((p) => p.id === baseId);
  return { ...base, name_ar: `باقة ${tier}`, legacy: true };
}

/** The price a renewal is offered at. */
export function renewalPriceOf(pkg) {
  return pkg.renewal_price_egp ?? pkg.price_egp;
}

/** Fields a visitor may see. */
export function publicPackage(p) {
  return {
    id: p.id,
    tier: p.tier,
    name_ar: p.name_ar,
    name_en: p.name_en,
    offer_label: p.offer_label,
    duration_months: p.duration_months,
    free_months: p.free_months,
    free_days: p.free_days,
    total_days: p.total_days,
    price_egp: p.price_egp,
    original_price_egp: p.original_price_egp,
    renewal_price_egp: p.renewal_price_egp,
    checkin_interval_days: p.checkin_interval_days,
    features: p.features,
    active: p.active,
    is_featured: p.is_featured,
    order: p.order,
  };
}

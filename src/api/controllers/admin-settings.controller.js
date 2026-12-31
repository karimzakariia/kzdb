import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  getExercisesCache,
  invalidateExercisesCache,
  getExercisesEtag,
  getFoodsCache,
  invalidateFoodsCache,
  getFoodsEtag,
  handleConditionalGet,
  getCacheStats
} from '../services/catalogCache.service.js';
import {
  DEFAULT_SYSTEM_SETTINGS,
  getPackages,
  getSystemSettings,
  loadAppSettings,
  saveSystemSettings,
  updatePackages
} from '../services/appSettings.service.js';
import {
  PACKAGE_CODE_ALIASES,
  PackageValidationError,
  normalizePackage,
  publicPackage
} from '../services/packageCatalog.js';
import { User } from '../models/index.js';
import { normalizeWhatsappNumber } from '../utils/phone.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SETTINGS_DIR = path.join(__dirname, '../../../data/settings');
const INTAKE_QUESTIONS_FILE = path.join(SETTINGS_DIR, 'intake_questions.json');
const EXERCISES_CATALOG_FILE = path.join(SETTINGS_DIR, 'exercises_catalog.json');
const FOODS_CATALOG_FILE = path.join(SETTINGS_DIR, 'foods_catalog.json');

// Helper to ensure settings directory exists
function ensureSettingsDir() {
  if (!fs.existsSync(SETTINGS_DIR)) {
    fs.mkdirSync(SETTINGS_DIR, { recursive: true });
  }
}

// ----------------------------------------------------
// DEFAULT INTAKE QUESTIONS CATALOG (Synchronized with 28 questions)
// ----------------------------------------------------
function loadDefaultIntakeSchema() {
  try {
    if (fs.existsSync(INTAKE_QUESTIONS_FILE)) {
      const data = JSON.parse(fs.readFileSync(INTAKE_QUESTIONS_FILE, 'utf-8'));
      if (Array.isArray(data) && data.length > 0) return data;
    }
  } catch (e) {
    console.warn("Could not load default intake schema from file:", e.message);
  }
  return [];
}
const DEFAULT_INTAKE_SCHEMA = loadDefaultIntakeSchema();

// Helper to get or init intake questions
export function getIntakeQuestionsFile() {
  ensureSettingsDir();
  if (!fs.existsSync(INTAKE_QUESTIONS_FILE)) {
    fs.writeFileSync(INTAKE_QUESTIONS_FILE, JSON.stringify(DEFAULT_INTAKE_SCHEMA, null, 2), 'utf-8');
    return DEFAULT_INTAKE_SCHEMA;
  }
  try {
    const raw = fs.readFileSync(INTAKE_QUESTIONS_FILE, 'utf-8');
    return JSON.parse(raw);
  } catch (e) {
    return DEFAULT_INTAKE_SCHEMA;
  }
}

export function saveIntakeQuestionsFile(data) {
  ensureSettingsDir();
  fs.writeFileSync(INTAKE_QUESTIONS_FILE, JSON.stringify(data, null, 2), 'utf-8');
}

// ----------------------------------------------------
// DEFAULT EXERCISES CATALOG
// ----------------------------------------------------
const DEFAULT_EXERCISES_CATALOG = [
  {
    id: "BARBELL_BENCH_PRESS",
    name_ar: "بنش برس بالبار مستوي",
    name_en: "Barbell Bench Press",
    muscle_group: "CHEST",
    muscle_ar: "عضلات الصدر (الصدر الأوسط)",
    equipment: "BARBELL",
    equipment_ar: "بار مستوي",
    difficulty: "متوسط",
    video_url: "https://www.youtube.com/watch?v=rT7DgCr-3pg",
    video_id: "rT7DgCr-3pg",
    cues_ar: "ثبّت لوحي الكتف للخلف والأسفل (Scapular Retraction)، اجعل قدميك ثابتتين على الأرض، وانزل بالبار إلى منتصف الصدر مع زاوية كوع 45-60 درجة.",
    mistakes_ar: "فتح الكوع بزاوية 90 درجة بالكامل مما يضع حملاً زائداً على مفصل الكتف، أو ارتداد البار عن عظام الصدر."
  },
  {
    id: "INCLINE_DUMBBELL_BENCH_PRESS",
    name_ar: "بنش برس مائل بالدمبل",
    name_en: "Incline Dumbbell Bench Press",
    muscle_group: "CHEST",
    muscle_ar: "الصدر العلوي (Clavicular Head)",
    equipment: "DUMBBELL",
    equipment_ar: "دمبلز ودكة مائلة",
    difficulty: "متوسط",
    video_url: "https://www.youtube.com/watch?v=8iPEnn-ltC8",
    video_id: "8iPEnn-ltC8",
    cues_ar: "اضبط الدكة بزاوية 30-45 درجة، انزل بالدمبلز مع عصر كامل لأعلى الصدر وتحكم تام في المسار السلبي.",
    mistakes_ar: "رفع زاوية الدكة أكثر من 45 درجة مما يحول الحمل لعضلات الكتف الأمامي بدلاً من الصدر."
  },
  {
    id: "BARBELL_DEADLIFT",
    name_ar: "ديدليفت بالبار (الرفعة الميتة)",
    name_en: "Conventional Barbell Deadlift",
    muscle_group: "BACK",
    muscle_ar: "الظهر بالكامل، السلسلة الخلفية والأرداف",
    equipment: "BARBELL",
    equipment_ar: "بار وأوزان أولمبية",
    difficulty: "متقدم",
    video_url: "https://www.youtube.com/watch?v=op9kVnSso6Q",
    video_id: "op9kVnSso6Q",
    cues_ar: "اجعل البار ملاصقاً لقصبة الساق، الظهر مستقيم ومشدود بالكامل، وادفع الأرض بقدميك مع إحكام عضلات اللاتس والكور.",
    mistakes_ar: "تقوس أسفل الظهر (Lumbar Flexion) أو سحب الوزن بالذراعين بدلاً من دفع الأرض بالأرجل."
  },
  {
    id: "LAT_PULLDOWN_WIDE_GRIP",
    name_ar: "سحب عالي قبضة واسعة (لات بول داون)",
    name_en: "Wide Grip Lat Pulldown",
    muscle_group: "BACK",
    muscle_ar: "عضلة اللاتس (تعريض الظهر)",
    equipment: "MACHINE",
    equipment_ar: "جهاز السحب العالي",
    difficulty: "مبتدئ",
    video_url: "https://www.youtube.com/watch?v=CAwf7n6Luuc",
    video_id: "CAwf7n6Luuc",
    cues_ar: "امسك البار أوسع قليلاً من الكتفين، انزل بالبار باتجاه أعلى الصدر مع إرجاع الكوعين للأسفل والداخل وعصر لوحي الكتف.",
    mistakes_ar: "التأرجح للخلف بزاوية مفرطة أو سحب البار خلف الرقبة."
  },
  {
    id: "BARBELL_SQUAT",
    name_ar: "سكوات بالبار حر (القرفصاء الخلفية)",
    name_en: "Barbell Back Squat",
    muscle_group: "LEGS",
    muscle_ar: "عضلات الفخذ الأمامية (Quadriceps) والأرداف",
    equipment: "BARBELL",
    equipment_ar: "راك سكوات وبار أولمبي",
    difficulty: "متقدم",
    video_url: "https://www.youtube.com/watch?v=bEv6CCg2BC8",
    video_id: "bEv6CCg2BC8",
    cues_ar: "ثبت البار على الترابيس، خذ نفساً عميقاً في البطن (Valsalva Maneuver)، انزل بوزنك حتى يصبح الفخذ موازياً للأرض مع الحفاظ على استقامة العمود الفقري.",
    mistakes_ar: "ارتفاع الكعبين عن الأرض أو انحناء الركبتين للداخل أثناء الصعود (Knee Valgus)."
  },
  {
    id: "ROMANIAN_DEADLIFT_DB",
    name_ar: "ديدليفت روماني بالدمبل (RDL)",
    name_en: "Dumbbell Romanian Deadlift",
    muscle_group: "LEGS",
    muscle_ar: "عضلات الفخذ الخلفية (Hamstrings) والأرداف (Glutes)",
    equipment: "DUMBBELL",
    equipment_ar: "زوج دمبلز",
    difficulty: "متوسط",
    video_url: "https://www.youtube.com/watch?v=vbpjSpvH_4M",
    video_id: "vbpjSpvH_4M",
    cues_ar: "ارجع الحوض للخلف (Hip Hinge) مع ثنية طفيفة وثابتة في الركبة، وانزل بالدمبلز بمحاذاة الساقين حتى تشعر بإطالة قوية في أوتار الفخذ الخلفية.",
    mistakes_ar: "ثني الركبتين والنزول كأنه سكوات، أو تقوس الظهر بدلاً من حركة الحوض."
  },
  {
    id: "OVERHEAD_PRESS_BARBELL",
    name_ar: "ضغط كتف بالبار واقفاً (Overhead Press)",
    name_en: "Standing Barbell Overhead Press",
    muscle_group: "SHOULDERS",
    muscle_ar: "عضلات الكتف الأمامية والجانبية واستقرار الكور",
    equipment: "BARBELL",
    equipment_ar: "بار أولمبي واقفاً",
    difficulty: "متقدم",
    video_url: "https://www.youtube.com/watch?v=2yjwXTZQDDI",
    video_id: "2yjwXTZQDDI",
    cues_ar: "اضغط عضلات المؤخرة والبطن بإحكام، ادفع البار رأسياً في خط مستقيم فوق الرأس مع تمرير الرأس للأمام قليلاً في قمة الحركة.",
    mistakes_ar: "تقوس مفرط في أسفل الظهر لاستخدام عضلات الصدر العلوي للدفع."
  },
  {
    id: "DUMBBELL_LATERAL_RAISE",
    name_ar: "رفرفة كتف جانبي بالدمبل",
    name_en: "Dumbbell Lateral Raise",
    muscle_group: "SHOULDERS",
    muscle_ar: "عضلة الكتف الجانبي (Lateral Deltoid)",
    equipment: "DUMBBELL",
    equipment_ar: "زوج دمبلز خفيف إلى متوسط",
    difficulty: "مبتدئ",
    video_url: "https://www.youtube.com/watch?v=3VcKaXpzqRo",
    video_id: "3VcKaXpzqRo",
    cues_ar: "انحنِ للأمام 5 درجات، ارفع الدمبلز بزاوية طفيفة للأمام (Scapular Plane) مع توجيه الكوع للأعلى كأنك تسكب الماء من إبريق.",
    mistakes_ar: "أرجحة الجذع واستخدام عضلات الترابيس لرفع الوزن بدلاً من عزل الكتف الجانبي."
  },
  {
    id: "DUMBBELL_BICEPS_CURL",
    name_ar: "مرجحة بايسبس بالدمبل متبادل",
    name_en: "Alternating Dumbbell Biceps Curl",
    muscle_group: "ARMS",
    muscle_ar: "عضلات البايسبس (ذراع أمامي)",
    equipment: "DUMBBELL",
    equipment_ar: "زوج دمبلز",
    difficulty: "مبتدئ",
    video_url: "https://www.youtube.com/watch?v=ykJmrZ5v0Oo",
    video_id: "ykJmrZ5v0Oo",
    cues_ar: "ثبّت الكوعين بجانب الجسم تماماً، لف المعصم للخارج في قمة الحركة (Supination) لعصر عضلة البايسبس بقوة.",
    mistakes_ar: "تحريك الكوعين للأمام أو الخلف للاستعانة بعضلات الكتف والظهر."
  },
  {
    id: "TRICEPS_ROPE_PUSHDOWN",
    name_ar: "ضغط ترايسبس بالحبل على الكابل",
    name_en: "Cable Rope Triceps Pushdown",
    muscle_group: "ARMS",
    muscle_ar: "عضلات الترايسبس (الرأس الجانبي والطويل)",
    equipment: "CABLE",
    equipment_ar: "جهاز الكابل وحبل الترايسبس",
    difficulty: "مبتدئ",
    video_url: "https://www.youtube.com/watch?v=vB5OHsJ3EME",
    video_id: "vB5OHsJ3EME",
    cues_ar: "ثبت الكوعين بجوار الأضلاع، اضغط لأسفل مع فتح طرفي الحبل للخارج في نهاية الحركة لتحقيق أقصى انقباض.",
    mistakes_ar: "السماح للكوعين بالصعود والنزول أثناء الحركة مما يلغي التركيز على الترايسبس."
  }
];

export function getExercisesCatalogFile() {
  return getExercisesCache(() => {
    ensureSettingsDir();
    const srcCatalogFile = path.join(__dirname, '../../data/exercises-catalog.json');
    if (!fs.existsSync(EXERCISES_CATALOG_FILE)) {
      if (fs.existsSync(srcCatalogFile)) {
        const srcRaw = fs.readFileSync(srcCatalogFile, 'utf-8');
        fs.writeFileSync(EXERCISES_CATALOG_FILE, srcRaw, 'utf-8');
        try {
          return JSON.parse(srcRaw);
        } catch (err) {
          console.error("[admin-settings] data/exercises-catalog.json unreadable, default catalog used:", err.message);
        }
      }
      fs.writeFileSync(EXERCISES_CATALOG_FILE, JSON.stringify(DEFAULT_EXERCISES_CATALOG, null, 2), 'utf-8');
      return DEFAULT_EXERCISES_CATALOG;
    }
    try {
      const raw = fs.readFileSync(EXERCISES_CATALOG_FILE, 'utf-8');
      return JSON.parse(raw);
    } catch (e) {
      console.error("[admin-settings] exercise catalog settings file unreadable, falling back:", e.message);
      if (fs.existsSync(srcCatalogFile)) {
        try {
          return JSON.parse(fs.readFileSync(srcCatalogFile, 'utf-8'));
        } catch (err) {
          console.error("[admin-settings] both exercise catalog files unreadable, default catalog used:", err.message);
        }
      }
      return DEFAULT_EXERCISES_CATALOG;
    }
  });
}

export function saveExercisesCatalogFile(data) {
  ensureSettingsDir();
  const srcCatalogFile = path.join(__dirname, '../../data/exercises-catalog.json');
  const jsonStr = JSON.stringify(data, null, 2);
  fs.writeFileSync(EXERCISES_CATALOG_FILE, jsonStr, 'utf-8');
  try {
    if (fs.existsSync(srcCatalogFile)) {
      fs.writeFileSync(srcCatalogFile, jsonStr, 'utf-8');
    }
  } catch (err) {
    console.error("[admin-settings] could not mirror the exercise catalog to data/exercises-catalog.json:", err.message);
  }
  // Write-Through: Immediately update in-memory cache
  invalidateExercisesCache(data);
}

// ----------------------------------------------------
// CONTROLLER HANDLERS
// ----------------------------------------------------

// 1. Intake Schema Endpoints
export const getIntakeSchema = (req, res) => {
  try {
    const questions = getIntakeQuestionsFile();
    return res.status(200).json({ success: true, questions });
  } catch (err) {
    return res.status(500).json({ error: "فشل جلب أسئلة الاستمارة", details: err.message });
  }
};

export const updateIntakeQuestion = (req, res) => {
  try {
    const { id } = req.params;
    const updateData = req.body;
    let questions = getIntakeQuestionsFile();

    const idx = questions.findIndex(q => q.id === id);
    if (idx === -1) {
      // If not found, add as new question
      const newQ = {
        id: id || `q_${Date.now()}`,
        section: updateData.section || "personal",
        title_ar: updateData.title_ar || "سؤال جديد",
        type: updateData.type || "text",
        required: updateData.required ?? false,
        active: updateData.active ?? true,
        options: updateData.options || [],
        placeholder_ar: updateData.placeholder_ar || "",
        order: questions.length + 1
      };
      questions.push(newQ);
    } else {
      questions[idx] = { ...questions[idx], ...updateData };
    }

    saveIntakeQuestionsFile(questions);
    return res.status(200).json({ success: true, message: "تم تحديث السؤال بنجاح", questions });
  } catch (err) {
    return res.status(500).json({ error: "فشل تحديث السؤال", details: err.message });
  }
};

export const deleteIntakeQuestion = (req, res) => {
  try {
    const { id } = req.params;
    let questions = getIntakeQuestionsFile();
    questions = questions.filter(q => q.id !== id);
    saveIntakeQuestionsFile(questions);
    return res.status(200).json({ success: true, message: "تم حذف السؤال بنجاح", questions });
  } catch (err) {
    return res.status(500).json({ error: "فشل حذف السؤال", details: err.message });
  }
};

// 2. Exercise Catalog Endpoints
export const getAdminExercises = (req, res) => {
  try {
    const etag = getExercisesEtag();
    if (handleConditionalGet(req, res, etag)) {
      return;
    }
    const exercises = getExercisesCatalogFile();
    return res.status(200).json({ success: true, total: exercises.length, exercises });
  } catch (err) {
    return res.status(500).json({ error: "فشل جلب مكتبة التمارين", details: err.message });
  }
};

export const saveAdminExercise = (req, res) => {
  try {
    const exerciseData = req.body;
    let exercises = getExercisesCatalogFile();

    // Extract video ID from youtube URL if provided (supports standard, shorts, embed, youtu.be)
    let video_id = exerciseData.video_id;
    if (exerciseData.video_url && !video_id) {
      const match = exerciseData.video_url.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=|shorts\/))([\w-]{11})/);
      if (match && match[1]) {
        video_id = match[1];
      } else if (/^[\w-]{11}$/.test(exerciseData.video_url.trim())) {
        video_id = exerciseData.video_url.trim();
      }
    }

    const exId = exerciseData.id || `EX_${Date.now()}`;
    const idx = exercises.findIndex(e => e.id === exId || e.code === exId);

    // Extract normalized alternatives (array of IDs)
    const rawAlternatives = exerciseData.alternatives || [];
    const newAlternatives = Array.isArray(rawAlternatives)
      ? Array.from(new Set(rawAlternatives.map(a => String(a?.id || a?.exercise_code || a).trim()).filter(id => id && id !== exId)))
      : [];

    const existingExercise = idx !== -1 ? exercises[idx] : null;
    const oldAlternatives = (existingExercise && Array.isArray(existingExercise.alternatives))
      ? existingExercise.alternatives.map(a => String(a?.id || a?.exercise_code || a).trim())
      : [];

    const fullExercise = {
      ...(existingExercise || {}),
      id: exId,
      code: exId,
      name_ar: exerciseData.name_ar || "تمرين جديد",
      name_en: exerciseData.name_en || "New Exercise",
      muscle_group: exerciseData.muscle_group || "CHEST",
      muscle_ar: exerciseData.muscle_ar || "عضلات الصدر",
      equipment: exerciseData.equipment || "BARBELL",
      equipment_ar: exerciseData.equipment_ar || "بار مستوي",
      difficulty: exerciseData.difficulty || "متوسط",
      video_url: exerciseData.video_url || (video_id ? `https://www.youtube.com/watch?v=${video_id}` : ""),
      video_id: video_id || "",
      cues_ar: exerciseData.cues_ar || "",
      mistakes_ar: exerciseData.mistakes_ar || "",
      images: exerciseData.images || (exerciseData.image_stretch ? [exerciseData.image_stretch, exerciseData.image_contraction] : undefined),
      image_stretch: exerciseData.image_stretch || (exerciseData.images && exerciseData.images[0]),
      image_contraction: exerciseData.image_contraction || (exerciseData.images && exerciseData.images[1]),
      alternatives: newAlternatives
    };

    if (idx === -1) {
      exercises.push(fullExercise);
    } else {
      exercises[idx] = { ...exercises[idx], ...fullExercise };
    }

    // Bidirectional Smart Linking Engine:
    // 1. Automatically link current exId in all added alternatives (A -> B implies B -> A)
    const toAdd = newAlternatives.filter(altId => !oldAlternatives.includes(altId));
    toAdd.forEach(altId => {
      const targetIdx = exercises.findIndex(e => e.id === altId || e.code === altId);
      if (targetIdx !== -1) {
        const targetAlts = Array.isArray(exercises[targetIdx].alternatives)
          ? [...exercises[targetIdx].alternatives]
          : [];
        if (!targetAlts.includes(exId)) {
          targetAlts.push(exId);
          exercises[targetIdx] = { ...exercises[targetIdx], alternatives: targetAlts };
        }
      }
    });

    // 2. Automatically unlink current exId from removed alternatives (removing A -> B unlinks B -> A)
    const toRemove = oldAlternatives.filter(altId => !newAlternatives.includes(altId));
    toRemove.forEach(altId => {
      const targetIdx = exercises.findIndex(e => e.id === altId || e.code === altId);
      if (targetIdx !== -1 && Array.isArray(exercises[targetIdx].alternatives)) {
        exercises[targetIdx] = {
          ...exercises[targetIdx],
          alternatives: exercises[targetIdx].alternatives.filter(id => id !== exId)
        };
      }
    });

    saveExercisesCatalogFile(exercises);
    return res.status(200).json({ 
      success: true, 
      message: "تم حفظ التمرين ومزامنة البدائل التبادلية بنجاح", 
      exercise: fullExercise, 
      exercises 
    });
  } catch (err) {
    return res.status(500).json({ error: "فشل حفظ التمرين", details: err.message });
  }
};

export const deleteAdminExercise = (req, res) => {
  try {
    const { id } = req.params;
    let exercises = getExercisesCatalogFile();
    
    // 1. Remove the exercise itself
    exercises = exercises.filter(e => e.id !== id && e.code !== id);

    // 2. Clean up bidirectional links in all other exercises
    exercises = exercises.map(e => {
      if (Array.isArray(e.alternatives) && (e.alternatives.includes(id) || e.alternatives.some(a => (a?.id || a) === id))) {
        return {
          ...e,
          alternatives: e.alternatives.filter(altId => (altId?.id || altId) !== id)
        };
      }
      return e;
    });

    saveExercisesCatalogFile(exercises);
    return res.status(200).json({ success: true, message: "تم حذف التمرين وتطهير كافة البدائل المرتبطة بنجاح", exercises });
  } catch (err) {
    return res.status(500).json({ error: "فشل حذف التمرين", details: err.message });
  }
};

// ----------------------------------------------------
// SUBSCRIPTION PACKAGES MANAGEMENT (stored in app_settings)
// ----------------------------------------------------
const listResponse = (extra = {}) => ({ success: true, ...extra, packages: getPackages() });

export const getSubscriptionPackages = async (req, res) => {
  try {
    await loadAppSettings({ force: true });
    return res.status(200).json(listResponse());
  } catch (err) {
    return res.status(500).json({ error: "فشل استرجاع الباقات", details: err.message });
  }
};

export const saveSubscriptionPackage = async (req, res) => {
  try {
    const input = req.body || {};
    let saved;
    await updatePackages((packages) => {
      const id = String(input.id || "").trim().toUpperCase();
      const existing = packages.find((p) => p.id === id) || null;
      saved = normalizePackage(input, existing, packages);
      return existing ? packages.map((p) => (p.id === saved.id ? saved : p)) : [...packages, saved];
    });
    return res.status(200).json(listResponse({ message: "تم حفظ بيانات الباقة بنجاح", package: saved }));
  } catch (err) {
    if (err instanceof PackageValidationError) return res.status(400).json({ error: err.message });
    console.error("saveSubscriptionPackage error:", err);
    return res.status(500).json({ error: "فشل حفظ الباقة", details: err.message });
  }
};

export const deleteSubscriptionPackage = async (req, res) => {
  try {
    const id = String(req.params.id || "").trim().toUpperCase();
    const codes = [id, ...Object.keys(PACKAGE_CODE_ALIASES).filter((k) => PACKAGE_CODE_ALIASES[k] === id)];
    const users = await User.count({ where: { subscription_package: codes } });
    if (users > 0) {
      return res.status(409).json({
        code: "PACKAGE_IN_USE",
        error: `لا يمكن حذف باقة مسجل عليها ${users} مشترك. أخفِ الباقة بدلاً من حذفها.`,
      });
    }
    await updatePackages((packages) => packages.filter((p) => p.id !== id));
    return res.status(200).json(listResponse({ message: "تم حذف الباقة بنجاح" }));
  } catch (err) {
    console.error("deleteSubscriptionPackage error:", err);
    return res.status(500).json({ error: "فشل حذف الباقة", details: err.message });
  }
};

// ----------------------------------------------------
// FOODS & NUTRITION CATALOG CONTROLLERS
// ----------------------------------------------------
export function getFoodsCatalogFile() {
  return getFoodsCache(() => {
    ensureSettingsDir();
    if (!fs.existsSync(FOODS_CATALOG_FILE)) {
      return [];
    }
    try {
      const raw = fs.readFileSync(FOODS_CATALOG_FILE, 'utf8');
      return JSON.parse(raw);
    } catch (e) {
      return [];
    }
  });
}

export function saveFoodsCatalogFile(foods) {
  ensureSettingsDir();
  fs.writeFileSync(FOODS_CATALOG_FILE, JSON.stringify(foods, null, 2), 'utf8');
  // Write-Through: Immediately update in-memory cache
  invalidateFoodsCache(foods);
}

export const getAdminFoods = (req, res) => {
  try {
    const etag = getFoodsEtag();
    if (handleConditionalGet(req, res, etag)) {
      return;
    }
    const foods = getFoodsCatalogFile();
    return res.status(200).json({ success: true, count: foods.length, foods });
  } catch (err) {
    return res.status(500).json({ error: "فشل استرجاع مكتبة الأطعمة", details: err.message });
  }
};

/**
 * Controller to fetch in-memory cache monitoring metrics
 */
export const getAdminCacheStats = (req, res) => {
  try {
    const stats = getCacheStats();
    return res.status(200).json({ success: true, cache: stats });
  } catch (err) {
    return res.status(500).json({ error: "فشل استرجاع إحصائيات الذاكرة المؤقتة", details: err.message });
  }
};

export const saveAdminFood = (req, res) => {
  try {
    const foodData = req.body;
    let foods = getFoodsCatalogFile();

    const foodId = foodData.id || `FOOD_${Date.now()}`;
    const idx = foods.findIndex(f => f.id === foodId);

    const fullFood = {
      id: foodId,
      name_ar: foodData.name_ar || "صنف جديد",
      name_en: foodData.name_en || "New Food Item",
      macro_type: foodData.macro_type || "PROTEIN",
      category_ar: foodData.category_ar || "عام",
      food_state: foodData.food_state || "COOKED",
      calories_per_100g: Number(foodData.calories_per_100g) || 0,
      protein_per_100g: Number(foodData.protein_per_100g) || 0,
      carbs_per_100g: Number(foodData.carbs_per_100g) || 0,
      fat_per_100g: Number(foodData.fat_per_100g) || 0,
      fiber_per_100g: Number(foodData.fiber_per_100g) || 0,
      yield_factor: Number(foodData.yield_factor) || 1.0,
      serving_unit_ar: foodData.serving_unit_ar || "جرام",
      is_gluten_free: Boolean(foodData.is_gluten_free),
      is_dairy: Boolean(foodData.is_dairy),
      allergens: Array.isArray(foodData.allergens) ? foodData.allergens : [],
      notes_ar: foodData.notes_ar || ""
    };

    if (idx === -1) {
      foods.unshift(fullFood);
    } else {
      foods[idx] = { ...foods[idx], ...fullFood };
    }

    saveFoodsCatalogFile(foods);
    return res.status(200).json({ success: true, message: "تم حفظ بيانات الصنف بنجاح", food: fullFood, foods });
  } catch (err) {
    return res.status(500).json({ error: "فشل حفظ صنف الطعام", details: err.message });
  }
};

export const deleteAdminFood = (req, res) => {
  try {
    const { id } = req.params;
    let foods = getFoodsCatalogFile();
    foods = foods.filter(f => f.id !== id);
    saveFoodsCatalogFile(foods);
    return res.status(200).json({ success: true, message: "تم حذف الصنف من المكتبة بنجاح", foods });
  } catch (err) {
    return res.status(500).json({ error: "فشل حذف الصنف", details: err.message });
  }
};

// ----------------------------------------------------
// GLOBAL SYSTEM & COACH SETTINGS CONTROLLERS (stored in app_settings)
// ----------------------------------------------------
export { DEFAULT_SYSTEM_SETTINGS };

export const getAdminSystemSettings = async (req, res) => {
  try {
    await loadAppSettings({ force: true });
    return res.status(200).json({ success: true, settings: getSystemSettings() });
  } catch (err) {
    return res.status(500).json({ error: "فشل استرجاع إعدادات المنظومة", details: err.message });
  }
};

export const saveAdminSystemSettings = async (req, res) => {
  try {
    const changes = { ...(req.body || {}) };
    // Every wa.me link on the lock and join screens is built from this number.
    if (changes.whatsappNumber !== undefined) {
      changes.whatsappNumber = normalizeWhatsappNumber(changes.whatsappNumber);
      if (!changes.whatsappNumber) {
        return res.status(400).json({
          code: "INVALID_WHATSAPP_NUMBER",
          error: "رقم الواتساب مطلوب: من 10 إلى 15 رقم، مع كود الدولة (مثال: 201012345678).",
        });
      }
    }
    const settings = await saveSystemSettings(changes);
    return res.status(200).json({ success: true, message: "تم حفظ وتحديث إعدادات المنظومة بنجاح", settings });
  } catch (err) {
    console.error("saveAdminSystemSettings error:", err);
    return res.status(500).json({ error: "فشل حفظ إعدادات المنظومة", details: err.message });
  }
};

/** What a visitor or a client may see: identity, payment details and the active packages. */
export const getPublicSettings = async (req, res) => {
  res.set("Cache-Control", "no-store");
  await loadAppSettings();
  const s = getSystemSettings();
  return res.status(200).json({
    success: true,
    brandTitle: s.brandTitle,
    coachName: s.coachName,
    coachTitle: s.coachTitle,
    whatsappNumber: s.whatsappNumber,
    instapayAddress: s.instapayAddress,
    bankDetails: s.bankDetails,
    paymentInstructions: s.paymentInstructions,
    packages: getPackages().filter((p) => p.active).map(publicPackage),
  });
};

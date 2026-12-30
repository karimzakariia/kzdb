/**
 * Clinical Supplement Safety & Interaction Engine
 * Z Coaching Platform - Clinical Hardening Matrix
 *
 * Deterministic engine for screening prescribed or candidate dietary supplements
 * against trainee medical conditions, active pharmacotherapy, and clinical biomarkers.
 * Strictly adheres to Arabic RTL directives and zero emojis.
 */

export const SUPPLEMENT_REGISTRY = {
  CREATINE: {
    code: 'CREATINE',
    name_ar: 'الكرياتين مونوهيدرات',
    name_en: 'Creatine Monohydrate',
    standard_dosage: '3 - 5 جم يومياً',
    category: 'PERFORMANCE',
    contraindicated_conditions: ['RENAL_INSUFFICIENCY', 'CHRONIC_KIDNEY_DISEASE', 'KIDNEY_FAILURE', 'قصور كلوي', 'كلى'],
    contraindicated_biomarkers: [
      { key: 'egfr', max: 60, reason_ar: 'انخفاض معدل الترشيح الكبيبي عن 60 mL/min/1.73m²' },
      { key: 'creatinine', min: 1.3, reason_ar: 'ارتفاع الكرياتينين المصلي في الدم' }
    ],
    contraindicated_medications: [],
    caution_conditions: ['DEHYDRATION_PRONE', 'SEVERE_CRAMPING'],
    caution_medications: ['NEPHROTOXIC_DRUGS', 'NSAIDs_CHRONIC'],
    clinical_rationale_ar: 'الكرياتين يزيد من الحمل الترشيحي على الكلى وقد يرفع قراءة الكرياتينين المصلي بشكل خادع، مما يضر بالمتابعة الدقيقة للقصور الكلوي.',
    safe_rationale_ar: 'مكمل فعال وآمن بنسبة 100% لتحسين القوة العضلية وإعادة تخليق الـ ATP في غياب موانع وظائف الكلى.',
    action_on_contraindication_ar: 'استبعاد الكرياتين فوراً والاعتماد على مصادر البروتين الطبيعية مع وفرة السوائل.'
  },
  HIGH_STIM_PREWORKOUT: {
    code: 'HIGH_STIM_PREWORKOUT',
    name_ar: 'محفزات الطاقة العالية (Pre-Workout)',
    name_en: 'High-Stim Pre-Workout',
    standard_dosage: 'سكوب واحد قبل التمرين بـ 30 دقيقة',
    category: 'STIMULANT',
    contraindicated_conditions: [
      'HYPERTENSION', 'HEART_DISEASE', 'ARRHYTHMIA', 'CORONARY_ARTERY_DISEASE', 
      'ANXIETY_DISORDER', 'PANIC_ATTACKS', 'DEPRESSION_ANXIETY', 'PREGNANCY', 'ضغط دم مرتفع', 'قلب', 'حمل'
    ],
    contraindicated_biomarkers: [
      { key: 'systolic_bp', min: 140, reason_ar: 'ضغط الدم الانقباضي أعلى من 140 mmHg' },
      { key: 'diastolic_bp', min: 90, reason_ar: 'ضغط الدم الانبساطي أعلى من 90 mmHg' }
    ],
    contraindicated_medications: ['BETA_BLOCKERS', 'ACE_INHIBITORS', 'ARBs', 'أدوية ضغط'],
    caution_conditions: ['INSOMNIA', 'GERD', 'قرحة معدة', 'أرق'],
    caution_medications: ['SSRIs'],
    clinical_rationale_ar: 'الجرعات العالية من الكافيين والمحفزات تؤدي لتضيق الأوعية الدموية وارتفاع حاد في ضغط الدم وزيادة ضربات القلب مما يشكل خطراً قلبياً داهماً.',
    safe_rationale_ar: 'يحسن التركيز والقدرة التدريبية في حال الاستقرار القلبي وضغط الدم الطبيعي.',
    action_on_contraindication_ar: 'حظر مكملات الطاقة العالية واستبدالها بكوب قهوة معتدل أو محفزات خالية من الكافيين (Non-Stim Pump).'
  },
  HIGH_DOSE_OMEGA3: {
    code: 'HIGH_DOSE_OMEGA3',
    name_ar: 'زيت السمك أوميجا 3 عالي التركيز (>2000 مجم)',
    name_en: 'High-Dose Omega-3 Fish Oil',
    standard_dosage: '1000 - 3000 مجم EPA/DHA',
    category: 'HEALTH_RECOVERY',
    contraindicated_conditions: ['BLEEDING_DISORDERS', 'HEMOPHILIA', 'سيولة دم'],
    contraindicated_biomarkers: [
      { key: 'inr', min: 3.0, reason_ar: 'معدل سيولة الدم INR أعلى من 3.0' }
    ],
    contraindicated_medications: ['WARFARIN', 'COUMADIN', 'PLAVIX', 'HEPARIN', 'مسيلات دم قوية'],
    caution_conditions: ['UPCOMING_SURGERY'],
    caution_medications: ['ASPIRIN'],
    clinical_rationale_ar: 'الأوميجا 3 بجرعات تفوق 2000 مجم يمتلك خصائص مضادة لتجمع الصفائح الدموية، مما يضاعف خطر النزيف عند تزامنه مع مضادات التخثر.',
    safe_rationale_ar: 'مضاد التهاب فعال لدعم صحة الشرايين وتخفيف آلام المفاصل وخفض الدهون الثلاثية.',
    action_on_contraindication_ar: 'تخفيض الجرعة إلى 1000 مجم كحد أقصى أو الاكتفاء بالأسماك الدهنية الطبيعية مرة إلى مرتين أسبوعياً بعد استشارة الطبيب.'
  },
  WHEY_PROTEIN: {
    code: 'WHEY_PROTEIN',
    name_ar: 'واي بروتين (Whey Protein)',
    name_en: 'Whey Protein',
    standard_dosage: '1 - 2 سكوب (25 - 50 جم بروتين)',
    category: 'PROTEIN',
    contraindicated_conditions: ['SEVERE_MILK_ANAPHYLAXIS', 'حساسية ألبان مفرطة'],
    contraindicated_biomarkers: [
      { key: 'egfr', max: 30, reason_ar: 'قصور كلوي حاد المرحلة الرابعة والخامسة' }
    ],
    contraindicated_medications: [],
    caution_conditions: ['LACTOSE_INTOLERANCE', 'CELIAC_DISEASE', 'RENAL_INSUFFICIENCY'],
    caution_medications: [],
    clinical_rationale_ar: 'يجب اختيار واي أيزوليت خالٍ من اللاكتوز والجلوتين لمن يعانون من حساسية اللاكتوز أو السيلياك، وحساب بروتينه بدقة ضمن السقف اليومي لمرضى الكلى.',
    safe_rationale_ar: 'مصدر بروتيني عالي القيمة الحيوية وسريع الامتصاص لتغطية الاحتياج اليومي للرياضيين.',
    action_on_contraindication_ar: 'استبداله ببروتين نباتي معزول (pea/rice isolate) أو الاكتفاء بالدجاج والبيض واللحوم الصافية.'
  },
  MAGNESIUM_GLYCINATE: {
    code: 'MAGNESIUM_GLYCINATE',
    name_ar: 'مغنيسيوم بيسجلايسينات (Magnesium Glycinate)',
    name_en: 'Magnesium Bisglycinate',
    standard_dosage: '200 - 400 مجم مساءً قبل النوم',
    category: 'HEALTH_RECOVERY',
    contraindicated_conditions: ['SEVERE_RENAL_FAILURE', 'فشل كلوي حاد'],
    contraindicated_biomarkers: [
      { key: 'magnesium', min: 2.6, reason_ar: 'ارتفاع مغنيسيوم الدم أعلى من 2.6 mg/dL' }
    ],
    contraindicated_medications: [],
    caution_conditions: ['MILD_RENAL_INSUFFICIENCY'],
    caution_medications: ['ANTIBIOTICS', 'BISPHOSPHONATES'],
    clinical_rationale_ar: 'الكلى هي العضو الحصري لطرح فائض المغنيسيوم؛ وفي الفشل الكلوي الحاد قد يسبب تراكمه تثبيطاً خطيراً للقلب والجهاز العصبي.',
    safe_rationale_ar: 'مكمل استثنائي لتحسين جودة النوم العميق، استرخاء العضلات، ومنع التقلصات ودعم حساسية الأنسولين.',
    action_on_contraindication_ar: 'فحص وظائف الكلى الدورية وضبط الجرعة أو استبداله بالحمية الغذائية الغنية بالورقيات الخضراء.'
  },
  VITAMIN_D3_K2: {
    code: 'VITAMIN_D3_K2',
    name_ar: 'فيتامين D3 + K2 (MK-7)',
    name_en: 'Vitamin D3 + K2',
    standard_dosage: '5000 وحدة دولية + 100 ميكروجرام K2',
    category: 'HEALTH_RECOVERY',
    contraindicated_conditions: ['HYPERCALCEMIA', 'HYPERVITAMINOSIS_D', 'فرط كالسيوم الدم'],
    contraindicated_biomarkers: [
      { key: 'calcium', min: 10.5, reason_ar: 'ارتفاع الكالسيوم الكلي أعلى من 10.5 mg/dL' },
      { key: 'vitamin_d', min: 100, reason_ar: 'مستوى فيتامين D أعلى من 100 ng/mL' }
    ],
    contraindicated_medications: ['WARFARIN'],
    caution_conditions: ['SARCOIDOSIS', 'KIDNEY_STONES'],
    caution_medications: ['THIAZIDE_DIURETICS'],
    clinical_rationale_ar: 'فيتامين K2 يتعارض مباشرة مع آلية عمل الوارفارين المخثرة، كما أن فيتامين D بجرعات عالية مع فرط الكالسيوم يهدد بتكلس الكلى والأوعية.',
    safe_rationale_ar: 'ضروري لتعزيز كثافة العظام، دعم المناعة، ورفع مستويات هرمون التستوستيرون الطبيعي.',
    action_on_contraindication_ar: 'إيقاف المكمل فوراً عند ارتفاع الكالسيوم، واستبعاد K2 لمرضى الوارفارين مع الاكتفاء بـ D3 الصافي تحت إشراف طبي.'
  }
};

function normalizeStr(val) {
  return String(val || '')
    .trim()
    .toUpperCase()
    .replace(/[_-]/g, ' ');
}

// Supplements the service no longer offers. Stored plans may still name them, and
// an unrecognised name evaluates as UNKNOWN (which passes), so they are listed
// here and always evaluate as not safe. The names are the ones the engine matched.
export const RETIRED_SUPPLEMENTS = [
  { code: 'YOHIMBINE', name_ar: 'اليوهمبين وحوارق الدهون القاسية', name_en: 'Yohimbine / Hardcore Fat Burners' },
  { code: 'ASHWAGANDHA', name_ar: 'عشبة الأشواغاندا (KSM-66)', name_en: 'Ashwagandha' },
  { code: 'CITRULLINE_MALATE', name_ar: 'سيترولين ماليت (L-Citrulline Malate)', name_en: 'Citrulline Malate' },
  { code: 'IRON', name_ar: 'مكمل الحديد (Ferrous Bisglycinate)', name_en: 'Iron Supplement' },
  { code: 'BERBERINE', name_ar: 'البربرين (Berberine HCl)', name_en: 'Berberine' }
];

function matchesSupplement(item, normInput) {
  return normalizeStr(item.code) === normInput ||
    normalizeStr(item.name_en).includes(normInput) ||
    normInput.includes(normalizeStr(item.code)) ||
    normalizeStr(item.name_ar).includes(normInput) ||
    normInput.includes(normalizeStr(item.name_ar));
}

export function findRetiredSupplement(supplementCodeOrName) {
  const normInput = normalizeStr(supplementCodeOrName);
  if (!normInput) return null;
  return RETIRED_SUPPLEMENTS.find(item => matchesSupplement(item, normInput)) || null;
}

export function evaluateSingleSupplement(supplementCodeOrName, {
  medicalConditions = [],
  activeMedications = [],
  biomarkers = {},
  weightKg: _weightKg = 75
} = {}) {
  const normInput = normalizeStr(supplementCodeOrName);
  
  const retired = findRetiredSupplement(supplementCodeOrName);
  if (retired) {
    const reasonAr = `${retired.name_ar}: هذا المكمل لم يعد متاحاً ضمن الخدمة.`;
    return {
      supplement_code: retired.code,
      supplement_name_ar: retired.name_ar,
      supplement_name_en: retired.name_en,
      safety_status: 'CONTRAINDICATED',
      severity: 'CRITICAL',
      alert_title_ar: `مكمل لم يعد متاحاً (${retired.name_ar})`,
      trigger_factors: [reasonAr],
      clinical_rationale_ar: reasonAr,
      action_required_ar: 'احذف المكمل من الخطة.'
    };
  }

  const matchEntry = Object.values(SUPPLEMENT_REGISTRY).find(item => matchesSupplement(item, normInput));

  if (!matchEntry) {
    return {
      supplement_code: supplementCodeOrName,
      supplement_name_ar: supplementCodeOrName,
      safety_status: 'UNKNOWN',
      severity: 'LOW',
      alert_title_ar: 'مكمل غير مدرج بالقائمة السريرية المعتمدة',
      clinical_rationale_ar: 'لم يتم العثور على موانع مباشرة مسجلة، يرجى مراجعة المكونات بعناية.',
      action_required_ar: 'التحقق من خلو المكمل من المنبهات أو المواد المحظورة.'
    };
  }

  const normConditions = (Array.isArray(medicalConditions) ? medicalConditions : [medicalConditions])
    .map(c => normalizeStr(typeof c === 'string' ? c : (c?.code || c?.name || c?.conditionCode || '')));

  const normMeds = (Array.isArray(activeMedications) ? activeMedications : [activeMedications])
    .map(m => normalizeStr(typeof m === 'string' ? m : (m?.name || m?.code || '')));

  const contraindicationsTriggered = [];
  const cautionsTriggered = [];

  matchEntry.contraindicated_conditions.forEach(cond => {
    const normCond = normalizeStr(cond);
    if (normConditions.some(c => c.includes(normCond) || normCond.includes(c))) {
      contraindicationsTriggered.push(`حالة سريرية: ${cond}`);
    }
  });

  matchEntry.contraindicated_medications.forEach(med => {
    const normMed = normalizeStr(med);
    if (normMeds.some(m => m.includes(normMed) || normMed.includes(m))) {
      contraindicationsTriggered.push(`تداخل دوائي محظور: ${med}`);
    }
  });

  matchEntry.contraindicated_biomarkers.forEach(bioRule => {
    const val = Number(biomarkers[bioRule.key]);
    if (!isNaN(val) && val > 0) {
      if (bioRule.max !== undefined && val < bioRule.max) {
        contraindicationsTriggered.push(bioRule.reason_ar);
      }
      if (bioRule.min !== undefined && val > bioRule.min) {
        contraindicationsTriggered.push(bioRule.reason_ar);
      }
    }
  });

  matchEntry.caution_conditions.forEach(cond => {
    const normCond = normalizeStr(cond);
    if (normConditions.some(c => c.includes(normCond) || normCond.includes(c))) {
      cautionsTriggered.push(`ملاحظة صحية: ${cond}`);
    }
  });

  matchEntry.caution_medications.forEach(med => {
    const normMed = normalizeStr(med);
    if (normMeds.some(m => m.includes(normMed) || normMed.includes(m))) {
      cautionsTriggered.push(`دواء يستوجب المباعدة: ${med}`);
    }
  });

  if (contraindicationsTriggered.length > 0) {
    return {
      supplement_code: matchEntry.code,
      supplement_name_ar: matchEntry.name_ar,
      supplement_name_en: matchEntry.name_en,
      standard_dosage: matchEntry.standard_dosage,
      safety_status: 'CONTRAINDICATED',
      severity: 'CRITICAL',
      alert_title_ar: `تعارض سريري محظور (${matchEntry.name_ar})`,
      trigger_factors: contraindicationsTriggered,
      clinical_rationale_ar: matchEntry.clinical_rationale_ar,
      action_required_ar: matchEntry.action_on_contraindication_ar
    };
  }

  if (cautionsTriggered.length > 0) {
    return {
      supplement_code: matchEntry.code,
      supplement_name_ar: matchEntry.name_ar,
      supplement_name_en: matchEntry.name_en,
      standard_dosage: matchEntry.standard_dosage,
      safety_status: 'CAUTION',
      severity: 'MODERATE',
      alert_title_ar: `تنبيه وتعديل جرعة/توقيت (${matchEntry.name_ar})`,
      trigger_factors: cautionsTriggered,
      clinical_rationale_ar: matchEntry.clinical_rationale_ar,
      action_required_ar: 'يُسمح بالاستخدام مع مراعاة الفصل الزمني وضبط الجرعة المقررة بدقة.'
    };
  }

  return {
    supplement_code: matchEntry.code,
    supplement_name_ar: matchEntry.name_ar,
    supplement_name_en: matchEntry.name_en,
    standard_dosage: matchEntry.standard_dosage,
    safety_status: 'SAFE',
    severity: 'NONE',
    alert_title_ar: `متوافق وآمن سريرياً (${matchEntry.name_ar})`,
    trigger_factors: [],
    clinical_rationale_ar: matchEntry.safe_rationale_ar,
    action_required_ar: `جرعة استرشادية معتمدة: ${matchEntry.standard_dosage}.`
  };
}

export function evaluateClinicalSupplementSafety({
  supplements = [],
  medicalConditions = [],
  activeMedications = [],
  biomarkers = {},
  weightKg = 75
} = {}) {
  const supplementList = Array.isArray(supplements) ? supplements : [supplements];
  const results = supplementList.map(supp => {
    const code = typeof supp === 'string' ? supp : (supp?.code || supp?.name || supp?.supplement || '');
    return evaluateSingleSupplement(code, {
      medicalConditions,
      activeMedications,
      biomarkers,
      weightKg
    });
  });

  const hasContraindications = results.some(r => r.safety_status === 'CONTRAINDICATED');
  const hasCautions = results.some(r => r.safety_status === 'CAUTION');

  let overallStatus = 'SAFE';
  if (hasContraindications) overallStatus = 'CONTRAINDICATED';
  else if (hasCautions) overallStatus = 'CAUTION';

  const contraindicatedItems = results.filter(r => r.safety_status === 'CONTRAINDICATED');
  const cautionItems = results.filter(r => r.safety_status === 'CAUTION');
  const safeItems = results.filter(r => r.safety_status === 'SAFE');

  return {
    overall_status: overallStatus,
    is_fully_safe: overallStatus === 'SAFE',
    total_evaluated: results.length,
    contraindicated_count: contraindicatedItems.length,
    caution_count: cautionItems.length,
    safe_count: safeItems.length,
    evaluations: results,
    clinical_summary_ar: hasContraindications
      ? `تحذير سريري حاسم: تم رصد ${contraindicatedItems.length} مكمل يتعارض تماماً مع الحالة الصحية للمتدرب ويجب استبعاده فوراً.`
      : hasCautions
        ? `تنبيه سريري: كافة المكملات مقبولة مع مراعاة قواعد الفصل وتعديل الجرعات لـ ${cautionItems.length} مكمل.`
        : 'درع الأمان السريري: كافة المكملات الغذائية المختارة متوافقة بنسبة 100% مع الملف الصحي للمتدرب.'
  };
}

export function getStandardSupplementCatalog() {
  return Object.values(SUPPLEMENT_REGISTRY).map(s => ({
    code: s.code,
    name_ar: s.name_ar,
    name_en: s.name_en,
    standard_dosage: s.standard_dosage,
    category: s.category
  }));
}

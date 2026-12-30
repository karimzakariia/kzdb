/**
 * Zero-Conflict Pharmacological Isolation & 26+ Condition Clinical Safety Matrix
 */

export const INSULIN_DRUG_KEYS = [
  'INSULIN', 'LANTUS', 'NOVORAPID', 'APIDRA', 'TRESIBA', 'MIXTARD', 'HUMALOG', 'LEVEMIR', 'انسولين'
];

export const PHARMACOLOGICAL_RULES = {
  LEVOTHYROXINE: {
    // THYROID_MEDS is the form's generic thyroid-medication tick: the breakfast lock applies until
    // the coach confirms the drug.
    identifiers: ['ELTROXIN', 'EUTHYROX', 'LEVOTHYROXINE', 'THYROXINE', 'غدة', 'THYROID_MEDS'],
    isolation_hours: 4,
    prohibited_during_window: ['ألبان', 'أجبان', 'مكملات كالسيوم', 'مكملات حديد', 'صويا', 'ألياف عالية'],
    rule_directive_ar: 'قفل زمني صارم 4 ساعات: تناول حبة الغدة على معدة فارغة تماماً مع الماء والانتظار 4 ساعات كاملة قبل تناول الألبان، الأجبان، مكملات الكالسيوم، الحديد، أو الصويا.'
  }
};

export function evaluateInsulinSafety(medicationsList = []) {
  const normalizedMeds = (Array.isArray(medicationsList) ? medicationsList : [medicationsList])
    .map(m => String(m || '').toUpperCase());

  const isTakingInsulin = normalizedMeds.some(med => 
    INSULIN_DRUG_KEYS.some(k => med.includes(k))
  );

  if (!isTakingInsulin) {
    return { requires_insulin_protocol: false };
  }

  return {
    requires_insulin_protocol: true,
    carb_floor_grams: 130,
    lock_keto: true,
    safety_cues_ar: [
      'قاعدة 15-15: احتفظ بـ 15 جم سكر سريع في حقيبة الجيم (عصير صغير / تمر) للطوارئ.',
      'توجيه موضع الحقن: تجنب حقن الأنسولين السريع في العضلة المستهدفة بالتمرين في نفس اليوم.',
      'نطاق الأمان: السكر قبل التمرين يجب أن يكون بين 100 إلى 250 mg/dL.'
    ]
  };
}

/**
 * Whether the medication list names levothyroxine (Euthyrox / Eltroxin /
 * thyroxine) under any name the firewall knows. The served-plan breakfast
 * dairy lock follows the drug, not the thyroid diagnosis: a client with a
 * thyroid condition but no levothyroxine on file is not locked. The same
 * identifier list as PHARMACOLOGICAL_RULES.LEVOTHYROXINE, so the two can
 * never drift apart.
 */
export function isLevothyroxineMedicationList(medicationsList = []) {
  const normalizedMeds = (Array.isArray(medicationsList) ? medicationsList : [medicationsList])
    .map(m => String(m || '').toUpperCase())
    .filter(Boolean);
  if (normalizedMeds.length === 0) return false;
  return PHARMACOLOGICAL_RULES.LEVOTHYROXINE.identifiers.some(id =>
    normalizedMeds.some(med => med.includes(String(id).toUpperCase()))
  );
}

/**
 * Master Clinical Firewall (26+ Profiles)
 */
export function evaluateMasterClinicalProfile({
  medicalConditions = [],
  pregnancyTrimester = 'NONE',
  // P1-B3: no invented profile — missing inputs stay null (never 75 / 2000 /
  // 150 / 200 / 60 / 8000). The onboarding path passes real values, so its
  // plans are unaffected; a direct call with nothing gets nulls, not a plan.
  weightKg = null,
  targetCalories = null,
  targetProteinGrams = null,
  targetCarbGrams = null,
  targetFatGrams = null,
  waterLiters = 3.5
}) {
  let adjusted = {
    calories: targetCalories,
    proteinGrams: targetProteinGrams,
    carbGrams: targetCarbGrams,
    fatGrams: targetFatGrams,
    fiberGrams: 28,
    waterLiters: waterLiters || 3.5,
    prohibitedSupplements: [],
    prescribedNutrients: [],
    biomechanicalRestrictions: [],
    cardioProtocol: { type: 'LISS', equipment: 'INCLINE_TREADMILL', dailySteps: null, maxHeartRateZone: 2 },
    safetyCues: []
  };

  const conds = (Array.isArray(medicalConditions) ? medicalConditions : [medicalConditions])
    .map(c => String(c || '').toUpperCase());

  // 1. مرض السيلياك المناعي وحساسية الجلوتين
  if (conds.includes('CELIAC_DISEASE')) {
    adjusted.prescribedNutrients.push('STRICT_GLUTEN_FREE_CERTIFIED');
    adjusted.safetyCues.push('اعتماد نظام خالٍ تماماً من الجلوتين واستبعاد الشوفان التجاري غير المعتمد لحماية الأمعاء.');
  }

  // 2. هشاشة العظام
  if (conds.includes('OSTEOPOROSIS')) {
    adjusted.biomechanicalRestrictions.push('NO_LOADED_SPINAL_FLEXION_AND_TWISTING');
    adjusted.prescribedNutrients.push('HIGH_CALCIUM_VITAMIN_D3');
    adjusted.safetyCues.push('تجنب حركات الالتواء العنيفة للجذع، والتركيز على تمارين الأجهزة المستقرة لتحفيز كثافة العظام.');
  }

  // 3. أنيميا الفول
  if (conds.includes('G6PD_DEFICIENCY')) {
    adjusted.prohibitedSupplements.push('HIGH_DOSE_VITAMIN_C', 'OXIDATIVE_HERBS');
    adjusted.prescribedNutrients.push('ZERO_FAVA_BEANS');
    adjusted.safetyCues.push('حظر تام للفول والبقوليات المسببة لتكسر كرات الدم الحمراء وتجنب المكملات المؤكسدة.');
  }

  // 4. سكري الأنسولين
  if (conds.includes('TYPE_1_DIABETES') || conds.includes('TYPE_2_DIABETES_INSULIN') || conds.includes('INSULIN_DEPENDENT')) {
    adjusted.carbGrams = Math.max(adjusted.carbGrams, 130);
    adjusted.safetyCues.push('قاعدة 15-15: احتفظ بـ 15 جم سكر سريع في حقيبة الجيم. تجنب الحقن في العضلة المستهدفة بالتمرين.');
  }

  // 5. مقاومة الأنسولين وتكيس المبايض وسكري الأقراص
  if (conds.includes('TYPE_2_DIABETES_ORAL') || conds.includes('PCOS_IR') || conds.includes('INSULIN_RESISTANCE')) {
    adjusted.fiberGrams = Math.max(adjusted.fiberGrams, 35);
    adjusted.prescribedNutrients.push('LOW_GI_CARBOHYDRATES');
    adjusted.fatGrams = Math.round(adjusted.fatGrams * 1.15);
  }

  // 6. خمول الغدة الدرقية
  if (conds.includes('HYPOTHYROIDISM')) {
    adjusted.calories = Math.round(adjusted.calories * 0.90);
    adjusted.cardioProtocol.dailySteps = 10000;
    adjusted.safetyCues.push('تناول دواء الغدة صباحاً على معدة فارغة وافصله 4 ساعات عن مكملات الكالسيوم والحديد.');
  }

  // 7. ضغط الدم المرتفع
  if (conds.includes('HYPERTENSION')) {
    adjusted.prohibitedSupplements.push('HIGH_STIM_PREWORKOUT', 'YOHIMBINE', 'FAT_BURNERS');
    adjusted.biomechanicalRestrictions.push('NO_VALSALVA_MANEUVER', 'NO_1RM_TESTING');
    adjusted.cardioProtocol.equipment = 'RECUMBENT_BIKE';
    adjusted.cardioProtocol.maxHeartRateZone = 2;
  }

  // 8. القصور الكلوي
  if (conds.includes('RENAL_INSUFFICIENCY')) {
    // P1-B3: weight-based grams only when weight is known — never 75 kg.
    if (Number.isFinite(weightKg)) adjusted.proteinGrams = Math.round(weightKg * 1.1);
    adjusted.prohibitedSupplements.push('CREATINE');
    adjusted.safetyCues.push('تقنين البروتين عند 1.1 جم/كجم لحماية الكلى مع حظر تام لمكمل الكرياتين.');
  }

  // 9. حصوات الكلى
  if (conds.includes('KIDNEY_STONES')) {
    adjusted.waterLiters = Math.max(adjusted.waterLiters, 4.5);
    adjusted.prescribedNutrients.push('LOW_OXALATE_FOODS');
  }

  // 10. التكميم والـ GLP-1
  if (conds.includes('BARIATRIC_SURGERY') || conds.includes('GLP1_USER')) {
    // P1-B3: weight-based grams only when weight is known — never 75 kg.
    if (Number.isFinite(weightKg)) adjusted.proteinGrams = Math.max(adjusted.proteinGrams ?? 0, Math.round(weightKg * 2.2));
    adjusted.prescribedNutrients.push('WHEY_ISOLATE_FLUID_SEPARATION');
    adjusted.safetyCues.push('فصل شرب السوائل عن الوجبة بـ 30 دقيقة قبل وبعد لتجنب الغثيان ومتلازمة الإغراق.');
  }

  // 11. الكبد الدهني
  if (conds.includes('FATTY_LIVER')) {
    adjusted.prescribedNutrients.push('ZERO_SIMPLE_FRUCTOSE');
    adjusted.cardioProtocol.dailySteps = 10000;
  }

  // 12. أدوية السيولة ومضادات التجلط
  if (conds.includes('BLOOD_THINNERS')) {
    adjusted.prohibitedSupplements.push('HIGH_DOSE_OMEGA3_OVER_2000MG', 'VITAMIN_E_HIGH_DOSE', 'GINSENG');
    adjusted.biomechanicalRestrictions.push('NO_HEAVY_CONTACT_TRAINING');
    adjusted.safetyCues.push('تثبيت حصص الخضروات الورقية الخضراء وتجنب التغيير المفاجئ في استهلاكها.');
  }

  // 13. الأنيميا ونقص مخزون الحديد
  if (conds.includes('SEVERE_ANEMIA')) {
    adjusted.prescribedNutrients.push('IRON_WITH_VITAMIN_C');
    adjusted.cardioProtocol.type = 'LIGHT_LISS_ONLY';
    adjusted.safetyCues.push('افصل الشاي والقهوة ومنتجات الألبان ساعتين عن وجبات الحديد، وزد فترات الراحة بين الجولات لـ 2.5 دقيقة.');
  }

  // 14. جرثومة وقرحة المعدة والارتجاع
  if (conds.includes('H_PYLORI_GASTRITIS') || conds.includes('GASTRITIS')) {
    adjusted.prescribedNutrients.push('BLAND_EASY_DIGEST_FOODS');
    adjusted.safetyCues.push('استبعاد الشطة والمقليات والحمضيات على الريق، وتقسيم الوجبات لوجبات أصغر حجماً لتخفيف الضغط على المعدة.');
  }

  // 15. القولون العصبي والحساسيات
  if (conds.includes('IBS')) {
    adjusted.prescribedNutrients.push('LOW_FODMAP_DIET');
    adjusted.safetyCues.push('استبعاد البقوليات غير المنقوعة، المحليات الصناعية الكحولية، واللاكتوز العالي لتفادي تهيج القولون.');
  }

  // 16. ارتجاع المريء
  if (conds.includes('GERD_REFLUX')) {
    adjusted.biomechanicalRestrictions.push('NO_INVERTED_EXERCISES_POST_MEAL');
    adjusted.safetyCues.push('منع تناول وجبات دسمة قبل التمرين بساعتين، وتجنب التمارين المقلوبة أو ارتداء أحزمة البطن الضيقة.');
  }

  // 17. استئصال المرارة
  if (conds.includes('CHOLECYSTECTOMY')) {
    adjusted.safetyCues.push('توزيع الدهون على 4-5 وجبات بحد أقصى 15-20 جم دهون للوجبة الواحدة لضمان راحة الهضم.');
  }

  // 18. النقرس واليوريك أسيد
  if (conds.includes('GOUT')) {
    adjusted.waterLiters = Math.max(adjusted.waterLiters, 4.0);
    adjusted.prescribedNutrients.push('LOW_PURINE_PROTEIN_SOURCES');
    adjusted.safetyCues.push('الاعتماد على البيض والجبن القريش والواي بروتين، وشرب 4 لتر ماء يومياً لطرد اليوريك أسيد.');
  }

  // 19. الربو القصبي وحساسية الصدر
  if (conds.includes('BRONCHIAL_ASTHMA')) {
    adjusted.biomechanicalRestrictions.push('EXTENDED_DYNAMIC_WARMUP_15MIN');
    adjusted.cardioProtocol.type = 'GRADUAL_LISS';
    adjusted.safetyCues.push('إحماء تدريجي بطيء لمدة 15 دقيقة، واحتفظ بالبخاخ الوقائي معك دائماً في الجيم.');
  }

  // 20. الروكتان
  if (conds.includes('ROACCUTANE_USER')) {
    adjusted.prohibitedSupplements.push('VITAMIN_A');
    adjusted.prescribedNutrients.push('OMEGA_3_JOINT_SUPPORT');
    adjusted.safetyCues.push('ترطيب مكثف بالماء وأوميجا-3، وتجنب أوزان الإجهاد الأقصى بسبب جفاف الأربطة والمفاصل.');
  }

  // 21. الكورتيزون المزمن
  if (conds.includes('CORTICOSTEROIDS')) {
    adjusted.prescribedNutrients.push('LOW_SODIUM_HIGH_CALCIUM');
    if (Number.isFinite(adjusted.proteinGrams)) adjusted.proteinGrams = Math.round(adjusted.proteinGrams * 1.15);
  }

  // 22. أسفل الظهر والغضروف
  if (conds.includes('LOWER_BACK_PAIN')) {
    adjusted.biomechanicalRestrictions.push('NO_AXIAL_LOADING_SQUAT_DEADLIFT');
  }

  // 23. نغزة مفصل الكتف
  if (conds.includes('SHOULDER_IMPINGEMENT')) {
    adjusted.biomechanicalRestrictions.push('SCAPULAR_PLANE_PRESSING_ONLY');
  }

  // 24. صابونة الركبة
  if (conds.includes('PATELLAR_TENDINITIS')) {
    adjusted.biomechanicalRestrictions.push('NO_OPEN_CHAIN_LEG_EXTENSIONS');
    adjusted.cardioProtocol.equipment = 'RECUMBENT_BIKE_OR_ELLIPTICAL';
  }

  // 25. الفتق ودوالي الساقين
  if (conds.includes('HERNIA_VARICOSE')) {
    adjusted.biomechanicalRestrictions.push('NO_VALSALVA_HEAVY_LEG_PRESS', 'PREFER_SEATED_AND_LYING');
    adjusted.cardioProtocol.equipment = 'RECUMBENT_BIKE';
    adjusted.safetyCues.push('حظر كتم النفس أثناء الرفع، وتفضيل تمارين الدفع أثناء الجلوس أو الاستلقاء لحماية الأوردة وجدار البطن.');
  }

  // 26. الحمل والرضاعة
  const normTrimester = String(pregnancyTrimester || '').toUpperCase();
  if (normTrimester === 'FIRST') {
    adjusted.safetyCues.push('المحافظة على الطاقة والترطيب الكافي وتجنب الإجهاد الحراري أو التدريب في أجواء حارة.');
  } else if (normTrimester === 'SECOND' || normTrimester === 'THIRD') {
    adjusted.calories += 350;
    adjusted.biomechanicalRestrictions.push('NO_FLAT_SUPINE_EXERCISES', 'NO_INTRA_ABDOMINAL_CRUNCHES');
    adjusted.safetyCues.push('تجنب التمارين المستوية على الظهر واستخدم الدكة المائلة لحماية تدفق الدم للجنين.');
  } else if (normTrimester === 'POSTPARTUM_LACTATING' || conds.includes('LACTATION')) {
    adjusted.calories += 450;
    adjusted.biomechanicalRestrictions.push('NO_INTRA_ABDOMINAL_CRUNCHES');
    adjusted.safetyCues.push('إضافة 450 سعرة لدعم إدرار الحليب مع ترطيب مكثف بالماء.');
  }

  return adjusted;
}

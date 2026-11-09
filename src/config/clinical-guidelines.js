/**
 * Centralized Clinical Guidelines & Safety Constants (دستور الثوابت السريرية الموحد)
 * 
 * Single Source of Truth for all clinical thresholds, protein caps, contraindicated exercises,
 * and safety guardrails across both backend engines and frontend interfaces.
 * 
 * Every clinical number is strictly documented with its scientific source.
 */

export const CLINICAL_GUIDELINES = Object.freeze({
  // ==========================================
  // 1. A PROTEIN CAP THE BLOODWORK ASKS FOR
  // ==========================================
  // Declared kidney disease is outside the service (src/api/services/serviceScope.js): the KDOQI
  // energy ceiling, the potassium rules and the protein ceiling for a diagnosis left with the case.
  // What remains is the cap the biomarker engine asks for when a client we do follow shows kidney
  // function off in the laboratory results - that cap carries its own number and its own rationale.
  LAB_PROTEIN_CAP: Object.freeze({
    /**
     * Scientific Source:
     * IOM DRI (2005): +25 g/day of protein in lactation. A capped protein plus what breastfeeding
     * costs, never the cap alone.
     */
    LACTATION_EXTRA_PROTEIN_G: 25,
  }),

  // ==========================================
  // 1a. OVERALL BALANCE OF THE DAY
  // ==========================================
  NUTRITION_BALANCE: Object.freeze({
    /**
     * Scientific Source:
     * IOM Dietary Reference Intakes for Energy and Macronutrients (2005), Acceptable Macronutrient
     * Distribution Range for adults: fat 20-35% of energy. Energy a clinical limit pushes out of
     * carbohydrate (diabetes) or protein (kidneys) must not pile up as fat above this share.
     */
    MAX_FAT_ENERGY_SHARE: 0.35,
    // The engine's own top protein level (fat loss / recomposition), used when protein takes the
    // energy fat cannot.
    MAX_PROTEIN_PER_KG: 2.2,
  }),

  // ==========================================
  // 1b. LIVER DISEASE
  // ==========================================
  LIVER: Object.freeze({
    /**
     * Scientific Source:
     * EASL Clinical Practice Guidelines on Nutrition in Chronic Liver Disease (2019) & AASLD NAFLD guidance.
     * Protein is NOT restricted in liver disease (1.2-1.5 g/kg in cirrhosis to prevent sarcopenia); fatty liver
     * (MASLD) benefits from 7-10% weight loss. The condition type is not collected, so the plan requires
     * medical review; no automatic protein cap is applied.
     */
    GUIDANCE_AR: "توجيه سريري لأمراض الكبد: لا يتم تقليل البروتين تلقائياً (نقص البروتين يسرّع ضمور العضلات في أمراض الكبد المزمنة). دهون الكبد تستفيد من نزول 7-10% من الوزن تدريجياً. يجب تأكيد نوع الحالة وخطة التغذية مع الطبيب المعالج قبل اعتماد البرنامج، مع منع الكحول والمكملات العشبية غير الموصوفة.",
  }),

  // ==========================================
  // 2. HYPERTENSION & CARDIOVASCULAR CONDITIONS
  // ==========================================
  HYPERTENSION: Object.freeze({
    /**
     * Scientific Source:
     * American College of Sports Medicine (ACSM) & American Heart Association (AHA) Exercise Standards.
     * Restricting concentric muscular failure (keeping RIR >= 2) prevents severe acute arterial pressure spikes.
     * Inverted body postures and heavy compressive leg presses with excessive Valsalva maneuvers are contraindicated.
     */
    MIN_RIR: 2,
    CONTRAINDICATED_EXERCISES: Object.freeze([
      "LEG_PRESS_MACHINE",
      "INCLINE_LEG_PRESS",
      "HACK_SQUAT_MACHINE",
      "DECLINE_CRUNCH",
      "DECLINE_BENCH_PRESS",
      "DECLINE_DUMBBELL_BENCH_PRESS",
      "INVERTED_BODYWEIGHT_ROW",
    ]),
    VALSALVA_SAFETY_CUE_AR: "توجيه سريري إلزامي: ممنوع حبس النفس (Valsalva Maneuver) نهائياً؛ يجب الزفير ببطء أثناء دفع الوزن والشهيق أثناء النزول لتفادي أي ارتفاع مفاجئ في ضغط الدم الشرياني.",
  }),

  // ==========================================
  // 3. DIABETES & METABOLIC DYSFUNCTION
  // ==========================================
  DIABETES: Object.freeze({
    /**
     * Scientific Source:
     * American Diabetes Association (ADA) Standards of Care in Diabetes (Nutrition Therapy & Glycemic Control).
     * High glycemic index (GI >= 70) foods cause rapid postprandial hyperglycemia and insulin surges.
     * Meal swaps filter out high-GI carbohydrates to preserve glycemic stability.
     * The 'Rule of 15': 15-20g of fast-acting carbohydrate must be on hand during sessions > 45 minutes
     * or whenever symptoms of exercise-induced hypoglycemia appear.
     * Note: Carbohydrate distribution is individualized (ADA Standards of Care); no universal 45% mandatory ceiling.
     * Note: 130g/day is an estimated average requirement (EAR) for cerebral glucose utilization in healthy adults,
     * NOT an insulin-safety guarantee or hypoglycemia prevention shield.
     * Note: The coaching platform NEVER adjusts or recommends adjusting insulin or medication dosages.
     */
    HYPOGLYCEMIA_RESCUE_CARBS_GRAMS: 15,
    SESSION_DURATION_THRESHOLD_MINUTES: 45,
    HIGH_GLYCEMIC_SWAP_BAN: true,
    BANNED_GI_LEVELS: Object.freeze(["HIGH"]),
    RATIONALE_AR: "استبعاد الأطعمة ذات المؤشر الجلايسيمي المرتفع لمرضى السكري ومقاومة الأنسولين لمنع الارتفاعات الحادة في سكر الدم والأنسولين (ADA Guidelines).",
    MAX_CARB_ENERGY_SHARE: 0.45,
    REFERENCE_CARB_ENERGY_SHARE: 0.45,
    FAT_SHARE_REVIEW_THRESHOLD: 0.4,
    CARB_CAP_RATIONALE_AR: "توزيع الكربوهيدرات يتم بشكل فردي وفق إرشادات ADA وحالة كل متدرب، مع حظر الأغذية مرتفعة المؤشر الجلايسيمي وتوفير بروتوكول الإنقاذ السريع.",
    SAFETY_GUIDANCE_AR: "بروتوكول أمان هبوط السكر: يجب توفير 15-20 جم كربوهيدرات سريعة الامتصاص (مثل عصير فواكه أو تمرة واحدة أو أقراص جلوكوز) أثناء التمارين التي تتجاوز 45 دقيقة مع قياس السكر قبل بدء الجلسة.",
    INSULIN_COORDINATION_AR: "مرضى السكري المعتمدون على الإنسولين أو النوع الأول يتطلبون تنسيقاً مع الفريق الطبي المعالج لضبط التغذية والنشاط البدني دون أي تعديل في جرعات الإنسولين أو الأدوية من قبل المنظومة.",
    EAR_130G_DISCLAIMER_AR: "الحد الأدنى 130 جم كربوهيدرات هو تقدير فسيولوجي لاستهلاك جلوكوز الدماغ (EAR)، ولا يُعد ضماناً ذاتياً لمنع هبوط السكر لدى متناولي الإنسولين أو محفزات إفرازه."
  }),

  // ==========================================
  // 4. ASTHMA & RESPIRATORY CONDITIONS
  // ==========================================
  RESPIRATORY: Object.freeze({
    /**
     * Scientific Source:
     * Global Initiative for Asthma (GINA) & European Respiratory Society (ERS).
     * High-intensity interval training (HIIT) inducing sustained hyperventilation and airway drying
     * triggers Exercise-Induced Bronchoconstriction (EIB). Moderate-intensity continuous training (Zone 2)
     * with gradual warm-up is clinically recommended.
     */
    BANNED_CARDIO_MODALITIES: Object.freeze([
      "HIIT_INTERVALS",
      "HIGH_INTENSITY_HIIT",
      "SPRINT_INTERVALS",
    ]),
    PREFERRED_CARDIO_MODALITY: "LISS_TALK_TEST",
    SAFETY_GUIDANCE_AR: "توجيه سريري لمرضى الربو والجهاز التنفسي: حصر الكارديو في النطاق المعتدل المستقر (Zone 2) مع إحماء تدريجي، وحظر الكارديو عالي الشدة (HIIT) لتجنب نوبات ضيق التنفس التحسسية (EIB).",
  }),

  // ==========================================
  // 4b. CURRENT SMOKER (B23-24)
  // ==========================================
  SMOKING: Object.freeze({
    /**
     * Scientific Source:
     * American College of Sports Medicine (ACSM) & American Heart Association (AHA).
     * Smoking reduces lung capacity and heart efficiency under high effort, so a
     * current smoker starts on moderate steady cardio (Zone 2, talk test) and
     * high-intensity intervals stay blocked until the coach reviews.
     */
    BANNED_CARDIO_MODALITIES: Object.freeze([
      "HIIT_INTERVALS",
      "HIGH_INTENSITY_HIIT",
      "SPRINT_INTERVALS",
    ]),
    PREFERRED_CARDIO_MODALITY: "LISS_TALK_TEST",
    SAFETY_GUIDANCE_AR: "توجيه سريري للمدخن الحالي: حصر الكارديو في النطاق المعتدل المستقر (Zone 2) باختبار الكلام، وحظر الكارديو عالي الشدة (HIIT) لحد ما المدرب يراجع، لأن التدخين بيقلل قدرة الرئة والقلب على المجهود العالي.",
  }),

  // ==========================================
  // 5. DIGESTIVE CONDITIONS & IBS
  // ==========================================
  IBS: Object.freeze({
    /**
     * Scientific Source:
     * Monash University Low-FODMAP Diet Protocol. Fermentable oligosaccharides, disaccharides,
     * monosaccharides, and polyols (FODMAPs) must be excluded during flare-ups to eliminate
     * abdominal distension, excessive gas production, and visceral hypersensitivity.
     */
    EXCLUDE_HIGH_FODMAP: true,
    BANNED_FODMAP_LEVELS: Object.freeze(["HIGH"]),
    RATIONALE_AR: "استبعاد الأغذية عالية الفودماب (عالية التخمر) لراحة جدار الأمعاء ومنع الغازات والانتفاخ بناءً على بروتوكول جامعة موناش (Monash University Low-FODMAP Diet Protocol).",
  }),

  // ==========================================
  // 6. JOINT STRESS BIOMECHANICAL CLASSIFICATION
  // ==========================================
  JOINT_STRESS_TYPES: Object.freeze({
    LOWER_BACK: "LOWER_BACK",
    KNEE: "KNEE",
    SHOULDER: "SHOULDER",
    WRIST: "WRIST",
    NECK: "NECK",
    HIP: "HIP",
  }),

  // ==========================================
  // 6a. EPILEPSY
  // ==========================================
  EPILEPSY: Object.freeze({
    /**
     * Scientific Source:
     * International League Against Epilepsy (ILAE) & Epilepsy Foundation
     * guidance on exercise and epilepsy: regular exercise is generally safe
     * and beneficial for people with epilepsy; avoid known personal
     * triggers (sleep deprivation, missed meals, overheating, flashing
     * lights); supervision around water and heights. No medication change
     * is ever advised by the platform.
     */
    GUIDANCE_AR: "صرع: التمرين المنتظم آمن ومفيد في الغالب، بس خلي التمرين بإشراف أو مع حد جنبك، وتجنب المثيرات المعروفة عند العميل (قلة النوم، تفويت الوجبات، السخونة الزايدة، الأضواء الوامضة)، وحافظ على نوم وأكل منتظمين. ولو حصلت نوبة، اتبع خطة الطوارئ بتاعته وكلم المساعدة فوراً. ومتغيرش أي دواء — الخطة دي مش بديل عن متابعة دكتور المخ والأعصاب.",
  }),

  // ==========================================
  // 6b. OSTEOPOROSIS
  // ==========================================
  OSTEOPOROSIS: Object.freeze({
    /**
     * Scientific Source:
     * American College of Sports Medicine (ACSM) & International
     * Osteoporosis Foundation: resistance and weight-bearing exercise
     * maintain and improve bone density; adequate calcium and vitamin D
     * intake; avoid loaded spinal flexion/twisting and high fall risk.
     * The training guard (no axial barbell squats, no loaded spinal
     * hinges; hip thrust kept) lives in the mesocycle builder.
     */
    GUIDANCE_AR: "هشاشة عظام: تمارين المقاومة في الخطة دي بتقوي العظام، والهيب ثراست موجود لأنه بيحمّل الورك من غير ضغط على العمود الفقري. خلي الكالسيوم وفيتامين د في الأكل كل يوم (ألبان، خضار ورقية، سمك)، وتجنب ثني أو لف العمود الفقري تحت حمل، واتمرن في مكان آمن من خطر الوقوع. ولو دكتوره ادّاه علاج أو تعليمات، تعليماته هي الأصل.",
  }),

  // ==========================================
  // 6c. DEPRESSION & ANXIETY
  // ==========================================
  DEPRESSION_ANXIETY: Object.freeze({
    /**
     * Scientific Source:
     * World Health Organization (WHO) & American Psychological Association:
     * regular physical activity and steady sleep support mood; exercise is
     * an adjunct, not a treatment, for depression and anxiety; encourage
     * professional help when symptoms persist or worsen. The platform
     * never diagnoses and never prescribes.
     */
    GUIDANCE_AR: "اكتئاب/قلق: التمرين المنتظم والنوم الثابت بيساعدوا المزاج، فخلي الروتين ثابت ومتقطعش. ولو المزاج أو القلق زادوا أو أثروا على يوم العميل، شجعه يكلم دكتوره أو أخصائي نفسي. والخطة دي مش علاج للاكتئاب أو القلق.",
  }),

  // ==========================================
  // 6d. ARTHRITIS (B23-03)
  // ==========================================
  ARTHRITIS: Object.freeze({
    /**
     * Scientific Source:
     * American College of Rheumatology (ACR) & American College of Sports
     * Medicine (ACSM): low-impact aerobic and resistance exercise improve
     * pain and function in arthritis; work in a pain-free range, avoid
     * high joint loading and impact on the affected joint, and stop or
     * scale back when pain increases. One general code: rheumatoid and
     * osteoarthritis fold into it; the coach decides with the treating
     * team, the platform never invents a per-joint rule.
     */
    GUIDANCE_AR: "التهاب مفاصل: التمرين المعتدل مفيد للمفاصل، بس خليه من غير صدمات ولا أحمال تقيلة على المفصل المصاب، واشتغل في مدى حركي بدون ألم، ووقف أو خفف لو الألم زاد. والخطة دي محطوطة لمراجعة مدرب مع الفريق المعالج، ولو دكتوره ادّاه تعليمات، تعليماته هي الأصل.",
  }),

  // ==========================================
  // 6e. CELIAC DISEASE (B23-04)
  // ==========================================
  CELIAC: Object.freeze({
    /**
     * Scientific Source:
     * Celiac Disease Foundation & ESPGHAN: a strict lifelong gluten-free
     * diet is the treatment; oats only when certified gluten-free (plain
     * oats are not safe); cross-contamination in the kitchen must be
     * avoided. The gluten exclusion itself already works in the engine
     * and is untouched; this text exists so the coach confirms the
     * exclusion is complete and understood.
     */
    GUIDANCE_AR: "سيلياك: الأكل لازم يبقى خالي من الجلوتين تماماً، والشوفان لازم يبقى معتمد خالي من الجلوتين بس (الشوفان العادي ممنوع)، وخلي بالك من التلوث المتبادل في المطبخ (أواني وأسطح نظيفة). وراجع مع المدرب إن الاستبعاد كامل ومفهوم قبل ما الخطة تتقدم.",
  }),

  // ==========================================
  // 6f. INSULIN PUMP (B23-05)
  // ==========================================
  INSULIN_PUMP: Object.freeze({
    /**
     * Scientific Source:
     * American Diabetes Association (ADA) Standards of Care: a pump can
     * be paused or reduced during exercise when glucose falls, while
     * injected insulin cannot be withdrawn once given, so pump users have
     * more flexibility around exercise; check glucose 15–30 minutes
     * before exercise and keep fast-acting glucose at hand. Written
     * guidance only — the platform never touches doses or pump settings.
     */
    GUIDANCE_AR: "مضخة أنسولين: المضخة ممكن تتوقف أو تتقلل وقت التمرين لو السكر نزل، وده فرقها عن الأنسولين المحقون اللي ميتسحبش بعد ما يتاخد، فمستخدم المضخة عنده مرونة أكتر في التوقيت. قيس السكر قبل التمرين بـ 15 لـ 30 دقيقة، وخلي سكر سريع في إيدك طول التمرين. ومتغيرش أي جرعة أو إعداد — الخطة دي إرشاد بس.",
  }),

  // ==========================================
  // 6g. TYPE 1 DIABETES — ATHLETE (B23-06)
  // ==========================================
  T1_ATHLETE: Object.freeze({
    /**
     * Scientific Source:
     * American Diabetes Association (ADA) Standards of Care & ISPAD:
     * athletes with type 1 diabetes check glucose before and after
     * exercise, keep fast-acting carbohydrate at hand, and never train
     * alone when hypoglycaemia risk is high; training and nutrition
     * adjustments are coordinated with the coach and the medical team.
     * Guidance only — no insulin timing, no doses, no insulin-timing
     * concept anywhere in the engine.
     */
    GUIDANCE_AR: "سكري نوع أول — رياضي: قيس السكر قبل التمرين وبعده، وخلي كربوهيدرات سريعة في إيدك طول التمرين، ومتمرنش لوحدك لو خطر الهبوط عالي. ونسّق مع المدرب والفريق الطبي على تعديلات التمرين والتغذية.",
  }),

  // ==========================================
  // 6h. BARIATRIC SURGERY (B23-07)
  // ==========================================
  BARIATRIC: Object.freeze({
    /**
     * Scientific Source:
     * American Society for Metabolic and Bariatric Surgery (ASMBS):
     * small frequent meals after surgery, protein first at every meal,
     * eat slowly and chew well, and watch for dumping-syndrome symptoms
     * (dizziness, sweating, diarrhoea after eating). The medical hold
     * already exists; this text rides with it so the coach sees the
     * eating rules before approving.
     */
    GUIDANCE_AR: "جراحة سمنة: وجبات صغيرة ومتكررة على مدار اليوم، والبروتين أولوية في كل وجبة، وكل ببطء وامضغ كويس. ولو حصل دوخة أو تعرق أو إسهال بعد الأكل (أعراض الإغراق)، وقف الأكل وكلم المدرب والدكتور. والخطة دي محطوطة لمراجعة طبية قبل ما تتقدم.",
  }),

  // ==========================================
  // 7. PREGNANCY & MATERNAL HEALTH
  // ==========================================
  // The PREGNANCY block (IOM/ACOG: a 175 g carbohydrate floor, the surplus by trimester, and the
  // ban on low-carb and fasting) left with the case: pregnancy is outside the service and no plan
  // is built for it (src/api/services/serviceScope.js).
});

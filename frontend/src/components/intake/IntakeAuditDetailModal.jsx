import React, { useState, useEffect, useMemo } from 'react';
import { X, MessageCircle, ExternalLink, Zap, Eye, Download, AlertTriangle } from 'lucide-react';
import { unwrapIntakeAnswers } from '../../utils/intakeDraft.js';
import { parseClientFile, viewClientFile, downloadClientFile } from '../../utils/clientFiles.js';
import { auditIntakeClinicalAndBiomechanicalSafety } from '../../utils/intakePreflightEngine';
import { formatWhatsAppPhone } from '../../utils/whatsappRemindersEngine';
import { API_BASE } from '../../config/api';

const GOALS_MAP = {
  fat_loss: 'نزول دهون ووزن (Fat Loss)',
  lean_bulk: 'زيادة عضل ووزن (Lean Bulk)',
  recomposition: 'نزول دهون مع شد وبناء عضل (Recomposition)',
  general_fitness: 'صحة ولياقة عامة (Fitness)',
  coach_decides: 'ترك الاختيار للكوتش (النظام اقترح هدفاً يراجعه الكوتش)'
};

const ACTIVITY_MAP = {
  sedentary: 'خامل / عمل مكتبي',
  moderate: 'متوسط النشاط',
  very_active: 'عالي النشاط / عمل ميداني'
};

const DAILY_STEPS_MAP = {
  under_3000: 'أقل من 3000 خطوة',
  '3000_6000': '3000 - 6000 خطوة',
  '6000_9000': '6000 - 9000 خطوة',
  over_9000: 'أكثر من 9000 خطوة',
  unknown: 'لا يعرف'
};

const OCCUPATION_MAP = {
  DESK_OFFICE: 'مكتبي ثابت',
  FIELD_MOBILE: 'ميداني متحرك',
  MANUAL_LABOR: 'عمل بدني شاق',
  STUDENT: 'طالب جامعي / دراسي',
  UNEMPLOYED: 'لا أعمل حالياً / عمل منزلي'
};

const ENVIRONMENT_MAP = {
  commercial_gym: 'جيم تجاري متكامل',
  machines_only: 'جيم أجهزة فقط',
  home_gym: 'جيم منزلي متطور',
  minimal_equipment: 'أدوات منزلية خفيفة',
  home_bodyweight: 'وزن الجسم فقط',
  calisthenics_bands: 'وزن الجسم + أحبال مقاومة'
};

const EXPERIENCE_MAP = {
  beginner: 'مبتدئ (أقل من سنة)',
  intermediate: 'متوسط (1 إلى 3 سنوات)',
  advanced: 'متقدم (أكثر من 3 سنوات)'
};

const TRAINING_AGE_MAP = {
  never: 'أول مرة يتمرن حديد (صفر خبرة)',
  under_6_months: 'أقل من 6 شهور',
  '6_12_months': 'من 6 شهور لسنة',
  '1_2_years': 'من سنة لسنتين',
  '2_4_years': 'من سنتين لـ 4 سنين',
  over_4_years: 'أكتر من 4 سنين'
};

const RECENT_TRAINING_MAP = {
  ACTIVE: 'أتمرن حالياً بانتظام',
  INCONSISTENT: 'متقطع في آخر 6 شهور',
  NONE_LAST_4_WEEKS: 'منقطع منذ 1 إلى 3 شهور',
  RETURNING_AFTER_LONG_BREAK: 'عودة بعد انقطاع طويل'
};

const MEALS_MAP = {
  '3_meals': '3 وجبات',
  '3_meals_snack': '3 وجبات + سناك',
  '4_to_5_meals': '4 إلى 5 وجبات'
};

const IF_MAP = {
  none: 'بدون صيام متقطع',
  '16_8': 'صيام 16/8',
  '14_10': 'صيام 14/10',
  ramadan: 'صيام شهر رمضان'
};

const BUDGET_MAP = {
  LOW: 'اقتصادية (بيض، تونة، دجاج، قريش)',
  MEDIUM: 'متوسطة (دواجن، لحوم، أسماك)',
  HIGH: 'مرتفعة (ستيك، سلمون، مكملات)'
};

const PREP_MAP = {
  FULL_KITCHEN: 'مطبخ متكامل (أطبخ بنفسي)',
  REHEAT_ONLY: 'تسخين فقط (وجبات جاهزة)',
  NO_KITCHEN: 'اعتماد على مطاعم صحية'
};

const SUGAR_MAP = {
  zero_or_sweetener: 'بدون سكر / بدائل دايت',
  '1_tsp': 'ملعقة صغيرة واحدة (5 جم)',
  '2_tsp': 'ملعقتين صغيرتين (10 جم)',
  '3_plus_tsp': '3 ملاعق أو أكثر'
};

const SLEEP_MAP = {
  regular_night: 'نوم ليلي منتظم',
  rotating_shifts: 'شفتات عمل متغيرة',
  night_shift: 'شفت ليلي ثابت (سهر)',
  irregular: 'نوم غير منتظم / مضطرب'
};

const SLEEP_HOURS_MAP = {
  less_6: 'أقل من 6 ساعات (نوم قليل)',
  more_8: 'أكثر من 8 ساعات',
  less_than_6: 'أقل من 6 ساعات (نوم قليل)',
  '6_7': 'من 6 إلى 7 ساعات',
  '7_8': 'من 7 إلى 8 ساعات (مثالي)',
  more_than_8: 'أكثر من 8 ساعات'
};

const RELIGION_MAP = {
  MUSLIM: 'صيام رمضان (توقيت ليلي)',
  CHRISTIAN: 'صيام مسيحي',
  OTHER: 'نظام اعتيادي (بدون صيام ديني)'
};

const CHRISTIAN_FASTING_MAP = {
  PESCATARIAN_ALLOWED: 'نباتي مع سمك (المفضل)',
  STRICT_VEGAN: 'نباتي صرف (بدون سمك)'
};

const EXCLUDED_FOODS_LABELS = {
  none: 'لا توجد أي حساسية غذائية',
  eggs: 'حساسية بيض',
  dairy_lactose: 'حساسية لاكتوز وألبان',
  milk_allergy: 'حساسية لبن / ألبان',
  lactose_intolerance: 'عدم تحمل لاكتوز',
  gluten_celiac: 'حساسية قمح وجلوتين / سيلياك',
  peanuts_tree_nuts: 'حساسية مكسرات وفول سوداني',
  fish_shellfish: 'حساسية أسماك ومأكولات بحرية',
  soy: 'حساسية فول صويا',
  sesame_seeds: 'حساسية سمسم وطحينة وبذور',
  favism_g6pd: 'بقوليات وأنيميا الفول (G6PD)',
  strawberries_berries: 'حساسية فراولة وتوت',
  tropical_fruits_mango: 'حساسية المانجو والفواكه الاستوائية (مانجو، كيوي)'
};

const CONDITIONS_LABELS = {
  bariatric_surgery: 'تكميم معدة / تحويل مسار',
  diabetes: 'سكري',
  insulin_resistance: 'مقاومة أنسولين',
  favism_g6pd: 'أنيميا الفول (G6PD)',
  renal: 'أمراض الكلى / ضعف وظائف الكلى',
  hepatic: 'أمراض الكبد / دهون على الكبد',
  thyroid: 'اضطرابات الغدة الدرقية',
  gi_tract: 'قولون عصبي / ارتجاع مريء',
  hypertension: 'ضغط دم مرتفع',
  gout: 'نقرس / يوريك أسيد مرتفع',
  asthma: 'ربو / حساسية صدر',
  heart_condition: 'مرض في القلب (مشخص)',
  high_cholesterol: 'كوليسترول مرتفع',
  osteoporosis: 'هشاشة عظام',
  epilepsy: 'صرع',
  depression_anxiety: 'اكتئاب / قلق',
  arthritis: 'التهاب مفاصل',
  celiac: 'سيلياك / حساسية القمح',
  pcos: 'تكيس مبايض',
  anemia: 'أنيميا',
  kidney_condition: 'أمراض الكلى',
  liver_condition: 'أمراض الكبد',
  thyroid_condition: 'اضطرابات الغدة الدرقية',
  asthma_or_respiratory_condition: 'ربو أو مرض تنفسي',
  diagnosed_digestive_condition: 'مرض بالجهاز الهضمي',
  celiac_disease: 'سيلياك / حساسية القمح',
  none: 'لا يوجد'
};

const DIABETES_MAP = {
  type1: 'النوع الأول (Type 1)',
  type2: 'النوع الثاني (Type 2)'
};

const BARIATRIC_CAPACITY_MAP = {
  under_150: 'أقل من 150 جم (وجبات مكثفة صغيرة)',
  '150_200': '150 إلى 200 جم (المعدل القياسي)',
  over_200: 'أكثر من 200 جم'
};

const INJURY_NATURE_MAP = {
  chronic: 'إجهاد تراكمي وتدريجي (Chronic)',
  acute: 'حادث أو صدمة مفاجئة (Acute)'
};

const INJURIES_LABELS = {
  none: 'لا توجد أي إصابات مفصلية',
  knee: 'إصابات الركبة (صليبي / غضروف / صابونة)',
  spine_back: 'العمود الفقري (انزلاق غضروفي قطني / عنقي)',
  shoulder: 'الكتف (اختناق أوتار / كفة مدورة)',
  core: 'الجدار البطني (انفصال عضلي / فتق)',
  elbow_wrist: 'الكوع أو المعصم',
  elbow: 'الكوع',
  wrist: 'المعصم',
  ankle: 'الكاحل',
  other_joints: 'مفاصل أخرى'
};

const FOCUS_MUSCLES_MAP = {
  upper_chest: 'الصدر العلوي (Upper Chest)',
  lats_width: 'عرض الظهر (Lats Width)',
  side_delts: 'الكتف الجانبي (Side Delts)',
  arms: 'الذراعين (Arms)',
  glutes_legs: 'الجلوتس والأرجل (Glutes / Legs)'
};

const MEDS_SUPPLEMENTS_MAP = {
  none: 'لا أتناول أي مكملات أو أدوية',
  creatine: 'كرياتين مونوهيدرات',
  whey_protein: 'واي بروتين / مكمل بروتين',
  omega3: 'أوميجا 3 (زيت سمك)',
  vitamin_d: 'فيتامين د3',
  multivitamin: 'مالتي فيتامين ومعادن',
  magnesium: 'مغنيسيوم جلايسينات',
  pre_workout: 'مشروب طاقة / كافيين بري وورك آوت',
  hypertension_meds: 'أدوية ضغط الدم',
  beta_blocker: 'حاصرات بيتا (مثل بيسوبرولول / كونكور)',
  diabetes_meds: 'أدوية السكر أو الأنسولين',
  thyroid_meds: 'علاج الغدة الدرقية'
};

const GENDER_MAP = { male: 'ذكر', female: 'أنثى' };

const DANGEROUS_SYMPTOMS_MAP = {
  none: 'لا توجد أعراض مقلقة',
  chest_pain: 'ألم أو ضغط في الصدر',
  fainting: 'دوخة شديدة أو إغماء',
  shortness_of_breath: 'ضيق تنفس غير طبيعي',
  palpitations: 'خفقان قلب غير منتظم'
};

const SPORTS_MAP = {
  none: 'لا يمارس رياضات أخرى',
  football_padel: 'كرة قدم / بادل',
  swimming: 'سباحة',
  running_cardio: 'جري وماراثون',
  martial_arts: 'فنون قتالية وملاكمة',
  crossfit: 'كروس فيت وتمارين وظيفية'
};

const SMOKING_MAP = { no: 'لا يدخن', 'ex-smoker': 'كان يدخن وبطل', current: 'يدخن حالياً' };
const DIETARY_MAP = { none: 'عادي (يأكل كل شيء)', vegetarian: 'نباتي (بدون لحوم أو أسماك)' };
const WALKING_MAP = { easy: 'يمشي 10 دقايق بسهولة', limited: 'يمشي بصعوبة', unknown: 'غير معروف' };
const CLEARANCE_MAP = { yes: 'معه تصريح مكتوب', no: 'لا يوجد تصريح' };
const HEART_EVENTS_MAP = {
  none: 'لا يوجد',
  heart_attack: 'جلطة في القلب',
  stent_catheter: 'قسطرة أو دعامة',
  open_heart_surgery: 'عملية قلب مفتوح',
  heart_failure: 'هبوط أو ضعف في عضلة القلب',
  arrhythmia_pacemaker: 'عدم انتظام ضربات أو بطارية',
  chest_pain_on_effort: 'ألم في الصدر مع المجهود'
};

/** A stored code in Arabic (any letter case); a code we do not know is shown as it is. */
const labelFor = (dictionary, value) => (dictionary
  ? dictionary[value] ?? dictionary[String(value).toLowerCase()] ?? String(value)
  : String(value));

const fileButtonStyle = { border: '1px solid #CBD5E1', background: '#FFFFFF', color: '#0F172A', borderRadius: '6px', padding: '3px 6px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '10px', fontWeight: 700 };

/** One attachment the client uploaded: shown and downloaded only if it is an allowed file type. */
function ClientFile({ title, src, fileName }) {
  const file = parseClientFile(src);
  return (
    <div style={{ background: '#F1F5F9', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '6px', textAlign: 'center', minHeight: '100px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px' }}>
      <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#475569' }}>{title}</span>
      {!src && <span style={{ color: '#94A3B8', fontSize: '10px' }}>لم يُجب</span>}
      {src && !file && <span style={{ color: '#B42318', fontSize: '10px', fontWeight: 700 }}>صيغة ملف غير مسموح بعرضها</span>}
      {file && (
        <>
          {file.isImage
            ? <img src={src} alt={title} style={{ width: '100%', height: '60px', objectFit: 'cover', borderRadius: '8px' }} />
            : <span style={{ fontSize: '11px', fontWeight: 800, color: '#0F172A' }}>PDF</span>}
          <div style={{ display: 'flex', gap: '4px' }}>
            <button type="button" style={fileButtonStyle} onClick={() => viewClientFile(src)}><Eye size={11} /> عرض</button>
            <button type="button" style={fileButtonStyle} onClick={() => downloadClientFile(src, fileName)}><Download size={11} /> تنزيل</button>
          </div>
        </>
      )}
    </div>
  );
}

export default function IntakeAuditDetailModal({
  submission,
  onClose,
  onGenerateDraft,
  generatingId
}) {
  // B34-B: the displayed targets come from the SERVER's universal targets
  // for THIS submission (the same calculation the draft is generated
  // with) — never from the local preflight estimate, whose formulas
  // diverged from the generator on essentially every client.
  const [serverTargets, setServerTargets] = useState(null);
  const [targetsError, setTargetsError] = useState(null);

  useEffect(() => {
    if (!submission) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' || e.keyCode === 27) {
        e.preventDefault();
        e.stopPropagation();
        onClose?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [submission, onClose]);

  const answers = useMemo(() => unwrapIntakeAnswers(submission?.answers), [submission]);

  const preflight = useMemo(() => {
    if (!submission) return null;
    return auditIntakeClinicalAndBiomechanicalSafety(answers);
  }, [submission, answers]);

  // B34-B: fetch the server targets for the submission on screen. The
  // measurements sent are this submission's own (the endpoint requires
  // them explicitly and refuses to reuse a stored weight silently).
  useEffect(() => {
    if (!submission) return;
    let cancelled = false;
    setServerTargets(null);
    setTargetsError(null);
    const code = String(submission.user?.client_code || '').replace(/^client[-_]?/i, '');
    const weightKg = Number(answers.body?.weightKg || answers.weight_kg || answers.weight);
    const heightCm = Number(answers.body?.heightCm || answers.height_cm || answers.height);
    const ageYears = Number(answers.personal?.age || answers.age);
    if (!code || !Number.isFinite(weightKg) || !Number.isFinite(heightCm)) {
      setTargetsError('بيانات الوزن أو الطول غير مكتملة في هذه الاستمارة، فلا يمكن حساب أهداف الخطة منها.');
      return;
    }
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/v1/programs/calculate-targets`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            client_code: code,
            submission_id: submission.id,
            weight_kg: weightKg,
            height_cm: heightCm,
            age: Number.isFinite(ageYears) ? ageYears : null,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok || !data.targets) {
          const reasons = Array.isArray(data.reasons) && data.reasons.length ? ` (${data.reasons.join('، ')})` : '';
          setTargetsError((data.error || 'تعذر حساب أهداف الخطة من السيرفر') + reasons);
          return;
        }
        setServerTargets(data.targets);
      } catch {
        if (!cancelled) setTargetsError('تعذر الاتصال بالسيرفر لحساب أهداف الخطة.');
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submission?.id]);

  if (!submission || !preflight) return null;

  const displayTargets = serverTargets ? {
    calories: serverTargets.target_calories_kcal ?? serverTargets.calories_kcal,
    protein_g: serverTargets.protein_g,
    carbs_g: serverTargets.carbohydrate_g ?? serverTargets.carb_g,
    fats_g: serverTargets.fat_g,
  } : null;

  const clientName = submission.user?.full_name || answers.full_name || 'بدون اسم';
  const clientCode = String(submission.user?.client_code || submission.id || '').replace(/^client[-_]?/i, '');
  const clientPhone = submission.user?.phone_number || answers.phone || '';

  const handleOpenWhatsApp = () => {
    if (!clientPhone) return;
    const cleanPhone = formatWhatsAppPhone(clientPhone);
    const msg = `مرحباً يا ${clientName}، استلمت استمارتك في Z Coaching وقمت بمراجعة بياناتك وجاري تجهيز خطتك المخصصة`;
    window.open(`https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`, '_blank');
  };

  const FieldRow = ({ label, value, dictionary }) => {
    let displayValue = value;
    if (value === undefined || value === null || value === '') {
      displayValue = <span style={{ color: '#94A3B8' }}>لم يُجب</span>;
    } else if (typeof value === 'boolean') {
      displayValue = value ? 'نعم' : 'لا';
    } else if (Array.isArray(value)) {
      displayValue = value.length > 0 ? value.map(v => labelFor(dictionary, v)).join('، ') : <span style={{ color: '#94A3B8' }}>لم يُجب</span>;
    } else {
      displayValue = labelFor(dictionary, value);
    }
    
    return (
      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid #F1F5F9' }}>
        <span style={{ fontSize: '11.5px', color: '#64748B' }}>{label}</span>
        <strong style={{ fontSize: '11.5px', color: '#0F172A', textAlign: 'left', wordBreak: 'break-word', maxWidth: '65%' }}>{displayValue}</strong>
      </div>
    );
  };

  const Section = ({ title, children }) => (
    <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '20px', padding: '12px', marginBottom: '12px' }}>
      <h3 style={{ fontSize: '13px', fontWeight: 800, color: '#0F172A', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
        <span style={{ width: '4px', height: '14px', background: '#0284C7', borderRadius: '9999px', display: 'inline-block' }} />
        {title}
      </h3>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {children}
      </div>
    </div>
  );

  return (
    <div 
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.60)',
        backdropFilter: 'blur(4px)',
        zIndex: 1200,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '12px'
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      dir="rtl"
    >
      <div 
        style={{
          background: '#F8FAFC',
          borderRadius: '24px',
          width: '840px',
          maxWidth: '96vw',
          maxHeight: '94vh',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 20px 40px rgba(15, 23, 42, 0.20)',
          overflow: 'hidden'
        }}
      >
        {/* Header */}
        <div style={{ padding: '12px 16px', borderBottom: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#FFFFFF', flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <h4 style={{ margin: 0, fontSize: '14px', fontWeight: 800, color: '#0F172A' }}>
              مراجعة الاستمارة: {clientName}
            </h4>
            <span style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: '11px', fontWeight: 800, background: '#F1F5F9', color: '#475569', padding: '2px 8px', borderRadius: '9999px' }}>
              #{clientCode}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            {clientPhone && (
              <button
                type="button"
                onClick={handleOpenWhatsApp}
                style={{
                  padding: '4px 10px',
                  borderRadius: '9999px',
                  border: '1px solid #E2E8F0', background: 'transparent',
                  color: '#16A34A',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px'
                }}
              >
                <MessageCircle size={14} />
                <span>واتساب</span>
              </button>
            )}
            <button 
              type="button" 
              onClick={onClose}
              style={{
                width: '28px',
                height: '28px',
                borderRadius: '9999px',
                border: '1px solid #E2E8F0',
                background: '#F8FAFC',
                color: '#64748B',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="z-stack-phone z-intake-body" style={{ padding: '16px', overflowY: 'auto', flex: 1, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
          
          {/* Intake Preflight & Biomechanical Shield Card */}
          <div style={{
            gridColumn: '1 / -1',
            background: '#FFFFFF',
            border: '1px solid #E2E8F0',
            borderRadius: '20px',
            padding: '14px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            boxShadow: '0 1px 3px rgba(16, 24, 40, 0.04)'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: '1 1 240px' }}>
                <div style={{
                  flexShrink: 0,
                  width: '28px',
                  height: '28px',
                  borderRadius: '9999px',
                  background: '#F4F0FD',
                  color: '#673DE6',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}>
                  <Zap size={15} />
                </div>
                <div>
                  <strong style={{ fontSize: '13px', color: '#101828', fontWeight: 800 }}>
                    لوحة الفحص والتدقيق السريري والحركي المسبق
                  </strong>
                  <span style={{ fontSize: '11px', color: '#64748B', display: 'block' }}>
                    مطابقة موانع التمارين وضوابط الماكروز تلقائياً قبل بناء مسودة البرنامج
                  </span>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                <span style={{
                  fontSize: '11px',
                  fontWeight: 800,
                  padding: '3px 10px',
                  borderRadius: '9999px',
                  background: preflight.has_injuries || preflight.has_medical_conditions ? '#FFFBEB' : '#ECFDF3',
                  color: preflight.has_injuries || preflight.has_medical_conditions ? '#B54708' : '#027A48',
                  border: `1px solid ${preflight.has_injuries || preflight.has_medical_conditions ? '#FEDF89' : '#A6F4C5'}`
                }}>
                  {preflight.has_injuries || preflight.has_medical_conditions ? 'يتطلب مراعاة محاذير' : 'مؤهل للمسار القياسي'}
                </span>
                {onGenerateDraft && submission.status !== 'DRAFT_GENERATED' && submission.status !== 'APPROVED' && (
                  <button
                    type="button"
                    onClick={() => onGenerateDraft(submission)}
                    disabled={generatingId === submission.id}
                    style={{
                      height: '32px',
                      padding: '0 14px',
                      borderRadius: '9999px',
                      border: 'none',
                      background: '#673DE6',
                      color: '#FFFFFF',
                      fontSize: '11.5px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      boxShadow: '0 1px 3px rgba(103, 61, 230, 0.25)'
                    }}
                  >
                    <Zap size={13} color="#FBBF24" />
                    <span>{generatingId === submission.id ? 'جاري التوليد...' : 'توليد الخطة الذكية الآن'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Metrics Grid — B34-B: أهداف السيرفر لهذه الاستمارة تحديداً، وهي نفس أرقام توليد المسودة */}
            {targetsError ? (
              <div style={{ background: '#FFFAEB', padding: '10px 14px', borderRadius: '16px', border: '1px solid #FEDF89', textAlign: 'center', fontSize: '12px', fontWeight: 600, color: '#B54708' }}>
                {targetsError}
              </div>
            ) : displayTargets ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px' }}>
              <div style={{ background: '#F8FAFC', padding: '8px 10px', borderRadius: '9999px', border: '1px solid #E2E8F0', textAlign: 'center' }}>
                <span style={{ fontSize: '10.5px', color: '#64748B', display: 'block', fontWeight: 600 }}>السعرات المستهدفة</span>
                <strong style={{ fontSize: '13px', color: '#101828', fontFamily: 'JetBrains Mono, monospace' }}>
                  {Number(displayTargets.calories).toLocaleString()} kcal
                </strong>
              </div>
              <div style={{ background: '#F8FAFC', padding: '8px 10px', borderRadius: '9999px', border: '1px solid #E2E8F0', textAlign: 'center' }}>
                <span style={{ fontSize: '10.5px', color: '#64748B', display: 'block', fontWeight: 600 }}>البروتين المقترح</span>
                <strong style={{ fontSize: '13px', color: '#027A48', fontFamily: 'JetBrains Mono, monospace' }}>
                  {displayTargets.protein_g}g
                </strong>
              </div>
              <div style={{ background: '#F8FAFC', padding: '8px 10px', borderRadius: '9999px', border: '1px solid #E2E8F0', textAlign: 'center' }}>
                <span style={{ fontSize: '10.5px', color: '#64748B', display: 'block', fontWeight: 600 }}>الكاربوهيدرات</span>
                <strong style={{ fontSize: '13px', color: '#B54708', fontFamily: 'JetBrains Mono, monospace' }}>
                  {displayTargets.carbs_g}g
                </strong>
              </div>
              <div style={{ background: '#F8FAFC', padding: '8px 10px', borderRadius: '9999px', border: '1px solid #E2E8F0', textAlign: 'center' }}>
                <span style={{ fontSize: '10.5px', color: '#64748B', display: 'block', fontWeight: 600 }}>الدهون الصحية</span>
                <strong style={{ fontSize: '13px', color: '#673DE6', fontFamily: 'JetBrains Mono, monospace' }}>
                  {displayTargets.fats_g}g
                </strong>
              </div>
            </div>
            ) : (
              <div style={{ background: '#F8FAFC', padding: '10px 14px', borderRadius: '16px', border: '1px solid #E2E8F0', textAlign: 'center', fontSize: '12px', fontWeight: 600, color: '#64748B' }}>
                جاري حساب أهداف الخطة من محرك السيرفر…
              </div>
            )}

            {/* Exercise Biomechanical Swaps Alert (if injuries detected) */}
            {preflight.exercise_swaps.length > 0 && (
              <div style={{
                background: '#FEF3F2',
                border: '1px solid #FECDCA',
                borderRadius: '9999px',
                padding: '9px 12px',
                display: 'flex',
                flexDirection: 'column',
                gap: '5px'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#B42318', fontSize: '11px', fontWeight: 800 }}>
                  <AlertTriangle size={13} />
                  <span>توجيهات الأمان الحركي واستبدال التمارين المجهدة تلقائياً:</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  {preflight.exercise_swaps.map((swap, idx) => (
                    <div key={idx} style={{ fontSize: '11px', color: '#912018', lineHeight: 1.4 }}>
                      استبعاد {swap.contraindicated} ← البديل الآمن: {swap.safe_alternative} ({swap.reason})
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Clinical / Dietary Alerts (if conditions or fasting detected) */}
            {preflight.clinical_alerts.length > 0 && (
              <div style={{
                background: '#EFF8FF',
                border: '1px solid #B2DDFF',
                borderRadius: '9999px',
                padding: '8px 12px',
                display: 'flex',
                flexDirection: 'column',
                gap: '4px'
              }}>
                {preflight.clinical_alerts.map((alert, idx) => (
                  <span key={idx} style={{ fontSize: '11px', color: '#175CD3', fontWeight: 600, lineHeight: 1.4 }}>
                    {alert}
                  </span>
                ))}
              </div>
            )}
          </div>
          
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <Section title="1) القياسات والهدف">
              <FieldRow label="الجنس" value={answers.gender} dictionary={GENDER_MAP} />
              {(answers.guardian || (Number(answers.age) > 0 && Number(answers.age) < 18)) && (
                <>
                  <FieldRow label="اسم ولي الأمر" value={answers.guardian?.name} />
                  <FieldRow label="موبايل ولي الأمر" value={answers.guardian?.phone} />
                  <FieldRow label="موافقة ولي الأمر" value={answers.guardian?.consent === true} />
                </>
              )}
              <FieldRow label="العمر" value={answers.age} />
              <FieldRow label="الطول (سم)" value={answers.height_cm} />
              <FieldRow label="الوزن (كجم)" value={answers.weight_kg} />
              <FieldRow label="محيط الرقبة (سم)" value={answers.circumferences?.neck_cm} />
              <FieldRow label="محيط الخصر (سم)" value={answers.circumferences?.waist_cm} />
              <FieldRow label="محيط الحوض (سم)" value={answers.circumferences?.hips_cm} />
              <FieldRow label="الهدف الأساسي" value={answers.primary_goal} dictionary={GOALS_MAP} />
              <FieldRow label="مستوى الحركة اليومية (NEAT)" value={answers.neat_level} dictionary={ACTIVITY_MAP} />
              <FieldRow label="متوسط الخطوات اليومية" value={answers.average_daily_steps} dictionary={DAILY_STEPS_MAP} />
              <FieldRow label="طبيعة العمل" value={answers.occupation_type} dictionary={OCCUPATION_MAP} />
              <FieldRow label="المشي 10 دقايق" value={answers.cardio?.walkingAbility} dictionary={WALKING_MAP} />
            </Section>

            <Section title="2) الملف الطبي">
              <FieldRow label="أعراض خطيرة" value={answers.dangerous_symptoms} dictionary={DANGEROUS_SYMPTOMS_MAP} />
              <FieldRow label="الحالات الطبية المختارة" value={answers.medical_conditions?.selected} dictionary={CONDITIONS_LABELS} />
              <FieldRow label="حالة أخرى (بكلام العميل)" value={answers.medical_conditions?.other_condition_text} />
              {(answers.medical_conditions?.heart || answers.medical_conditions?.selected?.includes?.('heart_condition')) && (
                <>
                  <FieldRow label="تصريح دكتور القلب" value={answers.medical_conditions?.heart?.doctor_clearance} dictionary={CLEARANCE_MAP} />
                  <FieldRow label="أحداث قلبية آخر 6 شهور" value={answers.medical_conditions?.heart?.recent_events} dictionary={HEART_EVENTS_MAP} />
                </>
              )}
              <FieldRow label="نوع السكري" value={answers.medical_conditions?.diabetes?.type} dictionary={DIABETES_MAP} />
              <FieldRow label="يستخدم الإنسولين" value={answers.medical_conditions?.diabetes?.uses_insulin} />
              <FieldRow label="السكر التراكمي (HbA1c)" value={answers.medical_conditions?.diabetes?.hba1c} />
              <FieldRow label="أنيميا الفول (G6PD)" value={answers.medical_conditions?.favism_g6pd} />
              <FieldRow label="ارتفاع ضغط الدم" value={answers.medical_conditions?.hypertension} />
              <FieldRow label="النقرس" value={answers.medical_conditions?.gout} />
              <FieldRow label="عملية سمنة سابقة" value={answers.medical_conditions?.bariatric?.is_operated} />
              <FieldRow label="سعة الوجبة (جرام)" value={answers.medical_conditions?.bariatric?.meal_capacity_grams} dictionary={BARIATRIC_CAPACITY_MAP} />
              <FieldRow label="متلازمة الإغراق (Dumping)" value={answers.medical_conditions?.bariatric?.dumping_syndrome} />
              {answers.gender !== 'male' && (
                <>
                  <FieldRow label="حامل" value={answers.female_pregnancy === 'PREGNANT'} />
                  <FieldRow label="تكيس المبايض (PCOS)" value={answers.medical_conditions?.female_cases?.is_pcos} />
                  <FieldRow label="مرضعة" value={answers.medical_conditions?.female_cases?.is_lactating} />
                  <FieldRow label="ولادة حديثة" value={answers.medical_conditions?.female_cases?.is_postpartum} />
                </>
              )}
              <FieldRow label="قائمة الأدوية والمكملات" value={answers.current_meds_supplements_list} dictionary={MEDS_SUPPLEMENTS_MAP} />
              <FieldRow label="تفاصيل الأدوية والمكملات" value={answers.current_meds_supplements} />
              <FieldRow label="التدخين" value={answers.smoking_status} dictionary={SMOKING_MAP} />
              {Boolean(answers.cigarettes_per_day) && <FieldRow label="سجائر في اليوم" value={answers.cigarettes_per_day} />}
              {answers.intake_fatigue_baseline != null && answers.intake_fatigue_baseline !== '' && (
                <FieldRow
                  label="تقييم التعافي (0-10)"
                  value={answers.intake_fatigue_measured_at ? `${answers.intake_fatigue_baseline} (${answers.intake_fatigue_measured_at})` : answers.intake_fatigue_baseline}
                />
              )}
            </Section>
            
            <Section title="3) الإصابات">
              <FieldRow label="مناطق الإصابة" value={answers.injuries_map?.selected_areas} dictionary={INJURIES_LABELS} />
              <FieldRow label="إصابات الركبة" value={answers.injuries_map?.knee} />
              <FieldRow label="إصابات الظهر والعمود الفقري" value={answers.injuries_map?.spine_back} />
              <FieldRow label="إصابات الكتف" value={answers.injuries_map?.shoulder} />
              <FieldRow label="إصابات الكور" value={answers.injuries_map?.core} />
              <FieldRow label="إصابات مفاصل أخرى" value={answers.injuries_map?.other_joints} />
              {Boolean(answers.injuries_map?.injury_nature) && <FieldRow label="طبيعة الإصابة" value={answers.injuries_map.injury_nature} dictionary={INJURY_NATURE_MAP} />}
              <FieldRow label="يخف الألم بالراحة" value={answers.injuries_map?.pain_relieved_by_rest} />
              <FieldRow label="مستوى الألم (0-10)" value={answers.injuries_map?.pain_level} />
              <FieldRow label="تنميل" value={answers.injuries_map?.numbness} />
              <FieldRow label="ضعف" value={answers.injuries_map?.weakness} />
            </Section>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <Section title="4) التغذية ونمط الحياة">
              <FieldRow label="الديانة" value={answers.religion} dictionary={RELIGION_MAP} />
              <FieldRow label="نمط الصيام المسيحي" value={answers.christianFastingStyle} dictionary={CHRISTIAN_FASTING_MAP} />
              <FieldRow label="ممنوعات وحساسية صارمة" value={answers.strict_allergies} dictionary={EXCLUDED_FOODS_LABELS} />
              <FieldRow label="أطعمة غير مفضلة" value={answers.disliked_foods} dictionary={EXCLUDED_FOODS_LABELS} />
              <FieldRow label="عدد الوجبات" value={answers.meal_structure?.meals_count} dictionary={MEALS_MAP} />
              <FieldRow label="صيام متقطع" value={answers.meal_structure?.intermittent_fasting} dictionary={IF_MAP} />
              <FieldRow label="ميزانية الطعام" value={answers.food_budget} dictionary={BUDGET_MAP} />
              <FieldRow label="القدرة على تحضير الطعام" value={answers.food_prep_ability} dictionary={PREP_MAP} />
              {Boolean(answers.beverage_sugar_intake) && <FieldRow label="سكر المشروبات" value={answers.beverage_sugar_intake} dictionary={SUGAR_MAP} />}
              <FieldRow label="النظام الغذائي" value={answers.dietary_preference} dictionary={DIETARY_MAP} />
              <FieldRow label="نمط النوم" value={answers.sleep_schedule?.pattern} dictionary={SLEEP_MAP} />
              <FieldRow label="متوسط ساعات النوم" value={answers.sleep_schedule?.average_hours} dictionary={SLEEP_HOURS_MAP} />
              <FieldRow label="ساعة النوم المعتادة" value={answers.sleep_schedule?.bedtime_hour} />
            </Section>

            <Section title="5) التدريب">
              <FieldRow label="بيئة التدريب" value={answers.training_environment} dictionary={ENVIRONMENT_MAP} />
              <FieldRow label="أيام التمرين في الأسبوع" value={answers.training_logistics?.days_per_week} />
              <FieldRow label="بيتمرن حديد بقاله" value={answers.training_logistics?.training_age} dictionary={TRAINING_AGE_MAP} />
              <FieldRow label="مستوى الخبرة" value={answers.training_logistics?.experience_level} dictionary={EXPERIENCE_MAP} />
              <FieldRow label="يمارس رياضة أخرى" value={answers.training_logistics?.has_other_sports} />
              <FieldRow label="اسم الرياضة الأخرى" value={answers.training_logistics?.sports_name} dictionary={SPORTS_MAP} />
              <FieldRow label="ساعات الرياضة الأخرى" value={answers.training_logistics?.hours_per_week} />
              <FieldRow label="التدريب مؤخراً" value={answers.recent_training} dictionary={RECENT_TRAINING_MAP} />
              <FieldRow label="عضلات التركيز" value={answers.focus_muscles} dictionary={FOCUS_MUSCLES_MAP} />
            </Section>

            <Section title="6) الملفات (المرفقات)">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px', paddingTop: '8px' }}>
                {[
                  { key: 'front', title: 'الأمام', src: answers.media_uploads?.front_url },
                  { key: 'side', title: 'الجانب', src: answers.media_uploads?.side_url },
                  { key: 'back', title: 'الخلف', src: answers.media_uploads?.back_url },
                  { key: 'inbody', title: 'InBody', src: answers.media_uploads?.inbody_report_url }
                ].map(item => <ClientFile key={item.key} title={item.title} src={item.src} fileName={`${item.key}-${clientCode}`} />)}
              </div>
              {(() => {
                const reports = Array.isArray(answers.media_uploads?.medical_reports_urls) ? answers.media_uploads.medical_reports_urls : [];
                if (reports.length === 0) return <FieldRow label="مرفقات طبية أخرى" value={null} />;
                return (
                  <>
                    <FieldRow label="مرفقات طبية أخرى" value={`${reports.length} ملفات`} />
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px', paddingTop: '8px' }}>
                      {reports.map((src, idx) => <ClientFile key={idx} title={`تقرير ${idx + 1}`} src={src} fileName={`report-${idx + 1}-${clientCode}`} />)}
                    </div>
                  </>
                );
              })()}
            </Section>

            <Section title="7) الموافقة القانونية (PDPL)">
              {answers.health_data_consent?.accepted ? (
                <div style={{ background: '#ECFDF5', border: '1px solid #A7F3D0', borderRadius: '9999px', padding: '8px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <strong style={{ fontSize: '11.5px', color: '#065F46' }}>وافق على الشروط</strong>
                  <span style={{ fontSize: '10.5px', color: '#047857' }}>
                    {/* B34-E: the stored consent stamp is a UTC instant; printing it raw
                        read as the previous day. Render it localized, with the time. */}
                    تاريخ الموافقة: {answers.health_data_consent.accepted_at ? new Date(answers.health_data_consent.accepted_at).toLocaleString('ar-EG', { day: 'numeric', month: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'}<br/>
                    نسخة الوثيقة: {answers.health_data_consent.version}
                  </span>
                </div>
              ) : (
                <span style={{ color: '#94A3B8', fontSize: '11.5px' }}>لم يوافق / لم يُجب</span>
              )}
            </Section>
          </div>
        </div>

        {/* Footer */}
        <div style={{ padding: '12px 16px', borderTop: '1px solid #E2E8F0', background: '#FFFFFF', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexShrink: 0 }}>
          <button 
            type="button" 
            onClick={onClose}
            style={{
              padding: '6px 14px',
              borderRadius: '9999px',
              border: '1px solid #CBD5E1',
              background: '#FFFFFF',
              color: '#475569',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            إغلاق
          </button>

          {(() => {
            const hasDraft = submission.status === 'DRAFT_GENERATED' || submission.status === 'APPROVED';
            return (
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                {hasDraft && (
                  <button
                    type="button"
                    onClick={() => {
                      window.open(`/coach/editor?user_id=${clientCode}`, '_blank');
                    }}
                    style={{
                      padding: '8px 16px',
                      borderRadius: '9999px',
                      border: '1px solid #93C5FD',
                      background: '#EFF6FF',
                      color: '#1D4ED8',
                      fontSize: '12.5px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      boxShadow: '0 1px 2px rgba(29, 78, 216, 0.1)'
                    }}
                  >
                    <ExternalLink size={14} />
                    <span>فتح الخطة في محرر الكوتش</span>
                  </button>
                )}

                {onGenerateDraft && !hasDraft && (
                  <button
                    type="button"
                    onClick={() => onGenerateDraft(submission)}
                    disabled={generatingId === submission.id}
                    style={{
                      padding: '8px 18px',
                      borderRadius: '9999px',
                      border: 'none',
                      background: '#673DE6',
                      color: '#FFFFFF',
                      fontSize: '12.5px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '8px',
                      boxShadow: '0 2px 6px rgba(103, 61, 230, 0.25)'
                    }}
                  >
                    <Zap size={14} color="#FBBF24" />
                    {generatingId === submission.id ? 'جاري توليد الخطة ونقلك للمحرر...' : 'توليد مسودة الخطة وتخصيصها بالمحرر'}
                  </button>
                )}
              </div>
            );
          })()}
        </div>
      </div>
    </div>
  );
}

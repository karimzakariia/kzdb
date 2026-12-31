import React, { useState, useMemo, useRef, useEffect } from 'react';
import { Camera, Scale, ChevronRight, ChevronDown, ChevronUp, CheckCircle2, Loader2, Activity, Clock, Trash2, MessageCircle, User, AlertCircle, Calendar, ShieldAlert } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { API_BASE } from '../config/api';
import { getUpcomingFastingAlert } from '../utils/seasonalFastingRadar';
import { optimizeImageFile } from '../utils/imageOptimizer';
import { useClientSubscription } from './ClientInteractiveApp/hooks/useClientSubscription';
import { SubscriptionLockScreen } from './ClientInteractiveApp/components/SubscriptionNotices';
import { getStoredCoachConfig } from '../utils/themeAndCoachConfig';
import { formatWhatsAppPhone } from '../utils/whatsappRemindersEngine';
import { cleanDecimal as cleanArabicNumStr } from './ClientInteractiveApp/utils/numberInput.js';

const PAIN_AREAS = [
  { id: 'KNEE', label: 'الركبة' },
  { id: 'LOWER_BACK', label: 'أسفل الظهر' },
  { id: 'SHOULDER', label: 'الكتف' },
  { id: 'ELBOW_WRIST', label: 'الكوع / المعصم' },
  { id: 'HIP', label: 'الحوض' },
  { id: 'ANKLE', label: 'الكاحل' },
  { id: 'NECK', label: 'الرقبة' },
];

// B28 (P11 / C22): a typed number next to a range slider. The sliders
// used to be settable only by tapping the track — in RTL the tap lands on
// the opposite side of the intended value (the trial's adherence slider
// first landed on 95% before a correction tap reached 90%). Typing the
// number sets the exact value; the slider stays as the quick way. Empty
// means "not chosen" (null), never 0; out-of-range input is clamped and
// the adherence value snaps to its step of 5.
// B30 (P5 / C34): the typed number used to commit on EVERY keystroke, so
// typing "90" was impossible — "9" snapped to 10, then "0" made "100".
// The field now keeps its own text while typing (exactly what is typed,
// never rewritten mid-word) and commits on blur / Enter: empty commits
// null, otherwise clamp + snap to step. Committed-value semantics are
// unchanged.
export function SliderNumberInput({ value, min, max, step = 1, unit = '', onCommit, ariaLabel, color = '#0F172A' }) {
  const [text, setText] = useState(value === null || value === undefined ? '' : String(value));
  const editingRef = useRef(false);
  useEffect(() => {
    if (!editingRef.current) setText(value === null || value === undefined ? '' : String(value));
  }, [value]);
  const commit = (raw) => {
    const cleaned = cleanArabicNumStr(raw);
    if (cleaned === '') {
      onCommit(null);
      return;
    }
    let n = Number(cleaned);
    if (!Number.isFinite(n)) return;
    n = Math.min(max, Math.max(min, n));
    if (step > 1) n = Math.round(n / step) * step;
    onCommit(n);
  };
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={step}
        value={text}
        onChange={(e) => { editingRef.current = true; setText(cleanArabicNumStr(e.target.value)); }}
        onBlur={() => { editingRef.current = false; commit(text); }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        aria-label={ariaLabel}
        placeholder="—"
        style={{
          width: '58px',
          height: '26px',
          borderRadius: '8px',
          border: '1px solid #CBD5E1',
          padding: '0 6px',
          fontSize: '12px',
          fontWeight: 700,
          fontFamily: 'JetBrains Mono',
          color,
          outline: 'none',
          background: '#FFFFFF',
          textAlign: 'center',
          boxSizing: 'border-box'
        }}
      />
      {unit ? <span style={{ fontSize: '11px', fontWeight: 700, color }}>{unit}</span> : null}
    </span>
  );
}

const formatCairo = (iso) => {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ar-EG', { timeZone: 'Africa/Cairo', weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
};

// The server refuses a submission for these, so the form is not offered.
const CLOSED_CODES = ['DUPLICATE_CHECKIN_SUBMISSION', 'CHECKIN_WINDOW_NOT_OPEN', 'CHECKIN_WINDOW_EXPIRED'];

const formValue = (v) => (v === null || v === undefined ? '' : String(v));

/** The stored pending check-in as form values. Safety answers are not stored, so they are asked again. */
function formFromStored(row, empty) {
  const bio = row.biofeedback || {};
  const pain = Array.isArray(row.pain_reports) ? row.pain_reports[0] : null;
  const days = Array.isArray(row.daily_weights_kg) && row.daily_weights_kg.length === 7 ? row.daily_weights_kg.map(String) : empty.daily_weights;
  return {
    ...empty,
    weight_kg: formValue(row.average_weight_kg),
    daily_weights: days,
    has_joint_pain: pain ? true : null,
    pain_area: pain?.area || '',
    pain_level: pain?.pain_level ?? null,
    average_daily_calories: formValue(row.analysis_output?.reported_intake_kcal),
    average_daily_steps: formValue(bio.average_daily_steps),
    waist_circumference_cm: formValue(row.waist_circumference_cm),
    nutrition_adherence_percent: row.nutrition_adherence_percent ?? null,
    workouts_completed: row.workouts_completed ?? null,
    biofeedback: { energyLevel: bio.energy_10 ?? null, sleepQuality: bio.sleep_10 ?? null, hungerLevel: bio.hunger_10 ?? null },
    client_notes: bio.client_notes || '',
    lifestyle_variance: row.lifestyle_variance ?? null,
    bowel_regularity: row.bowel_regularity ?? null,
    sleep_stress_composite: row.sleep_stress_composite ?? null,
    menstrual_phase: row.menstrual_phase ?? null,
    next_week_travel: row.next_week_travel ?? null,
    next_week_gym_available: row.next_week_gym_available ?? null,
    next_week_realistic_days: row.next_week_realistic_days ?? null,
    next_week_notes: row.next_week_notes || '',
  };
}

/**
 * On an edit, a field left empty that was not filled from the stored check-in is not sent, so the
 * server keeps what it has. A field the client emptied is sent empty.
 */
function dropUntouched(payload, filled) {
  const empty = (v) => v === null || v === undefined || v === '';
  const out = { ...payload, biofeedback: { ...payload.biofeedback } };
  for (const key of ['waist_circumference_cm', 'client_notes', 'lifestyle_variance', 'bowel_regularity', 'sleep_stress_composite', 'menstrual_phase', 'next_week_travel', 'next_week_gym_available', 'next_week_realistic_days', 'next_week_notes']) {
    if (empty(out[key]) && empty(filled?.[key])) delete out[key];
  }
  for (const [camel, snake] of [['energyLevel', 'energy_level'], ['sleepQuality', 'sleep_quality'], ['hungerLevel', 'hunger_level']]) {
    if (empty(out.biofeedback[camel]) && empty(filled?.biofeedback?.[camel])) {
      delete out.biofeedback[camel];
      delete out.biofeedback[snake];
    }
  }
  return out;
}

/** When the check-in window opens and closes, shown before the client fills the form. */
function CheckinScheduleNotice({ schedule }) {
  if (!schedule?.message_ar) return null;
  // While editing, or after approval, these dates describe the window already used.
  const used = schedule.code === 'CHECKIN_EDITABLE_PENDING' || schedule.code === 'DUPLICATE_CHECKIN_SUBMISSION';
  const opens = used ? '' : formatCairo(schedule.window_opens_at);
  const closes = used ? '' : formatCairo(schedule.window_closes_at);
  return (
    <div data-testid="checkin-schedule" style={{ background: schedule.allowed ? '#F0FDF4' : '#FFFBEB', border: `1px solid ${schedule.allowed ? '#BBF7D0' : '#FDE68A'}`, borderRadius: '8px', padding: '12px 16px', fontSize: '12.5px', color: '#0F172A', lineHeight: 1.7 }}>
      <strong style={{ display: 'block' }}>{schedule.message_ar}</strong>
      {opens && closes ? <span style={{ color: '#475569' }}>تفتح: {opens} — تغلق: {closes} (بتوقيت القاهرة)</span> : null}
    </div>
  );
}

export default function WeeklyCheckinForm() {
  const navigate = useNavigate();
  const { subscription, isLocked } = useClientSubscription();
  const [searchParams] = useSearchParams();
  const [step, setStep] = useState(1);
  const [showExtraDetails, setShowExtraDetails] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  // B25 (C33): a failed submit must never look dead. The error banner sits
  // at the top of the page while the submit button is at the bottom — scroll
  // the banner into view whenever a validation error appears, so the client
  // always sees WHY the submit stopped.
  const errorRef = useRef(null);
  useEffect(() => {
    if (error && errorRef.current && typeof errorRef.current.scrollIntoView === 'function') {
      errorRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [error]);
  const [needsLogin, setNeedsLogin] = useState(false);

  // Client Identification (URL Query > localStorage > sessionStorage)
  const initialClientCode = useMemo(() => {
    const qCode = searchParams.get('code') || searchParams.get('user_id') || '';
    if (qCode.trim() && qCode.trim().toLowerCase() !== 'guest') return qCode.trim();
    const stored = localStorage.getItem('kz_client_code') || sessionStorage.getItem('z_client_code') || '';
    return stored && stored.toLowerCase() !== 'guest' ? stored : '';
  }, [searchParams]);

  const [clientIdentifier, setClientIdentifier] = useState(initialClientCode);
  const [isEditingCode, setIsEditingCode] = useState(!initialClientCode);

  const upcomingFasting = useMemo(() => getUpcomingFastingAlert(), []);
  const coachConfig = useMemo(() => getStoredCoachConfig(), []);
  const coachWhatsApp = useMemo(() => formatWhatsAppPhone(coachConfig?.whatsappNumber || coachConfig?.supportWhatsapp || '201001060503'), [coachConfig]);
  const lastKnownWeight = useMemo(() => {
    return searchParams.get('last_weight') || searchParams.get('previous_weight') || localStorage.getItem('kz_last_weight') || null;
  }, [searchParams]);

  const [formData, setFormData] = useState({
    weight_kg: '',
    // Optional: 7 morning weigh-ins and average daily calories feed the adaptive TDEE engine.
    daily_weights: ['', '', '', '', '', '', ''],
    // Joint pain this week (feeds the injury flag and the early-deload recommendation).
    // B26-A (P3): safety answers start null (unanswered) and submit
    // requires them — a missing answer is never read as "No".
    has_joint_pain: null,
    exertional_chest_pain: null,
    syncope: null,
    pain_area: '',
    // P0-A12: no default level. A slider sitting at 3 reported pain that
    // no layer acted on (flag threshold is 4) and sailed through GREEN.
    // null means "not chosen": the report goes out without a level and
    // the server maps it to YELLOW coach review, never GREEN.
    pain_level: null,
    average_daily_calories: '',
    // B37-4: optional actual average daily steps this week. Empty means
    // not answered — it is sent only when filled and never blocks submit.
    average_daily_steps: '',
    waist_circumference_cm: '',
    // B2-3 (Batch 4, gap #19 pattern): no default level. A slider
    // sitting at 100 reported adherence the client never chose, and the
    // server read it as a real perfect week. null means "not chosen".
    // Pre-launch item 3: the field is REQUIRED — an unchosen adherence
    // blocks the submit here and is refused by the server with a clear
    // Arabic 400; it never goes out empty.
    nutrition_adherence_percent: null,
    // B26-A (P3): null = not chosen. The old default 4 reported four
    // sessions the client never did.
    workouts_completed: null,
    // Gap #19 (Batch 1, P0-A12 pattern): no default levels. Sliders
    // sitting at 7/7/5 reported biofeedback the client never chose, and
    // the server read it as a real "good week". null means "not chosen":
    // the report goes out with nulls and the server maps it to coach
    // review, never GREEN.
    biofeedback: {
      energyLevel: null,
      sleepQuality: null,
      hungerLevel: null
    },
    client_notes: '',
    // B26-A (P3): null = not chosen; the server ignores it when absent.
    fasting_transition: null,
    // Retrospective deep check-in fields
    // B26-A (P3): all null = not chosen. The old defaults
    // (NORMAL_WORK / REGULAR / 3 / NOT_APPLICABLE / no travel /
    // gym available / 4 days) described a week the client never had.
    lifestyle_variance: null,
    bowel_regularity: null,
    sleep_stress_composite: null,
    menstrual_phase: null,
    // Prospective forward-looking preview fields
    next_week_travel: null,
    next_week_gym_available: null,
    next_week_realistic_days: null,
    next_week_notes: ''
  });

  // The check-in window and, when this week's check-in is still waiting for the coach, its stored values.
  const [schedule, setSchedule] = useState(null);
  const [loadingStored, setLoadingStored] = useState(false);
  const filledRef = useRef(null);
  useEffect(() => {
    const token = localStorage.getItem('kz_client_token') || localStorage.getItem('token') || localStorage.getItem('z_auth_token');
    if (!token) return undefined;
    let cancelled = false;
    const code = String(initialClientCode || '').replace(/^#+/, '');
    const get = (path) => Promise.resolve(fetch(`${API_BASE}/api/v1/checkin/${path}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }))
      .then((res) => (res?.ok ? res.json() : null));
    setSchedule(null);
    filledRef.current = null;
    setLoadingStored(true);
    get(`schedule${code ? `?client_id=${encodeURIComponent(code)}` : ''}`)
      .then(async (data) => {
        if (cancelled || !data?.schedule) return;
        setSchedule(data.schedule);
        const id = data.schedule.editable_checkin_id;
        if (!id) return;
        const history = await get(`client/${encodeURIComponent(code || data.schedule.user_id)}`);
        const row = history?.checkins?.find((c) => c.id === id);
        if (cancelled || !row) return;
        setFormData((current) => {
          filledRef.current = formFromStored(row, current);
          return filledRef.current;
        });
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoadingStored(false); });
    return () => { cancelled = true; };
  }, [initialClientCode]);

  // Weekly Progress Photos (Front, Side, Back)
  const [photos, setPhotos] = useState({
    FRONT: null,
    SIDE: null,
    BACK: null
  });
  const [compressingAngle, setCompressingAngle] = useState(null);

  const handlePhotoSelect = async (angle, file) => {
    if (!file) return;
    try {
      setCompressingAngle(angle);
      const originalSizeKB = Math.round(file.size / 1024);

      // Compress locally in browser via Canvas/WebP (Zero External Dependencies)
      const compressedDataUrl = await optimizeImageFile(file, {
        maxWidth: 1600,
        maxHeight: 1600,
        quality: 0.82,
        preferredFormat: 'image/webp'
      });

      const base64Length = compressedDataUrl.length - (compressedDataUrl.indexOf(',') + 1);
      const compressedSizeKB = Math.round((base64Length * 3) / 4 / 1024);

      setPhotos(prev => ({
        ...prev,
        [angle]: {
          dataUrl: compressedDataUrl,
          originalSizeKB,
          compressedSizeKB,
          name: file.name
        }
      }));
    } catch (err) {
      console.warn('Image optimization error:', err);
    } finally {
      setCompressingAngle(null);
    }
  };

  const handleRemovePhoto = (angle) => {
    setPhotos(prev => ({
      ...prev,
      [angle]: null
    }));
  };

  const handleSubmit = async () => {
    setIsSubmitting(true);
    setError('');
    setNeedsLogin(false);
    
    try {
      const rawCode = clientIdentifier.trim() || searchParams.get('code') || searchParams.get('user_id') || localStorage.getItem('kz_client_code') || sessionStorage.getItem('z_client_code') || '';
      const clientCode = String(rawCode).replace(/^#+/, '').replace(/^client[-_]?/i, '').trim();
      
      if (!clientCode || clientCode.toLowerCase() === 'guest') {
        setError('يرجى إدخال كود المشترك أو رقم الهاتف المسجل أولاً لربط التقييم بملفك');
        setIsSubmitting(false);
        return;
      }

      // Numeric validation for weight (Kg)
      const cleanWeight = cleanArabicNumStr(formData.weight_kg);
      const parsedWeight = parseFloat(cleanWeight);
      if (!cleanWeight || isNaN(parsedWeight)) {
        setError('يرجى إدخال وزنك الحالي بالكيلوجرام قبل إرسال التقييم');
        setIsSubmitting(false);
        return;
      }
      if (parsedWeight < 30 || parsedWeight > 350) {
        setError('قيمة الوزن غير صالحة. يرجى إدخال وزن حقيقي بالكيلوجرام بين 30 و 350 كجم');
        setIsSubmitting(false);
        return;
      }

      // B26-A (P3): the three safety questions start unanswered (null)
      // and must be answered — a missing answer is never read as "No".
      if (formData.has_joint_pain == null || formData.exertional_chest_pain == null || formData.syncope == null) {
        setError('يرجى الإجابة على أسئلة السلامة (ألم المفاصل، ألم الصدر مع المجهود، الإغماء) قبل إرسال التقييم');
        setIsSubmitting(false);
        return;
      }

      // Numeric validation for optional waist circumference (Cm)
      if (formData.waist_circumference_cm) {
        const cleanWaist = cleanArabicNumStr(formData.waist_circumference_cm);
        const parsedWaist = parseFloat(cleanWaist);
        if (isNaN(parsedWaist) || parsedWaist < 40 || parsedWaist > 220) {
          setError('قيمة محيط الخصر غير صالحة. يرجى إدخال قياس بالسنتيمتر بين 40 و 220 سم أو إبقاء الحقل فارغاً');
          setIsSubmitting(false);
          return;
        }
      }

      // Numeric validation for optional average daily calories (Kcal)
      if (formData.average_daily_calories) {
        const cleanCal = cleanArabicNumStr(formData.average_daily_calories);
        const parsedCal = parseFloat(cleanCal);
        if (isNaN(parsedCal) || parsedCal < 800 || parsedCal > 10000) {
          setError('قيمة متوسط السعرات اليومية غير صالحة. يرجى إدخال رقم سعرات منطقي بين 800 و 10,000 سعرة أو إبقاء الحقل فارغاً');
          setIsSubmitting(false);
          return;
        }
      }

      // B37-4: optional actual average daily steps — validated only when
      // answered; leaving it empty never blocks the check-in.
      if (String(formData.average_daily_steps ?? '').trim() !== '') {
        const parsedSteps = Number(cleanArabicNumStr(formData.average_daily_steps));
        if (isNaN(parsedSteps) || parsedSteps < 0 || parsedSteps > 100000) {
          setError('قيمة متوسط الخطوات اليومية غير صالحة. يرجى إدخال رقم بين 0 و 100,000 خطوة أو إبقاء الحقل فارغاً لأنه اختياري');
          setIsSubmitting(false);
          return;
        }
      }

      // Daily morning weights validation if any provided
      const enteredDaily = formData.daily_weights.filter(w => String(w).trim() !== '');
      if (enteredDaily.length > 0) {
        for (const w of enteredDaily) {
          const nw = parseFloat(cleanArabicNumStr(w));
          if (isNaN(nw) || nw < 30 || nw > 350) {
            setError('أحد أوزان الأيام السبعة غير صالح. يرجى التأكد من أن الأوزان المدخلة تقع بين 30 و 350 كجم');
            setIsSubmitting(false);
            return;
          }
        }
      }

      // Workouts completed validation — null means "not chosen"
      // (Number(null) is 0, which would have passed as zero sessions).
      if (formData.workouts_completed == null || formData.workouts_completed === '') {
        setError('يرجى إدخال عدد التمارين التي أكملتها هذا الأسبوع قبل إرسال التقييم');
        setIsSubmitting(false);
        return;
      }
      const parsedWorkouts = Number(formData.workouts_completed);
      if (isNaN(parsedWorkouts) || parsedWorkouts < 0 || parsedWorkouts > 14) {
        setError('عدد التمارين المكتملة يجب أن يكون بين 0 و 14 تمريناً في الأسبوع');
        setIsSubmitting(false);
        return;
      }

      // Pre-launch item 3: adherence is REQUIRED. null/empty means "not
      // chosen" and must block the submit with a clear message — it used
      // to go out empty and come back as a raw database error. (Also
      // Number(null) is 0, which must never validate as a real 0%.)
      if (formData.nutrition_adherence_percent == null || formData.nutrition_adherence_percent === '') {
        setError('يرجى إدخال نسبة الالتزام بالدايت هذا الأسبوع قبل إرسال التقييم');
        setIsSubmitting(false);
        return;
      }
      const parsedAdherence = Number(formData.nutrition_adherence_percent);
      if (isNaN(parsedAdherence) || parsedAdherence < 0 || parsedAdherence > 100) {
        setError('نسبة الالتزام بالدايت يجب أن تكون بين 0% و 100%');
        setIsSubmitting(false);
        return;
      }

      // Joint pain area validation
      if (formData.has_joint_pain && !formData.pain_area) {
        setError('يرجى تحديد موضع ألم المفصل لاقتراح البدائل البيوميكانيكية المناسبة');
        setIsSubmitting(false);
        return;
      }

      const photosPayload = Object.entries(photos)
        .filter(([_, p]) => p && p.dataUrl)
        .map(([pose, p]) => ({
          pose,
          photo_url: p.dataUrl,
          notes: `حجم مضغوط: ${p.compressedSizeKB}KB (توفير ${Math.max(0, Math.round((1 - p.compressedSizeKB / p.originalSizeKB) * 100))}%`
        }));

      const dailyWeightsComplete = formData.daily_weights.every((w) => Number(cleanArabicNumStr(w)) > 20);
      // Gap #19: null means "not chosen" — pass nulls through, never
      // Number(null) (= 0 → engine 1 → false low-energy / poor-sleep alerts).
      const biofeedbackOrNull = (v) => (v === null || v === undefined ? null : Number(v));
      const payload = {
        user_id: clientCode,
        client_code: clientCode,
        weight_kg: Number(cleanArabicNumStr(formData.weight_kg)),
        ...(dailyWeightsComplete ? { daily_weights_kg: formData.daily_weights.map((w) => Number(cleanArabicNumStr(w))) } : {}),
        ...(formData.average_daily_calories ? { average_daily_calories: Number(cleanArabicNumStr(formData.average_daily_calories)) } : {}),
        // B37-4: sent only when answered (0 is a real answer).
        ...(String(formData.average_daily_steps ?? '').trim() !== '' ? { average_daily_steps: Math.round(Number(cleanArabicNumStr(formData.average_daily_steps))) } : {}),
        waist_circumference_cm: formData.waist_circumference_cm ? Number(cleanArabicNumStr(formData.waist_circumference_cm)) : null,
        nutrition_adherence_percent: biofeedbackOrNull(formData.nutrition_adherence_percent),
        workouts_completed: formData.workouts_completed == null ? null : Number(formData.workouts_completed),
        // The sliders below are 1-10; the server converts them to the engine's 1-5 scale.
        biofeedback_scale: 10,
        biofeedback: {
          energy_level: biofeedbackOrNull(formData.biofeedback.energyLevel),
          sleep_quality: biofeedbackOrNull(formData.biofeedback.sleepQuality),
          hunger_level: biofeedbackOrNull(formData.biofeedback.hungerLevel),
          energyLevel: biofeedbackOrNull(formData.biofeedback.energyLevel),
          sleepQuality: biofeedbackOrNull(formData.biofeedback.sleepQuality),
          hungerLevel: biofeedbackOrNull(formData.biofeedback.hungerLevel)
        },
        pain_reports: formData.has_joint_pain && formData.pain_area
          ? [{ area: formData.pain_area, body_part: PAIN_AREAS.find((a) => a.id === formData.pain_area)?.label || formData.pain_area, ...(formData.pain_level === null || formData.pain_level === undefined ? {} : { pain_level: Number(formData.pain_level) }) }]
          : [],
        exertional_chest_pain: formData.exertional_chest_pain == null ? null : Boolean(formData.exertional_chest_pain),
        syncope: formData.syncope == null ? null : Boolean(formData.syncope),
        // The form asks about fainting and severe dizziness in one question: its answer is both (T3-10).
        concerning_dizziness: formData.syncope == null ? null : Boolean(formData.syncope),
        client_notes: formData.client_notes,
        fasting_transition: formData.fasting_transition,
        photos: photosPayload,
        // Retrospective deep check-in fields
        lifestyle_variance: formData.lifestyle_variance,
        bowel_regularity: formData.bowel_regularity,
        sleep_stress_composite: formData.sleep_stress_composite == null ? null : Number(formData.sleep_stress_composite),
        menstrual_phase: formData.menstrual_phase,
        // Prospective forward-looking preview fields
        next_week_travel: formData.next_week_travel == null ? null : Boolean(formData.next_week_travel),
        next_week_gym_available: formData.next_week_gym_available == null ? null : Boolean(formData.next_week_gym_available),
        next_week_realistic_days: formData.next_week_realistic_days ? Number(formData.next_week_realistic_days) : null,
        next_week_notes: formData.next_week_notes
      };

      // P0-A1: check-in submission requires login. Attach the stored session
      // token (client login stores `token`/`kz_client_token`, staff sessions
      // use `z_auth_token`); without it the server answers 401.
      // B26-A (P2): the client-only token first. 'token' is a shared key
      // written by both client and coach logins; on a device where the
      // coach signed in too, it may still hold the coach session.
      const submitToken = localStorage.getItem('kz_client_token') || localStorage.getItem('token') || localStorage.getItem('z_auth_token');
      const res = await fetch(`${API_BASE}/api/v1/checkin`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(submitToken ? { Authorization: `Bearer ${submitToken}` } : {})
        },
        body: JSON.stringify(schedule?.editable_checkin_id ? dropUntouched(payload, filledRef.current) : payload)
      });

      const data = await res.json().catch(() => null);

      if (!res.ok || (data && data.success === false)) {
        // P0-A1: not logged in (or session expired) — say so plainly and
        // point the client at the login page instead of a generic error.
        if (res.status === 401) {
          setNeedsLogin(true);
          setError('يجب تسجيل الدخول أولاً لإرسال المتابعة الأسبوعية. سجّل الدخول بحسابك ثم أعد إرسال المتابعة.');
          return;
        }
        if (res.status === 403) {
          // B26-A (P2): show the server's real reason. A schedule refusal
          // (window not open / expired) is NOT an ownership problem — the
          // old fixed message blamed the wrong client for it. The fixed
          // message shows only for the ownership code.
          if (data?.code === 'CHECKIN_WRONG_OWNER') {
            setError('هذه المتابعة باسم عميل آخر، ولا يمكن إرسالها من حسابك. تأكد من الكود الخاص بك ثم أعد المحاولة.');
            return;
          }
          const dueDate = data?.schedule?.scheduled_due_date;
          setError((data?.error || 'تعذر إرسال المتابعة الآن.') + (dueDate ? ` (موعد المتابعة: ${dueDate})` : ''));
          return;
        }
        const errorMsg = data?.error === 'Client not found'
          ? `تعذر العثور على حساب المشترك بالكود أو الرقم المدخل (#${clientCode}). يرجى التأكد من كتابة الكود أو رقم الهاتف المسجل لدى الكابتن والمحاولة ثانية.`
          : (data?.error || 'حدث خطأ أثناء حفظ التقييم الأسبوعي. يرجى مراجعة البيانات والمحاولة مجدداً.');
        setError(errorMsg);
        return;
      }

      // Success: persist code and last weight for future check-ins
      localStorage.setItem('kz_client_code', clientCode);
      if (formData.weight_kg) {
        localStorage.setItem('kz_last_weight', String(formData.weight_kg));
      }
      setStep(4); // Success step
    } catch (err) {
      console.error('Submit checkin error:', err);
      setError('تعذر الاتصال بالخادم لإرسال التقييم الأسبوعي. يرجى التحقق من اتصال الإنترنت والمحاولة مرة أخرى دون قلق، فبياناتك وصورك محفوظة.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSliderChange = (field, value) => {
    setFormData({
      ...formData,
      biofeedback: { ...formData.biofeedback, [field]: parseInt(value) }
    });
  };

  // An expired or frozen subscription cannot send a check-in: say so before the form is filled.
  if (isLocked) return <SubscriptionLockScreen subscription={subscription} />;

  // Nothing to fill when the server would refuse it: show the reason only.
  if (step !== 4 && schedule?.allowed === false && CLOSED_CODES.includes(schedule.code)) {
    return (
      <div dir="rtl" style={{ minHeight: '100vh', background: '#F8FAFC', color: '#0F172A', fontFamily: 'Cairo, sans-serif', padding: '24px 16px', boxSizing: 'border-box' }}>
        <div style={{ maxWidth: '580px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <h1 style={{ margin: 0, fontSize: '16px', fontWeight: 800 }}>استمارة التقييم الأسبوعي</h1>
          <CheckinScheduleNotice schedule={schedule} />
          <button type="button" onClick={() => navigate('/client/today')} style={{ height: '42px', borderRadius: '8px', background: '#0F172A', color: '#FFFFFF', fontSize: '13px', fontWeight: 700, border: 'none', cursor: 'pointer' }}>
            العودة إلى تطبيقي اليومي
          </button>
        </div>
      </div>
    );
  }

  return (
    <div 
      dir="rtl" 
      style={{ 
        minHeight: '100vh', 
        background: '#F8FAFC', 
        color: '#0F172A', 
        fontFamily: 'Cairo, sans-serif',
        padding: '24px 16px 80px 16px',
        boxSizing: 'border-box'
      }}
    >
      <div style={{ maxWidth: '580px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '18px' }}>
        
        {/* Top Header Card */}
        <div 
          style={{ 
            background: '#FFFFFF', 
            border: '1px solid #E2E8F0', 
            borderRadius: '12px', 
            padding: '16px 20px',
            boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <button 
              type="button" 
              onClick={() => navigate(-1)} 
              style={{ background: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: '6px', width: '32px', height: '32px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#475569' }}
            >
              <ChevronRight size={18} />
            </button>
            <div>
              <h1 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#0F172A' }}>استمارة التقييم الأسبوعي</h1>
              <span style={{ fontSize: '11px', color: '#64748B' }}>متابعة التطور والوزن والمؤشرات الحيوية مع الكوتش</span>
            </div>
          </div>

          <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#16A34A', background: '#F0FDF4', border: '1px solid #BBF7D0', padding: '3px 10px', borderRadius: '6px' }}>
            متابعة سريعة (60 ثانية)
          </div>
        </div>

        {error && (
          <div ref={errorRef} style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#B91C1C', padding: '12px 16px', borderRadius: '8px', fontSize: '12.5px', fontWeight: 700, textAlign: 'right', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <AlertCircle size={18} color="#DC2626" style={{ flexShrink: 0 }} />
            <span>{error}</span>
            {needsLogin && (
              <button
                type="button"
                onClick={() => navigate('/login')}
                style={{ background: '#DC2626', color: '#FFFFFF', border: 'none', borderRadius: '9999px', padding: '8px 18px', fontSize: '12.5px', fontWeight: 800, cursor: 'pointer' }}
              >
                تسجيل الدخول
              </button>
            )}
          </div>
        )}

        {/* Main Checkin Form */}
        {step !== 4 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>

            <CheckinScheduleNotice schedule={schedule} />
            
            {/* Client Identification Card */}
            <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '16px', boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)' }}>
              <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '14px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: isEditingCode ? '8px' : '0' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <User size={16} color="#0284C7" />
                    <span style={{ fontSize: '12px', fontWeight: 700, color: '#0F172A' }}>
                      بيانات المشترك
                    </span>
                  </div>
                  {clientIdentifier && (
                    <button
                      type="button"
                      onClick={() => setIsEditingCode(!isEditingCode)}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: '#0284C7',
                        fontSize: '11px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        padding: '2px 6px'
                      }}
                    >
                      {isEditingCode ? 'إغلاق' : 'تعديل الكود أو الهاتف'}
                    </button>
                  )}
                </div>

                {isEditingCode ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {/* B28 (P11 / C23): the example shows the CLIENT'S OWN code
                        when it is known — never another client's code. The
                        old "#1001" example confused client 1002. Unknown
                        code falls back to generic wording, not a sample code. */}
                    <label style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>
                      {(() => {
                        const own = String(initialClientCode || '').replace(/^#+/, '').trim();
                        return /^\d{3,}$/.test(own)
                          ? `أدخل كود اشتراكك (مثال: #${own}) أو رقم الهاتف المسجل لربط التقييم بملفك لدى الكوتش *`
                          : 'أدخل كود اشتراكك أو رقم الهاتف المسجل لربط التقييم بملفك لدى الكوتش *';
                      })()}
                    </label>
                    <input
                      type="text"
                      value={clientIdentifier}
                      onChange={(e) => {
                        setClientIdentifier(e.target.value);
                        if (error) setError('');
                      }}
                      placeholder={(() => {
                        const own = String(initialClientCode || '').replace(/^#+/, '').trim();
                        return /^\d{3,}$/.test(own) ? `مثال: #${own} أو 010XXXXXXXX` : 'مثال: كود اشتراكك أو 010XXXXXXXX';
                      })()}
                      style={{
                        width: '100%',
                        height: '38px',
                        borderRadius: '6px',
                        border: '1px solid #CBD5E1',
                        padding: '0 12px',
                        fontSize: '13px',
                        fontWeight: 700,
                        fontFamily: 'JetBrains Mono, Cairo',
                        color: '#0F172A',
                        outline: 'none',
                        background: '#FFFFFF',
                        boxSizing: 'border-box'
                      }}
                    />
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '4px' }}>
                    <span style={{ fontSize: '11.5px', color: '#64748B' }}>الكود المسجل للتقييم الأسبوعي:</span>
                    <span style={{ fontSize: '12.5px', fontWeight: 800, color: '#0F172A', fontFamily: 'JetBrains Mono, Cairo', background: '#FFFFFF', padding: '3px 10px', borderRadius: '6px', border: '1px solid #CBD5E1' }}>
                      #{clientIdentifier.replace(/^#+/, '')}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Core 60-Second Checkin Card */}
            <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px', boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)' }}>
              
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', borderBottom: '1px solid #F1F5F9', paddingBottom: '10px' }}>
                <Scale size={18} color="#0284C7" />
                <strong style={{ fontSize: '14px', color: '#0F172A' }}>القياسات والمؤشرات الأساسية</strong>
              </div>

              {/* Weight */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                  الوزن الحالي على الريق (كجم) *
                </label>
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                  <input 
                    type="text" 
                    inputMode="decimal"
                    value={formData.weight_kg}
                    onChange={(e) => setFormData({...formData, weight_kg: cleanArabicNumStr(e.target.value)})}
                    placeholder="مثال: 78.5"
                    style={{
                      width: '100%',
                      height: '42px',
                      borderRadius: '8px',
                      border: '1px solid #CBD5E1',
                      padding: '0 14px',
                      fontSize: '15px',
                      fontWeight: 800,
                      textAlign: 'center',
                      fontFamily: 'JetBrains Mono, Cairo',
                      color: '#0F172A',
                      outline: 'none',
                      background: '#FFFFFF',
                      boxSizing: 'border-box'
                    }}
                  />
                  <span style={{ position: 'absolute', left: '14px', fontSize: '12px', color: '#94A3B8', fontWeight: 700 }}>كجم</span>
                </div>
                {lastKnownWeight ? (
                  <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '6px', fontWeight: 600 }}>
                    آخر وزن سجلته: {lastKnownWeight} كجم
                  </div>
                ) : null}
              </div>

              {/* Waist */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                  محيط الخصر (سم) - اختياري
                </label>
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                  <input 
                    type="text" 
                    inputMode="decimal"
                    value={formData.waist_circumference_cm}
                    onChange={(e) => setFormData({...formData, waist_circumference_cm: cleanArabicNumStr(e.target.value)})}
                    placeholder="مثال: 84"
                    style={{
                      width: '100%',
                      height: '42px',
                      borderRadius: '8px',
                      border: '1px solid #CBD5E1',
                      padding: '0 14px',
                      fontSize: '15px',
                      fontWeight: 800,
                      textAlign: 'center',
                      fontFamily: 'JetBrains Mono, Cairo',
                      color: '#0F172A',
                      outline: 'none',
                      background: '#FFFFFF',
                      boxSizing: 'border-box'
                    }}
                  />
                  <span style={{ position: 'absolute', left: '14px', fontSize: '12px', color: '#94A3B8', fontWeight: 700 }}>سم</span>
                </div>
              </div>

              {/* B37-4: actual average daily steps — optional, never required */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                  متوسط خطواتك اليومية الفعلي هذا الأسبوع (خطوة / اليوم) - اختياري
                </label>
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={formData.average_daily_steps}
                    onChange={(e) => setFormData({...formData, average_daily_steps: cleanArabicNumStr(e.target.value)})}
                    placeholder="مثال: 6500 — سيبه فاضي لو مش عارف"
                    style={{
                      width: '100%',
                      height: '42px',
                      borderRadius: '8px',
                      border: '1px solid #CBD5E1',
                      padding: '0 14px',
                      fontSize: '15px',
                      fontWeight: 800,
                      textAlign: 'center',
                      fontFamily: 'JetBrains Mono, Cairo',
                      color: '#0F172A',
                      outline: 'none',
                      background: '#FFFFFF',
                      boxSizing: 'border-box'
                    }}
                  />
                  <span style={{ position: 'absolute', left: '14px', fontSize: '12px', color: '#94A3B8', fontWeight: 700 }}>خطوة</span>
                </div>
                <div style={{ fontSize: '11px', color: '#64748B', marginTop: '6px', fontWeight: 600 }}>
                  اختياري: لو كتبته هيتسجل مع متابعتك ويساعد الكوتش يقرر هدف خطواتك أو جلسات الكارديو، ولو سيبته فاضي المتابعة هتتبعت عادي.
                </div>
              </div>

              {/* Diet Adherence */}
              <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', fontWeight: 700 }}>
                  <span style={{ color: '#0F172A' }}>نسبة الالتزام بالدايت والماكروز: <span style={{ color: '#DC2626' }}>* مطلوب</span></span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    {formData.nutrition_adherence_percent === null ? <span style={{ color: '#64748B', fontSize: '11px' }}>غير محدد — اكتب الرقم أو حرّك المؤشر</span> : null}
                    <SliderNumberInput value={formData.nutrition_adherence_percent} min={0} max={100} step={5} unit="%" onCommit={(v) => setFormData({ ...formData, nutrition_adherence_percent: v })} ariaLabel="اكتب نسبة الالتزام" color="#16A34A" />
                  </span>
                </div>
                <input 
                  type="range" 
                  min="0" 
                  max="100" 
                  step="5" 
                  value={formData.nutrition_adherence_percent ?? 0} 
                  onChange={(e) => setFormData({...formData, nutrition_adherence_percent: Number(e.target.value)})} 
                  style={{ width: '100%', accentColor: '#16A34A', cursor: 'pointer' }} 
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10.5px', color: '#64748B', fontWeight: 600 }}>
                  <span>لخبطة / عدم التزام</span>
                  <span>التزام تام بالخطة</span>
                </div>
              </div>

              {/* Sleep Quality */}
              <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', fontWeight: 700 }}>
                  <span style={{ color: '#0F172A' }}>جودة وعمق النوم</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    {formData.biofeedback.sleepQuality === null ? <span style={{ color: '#64748B', fontSize: '11px' }}>غير محدد — اكتب الرقم أو حرّك المؤشر</span> : null}
                    <SliderNumberInput value={formData.biofeedback.sleepQuality} min={1} max={10} unit="/ 10" onCommit={(v) => setFormData({ ...formData, biofeedback: { ...formData.biofeedback, sleepQuality: v } })} ariaLabel="اكتب جودة النوم من 1 إلى 10" color="#0284C7" />
                  </span>
                </div>
                <input 
                  type="range" 
                  min="1" 
                  max="10" 
                  value={formData.biofeedback.sleepQuality ?? 1} 
                  onChange={(e) => handleSliderChange('sleepQuality', e.target.value)} 
                  style={{ width: '100%', accentColor: '#0284C7', cursor: 'pointer' }} 
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10.5px', color: '#64748B', fontWeight: 600 }}>
                  <span>نوم متقطع / أرق</span>
                  <span>نوم عميق ومريح</span>
                </div>
              </div>

              {/* Energy Level */}
              <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', fontWeight: 700 }}>
                  <span style={{ color: '#0F172A' }}>مستوى الطاقة في التمرين واليوم</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    {formData.biofeedback.energyLevel === null ? <span style={{ color: '#64748B', fontSize: '11px' }}>غير محدد — اكتب الرقم أو حرّك المؤشر</span> : null}
                    <SliderNumberInput value={formData.biofeedback.energyLevel} min={1} max={10} unit="/ 10" onCommit={(v) => setFormData({ ...formData, biofeedback: { ...formData.biofeedback, energyLevel: v } })} ariaLabel="اكتب مستوى الطاقة من 1 إلى 10" color="#D97706" />
                  </span>
                </div>
                <input 
                  type="range" 
                  min="1" 
                  max="10" 
                  value={formData.biofeedback.energyLevel ?? 1} 
                  onChange={(e) => handleSliderChange('energyLevel', e.target.value)} 
                  style={{ width: '100%', accentColor: '#D97706', cursor: 'pointer' }} 
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10.5px', color: '#64748B', fontWeight: 600 }}>
                  <span>إجهاد وتعب</span>
                  <span>طاقة ونشاط عالي</span>
                </div>
              </div>

              {/* Workouts Completed — B25 (C33): REQUIRED, so it lives in the
                  always-visible core card, never inside the collapsed
                  "additional details (optional)" section. The re-test's
                  submit button looked dead because this field was hidden
                  there with nothing selected. */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '8px' }}>
                  أيام التمرين المكتملة هذا الأسبوع: <span style={{ color: '#DC2626' }}>* مطلوب</span>
                </label>
                {formData.workouts_completed === null ? (
                  <p style={{ fontSize: '11px', color: '#64748B', margin: '0 0 6px 0' }}>
                    اختر عدد الأيام — اختر 0 لو لم تتمرن هذا الأسبوع.
                  </p>
                ) : null}
                <div style={{ display: 'flex', gap: '6px' }}>
                  {[0,1,2,3,4,5,6,7].map(num => (
                    <button
                      key={num}
                      type="button"
                      onClick={() => setFormData({...formData, workouts_completed: num})}
                      style={{
                        flex: 1,
                        height: '36px',
                        borderRadius: '6px',
                        fontWeight: 800,
                        fontSize: '13px',
                        fontFamily: 'JetBrains Mono',
                        border: formData.workouts_completed === num ? '1px solid #0F172A' : '1px solid #CBD5E1',
                        background: formData.workouts_completed === num ? '#0F172A' : '#FFFFFF',
                        color: formData.workouts_completed === num ? '#FFFFFF' : '#475569',
                        cursor: 'pointer'
                      }}
                    >
                      {num}
                    </button>
                  ))}
                </div>
              </div>

              {/* Joint pain (1-10): feeds the injury flag and the early-deload recommendation */}
              <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <span style={{ fontSize: '12px', fontWeight: 700, color: '#0F172A' }}>هل عندك ألم في أي مفصل هذا الأسبوع؟</span>
                <div style={{ display: 'flex', gap: '8px' }}>
                  {[{ v: false, label: 'لا' }, { v: true, label: 'نعم' }].map((opt) => (
                    <button
                      key={String(opt.v)}
                      type="button"
                      onClick={() => setFormData({ ...formData, has_joint_pain: opt.v, ...(opt.v ? {} : { pain_area: '' }) })}
                      style={{ flex: 1, padding: '8px', borderRadius: '8px', border: formData.has_joint_pain === opt.v ? '2px solid #0284C7' : '1px solid #CBD5E1', background: formData.has_joint_pain === opt.v ? '#F0F9FF' : '#FFFFFF', fontWeight: 700, fontSize: '12px', cursor: 'pointer' }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {formData.has_joint_pain && (
                  <>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      {PAIN_AREAS.map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => setFormData({ ...formData, pain_area: a.id })}
                          style={{ padding: '6px 12px', borderRadius: '8px', border: formData.pain_area === a.id ? '2px solid #DC2626' : '1px solid #CBD5E1', background: formData.pain_area === a.id ? '#FEF2F2' : '#FFFFFF', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer' }}
                        >
                          {a.label}
                        </button>
                      ))}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', fontWeight: 700 }}>
                      <span style={{ color: '#0F172A' }}>شدة الألم</span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        {formData.pain_level === null ? <span style={{ color: '#64748B', fontSize: '11px' }}>غير محدد — اكتب الرقم أو حرّك المؤشر</span> : null}
                        <SliderNumberInput value={formData.pain_level} min={1} max={10} unit="/ 10" onCommit={(v) => setFormData({ ...formData, pain_level: v })} ariaLabel="اكتب شدة الألم من 1 إلى 10" color="#DC2626" />
                      </span>
                    </div>
                    <input
                      type="range"
                      min="1"
                      max="10"
                      value={formData.pain_level ?? 1}
                      onChange={(e) => setFormData({ ...formData, pain_level: parseInt(e.target.value, 10) })}
                      style={{ width: '100%', accentColor: '#DC2626', cursor: 'pointer' }}
                    />
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10.5px', color: '#64748B', fontWeight: 600 }}>
                      <span>خفيف</span>
                      <span>يمنعني من التمرين</span>
                    </div>
                  </>
                )}
              </div>

              {/* P0 Clinical Safety: Exertional Chest Pain & Syncope Screening */}
              <div style={{ background: '#FFF1F2', border: '1px solid #FECDD3', borderRadius: '8px', padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <ShieldAlert size={16} color="#E11D48" />
                  <span style={{ fontSize: '12px', fontWeight: 700, color: '#9F1239' }}>فحص الأمان القلبي والسريري (أثناء أو بعد المجهود)</span>
                </div>
                
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <span style={{ fontSize: '11.5px', fontWeight: 600, color: '#334155' }}>هل شعرت بألم، ضغط، أو حرقان في الصدر أثناء أو بعد التمرين؟</span>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    {[{ v: false, label: 'لا' }, { v: true, label: 'نعم' }].map((opt) => (
                      <button
                        key={String(opt.v)}
                        type="button"
                        onClick={() => setFormData({ ...formData, exertional_chest_pain: opt.v })}
                        style={{ flex: 1, padding: '6px', borderRadius: '8px', border: formData.exertional_chest_pain === opt.v ? '2px solid #E11D48' : '1px solid #CBD5E1', background: formData.exertional_chest_pain === opt.v ? '#FFE4E6' : '#FFFFFF', fontWeight: 700, fontSize: '11.5px', cursor: 'pointer' }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <span style={{ fontSize: '11.5px', fontWeight: 600, color: '#334155' }}>هل تعرضت لإغماء، فقدان للوعي، أو دوار شديد مقلق؟</span>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    {[{ v: false, label: 'لا' }, { v: true, label: 'نعم' }].map((opt) => (
                      <button
                        key={String(opt.v)}
                        type="button"
                        onClick={() => setFormData({ ...formData, syncope: opt.v })}
                        style={{ flex: 1, padding: '6px', borderRadius: '8px', border: formData.syncope === opt.v ? '2px solid #E11D48' : '1px solid #CBD5E1', background: formData.syncope === opt.v ? '#FFE4E6' : '#FFFFFF', fontWeight: 700, fontSize: '11.5px', cursor: 'pointer' }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {(formData.exertional_chest_pain || formData.syncope) && (
                  <div style={{ background: '#FFFFFF', border: '1.5px solid #E11D48', borderRadius: '8px', padding: '10px', fontSize: '11px', color: '#9F1239', lineHeight: 1.5, fontWeight: 700 }}>
                    تحذير أمان سريري عاجل: توقف فوراً عن ممارسة أي تمرين أو مجهود بدني، واستشر الطبيب المختص أو اتصل بالإسعاف (123 / 997 / 911) عند وجود ألم ممتد للذراع أو الفك أو ضيق تنفس حاد. سيتم تعليق التمارين تلقائياً لحمايتك.
                  </div>
                )}
              </div>

            </div>

            {/* Photo Upload Section (Explicitly Optional) */}
            <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '16px', display: 'flex', flexDirection: 'column', gap: '10px', boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Camera size={18} color="#D97706" />
                  <strong style={{ fontSize: '13.5px', color: '#0F172A' }}>صور التطور الأسبوعي (اختيارية)</strong>
                </div>
                <span style={{ fontSize: '10.5px', color: '#475569', background: '#F1F5F9', border: '1px solid #E2E8F0', padding: '2px 8px', borderRadius: '6px', fontWeight: 700 }}>
                  اختياري - متاح الإرسال بدون صور أو بزاوية واحدة
                </span>
              </div>
              <span style={{ fontSize: '11px', color: '#64748B', lineHeight: 1.5 }}>
                الصور اختيارية تماماً؛ يمكنك إرسال التقييم بدون صور، أو الاكتفاء بزاوية واحدة أو أكثر لمتابعة تطورك البدني مع الكوتش.
              </span>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px', marginTop: '4px' }}>
                {[
                  { id: 'FRONT', label: 'الأمام' },
                  { id: 'SIDE', label: 'الجانب' },
                  { id: 'BACK', label: 'الظهر' }
                ].map((item) => {
                  const photoData = photos[item.id];
                  const isCompressing = compressingAngle === item.id;

                  return (
                    <div
                      key={item.id}
                      style={{
                        border: photoData ? '1px solid #10B981' : '2px dashed #CBD5E1',
                        borderRadius: '8px',
                        background: photoData ? '#F0FDF4' : '#F8FAFC',
                        padding: '10px',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        position: 'relative',
                        minHeight: '135px',
                        boxSizing: 'border-box'
                      }}
                    >
                      {isCompressing ? (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
                          <Loader2 size={22} color="#0284C7" className="animate-spin" />
                          <span style={{ fontSize: '10px', color: '#0369A1', fontWeight: 700 }}>جاري الضغط...</span>
                        </div>
                      ) : photoData ? (
                        <div style={{ width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
                          <img
                            src={photoData.dataUrl}
                            alt={item.label}
                            style={{
                              width: '100%',
                              height: '90px',
                              objectFit: 'cover',
                              borderRadius: '6px',
                              border: '1px solid #E2E8F0'
                            }}
                          />
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                            <span style={{ fontSize: '10px', fontWeight: 800, color: '#166534' }}>
                              {item.label} (~{photoData.compressedSizeKB}KB)
                            </span>
                            <button
                              type="button"
                              onClick={() => handleRemovePhoto(item.id)}
                              style={{
                                background: '#FEE2E2',
                                border: 'none',
                                borderRadius: '6px',
                                padding: '3px',
                                color: '#EF4444',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center'
                              }}
                              title="حذف الصورة"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      ) : (
                        <label
                          style={{
                            width: '100%',
                            height: '100%',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '6px',
                            cursor: 'pointer',
                            color: '#64748B'
                          }}
                        >
                          <Camera size={22} color="#94A3B8" />
                          <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#0F172A' }}>{item.label}</span>
                          <span style={{ fontSize: '9.5px', color: '#94A3B8' }}>اضغط للرفع</span>
                          <input
                            type="file"
                            accept="image/*"
                            onChange={(e) => {
                              if (e.target.files && e.target.files[0]) {
                                handlePhotoSelect(item.id, e.target.files[0]);
                              }
                            }}
                            style={{ display: 'none' }}
                          />
                        </label>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Additional Details Section (Collapsible) */}
            <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '16px 20px', boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)' }}>
              <button
                type="button"
                onClick={() => setShowExtraDetails(!showExtraDetails)}
                style={{
                  width: '100%',
                  background: 'transparent',
                  border: 'none',
                  padding: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  cursor: 'pointer',
                  textAlign: 'right'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Activity size={18} color="#0284C7" />
                  <div>
                    <strong style={{ fontSize: '13.5px', color: '#0F172A', display: 'block' }}>تفاصيل إضافية (اختيارية)</strong>
                    <span style={{ fontSize: '11px', color: '#64748B' }}>أوزان الأيام السبعة، الهضم، نمط الأسبوع، واستعدادات الأسبوع القادم</span>
                  </div>
                </div>
                <div style={{ background: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: '6px', width: '28px', height: '28px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#475569' }}>
                  {showExtraDetails ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </div>
              </button>

              {showExtraDetails && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', marginTop: '16px', borderTop: '1px solid #F1F5F9', paddingTop: '16px' }}>

              {/* 7 Daily Weights */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                  أوزان الأيام السبعة على الريق (اختياري - يرفع دقة حساب حرقك الفعلي)
                </label>
                <p style={{ fontSize: '11px', color: '#64748B', margin: '0 0 6px 0', lineHeight: 1.5 }}>
                  لو وزنت نفسك كل يوم الصبح اكتب الأوزان السبعة؛ النظام يحسب المتوسط بدل وزن يوم واحد ليتجاهل تذبذب الماء.
                </p>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '4px' }}>
                  {formData.daily_weights.map((w, i) => (
                    <input
                      key={i}
                      type="text"
                      inputMode="decimal"
                      aria-label={`وزن اليوم ${i + 1}`}
                      value={w}
                      placeholder={String(i + 1)}
                      onChange={(e) => {
                        const next = [...formData.daily_weights];
                        next[i] = cleanArabicNumStr(e.target.value);
                        setFormData({ ...formData, daily_weights: next });
                      }}
                      style={{ width: '100%', height: '36px', borderRadius: '8px', border: '1px solid #CBD5E1', padding: '0 2px', fontSize: '12px', fontWeight: 700, textAlign: 'center', fontFamily: 'JetBrains Mono, Cairo', color: '#0F172A', outline: 'none', background: '#FFFFFF', boxSizing: 'border-box' }}
                    />
                  ))}
                </div>
              </div>

              {/* Daily Calories */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                  متوسط سعراتك اليومية هذا الأسبوع (اختياري - لو بتحسبها)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formData.average_daily_calories}
                  onChange={(e) => setFormData({ ...formData, average_daily_calories: cleanArabicNumStr(e.target.value) })}
                  placeholder="مثال: 2100"
                  style={{ width: '100%', height: '42px', borderRadius: '8px', border: '1px solid #CBD5E1', padding: '0 14px', fontSize: '14px', fontWeight: 700, textAlign: 'center', fontFamily: 'JetBrains Mono, Cairo', color: '#0F172A', outline: 'none', background: '#FFFFFF', boxSizing: 'border-box' }}
                />
              </div>

              {/* Hunger */}
              <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', fontWeight: 700 }}>
                  <span style={{ color: '#0F172A' }}>مستوى الشبع والجوع</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    {formData.biofeedback.hungerLevel === null ? <span style={{ color: '#64748B', fontSize: '11px' }}>غير محدد — اكتب الرقم أو حرّك المؤشر</span> : null}
                    <SliderNumberInput value={formData.biofeedback.hungerLevel} min={1} max={10} unit="/ 10" onCommit={(v) => setFormData({ ...formData, biofeedback: { ...formData.biofeedback, hungerLevel: v } })} ariaLabel="اكتب مستوى الجوع من 1 إلى 10" color="#DC2626" />
                  </span>
                </div>
                <input 
                  type="range" 
                  min="1" 
                  max="10" 
                  value={formData.biofeedback.hungerLevel ?? 1} 
                  onChange={(e) => handleSliderChange('hungerLevel', e.target.value)} 
                  style={{ width: '100%', accentColor: '#DC2626', cursor: 'pointer' }} 
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10.5px', color: '#64748B', fontWeight: 600 }}>
                  <span>شبع مريح</span>
                  <span>جوع متكرر</span>
                </div>
              </div>

              {/* Notes */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                  رسالتك واستفساراتك للكوتش:
                </label>
                <textarea 
                  value={formData.client_notes}
                  onChange={(e) => setFormData({...formData, client_notes: e.target.value})}
                  placeholder="أكتب أي ملاحظات حول تمرينك، أوزانك، أو شعورك هذا الأسبوع..."
                  style={{
                    width: '100%',
                    height: '90px',
                    borderRadius: '8px',
                    border: '1px solid #CBD5E1',
                    padding: '10px 12px',
                    fontSize: '12px',
                    outline: 'none',
                    resize: 'none',
                    boxSizing: 'border-box',
                    fontFamily: 'Cairo, sans-serif'
                  }}
                />
              </div>

              {/* Retrospective: Lifestyle Variance */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '8px' }}>
                  طبيعة حركة وروتين الأسبوع المنقضي:
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px' }}>
                  {[
                    { id: 'NORMAL_WORK', label: 'روتين عمل طبيعي' },
                    { id: 'HOME_VACATION', label: 'إجازة بالمنزل (حركة أقل)' },
                    { id: 'TRAVEL_AWAY', label: 'سفر وتنقلات' },
                    { id: 'DOUBLED_EFFORT', label: 'مجهود ونشاط مضاعف' },
                    { id: 'SICK_RECOVERY', label: 'وعكة صحية / إرهاق' }
                  ].map(item => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setFormData({ ...formData, lifestyle_variance: item.id })}
                      style={{
                        padding: '10px 12px',
                        borderRadius: '8px',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: formData.lifestyle_variance === item.id ? '#0F172A' : '#F8FAFC',
                        color: formData.lifestyle_variance === item.id ? '#FFFFFF' : '#475569',
                        border: formData.lifestyle_variance === item.id ? '1px solid #0F172A' : '1px solid #CBD5E1',
                        transition: 'all 0.15s ease'
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Retrospective: Bowel Regularity */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '8px' }}>
                  حركة الأمعاء والهضم خلال الأسبوع:
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                  {[
                    { id: 'REGULAR', label: 'منتظمة ومريحة' },
                    { id: 'IRREGULAR', label: 'متقلبة / عسر هضم' },
                    { id: 'CONSTIPATED', label: 'إمساك أو انتفاخ' }
                  ].map(item => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setFormData({ ...formData, bowel_regularity: item.id })}
                      style={{
                        padding: '10px 8px',
                        borderRadius: '8px',
                        fontSize: '11px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: formData.bowel_regularity === item.id ? '#0F172A' : '#F8FAFC',
                        color: formData.bowel_regularity === item.id ? '#FFFFFF' : '#475569',
                        border: formData.bowel_regularity === item.id ? '1px solid #0F172A' : '1px solid #CBD5E1',
                        transition: 'all 0.15s ease'
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Retrospective: Sleep Stress Composite */}
              <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', fontWeight: 700 }}>
                  <span style={{ color: '#0F172A' }}>مؤشر الاستشفاء والضغط التراكمي (1 = إجهاد شديد، 5 = استشفاء ممتاز)</span>
                  <strong style={{ color: '#6366F1', fontFamily: 'JetBrains Mono' }}>{formData.sleep_stress_composite ?? '—'} / 5</strong>
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  {[
                    { val: 1, label: '1 - إجهاد حاد' },
                    { val: 2, label: '2 - ضغط وقلق' },
                    { val: 3, label: '3 - معتدل' },
                    { val: 4, label: '4 - نوم جيد' },
                    { val: 5, label: '5 - استشفاء مثالي' }
                  ].map(item => (
                    <button
                      key={item.val}
                      type="button"
                      onClick={() => setFormData({ ...formData, sleep_stress_composite: item.val })}
                      style={{
                        flex: 1,
                        padding: '8px 4px',
                        borderRadius: '8px',
                        fontSize: '10px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: formData.sleep_stress_composite === item.val ? '#6366F1' : '#FFFFFF',
                        color: formData.sleep_stress_composite === item.val ? '#FFFFFF' : '#475569',
                        border: formData.sleep_stress_composite === item.val ? '1px solid #6366F1' : '1px solid #CBD5E1',
                        transition: 'all 0.15s ease'
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Retrospective: Menstrual Phase */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '8px' }}>
                  المرحلة الهرمونية الحالية (خاص بالإناث):
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px' }}>
                  {[
                    { id: 'NOT_APPLICABLE', label: 'غير منطبق / ذكر' },
                    { id: 'FOLLICULAR', label: 'الطور الجريبي (بعد الدورة مباشرة)' },
                    { id: 'OVULATION', label: 'فترة التبويض (منتصف الشهر)' },
                    { id: 'LUTEAL', label: 'الطور الأصفري (ما قبل الدورة بأيام)' },
                    { id: 'MENSTRUATION', label: 'فترة الدورة الشهرية الحالية' }
                  ].map(item => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setFormData({ ...formData, menstrual_phase: item.id })}
                      style={{
                        padding: '10px 10px',
                        borderRadius: '8px',
                        fontSize: '11px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: formData.menstrual_phase === item.id ? '#0F172A' : '#F8FAFC',
                        color: formData.menstrual_phase === item.id ? '#FFFFFF' : '#475569',
                        border: formData.menstrual_phase === item.id ? '1px solid #0F172A' : '1px solid #CBD5E1',
                        transition: 'all 0.15s ease'
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Prospective: Forward-Looking Week Preview */}
              <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '16px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', borderBottom: '1px solid #E2E8F0', paddingBottom: '8px' }}>
                  <Calendar size={16} color="#0284C7" />
                  <strong style={{ fontSize: '13px', color: '#0F172A' }}>استشراف واستعدادات الأسبوع القادم</strong>
                </div>

                {/* Travel Toggle */}
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                    هل لديك سفر أو تنقلات خارج مدينتك الأسبوع القادم؟
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                    <button
                      type="button"
                      onClick={() => setFormData({ ...formData, next_week_travel: true })}
                      style={{
                        padding: '9px 12px',
                        borderRadius: '8px',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: formData.next_week_travel === true ? '#0F172A' : '#FFFFFF',
                        color: formData.next_week_travel === true ? '#FFFFFF' : '#475569',
                        border: formData.next_week_travel === true ? '1px solid #0F172A' : '1px solid #CBD5E1',
                        transition: 'all 0.15s ease'
                      }}
                    >
                      نعم، لدي سفر
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormData({ ...formData, next_week_travel: false })}
                      style={{
                        padding: '9px 12px',
                        borderRadius: '8px',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: formData.next_week_travel === false ? '#0F172A' : '#FFFFFF',
                        color: formData.next_week_travel === false ? '#FFFFFF' : '#475569',
                        border: formData.next_week_travel === false ? '1px solid #0F172A' : '1px solid #CBD5E1',
                        transition: 'all 0.15s ease'
                      }}
                    >
                      لا، متواجد في مكاني
                    </button>
                  </div>
                </div>

                {/* Gym Available Toggle */}
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                    هل الجيم / مكان التمرين متاح لك بانتظام الأسبوع القادم؟
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                    <button
                      type="button"
                      onClick={() => setFormData({ ...formData, next_week_gym_available: true })}
                      style={{
                        padding: '9px 12px',
                        borderRadius: '8px',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: formData.next_week_gym_available === true ? '#0F172A' : '#FFFFFF',
                        color: formData.next_week_gym_available === true ? '#FFFFFF' : '#475569',
                        border: formData.next_week_gym_available === true ? '1px solid #0F172A' : '1px solid #CBD5E1',
                        transition: 'all 0.15s ease'
                      }}
                    >
                      متاح وجاهز للتمرين
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormData({ ...formData, next_week_gym_available: false })}
                      style={{
                        padding: '9px 12px',
                        borderRadius: '8px',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: formData.next_week_gym_available === false ? '#0F172A' : '#FFFFFF',
                        color: formData.next_week_gym_available === false ? '#FFFFFF' : '#475569',
                        border: formData.next_week_gym_available === false ? '1px solid #0F172A' : '1px solid #CBD5E1',
                        transition: 'all 0.15s ease'
                      }}
                    >
                      غير متاح / بديل منزلي
                    </button>
                  </div>
                </div>

                {/* Realistic Days Next Week */}
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                    كم يوماً تستطيع الالتزام بالتمرين واقعياً الأسبوع القادم؟
                  </label>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    {[1, 2, 3, 4, 5, 6, 7].map(num => (
                      <button
                        key={num}
                        type="button"
                        onClick={() => setFormData({ ...formData, next_week_realistic_days: num })}
                        style={{
                          flex: 1,
                          height: '34px',
                          borderRadius: '8px',
                          fontWeight: 800,
                          fontSize: '12px',
                          fontFamily: 'JetBrains Mono',
                          border: formData.next_week_realistic_days === num ? '1px solid #0284C7' : '1px solid #CBD5E1',
                          background: formData.next_week_realistic_days === num ? '#0284C7' : '#FFFFFF',
                          color: formData.next_week_realistic_days === num ? '#FFFFFF' : '#475569',
                          cursor: 'pointer',
                          transition: 'all 0.15s ease'
                        }}
                      >
                        {num}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Next Week Notes */}
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                    أي مناسبات، ضغوط عمل، أو ظروف خاصة بالأسبوع القادم تود إخبار الكوتش بها؟
                  </label>
                  <input
                    type="text"
                    value={formData.next_week_notes}
                    onChange={(e) => setFormData({ ...formData, next_week_notes: e.target.value })}
                    placeholder="مثال: عندي امتحانات يومين، أو عزومة عائلية في الويك إند..."
                    style={{
                      width: '100%',
                      height: '38px',
                      borderRadius: '8px',
                      border: '1px solid #CBD5E1',
                      padding: '0 12px',
                      fontSize: '12px',
                      color: '#0F172A',
                      outline: 'none',
                      background: '#FFFFFF',
                      boxSizing: 'border-box',
                      fontFamily: 'Cairo, sans-serif'
                    }}
                  />
                </div>
              </div>

              {/* Seasonal Fasting Transition Confirmation */}
              {upcomingFasting && (
                <div style={{ background: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: '8px', padding: '12px 14px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                    <Clock size={16} color="#B45309" />
                    <strong style={{ fontSize: '12.5px', color: '#0F172A' }}>
                      تنسيق مواعيد الصيام: {upcomingFasting.name} ({upcomingFasting.statusText})
                    </strong>
                  </div>
                  <span style={{ fontSize: '11px', color: '#64748B', display: 'block', marginBottom: '10px' }}>
                    {upcomingFasting.description} هل تود بدء تكييف برنامجك الغذائي والتدريبي للأسبوع القادم مع الصيام؟
                  </span>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                    <button
                      type="button"
                      onClick={() => setFormData({ ...formData, fasting_transition: 'ACTIVE' })}
                      style={{
                        padding: '8px 10px',
                        borderRadius: '6px',
                        fontSize: '11.5px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        background: formData.fasting_transition === 'ACTIVE' ? '#0F172A' : '#FFFFFF',
                        color: formData.fasting_transition === 'ACTIVE' ? '#FFFFFF' : '#475569',
                        border: formData.fasting_transition === 'ACTIVE' ? '1px solid #0F172A' : '1px solid #CBD5E1'
                      }}
                    >
                      نعم، تكييف خطة الصيام
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormData({ ...formData, fasting_transition: 'MAINTAIN_BASELINE' })}
                      style={{
                        padding: '8px 10px',
                        borderRadius: '6px',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: formData.fasting_transition === 'MAINTAIN_BASELINE' ? '#0F172A' : '#FFFFFF',
                        color: formData.fasting_transition === 'MAINTAIN_BASELINE' ? '#FFFFFF' : '#475569',
                        border: formData.fasting_transition === 'MAINTAIN_BASELINE' ? '1px solid #0F172A' : '1px solid #CBD5E1'
                      }}
                    >
                      لا، الاستمرار في خطتي الحالية
                    </button>
                  </div>
                </div>
              )}

                </div>
              )}
            </div>

            {/* Direct Submit Button */}
            <button 
              type="button"
              onClick={handleSubmit}
              disabled={isSubmitting || loadingStored}
              style={{
                width: '100%',
                height: '44px',
                background: '#16A34A',
                color: '#FFFFFF',
                borderRadius: '10px',
                fontSize: '14px',
                fontWeight: 800,
                border: 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                cursor: isSubmitting ? 'not-allowed' : 'pointer',
                boxShadow: '0 2px 8px rgba(22, 163, 74, 0.25)',
                transition: 'background 0.15s ease'
              }}
            >
              {isSubmitting ? <Loader2 size={18} className="animate-spin" /> : 'إرسال التقييم للكوتش'}
            </button>

          </div>
        ) : (
          /* STEP 4: Success */
          <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '32px 20px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '14px', boxShadow: '0 4px 20px rgba(15, 23, 42, 0.05)' }}>
            <div style={{ width: '56px', height: '56px', borderRadius: '50%', background: '#ECFDF5', border: '1px solid #A7F3D0', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#16A34A' }}>
              <CheckCircle2 size={32} />
            </div>
            
            <div>
              <h2 style={{ margin: '0 0 6px 0', fontSize: '18px', fontWeight: 800, color: '#0F172A' }}>تم إرسال التقييم الأسبوعي بنجاح</h2>
              <p style={{ margin: 0, fontSize: '12px', color: '#64748B', maxWidth: '420px', lineHeight: 1.6 }}>
                تم استلام قياساتك ومؤشراتك الحيوية وصور التطور بنجاح. يقوم الكوتش بمراجعة أدائك لتحديث الخطة وتوجيهات الأسبوع القادم.
              </p>
            </div>

            {/* P0-A4: repeat the urgent chest-pain/syncope warning on the
            success screen when those symptoms were reported, using the same
            wording as the pre-submit banner. */}
            {(formData.exertional_chest_pain || formData.syncope) && (
              <div style={{ width: '100%', maxWidth: '400px', background: '#FFFFFF', border: '1.5px solid #E11D48', borderRadius: '8px', padding: '10px', fontSize: '11px', color: '#9F1239', lineHeight: 1.5, fontWeight: 700, textAlign: 'right' }}>
                تحذير أمان سريري عاجل: توقف فوراً عن ممارسة أي تمرين أو مجهود بدني، واستشر الطبيب المختص أو اتصل بالإسعاف (123 / 997 / 911) عند وجود ألم ممتد للذراع أو الفك أو ضيق تنفس حاد. سيتم تعليق التمارين تلقائياً لحمايتك.
              </div>
            )}

            {/* Quick Metrics Summary Box */}
            <div style={{ width: '100%', maxWidth: '400px', background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '12px 16px', textAlign: 'right', fontSize: '12px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#64748B' }}>الوزن المسجل:</span>
                <strong style={{ color: '#0F172A', fontFamily: 'JetBrains Mono, Cairo' }}>{formData.weight_kg} كجم</strong>
              </div>
              {formData.waist_circumference_cm && (
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#64748B' }}>محيط الخصر:</span>
                  <strong style={{ color: '#0F172A', fontFamily: 'JetBrains Mono, Cairo' }}>{formData.waist_circumference_cm} سم</strong>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#64748B' }}>نسبة الالتزام بالدايت:</span>
                <strong style={{ color: '#16A34A' }}>{formData.nutrition_adherence_percent === null ? 'غير محدد' : `${formData.nutrition_adherence_percent}%`}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#64748B' }}>جلسات التمرين المنجزة:</span>
                <strong style={{ color: '#0F172A' }}>{formData.workouts_completed} أيام</strong>
              </div>
            </div>

            {/* P1-B11: what the answers flagged. The old success screen
                was generic, so a client who reported level-10 joint pain
                saw the same "all received" message as everyone else. This
                block mirrors the answers back (pain area + level, level
                8+ emphasized, travel/gym notes) and states what happens
                next: the coach reviews before anything changes. */}
            <div style={{ width: '100%', maxWidth: '400px', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '8px', padding: '12px 16px', textAlign: 'right', fontSize: '12px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <strong style={{ color: '#92400E' }}>ما تم رصده من إجاباتك:</strong>
              {formData.has_joint_pain && formData.pain_area ? (
                <div style={{ color: Number(formData.pain_level) >= 8 ? '#B91C1C' : '#0F172A', fontWeight: Number(formData.pain_level) >= 8 ? 800 : 400 }}>
                  ألم مفصلي: {PAIN_AREAS.find((a) => a.id === formData.pain_area)?.label || formData.pain_area}{formData.pain_level != null ? ` — شدة ${formData.pain_level}/10` : ' — الشدة غير محددة'}
                  {Number(formData.pain_level) >= 8 ? ' (شدة مرتفعة — سيُراجعها الكوتش أولاً قبل أي تمرين)' : ''}
                </div>
              ) : formData.has_joint_pain === false ? (
                <div style={{ color: '#0F172A' }}>لا يوجد ألم مفصلي مبلغ عنه.</div>
              ) : (
                <div style={{ color: '#64748B' }}>سؤال ألم المفاصل لم تتم الإجابة عليه بعد.</div>
              )}
              {formData.next_week_travel && (
                <div style={{ color: '#0F172A' }}>سفر الأسبوع القادم: مبلغ عنه — ستُراجع الخطة وفقاً لذلك.</div>
              )}
              {formData.next_week_gym_available === false && (
                <div style={{ color: '#0F172A' }}>الجيم غير متاح الأسبوع القادم: مبلغ عنه — ستُراجع الخطة وفقاً لذلك.</div>
              )}
              {formData.next_week_realistic_days != null && (
                <div style={{ color: '#0F172A' }}>الأيام الواقعية المتاحة الأسبوع القادم: {formData.next_week_realistic_days} أيام.</div>
              )}
              <div style={{ color: '#64748B' }}>الكوتش بيراجع إجاباتك قبل اعتماد أي تغيير على خطتك.</div>
            </div>

            {/* Actions Grid */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%', maxWidth: '400px', marginTop: '6px' }}>
              <a 
                href={`https://wa.me/${coachWhatsApp}?text=${encodeURIComponent(`كابتن، قمت بإرسال تقييم المتابعة الأسبوعية.\nالوزن الحالي: ${formData.weight_kg} كجم\nالالتزام بالدايت: ${formData.nutrition_adherence_percent === null ? 'غير محدد' : `${formData.nutrition_adherence_percent}%`}\nجلسات التمرين: ${formData.workouts_completed ?? 'غير محدد'} أيام`)}`}
                target="_blank"
                rel="noreferrer"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  background: '#16A34A',
                  color: '#FFFFFF',
                  height: '42px',
                  borderRadius: '8px',
                  fontWeight: 800,
                  fontSize: '13px',
                  textDecoration: 'none',
                  boxShadow: '0 3px 10px rgba(22, 163, 74, 0.25)'
                }}
              >
                <MessageCircle size={16} />
                <span>إشعار الكابتن عبر WhatsApp بتحديث الوزن</span>
              </a>

              <button 
                type="button" 
                onClick={() => navigate('/client/today')} 
                style={{
                  height: '40px',
                  borderRadius: '8px',
                  background: '#0F172A',
                  color: '#FFFFFF',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  border: 'none',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
              >
                العودة إلى تطبيقي اليومي
              </button>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}

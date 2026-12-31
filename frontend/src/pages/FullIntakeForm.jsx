import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Check, ChevronLeft, ChevronRight, Ruler, Lock, Camera, CheckCircle2, HeartPulse, Utensils, Dumbbell, RotateCw, Scale, ShieldAlert, MessageCircle, Upload, Trash2 } from 'lucide-react';
import { API_BASE } from '../config/api';
import { getStoredCoachConfig } from '../utils/themeAndCoachConfig';
import { prepareAttachment, dataUrlBytes, ATTACHMENTS_TOTAL_MAX_BYTES } from '../utils/imageOptimizer';
import { clearIntakeDrafts } from './ClientInteractiveApp/utils/clientSession.js';
import { formatWhatsAppPhone } from '../utils/whatsappRemindersEngine';
import CurvedSelect from '../components/common/CurvedSelect';
import { HEALTH_DATA_CONSENT_TEXT_AR, hasHealthDataConsent, buildHealthDataConsent } from '../config/healthDataConsent';
import { MEDICAL_CONDITION_OPTIONS, LEGACY_CONDITION_LABELS, DIETARY_PREFERENCE_OPTIONS, bodyRangeError } from './FullIntakeForm.constants.js';
import { INTAKE_FORM_VERSION, isPreNoPreselectDraft, unwrapIntakeAnswers, intakeScopeWarnings } from '../utils/intakeDraft.js';
import { EMPTY_MASTER_INTAKE, stripLegacyTemplateDefaults } from './FullIntakeForm.template.js';
import { resolveIntakeIdentity } from '../utils/intakeIdentity.js';
import { cleanDecimal as cleanArabicNumStr } from './ClientInteractiveApp/utils/numberInput.js';

// B26-A (P3): the form opens on EMPTY_MASTER_INTAKE — see FullIntakeForm.template.js.
// The old template pre-filled answers the client never chose; it is gone, not moved.

const STEPS = [
  { id: 1, title: 'القياسات والأهداف', sub: 'البيانات الفسيولوجية والمحيطات', icon: Scale },
  { id: 2, title: 'السجل الطبي والإصابات', sub: 'الحالات الصحية والمفاصل', icon: HeartPulse },
  { id: 3, title: 'التغذية والمطبخ', sub: 'الحساسيات ونمط الوجبات', icon: Utensils },
  { id: 4, title: 'التدريب والصور', sub: 'بيئة الجيم ورفع الملفات', icon: Dumbbell }
];

/** Safe deep merge utility to ensure no nested objects or arrays are undefined */
function deepMerge(target, source) {
  if (!source || typeof source !== 'object') return target;
  const result = { ...target };
  for (const key in source) {
    if (source[key] !== null && typeof source[key] === 'object' && !Array.isArray(source[key])) {
      result[key] = deepMerge(target[key] || {}, source[key]);
    } else if (source[key] !== undefined) {
      result[key] = source[key];
    }
  }
  return result;
}

// Old drafts from the pre-filled form get their template values cleared, level by level.
const prepareDraftLayer = (layer) => (isPreNoPreselectDraft(layer)
  ? stripLegacyTemplateDefaults(deepMerge(EMPTY_MASTER_INTAKE, layer))
  : layer);

function restoreDraft(stored) {
  const { form_version: _version, ...answers } = unwrapIntakeAnswers(stored, prepareDraftLayer);
  return deepMerge(EMPTY_MASTER_INTAKE, answers);
}

// What the server handed back when this link's draft was started: the draft's token, and the code of
// the account it belongs to (it may differ from the link's).
const draftProofKey = (code, phone) => `z_intake_draft_${code}_${phone}`;

function readDraftProof(code, phone) {
  try {
    return JSON.parse(localStorage.getItem(draftProofKey(code, phone))) || {};
  } catch {
    return {};
  }
}

function keepDraftProof(code, phone, saved) {
  if (!saved?.draft_token) return;
  try {
    localStorage.setItem(draftProofKey(code, phone), JSON.stringify({ client_code: saved.client_code, draft_token: saved.draft_token }));
  } catch {
    // Without storage the next save is simply treated as a new visitor.
  }
}

// The device copy, and when it last changed without reaching the server ({ editedAt }). Both keys
// start with z_intake_, so a submit and a sign-out wipe them.
const localDraftKey = (code, phone) => `z_intake_${code}_${phone}`;
const unsavedKey = (code, phone) => `z_intake_sync_${code}_${phone}`;

/** The device copy when its unsaved edits are newer than the server's draft, else null. */
function newerLocalDraft(code, phone, serverSavedAt) {
  try {
    const { editedAt } = JSON.parse(localStorage.getItem(unsavedKey(code, phone))) || {};
    if (!editedAt || editedAt <= (Date.parse(serverSavedAt) || 0)) return null;
    return JSON.parse(localStorage.getItem(localDraftKey(code, phone)));
  } catch {
    return null;
  }
}

// The lock screen's wording for each server status.
const SUBMITTED_STATUS_AR = {
  PENDING_COACH_REVIEW: 'قيد مراجعة الكوتش',
  PAYMENT_CONFIRMED: 'تم تأكيد الدفع — جاري تجهيز خطتك',
  DRAFT_GENERATED: 'خطتك قيد الإعداد والمراجعة',
  APPROVED: 'تم اعتماد خطتك',
};

/** The inline message under the field that stopped the submit. */
function FieldError({ name, error }) {
  if (error?.field !== name) return null;
  return (
    <div role="alert" style={{ marginTop: '6px', fontSize: '11.5px', fontWeight: 800, color: '#DC2626', lineHeight: 1.6 }}>
      {error.message}
    </div>
  );
}

/** Every attached file of the form, as data URLs. */
const attachedUrls = (media) => Object.values(media || {}).flat().filter(Boolean);

function attachmentLabel(url, index) {
  const kind = String(url).startsWith('data:application/pdf') ? 'PDF' : String(url).startsWith('data:image/') ? 'صورة' : 'ملف';
  const bytes = dataUrlBytes(url);
  const size = !bytes ? '' : bytes >= 1024 * 1024 ? ` - ${(bytes / 1024 / 1024).toFixed(1)} MB` : ` - ${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${index + 1}. ${kind}${size}`;
}

function AttachError({ message }) {
  if (!message) return null;
  return <div role="alert" style={{ marginTop: '6px', fontSize: '11.5px', fontWeight: 800, color: '#DC2626', lineHeight: 1.6 }}>{message}</div>;
}

const loginButtonStyle = { background: '#0F172A', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '6px 14px', fontSize: '12px', fontWeight: 800, cursor: 'pointer' };

function ScopeWarnings({ warnings }) {
  if (warnings.length === 0) return null;
  return (
    <div role="alert" data-testid="scope-warnings" style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', borderRadius: '10px', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
      {warnings.map((w) => (
        <span key={w.code} style={{ fontSize: '12px', fontWeight: 800, color: '#991B1B', lineHeight: 1.7 }}>{w.message}</span>
      ))}
    </div>
  );
}

// The general level each training-age answer implies (older consumers read experience_level).
const TRAINING_AGE_LEVEL = {
  never: 'beginner', under_6_months: 'beginner', '6_12_months': 'beginner',
  '1_2_years': 'intermediate', '2_4_years': 'intermediate', over_4_years: 'advanced',
};

// Pre-launch item 5: the public form must never be filled from, or bound
// to, a staff identity. With a coach session active and no client code
// given, stored browser keys used to hand the form the coach code/phone.
// This reads the active staff identity (if any) so the form can refuse
// to adopt it; a real client's stored identity is untouched.
function readStaffIdentity() {
  try {
    for (const key of ['z_coach_user', 'user']) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && (parsed.role === 'ADMIN' || parsed.role === 'COACH')) {
        return {
          code: String(parsed.client_code || '').trim(),
          phoneDigits: String(parsed.phone_number || '').replace(/\D/g, ''),
        };
      }
    }
  } catch {}
  return null;
}

export default function FullIntakeForm() {
  const navigate = useNavigate();
  const location = useLocation();
  const coachConfig = useMemo(() => getStoredCoachConfig() || {}, []);

  const [currentStep, setCurrentStep] = useState(1);
  const [formData, setFormData] = useState(EMPTY_MASTER_INTAKE);
  const [loadingDraft, setLoadingDraft] = useState(true);
  // B26-A (P3): a restored draft is labelled as one. null = no draft was
  // restored (first-time client, blank form); otherwise { source, savedAt }.
  const [draftRestored, setDraftRestored] = useState(null);
  const [saveStatus, setSaveStatus] = useState('');
  // Why the last save failed: the server's reason, or empty for a network failure.
  const [saveError, setSaveError] = useState({ message: '', login: false });
  // The server asks for this account's session before showing or changing its form.
  const [loginRequired, setLoginRequired] = useState(false);
  const [submitNeedsLogin, setSubmitNeedsLogin] = useState(false);
  const [attachError, setAttachError] = useState({ where: '', message: '' });
  const maxStepRef = useRef(1);
  const submittedRef = useRef(false);
  // The draft text the server is known to hold, and the server clock minus the device clock.
  const syncedDraftRef = useRef('');
  const clockOffsetRef = useRef(0);
  const [submitting, setSubmitting] = useState(false);
  const [submittedSuccess, setSubmittedSuccess] = useState(null);
  const [_renderError, _setRenderError] = useState(null);
  // The one validation problem on screen: { field, message } or null.
  const [fieldError, setFieldError] = useState(null);
  const [submitError, setSubmitError] = useState('');
  // The client identity this form is bound to ('' = blank public form).
  const [identity, setIdentity] = useState({ code: '', phone: '' });

  // Round 2, item 5: identity comes from the URL only
  // (?code=...&phone=...). No code in the link = a clean blank form:
  // never a previous client's (or the coach's) stored identity, and
  // never their saved draft. The draft below is fetched only for the
  // exact code+phone pair the link carries.
  useEffect(() => {
    try {
      let { code: clientCode, phone: clientPhone } = resolveIntakeIdentity(location.search);

      // Never adopt a staff identity even if a link carries it.
      const staff = readStaffIdentity();
      if (staff && clientCode) {
        const phoneDigits = String(clientPhone).replace(/\D/g, '');
        const codeIsStaff = Boolean(staff.code) && clientCode === staff.code;
        const phoneIsStaff = staff.phoneDigits.length >= 8 && phoneDigits.endsWith(staff.phoneDigits.slice(-8));
        if (codeIsStaff || phoneIsStaff) {
          clientCode = '';
          clientPhone = '';
        }
      }

      setIdentity({ code: clientCode, phone: clientPhone });

      if (!clientCode || !clientPhone) {
        setLoadingDraft(false);
        return;
      }

      fetchInitialData(clientCode, clientPhone);
    } catch (err) {
      console.error('Initialization error:', err);
      setLoadingDraft(false);
    }
  }, [location.search]);

  const fetchInitialData = async (code, phone) => {
    try {
      setLoadingDraft(true);
      const held = readDraftProof(code, phone);
      const res = await fetch(
        `${API_BASE}/api/v1/intake/client-draft?client_code=${encodeURIComponent(held.client_code || code)}&phone_number=${encodeURIComponent(phone)}`,
        held.draft_token ? { headers: { 'X-Intake-Draft-Token': held.draft_token } } : undefined
      );
      const data = await res.json();

      if (data?.login_required) {
        setLoginRequired(true);
        return;
      }

      if (data && data.submission) {
        if (data.isSubmitted) {
          submittedRef.current = true;
          clearIntakeDrafts();
          setSubmittedSuccess(data.submission);
          return;
        }
        if (data.submission.answers) {
          // B26-A (P3): the banner marks a restored draft as a draft. It
          // shows only when the restored answers actually contain something
          // the client typed — an empty (auto-saved blank) draft restores a
          // blank form and needs no label.
          const serverDraft = restoreDraft(data.submission.answers);
          const savedAt = data.submission.updatedAt || data.submission.updated_at || null;
          syncedDraftRef.current = JSON.stringify({ ...serverDraft, form_version: INTAKE_FORM_VERSION });
          // Edits made after the last successful save (a lost session, no network) are not overwritten.
          const unsaved = newerLocalDraft(code, phone, savedAt);
          const merged = unsaved ? restoreDraft(unsaved) : serverDraft;
          setFormData(_prev => merged);
          // A saved draft opens on the furthest step it reached.
          if (data.submission.status === 'IN_PROGRESS' && hasHealthDataConsent(merged)) {
            const reached = Math.min(4, Math.max(1, Math.round(Number(data.submission.progress_percent || 0) / 25)));
            maxStepRef.current = reached;
            setCurrentStep(reached);
          }
          if (JSON.stringify(merged) !== JSON.stringify(EMPTY_MASTER_INTAKE)) {
            if (unsaved) setDraftRestored({ source: 'local', savedAt: null });
            else setDraftRestored({ source: 'server', reopened: Boolean(data.reopened), savedAt });
          }
        }
      } else {
        // Try local storage draft fallback
        const localDraft = localStorage.getItem(localDraftKey(code, phone));
        if (localDraft) {
          try {
            const parsed = JSON.parse(localDraft);
            const merged = restoreDraft(parsed);
            setFormData(_prev => merged);
            if (JSON.stringify(merged) !== JSON.stringify(EMPTY_MASTER_INTAKE)) {
              setDraftRestored({ source: 'local', savedAt: null });
            }
          } catch {}
        }
      }
    } catch (e) {
      console.error('Failed to fetch intake draft:', e);
    } finally {
      setLoadingDraft(false);
    }
  };

  const consentGiven = hasHealthDataConsent(formData);

  // Auto-Save Effect (the server draft starts only after the health-data consent)
  useEffect(() => {
    if (loadingDraft || submittedSuccess || loginRequired) return;

    // The device copy is written at once, so leaving the page right after an edit does not lose it.
    const draftText = JSON.stringify({ ...formData, form_version: INTAKE_FORM_VERSION });
    if (consentGiven && identity.code && identity.phone) {
      try {
        const key = localDraftKey(identity.code, identity.phone);
        const changed = localStorage.getItem(key) !== draftText;
        localStorage.setItem(key, draftText);
        if (draftText === syncedDraftRef.current) localStorage.removeItem(unsavedKey(identity.code, identity.phone));
        else if (changed) localStorage.setItem(unsavedKey(identity.code, identity.phone), JSON.stringify({ editedAt: Date.now() + clockOffsetRef.current }));
      } catch {
        // Full storage (large photos) must not stop the server save; an older copy is not preferred.
        localStorage.removeItem(unsavedKey(identity.code, identity.phone));
      }
    }

    setSaveStatus('saving');
    const timer = setTimeout(async () => {
      // Round 2, item 5: auto-save keys off the URL identity only. A
      // blank public form saves no draft at all, so it can never write
      // into (or later resurrect) a previous client's draft.
      const code = identity.code;
      const phone = identity.phone;
      if (!code || !phone) { setSaveStatus(''); return; }

      const draft = { ...formData, form_version: INTAKE_FORM_VERSION };
      // Nothing is stored, on the device or the server, before the consent.
      if (consentGiven) {
        maxStepRef.current = Math.max(maxStepRef.current, currentStep);
        try {
          const res = await fetch(`${API_BASE}/api/v1/intake/save-draft`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              client_code: code,
              ...readDraftProof(code, phone),
              phone_number: phone,
              answers: draft,
              progress_percent: Math.round((maxStepRef.current / 4) * 100)
            })
          });
          const body = await res.json().catch(() => null);
          if (submittedRef.current) return;
          const serverNow = Date.parse(res.headers?.get?.('date') || '');
          if (serverNow) clockOffsetRef.current = serverNow - Date.now();
          if (res.ok) {
            keepDraftProof(code, phone, body);
            syncedDraftRef.current = draftText;
            if (localStorage.getItem(localDraftKey(code, phone)) === draftText) localStorage.removeItem(unsavedKey(code, phone));
          }
          else setSaveError({ message: body?.error || 'الخادم لم يقبل الحفظ.', login: body?.code === 'LOGIN_REQUIRED' });
          setSaveStatus(res.ok ? 'saved' : 'error');
        } catch {
          setSaveError({ message: '', login: false });
          setSaveStatus('error');
        }
      } else {
        localStorage.removeItem(localDraftKey(code, phone));
        localStorage.removeItem(unsavedKey(code, phone));
        setSaveStatus('');
      }
    }, 1200);

    return () => clearTimeout(timer);
  }, [formData, currentStep, loadingDraft, submittedSuccess, loginRequired, consentGiven, identity]);

  // Any edit clears the message; the next submit checks again.
  useEffect(() => { setFieldError(null); setSubmitError(''); }, [formData]);

  // Outline the offending field, bring it on screen and focus it (its step is already open).
  useEffect(() => {
    if (!fieldError) return undefined;
    const el = document.querySelector(`[data-field="${fieldError.field}"]`);
    if (!el) return undefined;
    el.style.outline = '2px solid #DC2626';
    el.style.outlineOffset = '4px';
    el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    (el.querySelector('input:not([type="file"]), select, button, [tabindex]') || el).focus?.({ preventScroll: true });
    return () => { el.style.outline = ''; el.style.outlineOffset = ''; };
  }, [fieldError, currentStep]);

  const failField = (step, field, message) => {
    setCurrentStep(step);
    setFieldError({ field, message });
  };

  const toggleHealthDataConsent = () => {
    setFormData(prev => ({
      ...prev,
      health_data_consent: hasHealthDataConsent(prev)
        ? { accepted: false, version: '', accepted_at: '' }
        : buildHealthDataConsent()
    }));
  };

  const goToStep = (step) => {
    if (step > 1 && !consentGiven) {
      failField(1, 'health_data_consent', 'وافق على معالجة البيانات الصحية الأول علشان تنتقل للخطوة التالية.');
      return;
    }
    const outOfRange = step > 1 ? bodyRangeError(formData) : null;
    if (outOfRange) {
      failField(1, outOfRange.field, outOfRange.message);
      return;
    }
    setCurrentStep(step);
  };

  // Signing in brings the client back to this same link.
  const goToLogin = () => navigate('/intake', { state: { from: location, hasPassword: true } });

  const updateNested = (parent, field, val) => {
    setFormData(prev => ({
      ...prev,
      [parent]: {
        ...(prev[parent] || {}),
        [field]: val
      }
    }));
  };

  const toggleArrayItem = (arrayField, item) => {
    setFormData(prev => {
      const current = Array.isArray(prev[arrayField]) ? prev[arrayField] : [];
      if (current.includes(item)) {
        return { ...prev, [arrayField]: current.filter(x => x !== item) };
      } else {
        return { ...prev, [arrayField]: [...current, item] };
      }
    });
  };

  /** Reads the chosen files and keeps the ones that pass; the reason for the others is shown in place. */
  const acceptFiles = async (where, files, options, keptBytes) => {
    const urls = [];
    let message = '';
    let total = keptBytes;
    for (const file of files) {
      try {
        const { url, error } = await prepareAttachment(file, options);
        if (error) message = error;
        else if (total + dataUrlBytes(url) > ATTACHMENTS_TOTAL_MAX_BYTES) message = 'مجموع المرفقات أكبر من 30 ميجابايت. احذف ملف أو اختر ملفات أصغر.';
        else if (url) { urls.push(url); total += dataUrlBytes(url); }
      } catch (err) {
        console.warn('Error reading attachment:', err);
        message = `تعذر قراءة الملف "${file.name}".`;
      }
    }
    setAttachError({ where, message });
    return urls;
  };

  const bytesOf = (urls) => urls.reduce((sum, url) => sum + dataUrlBytes(url), 0);

  const handleLabReportsUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    const urls = await acceptFiles('medical_reports_urls', files, { maxWidth: 1800, maxHeight: 1800, quality: 0.84 }, bytesOf(attachedUrls(formData.media_uploads)));
    if (urls.length === 0) return;
    setFormData(prev => ({
      ...prev,
      media_uploads: {
        ...(prev.media_uploads || {}),
        medical_reports_urls: [...(prev.media_uploads?.medical_reports_urls || []), ...urls]
      }
    }));
  };

  const handleRemoveReport = (index) => {
    setAttachError({ where: '', message: '' });
    setFormData(prev => ({
      ...prev,
      media_uploads: {
        ...(prev.media_uploads || {}),
        medical_reports_urls: (prev.media_uploads?.medical_reports_urls || []).filter((_, i) => i !== index)
      }
    }));
  };

  const handleSingleMediaUpload = async (field, e) => {
    const file = e.target?.files?.[0];
    if (!file) return;
    e.target.value = '';
    const others = { ...(formData.media_uploads || {}), [field]: '' };
    const [url] = await acceptFiles(field, [file], { allowPdf: field === 'inbody_report_url', maxWidth: 1600, maxHeight: 1600, quality: 0.85 }, bytesOf(attachedUrls(others)));
    if (!url) return;
    setFormData(prev => ({
      ...prev,
      media_uploads: {
        ...(prev.media_uploads || {}),
        [field]: url
      }
    }));
  };

  const handleRemoveMedia = (field) => {
    setAttachError({ where: '', message: '' });
    setFormData(prev => ({
      ...prev,
      media_uploads: {
        ...(prev.media_uploads || {}),
        [field]: ''
      }
    }));
  };

  // Women's cases in one question. B23-21: pregnancy and breastfeeding are
  // out of scope as offered choices, so the pills are gone — only recent
  // birth and PCOS stay. 'none' clears them. answered marks the question as done.
  const toggleFemaleCase = (caseKey) => {
    setFormData(prev => {
      const med = prev.medical_conditions || {};
      const cases = { is_pcos: false, is_postpartum: false, ...(med.female_cases || {}) };
      if (caseKey === 'none') {
        return { ...prev, female_pregnancy: null, medical_conditions: { ...med, female_cases: { is_pcos: false, is_postpartum: false, answered: true } } };
      }
      return { ...prev, medical_conditions: { ...med, female_cases: { ...cases, [caseKey]: !cases[caseKey], answered: true } } };
    });
  };

  const toggleCondition = (conditionKey) => {
    setFormData(prev => {
      const med = prev.medical_conditions || {};
      const selected = Array.isArray(med.selected) ? med.selected : [];
      const isSelected = selected.includes(conditionKey);
      const newSelected = isSelected ? selected.filter(k => k !== conditionKey) : [...selected.filter(k => k !== 'none'), conditionKey];
      return {
        ...prev,
        medical_conditions: {
          ...med,
          selected: newSelected,
          has_conditions: newSelected.length > 0
        }
      };
    });
  };

  const toggleInjuryArea = (areaKey) => {
    setFormData(prev => {
      const inj = prev.injuries_map || {};
      const selected = Array.isArray(inj.selected_areas) ? inj.selected_areas : [];
      const isSelected = selected.includes(areaKey);
      const newSelected = isSelected ? selected.filter(k => k !== areaKey) : [...selected.filter(k => k !== 'none'), areaKey];
      return {
        ...prev,
        injuries_map: {
          ...inj,
          selected_areas: newSelected,
          has_injuries: newSelected.length > 0
        }
      };
    });
  };

  const handleSubmit = async () => {
    if (!consentGiven) {
      failField(1, 'health_data_consent', 'يجب الموافقة على معالجة البيانات الصحية في بداية الاستمارة قبل الإرسال.');
      return;
    }
    const missingBody = ['age', 'height_cm', 'weight_kg'].find((key) => !formData[key]);
    if (missingBody) {
      failField(1, missingBody, 'يرجى التأكد من ملء الطول، الوزن، والسن في الخطوة الأولى.');
      return;
    }
    const outOfRange = bodyRangeError(formData);
    if (outOfRange) {
      failField(1, outOfRange.field, outOfRange.message);
      return;
    }
    if (formData.gender === 'female' && formData.medical_conditions?.female_cases?.answered !== true) {
      failField(2, 'female_cases', 'من فضلك جاوبي على سؤال الحالات الخاصة بالسيدات (ولادة حديثة، تكيس) في خطوة السجل الطبي.');
      return;
    }
    if (Number(formData.age) > 0 && Number(formData.age) < 18
      && !(formData.guardian?.consent === true && String(formData.guardian?.name || '').trim() && String(formData.guardian?.phone || '').trim())) {
      failField(1, 'guardian', 'المتدرب تحت 18 سنة: اكتب اسم ولي الأمر ورقم موبايله ووافق على الإقرار في الخطوة الأولى.');
      return;
    }
    if (!formData.training_logistics?.training_age) {
      failField(4, 'training_age', 'يرجى اختيار بقالك قد إيه بتتمرن حديد (في خطوة التدريب) علشان نحدد حجم التمرين المناسب ليك.');
      return;
    }
    // B26-A (P3): the form opens empty now, so the answers the old
    // template used to invent must be answered for real. Anything the
    // client never taps stays unanswered — never a silent default.
    if (!formData.gender) {
      failField(1, 'gender', 'يرجى اختيار النوع (ذكر / أنثى) في الخطوة الأولى.');
      return;
    }
    if (!formData.primary_goal) {
      failField(1, 'primary_goal', 'يرجى اختيار هدفك الأساسي في الخطوة الأولى.');
      return;
    }
    // Without these the engine would assume an answer (moderate movement, a full gym, active training).
    if (!formData.neat_level) {
      failField(1, 'neat_level', 'يرجى اختيار حركتك اليومية برا الجيم في الخطوة الأولى.');
      return;
    }
    if (!Array.isArray(formData.dangerous_symptoms) || formData.dangerous_symptoms.length === 0) {
      failField(2, 'dangerous_symptoms', 'يرجى الإجابة على سؤال الأعراض الخطيرة في خطوة السجل الطبي (اختر "لا يوجد" لو مفيش أي عرض).');
      return;
    }
    const med = formData.medical_conditions || {};
    if (med.has_conditions == null) {
      failField(2, 'medical_conditions', 'يرجى الإجابة على سؤال الحالات الطبية في خطوة السجل الطبي (نعم / لا).');
      return;
    }
    const medPicked = (med.selected || []).filter((k) => k && k !== 'none');
    if (med.has_conditions === false && medPicked.length > 0) {
      failField(2, 'medical_conditions', 'اخترت "لا يوجد حالات طبية" وفي نفس الوقت اخترت حالات من القائمة — راجع إجابتك في خطوة السجل الطبي.');
      return;
    }
    if (med.has_conditions === true && medPicked.length === 0 && !String(med.other_condition_text || '').trim()) {
      failField(2, 'medical_conditions', 'اخترت "يوجد حالات طبية" من غير ما تحدد أي حالة — اختر من القائمة أو اكتب الحالة في خانة "حالة أخرى".');
      return;
    }
    const inj = formData.injuries_map || {};
    if (inj.has_injuries == null) {
      failField(2, 'injuries', 'يرجى الإجابة على سؤال الإصابات في خطوة السجل الطبي (نعم / لا).');
      return;
    }
    const injPicked = (inj.selected_areas || []).filter((k) => k && k !== 'none');
    if (inj.has_injuries === false && injPicked.length > 0) {
      failField(2, 'injuries', 'اخترت "لا يوجد إصابات" وفي نفس الوقت اخترت مناطق إصابة — راجع إجابتك في خطوة السجل الطبي.');
      return;
    }
    if (inj.has_injuries === true && injPicked.length === 0) {
      failField(2, 'injuries', 'اخترت "يوجد إصابات" من غير ما تحدد أي منطقة — اختر منطقة الإصابة أو المناطق في خطوة السجل الطبي.');
      return;
    }
    // Batch 35 (Karim, 2026-11-22): religion defaults to the regular option
    // (OTHER = no religious fasting) and never blocks submission; an empty
    // value (e.g. a restored old draft) falls back to it silently.
    const effectiveFormData = formData.religion ? formData : { ...formData, religion: 'OTHER' };
    if (!formData.training_environment) {
      failField(4, 'training_environment', 'يرجى اختيار مكان التمرين والأدوات المتاحة في خطوة التدريب.');
      return;
    }
    if (!formData.training_logistics?.days_per_week) {
      failField(4, 'days_per_week', 'يرجى اختيار عدد أيام التدريب في الأسبوع في خطوة التدريب.');
      return;
    }
    if (!formData.recent_training) {
      failField(4, 'recent_training', 'يرجى اختيار آخر عهد لك بالتمرين المنتظم في خطوة التدريب.');
      return;
    }

    try {
      setSubmitting(true);
      setSubmitError('');
      setSubmitNeedsLogin(false);
      // Pre-launch item 5: submit binds only to the resolved client
      // identity. A blank public form sends no code/phone (the server
      // creates the new client); it never invents code '1' and never
      // borrows the coach identity from stored keys.
      const code = String(identity.code || '').replace(/^#+/, '').trim();
      const phone = identity.phone || '';

      const res = await fetch(`${API_BASE}/api/v1/intake/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_code: code,
          ...readDraftProof(code, phone),
          phone_number: phone,
          answers: effectiveFormData.gender === 'female' ? effectiveFormData : {
            ...effectiveFormData,
            female_pregnancy: null,
            medical_conditions: { ...(effectiveFormData.medical_conditions || {}), female_cases: { is_pcos: false, is_postpartum: false } }
          }
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // A rejected body measurement is shown on its own field.
        if (['age', 'height_cm', 'weight_kg', 'waist_cm'].includes(data.field)) {
          failField(1, data.field, data.error);
          return;
        }
        if (data.code === 'LOGIN_REQUIRED') setSubmitNeedsLogin(true);
        setSubmitError(data.error || 'حدث خطأ أثناء إرسال الاستمارة.');
        return;
      }

      submittedRef.current = true;
      clearIntakeDrafts();

      setSubmittedSuccess(data.submission || { status: 'PENDING_COACH_REVIEW' });
    } catch (e) {
      console.error('Intake submit failed:', e);
      setSubmitError('تعذر الاتصال بالخادم. راجع اتصالك بالإنترنت وحاول مرة أخرى.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loadingDraft) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '100vh', background: '#F8FAFC' }} dir="rtl">
        <div style={{ textAlign: 'center', padding: '30px' }}>
          <RotateCw size={36} className="animate-spin" style={{ margin: '0 auto 14px auto', color: '#0F172A' }} />
          <h5 style={{ fontWeight: 800, color: '#0F172A', fontSize: '15px' }}>جاري استرجاع مسودة استمارتك بأمان...</h5>
        </div>
      </div>
    );
  }

  if (loginRequired) {
    return (
      <div dir="rtl" style={{ minHeight: '100vh', background: '#F8FAFC', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px 16px', fontFamily: 'Cairo, Tajawal, sans-serif' }}>
        <div style={{ maxWidth: '440px', width: '100%', borderRadius: '16px', border: '1px solid #E2E8F0', background: '#FFFFFF', padding: '28px 22px', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 900, color: '#0F172A' }}>سجّل الدخول لفتح استمارتك</h3>
          <p style={{ margin: 0, fontSize: '13px', lineHeight: 1.7, color: '#64748B' }}>الاستمارة فيها بيانات صحية، ومش بتظهر إلا بعد دخولك بحسابك.</p>
          <button type="button" onClick={goToLogin} style={{ ...loginButtonStyle, padding: '12px', fontSize: '13px' }}>تسجيل الدخول</button>
        </div>
      </div>
    );
  }

  // Submitted Success / Locked View
  if (submittedSuccess) {
    // Right after sending there is no row yet: the time is now. A row still waiting for review was last
    // written by that submit; later statuses changed it again, so the line is labelled as an update.
    const sentAt = submittedSuccess.updatedAt || Date.now();
    const timeLabel = !submittedSuccess.updatedAt || submittedSuccess.status === 'PENDING_COACH_REVIEW' ? 'توقيت الإرسال:' : 'آخر تحديث للملف:';
    return (
      <div dir="rtl" style={{ minHeight: '100vh', background: '#F8FAFC', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px 16px', fontFamily: 'Cairo, Tajawal, sans-serif' }}>
        <div style={{ maxWidth: '560px', width: '100%', borderRadius: '16px', border: '1px solid #E2E8F0', background: '#FFFFFF', padding: '32px 24px', boxShadow: '0 8px 30px rgba(15, 23, 42, 0.06)', textAlign: 'center' }}>
          <div style={{ width: '64px', height: '64px', borderRadius: '50%', background: '#ECFDF5', color: '#059669', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px auto', border: '1px solid #A7F3D0' }}>
            <CheckCircle2 size={36} />
          </div>

          <span style={{ display: 'inline-block', background: '#F1F5F9', color: '#0F172A', border: '1px solid #CBD5E1', padding: '3px 12px', borderRadius: '6px', fontSize: '11px', fontWeight: 800, marginBottom: '12px' }}>
            كود المشترك: {submittedSuccess.client_code || identity.code ? `#${String(submittedSuccess.client_code || identity.code).replace(/^#+/, '')}` : 'غير محدد'}
          </span>

          <h3 style={{ fontWeight: 900, color: '#0F172A', fontSize: '20px', margin: '0 0 10px 0' }}>
            تم استلام استمارتك الصحية والرياضية بنجاح!
          </h3>

          <p style={{ fontSize: '13px', lineHeight: '1.7', color: '#64748B', margin: '0 0 20px 0' }}>
            يقوم كابتن {coachConfig?.coachName || 'كريم زكريا'} حالياً بمراجعة قياساتك، مصفوفة إصاباتك، وتفضيلات المطبخ لإعداد خطتك المخصصة بالجرام وميزوسايكل التمارين.
          </p>

          <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '10px', padding: '12px 16px', fontSize: '12.5px', textAlign: 'right', marginBottom: '20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
              <span style={{ color: '#64748B' }}>حالة الملف:</span>
              <strong style={{ color: '#16A34A', fontWeight: 800 }}>{SUBMITTED_STATUS_AR[submittedSuccess.status] || 'قيد المراجعة والاعتماد'}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: '#64748B' }}>{timeLabel}</span>
              <strong style={{ color: '#0F172A', fontFamily: 'JetBrains Mono, Cairo' }}>{new Date(sentAt).toLocaleString('ar-EG', { day: 'numeric', month: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</strong>
            </div>
          </div>

          {!readStaffIdentity() && (
            <button type="button" onClick={() => navigate('/client/today')} style={{ ...loginButtonStyle, width: '100%', height: '46px', fontSize: '13.5px', marginBottom: '10px' }}>
              الدخول إلى تطبيقي
            </button>
          )}

          <a 
            href={`https://wa.me/${formatWhatsAppPhone(coachConfig?.whatsappNumber || coachConfig?.supportWhatsapp || '201001060503')}`} 
            target="_blank" 
            rel="noreferrer"
            style={{ 
              display: 'flex', 
              alignItems: 'center', 
              justifyContent: 'center', 
              gap: '8px', 
              background: '#16A34A', 
              color: '#FFFFFF', 
              height: '46px', 
              borderRadius: '8px', 
              fontWeight: 800, 
              fontSize: '13.5px', 
              textDecoration: 'none',
              boxShadow: '0 4px 12px rgba(22, 163, 74, 0.25)' 
            }}
          >
            <MessageCircle size={18} />
            <span>متابعة حالة الخطة مع الكوتش عبر WhatsApp</span>
          </a>
        </div>
      </div>
    );
  }

  // Safe variables unpacking
  const gender = formData.gender || '';
  const circumferences = formData.circumferences || {};
  const medConditions = formData.medical_conditions || {};
  const medSelected = Array.isArray(medConditions.selected) ? medConditions.selected : [];
  const bariatric = medConditions.bariatric || {};
  const _diabetes = medConditions.diabetes || {};
  const injuriesMap = formData.injuries_map || {};
  const injuriesSelected = Array.isArray(injuriesMap.selected_areas) ? injuriesMap.selected_areas : [];
  const strictAllergies = Array.isArray(formData.strict_allergies) ? formData.strict_allergies : [];
  const mealStructure = formData.meal_structure || {};
  const dislikedFoods = Array.isArray(formData.disliked_foods) ? formData.disliked_foods : [];
  const trainingEnv = formData.training_environment || '';
  const trainingLogistics = formData.training_logistics || {};
  const focusMuscles = Array.isArray(formData.focus_muscles) ? formData.focus_muscles : [];
  const scopeWarnings = intakeScopeWarnings(formData);
  // While the age is still being typed, one digit is not an age yet.
  const stepOneWarnings = scopeWarnings.filter((w) => w.code !== 'TOO_YOUNG' || String(formData.age).length >= 2);
  const conditionPills = [
    ...MEDICAL_CONDITION_OPTIONS,
    ...medSelected
      .filter((key) => key !== 'none' && !MEDICAL_CONDITION_OPTIONS.some((o) => o.key === key))
      .map((key) => ({ key, label: LEGACY_CONDITION_LABELS[key] || key })),
  ];

  return (
    <div dir="rtl" style={{ minHeight: '100vh', background: '#F8FAFC', padding: '24px 14px', fontFamily: 'Cairo, Tajawal, sans-serif' }}>
      <div style={{ maxWidth: '780px', margin: '0 auto' }}>

        {/* Master Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px', flexWrap: 'wrap', gap: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{ width: '42px', height: '42px', borderRadius: '10px', background: '#0F172A', color: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 900, fontSize: '1.2rem', boxShadow: '0 2px 6px rgba(15, 23, 42, 0.2)' }}>
              Z
            </div>
            <div>
              <h5 style={{ fontWeight: 900, color: '#0F172A', margin: 0, fontSize: '16px' }}>
                استمارة التقييم الصحي والرياضي الماستر
              </h5>
              <div style={{ fontSize: '12px', color: '#64748B', marginTop: '2px' }}>
                كود المشترك: <strong style={{ color: '#0F172A', fontFamily: 'JetBrains Mono, monospace' }}>{identity.code ? `#${identity.code}` : 'غير محدد'}</strong> | هاتف: <strong style={{ color: '#0F172A', fontFamily: 'JetBrains Mono, monospace' }}>{identity.phone || 'غير محدد'}</strong>
              </div>
            </div>
          </div>

          {/* Auto-save status indicator */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11.5px', color: '#64748B', fontWeight: 700 }}>
            {saveStatus === 'saving' ? (
              <span style={{ color: '#0284C7', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <RotateCw size={13} className="animate-spin" /> جاري الحفظ التلقائي...
              </span>
            ) : saveStatus === 'error' ? (
              <>
                <span role="alert" style={{ color: '#DC2626' }}>
                  {saveError.message ? `تعذر حفظ المسودة: ${saveError.message}` : 'تعذر حفظ المسودة — راجع اتصالك بالإنترنت'}
                </span>
                {saveError.login && <button type="button" onClick={goToLogin} style={loginButtonStyle}>تسجيل الدخول</button>}
              </>
            ) : saveStatus === 'saved' ? (
              <span style={{ color: '#16A34A', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <Check size={14} strokeWidth={3} /> مسودتك محفوظة
              </span>
            ) : null}
          </div>
        </div>

        {/* B26-A (P3): restored-draft banner — a client opening the form a
            second time must be able to tell the shown answers are a saved
            draft, not fresh choices. Dismissible; the answers stay. */}
        {draftRestored && (
          <div style={{ background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '12px', padding: '12px 16px', marginBottom: '18px', display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
            <ShieldAlert size={18} style={{ color: '#B45309', flexShrink: 0, marginTop: '2px' }} />
            <div style={{ flex: 1, fontSize: '13px', lineHeight: 1.7, color: '#78350F' }}>
              <strong style={{ fontWeight: 800 }}>{draftRestored.reopened
                ? 'الكوتش فتح استمارتك للتحديث. دي إجاباتك السابقة؛ عدّل اللي اتغير وابعتها.'
                : 'دي مسودة مسترجعة من آخر مرة مليت فيها الاستمارة، مش إجابات جديدة.'}</strong>
              <div>راجع كل إجابة قبل ما تبعت — وأي سؤال مش متأكد منه سيبه فاضي.</div>
              {draftRestored.savedAt && !Number.isNaN(new Date(draftRestored.savedAt).getTime()) && (
                <div style={{ fontSize: '12px', color: '#92400E' }}>
                  آخر حفظ: {new Date(draftRestored.savedAt).toLocaleDateString('ar-EG', { day: 'numeric', month: 'long', year: 'numeric' })}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setDraftRestored(null)}
              style={{ background: 'transparent', border: '1px solid #FCD34D', borderRadius: '8px', color: '#92400E', fontWeight: 800, fontSize: '12px', padding: '6px 12px', cursor: 'pointer', flexShrink: 0 }}
            >
              فهمت
            </button>
          </div>
        )}

        {/* 4-Step Stepper Header */}
        <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '14px 16px', marginBottom: '18px', boxShadow: '0 1px 3px rgba(15, 23, 42, 0.02)' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px', marginBottom: '12px' }}>
            {STEPS.map((s) => {
              const isActive = currentStep === s.id;
              const isPast = currentStep > s.id;
              return (
                <div 
                  key={s.id}
                  onClick={() => goToStep(s.id)}
                  style={{ 
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: '4px',
                    textAlign: 'center',
                    padding: '6px 4px',
                    borderRadius: '8px',
                    background: isActive ? '#F1F5F9' : 'transparent',
                    border: isActive ? '1px solid #CBD5E1' : '1px solid transparent',
                    transition: 'all 0.15s ease'
                  }}
                >
                  <div 
                    style={{ 
                      width: '28px', 
                      height: '28px', 
                      borderRadius: '50%',
                      fontSize: '11.5px',
                      fontWeight: 800,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: isActive ? '#0F172A' : isPast ? '#16A34A' : '#F1F5F9',
                      color: (isActive || isPast) ? '#FFFFFF' : '#64748B',
                      boxShadow: isActive ? '0 2px 6px rgba(15, 23, 42, 0.25)' : 'none'
                    }}
                  >
                    {isPast ? <Check size={14} strokeWidth={3} /> : s.id}
                  </div>
                  <strong style={{ fontSize: '11.5px', color: isActive ? '#0F172A' : isPast ? '#16A34A' : '#64748B', fontWeight: isActive ? 800 : 600 }}>
                    {s.title}
                  </strong>
                </div>
              );
            })}
          </div>

          {/* Progress Track */}
          <div style={{ height: '6px', width: '100%', background: '#F1F5F9', borderRadius: '9999px', overflow: 'hidden' }}>
            <div 
              style={{ 
                width: `${(currentStep / 4) * 100}%`,
                background: '#0F172A',
                height: '100%',
                borderRadius: '9999px',
                transition: 'width 0.3s ease'
              }}
            />
          </div>
        </div>

        {/* Main Card Container */}
        <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '14px', padding: '24px', boxShadow: '0 2px 8px rgba(15, 23, 42, 0.03)', marginBottom: '18px' }}>

          {/* =========================================================================
              SCREEN 1: القياسات الفسيولوجية ومعدل النشاط (Biometrics & Target)
              ========================================================================= */}
          {currentStep === 1 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              
              {/* Header */}
              <div style={{ borderBottom: '1px solid #F1F5F9', paddingBottom: '12px' }}>
                <h5 style={{ fontWeight: 900, color: '#0F172A', fontSize: '15.5px', margin: '0 0 3px 0' }}>
                  1. القياسات الفسيولوجية ومعدل النشاط
                </h5>
                <p style={{ fontSize: '12px', color: '#64748B', margin: 0 }}>
                  البيانات الأساسية لتشغيل معادلة الأيض BMR ونسبة الدهون U.S. Navy بدقة سريرية.
                </p>
              </div>

              {/* Mandatory health-data processing consent (PDPL) */}
              <div data-field="health_data_consent" style={{ background: consentGiven ? '#F0FDF4' : '#FFFBEB', border: `1px solid ${consentGiven ? '#BBF7D0' : '#FDE68A'}`, borderRadius: '12px', padding: '14px' }}>
                <div
                  role="checkbox"
                  aria-checked={consentGiven}
                  tabIndex={0}
                  onClick={toggleHealthDataConsent}
                  onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggleHealthDataConsent(); } }}
                  style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', cursor: 'pointer' }}
                >
                  <span style={{ flexShrink: 0, width: '22px', height: '22px', borderRadius: '8px', border: `2px solid ${consentGiven ? '#16A34A' : '#94A3B8'}`, background: consentGiven ? '#16A34A' : '#FFFFFF', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginTop: '2px' }}>
                    {consentGiven && <Check size={14} color="#FFFFFF" />}
                  </span>
                  <span style={{ fontSize: '12.5px', color: '#0F172A', lineHeight: 1.8, fontWeight: 600 }}>
                    <strong style={{ display: 'block', fontWeight: 900, marginBottom: '2px' }}>
                      <Lock size={13} style={{ verticalAlign: 'middle', marginLeft: '4px' }} />
                      موافقة إلزامية على معالجة البيانات الصحية
                    </strong>
                    {HEALTH_DATA_CONSENT_TEXT_AR}
                  </span>
                </div>
                {!consentGiven && (
                  <p style={{ margin: '8px 0 0', fontSize: '11.5px', color: '#92400E', fontWeight: 700 }}>
                    لن يتم حفظ أو إرسال أي بيانات، ولن تنتقل للخطوة التالية، قبل الموافقة.
                  </p>
                )}
                <FieldError name="health_data_consent" error={fieldError} />
              </div>

              {/* Gender Switcher */}
              <div data-field="gender">
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '6px' }}>
                  الجنس (Biological Sex) *
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '10px' }}>
                  <button 
                    type="button" 
                    onClick={() => setFormData(p => ({ ...p, gender: 'male' }))}
                    style={{
                      height: '42px',
                      borderRadius: '8px',
                      fontWeight: 800,
                      fontSize: '13px',
                      cursor: 'pointer',
                      border: gender === 'male' ? '2px solid #0F172A' : '1px solid #CBD5E1',
                      background: gender === 'male' ? '#0F172A' : '#FFFFFF',
                      color: gender === 'male' ? '#FFFFFF' : '#475569',
                      transition: 'all 0.15s ease',
                      boxShadow: gender === 'male' ? '0 2px 6px rgba(15, 23, 42, 0.25)' : 'none'
                    }}
                  >
                    ذكر (Male)
                  </button>
                  <button 
                    type="button" 
                    onClick={() => setFormData(p => ({ ...p, gender: 'female' }))}
                    style={{
                      height: '42px',
                      borderRadius: '8px',
                      fontWeight: 800,
                      fontSize: '13px',
                      cursor: 'pointer',
                      border: gender === 'female' ? '2px solid #0F172A' : '1px solid #CBD5E1',
                      background: gender === 'female' ? '#0F172A' : '#FFFFFF',
                      color: gender === 'female' ? '#FFFFFF' : '#475569',
                      transition: 'all 0.15s ease',
                      boxShadow: gender === 'female' ? '0 2px 6px rgba(15, 23, 42, 0.25)' : 'none'
                    }}
                  >
                    أنثى (Female)
                  </button>
                </div>
                <FieldError name="gender" error={fieldError} />
              </div>

              {/* Age / Height / Weight (3-Col Grid) */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px' }}>
                <div data-field="age">
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '5px' }}>
                    السن (بالسنوات) *
                  </label>
                  <input 
                    type="text" 
                    inputMode="numeric"
                    placeholder="مثال: 26"
                    value={formData.age || ''}
                    onChange={(e) => setFormData(p => ({ ...p, age: cleanArabicNumStr(e.target.value) }))}
                    style={{
                      width: '100%',
                      height: '40px',
                      borderRadius: '8px',
                      border: '1px solid #CBD5E1',
                      padding: '0 10px',
                      fontSize: '13px',
                      fontWeight: 700,
                      fontFamily: 'JetBrains Mono, Cairo',
                      boxSizing: 'border-box'
                    }}
                    required 
                  />
                </div>

                <div data-field="height_cm">
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '5px' }}>
                    الطول (سم) *
                  </label>
                  <input 
                    type="text" 
                    inputMode="numeric"
                    placeholder="مثال: 180"
                    value={formData.height_cm || ''}
                    onChange={(e) => setFormData(p => ({ ...p, height_cm: cleanArabicNumStr(e.target.value) }))}
                    style={{
                      width: '100%',
                      height: '40px',
                      borderRadius: '8px',
                      border: '1px solid #CBD5E1',
                      padding: '0 10px',
                      fontSize: '13px',
                      fontWeight: 700,
                      fontFamily: 'JetBrains Mono, Cairo',
                      boxSizing: 'border-box'
                    }}
                    required 
                  />
                </div>

                <div data-field="weight_kg">
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '5px' }}>
                    الوزن الحالي (كجم) *
                  </label>
                  <input 
                    type="text" 
                    inputMode="decimal"
                    placeholder="مثال: 82.5"
                    value={formData.weight_kg || ''}
                    onChange={(e) => setFormData(p => ({ ...p, weight_kg: cleanArabicNumStr(e.target.value) }))}
                    style={{
                      width: '100%',
                      height: '40px',
                      borderRadius: '8px',
                      border: '1px solid #CBD5E1',
                      padding: '0 10px',
                      fontSize: '13px',
                      fontWeight: 700,
                      fontFamily: 'JetBrains Mono, Cairo',
                      boxSizing: 'border-box'
                    }}
                    required 
                  />
                </div>
              </div>

              {['age', 'height_cm', 'weight_kg'].includes(fieldError?.field) && <FieldError name={fieldError.field} error={fieldError} />}
              <ScopeWarnings warnings={stepOneWarnings} />

              {/* Under 18: the guardian's name, phone and explicit consent (the engine blocks the plan without it). */}
              {Number(formData.age) > 0 && Number(formData.age) < 18 && (() => {
                const guardian = formData.guardian || {};
                const setGuardian = (patch) => setFormData(p => ({ ...p, guardian: { ...(p.guardian || {}), ...patch } }));
                return (
                  <div data-field="guardian" style={{ background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: '10px', padding: '14px 16px', marginBottom: '16px' }}>
                    <strong style={{ display: 'block', fontSize: '12.5px', color: '#1E3A8A', marginBottom: '4px', fontWeight: 800 }}>
                      المتدرب تحت 18 سنة: بيانات ولي الأمر
                    </strong>
                    <p style={{ fontSize: '11px', color: '#1E40AF', margin: '0 0 10px 0', lineHeight: 1.5 }}>
                      المتابعة في السن ده بتكون مع ولي الأمر، والتمرين لازم يبقى تحت إشراف مباشر.
                    </p>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '12px', marginBottom: '10px' }}>
                      <div>
                        <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#0F172A', marginBottom: '5px' }}>
                          اسم ولي الأمر *
                        </label>
                        <input
                          type="text"
                          value={guardian.name || ''}
                          onChange={(e) => setGuardian({ name: e.target.value })}
                          style={{ width: '100%', height: '38px', borderRadius: '8px', border: '1px solid #CBD5E1', padding: '0 10px', fontSize: '12.5px', fontWeight: 700, boxSizing: 'border-box' }}
                        />
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#0F172A', marginBottom: '5px' }}>
                          رقم موبايل ولي الأمر *
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={guardian.phone || ''}
                          onChange={(e) => setGuardian({ phone: cleanArabicNumStr(e.target.value) })}
                          style={{ width: '100%', height: '38px', borderRadius: '8px', border: '1px solid #CBD5E1', padding: '0 10px', fontSize: '12.5px', fontWeight: 700, fontFamily: 'JetBrains Mono, Cairo', boxSizing: 'border-box' }}
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={guardian.consent === true}
                      onClick={() => setGuardian({ consent: guardian.consent !== true })}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        width: '100%',
                        textAlign: 'right',
                        padding: '10px 12px',
                        borderRadius: '10px',
                        border: guardian.consent === true ? '2px solid #0F172A' : '1px solid #CBD5E1',
                        background: guardian.consent === true ? '#0F172A' : '#FFFFFF',
                        color: guardian.consent === true ? '#FFFFFF' : '#475569',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        transition: 'all 0.15s ease'
                      }}
                    >
                      {guardian.consent === true ? <CheckCircle2 size={15} /> : <Lock size={15} />}
                      <span>أنا ولي أمر المتدرب، وموافق على اشتراكه ومتابعته، وهيتمرن تحت إشرافي.</span>
                    </button>
                    <FieldError name="guardian" error={fieldError} />
                  </div>
                );
              })()}

              {/* Tape Measurements Box */}
              <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '10px', padding: '14px 16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '10px' }}>
                  <Ruler size={16} color="#0F172A" />
                  <strong style={{ fontSize: '12.5px', color: '#0F172A', fontWeight: 800 }}>
                    القياسات بالمتر الشريطي (اختيارية — بتخلي حساب نسبة الدهون أدق):
                  </strong>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px' }}>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                      <label style={{ fontSize: '11.5px', fontWeight: 700, color: '#475569', margin: 0 }}>
                        محيط الرقبة (سم)
                      </label>
                      <span style={{ fontSize: '10.5px', color: '#94A3B8', fontWeight: 600 }}>(اختياري)</span>
                    </div>
                    <input 
                      type="text" 
                      inputMode="decimal"
                      placeholder="عند أضيق نقطة"
                      value={circumferences.neck_cm || ''}
                      onChange={(e) => updateNested('circumferences', 'neck_cm', cleanArabicNumStr(e.target.value))}
                      style={{
                        width: '100%',
                        height: '38px',
                        borderRadius: '8px',
                        border: '1px solid #CBD5E1',
                        background: '#FFFFFF',
                        padding: '0 10px',
                        fontSize: '12.5px',
                        fontWeight: 700,
                        fontFamily: 'JetBrains Mono, Cairo',
                        boxSizing: 'border-box'
                      }}
                    />
                  </div>

                  <div data-field="waist_cm">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                      <label style={{ fontSize: '11.5px', fontWeight: 700, color: '#475569', margin: 0 }}>
                        محيط الخصر (سم)
                      </label>
                      <span style={{ fontSize: '10.5px', color: '#94A3B8', fontWeight: 600 }}>(اختياري)</span>
                    </div>
                    <input 
                      type="text" 
                      inputMode="decimal"
                      placeholder="عند مستوى السرة"
                      value={circumferences.waist_cm || ''}
                      onChange={(e) => updateNested('circumferences', 'waist_cm', cleanArabicNumStr(e.target.value))}
                      style={{
                        width: '100%',
                        height: '38px',
                        borderRadius: '8px',
                        border: '1px solid #CBD5E1',
                        background: '#FFFFFF',
                        padding: '0 10px',
                        fontSize: '12.5px',
                        fontWeight: 700,
                        fontFamily: 'JetBrains Mono, Cairo',
                        boxSizing: 'border-box'
                      }}
                    />
                    <FieldError name="waist_cm" error={fieldError} />
                  </div>

                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                      <label style={{ fontSize: '11.5px', fontWeight: 700, color: '#475569', margin: 0 }}>
                        محيط الحوض (سم)
                      </label>
                      <span style={{ fontSize: '10.5px', color: '#94A3B8', fontWeight: 600 }}>(اختياري)</span>
                    </div>
                    <input 
                      type="text" 
                      inputMode="decimal"
                      placeholder="أعرض نقطة بالحوض"
                      value={circumferences.hips_cm || ''}
                      onChange={(e) => updateNested('circumferences', 'hips_cm', cleanArabicNumStr(e.target.value))}
                      style={{
                        width: '100%',
                        height: '38px',
                        borderRadius: '8px',
                        border: '1px solid #CBD5E1',
                        background: '#FFFFFF',
                        padding: '0 10px',
                        fontSize: '12.5px',
                        fontWeight: 700,
                        fontFamily: 'JetBrains Mono, Cairo',
                        boxSizing: 'border-box'
                      }}
                    />
                  </div>
                </div>
                <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '6px', fontWeight: 600 }}>
                  القياسات دي بتخلي حساب نسبة الدهون والسعرات أدق
                </div>
              </div>

              {/* Primary Physiological Goal (2x2 Cards Grid) */}
              <div data-field="primary_goal" tabIndex={-1}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '8px' }}>
                  هدفك الأساسي *
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '10px' }}>
                  {[
                    { id: 'fat_loss', title: 'نزول دهون ووزن', desc: 'تخس وتنشّف مع الحفاظ على عضلاتك' },
                    { id: 'lean_bulk', title: 'زيادة عضل ووزن', desc: 'عضلاتك تكبر بزيادة وزن محسوبة من غير كرش' },
                    { id: 'recomposition', title: 'نزول دهون مع شد وبناء عضل', desc: 'الوزن ممكن يفضل قريب، بس الدهون بتنزل والعضل بيزيد والشكل بيتغير' },
                    { id: 'general_fitness', title: 'صحة ولياقة عامة', desc: 'طاقة أحسن ونفَس أطول وحركة أسهل' },
                    { id: 'coach_decides', title: 'مش متأكد، سيب الكوتش يحدد', desc: 'بنحدد الهدف الأنسب ليك من قياساتك، والكوتش يراجعه معاك' }
                  ].map((goal) => {
                    const isSelected = formData.primary_goal === goal.id;
                    return (
                      <div 
                        key={goal.id}
                        onClick={() => setFormData(p => ({ ...p, primary_goal: goal.id }))}
                        style={{
                          padding: '12px 14px',
                          borderRadius: '8px',
                          border: isSelected ? '2px solid #0F172A' : '1px solid #E2E8F0',
                          background: isSelected ? '#F1F5F9' : '#FFFFFF',
                          cursor: 'pointer',
                          transition: 'all 0.15s ease',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '3px',
                          boxShadow: isSelected ? '0 2px 6px rgba(15, 23, 42, 0.08)' : 'none'
                        }}
                      >
                        <strong style={{ fontSize: '12.5px', color: '#0F172A', fontWeight: 800 }}>
                          {goal.title}
                        </strong>
                        <span style={{ fontSize: '11px', color: '#64748B', lineHeight: '1.4' }}>
                          {goal.desc}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <p style={{ margin: '8px 0 0', fontSize: '11.5px', color: '#334155', fontWeight: 700, lineHeight: '1.5' }}>
                  مهما كان اختيارك، هنوصلك لأفضل فورمة ممكنة.
                </p>
                <FieldError name="primary_goal" error={fieldError} />
              </div>

              {/* NEAT Activity Level (3 Cards Grid) */}
              <div data-field="neat_level" tabIndex={-1}>
                <FieldError name="neat_level" error={fieldError} />
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '8px' }}>
                  حركتك اليومية برا الجيم *
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px' }}>
                  {[
                    { id: 'sedentary', title: 'خامل / عمل مكتبي', desc: 'جلوس معظم اليوم أمام الشاشات أو قيادة سيارة' },
                    { id: 'moderate', title: 'متوسط النشاط', desc: 'حركة متقطعة ومشي أثناء اليوم والعمل' },
                    { id: 'very_active', title: 'عالي النشاط / عمل ميداني', desc: 'مجهود بدني مستمر أو وقوف شاق طوال اليوم' }
                  ].map((act) => {
                    const isSelected = formData.neat_level === act.id;
                    return (
                      <div 
                        key={act.id}
                        onClick={() => setFormData(p => ({ ...p, neat_level: act.id }))}
                        style={{
                          padding: '12px',
                          borderRadius: '8px',
                          border: isSelected ? '2px solid #0F172A' : '1px solid #E2E8F0',
                          background: isSelected ? '#F1F5F9' : '#FFFFFF',
                          cursor: 'pointer',
                          textAlign: 'center',
                          transition: 'all 0.15s ease',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '3px',
                          boxShadow: isSelected ? '0 2px 6px rgba(15, 23, 42, 0.08)' : 'none'
                        }}
                      >
                        <strong style={{ fontSize: '12px', color: '#0F172A', fontWeight: 800 }}>
                          {act.title}
                        </strong>
                        <span style={{ fontSize: '10.5px', color: '#64748B' }}>
                          {act.desc}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Average daily steps (from the phone's health app when known) */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '4px' }}>
                  متوسط خطواتك في اليوم
                </label>
                <p style={{ fontSize: '11px', color: '#64748B', margin: '0 0 8px 0', lineHeight: 1.4 }}>
                  تلاقيها في تطبيق الصحة على موبايلك (متوسط آخر أسبوع). لو مش عارف اختار "مش عارف".
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {[
                    { id: 'under_3000', title: 'أقل من 3000' },
                    { id: '3000_6000', title: '3000 - 6000' },
                    { id: '6000_9000', title: '6000 - 9000' },
                    { id: 'over_9000', title: 'أكتر من 9000' },
                    { id: 'unknown', title: 'مش عارف' }
                  ].map((opt) => {
                    const isSelected = formData.average_daily_steps === opt.id;
                    return (
                      <div
                        key={opt.id}
                        onClick={() => setFormData(p => ({ ...p, average_daily_steps: opt.id }))}
                        style={{
                          padding: '8px 14px',
                          borderRadius: '8px',
                          border: isSelected ? '2px solid #0F172A' : '1px solid #E2E8F0',
                          background: isSelected ? '#F1F5F9' : '#FFFFFF',
                          cursor: 'pointer',
                          fontSize: '12px',
                          fontWeight: 700,
                          color: '#0F172A'
                        }}
                      >
                        {opt.title}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* P1-B4: walking ability on the real enum — difficulty or "don't know"
                  holds formal cardio for coach review, never passes as EASY. */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '4px' }}>
                  هل تقدر تمشي 10 دقايق بسهولة؟
                </label>
                <p style={{ fontSize: '11px', color: '#64748B', margin: '0 0 8px 0', lineHeight: 1.4 }}>
                  لو بتمشي بصعوبة أو مش عارف، الكارديو الرسمي هيتأجل لمراجعة المدرب.
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {[
                    { id: 'EASY', title: 'أمشي بسهولة' },
                    { id: 'LIMITED', title: 'أمشي بصعوبة' },
                    { id: 'UNKNOWN', title: 'مش عارف' }
                  ].map((opt) => {
                    const isSelected = (formData.cardio?.walkingAbility ?? 'UNKNOWN') === opt.id;
                    return (
                      <div
                        key={opt.id}
                        onClick={() => setFormData(p => ({ ...p, cardio: { ...(p.cardio || {}), walkingAbility: opt.id } }))}
                        style={{
                          padding: '8px 14px',
                          borderRadius: '8px',
                          border: isSelected ? '2px solid #0F172A' : '1px solid #E2E8F0',
                          background: isSelected ? '#F1F5F9' : '#FFFFFF',
                          cursor: 'pointer',
                          fontSize: '12px',
                          fontWeight: 700,
                          color: '#0F172A'
                        }}
                      >
                        {opt.title}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Occupation Type (نوع وظيفتك أو عملك الأساسي لضبط النشاط المهني) */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '8px' }}>
                  طبيعة شغلك
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
                  {[
                    { id: 'DESK_OFFICE', title: 'مكتبي ثابت', desc: 'جلوس مستمر أمام الكمبيوتر أو المكتب' },
                    { id: 'FIELD_MOBILE', title: 'ميداني متحرك', desc: 'حركة مستمرة وتنقلات وإشراف' },
                    { id: 'MANUAL_LABOR', title: 'عمل بدني شاق', desc: 'جهد عضلي ورفع أحمال طوال اليوم' },
                    { id: 'STUDENT', title: 'طالب جامعي / دراسي', desc: 'حضور محاضرات ودراسة مكتبية' },
                    { id: 'UNEMPLOYED', title: 'لا أعمل حالياً / عمل منزلي', desc: 'نمط حياة منزلي مرن' }
                  ].map((occ) => {
                    const isSelected = (formData.occupation_type || '') === occ.id;
                    return (
                      <div
                        key={occ.id}
                        onClick={() => setFormData(p => ({ ...p, occupation_type: occ.id }))}
                        style={{
                          padding: '12px',
                          borderRadius: '8px',
                          border: isSelected ? '2px solid #0F172A' : '1px solid #E2E8F0',
                          background: isSelected ? '#F1F5F9' : '#FFFFFF',
                          cursor: 'pointer',
                          textAlign: 'center',
                          transition: 'all 0.15s ease',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '3px',
                          boxShadow: isSelected ? '0 2px 6px rgba(15, 23, 42, 0.08)' : 'none'
                        }}
                      >
                        <strong style={{ fontSize: '12px', color: '#0F172A', fontWeight: 800 }}>
                          {occ.title}
                        </strong>
                        <span style={{ fontSize: '10.5px', color: '#64748B' }}>
                          {occ.desc}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

            </div>
          )}

          {/* =========================================================================
              SCREEN 2: السجل الطبي، العمليات، ومصفوفة الإصابات (Clinical & Injury Matrix)
              ========================================================================= */}
          {currentStep === 2 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              
              <div style={{ borderBottom: '1px solid #F1F5F9', paddingBottom: '12px' }}>
                <h5 style={{ fontWeight: 900, color: '#0F172A', fontSize: '15.5px', margin: '0 0 3px 0' }}>
                  2. السجل الطبي، العمليات الجراحية، ومصفوفة الإصابات
                </h5>
                <p style={{ fontSize: '12px', color: '#64748B', margin: 0 }}>
                  لتفعيل محددات الأمان السريري واستبعاد التمارين أو الأغذية الممنوعة تلقائياً.
                </p>
              </div>

              <ScopeWarnings warnings={scopeWarnings} />

              {/* Dangerous Cardiovascular / Exertional Symptoms */}
              <div data-field="dangerous_symptoms" style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '10px', padding: '14px 16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
                  <ShieldAlert size={16} color="#DC2626" />
                  <strong style={{ fontSize: '12.5px', color: '#991B1B', fontWeight: 800 }}>
                    فحص الأمان القلبي والوعائي أثناء المجهود البدني: *
                  </strong>
                </div>
                <p style={{ fontSize: '11px', color: '#7F1D1D', margin: '0 0 10px 0', lineHeight: 1.4 }}>
                  هل تعاني من أي من هذه الأعراض أثناء ممارسة الرياضة أو بذل مجهود؟ (اختر ما ينطبق)
                </p>
                <FieldError name="dangerous_symptoms" error={fieldError} />
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {[
                    { key: 'NONE', label: 'لا توجد أي أعراض مقلقة (طبيعي)' },
                    { key: 'CHEST_PAIN', label: 'ألم أو ضغط في الصدر' },
                    { key: 'FAINTING', label: 'دوخة شديدة أو إغماء' },
                    { key: 'SHORTNESS_OF_BREATH', label: 'ضيق تنفس غير طبيعي' },
                    { key: 'PALPITATIONS', label: 'خفقان قلب غير منتظم' }
                  ].map((symptom) => {
                    const currentList = Array.isArray(formData.dangerous_symptoms) ? formData.dangerous_symptoms : ['NONE'];
                    const isChecked = currentList.includes(symptom.key);
                    return (
                      <button
                        key={symptom.key}
                        type="button"
                        onClick={() => {
                          if (symptom.key === 'NONE') {
                            setFormData(p => ({ ...p, dangerous_symptoms: ['NONE'] }));
                          } else {
                            const withoutNone = currentList.filter(k => k !== 'NONE');
                            const next = withoutNone.includes(symptom.key)
                              ? withoutNone.filter(k => k !== symptom.key)
                              : [...withoutNone, symptom.key];
                            setFormData(p => ({ ...p, dangerous_symptoms: next.length === 0 ? ['NONE'] : next }));
                          }
                        }}
                        style={{
                          padding: '7px 14px',
                          borderRadius: '8px',
                          fontSize: '11.5px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: isChecked ? '1px solid #DC2626' : '1px solid #FCA5A5',
                          background: isChecked ? '#DC2626' : '#FFFFFF',
                          color: isChecked ? '#FFFFFF' : '#7F1D1D',
                          transition: 'all 0.15s ease'
                        }}
                      >
                        {symptom.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Medical Conditions Multi-Select */}
              <div data-field="medical_conditions" tabIndex={-1}>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 800, color: '#0F172A', marginBottom: '10px' }}>
                  هل تعاني من أي حالة طبية مشخصة؟ *
                </label>
                <FieldError name="medical_conditions" error={fieldError} />
                <div style={{ display: 'flex', gap: '10px', marginBottom: '16px' }}>
                  <button type="button" onClick={() => {
                    setFormData(p => ({ ...p, medical_conditions: { ...(p.medical_conditions || {}), has_conditions: true, selected: p.medical_conditions?.selected?.filter(s => s !== 'none') || [] } }));
                  }} style={{ flex: 1, padding: '10px', borderRadius: '10px', border: medConditions.has_conditions === true ? '2px solid #2563EB' : '1px solid #CBD5E1', background: medConditions.has_conditions === true ? '#EFF6FF' : '#FFF', color: medConditions.has_conditions === true ? '#1E3A8A' : '#475569', fontWeight: 800, transition: 'all 0.15s ease' }}>نعم</button>
                  <button type="button" onClick={() => {
                    setFormData(p => ({ ...p, medical_conditions: { ...(p.medical_conditions || {}), has_conditions: false, selected: ['none'], other_condition_text: '' } }));
                  }} style={{ flex: 1, padding: '10px', borderRadius: '10px', border: medConditions.has_conditions === false ? '2px solid #2563EB' : '1px solid #CBD5E1', background: medConditions.has_conditions === false ? '#EFF6FF' : '#FFF', color: medConditions.has_conditions === false ? '#1E3A8A' : '#475569', fontWeight: 800, transition: 'all 0.15s ease' }}>لا</button>
                </div>

                {medConditions.has_conditions && (
                  <>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '8px' }}>
                      اختر الحالات الطبية أو العمليات التي تنطبق عليك:
                    </label>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
                      {conditionPills.map((c) => {
                        const isChecked = medSelected.includes(c.key);
                        return (
                          <button 
                            key={c.key}
                            type="button"
                            onClick={() => toggleCondition(c.key)}
                        style={{
                          padding: '7px 14px',
                          borderRadius: '8px',
                          fontSize: '11.5px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: isChecked ? '1px solid #0F172A' : '1px solid #CBD5E1',
                          background: isChecked ? '#0F172A' : '#FFFFFF',
                          color: isChecked ? '#FFFFFF' : '#475569',
                          transition: 'all 0.15s ease'
                        }}
                      >
                        {isChecked && ''}
                        {c.label}
                      </button>
                    );
                  })}
                </div>

                {/* B23-21: "حالة أخرى" — a condition not listed above. Free text only:
                    it is never interpreted, it holds the plan for coach review. */}
                <div style={{ marginBottom: '12px' }}>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '6px' }}>
                    أي مرض أو حالة تانية مش في القايمة (اكتبها هنا):
                  </label>
                  <p style={{ margin: '0 0 6px 0', fontSize: '11px', color: '#B45309', fontWeight: 700, lineHeight: 1.6 }}>
                    اكتب أي مرض تاني عندك، زي: أمراض الكلى أو الكبد، أنيميا الفول (G6PD)، النقرس، السيلياك، الصرع، هشاشة العظام، الربو، الكوليسترول المرتفع. الكوتش هيراجعها قبل ما يبعتلك الخطة.
                  </p>
                  <input
                    type="text"
                    placeholder="مثال: ربو، أنيميا الفول، كوليسترول مرتفع..."
                    value={medConditions.other_condition_text || ''}
                    onChange={(e) => setFormData(p => ({ ...p, medical_conditions: { ...(p.medical_conditions || {}), other_condition_text: e.target.value } }))}
                    style={{ width: '100%', height: '36px', borderRadius: '6px', border: '1px solid #CBD5E1', padding: '0 10px', fontSize: '11.5px', boxSizing: 'border-box' }}
                  />
                </div>

                {/* Sub-bariatric Questions */}
                {medSelected.includes('bariatric_surgery') && (
                  <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '12px 14px', marginBottom: '12px' }}>
                    <strong style={{ display: 'block', fontSize: '12px', color: '#0369A1', marginBottom: '8px', fontWeight: 800 }}>
                      تخصيص سعة الوجبات لمتكممي المعدة:
                    </strong>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '10px' }}>
                      <div>
                        <label style={{ display: 'block', fontSize: '11px', color: '#0F172A', marginBottom: '4px', fontWeight: 700 }}>
                          سعة الوجبة التقريبية
                        </label>
                        <CurvedSelect 
                          value={bariatric.meal_capacity_grams || ''}
                          onChange={(e) => updateNested('medical_conditions', 'bariatric', { ...bariatric, meal_capacity_grams: e.target.value })}
                          style={{ width: '100%', height: '36px', borderRadius: '6px', border: '1px solid #CBD5E1', padding: '0 8px', fontSize: '12px' }}
                        >
                          <option value="" disabled>اختر سعة الوجبة</option>
                          <option value="under_150">أقل من 150 جم (وجبات مكثفة صغيرة)</option>
                          <option value="150_200">150 إلى 200 جم (المعدل القياسي)</option>
                          <option value="over_200">أكثر من 200 جم</option>
                        </CurvedSelect>
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: '11px', color: '#0F172A', marginBottom: '4px', fontWeight: 700 }}>
                          متلازمة الإغراق (Dumping)؟
                        </label>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '6px' }}>
                          <button 
                            type="button" 
                            onClick={() => updateNested('medical_conditions', 'bariatric', { ...bariatric, dumping_syndrome: true })}
                            style={{ height: '36px', borderRadius: '6px', border: '1px solid #CBD5E1', background: bariatric.dumping_syndrome ? '#DC2626' : '#FFFFFF', color: bariatric.dumping_syndrome ? '#FFFFFF' : '#0F172A', fontWeight: 800, fontSize: '11.5px', cursor: 'pointer' }}
                          >نعم</button>
                          <button 
                            type="button" 
                            onClick={() => updateNested('medical_conditions', 'bariatric', { ...bariatric, dumping_syndrome: false })}
                            style={{ height: '36px', borderRadius: '6px', border: '1px solid #CBD5E1', background: !bariatric.dumping_syndrome ? '#16A34A' : '#FFFFFF', color: !bariatric.dumping_syndrome ? '#FFFFFF' : '#0F172A', fontWeight: 800, fontSize: '11.5px', cursor: 'pointer' }}
                          >لا</button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* A diagnosed heart condition is served only with the cardiologist's written clearance
                    and without a recent event (src/api/services/serviceScope.js). */}
                {medSelected.includes('heart_condition') && (() => {
                  const heart = medConditions.heart || {};
                  const events = Array.isArray(heart.recent_events) ? heart.recent_events : [];
                  const setHeart = (patch) => updateNested('medical_conditions', 'heart', { ...heart, ...patch });
                  const toggleEvent = (key) => {
                    const next = key === 'none'
                      ? ['none']
                      : (events.includes(key) ? events.filter((e) => e !== key) : [...events.filter((e) => e !== 'none'), key]);
                    setHeart({ recent_events: next });
                  };
                  return (
                    <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '10px', padding: '12px 14px', marginBottom: '12px' }}>
                      <strong style={{ display: 'block', fontSize: '12px', color: '#991B1B', marginBottom: '8px', fontWeight: 800 }}>
                        مرض القلب: محتاجين نطمن عليك الأول
                      </strong>
                      <label style={{ display: 'block', fontSize: '11.5px', color: '#0F172A', marginBottom: '6px', fontWeight: 700 }}>
                        معاك تصريح مكتوب من دكتور القلب بممارسة الرياضة؟
                      </label>
                      <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
                        {[{ value: 'YES', label: 'أيوه معايا' }, { value: 'NO', label: 'لأ مش معايا' }].map((option) => (
                          <button
                            key={option.value}
                            type="button"
                            onClick={() => setHeart({ doctor_clearance: option.value })}
                            style={{
                              padding: '7px 16px',
                              borderRadius: '8px',
                              fontSize: '11.5px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              border: heart.doctor_clearance === option.value ? '1px solid #0F172A' : '1px solid #CBD5E1',
                              background: heart.doctor_clearance === option.value ? '#0F172A' : '#FFFFFF',
                              color: heart.doctor_clearance === option.value ? '#FFFFFF' : '#475569',
                              transition: 'all 0.15s ease'
                            }}
                          >
                            {option.label}
                          </button>
                        ))}
                      </div>
                      <p style={{ fontSize: '11px', color: '#7F1D1D', margin: '0 0 6px 0', lineHeight: 1.5 }}>
                        ارفع صورة التصريح مع تقاريرك في آخر الخطوة دي، والكوتش هيشوفها قبل ما يبعتلك الخطة.
                      </p>
                      <label style={{ display: 'block', fontSize: '11.5px', color: '#0F172A', margin: '10px 0 6px 0', fontWeight: 700 }}>
                        حصلك أي حاجة من دول في آخر 6 شهور؟
                      </label>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                        {[
                          { key: 'none', label: 'ولا حاجة من دول' },
                          { key: 'heart_attack', label: 'جلطة في القلب' },
                          { key: 'stent_catheter', label: 'قسطرة أو دعامة' },
                          { key: 'open_heart_surgery', label: 'عملية قلب مفتوح' },
                          { key: 'heart_failure', label: 'هبوط أو ضعف في عضلة القلب' },
                          { key: 'arrhythmia_pacemaker', label: 'عدم انتظام ضربات أو بطارية' },
                          { key: 'chest_pain_on_effort', label: 'ألم في الصدر مع المجهود' },
                        ].map((event) => {
                          const on = events.includes(event.key);
                          return (
                            <button
                              key={event.key}
                              type="button"
                              onClick={() => toggleEvent(event.key)}
                              style={{
                                padding: '7px 14px',
                                borderRadius: '8px',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                cursor: 'pointer',
                                border: on ? '1px solid #0F172A' : '1px solid #CBD5E1',
                                background: on ? '#0F172A' : '#FFFFFF',
                                color: on ? '#FFFFFF' : '#475569',
                                transition: 'all 0.15s ease'
                              }}
                            >
                              {event.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

              </>)}
              </div>

              {/* Women's cases: recent birth, PCOS (B23-21: pregnancy and breastfeeding are out of scope as offered choices) */}
              {gender === 'female' && (() => {
                const cases = medConditions.female_cases || {};
                const isOn = {
                  is_postpartum: cases.is_postpartum === true,
                  is_pcos: cases.is_pcos === true,
                };
                const noneOn = cases.answered === true && !Object.values(isOn).some(Boolean);
                return (
                  <div data-field="female_cases" tabIndex={-1}>
                    <label style={{ display: 'block', fontSize: '13px', fontWeight: 800, color: '#0F172A', marginBottom: '10px' }}>
                      حالات خاصة بالسيدات (اختاري كل اللي ينطبق عليكي): *
                    </label>
                    <FieldError name="female_cases" error={fieldError} />
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                      {[
                        { key: 'none', label: 'ولا حاجة من دول', on: noneOn },
                        { key: 'is_postpartum', label: 'ولدت في آخر 6 شهور', on: isOn.is_postpartum },
                        { key: 'is_pcos', label: 'تكيس مبايض', on: isOn.is_pcos },
                      ].map((c) => (
                        <button
                          key={c.key}
                          type="button"
                          onClick={() => toggleFemaleCase(c.key)}
                          style={{
                            padding: '7px 14px',
                            borderRadius: '8px',
                            fontSize: '11.5px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            border: c.on ? '1px solid #0F172A' : '1px solid #CBD5E1',
                            background: c.on ? '#0F172A' : '#FFFFFF',
                            color: c.on ? '#FFFFFF' : '#475569',
                            transition: 'all 0.15s ease'
                          }}
                        >
                          {c.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Injuries Matrix */}
              <div data-field="injuries" tabIndex={-1}>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 800, color: '#0F172A', marginBottom: '10px' }}>
                  هل لديك إصابة أو ألم حالي بالمفاصل؟ *
                </label>
                <FieldError name="injuries" error={fieldError} />
                <div style={{ display: 'flex', gap: '10px', marginBottom: '16px' }}>
                  <button type="button" onClick={() => {
                    setFormData(p => ({ ...p, injuries_map: { ...(p.injuries_map || {}), has_injuries: true, selected_areas: p.injuries_map?.selected_areas?.filter(s => s !== 'none') || [] } }));
                  }} style={{ flex: 1, padding: '10px', borderRadius: '10px', border: injuriesMap.has_injuries === true ? '2px solid #2563EB' : '1px solid #CBD5E1', background: injuriesMap.has_injuries === true ? '#EFF6FF' : '#FFF', color: injuriesMap.has_injuries === true ? '#1E3A8A' : '#475569', fontWeight: 800, transition: 'all 0.15s ease' }}>نعم</button>
                  <button type="button" onClick={() => {
                    setFormData(p => ({ ...p, injuries_map: { ...(p.injuries_map || {}), has_injuries: false, selected_areas: ['none'] } }));
                  }} style={{ flex: 1, padding: '10px', borderRadius: '10px', border: injuriesMap.has_injuries === false ? '2px solid #2563EB' : '1px solid #CBD5E1', background: injuriesMap.has_injuries === false ? '#EFF6FF' : '#FFF', color: injuriesMap.has_injuries === false ? '#1E3A8A' : '#475569', fontWeight: 800, transition: 'all 0.15s ease' }}>لا</button>
                </div>

                {injuriesMap.has_injuries && (
                  <>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '8px' }}>
                      مواضع الإصابات أو الآلام المفصلية الحالية:
                    </label>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
                      {[
                        { key: 'none', label: 'لا توجد أي إصابات مفصلية' },
                        { key: 'knee', label: 'إصابات الركبة (صليبي / غضروف / صابونة)' },
                        { key: 'spine_back', label: 'العمود الفقري (انزلاق غضروفي قطني / عنقي)' },
                        { key: 'shoulder', label: 'الكتف (اختناق أوتار / كفة مدورة)' },
                        { key: 'core', label: 'الجدار البطني (انفصال عضلي / فتق)' },
                        { key: 'elbow', label: 'الكوع' },
                        { key: 'wrist', label: 'المعصم' },
                        { key: 'ankle', label: 'الكاحل' }
                      ].map((inj) => {
                        const isChecked = injuriesSelected.includes(inj.key);
                        return (
                          <button 
                            key={inj.key}
                            type="button"
                            onClick={() => {
                              if (inj.key === 'none') {
                                setFormData(p => ({ ...p, injuries_map: { ...(p.injuries_map || {}), selected_areas: ['none'], has_injuries: false } }));
                              } else {
                                toggleInjuryArea(inj.key);
                              }
                            }}
                            style={{
                              padding: '7px 14px',
                              borderRadius: '8px',
                              fontSize: '11.5px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              border: isChecked ? '1px solid #DC2626' : '1px solid #CBD5E1',
                              background: isChecked ? '#FEF2F2' : '#FFFFFF',
                              color: isChecked ? '#DC2626' : '#475569',
                              transition: 'all 0.15s ease'
                            }}
                          >
                            {isChecked && '• '}
                            {inj.label}
                          </button>
                        );
                      })}
                    </div>

                    {/* Sub-injury logic */}
                    <div style={{ background: '#FFF1F2', border: '1px solid #FECDD3', borderRadius: '8px', padding: '12px 14px', marginBottom: '12px' }}>
                      <strong style={{ display: 'block', fontSize: '12px', color: '#BE123C', marginBottom: '8px', fontWeight: 800 }}>
                        تفاصيل الألم لضبط محرك البدائل الحركية الآمنة:
                      </strong>
                      <div>
                        <div>
                          <label style={{ display: 'block', fontSize: '11px', color: '#0F172A', marginBottom: '4px', fontWeight: 700 }}>هل يهدأ الألم عند الراحة؟</label>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '6px' }}>
                            <button 
                              type="button" 
                              onClick={() => updateNested('injuries_map', 'pain_relieved_by_rest', true)}
                              style={{ height: '36px', borderRadius: '6px', border: '1px solid #CBD5E1', background: injuriesMap.pain_relieved_by_rest === true ? '#16A34A' : '#FFFFFF', color: injuriesMap.pain_relieved_by_rest === true ? '#FFFFFF' : '#0F172A', fontWeight: 800, fontSize: '11.5px', cursor: 'pointer' }}
                            >نعم يهدأ</button>
                            <button 
                              type="button" 
                              onClick={() => updateNested('injuries_map', 'pain_relieved_by_rest', false)}
                              style={{ height: '36px', borderRadius: '6px', border: '1px solid #CBD5E1', background: injuriesMap.pain_relieved_by_rest === false ? '#DC2626' : '#FFFFFF', color: injuriesMap.pain_relieved_by_rest === false ? '#FFFFFF' : '#0F172A', fontWeight: 800, fontSize: '11.5px', cursor: 'pointer' }}
                            >لا يستمر</button>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* P1-B4: reported pain level + numbness / weakness (medical-review signals) */}
                    <div style={{ background: '#FFF7ED', border: '1px solid #FED7AA', borderRadius: '8px', padding: '12px 14px', marginBottom: '12px' }}>
                      <strong style={{ display: 'block', fontSize: '12px', color: '#9A3412', marginBottom: '8px', fontWeight: 800 }}>
                        مستوى الألم والتنميل / الضعف:
                      </strong>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px' }}>
                        <div>
                          <label style={{ display: 'block', fontSize: '11px', color: '#0F172A', marginBottom: '4px', fontWeight: 700 }}>مستوى الألم (0 = مفيش ألم، 10 = أقصى ألم)</label>
                          <CurvedSelect
                            value={injuriesMap.pain_level ?? ''}
                            onChange={(e) => updateNested('injuries_map', 'pain_level', e.target.value === '' ? null : Number(e.target.value))}
                            style={{ width: '100%', height: '36px', borderRadius: '6px', border: '1px solid #CBD5E1', padding: '0 8px', fontSize: '12px' }}
                          >
                            <option value="">اختر مستوى الألم</option>
                            {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                              <option key={n} value={n}>{n}</option>
                            ))}
                          </CurvedSelect>
                        </div>
                        <div>
                          <label style={{ display: 'block', fontSize: '11px', color: '#0F172A', marginBottom: '4px', fontWeight: 700 }}>هل فيه تنميل؟</label>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '6px' }}>
                            <button
                              type="button"
                              onClick={() => updateNested('injuries_map', 'numbness', true)}
                              style={{ height: '36px', borderRadius: '6px', border: '1px solid #CBD5E1', background: injuriesMap.numbness === true ? '#DC2626' : '#FFFFFF', color: injuriesMap.numbness === true ? '#FFFFFF' : '#0F172A', fontWeight: 800, fontSize: '11.5px', cursor: 'pointer' }}
                            >نعم</button>
                            <button
                              type="button"
                              onClick={() => updateNested('injuries_map', 'numbness', false)}
                              style={{ height: '36px', borderRadius: '6px', border: '1px solid #CBD5E1', background: injuriesMap.numbness !== true ? '#16A34A' : '#FFFFFF', color: injuriesMap.numbness !== true ? '#FFFFFF' : '#0F172A', fontWeight: 800, fontSize: '11.5px', cursor: 'pointer' }}
                            >لا</button>
                          </div>
                        </div>
                        <div>
                          <label style={{ display: 'block', fontSize: '11px', color: '#0F172A', marginBottom: '4px', fontWeight: 700 }}>هل فيه ضعف؟</label>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '6px' }}>
                            <button
                              type="button"
                              onClick={() => updateNested('injuries_map', 'weakness', true)}
                              style={{ height: '36px', borderRadius: '6px', border: '1px solid #CBD5E1', background: injuriesMap.weakness === true ? '#DC2626' : '#FFFFFF', color: injuriesMap.weakness === true ? '#FFFFFF' : '#0F172A', fontWeight: 800, fontSize: '11.5px', cursor: 'pointer' }}
                            >نعم</button>
                            <button
                              type="button"
                              onClick={() => updateNested('injuries_map', 'weakness', false)}
                              style={{ height: '36px', borderRadius: '6px', border: '1px solid #CBD5E1', background: injuriesMap.weakness !== true ? '#16A34A' : '#FFFFFF', color: injuriesMap.weakness !== true ? '#FFFFFF' : '#0F172A', fontWeight: 800, fontSize: '11.5px', cursor: 'pointer' }}
                            >لا</button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Current Meds & Supplements */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '6px' }}>
                    المكملات الغذائية أو الأدوية التي تتناولها حالياً (اختر كل ما ينطبق):
                  </label>
                  {[
                    { title: '', items: [{ key: 'none', label: 'لا أتناول أي مكملات أو أدوية' }] },
                    { title: 'المكملات الغذائية:', items: [
                      { key: 'creatine', label: 'كرياتين مونوهيدرات' },
                      { key: 'whey_protein', label: 'واي بروتين / مكمل بروتين' },
                      { key: 'omega3', label: 'أوميجا 3 (زيت سمك)' },
                      { key: 'vitamin_d', label: 'فيتامين د3' },
                      { key: 'multivitamin', label: 'مالتي فيتامين ومعادن' },
                      { key: 'magnesium', label: 'مغنيسيوم جلايسينات' },
                      { key: 'pre_workout', label: 'مشروب طاقة / كافيين بري وورك آوت' },
                    ] },
                    { title: 'الأدوية العلاجية:', items: [
                      { key: 'hypertension_meds', label: 'أدوية ضغط الدم' },
                      { key: 'beta_blocker', label: 'حاصرات بيتا (مثل بيسوبرولول / كونكور)' },
                      { key: 'diabetes_meds', label: 'أدوية السكر أو الأنسولين' },
                      { key: 'thyroid_meds', label: 'علاج الغدة الدرقية' },
                    ] },
                  ].map((group) => (
                    <div key={group.items[0].key} style={{ marginBottom: '8px' }}>
                      {group.title && (
                        <span style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: '#475569', marginBottom: '4px' }}>{group.title}</span>
                      )}
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                        {group.items.map((item) => {
                          const currentList = Array.isArray(formData.current_meds_supplements_list) ? formData.current_meds_supplements_list : [];
                          const isChecked = currentList.includes(item.key);
                          return (
                            <button
                              key={item.key}
                              type="button"
                              onClick={() => {
                                if (item.key === 'none') {
                                  setFormData(p => ({ ...p, current_meds_supplements_list: ['none'] }));
                                } else {
                                  setFormData(p => {
                                    const list = Array.isArray(p.current_meds_supplements_list) ? p.current_meds_supplements_list.filter(x => x !== 'none') : [];
                                    const next = list.includes(item.key) ? list.filter(x => x !== item.key) : [...list, item.key];
                                    return { ...p, current_meds_supplements_list: next };
                                  });
                                }
                              }}
                              style={{
                                padding: '7px 14px',
                                borderRadius: '8px',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                cursor: 'pointer',
                                border: isChecked ? '1px solid #0F172A' : '1px solid #CBD5E1',
                                background: isChecked ? '#0F172A' : '#FFFFFF',
                                color: isChecked ? '#FFFFFF' : '#475569',
                                transition: 'all 0.15s ease'
                              }}
                            >
                              {isChecked && '• '}
                              {item.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  <input 
                    type="text" 
                    placeholder="ملاحظات تفصيلية إضافية عن أسماء الأدوية أو الجرعات للكوتش (اختياري)..."
                    value={formData.current_meds_supplements || ''}
                    onChange={(e) => setFormData(p => ({ ...p, current_meds_supplements: e.target.value }))}
                    style={{ width: '100%', height: '36px', borderRadius: '6px', border: '1px solid #CBD5E1', padding: '0 10px', fontSize: '11.5px', boxSizing: 'border-box' }}
                  />
                </div>
              </div>

              {/* 4. Recent Bloodwork & Lab Reports Upload Box (اختياري) */}
              <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '10px', padding: '14px 16px', marginTop: '6px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                  <HeartPulse size={16} color="#0284C7" />
                  <strong style={{ fontSize: '12.5px', color: '#0F172A', fontWeight: 800 }}>
                    الفحوصات والتحاليل المخبرية الحديثة (اختياري):
                  </strong>
                </div>
                <p style={{ fontSize: '11.5px', color: '#64748B', margin: '0 0 10px 0', lineHeight: '1.5' }}>
                  إذا قمت بإجراء تحاليل دم حديثة (خلال آخر 6 أشهر) أو تقرير InBody، يمكنك إرفاق الصور أو ملف PDF هنا ليفحصها الكوتش ويضبط خطتك بدقة إكلينيكية.
                </p>

                <div style={{ background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: '6px', padding: '8px 12px', marginBottom: '10px', fontSize: '11.5px', color: '#1E3A8A', fontWeight: 700 }}>
                  التقارير والتحاليل قابلة للتخطي الآن، ويمكنك رفعها لاحقاً.
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <label style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '8px 16px',
                    borderRadius: '6px',
                    background: '#0F172A',
                    color: '#FFFFFF',
                    fontSize: '11.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    boxShadow: '0 2px 4px rgba(15,23,42,0.1)'
                  }}>
                    <Upload size={14} color="#C4952D" />
                    <span>اختيار ملف أو صورة من جهازك (JPG / PNG / PDF)</span>
                    <input 
                      type="file" 
                      accept="image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf"
                      multiple
                      style={{ display: 'none' }}
                      onChange={handleLabReportsUpload}
                    />
                  </label>

                  {(formData.media_uploads?.medical_reports_urls?.length > 0) && (
                    <span style={{ fontSize: '11.5px', color: '#16A34A', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <CheckCircle2 size={14} />
                      تم إرفاق {formData.media_uploads.medical_reports_urls.length} ملف
                    </span>
                  )}
                </div>
                {(formData.media_uploads?.medical_reports_urls?.length > 0) && (
                  <ul data-testid="attached-reports" style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {formData.media_uploads.medical_reports_urls.map((url, index) => (
                      <li key={`${index}-${url.length}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '6px 10px', fontSize: '12px', fontWeight: 700, color: '#0F172A' }}>
                        <span>{attachmentLabel(url, index)}</span>
                        <button type="button" onClick={() => handleRemoveReport(index)} style={{ padding: '4px 8px', background: '#FEE2E2', border: '1px solid #FCA5A5', borderRadius: '6px', color: '#DC2626', cursor: 'pointer', fontSize: '11px', fontWeight: 700 }}>حذف</button>
                      </li>
                    ))}
                  </ul>
                )}
                <AttachError message={attachError.where === 'medical_reports_urls' ? attachError.message : ''} />
              </div>

            </div>
          )}

          {/* =========================================================================
              SCREEN 3: التغذية، المطبخ، والحساسيات (Nutrition & Culinary Engine)
              ========================================================================= */}
          {currentStep === 3 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              
              <div style={{ borderBottom: '1px solid #F1F5F9', paddingBottom: '12px' }}>
                <h5 style={{ fontWeight: 900, color: '#0F172A', fontSize: '15.5px', margin: '0 0 3px 0' }}>
                  3. التغذية، المطبخ، والحساسيات الغذائية
                </h5>
                <p style={{ fontSize: '12px', color: '#64748B', margin: 0 }}>
                  لبناء سفرة الوجبات الدقيقة من مطبخك المفضل واستبعاد المحظورات.
                </p>
              </div>

              {/* Strict Allergies */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '8px' }}>
                  مصفوفة الحساسيات الغذائية الصارمة (حظر فوري في الوصفات):
                </label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {[
                    { key: 'none', label: 'لا توجد أي حساسية غذائية' },
                    { key: 'eggs', label: 'حساسية بيض' },
                    { key: 'milk_allergy', label: 'حساسية لبن / ألبان' },
                    { key: 'lactose_intolerance', label: 'عدم تحمل لاكتوز' },
                    { key: 'gluten_celiac', label: 'حساسية قمح وجلوتين / سيلياك' },
                    { key: 'peanuts_tree_nuts', label: 'حساسية مكسرات وفول سوداني' },
                    { key: 'fish_shellfish', label: 'حساسية أسماك ومأكولات بحرية' },
                    { key: 'soy', label: 'حساسية فول صويا' },
                    { key: 'sesame_seeds', label: 'حساسية سمسم وطحينة وبذور' },
                    { key: 'favism_g6pd', label: 'بقوليات وأنيميا الفول (G6PD)' },
                    { key: 'strawberries_berries', label: 'حساسية فراولة وتوت' },
                    { key: 'tropical_fruits_mango', label: 'حساسية المانجو والفواكه الاستوائية (مانجو، كيوي)' }
                  ].map((alg) => {
                    const isChecked = strictAllergies.includes(alg.key);
                    return (
                      <button 
                        key={alg.key}
                        type="button"
                        onClick={() => {
                          if (alg.key === 'none') {
                            setFormData(p => ({ ...p, strict_allergies: ['none'] }));
                          } else {
                            toggleArrayItem('strict_allergies', alg.key);
                          }
                        }}
                        style={{
                          padding: '7px 14px',
                          borderRadius: '8px',
                          fontSize: '11.5px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: isChecked ? '1px solid #DC2626' : '1px solid #CBD5E1',
                          background: isChecked ? '#FEF2F2' : '#FFFFFF',
                          color: isChecked ? '#DC2626' : '#475569',
                          transition: 'all 0.15s ease'
                        }}
                      >
                        {isChecked && '• '}
                        {alg.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Meals Count & Intermittent Fasting (2-Col Grid) */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '6px' }}>
                    عدد الوجبات المفضل يومياً
                  </label>
                  <CurvedSelect 
                    value={mealStructure.meals_count || ''}
                    onChange={(e) => updateNested('meal_structure', 'meals_count', e.target.value)}
                    style={{ width: '100%', height: '40px', borderRadius: '8px', border: '1px solid #CBD5E1', padding: '0 10px', fontSize: '12.5px' }}
                  >
                    <option value="" disabled>اختر عدد الوجبات</option>
                    <option value="3_meals">3 وجبات</option>
                    <option value="3_meals_snack">3 وجبات + سناك</option>
                    <option value="4_to_5_meals">4 إلى 5 وجبات</option>
                  </CurvedSelect>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '6px' }}>
                    تطبيق الصيام المتقطع
                  </label>
                  <CurvedSelect 
                    value={mealStructure.intermittent_fasting || ''}
                    onChange={(e) => updateNested('meal_structure', 'intermittent_fasting', e.target.value)}
                    style={{ width: '100%', height: '40px', borderRadius: '8px', border: '1px solid #CBD5E1', padding: '0 10px', fontSize: '12.5px' }}
                  >
                    <option value="" disabled>اختر</option>
                    <option value="none">بدون صيام متقطع</option>
                    <option value="16_8">صيام 16/8</option>
                    <option value="14_10">صيام 14/10</option>
                    <option value="ramadan">صيام شهر رمضان</option>
                  </CurvedSelect>
                </div>
              </div>

              {/* Food Budget & Kitchen Prep Logistics */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '6px' }}>
                    الميزانية الأسبوعية لتسوق الأكل الصحي
                  </label>
                  <CurvedSelect 
                    value={formData.food_budget || ''}
                    onChange={(e) => setFormData(p => ({ ...p, food_budget: e.target.value }))}
                    style={{ width: '100%', height: '40px', borderRadius: '8px', border: '1px solid #CBD5E1', padding: '0 10px', fontSize: '12.5px', background: '#FFFFFF' }}
                  >
                    <option value="" disabled>اختر الميزانية</option>
                    <option value="LOW">اقتصادية (بيض، تونة، دجاج، قريش)</option>
                    <option value="MEDIUM">متوسطة (دواجن، لحوم، أسماك)</option>
                    <option value="HIGH">مرتفعة (ستيك، سلمون، مكملات)</option>
                  </CurvedSelect>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '6px' }}>
                    قدرتك على تحضير وتجهيز الوجبات
                  </label>
                  <CurvedSelect 
                    value={formData.food_prep_ability || ''}
                    onChange={(e) => setFormData(p => ({ ...p, food_prep_ability: e.target.value }))}
                    style={{ width: '100%', height: '40px', borderRadius: '8px', border: '1px solid #CBD5E1', padding: '0 10px', fontSize: '12.5px', background: '#FFFFFF' }}
                  >
                    <option value="" disabled>اختر قدرتك على التحضير</option>
                    <option value="FULL_KITCHEN">مطبخ متكامل (أطبخ بنفسي)</option>
                    <option value="REHEAT_ONLY">تسخين فقط (وجبات جاهزة)</option>
                    <option value="NO_KITCHEN">اعتماد على مطاعم صحية</option>
                  </CurvedSelect>
                </div>
              </div>

              {/* Seasonal & Religious Dietary Fasting Preference */}
              <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '14px', marginTop: '4px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px', flexWrap: 'wrap', gap: '6px' }}>
                  <label style={{ fontSize: '12px', fontWeight: 800, color: '#0F172A', margin: 0 }}>
                    تفضيلات الصيام الموسمي والديني (لتكييف الوجبات تلقائياً):
                  </label>
                  <span style={{ fontSize: '11px', color: '#64748B' }}>
                    تبدأ خطتك الحالية اعتيادية وتتكيف تلقائياً عند حلول المواسم
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: formData.religion === 'CHRISTIAN' ? '1fr 1fr' : '1fr', gap: '14px' }}>
                  <div>
                    <CurvedSelect
                      value={formData.religion || ''}
                      onChange={(e) => setFormData(p => ({ ...p, religion: e.target.value }))}
                      style={{ width: '100%', height: '40px', borderRadius: '8px', border: '1px solid #CBD5E1', padding: '0 10px', fontSize: '12.5px', background: '#FFFFFF' }}
                    >
                      <option value="" disabled>اختر الديانة</option>
                      <option value="MUSLIM">صيام رمضان (توقيت ليلي)</option>
                      <option value="CHRISTIAN">صيام مسيحي</option>
                      <option value="OTHER">نظام اعتيادي (بدون صيام ديني)</option>
                    </CurvedSelect>
                  </div>

                  {formData.religion === 'CHRISTIAN' && (
                    <div>
                      <CurvedSelect
                        value={formData.christianFastingStyle || ''}
                        onChange={(e) => setFormData(p => ({ ...p, christianFastingStyle: e.target.value }))}
                        style={{ width: '100%', height: '40px', borderRadius: '8px', border: '1px solid #CBD5E1', padding: '0 10px', fontSize: '12.5px', background: '#FFFFFF' }}
                      >
                        <option value="" disabled>اختر نمط الصيام</option>
                        <option value="PESCATARIAN_ALLOWED">نباتي مع سمك (المفضل)</option>
                        <option value="STRICT_VEGAN">نباتي صرف (بدون سمك)</option>
                      </CurvedSelect>
                    </div>
                  )}
                </div>
              </div>


              {/* Dietary Preference (S1 item 9): a dedicated vegetarian field */}
              <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '4px' }}>
                  نظامك الغذائي:
                </label>
                <p style={{ fontSize: '11px', color: '#64748B', margin: '0 0 8px 0' }}>
                  لو نباتي هنستبعد كل اللحوم والأسماك من خطتك (البيض والألبان بيفضلوا):
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                  {DIETARY_PREFERENCE_OPTIONS.map((option) => {
                    const isChecked = (formData.dietary_preference || '') === option.key;
                    return (
                      <button
                        key={option.key}
                        type="button"
                        onClick={() => setFormData(p => ({ ...p, dietary_preference: option.key }))}
                        style={{
                          padding: '5px 11px',
                          borderRadius: '16px',
                          fontSize: '11px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: isChecked ? '1px solid #16A34A' : '1px solid #CBD5E1',
                          background: isChecked ? '#F0FDF4' : '#FFFFFF',
                          color: isChecked ? '#166534' : '#475569'
                        }}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Disliked Foods Categorized Capsules */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '4px' }}>
                  الأطعمة غير المرغوبة (استبعاد اختياري من جدول وجباتك):
                </label>
                <p style={{ fontSize: '11px', color: '#64748B', margin: '0 0 10px 0' }}>
                  اضغط على أي صنف لا تستسيغه لاستبعاده فوراً من خطتك واقتراح بدائل مكافئة مكانه:
                </p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {/* Proteins */}
                  <div>
                    <span style={{ fontSize: '11px', fontWeight: 800, color: '#475569', display: 'block', marginBottom: '4px' }}>مصادر بروتينية:</span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      {['جبن قريش', 'تونة', 'كبدة بقري', 'بيض مسلوق', 'سمك سلمون', 'صدور دجاج', 'لحم بقري مفروم', 'أوراك دجاج', 'سمك بلطي', 'جمبري'].map((food) => {
                        const isChecked = dislikedFoods.includes(food);
                        return (
                          <button 
                            key={food}
                            type="button"
                            onClick={() => toggleArrayItem('disliked_foods', food)}
                            style={{
                              padding: '5px 11px',
                              borderRadius: '16px',
                              fontSize: '11px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              border: isChecked ? '1px solid #DC2626' : '1px solid #CBD5E1',
                              background: isChecked ? '#FEF2F2' : '#FFFFFF',
                              color: isChecked ? '#DC2626' : '#475569',
                              transition: 'all 0.15s ease'
                            }}
                          >
                            {isChecked ? `${food} (مستبعد)` : food}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Carbs & Legumes */}
                  <div>
                    <span style={{ fontSize: '11px', fontWeight: 800, color: '#475569', display: 'block', marginBottom: '4px' }}>نشويات وبقوليات:</span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      {['شوفان', 'أرز أبيض', 'بطاطا حلوة', 'بطاطس مسلوقة', 'مكرونة', 'عدس', 'حمص', 'فول مدمس', 'فاصوليا بيضاء', 'ترمس'].map((food) => {
                        const isChecked = dislikedFoods.includes(food);
                        return (
                          <button 
                            key={food}
                            type="button"
                            onClick={() => toggleArrayItem('disliked_foods', food)}
                            style={{
                              padding: '5px 11px',
                              borderRadius: '16px',
                              fontSize: '11px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              border: isChecked ? '1px solid #DC2626' : '1px solid #CBD5E1',
                              background: isChecked ? '#FEF2F2' : '#FFFFFF',
                              color: isChecked ? '#DC2626' : '#475569',
                              transition: 'all 0.15s ease'
                            }}
                          >
                            {isChecked ? `${food} (مستبعد)` : food}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Vegetables */}
                  <div>
                    <span style={{ fontSize: '11px', fontWeight: 800, color: '#475569', display: 'block', marginBottom: '4px' }}>خضروات:</span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      {['بروكلي', 'سبانخ', 'باذنجان', 'كوسة', 'فاصوليا خضراء', 'قرنبيط', 'مشروم', 'شمندر / بنجر'].map((food) => {
                        const isChecked = dislikedFoods.includes(food);
                        return (
                          <button 
                            key={food}
                            type="button"
                            onClick={() => toggleArrayItem('disliked_foods', food)}
                            style={{
                              padding: '5px 11px',
                              borderRadius: '16px',
                              fontSize: '11px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              border: isChecked ? '1px solid #DC2626' : '1px solid #CBD5E1',
                              background: isChecked ? '#FEF2F2' : '#FFFFFF',
                              color: isChecked ? '#DC2626' : '#475569',
                              transition: 'all 0.15s ease'
                            }}
                          >
                            {isChecked ? `${food} (مستبعد)` : food}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Fats */}
                  <div>
                    <span style={{ fontSize: '11px', fontWeight: 800, color: '#475569', display: 'block', marginBottom: '4px' }}>دهون صحية:</span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      {['زبدة فول سوداني', 'أفوكادو', 'زيت زيتون', 'مكسرات ولوز', 'طحينة سمسم'].map((food) => {
                        const isChecked = dislikedFoods.includes(food);
                        return (
                          <button 
                            key={food}
                            type="button"
                            onClick={() => toggleArrayItem('disliked_foods', food)}
                            style={{
                              padding: '5px 11px',
                              borderRadius: '16px',
                              fontSize: '11px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              border: isChecked ? '1px solid #DC2626' : '1px solid #CBD5E1',
                              background: isChecked ? '#FEF2F2' : '#FFFFFF',
                              color: isChecked ? '#DC2626' : '#475569',
                              transition: 'all 0.15s ease'
                            }}
                          >
                            {isChecked ? `${food} (مستبعد)` : food}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* 5. Sleep Schedule & Shift Work Pattern */}
              <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '16px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div>
                  <h6 style={{ fontWeight: 900, color: '#0F172A', fontSize: '13.5px', margin: '0 0 3px 0' }}>
                    طبيعة النوم ونظام العمل (شفتات / ليلي)
                  </h6>
                  <p style={{ margin: 0, fontSize: '11px', color: '#64748B' }}>
                    تساعدنا في ضبط مواعيد قطع الكافيين (قبل النوم بـ 6 ساعات) وتنظيم توزيع الوجبات.
                  </p>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#0F172A', marginBottom: '6px' }}>
                    نمط عملك ونومك المعتاد:
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '8px' }}>
                    {[
                      { id: 'regular_night', title: 'نوم ليلي منتظم', desc: 'نوم بالليل واستيقاظ صباحاً' },
                      { id: 'rotating_shifts', title: 'شفتات عمل متغيرة', desc: 'تغير أسبوعي بين صباحي وليلي' },
                      { id: 'night_shift', title: 'شفت ليلي ثابت (سهر)', desc: 'عمل ليلي ونوم بالنهار' },
                      { id: 'irregular', title: 'نوم غير منتظم / مضطرب', desc: 'مواعيد نوم عشوائية' }
                    ].map((pattern) => {
                      const isSelected = (formData.sleep_schedule?.pattern || '') === pattern.id;
                      return (
                        <div
                          key={pattern.id}
                          onClick={() => setFormData(p => ({
                            ...p,
                            sleep_schedule: { ...(p.sleep_schedule || {}), pattern: pattern.id }
                          }))}
                          style={{
                            padding: '10px 12px',
                            borderRadius: '8px',
                            border: isSelected ? '2px solid #0F172A' : '1px solid #E2E8F0',
                            background: isSelected ? '#FFFFFF' : '#F8FAFC',
                            cursor: 'pointer',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '2px'
                          }}
                        >
                          <strong style={{ fontSize: '11.5px', color: isSelected ? '#0F172A' : '#475569', fontWeight: 800 }}>
                            {pattern.title}
                          </strong>
                          <span style={{ fontSize: '10px', color: '#64748B' }}>
                            {pattern.desc}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#0F172A', marginBottom: '6px' }}>
                      متوسط ساعات النوم اليومية:
                    </label>
                    <CurvedSelect
                      value={formData.sleep_schedule?.average_hours || ''}
                      onChange={(e) => setFormData(p => ({
                        ...p,
                        sleep_schedule: { ...(p.sleep_schedule || {}), average_hours: e.target.value }
                      }))}
                      style={{ width: '100%', height: '36px', borderRadius: '6px', border: '1px solid #CBD5E1', padding: '0 10px', fontSize: '12px', background: '#FFFFFF', outline: 'none' }}
                    >
                      <option value="" disabled>اختر متوسط النوم</option>
                      <option value="less_than_6">أقل من 6 ساعات (نوم قليل)</option>
                      <option value="6_7">من 6 إلى 7 ساعات</option>
                      <option value="7_8">من 7 إلى 8 ساعات (مثالي)</option>
                      <option value="more_than_8">أكثر من 8 ساعات</option>
                    </CurvedSelect>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#0F172A', marginBottom: '6px' }}>
                      موعد النوم التقريبي (لحساب توقيت الكافيين):
                    </label>
                    <input
                      type="time"
                      value={formData.sleep_schedule?.bedtime_hour || ''}
                      onChange={(e) => setFormData(p => ({
                        ...p,
                        sleep_schedule: { ...(p.sleep_schedule || {}), bedtime_hour: e.target.value }
                      }))}
                      style={{ width: '100%', height: '36px', borderRadius: '6px', border: '1px solid #CBD5E1', padding: '0 10px', fontSize: '12px', background: '#FFFFFF', outline: 'none' }}
                    />
                  </div>
                </div>

                {(formData.sleep_schedule?.pattern === 'rotating_shifts' || formData.sleep_schedule?.pattern === 'night_shift') && (
                  <div style={{ background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '8px', padding: '8px 12px', fontSize: '11px', color: '#92400E', lineHeight: '1.4' }}>
                    <strong>توجيه بروتوكولي للشفتات:</strong> سيتم تفعيل مرونة دمج الوجبات في نافذة استيقاظك، مع قاعدة الكابتن الصارمة بقطع الكافيين قبل النوم بـ 6 ساعات أياً كان موعد نومك.
                  </div>
                )}
              </div>

              {/* B23-24: smoking — a current smoker waits for the coach, cardio stays Zone 2, HIIT blocked. */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '8px' }}>
                  هل بتدخن؟
                </label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {[
                    { key: 'no', label: 'لا، مش بدخن' },
                    { key: 'ex-smoker', label: 'كنت بدخن وبطلت' },
                    { key: 'current', label: 'بدخن حالياً' },
                  ].map((opt) => {
                    const isSelected = formData.smoking_status === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setFormData(p => ({ ...p, smoking_status: opt.key }))}
                        style={{
                          padding: '7px 14px',
                          borderRadius: '8px',
                          fontSize: '11.5px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: isSelected ? '1px solid #0F172A' : '1px solid #CBD5E1',
                          background: isSelected ? '#0F172A' : '#FFFFFF',
                          color: isSelected ? '#FFFFFF' : '#475569',
                          transition: 'all 0.15s ease'
                        }}
                      >
                        {isSelected && '• '}
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

            </div>
          )}

          {/* =========================================================================
              SCREEN 4: بيئة التدريب، الاستهداف، ورفع الملفات (Training & Uploads)
              ========================================================================= */}
          {currentStep === 4 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              
              <div style={{ borderBottom: '1px solid #F1F5F9', paddingBottom: '12px' }}>
                <h5 style={{ fontWeight: 900, color: '#0F172A', fontSize: '15.5px', margin: '0 0 3px 0' }}>
                  4. بيئة التدريب، الأهداف الحركية، ورفع الملفات
                </h5>
                <p style={{ fontSize: '12px', color: '#64748B', margin: 0 }}>
                  لبناء جدول التمارين المخصص ورفع صور القوام المشفرة لتقييم توزيع الدهون.
                </p>
              </div>

              {/* Training Environment (2x2 Grid) */}
              <div data-field="training_environment" tabIndex={-1}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '8px' }}>
                  مكان التمرين والأدوات المتاحة *
                </label>
                <FieldError name="training_environment" error={fieldError} />
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '10px' }}>
                  {[
                    { id: 'commercial_gym', title: 'جيم تجاري متكامل', desc: 'أجهزة، كابلات، وأوزان حرة كاملة' },
                    { id: 'machines_only', title: 'جيم أجهزة فقط', desc: 'أجهزة انتقائية فقط، بدون أوزان حرة (دمبل وبار)' },
                    { id: 'home_gym', title: 'جيم منزلي متطور', desc: 'دمبلز قابلة للتعديل + بنش + عقلة' },
                    { id: 'minimal_equipment', title: 'أدوات منزلية خفيفة', desc: 'دمبلز وزن ثابت أو أشرطة مقاومة' },
                    { id: 'calisthenics_bands', title: 'وزن الجسم + أحبال مقاومة', desc: 'تمارين بوزن الجسم مع أحبال مقاومة' },
                    { id: 'home_bodyweight', title: 'وزن الجسم فقط', desc: 'بدون أي أدوات أو أوزان' }
                  ].map((env) => {
                    const isSelected = trainingEnv === env.id;
                    return (
                      <div 
                        key={env.id}
                        onClick={() => setFormData(p => ({ ...p, training_environment: env.id }))}
                        style={{
                          padding: '12px 14px',
                          borderRadius: '8px',
                          border: isSelected ? '2px solid #0F172A' : '1px solid #E2E8F0',
                          background: isSelected ? '#F1F5F9' : '#FFFFFF',
                          cursor: 'pointer',
                          transition: 'all 0.15s ease',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '3px'
                        }}
                      >
                        <strong style={{ fontSize: '12.5px', color: '#0F172A', fontWeight: 800 }}>
                          {env.title}
                        </strong>
                        <span style={{ fontSize: '11px', color: '#64748B', lineHeight: '1.4' }}>
                          {env.desc}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Training Days, Level & Recent Background */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
                <div data-field="days_per_week">
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '6px' }}>
                    أيام التمرين المتاحة أسبوعياً *
                  </label>
                  <FieldError name="days_per_week" error={fieldError} />
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '6px' }}>
                    {[2, 3, 4, 5, 6].map((days) => (
                      <button 
                        key={days}
                        type="button"
                        onClick={() => updateNested('training_logistics', 'days_per_week', days)}
                        style={{
                          height: '38px',
                          borderRadius: '8px',
                          border: (trainingLogistics.days_per_week ?? '') === days ? '2px solid #0F172A' : '1px solid #CBD5E1',
                          background: (trainingLogistics.days_per_week ?? '') === days ? '#0F172A' : '#FFFFFF',
                          color: (trainingLogistics.days_per_week ?? '') === days ? '#FFFFFF' : '#475569',
                          fontWeight: 800,
                          fontSize: '12px',
                          cursor: 'pointer',
                          transition: 'all 0.15s ease'
                        }}
                      >
                        {days} أيام
                      </button>
                    ))}
                  </div>
                </div>

                <div data-field="training_age">
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '6px' }}>
                    بقالك قد إيه بتتمرن حديد بانتظام؟ *
                  </label>
                  <FieldError name="training_age" error={fieldError} />
                  {/* Training age decides the weekly volume; the general level follows from it. */}
                  <CurvedSelect
                    value={trainingLogistics.training_age || ''}
                    onChange={(e) => {
                      const age = e.target.value;
                      const level = TRAINING_AGE_LEVEL[age];
                      setFormData(prev => ({
                        ...prev,
                        training_logistics: { ...(prev.training_logistics || {}), training_age: age, ...(level ? { experience_level: level } : {}) },
                      }));
                    }}
                    style={{ width: '100%', height: '38px', borderRadius: '8px', border: '1px solid #CBD5E1', padding: '0 10px', fontSize: '12px', background: '#FFFFFF' }}
                  >
                    <option value="" disabled>اختار</option>
                    <option value="never">أول مرة أتمرن حديد (صفر خبرة)</option>
                    <option value="under_6_months">أقل من 6 شهور</option>
                    <option value="6_12_months">من 6 شهور لسنة</option>
                    <option value="1_2_years">من سنة لسنتين</option>
                    <option value="2_4_years">من سنتين لـ 4 سنين</option>
                    <option value="over_4_years">أكتر من 4 سنين</option>
                  </CurvedSelect>
                </div>

                <div data-field="recent_training">
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '6px' }}>
                    آخر عهد لك بالتمرين المنتظم *
                  </label>
                  <FieldError name="recent_training" error={fieldError} />
                  <CurvedSelect 
                    value={formData.recent_training || ''}
                    onChange={(e) => setFormData(p => ({ ...p, recent_training: e.target.value }))}
                    style={{ width: '100%', height: '38px', borderRadius: '8px', border: '1px solid #CBD5E1', padding: '0 10px', fontSize: '12px', background: '#FFFFFF' }}
                  >
                    <option value="" disabled>اختر</option>
                    <option value="ACTIVE">أتمرن حالياً بانتظام</option>
                    <option value="INCONSISTENT">متقطع في آخر 6 شهور</option>
                    <option value="NONE_LAST_4_WEEKS">منقطع منذ 1 إلى 3 شهور</option>
                    <option value="RETURNING_AFTER_LONG_BREAK">عودة بعد انقطاع طويل</option>
                  </CurvedSelect>
                </div>
              </div>

              {/* Additional Sports Selectable Pills */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '6px' }}>
                  ممارسة رياضات أخرى بجانب الجيم:
                </label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {[
                    { key: 'none', label: 'لا أمارس رياضات أخرى (حديد وجيم فقط)' },
                    { key: 'football_padel', label: 'كرة قدم / بادل' },
                    { key: 'swimming', label: 'سباحة' },
                    { key: 'running_cardio', label: 'جري وماراثون' },
                    { key: 'martial_arts', label: 'فنون قتالية وملاكمة' },
                    { key: 'crossfit', label: 'كروس فيت وتمارين وظيفية' }
                  ].map((sp) => {
                    const isChecked = (trainingLogistics.sports_name || '') === sp.key;
                    return (
                      <button
                        key={sp.key}
                        type="button"
                        onClick={() => {
                          updateNested('training_logistics', 'has_other_sports', sp.key !== 'none');
                          updateNested('training_logistics', 'sports_name', sp.key);
                        }}
                        style={{
                          padding: '6px 13px',
                          borderRadius: '16px',
                          fontSize: '11.5px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: isChecked ? '1px solid #0F172A' : '1px solid #CBD5E1',
                          background: isChecked ? '#0F172A' : '#FFFFFF',
                          color: isChecked ? '#FFFFFF' : '#475569',
                          transition: 'all 0.15s ease'
                        }}
                      >
                        {isChecked && '• '}
                        {sp.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Focus Muscles */}
              <div data-field="focus_muscles">
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '6px' }}>
                  عضلات التركيز والأولوية (اختر بحد أقصى عضلتين):
                </label>
                <FieldError name="focus_muscles" error={fieldError} />
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {[
                    { key: 'upper_chest', label: 'الصدر العلوي (Upper Chest)' },
                    { key: 'lats_width', label: 'عرض الظهر (Lats Width)' },
                    { key: 'side_delts', label: 'الكتف الجانبي (Side Delts)' },
                    { key: 'arms', label: 'الذراعين (Arms)' },
                    { key: 'glutes_legs', label: 'الجلوتس والأرجل (Glutes / Legs)' }
                  ].map((m) => {
                    const isChecked = focusMuscles.includes(m.key);
                    return (
                      <button 
                        key={m.key}
                        type="button"
                        onClick={() => {
                          if (isChecked) {
                            toggleArrayItem('focus_muscles', m.key);
                          } else if (focusMuscles.length < 2) {
                            toggleArrayItem('focus_muscles', m.key);
                          } else {
                            setFieldError({ field: 'focus_muscles', message: 'يمكنك اختيار عضلتين فقط كأولوية قصوى لضمان عدم الإجهاد العضلي.' });
                          }
                        }}
                        style={{
                          padding: '7px 14px',
                          borderRadius: '8px',
                          fontSize: '11.5px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: isChecked ? '1px solid #0F172A' : '1px solid #CBD5E1',
                          background: isChecked ? '#0F172A' : '#FFFFFF',
                          color: isChecked ? '#FFFFFF' : '#475569',
                          transition: 'all 0.15s ease'
                        }}
                      >
                        {isChecked && ''}
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Secure Media Upload Box */}
              <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '10px', padding: '14px 16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px' }}>
                  <Lock size={15} color="#16A34A" />
                  <strong style={{ fontSize: '12.5px', color: '#0F172A', fontWeight: 800 }}>
                    رفع صور القوام المشفرة (خاصة بالكوتش فقط):
                  </strong>
                </div>
                <p style={{ fontSize: '11.5px', color: '#64748B', margin: '0 0 12px 0', lineHeight: '1.5' }}>
                  تُرفع الصور بأمان تام وتُشفر على الخزينة السحابية لتقييم توزيع الدهون ونقاط الضعف العضلية (3 زوايا: أمامية، جانبية، خلفية).
                </p>

                <div style={{ background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: '6px', padding: '10px', marginBottom: '14px' }}>
                  <strong style={{ display: 'block', fontSize: '11.5px', color: '#1E3A8A', fontWeight: 700 }}>
                    الصور والتقارير قابلة للتخطي الآن، ويمكنك رفعها لاحقاً من داخل التطبيق أو إرسالها للكوتش.
                  </strong>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px', marginBottom: '14px' }}>
                  {[
                    { field: 'front_url', title: 'أمامية (Front)' },
                    { field: 'side_url', title: 'جانبية (Side)' },
                    { field: 'back_url', title: 'خلفية (Back)' }
                  ].map((angle) => {
                    const uploadedUrl = formData.media_uploads?.[angle.field];
                    return (
                      <div 
                        key={angle.field}
                        style={{
                          padding: uploadedUrl ? '8px' : '14px 8px',
                          background: '#FFFFFF',
                          border: uploadedUrl ? '1.5px solid #16A34A' : '1.5px dashed #CBD5E1',
                          borderRadius: '8px',
                          textAlign: 'center',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: '6px',
                          position: 'relative'
                        }}
                      >
                        {uploadedUrl ? (
                          <>
                            <div style={{ width: '100%', height: '90px', borderRadius: '6px', overflow: 'hidden', background: '#0F172A' }}>
                              <img 
                                src={uploadedUrl} 
                                alt={angle.title} 
                                style={{ width: '100%', height: '100%', objectFit: 'cover' }} 
                              />
                            </div>
                            <strong style={{ fontSize: '11px', color: '#0F172A', fontWeight: 800 }}>
                              {angle.title}
                            </strong>
                            <div style={{ display: 'flex', gap: '6px', width: '100%' }}>
                              <label style={{ flex: 1, padding: '4px 0', background: '#F1F5F9', border: '1px solid #CBD5E1', borderRadius: '6px', fontSize: '10.5px', fontWeight: 700, color: '#334155', cursor: 'pointer', textAlign: 'center' }}>
                                تغيير
                                <input 
                                  type="file" 
                                  accept="image/*" 
                                  style={{ display: 'none' }} 
                                  onChange={(e) => handleSingleMediaUpload(angle.field, e)} 
                                />
                              </label>
                              <button 
                                type="button" 
                                onClick={() => handleRemoveMedia(angle.field)}
                                style={{ padding: '4px 8px', background: '#FEE2E2', border: '1px solid #FCA5A5', borderRadius: '6px', color: '#DC2626', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </>
                        ) : (
                          <label style={{ cursor: 'pointer', width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
                            <Camera size={22} color="#94A3B8" />
                            <strong style={{ fontSize: '11.5px', color: '#0F172A' }}>{angle.title}</strong>
                            <span style={{ fontSize: '10.5px', color: '#16A34A', fontWeight: 700, padding: '2px 8px', background: '#ECFDF5', borderRadius: '6px' }}>
                              اختيار صورة
                            </span>
                            <input 
                              type="file" 
                              accept="image/*" 
                              style={{ display: 'none' }} 
                              onChange={(e) => handleSingleMediaUpload(angle.field, e)} 
                            />
                          </label>
                        )}
                      </div>
                    );
                  })}
                </div>

                <AttachError message={['front_url', 'side_url', 'back_url', 'inbody_report_url'].includes(attachError.where) ? attachError.message : ''} />

                {/* InBody Report Section */}
                <div style={{ borderTop: '1px solid #E2E8F0', paddingTop: '10px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                    <div>
                      <strong style={{ fontSize: '12px', color: '#0F172A', display: 'block' }}>
                        تقرير InBody أو فحص نسبة الدهون (اختياري):
                      </strong>
                      <span style={{ fontSize: '11px', color: '#64748B' }}>
                        إذا كان لديك فحص جهاز InBody أو DEXA حديث يمكنك إرفاقه هنا لمطابقة السوائل والكتلة العضلية.
                      </span>
                    </div>

                    {formData.media_uploads?.inbody_report_url ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontSize: '11px', color: '#16A34A', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          <CheckCircle2 size={14} />
                          تم إرفاق تقرير InBody
                        </span>
                        <button 
                          type="button" 
                          onClick={() => handleRemoveMedia('inbody_report_url')}
                          style={{ padding: '4px 8px', background: '#FEE2E2', border: '1px solid #FCA5A5', borderRadius: '6px', color: '#DC2626', cursor: 'pointer', fontSize: '11px', fontWeight: 700 }}
                        >
                          حذف
                        </button>
                      </div>
                    ) : (
                      <label style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '6px 14px',
                        borderRadius: '8px',
                        background: '#0F172A',
                        color: '#FFFFFF',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        cursor: 'pointer'
                      }}>
                        <Upload size={13} color="#C4952D" />
                        <span>إرفاق تقرير InBody</span>
                        <input 
                          type="file" 
                          accept="image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf"
                          style={{ display: 'none' }} 
                          onChange={(e) => handleSingleMediaUpload('inbody_report_url', e)} 
                        />
                      </label>
                    )}
                  </div>
                </div>
              </div>

              {submitError && (
                <div role="alert" style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', borderRadius: '8px', padding: '10px 12px', fontSize: '12px', fontWeight: 800, color: '#991B1B' }}>
                  {submitError}
                  {submitNeedsLogin && <div style={{ marginTop: '8px' }}><button type="button" onClick={goToLogin} style={loginButtonStyle}>تسجيل الدخول</button></div>}
                </div>
              )}

              {/* Submit Button */}
              <button 
                type="button" 
                onClick={handleSubmit}
                disabled={submitting}
                style={{
                  height: '46px',
                  borderRadius: '8px',
                  background: '#16A34A',
                  color: '#FFFFFF',
                  border: 'none',
                  fontSize: '14px',
                  fontWeight: 900,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  boxShadow: '0 4px 12px rgba(22, 163, 74, 0.25)',
                  transition: 'all 0.15s ease'
                }}
              >
                {submitting ? (
                  <span>جاري معالجة وإرسال الاستمارة...</span>
                ) : (
                  <>
                    <CheckCircle2 size={18} />
                    <span>إرسال الاستمارة واعتماد البيانات</span>
                  </>
                )}
              </button>

            </div>
          )}

          {/* Stepper Navigation Footer Buttons */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '24px', paddingTop: '16px', borderTop: '1px solid #F1F5F9' }}>
            <button 
              type="button" 
              onClick={() => setCurrentStep(p => Math.max(1, p - 1))}
              disabled={currentStep === 1}
              style={{
                height: '38px',
                padding: '0 18px',
                borderRadius: '6px',
                border: '1px solid #CBD5E1',
                background: '#FFFFFF',
                color: currentStep === 1 ? '#94A3B8' : '#0F172A',
                fontWeight: 700,
                fontSize: '12.5px',
                cursor: currentStep === 1 ? 'not-allowed' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <ChevronRight size={16} />
              <span>السابق</span>
            </button>

            {currentStep < 4 ? (
              <button 
                type="button" 
                onClick={() => goToStep(Math.min(4, currentStep + 1))}
                style={{
                  height: '38px',
                  padding: '0 22px',
                  borderRadius: '6px',
                  border: 'none',
                  background: '#0F172A',
                  color: '#FFFFFF',
                  fontWeight: 800,
                  fontSize: '12.5px',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  boxShadow: '0 2px 6px rgba(15, 23, 42, 0.25)',
                  transition: 'all 0.15s ease'
                }}
              >
                <span>التالي</span>
                <ChevronLeft size={16} />
              </button>
            ) : (
              <span style={{ fontSize: '11.5px', color: '#64748B', fontWeight: 800 }}>
                الخطوة الأخيرة (4 من 4)
              </span>
            )}
          </div>

        </div>

      </div>
    </div>
  );
}

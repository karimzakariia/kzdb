import React from 'react';
import { useNavigate } from 'react-router-dom';
import { resolveGoalLabelFromSources } from '../../../utils/goalLabel';
import CheckinHistorySection from './CheckinHistorySection';
import { 
  FileDown, 
  Zap, 
  Sparkles, 
  Droplets, 
  Clock, 
  Footprints, 
  Activity, 
  ShieldCheck, 
  ChevronLeft 
} from 'lucide-react';
import { getCaffeineCutoffTime } from '../../../utils/circadianLabTriggerEngine';

function formatPackageName(pkg) {
  if (!pkg) return 'باقة التدريب المخصص';
  const str = String(pkg).toUpperCase().trim();
  if (str.includes('MAX')) return 'باقة MAX (4 شهور)';
  if (str.includes('ELITE')) return 'باقة ELITE';
  if (str.includes('PRO')) return 'باقة برو';
  if (str.includes('VIP')) return 'باقة VIP';
  return pkg;
}

// B26-B (P12): the label of an activated emergency mode, from the
// adaptation the modal computed. Dining-out and rest-swap never set an
// active scenario — they act immediately — so they have no banner.
const ACTIVE_SCENARIO_LABEL_AR = {
  TRAVEL_MODE: 'وضع السفر مفعّل',
  SICKNESS_RECOVERY_MODE: 'وضع المرض والاستشفاء مفعّل',
  HIGH_STRESS_EXAM_MODE: 'وضع الضغط العالي مفعّل',
};

export default function PlanProfileTab({
  clientData,
  // B28 (P10 / C4 + P11 / C13 + P11 / C24): the full program object. The tab
  // derives the goal, the hydration range and the measurements from the
  // engine's own values in the program when no explicit prop is passed —
  // explicit props still win when a caller passes them directly.
  program = null,
  // The plan goal in full, resolved from the program when not passed
  // directly. Shown in the account card; null hides the row instead of
  // showing a guessed goal.
  goalLabel = null,
  // The engine's own hydration range string (e.g. "3.7 - 4.2 لتر/يوم").
  // When present it is the one water value shown here; otherwise the same
  // formula is computed locally from the weight.
  hydrationRange = null,
  // Body measurements for the profile card. Null means the plan does not
  // carry the measurement — it is hidden, never guessed.
  heightCm = null,
  ageYears = null,
  setEmergencyModalOpen,
  _setPdfModalOpen,
  // P1-B11: derived values passed in by the app shell. Both are optional:
  // missing means "غير محدد", never a fixed number.
  dailyStepsTarget = null,
  weightKg = null,
  // C38 (batch 25): the approved waist, written into the program on
  // check-in approval. Null hides the cell, never a guessed number.
  waistCm = null,
  // B32-P12 (C24): hips and neck, same chain as waist. The profile never
  // showed them at all, even though the served user object carries them.
  hipsCm = null,
  neckCm = null,
  activeScenario = null,
  setActiveScenario = null,
  // C46 (batch 29): the client's own check-in history rows, fetched by the
  // app shell from GET /api/v1/checkin/client/:code. Empty means none
  // submitted yet — the section renders its own empty state.
  checkins = []
}) {
  const navigate = useNavigate();

  if (!clientData) return null;

  // B28: derive from the program when the caller did not pass a value
  // directly. The engine's resolved goal is the source of truth, so a
  // recomposition goal never reads as plain fat loss here.
  const shownGoalLabel = goalLabel ?? (program ? resolveGoalLabelFromSources({
    effective_goal: program?.nutrition_program?.targets?.effective_goal,
    resolved_goal: program?.nutrition_program?.targets?.resolved_goal,
    goal_label: program?.client?.goal_label,
    primary_goal: program?.client?.primary_goal,
  }) : null);
  const shownHydrationRange = hydrationRange
    ?? program?.nutrition_program?.targets?.hydration?.recommended_range_liters ?? null;
  const shownHeightCm = heightCm ?? program?.client?.height_cm ?? null;
  const shownAgeYears = ageYears ?? program?.client?.age ?? null;
  // C38 (batch 25): the waist the approval wrote into the program.
  // B32-P12 (C24): a fresh client has no waist in the program yet — the
  // engine never stores circumferences — so the served user value (which
  // falls back to the intake) is consulted before the program sources.
  const shownWaistCm = waistCm ?? clientData?.waist_cm ?? program?.client?.waist_cm ?? program?.client_profile?.waist_cm ?? null;
  // B32-P12 (C24): hips and neck were never shown in the profile at all,
  // even though the served user object carries them. Same chain as waist;
  // a missing measurement stays hidden, never a guessed number.
  const shownHipsCm = hipsCm ?? clientData?.hips_cm ?? program?.client?.hips_cm ?? program?.client_profile?.hips_cm ?? null;
  const shownNeckCm = neckCm ?? clientData?.neck_cm ?? program?.client?.neck_cm ?? program?.client_profile?.neck_cm ?? null;

  const rawCode = String(clientData?.code || '').replace(/^#+/, '').replace(/^client[-_]?/i, '').trim();
  const caffeineCutoff = getCaffeineCutoffTime(clientData?.sleep_schedule?.bedtime_hour || clientData?.bedtime_hour || '23:00');
  const activeScenarioCalories = activeScenario?.nutrition_adjustment?.target_calories;
  const activeScenarioRationale = activeScenario?.nutrition_adjustment?.rationale_ar;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>

      {/* B26-B (P12): the activated emergency mode stays visible on the plan
          tab until the client clears it — before, the mode was stored and
          shown nowhere, so activating it changed nothing on screen. */}
      {activeScenario && (
        <div
          style={{
            background: '#FFFBEB',
            border: '1px solid #FDE68A',
            borderRight: '4px solid #F59E0B',
            borderRadius: '12px',
            padding: '12px 14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '4px'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
            <strong style={{ fontSize: '0.85rem', color: '#92400E' }}>
              {ACTIVE_SCENARIO_LABEL_AR[activeScenario.scenario_applied] || 'وضع طارئ مفعّل'}
            </strong>
            {typeof setActiveScenario === 'function' && (
              <button
                type="button"
                onClick={() => setActiveScenario(null)}
                style={{ background: 'transparent', border: 'none', color: '#B45309', fontSize: '0.72rem', fontWeight: 800, cursor: 'pointer', padding: '2px 4px' }}
              >
                إلغاء الوضع
              </button>
            )}
          </div>
          {activeScenarioCalories ? (
            <span style={{ fontSize: '0.76rem', color: '#78350F' }}>
              سعرات اليوم المعدّلة: {Number(activeScenarioCalories).toLocaleString()} سعرة
            </span>
          ) : null}
          {activeScenarioRationale ? (
            <span style={{ fontSize: '0.72rem', color: '#92400E', lineHeight: 1.5 }}>{activeScenarioRationale}</span>
          ) : null}
        </div>
      )}

      {/* 1. Subscription & Account Card */}
      <div 
        style={{
          background: '#FFFFFF',
          borderRadius: '16px',
          border: '1px solid #E2E8F0',
          padding: '16px',
          boxShadow: '0 1px 3px rgba(0, 0, 0, 0.03)'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div 
              style={{
                width: '42px',
                height: '42px',
                borderRadius: '12px',
                background: '#E0F2FE',
                border: '1px solid #BAE6FD',
                color: '#0284C7',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 900,
                fontSize: '0.95rem'
              }}
            >
              KZ
            </div>
            <div>
              <h2 style={{ fontSize: '0.96rem', fontWeight: 800, margin: 0, color: '#0F172A' }}>
                {clientData.name}
              </h2>
              <span style={{ fontSize: '0.72rem', color: '#64748B' }}>
                كود المشترك: #{rawCode || '882'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => navigate('/renew')}
            style={{
              background: '#FFFBEB',
              border: '1px solid #FDE68A',
              borderRadius: '8px',
              padding: '6px 10px',
              color: '#B45309',
              fontSize: '0.72rem',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              transition: 'all 0.15s ease'
            }}
          >
            <Sparkles size={13} style={{ color: '#D97706' }} />
            <span>تجديد الاشتراك</span>
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px' }}>
          <div style={{ background: '#F8FAFC', padding: '10px 12px', borderRadius: '10px', border: '1px solid #F1F5F9' }}>
            <span style={{ fontSize: '0.68rem', color: '#64748B', display: 'block' }}>نوع الباقة التدريبية</span>
            <strong style={{ fontSize: '0.82rem', color: '#0F172A', fontWeight: 800 }}>
              {formatPackageName(clientData.package)}
            </strong>
          </div>

          {/* B28 (P10 / C4): the plan goal, spelled in full — never the
              shortened "نزول دهون ووزن" for a recomposition plan. */}
          {shownGoalLabel ? (
            <div style={{ background: '#F8FAFC', padding: '10px 12px', borderRadius: '10px', border: '1px solid #F1F5F9' }}>
              <span style={{ fontSize: '0.68rem', color: '#64748B', display: 'block' }}>هدف الخطة</span>
              <strong style={{ fontSize: '0.82rem', color: '#0F172A', fontWeight: 800 }}>
                {shownGoalLabel}
              </strong>
            </div>
          ) : null}

          {/* P0-A14: streak card removed — no real-data streak source exists, so nothing is shown instead of a fake "1 day". */}
        </div>

        {/* B28 (P11 / C24): body measurements from the plan itself. The
            profile stage used to show no measurements at all. A missing
            measurement is hidden, never a guessed number. */}
        {(weightKg || shownHeightCm || shownAgeYears || shownWaistCm || shownHipsCm || shownNeckCm) ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', marginTop: '8px' }}>
            {weightKg && Number(weightKg) > 0 ? (
              <div style={{ background: '#F8FAFC', padding: '10px 12px', borderRadius: '10px', border: '1px solid #F1F5F9' }}>
                <span style={{ fontSize: '0.68rem', color: '#64748B', display: 'block' }}>الوزن</span>
                <strong style={{ fontSize: '0.82rem', color: '#0F172A', fontWeight: 800 }}>{Number(weightKg)} كجم</strong>
              </div>
            ) : null}
            {shownWaistCm && Number(shownWaistCm) > 0 ? (
              <div style={{ background: '#F8FAFC', padding: '10px 12px', borderRadius: '10px', border: '1px solid #F1F5F9' }}>
                <span style={{ fontSize: '0.68rem', color: '#64748B', display: 'block' }}>محيط الخصر</span>
                <strong style={{ fontSize: '0.82rem', color: '#0F172A', fontWeight: 800 }}>{Number(shownWaistCm)} سم</strong>
              </div>
            ) : null}
            {shownHipsCm && Number(shownHipsCm) > 0 ? (
              <div style={{ background: '#F8FAFC', padding: '10px 12px', borderRadius: '10px', border: '1px solid #F1F5F9' }}>
                <span style={{ fontSize: '0.68rem', color: '#64748B', display: 'block' }}>محيط الأرداف</span>
                <strong style={{ fontSize: '0.82rem', color: '#0F172A', fontWeight: 800 }}>{Number(shownHipsCm)} سم</strong>
              </div>
            ) : null}
            {shownNeckCm && Number(shownNeckCm) > 0 ? (
              <div style={{ background: '#F8FAFC', padding: '10px 12px', borderRadius: '10px', border: '1px solid #F1F5F9' }}>
                <span style={{ fontSize: '0.68rem', color: '#64748B', display: 'block' }}>محيط الرقبة</span>
                <strong style={{ fontSize: '0.82rem', color: '#0F172A', fontWeight: 800 }}>{Number(shownNeckCm)} سم</strong>
              </div>
            ) : null}
            {shownHeightCm && Number(shownHeightCm) > 0 ? (
              <div style={{ background: '#F8FAFC', padding: '10px 12px', borderRadius: '10px', border: '1px solid #F1F5F9' }}>
                <span style={{ fontSize: '0.68rem', color: '#64748B', display: 'block' }}>الطول</span>
                <strong style={{ fontSize: '0.82rem', color: '#0F172A', fontWeight: 800 }}>{Number(shownHeightCm)} سم</strong>
              </div>
            ) : null}
            {shownAgeYears && Number(shownAgeYears) > 0 ? (
              <div style={{ background: '#F8FAFC', padding: '10px 12px', borderRadius: '10px', border: '1px solid #F1F5F9' }}>
                <span style={{ fontSize: '0.68rem', color: '#64748B', display: 'block' }}>العمر</span>
                <strong style={{ fontSize: '0.82rem', color: '#0F172A', fontWeight: 800 }}>{Number(shownAgeYears)} سنة</strong>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* 2. Official Documents & Daily Flexibility Actions */}
      <div 
        style={{
          background: '#FFFFFF',
          borderRadius: '16px',
          border: '1px solid #E2E8F0',
          padding: '16px',
          boxShadow: '0 1px 3px rgba(0, 0, 0, 0.03)'
        }}
      >
        <strong style={{ fontSize: '0.84rem', color: '#0F172A', fontWeight: 800, display: 'block', marginBottom: '10px' }}>
          الوثائق التنفيذية وإدارة الظروف
        </strong>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {/* Download Master PDF */}
          <button
            type="button"
            onClick={() => {
              window.open(`/program-pdf?code=${encodeURIComponent(rawCode || '1')}`, '_blank');
            }}
            style={{
              background: '#F0F9FF',
              border: '1px solid #BAE6FD',
              borderRadius: '10px',
              padding: '10px 14px',
              color: '#0284C7',
              fontSize: '0.78rem',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              transition: 'all 0.15s ease'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <FileDown size={17} />
              <div style={{ textAlign: 'right' }}>
                <span style={{ display: 'block', lineHeight: 1.2 }}>تحميل وطباعة الخطة التنفيذية (PDF)</span>
                <span style={{ fontSize: '0.66rem', color: '#0369A1', fontWeight: 500 }}>نسخة الوثيقة الشاملة لكافة الجداول والوجبات</span>
              </div>
            </div>
            <ChevronLeft size={16} />
          </button>

          {/* Daily Flexibility Button */}
          <button
            type="button"
            onClick={() => setEmergencyModalOpen(true)}
            style={{
              background: '#F8FAFC',
              border: '1px solid #E2E8F0',
              borderRadius: '10px',
              padding: '10px 14px',
              color: '#334155',
              fontSize: '0.78rem',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              transition: 'all 0.15s ease'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Zap size={17} style={{ color: '#F59E0B' }} />
              <div style={{ textAlign: 'right' }}>
                <span style={{ display: 'block', lineHeight: 1.2 }}>مرونة اليوم (الظروف الطارئة)</span>
                <span style={{ fontSize: '0.66rem', color: '#64748B', fontWeight: 500 }}>تكييف الخطة مع السفر، العزومات، أو الإجهاد</span>
              </div>
            </div>
            <ChevronLeft size={16} />
          </button>
        </div>
      </div>

      {/* 3. Daily Health & Circadian Blueprint (المؤشرات الحيوية اليومية) */}
      <div 
        style={{
          background: '#FFFFFF',
          borderRadius: '16px',
          border: '1px solid #E2E8F0',
          padding: '16px',
          boxShadow: '0 1px 3px rgba(0, 0, 0, 0.03)'
        }}
      >
        <strong style={{ fontSize: '0.84rem', color: '#0F172A', fontWeight: 800, display: 'block', marginBottom: '4px' }}>
          المؤشرات الحيوية ونمط الحياة اليومي
        </strong>
        <span style={{ fontSize: '0.68rem', color: '#64748B', display: 'block', marginBottom: '12px' }}>
          معايير فسيولوجية لدعم الهضم والتمثيل الغذائي وجودة النوم
        </span>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {/* Water */}
          <div 
            style={{
              background: '#F0F9FF',
              border: '1px solid #BAE6FD',
              borderRadius: '10px',
              padding: '10px 12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Droplets size={16} style={{ color: '#0284C7', flexShrink: 0 }} />
              <div>
                <strong style={{ fontSize: '0.76rem', color: '#0369A1', display: 'block' }}>معدل الترطيب والماء المستهدف</strong>
                <span style={{ fontSize: '0.66rem', color: '#64748B' }}>موزعة بانتظام على مدار ساعات الاستيقاظ</span>
              </div>
            </div>
            <strong style={{ fontSize: '0.82rem', color: '#0284C7', fontWeight: 800 }}>
              {shownHydrationRange
                ? `${shownHydrationRange} (محسوبة من الوزن)`
                : (weightKg && Number(weightKg) > 0
                  ? `${(Number(weightKg) * 0.040).toFixed(1)} - ${(Number(weightKg) * 0.040 + 0.5).toFixed(1)} لتر/اليوم (محسوبة من الوزن)`
                  : 'غير محدد')}
            </strong>
          </div>

          {/* Caffeine */}
          <div 
            style={{
              background: '#F8FAFC',
              border: '1px solid #E2E8F0',
              borderRadius: '10px',
              padding: '10px 12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Clock size={16} style={{ color: '#D97706', flexShrink: 0 }} />
              <div>
                <strong style={{ fontSize: '0.76rem', color: '#0F172A', display: 'block' }}>ميقات إيقاف الكافيين والمنبهات</strong>
                <span style={{ fontSize: '0.66rem', color: '#64748B' }}>قبل موعد النوم بـ {caffeineCutoff.buffer_hours} ساعات لحماية مرحلة النوم العميق</span>
              </div>
            </div>
            <strong style={{ fontSize: '0.82rem', color: '#92400E', fontWeight: 800 }}>{caffeineCutoff.caffeine_cutoff_display_ar.replace('الساعة ', '')}</strong>
          </div>

          {/* Activity / Steps */}
          <div 
            style={{
              background: '#F8FAFC',
              border: '1px solid #E2E8F0',
              borderRadius: '10px',
              padding: '10px 12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Footprints size={16} style={{ color: '#059669', flexShrink: 0 }} />
              <div>
                <strong style={{ fontSize: '0.76rem', color: '#0F172A', display: 'block' }}>النشاط الحركي اليومي (NEAT)</strong>
                <span style={{ fontSize: '0.66rem', color: '#64748B' }}>لتعزيز حساسية الأنسولين وصحة القلب والأوعية الدموية</span>
              </div>
            </div>
            <strong style={{ fontSize: '0.82rem', color: '#059669', fontWeight: 800 }}>
              {dailyStepsTarget == null
                ? 'غير محدد'
                : (typeof dailyStepsTarget === 'number'
                  ? `${dailyStepsTarget.toLocaleString()} خطوة`
                  : String(dailyStepsTarget))}
            </strong>
          </div>

          {/* Fasting Protocol Badge if active */}
          {clientData.fastingProfile && (clientData.fastingProfile.isCoptic || clientData.fastingProfile.isIntermittent || clientData.fastingProfile.isRamadan) && (
            <div 
              style={{
                background: '#F5F3FF',
                border: '1px solid #DDD6FE',
                borderRadius: '10px',
                padding: '10px 12px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <ShieldCheck size={16} style={{ color: '#7C3AED', flexShrink: 0 }} />
                <div>
                  <strong style={{ fontSize: '0.76rem', color: '#6D28D9', display: 'block' }}>بروتوكول الصيام النشط</strong>
                  <span style={{ fontSize: '0.66rem', color: '#64748B' }}>
                    {clientData.fastingProfile.isCoptic 
                      ? (clientData.fastingProfile.christianFastingStyle === 'STRICT_VEGAN' ? 'صيام نباتي كامل' : 'صيام مع أسماك')
                      : (clientData.fastingProfile.isRamadan ? 'صيام شهر رمضان' : `صيام متقطع (${clientData.fastingProfile.intermittentBadge?.label || '16/8'})`)}
                  </span>
                </div>
              </div>
              <span style={{ fontSize: '0.7rem', color: '#6D28D9', fontWeight: 800, background: '#EDE9FE', padding: '2px 8px', borderRadius: '6px' }}>
                مفعل
              </span>
            </div>
          )}
        </div>
      </div>

      {/* 4. Weekly Check-in & Measurements Card */}
      <div 
        style={{
          background: '#FFFFFF',
          borderRadius: '16px',
          border: '1px solid #E2E8F0',
          padding: '16px',
          boxShadow: '0 1px 3px rgba(0, 0, 0, 0.03)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
          <div style={{ width: '32px', height: '32px', borderRadius: '8px', background: '#ECFDF5', border: '1px solid #A7F3D0', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#059669' }}>
            <Activity size={18} />
          </div>
          <div>
            <strong style={{ fontSize: '0.84rem', color: '#0F172A', fontWeight: 800, display: 'block' }}>
              المتابعة الأسبوعية وتحديث القياسات
            </strong>
            <span style={{ fontSize: '0.68rem', color: '#64748B' }}>
              تسجيل الوزن الأسبوعي وصور التطور للتقييم والتعديل
            </span>
          </div>
        </div>

        <p style={{ fontSize: '0.72rem', color: '#475569', margin: '0 0 12px 0', lineHeight: 1.4 }}>
          يتم مراجعة استجابة جسمك أسبوعياً لتعديل السعرات، الأحمال التدريبية، ونسب المغذيات وفق معدل النزول أو البناء الفعلي.
        </p>

        <button
          type="button"
          onClick={() => {
            navigate(rawCode ? `/check-in?code=${encodeURIComponent(rawCode)}` : '/check-in');
          }}
          style={{
            width: '100%',
            background: '#0284C7',
            color: '#FFFFFF',
            border: 'none',
            borderRadius: '10px',
            padding: '10px 14px',
            fontSize: '0.78rem',
            fontWeight: 800,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
            transition: 'all 0.15s ease'
          }}
        >
          <span>الانتقال لنموذج فحص المتابعة (Check-in)</span>
          <ChevronLeft size={16} />
        </button>
      </div>

      {/* 5. Check-in history (C46, batch 29): every check-in the client
          submitted, newest first — approved ones and pending ones. The
          re-test found no history section anywhere on the client side, so
          an approved check-in showed nowhere. */}
      <CheckinHistorySection checkins={checkins} />

    </div>
  );
}

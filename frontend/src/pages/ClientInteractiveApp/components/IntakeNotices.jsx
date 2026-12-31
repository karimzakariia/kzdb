// The client app's screens about the intake form: what is still to be done before, or beside, the plan.
import React, { useState, useEffect } from 'react';
import { API_BASE } from '../../../config/api.js';

// What the pending screens say when the client still has something to do in the intake form.
const INTAKE_NOTICES = {
  NOT_SUBMITTED: {
    badge: 'الاستمارة لم تكتمل',
    title: 'استكمل الاستمارة',
    desc: 'لم تصل استمارتك للكوتش بعد. أكمل بياناتك وأرسلها علشان يبدأ في تجهيز خطتك.',
    buttonLabel: 'استكمل الاستمارة',
  },
  REOPENED: {
    badge: 'مطلوب تحديث',
    title: 'الكوتش طلب تحديث استمارتك',
    desc: 'راجع إجاباتك السابقة، عدّل ما تغيّر، وأرسلها من جديد.',
    buttonLabel: 'تحديث الاستمارة',
  },
};

/** 'NOT_SUBMITTED' | 'SUBMITTED' | 'REOPENED' from the profile, or null when it is not known. */
export function useIntakeStatus() {
  const [status, setStatus] = useState(null);
  useEffect(() => {
    let cancelled = false;
    const read = () => Promise.resolve(fetch(`${API_BASE}/api/v1/auth/profile`, { cache: 'no-store' }))
      .then((res) => (res?.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        // A coach previewing a client has no intake of their own.
        if (data.user?.role && data.user.role !== 'CLIENT') return;
        setStatus(data.user?.intake_status || data.intake_status || null);
      })
      .catch(() => {});
    read();
    window.addEventListener('focus', read);
    return () => { cancelled = true; window.removeEventListener('focus', read); };
  }, []);
  return status;
}

export function PendingPlanNotice({ intakeStatus, onNavigate, ...pending }) {
  const { badge, badgeBg, badgeColor, title, desc, buttonLabel = 'استعراض وتعديل استمارة التقييم' } = { ...pending, ...INTAKE_NOTICES[intakeStatus] };
  return (
    <div style={{ background: '#FFFFFF', borderRadius: '16px', padding: '32px 20px', textAlign: 'center', border: '1px solid #E2E8F0', boxShadow: '0 4px 12px rgba(15, 23, 42, 0.04)', margin: '12px 0' }}>
      <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: '6px 14px', borderRadius: '9999px', background: badgeBg, color: badgeColor, fontSize: '12px', fontWeight: 700, marginBottom: '14px' }}>
        {badge}
      </div>
      <h3 style={{ fontSize: '16px', fontWeight: 800, color: '#0F172A', marginBottom: '10px' }}>{title}</h3>
      <p style={{ fontSize: '13px', color: '#64748B', lineHeight: 1.6, marginBottom: '20px' }}>{desc}</p>
      <button type="button" onClick={onNavigate} style={{ padding: '10px 22px', borderRadius: '8px', background: '#0F172A', color: '#FFFFFF', fontWeight: 700, fontSize: '13px', border: 'none', cursor: 'pointer' }}>
        {buttonLabel}
      </button>
    </div>
  );
}

export function IntakeReopenedBanner({ onNavigate }) {
  return (
    <div data-testid="intake-reopened" style={{ background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '10px', padding: '10px 12px', marginBottom: '12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
      <span style={{ fontSize: '12px', color: '#92400E', fontWeight: 700 }}>الكوتش طلب تحديث استمارتك</span>
      <button type="button" onClick={onNavigate} style={{ fontSize: '12px', fontWeight: 800, borderRadius: '8px', padding: '6px 12px', cursor: 'pointer', background: '#B45309', color: '#FFFFFF', border: 'none' }}>تحديث الاستمارة</button>
    </div>
  );
}

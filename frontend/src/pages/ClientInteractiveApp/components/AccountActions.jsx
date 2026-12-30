import React, { useState } from 'react';
import { API_BASE } from '../../../config/api.js';
import { usePublicSettings, whatsappLink } from '../utils/publicSettings.js';
import { logoutClient } from '../utils/clientSession.js';
import { isCoachPreview } from '../utils/clientIdentity.js';

const button = { width: '100%', boxSizing: 'border-box', padding: '10px 14px', borderRadius: '10px', fontSize: '13px', fontWeight: 800, cursor: 'pointer', textAlign: 'center', textDecoration: 'none', border: '1px solid #CBD5E1', background: '#FFFFFF', color: '#0F172A', display: 'block' };
const input = { width: '100%', boxSizing: 'border-box', height: '40px', borderRadius: '8px', border: '1px solid #CBD5E1', padding: '0 10px', fontSize: '13px' };

export function ChangePasswordForm() {
  const [values, setValues] = useState({ current: '', next: '', confirm: '' });
  const [status, setStatus] = useState(null);
  const [saving, setSaving] = useState(false);
  const set = (key) => (e) => setValues((v) => ({ ...v, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    if (values.next.length < 8) return setStatus({ ok: false, text: 'يجب ألا تقل كلمة المرور الجديدة عن 8 أحرف.' });
    if (values.next !== values.confirm) return setStatus({ ok: false, text: 'كلمتا المرور غير متطابقتين.' });
    setSaving(true);
    setStatus(null);
    try {
      const res = await fetch(`${API_BASE}/api/v1/auth/change-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ current_password: values.current, new_password: values.next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatus({ ok: false, text: data.error || 'تعذر تغيير كلمة المرور.' });
      } else {
        // The old session was revoked: keep this device signed in with the new one.
        if (data.token) {
          localStorage.setItem('token', data.token);
          localStorage.setItem('kz_client_token', data.token);
        }
        setValues({ current: '', next: '', confirm: '' });
        setStatus({ ok: true, text: 'تم تغيير كلمة المرور.' });
      }
    } catch {
      setStatus({ ok: false, text: 'تعذر الاتصال بالخادم. حاول مرة أخرى.' });
    } finally {
      setSaving(false);
    }
    return undefined;
  };

  return (
    <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <input type="password" name="current_password" aria-label="كلمة المرور الحالية" placeholder="كلمة المرور الحالية" autoComplete="current-password" value={values.current} onChange={set('current')} style={input} />
      <input type="password" name="new_password" aria-label="كلمة المرور الجديدة" placeholder="كلمة المرور الجديدة (8 أحرف على الأقل)" autoComplete="new-password" value={values.next} onChange={set('next')} style={input} />
      <input type="password" name="confirm_password" aria-label="تأكيد كلمة المرور الجديدة" placeholder="تأكيد كلمة المرور الجديدة" autoComplete="new-password" value={values.confirm} onChange={set('confirm')} style={input} />
      <button type="submit" disabled={saving} style={{ ...button, background: '#0F172A', color: '#FFFFFF', border: 'none' }}>{saving ? 'جاري الحفظ...' : 'حفظ كلمة المرور'}</button>
      {status && <p role="status" style={{ margin: 0, fontSize: '12px', fontWeight: 700, color: status.ok ? '#166534' : '#B91C1C' }}>{status.text}</p>}
    </form>
  );
}

export default function AccountActions() {
  const settings = usePublicSettings();
  const [showPassword, setShowPassword] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const link = whatsappLink(settings?.whatsappNumber);
  return (
    <div style={{ background: '#FFFFFF', borderRadius: '16px', border: '1px solid #E2E8F0', padding: '16px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <strong style={{ fontSize: '0.84rem', color: '#0F172A', fontWeight: 800 }}>الحساب والتواصل</strong>
      {link && <a href={link} target="_blank" rel="noopener noreferrer" style={{ ...button, background: '#16A34A', color: '#FFFFFF', border: 'none' }}>تواصل مع الكوتش على واتساب</a>}
      {!isCoachPreview() && (
        <button type="button" onClick={() => setShowPassword((v) => !v)} aria-expanded={showPassword} style={button}>تغيير كلمة المرور</button>
      )}
      {showPassword && <ChangePasswordForm />}
      <button type="button" disabled={leaving} onClick={() => { setLeaving(true); logoutClient(); }} style={{ ...button, color: '#B91C1C', border: '1px solid #FECACA' }}>
        {leaving ? 'جاري الخروج...' : 'تسجيل الخروج'}
      </button>
    </div>
  );
}

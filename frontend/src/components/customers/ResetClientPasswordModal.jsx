import React, { useState } from 'react';
import { X, KeyRound, Copy, Check, AlertTriangle, Loader2 } from 'lucide-react';
import { API_BASE } from '../../config/api';
import { csrfHeaders } from '../../utils/csrfToken.js';

// Batch 37 item 1: coach reset of a client password. The server generates
// the temporary password; it is shown here exactly once and kept only in
// component state — closing the modal destroys it, and it is never
// written to browser storage. Confirmation is typing the client code.
export default function ResetClientPasswordModal({ client, onClose }) {
  const [confirmation, setConfirmation] = useState('');
  const [temporary, setTemporary] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!client) return null;

  const cleanCode = String(client.client_code || client.id || '').replace(/^client[-_]?/i, '');
  const phoneTail = String(client.phone_number || '').replace(/\D/g, '').slice(-4);
  const confirmed = confirmation.trim().replace(/^#+/, '').replace(/^client[-_]?/i, '') === cleanCode;

  const handleClose = () => {
    setTemporary('');
    setConfirmation('');
    setError('');
    onClose();
  };

  const handleReset = async () => {
    if (!confirmed || isLoading) return;
    setIsLoading(true);
    setError('');
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API_BASE}/api/v1/auth/reset-client-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(await csrfHeaders(API_BASE)),
        },
        body: JSON.stringify({
          user_id: client.id,
          confirmation_client_code: confirmation.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.temporary_password) {
        setTemporary(data.temporary_password);
        setExpiresAt(data.expires_at || '');
      } else {
        setError(data.error || 'تعذر تصفير كلمة المرور. حاول مرة أخرى.');
      }
    } catch {
      setError('تعذر الاتصال بالخادم. يرجى التحقق من اتصال الإنترنت والمحاولة مرة أخرى.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(temporary);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('تعذر النسخ التلقائي. انسخ كلمة المرور المؤقتة يدوياً قبل قفل النافذة.');
    }
  };

  return (
    <div
      dir="rtl"
      style={{
        position: 'fixed', inset: 0, zIndex: 10000,
        background: 'rgba(15, 23, 42, 0.5)', backdropFilter: 'blur(3px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px',
      }}
      onClick={(e) => { if (e.target === e.currentTarget) handleClose(); }}
    >
      <div style={{
        width: '100%', maxWidth: '440px', background: '#FFFFFF', borderRadius: '16px',
        padding: '22px', boxShadow: '0 16px 40px rgba(15, 23, 42, 0.18)',
        display: 'flex', flexDirection: 'column', gap: '14px',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#101828', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <KeyRound size={18} color="#673DE6" />
            تصفير كلمة مرور العميل
          </h3>
          <button type="button" onClick={handleClose} aria-label="قفل" style={{
            background: '#F2F4F7', border: 'none', borderRadius: '8px', width: '32px', height: '32px',
            display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#344054',
          }}>
            <X size={16} />
          </button>
        </div>

        <p style={{ margin: 0, fontSize: '13px', color: '#475467', lineHeight: 1.7 }}>
          العميل: <strong>{client.full_name || client.name || 'مشترك'}</strong>
          {' — '}الكود: <strong dir="ltr">{cleanCode}</strong>
          {phoneTail ? <> — آخر أرقام الهاتف: <strong dir="ltr">{phoneTail}</strong></> : null}
        </p>

        {!temporary ? (
          <>
            <p style={{ margin: 0, fontSize: '13px', color: '#475467', lineHeight: 1.7 }}>
              سيولّد الخادم كلمة مرور مؤقتة من 16 حرفاً صالحة 48 ساعة، وتتلغي كل جلسات العميل الحالية
              وتوكنات إشعارات أجهزته، وسيُجبر على اختيار كلمة مرور جديدة قبل فتح أي جلسة.
            </p>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#101828', marginBottom: '6px' }}>
                اكتب كود العميل للتأكيد
              </label>
              <input
                type="text"
                value={confirmation}
                onChange={(e) => setConfirmation(e.target.value)}
                placeholder={cleanCode}
                dir="ltr"
                style={{
                  width: '100%', height: '44px', borderRadius: '10px', border: '1px solid #D0D5DD',
                  background: '#F9FAFB', padding: '0 14px', fontSize: '15px', fontWeight: 800,
                  textAlign: 'center', outline: 'none', boxSizing: 'border-box',
                }}
              />
            </div>
            {error && (
              <div style={{ background: '#FFF1F0', border: '1px solid #FFCCC7', borderRadius: '10px', padding: '10px 12px', fontSize: '12px', color: '#B42318', fontWeight: 700 }}>
                {error}
              </div>
            )}
            <button
              type="button"
              onClick={handleReset}
              disabled={!confirmed || isLoading}
              style={{
                height: '46px', borderRadius: '10px', border: 'none',
                background: confirmed && !isLoading ? '#B42318' : '#EAECF0',
                color: confirmed && !isLoading ? '#FFFFFF' : '#98A2B3',
                fontSize: '14px', fontWeight: 800,
                cursor: confirmed && !isLoading ? 'pointer' : 'not-allowed',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
              }}
            >
              {isLoading ? <Loader2 size={16} className="animate-spin" /> : <KeyRound size={16} />}
              تصفير كلمة المرور
            </button>
          </>
        ) : (
          <>
            <div style={{
              background: '#FFFAEB', border: '1px solid #FEDF89', borderRadius: '12px',
              padding: '12px', display: 'flex', gap: '8px', alignItems: 'flex-start',
              fontSize: '12.5px', color: '#B54708', fontWeight: 700, lineHeight: 1.7,
            }}>
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
              <span>
                كلمة المرور المؤقتة تظهر مرة واحدة فقط ولن يمكن استرجاعها بعد قفل النافذة.
                صلاحيتها 48 ساعة{expiresAt ? ` (حتى ${new Date(expiresAt).toLocaleString('ar-EG')})` : ''}،
                وسيُجبر العميل على تغييرها قبل فتح أي جلسة.
              </span>
            </div>
            <div dir="ltr" style={{
              background: '#F9FAFB', border: '1px dashed #D0D5DD', borderRadius: '12px',
              padding: '14px', textAlign: 'center', fontSize: '20px', fontWeight: 800,
              letterSpacing: '1px', color: '#101828', fontFamily: "'Inter', monospace",
              userSelect: 'all', wordBreak: 'break-all',
            }}>
              {temporary}
            </div>
            {error && (
              <div style={{ background: '#FFF1F0', border: '1px solid #FFCCC7', borderRadius: '10px', padding: '10px 12px', fontSize: '12px', color: '#B42318', fontWeight: 700 }}>
                {error}
              </div>
            )}
            <button
              type="button"
              onClick={handleCopy}
              style={{
                height: '46px', borderRadius: '10px', border: 'none', background: '#673DE6',
                color: '#FFFFFF', fontSize: '14px', fontWeight: 800, cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
              }}
            >
              {copied ? <Check size={16} /> : <Copy size={16} />}
              {copied ? 'اتنسخت' : 'نسخ كلمة المرور المؤقتة'}
            </button>
            <button
              type="button"
              onClick={handleClose}
              style={{
                height: '44px', borderRadius: '10px', border: '1px solid #D0D5DD', background: '#FFFFFF',
                color: '#344054', fontSize: '13px', fontWeight: 800, cursor: 'pointer',
              }}
            >
              قفل النافذة ومسح كلمة المرور من الشاشة
            </button>
          </>
        )}
      </div>
    </div>
  );
}

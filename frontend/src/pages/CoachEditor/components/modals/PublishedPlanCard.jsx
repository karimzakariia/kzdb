import React, { useState } from 'react';
import { buildClientLinks } from '../../../../utils/clientLinks';
import { generateWhatsAppUrl } from '../../../../utils/whatsappRemindersEngine';

/** Shown after a successful publish: tell the client, copy the app link, or go back. */
export default function PublishedPlanCard({ plan, onBack, onClose }) {
  const [copied, setCopied] = useState('');
  if (!plan) return null;

  const appUrl = buildClientLinks(plan.clientCode, window.location.origin).app_url;
  const message = `أهلاً يا ${plan.clientName || 'بطل'}، خطتك الجديدة اتعتمدت وبقت جاهزة على التطبيق: ${appUrl}`;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopied('تم نسخ الرابط');
    } catch {
      setCopied(appUrl);
    }
  };

  const button = { width: '100%', padding: '10px 12px', borderRadius: '9999px', fontWeight: 800, fontSize: '12.5px', cursor: 'pointer', border: '1px solid #CBD5E1', background: '#FFFFFF', color: '#0F172A' };

  return (
    <div
      dir="rtl"
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 99998, padding: '16px' }}
    >
      <div
        role="dialog"
        aria-label="تم نشر الخطة"
        onClick={(e) => e.stopPropagation()}
        style={{ background: '#FFFFFF', borderRadius: '24px', maxWidth: '380px', width: '100%', padding: '18px 20px', boxShadow: '0 20px 40px rgba(15, 23, 42, 0.18)', display: 'flex', flexDirection: 'column', gap: '8px' }}
      >
        <strong style={{ display: 'block', fontSize: '14px', color: '#0F172A' }}>تم اعتماد الخطة ونشرها</strong>
        <p style={{ fontSize: '12px', color: '#475569', margin: '0 0 6px 0' }}>
          الخطة ظاهرة الآن في تطبيق {plan.clientName || 'المتدرب'}.
        </p>
        <button
          type="button"
          onClick={() => window.open(generateWhatsAppUrl(plan.phone || '', message), '_blank')}
          style={{ ...button, border: 'none', background: '#16A34A', color: '#FFFFFF' }}
        >
          إبلاغ العميل على واتساب
        </button>
        <button type="button" onClick={copyLink} style={button}>نسخ رابط التطبيق</button>
        {copied && <span style={{ fontSize: '11px', color: '#475569', textAlign: 'center', wordBreak: 'break-all' }}>{copied}</span>}
        <button type="button" onClick={onBack} style={button}>العودة للوحة القيادة</button>
      </div>
    </div>
  );
}

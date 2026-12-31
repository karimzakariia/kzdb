import React from 'react';
import { useNavigate } from 'react-router-dom';
import { usePublicSettings, whatsappLink } from '../utils/publicSettings.js';
import { logoutClient } from '../utils/clientSession.js';

export function formatSubscriptionDate(value) {
  const d = value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('ar-EG', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'long', year: 'numeric' });
}

export function daysText(days) {
  if (days === 0) return 'اليوم هو آخر يوم في اشتراكك';
  if (days === 1) return 'باقي يوم واحد على انتهاء اشتراكك';
  if (days === 2) return 'باقي يومان على انتهاء اشتراكك';
  return `باقي ${days} ${days >= 3 && days <= 10 ? 'أيام' : 'يوم'} على انتهاء اشتراكك`;
}

const primary = { display: 'block', width: '100%', boxSizing: 'border-box', padding: '12px', borderRadius: '10px', border: 'none', fontSize: '13px', fontWeight: 800, cursor: 'pointer', textAlign: 'center', textDecoration: 'none', background: '#0F172A', color: '#FFFFFF' };
const whatsappStyle = { ...primary, background: '#16A34A' };
const secondary = { ...primary, background: '#FFFFFF', color: '#475569', border: '1px solid #CBD5E1' };

/** Quiet bar for the last 7 days of a subscription. */
export function SubscriptionBanner({ subscription }) {
  const navigate = useNavigate();
  const settings = usePublicSettings();
  const days = subscription?.days_remaining;
  if (!Number.isInteger(days) || days < 0 || days > 7 || !['ACTIVE', 'EXPIRING_SOON'].includes(subscription.status)) return null;
  const link = whatsappLink(settings?.whatsappNumber, 'أريد تجديد اشتراكي');
  const small = { fontSize: '12px', fontWeight: 800, borderRadius: '8px', padding: '6px 12px', cursor: 'pointer', textDecoration: 'none' };
  return (
    <div data-testid="subscription-banner" style={{ margin: '10px 16px 0', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '10px', padding: '10px 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
      <span style={{ fontSize: '12px', color: '#92400E', fontWeight: 700 }}>{daysText(days)}</span>
      <span style={{ display: 'inline-flex', gap: '6px' }}>
        <button type="button" onClick={() => navigate('/renew')} style={{ ...small, background: '#B45309', color: '#FFFFFF', border: 'none' }}>تجديد</button>
        {link && <a href={link} target="_blank" rel="noopener noreferrer" style={{ ...small, background: '#FFFFFF', color: '#166534', border: '1px solid #BBF7D0' }}>واتساب</a>}
      </span>
    </div>
  );
}

/** The whole app when the subscription is expired or frozen. */
export function SubscriptionLockScreen({ subscription }) {
  const navigate = useNavigate();
  const settings = usePublicSettings();
  const frozen = subscription?.status === 'FROZEN';
  const endDate = formatSubscriptionDate(subscription?.end_date);
  const link = whatsappLink(settings?.whatsappNumber, frozen ? 'اشتراكي مجمد وأريد الاستفسار' : 'انتهى اشتراكي وأريد التجديد');
  return (
    <div dir="rtl" style={{ minHeight: '100vh', background: '#F1F5F9', display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '24px 16px' }}>
      <div style={{ width: '100%', maxWidth: '440px', background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '16px', padding: '24px 20px', display: 'flex', flexDirection: 'column', gap: '12px', textAlign: 'center' }}>
        <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 900, color: '#0F172A' }}>
          {frozen ? 'اشتراكك مجمّد مؤقتاً' : 'انتهى اشتراكك'}
        </h2>
        <p style={{ margin: 0, fontSize: '13px', color: '#475569', lineHeight: 1.7 }}>
          {frozen
            ? 'خطتك محفوظة كما هي. تواصل مع الكوتش لإعادة تفعيل الاشتراك.'
            : `${endDate ? `انتهى اشتراكك يوم ${endDate}. ` : ''}بياناتك محفوظة، وتعود خطتك بعد تأكيد الكوتش للتجديد.`}
        </p>
        {!frozen && settings?.packages.length > 0 && (
          <ul data-testid="lock-packages" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {settings.packages.map((p) => (
              <li key={p.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '10px', padding: '10px 12px', fontSize: '13px' }}>
                <span style={{ fontWeight: 700, color: '#0F172A', textAlign: 'right', minWidth: 0 }}>
                  {p.name_ar || p.name_en}
                  <span style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: '#64748B' }}>
                    {[p.total_days ? `${p.total_days} يوماً` : '', p.offer_label || ''].filter(Boolean).join(' - ')}
                  </span>
                </span>
                <strong style={{ color: '#166534', whiteSpace: 'nowrap' }}>{Number(p.renewal_price_egp ?? p.price_egp).toLocaleString('en-US')} ج.م</strong>
              </li>
            ))}
          </ul>
        )}
        {!frozen && <button type="button" onClick={() => navigate('/renew')} style={primary}>تجديد الاشتراك</button>}
        {link && <a href={link} target="_blank" rel="noopener noreferrer" style={whatsappStyle}>تواصل مع الكوتش على واتساب</a>}
        <button type="button" onClick={() => logoutClient()} style={secondary}>تسجيل الخروج</button>
      </div>
    </div>
  );
}

import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  Crown,
  Copy,
  Check,
  MessageCircle,
  User
} from 'lucide-react';
import { API_BASE } from '../config/api';
import { usePublicSettings, whatsappLink } from './ClientInteractiveApp/utils/publicSettings';

const renewalPriceOf = (p) => Number(p.renewal_price_egp ?? p.price_egp);

export default function ClientOnlineRenewal() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryCode = searchParams.get('code') || searchParams.get('user_id') || '';

  const storedCode = localStorage.getItem('kz_client_code') || localStorage.getItem('client_code') || '';
  const initialCode = queryCode || storedCode || '';

  const [clientCode, setClientCode] = useState(initialCode);
  const [clientName, setClientName] = useState('');
  const [selectedTier, setSelectedTier] = useState('MAX'); // MAX | ELITE
  const [selectedPackageId, setSelectedPackageId] = useState(null);
  const [paymentMethod, setPaymentMethod] = useState(null); // INSTAPAY | BANK
  const [refNumber, setRefNumber] = useState('');
  const [copiedField, setCopiedField] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittedSuccess, setSubmittedSuccess] = useState(false);

  const settings = usePublicSettings();
  const coachName = settings?.coachName || 'كريم زكريا';
  const packages = settings?.packages || [];
  const tiers = ['MAX', 'ELITE'].filter((tier) => packages.some((p) => p.tier === tier));
  const tier = tiers.includes(selectedTier) ? selectedTier : tiers[0];
  const tierPackages = packages.filter((p) => p.tier === tier);
  const selected = tierPackages.find((p) => p.id === selectedPackageId)
    || tierPackages.find((p) => p.is_featured) || tierPackages[0] || null;

  const methods = [
    settings?.instapayAddress && { id: 'INSTAPAY', label: 'إنستاباي (InstaPay)', title: 'معرف إنستاباي:', value: settings.instapayAddress },
    settings?.bankDetails && { id: 'BANK', label: 'تحويل بنكي', title: 'بيانات الحساب البنكي:', value: settings.bankDetails },
  ].filter(Boolean);
  const method = methods.find((m) => m.id === paymentMethod) || methods[0] || null;
  const whatsappReady = Boolean(settings?.whatsappNumber);

  // The signed-in client's own name and tier. Visitors type their name.
  useEffect(() => {
    if (!localStorage.getItem('kz_client_token') && !localStorage.getItem('token')) return;
    Promise.resolve(fetch(`${API_BASE}/api/v1/auth/profile`, { cache: 'no-store' }))
      .then((res) => (res?.ok ? res.json() : null))
      .then((data) => {
        const user = data?.user;
        if (!user || (user.role && user.role !== 'CLIENT')) return;
        setClientName((current) => current || user.full_name || '');
        setClientCode((current) => current || user.client_code || '');
        const sub = data.subscription || user.subscription;
        const ownTier = String(sub?.tier || user.subscription_package || '').toUpperCase();
        setSelectedTier(ownTier.includes('MAX') ? 'MAX' : 'ELITE');
      })
      .catch(() => {});
  }, []);

  const copyToClipboard = (text, field) => {
    navigator.clipboard.writeText(text);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const handleSubmit = async (e) => {
    if (e) e.preventDefault();
    if (!selected || !whatsappReady) return;
    setSubmitting(true);

    const cleanCode = String(clientCode || '').replace(/^#+/, '').replace(/^client[-_]?/i, '').trim();

    setSubmittedSuccess(true);
    setSubmitting(false);

    const message =
      `مساء الخير يا كابتن!\n` +
      `أنا المشترك: ${clientName || 'غير محدد'}\n` +
      `كود الاشتراك: #${cleanCode || clientCode}\n` +
      `قمت بطلب تجديد: ${selected.name_ar || selected.name_en} بمبلغ ${renewalPriceOf(selected).toLocaleString('en-US')} ج.م.\n` +
      (method ? `طريقة التحويل: ${method.label}\n` : '') +
      `الرقم المرجعي / اسم المحول: ${refNumber || 'لم يُذكر'}\n` +
      `برجاء تأكيد التفعيل واستمرار الخطة.`;

    window.open(whatsappLink(settings.whatsappNumber, message), '_blank');
  };

  return (
    <div 
      dir="rtl"
      style={{
        minHeight: '100vh',
        background: 'linear-gradient(180deg, #0F172A 0%, #1E293B 100%)',
        color: '#FFFFFF',
        fontFamily: 'Cairo, sans-serif',
        padding: '40px 16px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center'
      }}
    >
      <div 
        style={{
          width: '100%',
          maxWidth: '560px',
          background: '#FFFFFF',
          borderRadius: '16px',
          color: '#0F172A',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.35)',
          overflow: 'hidden',
          border: '1px solid #E2E8F0'
        }}
      >
        {/* Top Header */}
        <div style={{
          background: '#0F172A',
          color: '#FFFFFF',
          padding: '24px 20px',
          textAlign: 'center',
          position: 'relative'
        }}>
          <div style={{
            width: '52px',
            height: '52px',
            borderRadius: '14px',
            background: 'linear-gradient(135deg, #D97706 0%, #F59E0B 100%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 12px auto',
            color: '#FFFFFF',
            boxShadow: '0 4px 12px rgba(217, 119, 6, 0.35)'
          }}>
            <Crown size={26} />
          </div>

          <h1 style={{ margin: '0 0 6px 0', fontSize: '18px', fontWeight: 900 }}>
            تجديد وتفعيل الباقة التدريبية
          </h1>
          <p style={{ margin: 0, fontSize: '12px', color: '#94A3B8' }}>
            كابتن {coachName} • منظومة التدريب والمتابعة الخاصة
          </p>
        </div>

        {submittedSuccess ? (
          <div style={{ padding: '36px 24px', textAlign: 'center' }}>
            <div style={{
              width: '64px',
              height: '64px',
              borderRadius: '50%',
              background: '#DCFCE7',
              color: '#16A34A',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 16px auto'
            }}>
              <CheckCircle2 size={36} />
            </div>

            <h3 style={{ fontSize: '18px', fontWeight: 800, color: '#0F172A', marginBottom: '8px' }}>
              تم إرسال طلب التجديد بنجاح!
            </h3>
            <p style={{ fontSize: '12.5px', color: '#64748B', lineHeight: 1.6, marginBottom: '24px' }}>
              {/* P1-B11: honest wording. The old text implied activation
                  follows automatically, while this screen makes no API call
                  at all — it only opens WhatsApp. The request is sent;
                  activation waits for the coach's confirmation. */}
              تم إرسال طلب التجديد إلى الكابتن عبر واتساب، وهو بانتظار تأكيد الكوتش. لن يتم تفعيل حسابك أو استمرار خطتك تلقائياً قبل هذا التأكيد.
            </p>

            <button
              type="button"
              onClick={() => navigate('/client/today')}
              style={{
                width: '100%',
                height: '44px',
                borderRadius: '10px',
                background: '#0F172A',
                color: '#FFFFFF',
                fontSize: '13px',
                fontWeight: 800,
                border: 'none',
                cursor: 'pointer'
              }}
            >
              الرجوع لتطبيق المشترك ومتابعة اليوم
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} style={{ padding: '24px' }}>
            
            {/* 1. Client Identity */}
            <div style={{ background: '#F8FAFC', padding: '14px', borderRadius: '12px', border: '1px solid #E2E8F0', marginBottom: '16px' }}>
              <div style={{ fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <User size={14} color="#0F172A" />
                <span>بيانات المشترك:</span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '10px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '10.5px', color: '#64748B', fontWeight: 700, marginBottom: '4px' }}>
                    كود المشترك الخاص بك:
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="مثال: 15 أو #15"
                    value={clientCode}
                    onChange={(e) => setClientCode(e.target.value)}
                    style={{
                      width: '100%',
                      height: '36px',
                      padding: '0 10px',
                      borderRadius: '6px',
                      border: '1px solid #CBD5E1',
                      fontSize: '13px',
                      fontWeight: 800,
                      color: '#0F172A',
                      outline: 'none',
                      boxSizing: 'border-box'
                    }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '10.5px', color: '#64748B', fontWeight: 700, marginBottom: '4px' }}>
                    اسمك المسجل:
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="اسمك ثلاثي"
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    style={{
                      width: '100%',
                      height: '36px',
                      padding: '0 10px',
                      borderRadius: '6px',
                      border: '1px solid #CBD5E1',
                      fontSize: '12px',
                      fontWeight: 700,
                      color: '#0F172A',
                      outline: 'none',
                      boxSizing: 'border-box'
                    }}
                  />
                </div>
              </div>
            </div>

            {/* 2. Package Selection: live packages and prices */}
            {!settings ? (
              <p style={{ fontSize: '12.5px', color: '#64748B' }}>جاري تحميل الباقات...</p>
            ) : !selected ? (
              <p role="status" style={{ fontSize: '12.5px', color: '#B45309', fontWeight: 700 }}>
                تعذر عرض الباقات الآن. تواصل مع الكوتش لمعرفة الأسعار.
              </p>
            ) : (
              <div style={{ marginBottom: '16px' }}>
                <span style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '8px' }}>
                  اختر الباقة والمدة:
                </span>
                <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
                  {tiers.map((t) => (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={tier === t}
                      onClick={() => setSelectedTier(t)}
                      style={{ flex: 1, padding: '8px', borderRadius: '8px', fontSize: '12px', fontWeight: 800, cursor: 'pointer', border: tier === t ? '2px solid #0F172A' : '1px solid #E2E8F0', background: tier === t ? '#0F172A' : '#FFFFFF', color: tier === t ? '#FFFFFF' : '#475569' }}
                    >
                      باقة {t}
                    </button>
                  ))}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {tierPackages.map((p) => {
                    const isActive = selected.id === p.id;
                    const price = renewalPriceOf(p);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => setSelectedPackageId(p.id)}
                        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', textAlign: 'right', padding: '12px', borderRadius: '10px', border: isActive ? '2px solid #0F172A' : '1px solid #E2E8F0', background: isActive ? '#F8FAFC' : '#FFFFFF', cursor: 'pointer' }}
                      >
                        <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere', whiteSpace: 'normal' }}>
                          <span style={{ display: 'block', fontSize: '12.5px', fontWeight: 800, color: '#0F172A' }}>{p.name_ar || p.name_en}</span>
                          <span style={{ display: 'block', fontSize: '10.5px', color: '#64748B' }}>
                            {[p.total_days ? `${p.total_days} يوماً` : '', p.offer_label || ''].filter(Boolean).join(' - ')}
                          </span>
                        </span>
                        <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', flexShrink: 0, whiteSpace: 'nowrap' }}>
                          {Number(p.original_price_egp) > price && (
                            <del style={{ fontSize: '11px', color: '#94A3B8', }}>{Number(p.original_price_egp).toLocaleString('en-US')}</del>
                          )}
                          <strong style={{ fontSize: '14px', color: '#166534' }}>{price.toLocaleString('en-US')} ج.م</strong>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 3. Payment details, only the ones the coach has entered */}
            {settings && (
              <div style={{ marginBottom: '16px' }}>
                {methods.length > 1 && (
                  <div style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}>
                    {methods.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setPaymentMethod(m.id)}
                        style={{ flex: 1, padding: '8px 4px', borderRadius: '8px', border: method.id === m.id ? '2px solid #0F172A' : '1px solid #E2E8F0', background: method.id === m.id ? '#0F172A' : '#FFFFFF', color: method.id === m.id ? '#FFFFFF' : '#475569', fontSize: '11px', fontWeight: 800, cursor: 'pointer' }}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                )}
                <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '10px', padding: '12px 14px' }}>
                  {method ? (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <div>
                        <span style={{ fontSize: '10.5px', color: '#64748B', display: 'block' }}>{method.title}</span>
                        <strong style={{ fontSize: '13px', color: '#0F172A', wordBreak: 'break-word', whiteSpace: 'pre-wrap' }}>{method.value}</strong>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyToClipboard(method.value, method.id)}
                        style={{ padding: '6px 12px', borderRadius: '6px', border: '1px solid #CBD5E1', background: '#FFFFFF', color: '#0F172A', fontSize: '11px', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
                      >
                        {copiedField === method.id ? <Check size={13} color="#16A34A" /> : <Copy size={13} />}
                        <span>{copiedField === method.id ? 'تم النسخ!' : 'نسخ'}</span>
                      </button>
                    </div>
                  ) : (
                    <span style={{ fontSize: '12px', color: '#475569', fontWeight: 700 }}>
                      {whatsappReady ? 'للحصول على بيانات التحويل تواصل مع الكوتش على واتساب.' : 'للحصول على بيانات التحويل تواصل مع الكوتش.'}
                    </span>
                  )}
                  {settings.paymentText && (
                    <p style={{ margin: '8px 0 0', fontSize: '11.5px', color: '#475569', whiteSpace: 'pre-wrap' }}>{settings.paymentText}</p>
                  )}
                </div>
              </div>
            )}

            {/* Reference Input */}
            <div style={{ marginBottom: '20px' }}>
              <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                الرقم المرجعي للتحويل أو اسم الحساب المحول منه:
              </label>
              <input
                type="text"
                placeholder="مثال: رقم العملية أو اسم صاحب الحساب"
                value={refNumber}
                onChange={(e) => setRefNumber(e.target.value)}
                style={{
                  width: '100%',
                  height: '38px',
                  padding: '0 10px',
                  borderRadius: '6px',
                  border: '1px solid #CBD5E1',
                  fontSize: '12px',
                  outline: 'none',
                  boxSizing: 'border-box'
                }}
              />
            </div>

            {/* Submit & WhatsApp Button */}
            <button
              type="submit"
              disabled={submitting || !selected || !whatsappReady}
              style={{
                width: '100%',
                height: '46px',
                borderRadius: '10px',
                border: 'none',
                background: '#16A34A',
                color: '#FFFFFF',
                fontSize: '13px',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                boxShadow: '0 4px 12px rgba(22, 163, 74, 0.3)'
              }}
            >
              <MessageCircle size={18} />
              <span>تأكيد التحويل وإرسال إشعار التجديد للكابتن عبر واتساب</span>
            </button>

          </form>
        )}

      </div>
    </div>
  );
}

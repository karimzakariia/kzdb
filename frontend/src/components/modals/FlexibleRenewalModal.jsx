import React, { useState, useEffect, useRef } from 'react';
import { 
  X, 
  CheckCircle2, 
  MessageCircle, 
  Zap,
  ChevronDown,
  Check
} from 'lucide-react';
import { API_BASE } from '../../config/api';
import { usePublicSettings } from '../../pages/ClientInteractiveApp/utils/publicSettings';
import { PAYMENT_CHANNELS, paymentChannelLabel } from '../../config/payment-channels';
import { formatWhatsAppPhone } from '../../utils/whatsappRemindersEngine';
import { daysUntilEnd } from '../../utils/subscriptionStateEngine';
import { calculateFreezeDays, freezeAllowanceForDays, getFreezeAllowanceForPackage, parseFreezeHistory } from '../../utils/subscriptionFreezeEngine';
import { getStoredCoachConfig } from '../../utils/themeAndCoachConfig';

// Packages and renewal prices are the ones the coach saved in the settings page.
const renewalPrice = (pkg) => pkg?.renewal_price_egp ?? pkg?.price_egp ?? '';
const monthsOf = (pkg) => (Number(pkg.duration_months) || 0) + (Number(pkg.free_months) || 0);

// مقصود: ثابت أو دالة مشتركة بجوار المكوّن. تحذير Fast Refresh في بيئة التطوير فقط ولا أثر له على الإنتاج.
// eslint-disable-next-line react/only-export-components
export const CURRENCIES = [
  { id: 'EGP', symbol: 'ج.م', label: 'ج.م (جنيه مصري)' },
  { id: 'SAR', symbol: 'ر.س', label: 'ر.س (ريال سعودي)' },
  { id: 'AED', symbol: 'د.إ', label: 'د.إ (درهم إماراتي)' },
  { id: 'KWD', symbol: 'د.ك', label: 'د.ك (دينار كويتي)' },
  { id: 'USD', symbol: '$', label: '$ (دولار أمريكي)' },
];

// B28 (P13 / K4): the four canonical channels from the shared list — the
// same ones offered at creation. Older stored values (BANK, ONLINE, OTHER)
// are read through paymentChannelLabel, never offered again.
// مقصود: ثابت أو دالة مشتركة بجوار المكوّن. تحذير Fast Refresh في بيئة التطوير فقط ولا أثر له على الإنتاج.
// eslint-disable-next-line react/only-export-components
export const PAYMENT_METHODS = PAYMENT_CHANNELS;

function formatArabicDate(isoDateStr) {
  if (!isoDateStr) return '';
  const parts = isoDateStr.split('-');
  if (parts.length === 3) {
    const year = parts[0];
    const monthIndex = parseInt(parts[1], 10) - 1;
    const day = parseInt(parts[2], 10);
    const months = [
      'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
      'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
    ];
    const monthName = months[monthIndex] || parts[1];
    return `${day} ${monthName} ${year}`;
  }
  return isoDateStr;
}

export default function FlexibleRenewalModal(props) {
  if (!props.isOpen || !props.client) return null;
  return <RenewalForm {...props} />;
}

function RenewalForm({ 
  onClose, 
  client, 
  onSuccess 
}) {
  const currentTier = String(client?.package || client?.subscription_package || client?.package_tier || '').toUpperCase().includes('MAX') ? 'MAX' : 'ELITE';

  const settings = usePublicSettings();
  const packages = settings?.packages || [];

  // Form State. A null choice follows the client's current package and its renewal price.
  const [chosenTier, setChosenTier] = useState(null); // MAX | ELITE
  const [chosenId, setChosenId] = useState(null);
  const [isCustom, setIsCustom] = useState(false);
  const [customDays, setCustomDays] = useState(120);
  const [chosenStartMode, setStartMode] = useState(null); // AFTER_REMAINING | FROM_TODAY
  const [typedAmount, setTypedAmount] = useState(null); // the coach's final price
  const [currency, setCurrency] = useState('EGP'); // EGP | SAR | AED | KWD | USD
  const [paymentMethod, setPaymentMethod] = useState('INSTAPAY'); // CASH | VCASH | INSTAPAY | VISA — the four canonical channels (B28 P13)
  const [paymentType, _setPaymentType] = useState('FULL'); // FULL | DEPOSIT
  const [reopenIntake, setReopenIntake] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const targetTier = chosenTier || currentTier;
  const tierPackages = packages.filter((p) => p.tier === targetTier);
  const selected = tierPackages.find((p) => p.id === chosenId)
    || tierPackages.find((p) => p.id === client.subscription_package)
    || tierPackages.find((p) => p.is_featured)
    || tierPackages[0]
    || null;
  const custom = isCustom || !selected;
  const amountEgp = typedAmount ?? renewalPrice(selected);

  // Custom Dropdowns State
  const [isCurrencyOpen, setIsCurrencyOpen] = useState(false);
  const [isPaymentMethodOpen, setIsPaymentMethodOpen] = useState(false);
  const currencyRef = useRef(null);
  const paymentMethodRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (currencyRef.current && !currencyRef.current.contains(e.target)) {
        setIsCurrencyOpen(false);
      }
      if (paymentMethodRef.current && !paymentMethodRef.current.contains(e.target)) {
        setIsPaymentMethodOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const clientName = client.full_name || client.name || `مشترك #${client.client_code || client.id}`;
  const cleanCode = String(client.client_code || client.id || '1').replace(/^client[-_]?/i, '').replace('#', '');
  const phone = client.phone_number || '';

  // Greeting logic - prevents awkward "يا أستاذ متدرب"
  const isGenericName = !clientName || clientName.includes('متدرب جديد') || clientName.includes('قيد التعبئة') || clientName.toLowerCase().includes('client');
  const greetingText = isGenericName ? 'أهلاً بحضرتك يا فندم،' : `أهلاً بحضرتك يا أستاذ ${clientName.split(' ')[0]}،`;

  const handleSelectTier = (newTier) => {
    setChosenTier(newTier);
    setChosenId(null);
    setTypedAmount(null);
  };

  const handleSelectPackage = (id) => {
    setChosenId(id);
    setTypedAmount(null);
  };

  // Days remaining
  const currentDays = Number(client.daysRemaining ?? client.days_remaining ?? 0);
  const currentEndDate = client.end_date || client.subscription_end_date || '';

  const startMode = chosenStartMode || (currentDays > 0 ? 'AFTER_REMAINING' : 'FROM_TODAY');
  const addedDays = custom ? Math.max(1, Math.round(Number(customDays)) || 30) : selected.total_days;

  // Renewing a frozen account first closes the freeze and credits its days (same rule as the server).
  const frozenCreditDays = () => {
    const status = String(client.subscription_status || client.status || '').toUpperCase();
    if (status !== 'FROZEN') return 0;
    const history = parseFreezeHistory(client.notes);
    const start = client.freeze_info?.active_freeze_start || history.active_freeze_start;
    if (!start) return 0;
    const ownPackage = packages.find((p) => p.id === client.subscription_package);
    const allowance = client.freeze_info?.allowance_days
      ?? (ownPackage ? freezeAllowanceForDays(ownPackage.total_days) : getFreezeAllowanceForPackage(client.subscription_package));
    const left = Math.max(0, allowance - (client.freeze_info?.used_days ?? history.used_days));
    const elapsed = calculateFreezeDays(start);
    return left > 0 ? Math.min(elapsed, left) : elapsed;
  };

  // Compute new end date
  const computeNewDate = () => {
    let base = new Date();
    if (startMode === 'AFTER_REMAINING' && currentEndDate) {
      const parsed = new Date(currentEndDate);
      parsed.setTime(parsed.getTime() + frozenCreditDays() * 24 * 60 * 60 * 1000);
      if (!isNaN(parsed.getTime()) && parsed > base) {
        base = parsed;
      }
    }
    const target = new Date(base.getTime() + (addedDays * 24 * 60 * 60 * 1000));
    return target.toISOString().split('T')[0];
  };

  const newEndDate = computeNewDate();
  const displayEndDate = formatArabicDate(newEndDate);

  const durationLabel = custom ? `${addedDays} يوماً` : (selected.offer_label || `${monthsOf(selected)} شهور`);

  const currencySymbol = currency === 'SAR' ? 'ر.س' : 
                         currency === 'AED' ? 'د.إ' : 
                         currency === 'KWD' ? 'د.ك' : 
                         currency === 'USD' ? '$' : 'ج.م';

  const methodLabel = paymentChannelLabel(paymentMethod);

  const coachName = settings?.coachName || getStoredCoachConfig().coachName || '';

  // Clean WhatsApp confirmation text, with the end date the server saved
  const waMessage = (endDateText) => `${greetingText}\nتم تأكيد استلام تحويلك بنجاح لمبلغ ${Number(amountEgp).toLocaleString('en-US')} ${currencySymbol} عن طريق ${methodLabel}.\nتم تفعيل اشتراكك في المنظومة التدريبية (باقة ${targetTier}) لمدة ${durationLabel} حتى ${endDateText}.\nبالتوفيق ومستمرون معاً لتحقيق أفضل نتيجة.${coachName ? `\nكابتن ${coachName}.` : ''}`;

  const handleSave = async (openWhatsApp = false) => {
    if (amountEgp === '' || !(Number(amountEgp) >= 0)) {
      setSaveError('أدخل المبلغ المسدد');
      return;
    }
    setSaving(true);
    setSaveError('');
    try {
      const res = await fetch(`${API_BASE}/api/v1/subscriptions/renew/${cleanCode}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_code: cleanCode,
          duration_days: addedDays,
          start_mode: startMode,
          amount_paid_egp: Number(amountEgp),
          payment_method: paymentMethod,
          payment_type: paymentType,
          package_code: selected?.id || targetTier,
          reopen_intake: reopenIntake
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSaveError(data.error || data.message || 'لم يتم حفظ التجديد');
        return;
      }

      const saved = data.user || {};
      const savedEnd = String(saved.subscription_end_date || newEndDate).split('T')[0];
      const daysLeft = daysUntilEnd(saved.subscription_end_date || newEndDate);

      if (openWhatsApp && phone) {
        const cleanPhone = formatWhatsAppPhone(phone);
        window.open(`https://wa.me/${cleanPhone}?text=${encodeURIComponent(waMessage(formatArabicDate(savedEnd)))}`, '_blank');
      }

      if (onSuccess) {
        onSuccess({
          ...client,
          status: 'ACTIVE',
          subscription_status: 'ACTIVE',
          package_tier: targetTier,
          subscription_package: saved.subscription_package || selected?.id || targetTier,
          pkgLabel: targetTier,
          isMax: targetTier === 'MAX',
          days_remaining: daysLeft,
          daysRemaining: daysLeft,
          end_date: savedEnd,
          subscription_end_date: saved.subscription_end_date || savedEnd,
          price: Number(amountEgp)
        });
      }

      onClose();
    } catch (e) {
      console.error('Renewal save error:', e);
      setSaveError('تعذر الاتصال بالخادم، لم يتم حفظ التجديد');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div 
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: 'rgba(15, 23, 42, 0.65)',
        backdropFilter: 'blur(6px)',
        zIndex: 10500,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
        boxSizing: 'border-box'
      }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div 
        dir="rtl"
        style={{
          background: '#FFFFFF',
          borderRadius: '24px',
          width: '100%',
          maxWidth: '520px',
          maxHeight: '92vh',
          boxShadow: '0 20px 48px -8px rgba(16, 24, 40, 0.16)',
          border: '1px solid #EAECF0',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxSizing: 'border-box'
        }}
      >
        <style>{`
          .renewal-num-input::-webkit-outer-spin-button,
          .renewal-num-input::-webkit-inner-spin-button {
            -webkit-appearance: none !important;
            margin: 0 !important;
          }
          .renewal-num-input {
            -moz-appearance: textfield !important;
          }
        `}</style>
        {/* Modal Header */}
        <div style={{
          padding: '14px 20px',
          borderBottom: '1px solid #E2E8F0',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          background: '#FFFFFF',
          flexShrink: 0,
          boxSizing: 'border-box'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div style={{
              width: '34px',
              height: '34px',
              borderRadius: '9999px',
              background: '#673DE6',
              color: '#FFFFFF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0
            }}>
              <Zap size={16} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <h3 style={{ margin: 0, fontSize: '14.5px', fontWeight: 800, color: '#0F172A' }}>
                  تجديد وتحصيل الاشتراك
                </h3>
                <span style={{
                  fontSize: '10px',
                  fontWeight: 800,
                  padding: '2px 7px',
                  borderRadius: '9999px',
                  background: currentTier === 'MAX' ? '#673DE6' : '#F1F5F9',
                  color: currentTier === 'MAX' ? '#FFFFFF' : '#475569',
                  border: '1px solid #E2E8F0'
                }}>
                  {currentTier === 'MAX' ? 'باقة MAX الحالية' : 'باقة ELITE الحالية'}
                </span>
              </div>
              <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span>{clientName}</span>
                <span style={{ color: '#D0D5DD', margin: '0 3px' }}>|</span>
                <bdi style={{ fontWeight: 700 }}>#{cleanCode}</bdi>
                {phone && (
                  <>
                    <span style={{ color: '#D0D5DD', margin: '0 3px' }}>|</span>
                    <bdi dir="ltr">{phone}</bdi>
                  </>
                )}
              </div>
            </div>
          </div>

          <button 
            type="button" 
            onClick={onClose}
            style={{
              border: 'none',
              background: '#F8FAFC',
              color: '#64748B',
              cursor: 'pointer',
              width: '28px',
              height: '28px',
              borderRadius: '9999px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'all 0.12s ease'
            }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Modal Body */}
        <div style={{ 
          padding: '16px 20px', 
          display: 'flex', 
          flexDirection: 'column', 
          gap: '12px', 
          boxSizing: 'border-box',
          overflowY: 'auto',
          overflowX: 'hidden',
          flex: 1
        }}>
          
          {/* 1. Target Package Selection */}
          <div style={{ width: '100%', boxSizing: 'border-box' }}>
            <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#0F172A', marginBottom: '6px' }}>
              باقة التجديد المستهدفة:
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', width: '100%', boxSizing: 'border-box' }}>
              {/* ELITE Option */}
              <button
                type="button"
                onClick={() => handleSelectTier('ELITE')}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: '10px',
                  border: targetTier === 'ELITE' ? '2px solid #673DE6' : '1px solid #E2E8F0',
                  background: targetTier === 'ELITE' ? '#F4F0FD' : '#FFFFFF',
                  cursor: 'pointer',
                  textAlign: 'right',
                  transition: 'all 0.12s ease',
                  boxSizing: 'border-box',
                  boxShadow: targetTier === 'ELITE' ? '0 2px 6px rgba(103, 61, 230, 0.12)' : 'none'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                  <span style={{ fontSize: '13px', fontWeight: 800, color: targetTier === 'ELITE' ? '#673DE6' : '#0F172A' }}>
                    باقة ELITE
                  </span>
                  {targetTier === 'ELITE' && <CheckCircle2 size={15} color="#673DE6" />}
                </div>
                <div style={{ fontSize: '10.5px', color: '#64748B', lineHeight: '1.4' }}>
                  متابعة كل {packages.find((p) => p.tier === 'ELITE')?.checkin_interval_days || 14} يوماً
                </div>
              </button>

              {/* MAX Option */}
              <button
                type="button"
                onClick={() => handleSelectTier('MAX')}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: '10px',
                  border: targetTier === 'MAX' ? '2px solid #673DE6' : '1px solid #E2E8F0',
                  background: targetTier === 'MAX' ? '#F4F0FD' : '#FFFFFF',
                  cursor: 'pointer',
                  textAlign: 'right',
                  transition: 'all 0.12s ease',
                  boxSizing: 'border-box',
                  boxShadow: targetTier === 'MAX' ? '0 2px 6px rgba(103, 61, 230, 0.12)' : 'none'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                  <span style={{ fontSize: '13px', fontWeight: 800, color: targetTier === 'MAX' ? '#673DE6' : '#0F172A' }}>
                    باقة MAX
                  </span>
                  {targetTier === 'MAX' && <CheckCircle2 size={15} color="#673DE6" />}
                </div>
                <div style={{ fontSize: '10.5px', color: '#64748B', lineHeight: '1.4' }}>
                  متابعة كل {packages.find((p) => p.tier === 'MAX')?.checkin_interval_days || 7} أيام
                </div>
              </button>
            </div>
          </div>

          {/* 2. Duration Presets */}
          <div style={{ width: '100%', boxSizing: 'border-box' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <label style={{ fontSize: '12px', fontWeight: 800, color: '#0F172A' }}>
                مدة التجديد:
              </label>
              <button
                type="button"
                onClick={() => setIsCustom(!custom)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#475569',
                  fontSize: '11px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  padding: 0
                }}
              >
                {custom ? 'الرجوع للباقات' : 'تحديد أيام يدوياً'}
              </button>
            </div>

            {settings?.error && (
              <div role="alert" style={{ fontSize: '11.5px', color: '#B42318', marginBottom: '6px' }}>
                تعذر تحميل الباقات. أعد فتح النافذة أو سجّل الأيام والمبلغ يدوياً.
              </div>
            )}

            {!custom ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', width: '100%', boxSizing: 'border-box' }}>
                {tierPackages.map((pkg) => ({
                  id: pkg.id,
                  label: monthsOf(pkg) === 1 ? 'شهر واحد' : monthsOf(pkg) === 2 ? 'شهرين' : `${monthsOf(pkg)} شهور`,
                  sub: `${Number(renewalPrice(pkg)).toLocaleString('en-US')} ج.م`,
                })).map(preset => {
                  const isActive = selected.id === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => handleSelectPackage(preset.id)}
                      style={{
                        width: '100%',
                        padding: '8px 6px',
                        borderRadius: '9999px',
                        border: isActive ? '1.5px solid #673DE6' : '1px solid #E2E8F0',
                        background: isActive ? '#673DE6' : '#FFFFFF',
                        color: isActive ? '#FFFFFF' : '#475569',
                        cursor: 'pointer',
                        textAlign: 'center',
                        transition: 'all 0.12s ease',
                        boxSizing: 'border-box',
                        boxShadow: isActive ? '0 2px 6px rgba(103, 61, 230, 0.2)' : 'none'
                      }}
                    >
                      <div style={{ fontSize: '12.5px', fontWeight: 800, color: isActive ? '#FFFFFF' : '#0F172A' }}>
                        {preset.label}
                      </div>
                      <div style={{ fontSize: '10px', color: isActive ? '#E9D5FF' : '#64748B', marginTop: '2px' }}>
                        {preset.sub}
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', background: '#F8FAFC', padding: '8px 12px', borderRadius: '9999px', border: '1px solid #E2E8F0', width: '100%', boxSizing: 'border-box' }}>
                <span style={{ fontSize: '12px', color: '#475569', fontWeight: 700 }}>عدد الأيام المخصصة:</span>
                <input
                  type="number"
                  className="renewal-num-input"
                  value={customDays}
                  onChange={(e) => setCustomDays(e.target.value)}
                  style={{
                    width: '80px',
                    padding: '5px 8px',
                    borderRadius: '9999px',
                    border: '1px solid #CBD5E1',
                    fontSize: '13px',
                    fontWeight: 800,
                    textAlign: 'center',
                    fontFamily: 'JetBrains Mono, Cairo',
                    outline: 'none',
                    boxSizing: 'border-box'
                  }}
                />
                <span style={{ fontSize: '12px', color: '#64748B' }}>يوماً</span>
              </div>
            )}
          </div>

          {/* Start Date Options (Carry-over remaining days) */}
          {currentDays > 0 && (
            <div style={{ background: '#F8FAFC', padding: '10px 12px', borderRadius: '9999px', border: '1px solid #E2E8F0', width: '100%', boxSizing: 'border-box' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                المشترك لديه <strong>{currentDays} يوماً</strong> متبقية في اشتراكه الحالي:
              </div>
              <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11.5px', cursor: 'pointer', color: '#0F172A' }}>
                  <input 
                    type="radio" 
                    name="startMode" 
                    checked={startMode === 'AFTER_REMAINING'} 
                    onChange={() => setStartMode('AFTER_REMAINING')} 
                  />
                  <span>إضافة المدة على الأيام المتبقية (الإجمالي {currentDays + addedDays} يوماً)</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11.5px', cursor: 'pointer', color: '#0F172A' }}>
                  <input 
                    type="radio" 
                    name="startMode" 
                    checked={startMode === 'FROM_TODAY'} 
                    onChange={() => setStartMode('FROM_TODAY')} 
                  />
                  <span>بدء الحساب من اليوم ({addedDays} يوماً)</span>
                </label>
              </div>
            </div>
          )}

          {/* 3. Amount & Payment Method */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', width: '100%', boxSizing: 'border-box' }}>
            {/* Amount */}
            <div ref={currencyRef} style={{ width: '100%', boxSizing: 'border-box', position: 'relative', zIndex: isCurrencyOpen ? 50 : 2 }}>
              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#0F172A', marginBottom: '6px' }}>
                المبلغ المسدد:
              </label>
              <div style={{
                display: 'flex',
                alignItems: 'stretch',
                height: '40px',
                borderRadius: '9999px',
                border: isCurrencyOpen ? '1.5px solid #0F172A' : '1px solid #CBD5E1',
                background: '#FFFFFF',
                boxSizing: 'border-box',
                transition: 'border-color 0.15s ease'
              }}>
                <input
                  type="number"
                  className="renewal-num-input"
                  value={amountEgp}
                  aria-label="المبلغ المسدد"
                  onChange={(e) => setTypedAmount(e.target.value)}
                  placeholder="0"
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: '100%',
                    border: 'none',
                    outline: 'none',
                    padding: '0 12px',
                    fontSize: '15px',
                    fontWeight: 800,
                    fontFamily: 'JetBrains Mono, Cairo, sans-serif',
                    color: '#0F172A',
                    background: 'transparent',
                    boxSizing: 'border-box',
                    textAlign: 'right',
                    borderTopRightRadius: '7px',
                    borderBottomRightRadius: '7px'
                  }}
                />
                <button
                  type="button"
                  onClick={() => {
                    setIsCurrencyOpen(!isCurrencyOpen);
                    setIsPaymentMethodOpen(false);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '5px',
                    background: isCurrencyOpen ? '#F1F5F9' : '#F8FAFC',
                    border: 'none',
                    borderRight: '1px solid #E2E8F0',
                    borderTopLeftRadius: '7px',
                    borderBottomLeftRadius: '7px',
                    padding: '0 10px',
                    cursor: 'pointer',
                    userSelect: 'none',
                    flexShrink: 0,
                    height: '100%',
                    transition: 'all 0.15s ease',
                    outline: 'none'
                  }}
                >
                  <span style={{
                    fontSize: '12.5px',
                    fontWeight: 800,
                    color: '#0F172A',
                    fontFamily: 'Cairo, sans-serif'
                  }}>
                    {currencySymbol}
                  </span>
                  <ChevronDown 
                    size={13} 
                    color="#64748B" 
                    style={{ 
                      transform: isCurrencyOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                      transition: 'transform 0.15s ease'
                    }} 
                  />
                </button>
              </div>

              {/* Curved Custom Currency Dropdown */}
              {isCurrencyOpen && (
                <div style={{
                  position: 'absolute',
                  top: 'calc(100% + 5px)',
                  left: 0,
                  width: '175px',
                  background: '#FFFFFF',
                  borderRadius: '20px',
                  border: '1px solid #E2E8F0',
                  boxShadow: '0 12px 28px -4px rgba(15, 23, 42, 0.18), 0 4px 8px -2px rgba(15, 23, 42, 0.06)',
                  padding: '5px',
                  zIndex: 100,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                  boxSizing: 'border-box'
                }}>
                  {CURRENCIES.map((curr) => {
                    const isSelected = currency === curr.id;
                    return (
                      <button
                        key={curr.id}
                        type="button"
                        onClick={() => {
                          setCurrency(curr.id);
                          setIsCurrencyOpen(false);
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          width: '100%',
                          padding: '8px 10px',
                          borderRadius: '9999px',
                          border: 'none',
                          background: isSelected ? '#673DE6' : 'transparent',
                          color: isSelected ? '#FFFFFF' : '#334155',
                          cursor: 'pointer',
                          fontSize: '12px',
                          fontWeight: isSelected ? 800 : 700,
                          fontFamily: 'Cairo, sans-serif',
                          textAlign: 'right',
                          transition: 'all 0.1s ease',
                          boxSizing: 'border-box'
                        }}
                        onMouseEnter={(e) => {
                          if (!isSelected) {
                            e.currentTarget.style.background = '#F8FAFC';
                            e.currentTarget.style.color = '#0F172A';
                          }
                        }}
                        onMouseLeave={(e) => {
                          if (!isSelected) {
                            e.currentTarget.style.background = 'transparent';
                            e.currentTarget.style.color = '#334155';
                          }
                        }}
                      >
                        <span>{curr.label}</span>
                        {isSelected && <Check size={13} color="#FFFFFF" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Payment Method */}
            <div ref={paymentMethodRef} style={{ width: '100%', boxSizing: 'border-box', position: 'relative', zIndex: isPaymentMethodOpen ? 50 : 2 }}>
              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#0F172A', marginBottom: '6px' }}>
                طريقة التحويل:
              </label>
              <button
                type="button"
                onClick={() => {
                  setIsPaymentMethodOpen(!isPaymentMethodOpen);
                  setIsCurrencyOpen(false);
                }}
                style={{
                  width: '100%',
                  height: '40px',
                  padding: '0 12px',
                  borderRadius: '9999px',
                  border: isPaymentMethodOpen ? '1.5px solid #0F172A' : '1px solid #CBD5E1',
                  background: '#FFFFFF',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  cursor: 'pointer',
                  boxSizing: 'border-box',
                  outline: 'none',
                  transition: 'border-color 0.15s ease'
                }}
              >
                <span style={{ fontSize: '12px', fontWeight: 700, fontFamily: 'Cairo, sans-serif', color: '#0F172A' }}>
                  {paymentChannelLabel(paymentMethod)}
                </span>
                <ChevronDown 
                  size={14} 
                  color="#64748B" 
                  style={{ 
                    transform: isPaymentMethodOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                    transition: 'transform 0.15s ease'
                  }} 
                />
              </button>

              {/* Curved Custom Payment Method Dropdown */}
              {isPaymentMethodOpen && (
                <div style={{
                  position: 'absolute',
                  top: 'calc(100% + 5px)',
                  right: 0,
                  width: '100%',
                  minWidth: '190px',
                  background: '#FFFFFF',
                  borderRadius: '20px',
                  border: '1px solid #E2E8F0',
                  boxShadow: '0 12px 28px -4px rgba(15, 23, 42, 0.18), 0 4px 8px -2px rgba(15, 23, 42, 0.06)',
                  padding: '5px',
                  zIndex: 100,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                  boxSizing: 'border-box'
                }}>
                  {PAYMENT_METHODS.map((method) => {
                    const isSelected = paymentMethod === method.id;
                    return (
                      <button
                        key={method.id}
                        type="button"
                        onClick={() => {
                          setPaymentMethod(method.id);
                          setIsPaymentMethodOpen(false);
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          width: '100%',
                          padding: '8px 10px',
                          borderRadius: '9999px',
                          border: 'none',
                          background: isSelected ? '#673DE6' : 'transparent',
                          color: isSelected ? '#FFFFFF' : '#334155',
                          cursor: 'pointer',
                          fontSize: '12px',
                          fontWeight: isSelected ? 800 : 700,
                          fontFamily: 'Cairo, sans-serif',
                          textAlign: 'right',
                          transition: 'all 0.1s ease',
                          boxSizing: 'border-box'
                        }}
                        onMouseEnter={(e) => {
                          if (!isSelected) {
                            e.currentTarget.style.background = '#F8FAFC';
                            e.currentTarget.style.color = '#0F172A';
                          }
                        }}
                        onMouseLeave={(e) => {
                          if (!isSelected) {
                            e.currentTarget.style.background = 'transparent';
                            e.currentTarget.style.color = '#334155';
                          }
                        }}
                      >
                        <span>{method.label}</span>
                        {isSelected && <Check size={13} color="#FFFFFF" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* 4. Calculated Result Summary */}
          <div style={{
            background: '#F8FAFC',
            border: '1px solid #E2E8F0',
            borderRadius: '10px',
            padding: '10px 14px',
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: '8px',
            textAlign: 'center',
            width: '100%',
            boxSizing: 'border-box'
          }}>
            <div>
              <div style={{ fontSize: '10.5px', color: '#64748B', fontWeight: 700 }}>الباقة المعتمدة</div>
              <div style={{ fontSize: '12.5px', fontWeight: 800, color: '#0F172A', marginTop: '2px' }}>
                {targetTier === 'MAX' ? 'باقة MAX' : 'باقة ELITE'}
              </div>
            </div>
            <div>
              <div style={{ fontSize: '10.5px', color: '#64748B', fontWeight: 700 }}>الرصيد المضاف</div>
              <div style={{ fontSize: '12.5px', fontWeight: 800, color: '#059669', marginTop: '2px' }}>
                +{addedDays} يوماً
              </div>
            </div>
            <div>
              <div style={{ fontSize: '10.5px', color: '#64748B', fontWeight: 700 }}>تاريخ الانتهاء الجديد</div>
              <div style={{ fontSize: '12.5px', fontWeight: 800, color: '#0F172A', marginTop: '2px' }}>
                {displayEndDate}
              </div>
            </div>
          </div>

          {/* 5. Live WhatsApp Preview */}
          <div style={{
            background: '#FFFFFF',
            border: '1px solid #E2E8F0',
            borderRadius: '10px',
            padding: '10px 12px',
            width: '100%',
            boxSizing: 'border-box'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', fontWeight: 800, color: '#0F172A' }}>
                <MessageCircle size={13} color="#059669" />
                <span>نص رسالة التأكيد عبر الواتساب:</span>
              </div>
            </div>
            <div style={{
              background: '#F8FAFC',
              borderRadius: '9999px',
              padding: '8px 10px',
              fontSize: '11.5px',
              color: '#334155',
              lineHeight: 1.6,
              whiteSpace: 'pre-line',
              fontFamily: 'Cairo, sans-serif'
            }}>
              {waMessage(displayEndDate)}
            </div>
          </div>

        </div>

        <div style={{ padding: '0 20px 10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: '#0F172A', cursor: 'pointer' }}>
            <input type="checkbox" checked={reopenIntake} onChange={(e) => setReopenIntake(e.target.checked)} />
            <span>فتح الاستمارة للمتدرب لتحديثها مع التجديد</span>
          </label>
          {saveError && (
            <div role="alert" style={{ fontSize: '12px', fontWeight: 700, color: '#B42318', background: '#FEF3F2', border: '1px solid #FECDCA', borderRadius: '10px', padding: '8px 10px' }}>
              {saveError}
            </div>
          )}
        </div>

        {/* Modal Footer Actions */}
        <div style={{
          padding: '12px 20px',
          borderTop: '1px solid #E2E8F0',
          display: 'flex',
          gap: '8px',
          background: '#FFFFFF',
          flexShrink: 0,
          boxSizing: 'border-box'
        }}>
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave(true)}
            style={{
              flex: 1,
              height: '38px',
              borderRadius: '9999px',
              border: 'none',
              background: '#059669',
              color: '#FFFFFF',
              fontSize: '12.5px',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              transition: 'all 0.12s ease'
            }}
          >
            <MessageCircle size={15} />
            <span>اعتماد وتأكيد عبر الواتساب</span>
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave(false)}
            style={{
              height: '38px',
              padding: '0 14px',
              borderRadius: '9999px',
              border: '1px solid #CBD5E1',
              background: '#FFFFFF',
              color: '#0F172A',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              transition: 'all 0.12s ease'
            }}
          >
            <span>حفظ فقط</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            style={{
              height: '38px',
              padding: '0 12px',
              borderRadius: '9999px',
              border: 'none',
              background: 'transparent',
              color: '#64748B',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            <span>إلغاء</span>
          </button>
        </div>

      </div>
    </div>
  );
}

import React, { useState, useEffect } from 'react';
import { Crown, X, Check, Loader2 } from 'lucide-react';
import CurvedSelect from '../common/CurvedSelect';

const EMPTY_PACKAGE = {
  id: '',
  tier: 'ELITE',
  name_ar: '',
  name_en: '',
  offer_label: '',
  price_egp: '',
  original_price_egp: '',
  renewal_price_egp: '',
  duration_months: 3,
  free_months: 0,
  free_days: 0,
  checkin_interval_days: '',
  order: '',
  featuresText: '',
  is_featured: false,
  active: true
};

const toForm = (pkg) => {
  if (!pkg) return { ...EMPTY_PACKAGE };
  const form = { ...EMPTY_PACKAGE };
  for (const key of Object.keys(EMPTY_PACKAGE)) form[key] = pkg[key] ?? EMPTY_PACKAGE[key];
  form.featuresText = Array.isArray(pkg.features) ? pkg.features.join('\n') : '';
  return form;
};

const fieldStyle = {
  width: '100%',
  height: '40px',
  borderRadius: '9999px',
  border: '1px solid #D0D5DD',
  padding: '0 12px',
  fontSize: '13px',
  outline: 'none',
  boxSizing: 'border-box',
  background: '#FFFFFF'
};
const labelStyle = { display: 'block', fontSize: '12px', fontWeight: 700, color: '#344054', marginBottom: '4px' };

export default function EditPackageModal({ isOpen, onClose, packageData, onSave, saving }) {
  const [formData, setFormData] = useState(EMPTY_PACKAGE);

  useEffect(() => {
    setFormData(toForm(packageData));
  }, [packageData, isOpen]);

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' || e.keyCode === 27) onClose();
    };
    if (isOpen) window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!formData.name_ar.trim()) {
      alert('يرجى كتابة اسم الباقة بالعربية');
      return;
    }

    if (formData.original_price_egp !== '' && formData.original_price_egp !== null
      && !(Number(formData.original_price_egp) > Number(formData.price_egp))) {
      alert('السعر قبل الخصم لازم يكون أكبر من سعر الباقة، أو سيبه فاضي.');
      return;
    }

    // Empty optional numbers are sent as null; the server applies its own rules.
    const optional = (value) => (value === '' || value === null ? null : Number(value));
    onSave({
      id: formData.id.trim() || undefined,
      tier: formData.tier,
      name_ar: formData.name_ar.trim(),
      name_en: formData.name_en.trim(),
      offer_label: formData.offer_label.trim(),
      price_egp: Number(formData.price_egp),
      original_price_egp: optional(formData.original_price_egp),
      renewal_price_egp: optional(formData.renewal_price_egp),
      duration_months: Number(formData.duration_months),
      free_months: Number(formData.free_months) || 0,
      free_days: Number(formData.free_days) || 0,
      checkin_interval_days: formData.checkin_interval_days === '' ? undefined : Number(formData.checkin_interval_days),
      order: optional(formData.order),
      features: formData.featuresText.split('\n').map((f) => f.trim()).filter(Boolean),
      is_featured: formData.is_featured,
      active: formData.active
    });
  };

  const months = (Number(formData.duration_months) || 0) + (Number(formData.free_months) || 0);
  const freeDays = Number(formData.free_days) || 0;
  const totalDays = months === 12 && !freeDays ? 365 : months * 30 + freeDays;
  const set = (key) => (e) => setFormData({ ...formData, [key]: e.target.value });
  const field = (key, label, props = {}) => (
    <label style={{ display: 'block' }}>
      <span style={labelStyle}>{label}</span>
      <input style={fieldStyle} value={formData[key]} onChange={set(key)} {...props} />
    </label>
  );

  return (
    <div 
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.6)',
        backdropFilter: 'blur(4px)',
        zIndex: 99999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px'
      }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div 
        style={{
          background: '#FFFFFF',
          borderRadius: '24px',
          maxWidth: '520px',
          width: '100%',
          boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          maxHeight: '90vh'
        }}
        dir="rtl"
      >
        {/* Header */}
        <div style={{
          padding: '16px 20px',
          borderBottom: '1px solid #EAECF0',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          background: '#FFFFFF'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div style={{
              width: '36px',
              height: '36px',
              borderRadius: '9999px',
              background: '#F4F0FD',
              color: '#673DE6',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0
            }}>
              <Crown size={18} />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#101828' }}>
                {packageData ? 'تعديل بيانات الباقة والسعر' : 'إضافة باقة اشتراك جديدة'}
              </h3>
              <span style={{ fontSize: '11.5px', color: '#667085' }}>
                ضبط مسمى الباقة، المدة، الأسعار، والمميزات
              </span>
            </div>
          </div>
          <button 
            type="button" 
            onClick={onClose} 
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '9999px',
              border: '1px solid #EAECF0',
              background: '#F8FAFC',
              color: '#64748B',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'all 0.15s ease'
            }}
            title="إغلاق"
          >
            <X size={16} />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div style={{ padding: '20px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px' }}>
            
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <label style={{ display: 'block' }}>
                <span style={labelStyle}>الفئة</span>
                <CurvedSelect style={fieldStyle} value={formData.tier} onChange={set('tier')} disabled={Boolean(packageData)} aria-label="الفئة">
                  <option value="ELITE">ELITE</option>
                  <option value="MAX">MAX</option>
                </CurvedSelect>
              </label>
              {field('id', 'كود الباقة (اختياري)', { type: 'text', dir: 'ltr', disabled: Boolean(packageData), placeholder: `${formData.tier}_3M` })}
              {field('name_ar', 'اسم الباقة بالعربية *', { type: 'text', required: true, placeholder: 'مثال: باقة ELITE' })}
              {field('name_en', 'الاسم بالإنجليزية', { type: 'text', dir: 'ltr' })}
            </div>

            {field('offer_label', 'وصف العرض (يظهر للعميل)', { type: 'text', placeholder: 'مثال: 3 شهور + شهر هدية' })}

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' }}>
              {field('price_egp', 'السعر (ج.م) *', { type: 'number', min: 1, required: true })}
              {field('original_price_egp', 'قبل الخصم', { type: 'number', min: 1 })}
              {field('renewal_price_egp', 'سعر التجديد', { type: 'number', min: 1, placeholder: 'نفس السعر' })}
              {field('duration_months', 'المدة (شهور) *', { type: 'number', min: 1, max: 36, required: true })}
              {field('free_months', 'شهور هدية', { type: 'number', min: 0, max: 12 })}
              {field('free_days', 'أيام هدية', { type: 'number', min: 0, max: 90 })}
              {field('checkin_interval_days', 'المتابعة كل (يوم)', { type: 'number', min: 1, max: 60, placeholder: formData.tier === 'MAX' ? '7' : '14' })}
              {field('order', 'ترتيب العرض', { type: 'number', min: 1 })}
              <div style={{ alignSelf: 'end', textAlign: 'center', background: '#F4F0FD', border: '1px solid #DDD6FE', borderRadius: '9999px', padding: '10px 8px', fontSize: '12px', fontWeight: 800, color: '#673DE6' }}>
                الإجمالي: {totalDays} يوم
              </div>
            </div>

            <label style={{ display: 'block' }}>
              <span style={labelStyle}>مميزات الباقة (اكتب كل ميزة في سطر مستقل)</span>
              <textarea
                rows={5}
                style={{ ...fieldStyle, height: 'auto', borderRadius: '16px', padding: '8px 12px', fontSize: '12.5px', resize: 'vertical' }}
                value={formData.featuresText}
                onChange={set('featuresText')}
              />
            </label>

            {/* Flags (Featured & Active) */}
            <div style={{ display: 'flex', gap: '20px', paddingTop: '10px', borderTop: '1px solid #F2F4F7' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, color: '#344054', cursor: 'pointer' }}>
                <input 
                  type="checkbox" 
                  checked={formData.is_featured}
                  onChange={(e) => setFormData({ ...formData, is_featured: e.target.checked })}
                  style={{ width: '16px', height: '16px', accentColor: '#673DE6' }}
                />
                <span>تمييز كباقة رئيسية (Featured)</span>
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, color: '#344054', cursor: 'pointer' }}>
                <input 
                  type="checkbox" 
                  checked={formData.active}
                  onChange={(e) => setFormData({ ...formData, active: e.target.checked })}
                  style={{ width: '16px', height: '16px', accentColor: '#673DE6' }}
                />
                <span>ظاهرة للعملاء</span>
              </label>
            </div>

          </div>

          {/* Footer */}
          <div style={{
            padding: '14px 20px',
            background: '#F9FAFB',
            borderTop: '1px solid #EAECF0',
            display: 'flex',
            justifyContent: 'flex-end',
            gap: '10px'
          }}>
            <button 
              type="button" 
              onClick={onClose}
              style={{
                height: '36px',
                padding: '0 16px',
                borderRadius: '9999px',
                border: '1px solid #D0D5DD',
                background: '#FFFFFF',
                color: '#344054',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              إلغاء
            </button>
            <button 
              type="submit" 
              disabled={saving}
              style={{ 
                height: '36px', 
                padding: '0 20px',
                borderRadius: '9999px',
                background: '#673DE6',
                color: '#FFFFFF',
                border: 'none',
                fontSize: '12.5px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                boxShadow: '0 2px 6px rgba(103, 61, 230, 0.25)' 
              }}
            >
              {saving ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>جاري الحفظ...</span>
                </>
              ) : (
                <>
                  <Check size={14} />
                  <span>حفظ الباقة</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

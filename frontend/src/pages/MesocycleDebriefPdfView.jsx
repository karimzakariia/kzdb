import React, { useState, useEffect } from 'react';
import { useSearchParams, useParams, useNavigate } from 'react-router-dom';
import {
  Printer,
  ArrowRight,
  Share2,
  Activity,
  ShieldCheck
} from 'lucide-react';
import { API_BASE } from '../config/api';
import { generateMesocycleDebriefReport } from '../utils/mesocycleDebriefEngine';
import { generateWhatsAppUrl } from '../utils/whatsappRemindersEngine';

const CSS_STYLES = `
  @page {
    size: A4 portrait;
    margin: 12mm;
  }

  @media screen {
    .debrief-screen-wrapper {
      background: #0B132B;
      min-height: 100vh;
      padding: 24px 16px;
      display: flex;
      flex-direction: column;
      align-items: center;
      font-family: Cairo, sans-serif;
    }
    .pdf-page-container {
      width: 210mm;
      min-height: 297mm;
      margin: 0 auto 24px auto;
      background: #FFFFFF;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.25);
      border-radius: 12px;
      padding: 14mm;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      position: relative;
    }
  }

  @media print {
    body {
      background: #FFFFFF !important;
      padding: 0 !important;
      margin: 0 !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .no-print {
      display: none !important;
    }
    .pdf-page-container {
      width: 100% !important;
      height: 100% !important;
      min-height: 297mm !important;
      max-height: 297mm !important;
      margin: 0 !important;
      padding: 10mm 12mm !important;
      border: none !important;
      box-shadow: none !important;
      page-break-after: always !important;
      break-after: page !important;
      display: flex !important;
      flex-direction: column !important;
      justify-content: space-between !important;
      overflow: hidden !important;
    }
  }

  .running-header {
    border-bottom: 1.5px solid #0F172A;
    padding-bottom: 8px;
    margin-bottom: 12px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 8.5pt;
    font-weight: 800;
    color: #0F172A;
  }

  .running-footer {
    border-top: 1px solid #E2E8F0;
    padding-top: 6px;
    margin-top: 10px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 8pt;
    color: #64748B;
    font-weight: 600;
  }

  .debrief-table {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 10px;
    font-size: 8.5pt;
  }

  .debrief-table th {
    background-color: #F1F5F9;
    color: #0F172A;
    font-weight: 800;
    border: 1px solid #CBD5E1;
    padding: 6px 8px;
    text-align: right;
  }

  .debrief-table td {
    border: 1px solid #E2E8F0;
    padding: 6px 8px;
    color: #1E293B;
    vertical-align: middle;
  }
`;

// A stored check-in in the report's terms. Nothing is defaulted: a reading that was not sent stays empty.
function toDebriefReading(row) {
  const scheduled = Number(row.workouts_scheduled);
  return {
    week_number: row.week_number,
    date: row.createdAt,
    weight_kg: row.average_weight_kg,
    waist_circumference_cm: row.waist_circumference_cm,
    nutrition_adherence_percent: row.nutrition_adherence_percent,
    workout_adherence_percent: scheduled > 0 ? Math.min(100, Math.round((Number(row.workouts_completed) / scheduled) * 100)) : null,
    sleep_quality: row.biofeedback?.sleep_quality,
    energy_level: row.biofeedback?.energy_level,
    stress_level: row.biofeedback?.stress_level,
    notes: row.coach_notes
  };
}

const shown = (value, suffix = '') => (value === null || value === undefined || value === '' ? '--' : `${value}${suffix}`);
const signed = (value, suffix) => (value === null ? '--' : `${value > 0 ? '+' : ''}${value}${suffix}`);

export default function MesocycleDebriefPdfView() {
  const [searchParams] = useSearchParams();
  const params = useParams();
  const navigate = useNavigate();

  const targetCode = params.clientId || searchParams.get('client_code') || searchParams.get('code') || searchParams.get('user_id') || '1';

  const [loading, setLoading] = useState(true);
  const [clientData, setClientData] = useState(null);
  const [checkinsList, setCheckinsList] = useState([]);
  const [loadError, setLoadError] = useState(null);

  useEffect(() => {
    fetchClientAndCheckins();
  // مقصود: التأثير يعمل عند تغيّر مفتاحه فقط. إضافة الدوال للتبعيات تُعاد إنشاؤها كل رندر فتدخل في حلقة إعادة تشغيل.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetCode]);

  const fetchClientAndCheckins = async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const res = await fetch(`${API_BASE}/api/v1/programs/checkin/history/${encodeURIComponent(targetCode)}`);
      if (!res.ok) {
        setLoadError('تعذر تحميل بيانات المراجعة. يرجى التأكد من تسجيل الدخول والمحاولة مجدداً.');
        return;
      }
      const data = await res.json();
      if (!data.user) {
        setLoadError('لا توجد بيانات عميل لعرضها في تقرير المراجعة.');
        return;
      }
      setClientData({ ...data.user, package: data.user.subscription_package });
      setCheckinsList(Array.isArray(data.checkins) ? data.checkins.map(toDebriefReading) : []);
    } catch (err) {
      console.error('Failed to load debrief data:', err);
      setLoadError('تعذر تحميل بيانات المراجعة. يرجى التأكد من الاتصال والمحاولة مجدداً.');
    } finally {
      setLoading(false);
    }
  };

  // P0-A13: the report is computed only for real data. Computing it for a
  // null client / empty history would fabricate values (the engine defaults
  // to 82 kg / 88 cm / 85% adherence), so it stays null until the gates pass.
  const report = (!loading && !loadError && clientData && checkinsList.length > 0)
    ? generateMesocycleDebriefReport({
        client: clientData,
        checkins: checkinsList,
        mesocycleNumber: 1
      })
    : null;

  const handlePrint = () => {
    window.print();
  };

  const handleShareWhatsApp = () => {
    const text = `تقرير المراجعة السريرية الشامل للميزوسايكل (${report.client_name}):\n` +
      (report.biometrics.net_change_kg === null ? '' : `- صافي التحول: ${report.biometrics.net_change_kg} كجم\n`) +
      (report.adherence.combined_adherence_pct === null ? '' : `- متوسط الالتزام: ${report.adherence.combined_adherence_pct}% (التقدير: ${report.adherence.grade})\n`) +
      '\n' +
      `يمكنك مراجعة وطباعة التقرير الكامل من خلال الرابط:\n${window.location.href}`;
    const url = generateWhatsAppUrl(clientData?.phone_number || '', text);
    window.open(url, '_blank');
  };

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', background: '#FFFFFF', fontFamily: 'Cairo, sans-serif' }} dir="rtl">
        <div style={{ textAlign: 'center' }}>
          <Activity size={32} color="#0F172A" className="animate-spin" />
          <h4 style={{ marginTop: '14px', color: '#0F172A', fontWeight: 800 }}>جاري استخراج وتحليل بيانات الميزوسايكل...</h4>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', background: '#FFFFFF', fontFamily: 'Cairo, sans-serif' }} dir="rtl">
        <div style={{ textAlign: 'center', maxWidth: '420px', padding: '24px' }}>
          <h4 style={{ color: '#B91C1C', fontWeight: 800, margin: '0 0 12px 0' }}>لا يمكن عرض تقرير المراجعة</h4>
          <p style={{ color: '#334155', fontSize: '14px', lineHeight: 1.7, margin: 0 }}>{loadError}</p>
        </div>
      </div>
    );
  }

  if (!loading && clientData && checkinsList.length === 0) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', background: '#FFFFFF', fontFamily: 'Cairo, sans-serif' }} dir="rtl">
        <div style={{ textAlign: 'center', maxWidth: '420px', padding: '24px' }}>
          <h4 style={{ color: '#0F172A', fontWeight: 800, margin: '0 0 12px 0' }}>لا توجد متابعات مسجلة</h4>
          <p style={{ color: '#334155', fontSize: '14px', lineHeight: 1.7, margin: 0 }}>لا توجد متابعات أسبوعية مسجلة لهذا العميل بعد، لذلك لا يمكن إعداد تقرير مراجعة.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="debrief-screen-wrapper" dir="rtl">
      <style>{CSS_STYLES}</style>

      {/* Screen Toolbar (Hidden on Print) */}
      <div className="no-print" style={{
        width: '210mm',
        maxWidth: '100%',
        background: '#1E293B',
        borderRadius: '12px',
        padding: '12px 18px',
        marginBottom: '16px',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
        color: '#FFFFFF'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            type="button"
            onClick={() => navigate(-1)}
            style={{
              background: '#334155',
              border: 'none',
              borderRadius: '8px',
              padding: '6px 12px',
              color: '#FFFFFF',
              fontSize: '11px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px'
            }}
          >
            <ArrowRight size={13} />
            <span>رجوع</span>
          </button>

          <span style={{ fontSize: '12px', fontWeight: 800 }}>
            وثيقة المراجعة السريرية للميزوسايكل (Mesocycle Clinical Debrief)
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            type="button"
            onClick={handleShareWhatsApp}
            style={{
              background: '#25D366',
              border: 'none',
              borderRadius: '8px',
              padding: '6px 14px',
              color: '#FFFFFF',
              fontSize: '11px',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px'
            }}
          >
            <Share2 size={13} />
            <span>مشاركة عبر واتساب</span>
          </button>

          <button
            type="button"
            onClick={handlePrint}
            style={{
              background: '#673DE6',
              border: 'none',
              borderRadius: '8px',
              padding: '6px 16px',
              color: '#FFFFFF',
              fontSize: '11px',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px'
            }}
          >
            <Printer size={13} />
            <span>طباعة / حفظ PDF</span>
          </button>
        </div>
      </div>

      {/* =========================================================================
          PAGE 1: Biometric Trajectory, Adherence Grade & Strength Milestones
          ========================================================================= */}
      <div className="pdf-page-container">
        
        {/* Running Header */}
        <div className="running-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ background: '#FFFFFF', color: '#101828', borderBottom: '1px solid #EAECF0', boxShadow: '0 1px 2px rgba(16, 24, 40, 0.05)', padding: '2px 6px', borderRadius: '4px', fontSize: '7.5pt' }}>Z COACHING</span>
            <span>منظومة التدريب والتغذية السريرية المعتمدة</span>
          </div>
          <div>تقرير ختام الميزوسايكل التدريبي (Mesocycle #{report.mesocycle_number})</div>
        </div>

        {/* Content Block */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '12px' }}>
          
          {/* 1. Trainee Executive Header Card */}
          <div style={{
            border: '1.5px solid #0F172A',
            borderRadius: '10px',
            padding: '12px 14px',
            background: '#F8FAFC',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center'
          }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '15pt', fontWeight: 900, color: '#0F172A' }}>
                {report.client_name}
              </h2>
              <div style={{ fontSize: '9pt', color: '#475569', marginTop: '3px', fontWeight: 700, display: 'flex', gap: '8px' }}>
                <span>كود المشترك: #{report.client_code}</span>
                <span style={{ color: '#D0D5DD', margin: '0 3px' }}>|</span>
                <span>{report.package_name}</span>
                <span style={{ color: '#D0D5DD', margin: '0 3px' }}>|</span>
                <span style={{ color: '#0F172A' }}>الهدف الأساسي: {report.goal_label}</span>
              </div>
            </div>

            <div style={{ textAlign: 'center', background: '#0F172A', color: '#FFFFFF', padding: '8px 16px', borderRadius: '8px' }}>
              <div style={{ fontSize: '7.5pt', fontWeight: 700, letterSpacing: '0.5px' }}>الميزوسايكل</div>
              <div style={{ fontSize: '16pt', fontWeight: 900, fontFamily: 'JetBrains Mono, Cairo, sans-serif' }}>
                W01 - W0{report.total_weeks}
              </div>
            </div>
          </div>

          {/* 2. Executive Verdict & Adherence Banner */}
          <div style={{
            background: '#ECFDF5',
            border: '1px solid #A7F3D0',
            borderRadius: '10px',
            padding: '10px 14px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center'
          }}>
            <div style={{ maxWidth: '80%' }}>
              <span style={{ fontSize: '8pt', fontWeight: 800, color: '#059669', display: 'block', marginBottom: '2px' }}>
                خلاصة التقييم السريري والتنفيذي
              </span>
              <p style={{ margin: 0, fontSize: '9pt', fontWeight: 700, color: '#064E3B', lineHeight: 1.5 }}>
                {report.executive_verdict_ar}
              </p>
            </div>
            <div style={{ textAlign: 'center', minWidth: '65px' }}>
              <div style={{ fontSize: '20pt', fontWeight: 900, color: '#059669', fontFamily: 'JetBrains Mono, Cairo, sans-serif' }}>
                {report.adherence.grade}
              </div>
              <span style={{ fontSize: '7.5pt', color: '#064E3B', fontWeight: 800 }}>
                {shown(report.adherence.combined_adherence_pct, '% التزام')}
              </span>
            </div>
          </div>

          {/* 3. Cumulative Biometric Trajectory */}
          <div>
            <div style={{ fontSize: '9.5pt', fontWeight: 800, color: '#0F172A', marginBottom: '6px', borderRight: '3px solid #0F172A', paddingRight: '6px' }}>
              مسار التحول القياسي والحيوي (Biometric Trajectory)
            </div>

            <table className="debrief-table">
              <thead>
                <tr>
                  <th>المؤشر الفسيولوجي</th>
                  <th>بداية الميزوسايكل</th>
                  <th>نهاية الميزوسايكل</th>
                  <th>صافي التحول</th>
                  <th>معدل التغير الأسبوعي</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td><strong>وزن الجسم الصافي (كجم)</strong></td>
                  <td>{shown(report.biometrics.initial_weight_kg, ' كجم')}</td>
                  <td>{shown(report.biometrics.current_weight_kg, ' كجم')}</td>
                  <td style={{ color: report.biometrics.net_change_kg <= 0 ? '#059669' : '#0284C7', fontWeight: 800 }}>
                    {signed(report.biometrics.net_change_kg, ' كجم')}{report.biometrics.change_percentage === null ? '' : ` (${report.biometrics.change_percentage}%)`}
                  </td>
                  <td style={{ fontWeight: 700 }}>
                    {shown(report.biometrics.weekly_rate_kg, ' كجم / أسبوع')}
                  </td>
                </tr>
                <tr>
                  <td><strong>محيط الخصر (سم)</strong></td>
                  <td>{shown(report.biometrics.start_waist_cm, ' سم')}</td>
                  <td>{shown(report.biometrics.end_waist_cm, ' سم')}</td>
                  <td style={{ color: report.biometrics.net_waist_change_cm <= 0 ? '#059669' : '#0284C7', fontWeight: 800 }}>
                    {signed(report.biometrics.net_waist_change_cm, ' سم')}
                  </td>
                  <td style={{ fontWeight: 700 }}>
                    {report.biometrics.net_waist_change_cm === null ? '--' : `${(Math.abs(report.biometrics.net_waist_change_cm) / report.total_weeks).toFixed(1)} سم / أسبوع`}
                  </td>
                </tr>
                <tr>
                  <td><strong>معدل الالتزام الغذائي</strong></td>
                  <td>مستهدف 100%</td>
                  <td>{shown(report.adherence.diet_adherence_pct, '%')}</td>
                  <td colSpan="2" style={{ color: '#059669', fontWeight: 800 }}>
                    متوسط ما سجله المتدرب في متابعاته
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* 4. Progressive Overload Strength Milestones */}
          {report.strength_milestones.length > 0 && <div>
            <div style={{ fontSize: '9.5pt', fontWeight: 800, color: '#0F172A', marginBottom: '6px', borderRight: '3px solid #0F172A', paddingRight: '6px' }}>
              إنجازات تصعيد الحمل التدريبي (Progressive Overload Milestones)
            </div>

            <table className="debrief-table">
              <thead>
                <tr>
                  <th>الحركة التدريبية المركبة</th>
                  <th>حمولة بداية الميزوسايكل</th>
                  <th>ذروة حمولة الختام</th>
                  <th>صافي تطور القوة</th>
                </tr>
              </thead>
              <tbody>
                {report.strength_milestones.map((m, idx) => (
                  <tr key={idx}>
                    <td><strong>{m.exercise_ar}</strong></td>
                    <td>{m.baseline}</td>
                    <td style={{ fontWeight: 800, color: '#0F172A' }}>{m.milestone}</td>
                    <td style={{ color: '#059669', fontWeight: 900, fontFamily: 'JetBrains Mono, Cairo, sans-serif' }}>
                      {m.delta}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>}

          {/* 5. Biofeedback & Recovery Dynamics */}
          <div style={{
            background: '#F8FAFC',
            border: '1px solid #E2E8F0',
            borderRadius: '10px',
            padding: '10px 14px'
          }}>
            <div style={{ fontSize: '9pt', fontWeight: 800, color: '#0F172A', marginBottom: '6px' }}>
              مؤشرات الاستشفاء والإجهاد التراكمي (Recovery & Neuro-Fatigue Index)
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px', textAlign: 'center' }}>
              <div style={{ background: '#FFFFFF', padding: '6px', borderRadius: '6px', border: '1px solid #E2E8F0' }}>
                <span style={{ fontSize: '7.5pt', color: '#64748B', display: 'block' }}>جودة النوم</span>
                <strong style={{ fontSize: '11pt', color: '#0F172A' }}>{shown(report.biofeedback.avg_sleep_score, ' / 5')}</strong>
              </div>
              <div style={{ background: '#FFFFFF', padding: '6px', borderRadius: '6px', border: '1px solid #E2E8F0' }}>
                <span style={{ fontSize: '7.5pt', color: '#64748B', display: 'block' }}>مستوى الطاقة</span>
                <strong style={{ fontSize: '11pt', color: '#0F172A' }}>{shown(report.biofeedback.avg_energy_score, ' / 5')}</strong>
              </div>
              <div style={{ background: '#FFFFFF', padding: '6px', borderRadius: '6px', border: '1px solid #E2E8F0' }}>
                <span style={{ fontSize: '7.5pt', color: '#64748B', display: 'block' }}>الإجهاد العصبي</span>
                <strong style={{ fontSize: '11pt', color: '#0F172A' }}>{shown(report.biofeedback.avg_stress_score, ' / 5')}</strong>
              </div>
              <div style={{ background: report.biofeedback.fatigue_level === 'HIGH' ? '#FEF2F2' : '#F0FDF4', padding: '6px', borderRadius: '6px', border: `1px solid ${report.biofeedback.fatigue_level === 'HIGH' ? '#FECACA' : '#BBF7D0'}` }}>
                <span style={{ fontSize: '7.5pt', color: '#64748B', display: 'block' }}>مستوى الإجهاد التراكمي</span>
                <strong style={{ fontSize: '10pt', color: report.biofeedback.fatigue_level === 'HIGH' ? '#DC2626' : '#16A34A' }}>
                  {report.biofeedback.fatigue_level === 'HIGH' ? 'إجهاد مرتفع' : report.biofeedback.fatigue_level === 'MODERATE' ? 'إجهاد معتدل' : report.biofeedback.fatigue_level === 'LOW' ? 'استشفاء مثالي' : '--'}
                </strong>
              </div>
            </div>
          </div>

        </div>

        {/* Running Footer */}
        <div className="running-footer">
          <span>صفحة 1 من 2 | تقرير الأداء الفسيولوجي المعتمد</span>
          <span>منظومة Z Coaching Platform | دقة سريرية بنسبة 100%</span>
        </div>

      </div>

      {/* =========================================================================
          PAGE 2: Weekly Checkin Log & Next Mesocycle Directives
          ========================================================================= */}
      <div className="pdf-page-container">
        
        {/* Running Header */}
        <div className="running-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ background: '#0F172A', color: '#FFFFFF', padding: '2px 6px', borderRadius: '4px', fontSize: '7.5pt' }}>Z COACHING</span>
            <span>منظومة التدريب والتغذية السريرية المعتمدة</span>
          </div>
          <div>توجيهات الميزوسايكل القادم والاعتماد السريري</div>
        </div>

        {/* Content Block */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '12px' }}>
          
          {/* 1. Weekly Checkin Log Table */}
          <div>
            <div style={{ fontSize: '9.5pt', fontWeight: 800, color: '#0F172A', marginBottom: '6px', borderRight: '3px solid #0F172A', paddingRight: '6px' }}>
              سجل تقارير المتابعة الأسبوعية المفصلة (Weekly Checkin Progression)
            </div>

            <table className="debrief-table">
              <thead>
                <tr>
                  <th>الأسبوع</th>
                  <th>التاريخ</th>
                  <th>الوزن</th>
                  <th>محيط الخصر</th>
                  <th>التزام الدايت</th>
                  <th>التزام التمرين</th>
                  <th>النوم</th>
                  <th>ملاحظات الكوتش</th>
                </tr>
              </thead>
              <tbody>
                {checkinsList.map((ch, idx) => (
                  <tr key={idx}>
                    <td style={{ fontWeight: 800 }}>W{ch.week_number || (idx + 1)}</td>
                    <td style={{ fontSize: '7.5pt', color: '#64748B' }}>{ch.date ? new Date(ch.date).toLocaleDateString('en-GB') : '--'}</td>
                    <td style={{ fontWeight: 800 }}>{shown(ch.weight_kg, ' كجم')}</td>
                    <td>{shown(ch.waist_circumference_cm, ' سم')}</td>
                    <td>{shown(ch.nutrition_adherence_percent, '%')}</td>
                    <td>{shown(ch.workout_adherence_percent, '%')}</td>
                    <td>{shown(ch.sleep_quality, ' / 5')}</td>
                    <td style={{ fontSize: '7.5pt', color: '#334155' }}>{ch.notes || '--'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 2. Next Mesocycle Clinical Prescription Directives */}
          <div style={{
            background: '#FFFFFF',
            border: '1.5px solid #0F172A',
            borderRadius: '10px',
            padding: '12px 14px'
          }}>
            <div style={{ fontSize: '10pt', fontWeight: 900, color: '#0F172A', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <ShieldCheck size={16} color="#0284C7" />
              <span>توجيهات ووصفة الميزوسايكل القادم (Next Mesocycle Directives)</span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {report.next_mesocycle_directives.map((dir, idx) => (
                <div key={idx} style={{
                  fontSize: '8.5pt',
                  fontWeight: 700,
                  color: '#1E293B',
                  lineHeight: 1.5,
                  display: 'flex',
                  alignItems: 'baseline',
                  gap: '6px',
                  background: '#F8FAFC',
                  padding: '6px 10px',
                  borderRadius: '6px',
                  border: '1px solid #E2E8F0'
                }}>
                  <span style={{ color: '#0284C7', fontWeight: 900 }}>[0{idx + 1}]</span>
                  <span>{dir}</span>
                </div>
              ))}
            </div>
          </div>

          {/* 3. Official Validation & Sign-off Block */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: '1.5fr 1fr',
            gap: '12px',
            marginTop: 'auto'
          }}>
            {/* Signature Block */}
            <div style={{
              background: '#F8FAFC',
              border: '1px solid #E2E8F0',
              borderRadius: '8px',
              padding: '10px 14px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between'
            }}>
              <div>
                <span style={{ fontSize: '8pt', color: '#64748B', fontWeight: 700 }}>المشرف الفني والإكلينيكي:</span>
                <div style={{ fontSize: '11pt', fontWeight: 900, color: '#0F172A', marginTop: '2px' }}>
                  كابتن كريم زكريا - Z Coaching Platform
                </div>
              </div>
              <div style={{ fontSize: '7.5pt', color: '#64748B', marginTop: '10px' }}>
                حرر بتاريخ: {new Date().toLocaleDateString('ar-EG', { year: 'numeric', month: 'long', day: 'numeric' })}
              </div>
            </div>

            {/* Official Seal & Stamp */}
            <div style={{
              background: '#0F172A',
              color: '#FFFFFF',
              borderRadius: '8px',
              padding: '10px 14px',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              alignItems: 'center'
            }}>
              <div style={{ fontSize: '8.5pt', fontWeight: 900, letterSpacing: '0.5px' }}>
                Z CLINICAL VALIDATION SEAL
              </div>
              <div style={{ fontSize: '7pt', color: '#94A3B8', marginTop: '3px' }}>
                معتمد فسيولوجياً وحركياً
              </div>
              <div style={{
                marginTop: '6px',
                border: '1px solid #38BDF8',
                borderRadius: '4px',
                padding: '2px 8px',
                fontSize: '7.5pt',
                color: '#38BDF8',
                fontWeight: 800
              }}>
                VERIFIED MESOCYCLE #{report.mesocycle_number}
              </div>
            </div>
          </div>

        </div>

        {/* Running Footer */}
        <div className="running-footer">
          <span>صفحة 2 من 2 | تقرير الأداء الفسيولوجي المعتمد</span>
          <span>منظومة Z Coaching Platform | دقة سريرية بنسبة 100%</span>
        </div>

      </div>

    </div>
  );
}

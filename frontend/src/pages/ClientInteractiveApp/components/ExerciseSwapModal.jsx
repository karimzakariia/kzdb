import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import { API_BASE } from '../../../config/api';
import { getExerciseDisplayNames } from '../../../utils/exerciseTranslator';
import { getGymRushEquivalentSwap } from '../../../utils/biomechanicsFirewallEngine';
import { getCachedGymRushCatalog } from '../../../utils/offlineWorkoutSync';
import { realInjuries } from '../../../utils/jointSafety';

/** The exercise after a swap: every name and media field belongs to the new movement. */
function swappedExercise(oldEx, next) {
  const code = String(next.code || oldEx.code || '').toUpperCase();
  const names = getExerciseDisplayNames({ code, name_ar: next.nameAr, name_en: next.nameEn });
  const images = next.images || [];
  return {
    ...oldEx,
    id: next.code || oldEx.id,
    code,
    name: names.nameEn,
    nameEn: names.nameEn,
    nameAr: names.nameAr,
    name_en: names.nameEn,
    name_ar: names.nameAr,
    muscle_group: next.muscle_group || '',
    muscle_ar: next.muscle_ar || '',
    equipment: next.equipment || '',
    equipment_ar: next.equipment_ar || '',
    cues_ar: next.cues_ar || '',
    mistakes_ar: next.mistakes_ar || '',
    video_url: next.video_url || '',
    video_id: next.video_id || '',
    image_stretch: next.image_stretch || images[0] || `/exercises/${code}/0.jpg`,
    image_contraction: next.image_contraction || images[1] || `/exercises/${code}/1.jpg`,
    safetyNote: next.safetyNote,
    // The coach's note was written for the replaced movement.
    coachNote: '',
  };
}

export default function ExerciseSwapModal({
  exerciseSwapTarget,
  onClose,
  setWorkoutSession,
  clientInjuries = []
}) {
  const [exerciseSwapFilter, setExerciseSwapFilter] = useState('ALL'); // ALL | GYM | HOME
  const [exerciseSwapsList, setExerciseSwapsList] = useState([]);
  const [loadingExerciseSwaps, setLoadingExerciseSwaps] = useState(false);
  const [swapsUnavailable, setSwapsUnavailable] = useState(false);
  const injuries = realInjuries(clientInjuries || []);
  const injuryQuery = injuries.join(',');
  // What the client owns, carried on the exercise. Unknown means body weight only.
  const ownedEquipment = exerciseSwapTarget?.exercise?.ownedEquipment || ['BODYWEIGHT'];

  useEffect(() => {
    if (!exerciseSwapTarget?.exercise) {
      setExerciseSwapsList([]);
      setExerciseSwapFilter('ALL');
      return;
    }
    const targetEx = exerciseSwapTarget.exercise;
    const exCode = targetEx.code || targetEx.id || targetEx.exercise_code || targetEx.name;

    setLoadingExerciseSwaps(true);
    setSwapsUnavailable(false);
    setExerciseSwapsList([]);
    fetch(`${API_BASE}/api/v1/exercises/swaps/${encodeURIComponent(exCode)}?environment=${encodeURIComponent(exerciseSwapFilter)}&injury=${encodeURIComponent(injuryQuery)}`)
      .then(res => {
        if (res.ok === false) setSwapsUnavailable(true);
        return res.json();
      })
      .then(data => {
        if (data && Array.isArray(data.swaps) && data.swaps.length > 0) {
          setExerciseSwapsList(data.swaps);
        } else {
          setExerciseSwapsList([]);
        }
      })
      .catch(err => {
        console.warn('Network offline or weak in gym, checking local cached gym rush catalog:', err);
        const cachedCatalog = getCachedGymRushCatalog();
        // The saved list (one entry per machine) has no joint information: with a recorded injury it
        // cannot be trusted, and it is offered only when the client owns what it needs.
        const entry = !injuryQuery && cachedCatalog?.[String(exCode).toUpperCase()];
        if (entry && getGymRushEquivalentSwap(exCode, ownedEquipment, []).found) {
          const [, nameAr, nameEn] = String(entry.swap_name_ar).match(/^(.*?)\s*\(([^)]*[A-Za-z][^)]*)\)\s*$/) || [null, entry.swap_name_ar, ''];
          setExerciseSwapsList([{
            exercise_id: entry.swap_id,
            name_ar: nameAr,
            name_en: nameEn,
            cues_ar: entry.coaching_cue_ar,
            rationale_ar: 'بديل محفوظ على جهازك',
          }]);
        } else {
          setSwapsUnavailable(true);
        }
      })
      .finally(() => {
        setLoadingExerciseSwaps(false);
      });
  }, [exerciseSwapTarget, exerciseSwapFilter, injuryQuery]);

  if (!exerciseSwapTarget) return null;

  return (
    <div 
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: 'rgba(15, 23, 42, 0.7)',
        backdropFilter: 'blur(5px)',
        zIndex: 130,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px'
      }}
      onClick={onClose}
    >
      <div 
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '480px',
          background: '#FFFFFF',
          color: '#0F172A',
          borderRadius: '16px',
          padding: '20px',
          direction: 'rtl',
          boxShadow: '0 10px 40px rgba(0, 0, 0, 0.25)',
          maxHeight: '85vh',
          overflowY: 'auto'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #F1F5F9', paddingBottom: '10px', marginBottom: '12px' }}>
          <div>
            <span style={{ fontSize: '0.68rem', fontWeight: 800, color: '#0284C7', background: '#E0F2FE', padding: '2px 8px', borderRadius: '6px' }}>
              محرك البدائل الحركية المتطابقة
            </span>
            <h3 style={{ margin: '4px 0 0 0', fontSize: '0.98rem', fontWeight: 800, color: '#0F172A' }}>
              بدائل لـ: {exerciseSwapTarget.exercise.name}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{ background: '#F1F5F9', border: 'none', borderRadius: '50%', width: '28px', height: '28px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            <X size={14} color="#64748B" />
          </button>
        </div>

        {/* Filter Chips: All, Rush, Gym, Home */}
        <div style={{ display: 'flex', gap: '4px', background: '#F8FAFC', padding: '4px', borderRadius: '8px', border: '1px solid #E2E8F0', marginBottom: '12px' }}>
          {[
            { id: 'ALL', label: 'كافة البدائل' },
            { id: 'RUSH', label: 'بدائل الزحمة' },
            { id: 'GYM', label: 'بدائل الجيم' },
            { id: 'HOME', label: 'المنزل / دمبلز' }
          ].map(f => (
            <button
              key={f.id}
              type="button"
              onClick={() => setExerciseSwapFilter(f.id)}
              style={{
                flex: 1,
                padding: '4px 6px',
                borderRadius: '6px',
                border: 'none',
                fontSize: '0.72rem',
                fontWeight: 700,
                cursor: 'pointer',
                background: exerciseSwapFilter === f.id ? '#0284C7' : 'transparent',
                color: exerciseSwapFilter === f.id ? '#FFFFFF' : '#64748B',
                transition: 'all 0.12s ease'
              }}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* FEATURED INSTANT GYM RUSH CARD */}
        {(() => {
          const targetEx = exerciseSwapTarget?.exercise;
          const exCode = targetEx?.code || targetEx?.id || targetEx?.exercise_code || targetEx?.name || '';
          const rushResult = getGymRushEquivalentSwap(exCode, ownedEquipment, injuries);

          if (!rushResult || !rushResult.found) return null;
          if (exerciseSwapFilter !== 'ALL' && exerciseSwapFilter !== 'RUSH' && exerciseSwapFilter !== 'GYM') return null;

          return (
            <div style={{
              background: 'linear-gradient(135deg, #F0F9FF 0%, #E0F2FE 100%)',
              border: '1.5px solid #7DD3FC',
              borderRadius: '14px',
              padding: '12px 14px',
              marginBottom: '14px',
              boxShadow: '0 2px 6px rgba(2, 132, 199, 0.08)'
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <span style={{ fontSize: '0.68rem', fontWeight: 800, color: '#0369A1', background: '#FFFFFF', padding: '2px 8px', borderRadius: '6px' }}>
                  بديل زحمة الجيم الفوري (تطابق بيوميكانيكي)
                </span>
                <span style={{ fontSize: '0.66rem', color: '#0284C7', fontWeight: 700 }}>
                  نفس منحنى المقاومة
                </span>
              </div>
              <strong style={{ display: 'block', fontSize: '0.86rem', color: '#0F172A', marginBottom: '4px' }}>
                {rushResult.biomechanical_swap_ar}
              </strong>
              <p style={{ margin: '0 0 10px 0', fontSize: '0.72rem', color: '#475569', lineHeight: 1.4 }}>
                {rushResult.coaching_cue_ar}
              </p>
              <button
                type="button"
                onClick={() => {
                  setWorkoutSession(prev => {
                    const updated = [...prev.exercises];
                    const oldEx = updated[exerciseSwapTarget.exIdx];
                    // "Arabic name (English name)"
                    const parts = String(rushResult.biomechanical_swap_ar).match(/^(.*?)\s*\(([^)]*[A-Za-z][^)]*)\)\s*$/);
                    updated[exerciseSwapTarget.exIdx] = swappedExercise(oldEx, {
                      code: rushResult.swap_id,
                      nameAr: parts ? parts[1] : rushResult.biomechanical_swap_ar,
                      nameEn: parts ? parts[2] : '',
                      cues_ar: rushResult.coaching_cue_ar,
                      safetyNote: `بديل فوري لزحمة الجيم: ${rushResult.coaching_cue_ar}`
                    });
                    return { ...prev, exercises: updated };
                  });
                  onClose();
                }}
                style={{
                  width: '100%',
                  background: '#0284C7',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '8px',
                  padding: '8px',
                  fontSize: '0.76rem',
                  fontWeight: 800,
                  cursor: 'pointer',
                  textAlign: 'center'
                }}
              >
                اعتماد بديل الزحمة فوراً وتخطي الانتظار
              </button>
            </div>
          );
        })()}

        <p style={{ fontSize: '0.74rem', color: '#64748B', marginBottom: '12px', lineHeight: 1.4 }}>
          الجهاز في الجيم زحمة أو مشغول؟ اختر أي بديل من البدائل التالية، يضمن المحرك تطابق زاوية الشد والأمان الحركي الكامل:
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {loadingExerciseSwaps ? (
            <div style={{ padding: '24px', textAlign: 'center', color: '#64748B', fontSize: '0.78rem' }}>
              جاري فحص البدائل المطابقة حركياً وميكانيكياً...
            </div>
          ) : (() => {
            const filtered = exerciseSwapsList.filter(s => {
              if (exerciseSwapFilter === 'GYM') return s.environment === 'GYM' || s.environment === 'GYM_OR_HOME';
              if (exerciseSwapFilter === 'HOME') return s.environment === 'HOME' || s.environment === 'GYM_OR_HOME' || s.equipment === 'DUMBBELL' || s.equipment === 'BODYWEIGHT' || s.equipment === 'RESISTANCE_BAND';
              return true;
            });

            if (filtered.length > 0) {
              return filtered.map((sw, sIdx) => {
                const isTwin = Boolean(sw.is_coach_twin);
                return (
                  <div 
                    key={sIdx}
                    style={{
                      background: isTwin ? '#F0F9FF' : '#F8FAFC',
                      border: `1px solid ${isTwin ? '#BAE6FD' : '#E2E8F0'}`,
                      borderRadius: '12px',
                      padding: '10px 12px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '8px'
                    }}
                  >
                    <div style={{ flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginBottom: '2px' }}>
                        <strong style={{ fontSize: '0.82rem', color: '#0F172A', direction: 'ltr', display: 'inline-block' }}>
                          {getExerciseDisplayNames(sw).nameEn}
                        </strong>
                        {isTwin && (
                          <span style={{ fontSize: '0.65rem', background: '#0284C7', color: '#FFFFFF', padding: '1px 6px', borderRadius: '6px', fontWeight: 800 }}>
                            بديل توأم مباشر
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '0.72rem', color: '#64748B', fontWeight: 600, marginBottom: '2px' }}>
                        {getExerciseDisplayNames(sw).nameAr}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.68rem', color: '#059669', fontWeight: 600 }}>
                          {sw.rationale_ar || sw.rationale || 'تطابق زاوية الشد والأمان الحركي'}
                        </span>
                        {sw.equipment_ar && (
                          <span style={{ fontSize: '0.65rem', background: '#E2E8F0', color: '#334155', padding: '1px 5px', borderRadius: '6px', fontWeight: 600 }}>
                            {sw.equipment_ar}
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setWorkoutSession(prev => {
                          const updated = [...prev.exercises];
                          const oldEx = updated[exerciseSwapTarget.exIdx];
                          updated[exerciseSwapTarget.exIdx] = swappedExercise(oldEx, {
                            ...sw,
                            code: sw.exercise_code || sw.exercise_id || sw.id || sw.code,
                            nameAr: sw.name_ar || sw.name,
                            nameEn: sw.name_en,
                            safetyNote: isTwin ? 'تم الاستبدال بالبديل التوأم المباشر' : `تم التبديل الذكي اليوم: ${sw.rationale_ar || sw.rationale || 'تطابق زاوية الشد'}`
                          });
                          return { ...prev, exercises: updated };
                        });
                        onClose();
                      }}
                      style={{
                        background: '#0284C7',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '8px',
                        padding: '6px 12px',
                        fontSize: '0.74rem',
                        fontWeight: 800,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        flexShrink: 0
                      }}
                    >
                      اعتماد البديل
                    </button>
                  </div>
                );
              });
            }

            // Nothing the engine can vouch for: say so, never offer an unchecked movement.
            return (
              <div role="status" style={{ padding: '20px 12px', textAlign: 'center', color: '#475569', fontSize: '0.78rem', background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '12px', lineHeight: 1.7 }}>
                {swapsUnavailable
                  ? 'تعذر تحميل البدائل الآن. تأكد من الاتصال وحاول مرة أخرى.'
                  : 'لا يوجد بديل آمن ومناسب لهذا التمرين حالياً. انتظر الجهاز أو اطلب بديلاً من الكوتش.'}
              </div>
            );
          })()}
        </div>
      </div>
    </div>
  );
}

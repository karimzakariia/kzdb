import React, { useState, useEffect, useMemo } from 'react';
import { ArrowRightLeft, Dumbbell, Search, X, ShieldCheck, Zap } from 'lucide-react';
import { ADD_EX_MUSCLE_CATEGORIES, ADD_EX_EQUIPMENT_OPTIONS } from '../../constants/coachEditorConstants';
import { getExerciseDisplayNames } from '../../../../utils/exerciseTranslator';
import { arabizeExerciseCodes } from '../../utils/arabicCodes.js';
import { arabicSearchMatch, normalizeArabic } from '../../../../utils/searchUtils';
import { getShortMuscleName, getShortEquipmentName } from '../../../ExerciseLibrary';
import { getTorqueMatchedSwaps, RESISTANCE_PROFILES } from '../../../../utils/biomechanicalSwapEngine';
import { getGymRushEquivalentSwap, JOINT_PAIN_SWAP_MATRIX } from '../../../../utils/biomechanicsFirewallEngine';
import { swapUnsuitableReasons, ownedEquipmentForEnvironment } from '../../../../utils/exerciseSafety';
import { findCatalogExercise, muscleGroupOf } from '../../../../utils/exerciseMuscleGroup';
import { hidesNordicForKnee, legTargetOf, painJoints, realInjuries, LEG_EXTENSION_PATTERN } from '../../../../utils/jointSafety';
import { swapCodeFor } from '../../../../utils/swapCode';
import CurvedSelect from '../../../../components/common/CurvedSelect';

export { ownedEquipmentForEnvironment };

export function CoachSwapExerciseModal({
  swapExModal,
  setSwapExModal,
  swapExSearch,
  setSwapExSearch,
  allExercisesList,
  handleExecuteExerciseSwap,
  clientInjuries,
  clientTrainingEnvironment,
  clientKneePain
}) {
  const [activeTab, setActiveTab] = useState('ALL');
  // The coach decides: unsuitable movements are one click away, each with its reason.
  const [showUnsuitable, setShowUnsuitable] = useState(false);
  useEffect(() => { setShowUnsuitable(false); }, [swapExModal.currentEx]);
  // B23-27: what the client owns — shown in the header and gates the Gym Rush equivalent.
  const owned = useMemo(() => ownedEquipmentForEnvironment(clientTrainingEnvironment), [clientTrainingEnvironment]);

  if (!swapExModal.open || !swapExModal.currentEx) return null;

  const curId = swapExModal.currentEx.code || swapExModal.currentEx.id;
  const curMatch = findCatalogExercise(allExercisesList, curId)
    || allExercisesList.find(e => swapExModal.currentEx.name && (e.name_ar === swapExModal.currentEx.name || e.name === swapExModal.currentEx.name));
  // Every suggestion stays on this muscle group; the search box below still covers the whole library.
  const curGroup = curMatch?.muscle_group || muscleGroupOf(allExercisesList, curId, swapExModal.currentEx.muscle_group);
  const twinAltIds = Array.isArray(curMatch?.alternatives) ? curMatch.alternatives : [];

  const profile = { injuries: clientInjuries || [], training_environment: clientTrainingEnvironment, knee_pain_level: clientKneePain };
  const reasonsFor = (code, equipment) => swapUnsuitableReasons(code, equipment, profile, owned);
  const toCode = (text) => String(text || '').toUpperCase().replace(/[^A-Z]+/g, '_').replace(/^_|_$/g, '').replace(/^DB_/, 'DUMBBELL_');
  let hiddenCount = 0;
  // Suitable first; the rest only when asked for.
  const visible = (rows, reasonsOf) => {
    // A Nordic curl is not even an option for an injured knee: not listed, not counted as hidden.
    const marked = rows.filter((row) => !hidesNordicForKnee(row, clientInjuries)).map((row) => ({ ...row, unsuitable: reasonsOf(row) }));
    const bad = marked.filter((row) => row.unsuitable.length > 0);
    hiddenCount += bad.length;
    return [...marked.filter((row) => row.unsuitable.length === 0), ...(showUnsuitable ? bad : [])];
  };
  const byCatalog = (e) => reasonsFor(e.code || e.id, e.equipment);
  const sameGroup = (code) => {
    const group = muscleGroupOf(allExercisesList, code);
    return !curGroup || !group || group === curGroup;
  };
  // LEGS mixes quads, hamstrings, glutes and adductors: a leg extension suggests quads only.
  const curTarget = curGroup === 'LEGS' ? legTargetOf(curMatch, curId) : null;
  const legExtension = [curId, curMatch?.id].some((code) => LEG_EXTENSION_PATTERN.test(String(code || '').toUpperCase()));
  const sameTarget = (code) => !legExtension
    || legTargetOf(findCatalogExercise(allExercisesList, code), code) === 'QUADS';
  const reasonLine = (row) => row.unsuitable?.length > 0 && (
    <div style={{ fontSize: '10.5px', color: '#B91C1C', fontWeight: 700, marginTop: '2px' }}>غير مناسب: {row.unsuitable.join('، ')}</div>
  );

  // 1. Direct Twin alternatives (from Bidirectional Smart Linker)
  const twinExercises = visible(allExercisesList.filter(e => (twinAltIds.includes(e.id) || twinAltIds.includes(e.code)) && sameTarget(e.code || e.id)), byCatalog);

  // 2. Torque-Matched Biomechanical Swaps
  const torqueData = getTorqueMatchedSwaps(curId || curMatch?.name_en || swapExModal.currentEx.name);
  // A variation is the same movement on other equipment: checked by its own name and the original's.
  // A "Variation" row is the current movement itself, so it keeps its target.
  const torqueRows = (Array.isArray(torqueData?.matched_swaps) ? torqueData.matched_swaps : [])
    .filter((swap) => /Variation/.test(swap.name) || sameTarget(toCode(swap.name)));
  const torqueSwaps = visible(torqueRows, (swap) => [...new Set([
    ...reasonsFor(toCode(swap.name), null),
    ...(/Variation/.test(swap.name) ? reasonsFor(curId, null).filter((reason) => !reason.startsWith('محتاج')) : []),
  ])]);

  // 3. Gym Rush Equivalence Swap (Machine Busy / Out of Order) — gated by what the client owns (B23-27).
  const rushKey = curId || curMatch?.name_en || swapExModal.currentEx.name;
  const gatedRush = getGymRushEquivalentSwap(rushKey, owned?.codes || null, clientInjuries);
  const anyRush = getGymRushEquivalentSwap(rushKey);
  const rushRows = visible(anyRush.found && sameGroup(toCode(anyRush.swap_id)) && sameTarget(toCode(anyRush.swap_id)) ? [gatedRush.found ? gatedRush : anyRush] : [], () => (gatedRush.found
    ? []
    : [getGymRushEquivalentSwap(rushKey, null, clientInjuries).found ? 'محتاج أداة مش عند العميل' : 'بيحمّل مفصل مصاب عند العميل']));
  const gymRushData = rushRows[0] || { found: false };

  // 4. Joint Pain Firewall Swaps
  let jointPainMatches = [];
  const normalizedCurId = String(curId || '').toUpperCase();
  Object.entries(JOINT_PAIN_SWAP_MATRIX).forEach(([jointKey, jointData]) => {
    // The knee entry names the open-chain code only: it serves every leg extension of an injured knee.
    const isForbidden = jointData.forbidden_movements.some(m => normalizedCurId.includes(m) || m.includes(normalizedCurId))
      || (jointKey === 'KNEE_PATELLAR' && legExtension && realInjuries(clientInjuries || []).some((i) => painJoints(i).includes('KNEE')));
    if (isForbidden) {
      jointPainMatches.push({
        joint: jointKey,
        swaps: visible(jointData.recommended_swaps.filter((swap) => sameGroup(toCode(swap.id)) && sameTarget(toCode(swap.id))), (swap) => {
          const code = toCode(swap.id);
          // The banded squat has no library record, and it does need its band.
          return reasonsFor(code, allExercisesList.find(e => e.code === code || e.id === code)?.equipment
            || (/BANDED/.test(code) ? 'RESISTANCE_BAND' : undefined));
        })
      });
    }
  });

  // 5. Generic / Other Compatible Alternatives
  const otherCandidates = visible(allExercisesList.filter(e => {
    if (e.id === curId || e.code === curId || (!swapExSearch && e === curMatch)) return false;
    if (twinAltIds.includes(e.id) || twinAltIds.includes(e.code)) return false;
    // An unknown exercise gets no suggestions rather than the whole library.
    if (!swapExSearch) return Boolean(curGroup) && e.muscle_group === curGroup && sameTarget(e.code || e.id);
    return arabicSearchMatch(e.name_ar, swapExSearch) ||
      arabicSearchMatch(e.name_en, swapExSearch) ||
      arabicSearchMatch(e.name, swapExSearch) ||
      arabicSearchMatch(e.id, swapExSearch) ||
      (Array.isArray(e.aliases) && e.aliases.some(a => arabicSearchMatch(a, swapExSearch)));
  }), byCatalog);
  // 6. Library exercises for the same muscle with nothing against them: the joint card's own rows.
  // Fails closed: an injury with no known joint cannot be promised spared.
  const injured = realInjuries(clientInjuries || []);
  const matrixCodes = new Set(jointPainMatches.flatMap((m) => m.swaps.map((swap) => toCode(swap.id))));
  const jointSafeRows = !curGroup || injured.length === 0 || injured.some((i) => painJoints(i).length === 0) ? []
    : allExercisesList.filter((e) => e !== curMatch && e.id !== curId && e.code !== curId
      && e.muscle_group === curGroup && (curGroup !== 'LEGS' || (curTarget && legTargetOf(e) === curTarget))
      && !matrixCodes.has(String(e.code || e.id).toUpperCase())
      && !(legExtension && LEG_EXTENSION_PATTERN.test(String(e.code || e.id).toUpperCase()))
      && !hidesNordicForKnee(e, clientInjuries) && byCatalog(e).length === 0);
  const jointCount = jointPainMatches.reduce((acc, m) => acc + m.swaps.length, 0) + jointSafeRows.length;
  const jointRowsOnly = activeTab === 'JOINT_SAFE' && !swapExSearch;
  const libraryRows = jointRowsOnly ? jointSafeRows : otherCandidates;
  const emptyTab = { TWIN: twinExercises.length, TORQUE: torqueSwaps.length, GYM_RUSH: rushRows.length, JOINT_SAFE: jointCount }[activeTab] === 0;

  const handleSelectSwapCandidate = (candidate) => {
    if (candidate.id && candidate.muscle_group) {
      handleExecuteExerciseSwap(swapExModal.sessionIdx, swapExModal.exIdx, candidate);
      return;
    }

    // Exact code or alias, then exact name. Never a partial or empty match: it can name another movement.
    const nameKeys = (row) => [row.name, row.name_en, row.name_ar].filter(Boolean).map(normalizeArabic);
    const picked = nameKeys(candidate);
    const existing = [candidate.code, candidate.swap_id, candidate.id].map((key) => findCatalogExercise(allExercisesList, key)).find(Boolean)
      || allExercisesList.find((e) => nameKeys(e).some((name) => picked.includes(name)));

    if (existing) {
      handleExecuteExerciseSwap(swapExModal.sessionIdx, swapExModal.exIdx, existing);
      return;
    }

    const code = String(candidate.code || candidate.swap_id || candidate.id || swapCodeFor(candidate, curId)).toUpperCase();
    const synthetic = {
      id: candidate.id || candidate.code || code,
      code,
      name: candidate.name || candidate.name_en || candidate.name_ar || 'بديل تدريبي',
      name_en: candidate.name_en || candidate.name || candidate.name_ar,
      name_ar: candidate.name_ar || candidate.name || 'بديل تدريبي متطابق',
      equipment: candidate.equipment || 'أوزان / أجهزة',
      muscle_group: candidate.muscle_group || swapExModal.currentEx?.muscle_group || 'GENERAL',
      safetyNote: candidate.rationale_ar || candidate.coaching_cue_ar || candidate.biomechanical_advantage_ar || 'أداء محكوم مع عزل المفاصل',
      profile: candidate.profile || 'MID_RANGE_COMPOUND',
    };
    handleExecuteExerciseSwap(swapExModal.sessionIdx, swapExModal.exIdx, synthetic);
  };

  const getProfileBadgeLabel = (profile) => {
    if (profile === RESISTANCE_PROFILES.LENGTHENED_OVERLOAD) return 'أقصى استطالة (Lengthened)';
    if (profile === RESISTANCE_PROFILES.SHORTENED_OVERLOAD) return 'أقصى انقباض (Shortened)';
    if (profile === RESISTANCE_PROFILES.MID_RANGE_COMPOUND) return 'مركب متعدد المفاصل (Compound)';
    return 'مطابق ميكانيكياً';
  };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.5)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999, padding: '16px' }} dir="rtl">
      <div style={{ maxWidth: '640px', width: '100%', background: '#FFFFFF', borderRadius: '24px', border: '1px solid #E2E8F0', padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px', maxHeight: '88vh', boxShadow: '0 20px 50px rgba(0,0,0,0.15)' }}>
        
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #F1F5F9', paddingBottom: '8px' }}>
          <div>
            <h4 style={{ margin: 0, fontSize: '13.5px', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <ArrowRightLeft size={15} color="#0284C7" />
              <span>بدائل التمرين الذكية لـ ({arabizeExerciseCodes(getExerciseDisplayNames(swapExModal.currentEx).nameEn)})</span>
            </h4>
            <span style={{ fontSize: '10.5px', color: '#64748B', marginTop: '2px', display: 'block' }}>
              منظومة متكاملة: تطابق عزم الدوران، بدائل زحمة الجيم، وجدار أمان المفاصل
            </span>
            {/* B23-27: what the client owns, so the coach picks only what the client can do. */}
            {owned && (
              <span style={{ fontSize: '10.5px', color: '#0284C7', marginTop: '2px', display: 'block', fontWeight: 700 }}>
                أدوات العميل: {owned.labelAr}
              </span>
            )}
          </div>
          <button type="button" onClick={() => setSwapExModal({ open: false, sessionIdx: null, exIdx: null, currentEx: null })} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748B' }}>
            <X size={15} />
          </button>
        </div>

        {/* Filter Navigation Tabs */}
        <div style={{ display: 'flex', gap: '6px', background: '#F8FAFC', padding: '4px', borderRadius: '9999px', border: '1px solid #E2E8F0', flexWrap: 'wrap' }}>
          {[
            { id: 'ALL', label: 'كافة البدائل' },
            { id: 'TWIN', label: `التوأم المباشر (${twinExercises.length})` },
            { id: 'TORQUE', label: `عزم الدوران (${torqueSwaps.length})` },
            { id: 'GYM_RUSH', label: gymRushData.found ? 'بديل زحمة الجيم (متاح)' : 'بديل زحمة الجيم' },
            { id: 'JOINT_SAFE', label: `أمان المفاصل (${jointCount})` },
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              style={{
                flex: 1,
                minWidth: '85px',
                padding: '5px 8px',
                borderRadius: '9999px',
                border: 'none',
                background: activeTab === tab.id ? '#673DE6' : 'transparent',
                color: activeTab === tab.id ? '#FFFFFF' : '#475569',
                fontSize: '11px',
                fontWeight: 700,
                cursor: 'pointer',
                transition: 'all 0.12s ease',
                whiteSpace: 'nowrap',
                textAlign: 'center'
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Search */}
        <div style={{ position: 'relative' }}>
          <input
            type="text"
            placeholder="ابحث بالاسم العربي، الإنجليزي، أو الكود..."
            value={swapExSearch}
            onChange={(e) => setSwapExSearch(e.target.value)}
            style={{ width: '100%', height: '34px', borderRadius: '9999px', border: '1px solid #CBD5E1', padding: '0 32px 0 12px', fontSize: '11.5px', outline: 'none', boxSizing: 'border-box' }}
          />
          <Search size={13} style={{ position: 'absolute', right: '11px', top: '11px', color: '#94A3B8' }} />
        </div>

        {(hiddenCount > 0 || showUnsuitable) && (
          <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', fontWeight: 700, color: '#475569', cursor: 'pointer' }}>
            <input type="checkbox" checked={showUnsuitable} onChange={(e) => setShowUnsuitable(e.target.checked)} />
            <span>عرض غير المناسب للإصابة أو الأدوات</span>
          </label>
        )}

        {/* Exercises List Container */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', overflowY: 'auto', maxHeight: '420px', paddingRight: '2px' }}>

          {emptyTab && !swapExSearch && (
            <div role="status" style={{ padding: '16px', textAlign: 'center', color: '#64748B', fontSize: '11.5px' }}>
              لا يوجد بديل مناسب لهذا العميل في هذا القسم.
            </div>
          )}
          
          {/* Section 1: Direct Twin Swaps */}
          {(activeTab === 'ALL' || activeTab === 'TWIN') && twinExercises.length > 0 && !swapExSearch && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#F0F9FF', border: '1px solid #BAE6FD', padding: '5px 10px', borderRadius: '9999px' }}>
                <span style={{ fontSize: '11px', fontWeight: 800, color: '#0284C7', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <ArrowRightLeft size={13} />
                  <span>البدائل التوأم المباشرة (الربط التبادلي الذكي)</span>
                </span>
                <span style={{ fontSize: '10px', fontWeight: 700, color: '#0284C7' }}>{twinExercises.length} بديل معتمد</span>
              </div>

              {twinExercises.map((twinEx, tIdx) => (
                <div
                  key={twinEx.id || tIdx}
                  style={{
                    background: '#FFFFFF',
                    border: '1px solid #BAE6FD',
                    borderRadius: '9999px',
                    padding: '8px 12px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '10px',
                    boxShadow: '0 1px 3px rgba(2, 132, 199, 0.08)'
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <strong style={{ fontSize: '12px', color: '#0F172A', direction: 'ltr', display: 'inline-block' }}>
                        {getExerciseDisplayNames(twinEx).nameEn}
                      </strong>
                      <span style={{ fontSize: '9.5px', background: '#E0F2FE', color: '#0284C7', padding: '1px 6px', borderRadius: '9999px', fontWeight: 700 }}>
                        بديل توأم مباشر
                      </span>
                    </div>
                    <div style={{ fontSize: '10.5px', color: '#64748B', marginTop: '2px', display: 'flex', gap: '6px', alignItems: 'center' }}>
                      <span>{getExerciseDisplayNames(twinEx).nameAr}</span>
                      <span style={{ color: '#D0D5DD', margin: '0 3px' }}>|</span>
                      <span>{twinEx.equipment_ar || twinEx.equipment || 'أداة تمرين'}</span>
                      <span style={{ color: '#D0D5DD', margin: '0 3px' }}>|</span>
                      <span>{twinEx.muscle_ar || twinEx.muscle_group || 'عضلة رئيسية'}</span>
                    </div>
                    {reasonLine(twinEx)}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleSelectSwapCandidate(twinEx)}
                    style={{
                      height: '28px',
                      padding: '0 12px',
                      borderRadius: '9999px',
                      background: '#0284C7',
                      color: '#FFFFFF',
                      border: 'none',
                      fontSize: '11px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      flexShrink: 0
                    }}
                  >
                    اختيار البديل التوأم
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Section 2: Torque-Matched Biomechanical Swaps */}
          {(activeTab === 'ALL' || activeTab === 'TORQUE') && torqueSwaps.length > 0 && !swapExSearch && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#FAF5FF', border: '1px solid #E9D5FF', padding: '5px 10px', borderRadius: '9999px' }}>
                <span style={{ fontSize: '11px', fontWeight: 800, color: '#7E22CE', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <Zap size={13} />
                  <span>بدائل عزم الدوران والميكانيكا الحيوية ({getProfileBadgeLabel(torqueData.resistance_profile)})</span>
                </span>
                <span style={{ fontSize: '10px', fontWeight: 700, color: '#7E22CE' }}>{torqueSwaps.length} بدائل مطابقة</span>
              </div>

              {torqueSwaps.map((tSwap, tsIdx) => (
                <div
                  key={tsIdx}
                  style={{
                    background: '#FFFFFF',
                    border: '1px solid #E9D5FF',
                    borderRadius: '9999px',
                    padding: '8px 12px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '10px'
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <strong style={{ fontSize: '12px', color: '#0F172A', direction: 'ltr', display: 'inline-block' }}>
                        {tSwap.name}
                      </strong>
                      <span style={{ fontSize: '9.5px', background: '#F3E8FF', color: '#7E22CE', padding: '1px 6px', borderRadius: '9999px', fontWeight: 700 }}>
                        {getProfileBadgeLabel(tSwap.profile)}
                      </span>
                    </div>
                    <div style={{ fontSize: '10.5px', color: '#64748B', marginTop: '2px' }}>
                      {tSwap.rationale_ar}
                    </div>
                    {reasonLine(tSwap)}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleSelectSwapCandidate(tSwap)}
                    style={{
                      height: '28px',
                      padding: '0 12px',
                      borderRadius: '9999px',
                      background: '#7E22CE',
                      color: '#FFFFFF',
                      border: 'none',
                      fontSize: '11px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      flexShrink: 0
                    }}
                  >
                    استبدال ميكانيكياً
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Section 3: Gym Rush Swaps */}
          {(activeTab === 'ALL' || activeTab === 'GYM_RUSH') && gymRushData.found && !swapExSearch && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#FFFBEB', border: '1px solid #FDE68A', padding: '5px 10px', borderRadius: '9999px' }}>
                <span style={{ fontSize: '11px', fontWeight: 800, color: '#B45309', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <Dumbbell size={13} />
                  <span>بديل زحمة الجيم (عند انشغال الجهاز المخصص)</span>
                </span>
                <span style={{ fontSize: '10px', fontWeight: 700, color: '#B45309' }}>بديل حر فوري</span>
              </div>

              <div
                style={{
                  background: '#FFFFFF',
                  border: '1px solid #FDE68A',
                  borderRadius: '9999px',
                  padding: '8px 12px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '10px'
                }}
              >
                <div>
                  <strong style={{ fontSize: '12px', color: '#0F172A', display: 'block' }}>
                    {gymRushData.biomechanical_swap_ar}
                  </strong>
                  <div style={{ fontSize: '10.5px', color: '#78350F', marginTop: '2px' }}>
                    توجيه الأداء: {gymRushData.coaching_cue_ar}
                  </div>
                  {reasonLine(gymRushData)}
                </div>

                <button
                  type="button"
                  onClick={() => handleSelectSwapCandidate({
                    id: gymRushData.swap_id,
                    name: gymRushData.biomechanical_swap_ar,
                    name_ar: gymRushData.biomechanical_swap_ar,
                    coaching_cue_ar: gymRushData.coaching_cue_ar
                  })}
                  style={{
                    height: '28px',
                    padding: '0 12px',
                    borderRadius: '9999px',
                    background: '#B45309',
                    color: '#FFFFFF',
                    border: 'none',
                    fontSize: '11px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    flexShrink: 0
                  }}
                >
                  تطبيق بديل الزحمة
                </button>
              </div>
            </div>
          )}

          {/* Section 4: Joint Pain Shield Swaps */}
          {(activeTab === 'ALL' || activeTab === 'JOINT_SAFE') && jointCount > 0 && !swapExSearch && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {jointPainMatches.filter((jpm) => jpm.swaps.length > 0).map((jpm, jIdx) => (
                <div key={jIdx} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#FEF2F2', border: '1px solid #FECACA', padding: '5px 10px', borderRadius: '9999px' }}>
                    <span style={{ fontSize: '11px', fontWeight: 800, color: '#B91C1C', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                      <ShieldCheck size={13} />
                      <span>جدار حماية المفاصل ({jpm.joint}): بدائل آمنة لعزل الإجهاد القصي</span>
                    </span>
                    <span style={{ fontSize: '10px', fontWeight: 700, color: '#B91C1C' }}>{jpm.swaps.length} بدائل آمنة</span>
                  </div>

                  {jpm.swaps.map((jSwap, jsIdx) => (
                    <div
                      key={jsIdx}
                      style={{
                        background: '#FFFFFF',
                        border: '1px solid #FECACA',
                        borderRadius: '9999px',
                        padding: '8px 12px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '10px'
                      }}
                    >
                      <div>
                        <strong style={{ fontSize: '12px', color: '#0F172A', display: 'block' }}>
                          {jSwap.name_ar}
                        </strong>
                        <div style={{ fontSize: '10.5px', color: '#7F1D1D', marginTop: '2px' }}>
                          الميزة البيوميكانيكية: {jSwap.biomechanical_advantage_ar}
                        </div>
                        {reasonLine(jSwap)}
                      </div>

                      <button
                        type="button"
                        onClick={() => handleSelectSwapCandidate(jSwap)}
                        style={{
                          height: '28px',
                          padding: '0 12px',
                          borderRadius: '9999px',
                          background: '#B91C1C',
                          color: '#FFFFFF',
                          border: 'none',
                          fontSize: '11px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          flexShrink: 0
                        }}
                      >
                        تطبيق البديل الآمن
                      </button>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}

          {/* Section 5: Other Anatomically Compatible Exercises */}
          {(activeTab === 'ALL' || swapExSearch || (jointRowsOnly && jointSafeRows.length > 0)) && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {!swapExSearch && (
                <span style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', marginTop: '4px' }}>
                  {jointRowsOnly ? 'تمارين من المكتبة لنفس العضلة، ولا تحمّل المفصل المصاب عند العميل:' : 'تمارين بديلة متوافقة تشريحياً من المكتبة:'}
                </span>
              )}

              {!swapExSearch && !curGroup && (
                <div style={{ padding: '10px', textAlign: 'center', color: '#64748B', fontSize: '11.5px' }}>
                  العضلة المستهدفة في التمرين ده مش معروفة: ابحث عن البديل بالاسم.
                </div>
              )}

              {libraryRows.slice(0, 35).map((targetEx, teIdx) => (
                <div
                  key={targetEx.id || teIdx}
                  style={{
                    background: '#F8FAFC',
                    border: '1px solid #E2E8F0',
                    borderRadius: '9999px',
                    padding: '8px 12px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '10px'
                  }}
                >
                  <div>
                    <strong style={{ fontSize: '12px', color: '#0F172A', display: 'block', direction: 'ltr', textAlign: 'right' }}>
                      {getExerciseDisplayNames(targetEx).nameEn}
                    </strong>
                    <div style={{ fontSize: '10.5px', color: '#64748B', marginTop: '2px', display: 'flex', gap: '6px', alignItems: 'center' }}>
                      <span>{getExerciseDisplayNames(targetEx).nameAr}</span>
                      <span style={{ color: '#D0D5DD', margin: '0 3px' }}>|</span>
                      <span>{targetEx.equipment_ar || targetEx.equipment || 'جهاز / أوزان'}</span>
                      <span style={{ color: '#D0D5DD', margin: '0 3px' }}>|</span>
                      <span>{targetEx.muscle_ar || targetEx.muscle_group || 'عضلة رئيسية'}</span>
                    </div>
                    {reasonLine(targetEx)}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleSelectSwapCandidate(targetEx)}
                    style={{
                      height: '28px',
                      padding: '0 12px',
                      borderRadius: '9999px',
                      background: '#673DE6',
                      color: '#FFFFFF',
                      border: 'none',
                      fontSize: '11px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      flexShrink: 0
                    }}
                  >
                    استبدال بهذا التمرين
                  </button>
                </div>
              ))}

              {!jointRowsOnly && otherCandidates.length === 0 && twinExercises.length === 0 && torqueSwaps.length === 0 && (
                <div style={{ padding: '20px', textAlign: 'center', color: '#64748B', fontSize: '11.5px' }}>
                  لا توجد تمارين بديلة مطابقة لبحثك.
                </div>
              )}
            </div>
          )}

        </div>
      </div>
    </div>
  );
}

export function CoachAddExerciseModal({
  addExModal,
  setAddExModal,
  program,
  allExercisesList,
  addExMuscleFilter,
  setAddExMuscleFilter,
  addExEquipmentFilter,
  setAddExEquipmentFilter,
  exModalSearch,
  setExModalSearch,
  handleAddExerciseToSession,
  clientTrainingEnvironment,
  clientInjuries
}) {
  // B23-27: what the client owns — the add-modal equipment filter defaults to it (the coach
  // can still widen it to ALL). Hooks go before the early return.
  const owned = useMemo(() => ownedEquipmentForEnvironment(clientTrainingEnvironment), [clientTrainingEnvironment]);
  useEffect(() => {
    if (addExModal.open && owned && addExEquipmentFilter === 'ALL') setAddExEquipmentFilter('OWNED');
  }, [addExModal.open, owned, addExEquipmentFilter, setAddExEquipmentFilter]);

  if (!addExModal.open) return null;

  const sessionName = program?.training?.sessions?.[addExModal.sessionIdx]?.name || `الجلسة ${(addExModal.sessionIdx ?? 0) + 1}`;

  const filteredExercises = allExercisesList.filter(ex => {
    if (hidesNordicForKnee(ex, clientInjuries)) return false;
    const matchMuscle = addExMuscleFilter === 'ALL' ||
      ex.muscle_group === addExMuscleFilter ||
      (addExMuscleFilter === 'LEGS' && (ex.muscle_group === 'LEGS' || ex.muscle_group === 'CALVES')) ||
      (addExMuscleFilter === 'CALVES' && (ex.muscle_group === 'CALVES' || ex.id === 'WALL_TIBIALIS_RAISE' || ex.name_ar?.includes('سمانة') || ex.name_ar?.includes('الساق')));

    // B23-27: OWNED means the client's own equipment only (a full-room client sees everything).
    const matchEquipment = addExEquipmentFilter === 'ALL'
      || (addExEquipmentFilter === 'OWNED'
        ? (!owned || owned.labels.includes(String(ex.equipment || '').toUpperCase()))
        : ex.equipment === addExEquipmentFilter);

    if (!exModalSearch) return matchMuscle && matchEquipment;
    return (matchMuscle && matchEquipment) && (
      arabicSearchMatch(ex.name_ar, exModalSearch) ||
      arabicSearchMatch(ex.name_en, exModalSearch) ||
      arabicSearchMatch(ex.name, exModalSearch) ||
      arabicSearchMatch(ex.id, exModalSearch) ||
      (Array.isArray(ex.aliases) && ex.aliases.some(a => arabicSearchMatch(a, exModalSearch)))
    );
  });

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.5)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999, padding: '16px' }} dir="rtl">
      <div style={{ maxWidth: '620px', width: '100%', background: '#FFFFFF', borderRadius: '24px', border: '1px solid #E2E8F0', padding: '16px', display: 'flex', flexDirection: 'column', gap: '10px', maxHeight: '88vh', boxShadow: '0 10px 30px rgba(0,0,0,0.12)' }}>
        
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #F1F5F9', paddingBottom: '8px' }}>
          <div>
            <h4 style={{ margin: 0, fontSize: '13.5px', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Dumbbell size={15} color="#0284C7" />
              <span>إضافة تمرين إلى: {sessionName}</span>
            </h4>
            <span style={{ fontSize: '10.5px', color: '#64748B' }}>اختر التمرين المطلوب لإدراجه ضمن الجلسة التدريبية</span>
          </div>
          <button type="button" onClick={() => setAddExModal({ open: false, sessionIdx: null })} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748B', padding: '4px' }}>
            <X size={16} />
          </button>
        </div>

        {/* Muscle Category Chips */}
        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', background: '#F8FAFC', padding: '5px', borderRadius: '9999px', border: '1px solid #E2E8F0' }}>
          {ADD_EX_MUSCLE_CATEGORIES.map(cat => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setAddExMuscleFilter(cat.id)}
              style={{
                padding: '4px 10px',
                borderRadius: '9999px',
                fontSize: '11px',
                fontWeight: 700,
                border: 'none',
                cursor: 'pointer',
                background: addExMuscleFilter === cat.id ? '#673DE6' : 'transparent',
                color: addExMuscleFilter === cat.id ? '#FFFFFF' : '#64748B',
                boxShadow: addExMuscleFilter === cat.id ? '0 1px 3px rgba(15, 23, 42, 0.2)' : 'none',
                transition: 'all 0.12s ease'
              }}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {/* Search & Equipment Filter Row */}
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <div style={{ flex: 1, position: 'relative', display: 'flex', alignItems: 'center' }}>
            <Search size={13} color="#94A3B8" style={{ position: 'absolute', right: '12px' }} />
            <input
              type="text"
              placeholder="ابحث باسم التمرين (عربي / إنجليزي)..."
              value={exModalSearch}
              onChange={(e) => setExModalSearch(e.target.value)}
              style={{ width: '100%', height: '34px', borderRadius: '9999px', border: '1px solid #CBD5E1', padding: '0 32px 0 28px', fontSize: '11px', outline: 'none', boxSizing: 'border-box' }}
            />
            {exModalSearch && (
              <button
                type="button"
                onClick={() => setExModalSearch('')}
                style={{ position: 'absolute', left: '8px', background: 'transparent', border: 'none', cursor: 'pointer', color: '#94A3B8', padding: 0 }}
              >
                <X size={13} />
              </button>
            )}
          </div>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
            <CurvedSelect
              value={addExEquipmentFilter}
              onChange={(e) => setAddExEquipmentFilter(e.target.value)}
              style={{ height: '32px', borderRadius: '9999px', border: '1px solid #CBD5E1', padding: '0 8px', fontSize: '11px', fontWeight: 700, color: '#0F172A', background: '#FFFFFF', outline: 'none', cursor: 'pointer' }}
            >
              {ADD_EX_EQUIPMENT_OPTIONS.map(opt => (
                <option key={opt.id} value={opt.id}>{opt.label}</option>
              ))}
            </CurvedSelect>
          </div>
        </div>

        {/* Counter indicator */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 2px' }}>
          <span style={{ fontSize: '10.5px', color: '#64748B', fontWeight: 600 }}>
            النتائج المتاحة: {filteredExercises.length} تمرين
          </span>
          {(addExMuscleFilter !== 'ALL' || addExEquipmentFilter !== 'ALL' || exModalSearch) && (
            <button
              type="button"
              onClick={() => {
                setAddExMuscleFilter('ALL');
                setAddExEquipmentFilter('ALL');
                setExModalSearch('');
              }}
              style={{ background: 'transparent', border: 'none', color: '#0284C7', fontSize: '10.5px', fontWeight: 700, cursor: 'pointer', padding: 0 }}
            >
              إعادة تعيين الفلاتر
            </button>
          )}
        </div>

        {/* Exercises List */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', maxHeight: '340px', overflowY: 'auto' }}>
          {filteredExercises.length === 0 ? (
            <div style={{ padding: '24px', textAlign: 'center', background: '#F8FAFC', borderRadius: '9999px', border: '1px dashed #CBD5E1', color: '#64748B', fontSize: '11.5px' }}>
              لا توجد تمارين مطابقة لمعايير البحث والتصفية المحددة.
            </div>
          ) : (
            filteredExercises
              .slice(0, 60)
              .map((ex) => {
                const altCount = Array.isArray(ex.alternatives) ? ex.alternatives.length : 0;
                return (
                  <div
                    key={ex.id}
                    onClick={() => handleAddExerciseToSession(addExModal.sessionIdx, ex)}
                    style={{
                      background: '#F8FAFC',
                      border: '1px solid #E2E8F0',
                      borderRadius: '9999px',
                      padding: '8px 12px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      cursor: 'pointer',
                      transition: 'all 0.12s ease'
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.borderColor = '#0284C7';
                      e.currentTarget.style.background = '#F0F9FF';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.borderColor = '#E2E8F0';
                      e.currentTarget.style.background = '#F8FAFC';
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <strong style={{ fontSize: '12.5px', color: '#0F172A', direction: 'ltr', display: 'inline-block' }}>
                          {getExerciseDisplayNames(ex).nameEn}
                        </strong>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '2px' }}>
                        <span style={{ fontSize: '10.5px', color: '#64748B', fontWeight: 600 }}>
                          {getExerciseDisplayNames(ex).nameAr}
                        </span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{ background: '#E2E8F0', color: '#334155', padding: '1px 6px', borderRadius: '9999px', fontSize: '9.5px', fontWeight: 600 }}>
                          {getShortMuscleName(ex.muscle_ar || ex.target_muscle, ex.muscle_group)}
                        </span>
                        <span style={{ background: '#F1F5F9', border: '1px solid #E2E8F0', color: '#64748B', padding: '1px 6px', borderRadius: '9999px', fontSize: '9.5px' }}>
                          {getShortEquipmentName(ex.equipment_ar, ex.equipment)}
                        </span>
                        {altCount > 0 && (
                          <span style={{ background: '#E0F2FE', color: '#0369A1', padding: '1px 6px', borderRadius: '9999px', fontSize: '9.5px', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                            <ArrowRightLeft size={10} />
                            <span>{altCount} بدائل توأم</span>
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      style={{
                        padding: '4px 10px',
                        background: '#673DE6',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '9999px',
                        fontSize: '11px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      + إضافة
                    </button>
                  </div>
                );
              })
          )}
        </div>
      </div>
    </div>
  );
}

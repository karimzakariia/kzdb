import React, { useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import ExerciseVideoModal from '../components/modals/ExerciseVideoModal';
import {
  ClientHeader,
  MealsTab,
  WorkoutTab,
  SupplementsGuidesTab,
  PlanProfileTab,
  FreeGuidesModal,
  FoodPrepModal,
  MasterPdfModal,
  FoodSwapModal,
  ExerciseSwapModal,
  EmergencyScenarioModal,
  ClientNotificationsBox,
  ClientBottomNav
} from './ClientInteractiveApp/components';
import { useClientInteractiveData } from './ClientInteractiveApp/hooks/useClientInteractiveData';
import { buildIntakeFormPath } from '../utils/clientLinks';
function PendingPlanNotice({ badge, badgeBg, badgeColor, title, desc, onNavigate }) {
  return (
    <div style={{ background: '#FFFFFF', borderRadius: '16px', padding: '32px 20px', textAlign: 'center', border: '1px solid #E2E8F0', boxShadow: '0 4px 12px rgba(15, 23, 42, 0.04)', margin: '12px 0' }}>
      <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: '6px 14px', borderRadius: '9999px', background: badgeBg, color: badgeColor, fontSize: '12px', fontWeight: 700, marginBottom: '14px' }}>
        {badge}
      </div>
      <h3 style={{ fontSize: '16px', fontWeight: 800, color: '#0F172A', marginBottom: '10px' }}>{title}</h3>
      <p style={{ fontSize: '13px', color: '#64748B', lineHeight: 1.6, marginBottom: '20px' }}>{desc}</p>
      <button type="button" onClick={onNavigate} style={{ padding: '10px 22px', borderRadius: '8px', background: '#0F172A', color: '#FFFFFF', fontWeight: 700, fontSize: '13px', border: 'none', cursor: 'pointer' }}>
        استعراض وتعديل استمارة التقييم
      </button>
    </div>
  );
}

export default function ClientInteractiveApp() {
  const [searchParams, setSearchParams] = useSearchParams();
  const _navigate = useNavigate();

  // Tab Selection ('meals' | 'workout' | 'checkin')
  const rawTab = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState(rawTab || 'meals');

  const handleSwitchTab = (tab) => {
    setActiveTab(tab);
    setSearchParams({ tab });
  };

  // Local UI Modal Visibility States
  const [activePrepItem, setActivePrepItem] = useState(null);
  const [freeGuideModalOpen, setFreeGuideModalOpen] = useState(false);
  const [freeGuideTab, setFreeGuideTab] = useState('DRINKS');
  const [pdfModalOpen, setPdfModalOpen] = useState(false);
  const [emergencyModalOpen, setEmergencyModalOpen] = useState(false);
  const [activeScenario, setActiveScenario] = useState(null);
  const [exerciseSwapTarget, setExerciseSwapTarget] = useState(null);
  const [activeVideoExercise, setActiveVideoExercise] = useState(null);

  // Consolidated Client & Program Interactive Data
  const {
    clientData,
    clientProgram,
    currentTrainingWeek,
    setCurrentTrainingWeek,
    trainingWeeks,
    selectedWeekData,
    selectedDay,
    setSelectedDay,
    meals,
    setMeals,
    fastingContext, eatingWindow,
    targetMacros,
    consumedMacros,
    supplementsList,
    supplementsTaken,
    toggleSupplementTaken,
    handleToggleMealCompleted,
    handleExecuteSwap,
    activeSwapItem,
    setActiveSwapItem,
    setSwapMealId,
    isOffline,
    isSyncing,
    syncStatus,
    handleTriggerSync,
    workoutSession,
    sessionDayInfo, sessionProgress,
    setWorkoutSession,
    dailyReadiness,
    handleSetDailyReadiness,
    handleToggleExerciseCompleted,
    prehabCompleted,
    setPrehabCompleted,
    cardioPrescription,
    clientStepsTarget,
    cardioAdvisories,
    progression,
    isDeloadActive,
    sessionLogDraft,
    sessionLogStatus,
    updateLogDraft,
    repeatLastLog,
    submitSessionLog,
    clinicalLockout, checkins
  } = useClientInteractiveData();

  // P0-A4: a locked client sees only the lockout screen — no tabs, no
  // sessions to tick, no swap modals, no bottom nav. This early return sits
  // after all hooks, so it never disturbs hook order. Lockout wins over the
  // pending-approval notices below.
  if (clinicalLockout?.active) {
    return (
      <div className="min-h-screen bg-slate-100 flex justify-center font-sans" dir="rtl" style={{ fontFamily: "'Segoe UI', 'IBM Plex Sans Arabic', -apple-system, BlinkMacSystemFont, 'Tahoma', sans-serif", width: '100%', overflowX: 'hidden' }}>
        <div style={{ width: '100%', maxWidth: '480px', margin: '0 auto', background: '#FAFAFC', minHeight: '100vh', boxShadow: '0 0 30px rgba(15, 23, 42, 0.08)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '32px 16px' }}>
          <div style={{ background: '#FFFFFF', border: '1.5px solid #FCA5A5', borderRadius: '16px', padding: '24px 20px', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '12px', boxShadow: '0 4px 20px rgba(15, 23, 42, 0.05)', width: '100%' }}>
            <h2 style={{ margin: 0, fontSize: '17px', fontWeight: 800, color: '#B91C1C' }}>التدريب موقوف لدواعي السلامة السريرية</h2>
            <p style={{ margin: 0, fontSize: '13.5px', color: '#0F172A', lineHeight: 1.7, fontWeight: 600 }}>
              {clinicalLockout.directive || clinicalLockout.reason_ar || 'تم إيقاف النشاط التدريبي فوراً لدواعي السلامة السريرية. توقف عن أي مجهود بدني وراجع الطبيب المختص، وتواصل مع الكوتش.'}
            </p>
            <p style={{ margin: 0, fontSize: '12px', color: '#64748B', lineHeight: 1.6 }}>
              توقف فوراً عن أي تمرين أو مجهود بدني، واستشر الطبيب المختص، وزوّد الكوتش بالتقرير الطبي لإلغاء القفل.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 flex justify-center font-sans" dir="rtl" style={{ fontFamily: "'Segoe UI', 'IBM Plex Sans Arabic', -apple-system, BlinkMacSystemFont, 'Tahoma', sans-serif", width: '100%', overflowX: 'hidden' }}>
      
      {/* Mobile Shell Wrapper */}
      <div 
        style={{
          width: '100%',
          maxWidth: '480px',
          margin: '0 auto',
          background: '#FAFAFC',
          minHeight: '100vh',
          boxShadow: '0 0 30px rgba(15, 23, 42, 0.08)',
          display: 'flex',
          flexDirection: 'column',
          position: 'relative',
          paddingBottom: '80px',
          overflowX: 'hidden'
        }}
      >
        {/* Top App Header & Alerts */}
        <ClientHeader
          clientData={clientData}
          isOffline={isOffline}
          syncStatus={syncStatus}
          isSyncing={isSyncing}
          handleTriggerSync={handleTriggerSync} onOpenProfile={() => handleSwitchTab('plan')}
        />

        {/* P2-C7: the client's own inbox. Renders only when a real client code
            is known — never with a fallback code. */}
        <div style={{ padding: '0 16px' }}>
          <ClientNotificationsBox clientCode={clientData?.code} />
        </div>

        {/* MAIN BODY CONTENT */}
        <main style={{ padding: '16px', flex: 1 }}>
          
          {/* TAB 1: MEALS & SMART SWAPS */}
          {activeTab === 'meals' && (
            (clientData.plan_approval_status === 'APPROVED' || clientData.plan_approval_status === 'PUBLISHED') ? (
              <MealsTab
                consumedMacros={consumedMacros}
                targetMacros={targetMacros}
                meals={meals}
                fastingContext={fastingContext} eatingWindow={eatingWindow}
                handleToggleMealCompleted={handleToggleMealCompleted}
                setActivePrepItem={setActivePrepItem}
                setActiveSwapItem={setActiveSwapItem}
                setSwapMealId={setSwapMealId} dailyStepsTarget={clientStepsTarget}
              />
            ) : (
              <PendingPlanNotice
                badge="خطة التغذية قيد المراجعة"
                badgeBg="#F0F9FF"
                badgeColor="#0284C7"
                title="جاري إعداد جدول الوجبات والماكروز"
                desc="يقوم الكوتش بمراجعة احتياجك الأيضي وتصميم توزيع الوجبات والبدائل الذكية. ستظهر وجباتك اليومية كاملة فور اعتماد الخطة ونشرها."
                onNavigate={() => _navigate(buildIntakeFormPath(clientData))}
              />
            )
          )}

          {/* TAB 2: WORKOUT PLAN REFERENCE */}
          {activeTab === 'workout' && (
            (clientData.plan_approval_status === 'APPROVED' || clientData.plan_approval_status === 'PUBLISHED') ? (
              <WorkoutTab
                trainingWeeks={trainingWeeks}
                currentTrainingWeek={currentTrainingWeek}
                setCurrentTrainingWeek={setCurrentTrainingWeek}
                selectedWeekData={selectedWeekData}
                workoutSession={workoutSession || { exercises: [] }}
                sessionDayInfo={sessionDayInfo} sessionProgress={sessionProgress}
                dailyReadiness={dailyReadiness}
                handleSetDailyReadiness={handleSetDailyReadiness}
                clientData={clientData}
                prehabCompleted={prehabCompleted}
                setPrehabCompleted={setPrehabCompleted}
                cardioPrescription={cardioPrescription}
                cardioAdvisories={cardioAdvisories}
                setExerciseSwapTarget={setExerciseSwapTarget}
                handleToggleExerciseCompleted={handleToggleExerciseCompleted}
                setActiveVideoExercise={setActiveVideoExercise}
                selectedDay={selectedDay}
                setSelectedDay={setSelectedDay}
                progression={progression}
                isDeloadActive={isDeloadActive}
                sessionLogDraft={sessionLogDraft}
                sessionLogStatus={sessionLogStatus}
                updateLogDraft={updateLogDraft}
                repeatLastLog={repeatLastLog}
                submitSessionLog={submitSessionLog}
              />
            ) : (
              <PendingPlanNotice
                badge="جدول التمارين قيد الإعداد"
                badgeBg="#F0FDF4"
                badgeColor="#16A34A"
                title="جاري تصميم البرنامج التدريبي الإكلينيكي"
                desc="يتم الآن بناء الميزوسيكل التدريبي وتحديد المجموعات والأوزان المستهدفة ومحاذير الإصابات. ستظهر الجداول والتمارين فور اعتماد الخطة."
                onNavigate={() => _navigate(buildIntakeFormPath(clientData))}
              />
            )
          )}

          {/* TAB 3: SUPPLEMENTS & GUIDES */}
          {activeTab === 'supplements' && (
            (clientData.plan_approval_status === 'APPROVED' || clientData.plan_approval_status === 'PUBLISHED') ? (
              <SupplementsGuidesTab
                supplementsList={supplementsList}
                supplementsTaken={supplementsTaken}
                toggleSupplementTaken={toggleSupplementTaken}
                setFreeGuideModalOpen={setFreeGuideModalOpen}
                setFreeGuideTab={setFreeGuideTab} hydrationRange={clientProgram?.nutrition_program?.targets?.hydration?.recommended_range_liters ?? null}
              />
            ) : (
              <PendingPlanNotice
                badge="المكملات قيد المراجعة"
                badgeBg="#FEF3C7"
                badgeColor="#D97706"
                title="جاري اعتماد المكملات والإرشادات"
                desc="يقوم الكوتش بمراجعة المكملات المقترحة والإرشادات. ستظهر المكملات كاملة فور اعتماد الخطة ونشرها."
                onNavigate={() => _navigate(buildIntakeFormPath(clientData))}
              />
            )
          )}

          {/* TAB 4: PLAN PROFILE & CHECK-IN */}
          {activeTab === 'plan' && (
            (clientData.plan_approval_status === 'APPROVED' || clientData.plan_approval_status === 'PUBLISHED') ? (
              <PlanProfileTab
                clientData={clientData} program={clientProgram}
                setEmergencyModalOpen={setEmergencyModalOpen}
                setPdfModalOpen={setPdfModalOpen}
                dailyStepsTarget={clientStepsTarget ?? cardioPrescription?.daily_steps_target ?? null}
                weightKg={clientProgram?.client?.weight_kg ?? null}
                waistCm={clientProgram?.client?.waist_cm ?? clientProgram?.client_profile?.waist_cm ?? null}
                activeScenario={activeScenario} setActiveScenario={setActiveScenario} checkins={checkins}
              />
            ) : (
              <PendingPlanNotice
                badge="ملف الخطة قيد المراجعة"
                badgeBg="#F5F3FF"
                badgeColor="#7C3AED"
                title="جاري اعتماد ملف الخطة"
                desc="يقوم الكوتش بمراجعة ملف الخطة قبل نشرها. ستظهر تفاصيل الخطة كاملة فور اعتمادها."
                onNavigate={() => _navigate(buildIntakeFormPath(clientData))}
              />
            )
          )}

        </main>

        {/* BOTTOM NAVIGATION BAR */}
        <ClientBottomNav
          activeTab={activeTab}
          onSwitchTab={handleSwitchTab}
        />

        {/* SMART FOOD SWAP POPUP MODAL WITH CLINICAL FILTERS */}
        {/* P2-C3: the modal asks the server swap engine; it no longer takes a
            client-side clinical profile or fasting context (the server builds
            both from the signed-in user). */}
        <FoodSwapModal
          activeSwapItem={activeSwapItem}
          onClose={() => setActiveSwapItem(null)}
          onExecuteSwap={handleExecuteSwap}
        />

        {/* ZERO-CALORIE FREE BEVERAGES & SEASONINGS MODAL */}
        <FreeGuidesModal
          isOpen={freeGuideModalOpen}
          onClose={() => setFreeGuideModalOpen(false)}
          freeGuideTab={freeGuideTab}
          setFreeGuideTab={setFreeGuideTab}
        />

        {/* ACCESSIBLE HOME PREP OPTIONS MODAL */}
        <FoodPrepModal
          activePrepItem={activePrepItem}
          onClose={() => setActivePrepItem(null)}
        />

        {/* 1-CLICK MASTER PDF PLAN MODAL */}
        <MasterPdfModal
          isOpen={pdfModalOpen}
          onClose={() => setPdfModalOpen(false)}
          clientName={clientData?.name || 'المشترك'}
          clientCode={clientData?.code || '882'}
          packageTier={clientData?.package || ''}
          currentWeek={currentTrainingWeek}
        />

        {/* SMART EXERCISE SWAP MODAL (FOR BUSY GYM MACHINES) */}
        <ExerciseSwapModal
          exerciseSwapTarget={exerciseSwapTarget}
          clientInjuries={clientData?.injuries || clientData?.training?.injuries || clientData?.medical?.conditions || []}
          onClose={() => setExerciseSwapTarget(null)}
          setWorkoutSession={setWorkoutSession}
        />

        {/* EMERGENCY SCENARIO ADAPTATION MODAL */}
        <EmergencyScenarioModal
          isOpen={emergencyModalOpen}
          onClose={() => setEmergencyModalOpen(false)}
          setActiveScenario={setActiveScenario}
          setMeals={setMeals}
          targetMacros={targetMacros}
        />

        {/* Exercise Video Modal for Client Workout */}
        {activeVideoExercise && (
          <ExerciseVideoModal
            exercise={activeVideoExercise}
            onClose={() => setActiveVideoExercise(null)}
          />
        )}

      </div>
    </div>
  );
}

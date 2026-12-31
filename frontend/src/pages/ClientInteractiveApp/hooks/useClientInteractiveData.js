import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { API_BASE } from '../../../config/api.js';
import { extractClientFastingProfile } from '../../../utils/seasonalFastingRadar.js';
import { getGulfHeatAdvisory } from '../../../utils/cardioZonesEngine.js';
import { getQueueSyncStatus, ACTION_TYPES } from '../../../utils/offlineSyncEngine.js';
import { loadQueue, enqueueLog, flushQueue, removeAction } from '../utils/clientOfflineQueue.js';
import { clearApiCache, clearClientStorage } from '../utils/clientSession.js';
import { applyDayState, dayStateKey, dropOtherPlanDays, readDayState, recordDayChanges, writeDayState } from '../utils/dayState.js';
import { realInjuries } from '../../../utils/jointSafety.js';
import { ownedEquipmentForSetup } from '../../../utils/biomechanicsFirewallEngine.js';
import { isCoachPreview } from '../utils/clientIdentity.js';
import { useClientSubscription } from './useClientSubscription.js';
import { mealTotalsFromItems } from '../../../utils/mealTotals.js';
import { adaptProgramToInteractiveMeals, adaptSessionToInteractiveWorkout } from '../utils/programAdapters.js';
import { resolveSessionDayInfo, resolveWeekSessionProgress, todayClientDayNumber } from '../utils/sessionDayInfo.js';
import { cacheProgramLocally, getCachedProgram, cacheGymRushCatalogLocally } from '../../../utils/offlineWorkoutSync.js';
import { applyDeloadToSession, resolveIncrementKg } from '../../../utils/progressionEngine.js';
import { resolvePlanStepsTarget } from '../../../utils/planStepsTarget.js';
import { applyFastingToMeals, FASTING_MODES, RAMADAN_CARDIO_GUIDANCE_AR } from '../../../utils/fastingCalendarEngine.js';
import { webCodesForDislikes } from '../../../utils/dislikedFoods.js';
import { foodAllergyFlags, foodLogistics } from '../../../utils/foodSwapEngine.js';

/** Rep range of a client exercise from its prescription ("8-10" fallback). */
function resolveRepRange(ex) {
  const p = ex?.prescription || {};
  if (Number(p.target_min) > 0 && Number(p.target_max) >= Number(p.target_min)) return [Number(p.target_min), Number(p.target_max)];
  const m = String(ex?.targetReps || '').match(/(\d+)\s*-\s*(\d+)/);
  return m ? [Number(m[1]), Number(m[2])] : [8, 12];
}

function sanitizeClientDisplayName(name) {
  if (!name) return 'المشترك';
  return String(name)
    .replace(/\s*\(.*?\)\s*/g, ' ')
    .replace(/\b(persona|test|stress|audit|minefield|client|user)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim() || 'المشترك';
}

/**
 * Batch 7 (#16): day-cache version key. A new cycle creates a new program
 * row whose version restarts at 1, so the version alone cannot tell two
 * cycles apart and the per-day caches are not cleared. Including the
 * program id makes a new row always invalidate the per-day caches while
 * the same row keeps them. When no program id is present the key falls
 * back to the version alone, preserving the previous behaviour.
 */
export function computeProgramVersionKey(data) {
  const serverVersion = String(data?.version || data?.master_program?.version || data?.updated_at || data?.program_id || 'v1');
  const programId = data?.program_id ?? data?.master_program?.program_id ?? null;
  return programId ? `${serverVersion}:${programId}` : serverVersion;
}

/** The device's own date: meals and their ticks belong to a date, not to a weekday. */
const localDate = (now = new Date()) => `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;

/** The meals ticked today in a cached day. */
function eatenMealIds(key, today) {
  try {
    return new Set(ticksOfToday(JSON.parse(localStorage.getItem(key)) || [], today).filter((m) => m.completed).map((m) => m.id));
  } catch {
    return new Set();
  }
}

/** A tick made on another date is not today's. */
const ticksOfToday = (meals, today) => meals.map((m) => ({ ...m, completed: Boolean(m.completed) && m.completed_on === today }));

export function useClientInteractiveData() {
  // 1. Day & Week Selection
  // B28 (P11 / C14): the day strip opens on TODAY, not always Saturday.
  const [selectedDay, setSelectedDay] = useState(() => todayClientDayNumber()); // 1 to 7
  const [currentTrainingWeek, setCurrentTrainingWeek] = useState(1); // 1 to 5
  // The meals tab always shows today, whatever day the workout strip is on.
  const [mealDate, setMealDate] = useState(() => localDate());
  const mealDay = todayClientDayNumber();
  // The plan version on screen: the day's swaps and marks are kept under it.
  const [planKey, setPlanKey] = useState(null);
  const [dayRevision, setDayRevision] = useState(0);

  // 2. Client Profile State
  const [clientData, setClientData] = useState(() => {
    // B26-A (P2): seed identity from CLIENT-ONLY keys only. The 'user'
    // key is written by both client and coach logins, so a coach session
    // on the same device used to seed the dashboard with the coach's own
    // name and package until the server answered. The package stays empty
    // and approval stays pending until the active-program response fills
    // them in from data.user (applyProgramData) — never from storage.
    const storedCode = (typeof localStorage !== 'undefined' ? (localStorage.getItem('kz_client_code') || sessionStorage.getItem('z_client_code')) : '') || '';
    const storedName = (typeof localStorage !== 'undefined' ? (localStorage.getItem('kz_client_name') || 'المشترك') : 'المشترك');
    return {
      name: storedName,
      code: storedCode ? (storedCode.startsWith('#') ? storedCode : `#${storedCode}`) : '',
      package: '',
      plan_approval_status: 'PENDING_COACH_REVIEW',
      enable_rest_timer: false,
      enable_weight_logging: false,
      clinicalProfile: {
        is_g6pd: false,
        is_bariatric: false,
        is_celiac: false,
        medications: [],
        takes_thyroid_med: false,
        medical_conditions: [],
        injuries: []
      }
    };
  });

  // 3. Active Program State
  const [clientProgram, setClientProgram] = useState(null);
  // P0-A4: active clinical lockout reported by the server on the program
  // response (null when no lockout is active). A response without the field
  // (e.g. the pending response) leaves the previous state untouched.
  const [clinicalLockout, setClinicalLockout] = useState(null);
  // Progression (server-computed from workout logs) and this session's logging draft.
  const [progression, setProgression] = useState(null);
  // Today's religious fasting context (server-computed from religion, the calendar and the coach override).
  const [fastingContext, setFastingContext] = useState(null);
  // B37-2: the plan's eating window (client_view.eating_window), shown as guidance in the meals tab.
  const [eatingWindow, setEatingWindow] = useState(null);
  // Gulf summer heat advisory (country from the server; re-checked on the device clock for the summer window).
  const [heatCountry, setHeatCountry] = useState(null);
  const [programId, setProgramId] = useState(null);
  const [sessionLogDraft, setSessionLogDraft] = useState({});
  const [sessionLogStatus, setSessionLogStatus] = useState(null);

  const trainingWeeks = useMemo(() => {
    const fromProg = clientProgram?.master_program?.training_program?.weeks
      || clientProgram?.training_program?.weeks
      || clientProgram?.master_program?.training?.weeks
      || clientProgram?.training?.weeks;
    if (Array.isArray(fromProg) && fromProg.length > 0) {
      return fromProg;
    }
    // P0-A14: no program means no weeks — never a fabricated week plan.
    return [];
  }, [clientProgram]);

  const selectedWeekData = useMemo(() => {
    if (!trainingWeeks || trainingWeeks.length === 0) return null;
    return trainingWeeks.find(w => w.week_number === currentTrainingWeek) || trainingWeeks[0];
  }, [trainingWeeks, currentTrainingWeek]);

  // P1-B11: day-map info. The 7 day buttons map onto N split sessions by
  // modulo, so days past the split repeat a session. The tab must say so:
  // session X of Y, marked repeated when the day index runs past the
  // split. B23-26: rest days come from the plan's
  // training_program.rest_days (the complement of the scheduled days,
  // Saturday-first buttons) — on a rest day no session is shown at all.
  // B31-P7 (C45): the same sessions/rest-days source feeds the week
  // session progress (completed of planned sessions), so the counter and
  // the day labels can never disagree about which days are training days.
  const weekSessions = useMemo(() => {
    const sessions = selectedWeekData?.sessions
      || clientProgram?.training?.sessions
      || clientProgram?.training_split?.sessions
      || clientProgram?.master_program?.training?.sessions
      || clientProgram?.master_program?.training_split?.sessions
      || [];
    const restDays = clientProgram?.master_program?.training_program?.rest_days
      ?? clientProgram?.training_program?.rest_days
      ?? null;
    return { sessions: Array.isArray(sessions) ? sessions : [], restDays };
  }, [selectedWeekData, clientProgram]);

  const sessionDayInfo = useMemo(() => {
    if (!Array.isArray(weekSessions.sessions) || weekSessions.sessions.length === 0) return null;
    return resolveSessionDayInfo({ sessions: weekSessions.sessions, restDays: weekSessions.restDays, selectedDay });
  }, [weekSessions, selectedDay]);

  // B31-P7 (C45): completed training days this week, from the saved
  // workout logs (GET /workout-logs/program/:programId). The counter
  // reads this list — never a fabricated count, never a stale one: it
  // refetches on mount, on week change, and right after a session save.
  const [completedSessionDays, setCompletedSessionDays] = useState([]);
  const refreshCompletedSessions = useCallback(async () => {
    if (!programId) return false;
    try {
      const res = await fetch(`${API_BASE}/api/v1/checkin/workout-logs/program/${programId}?week_number=${currentTrainingWeek}`);
      if (!res.ok) return false;
      const data = await res.json().catch(() => null);
      if (!data || !Array.isArray(data.completed_day_numbers)) return false;
      setCompletedSessionDays(data.completed_day_numbers);
      return true;
    } catch {
      return false;
    }
  }, [programId, currentTrainingWeek]);

  const sessionProgress = useMemo(() => {
    if (!Array.isArray(weekSessions.sessions) || weekSessions.sessions.length === 0) return null;
    return resolveWeekSessionProgress({
      sessions: weekSessions.sessions,
      restDays: weekSessions.restDays,
      completedDayNumbers: completedSessionDays,
    });
  }, [weekSessions, completedSessionDays]);

  // 4. Offline Sync Queue
  // Authoritative storage key: 'kz_offline_queue' (see utils/clientOfflineQueue.js).
  const [offlineQueue, setOfflineQueue] = useState(loadQueue);
  const [isSyncing, setIsSyncing] = useState(false);
  const { subscription, isLocked, reportRefusal } = useClientSubscription();

  const queueClientId = String(clientData?.code || '').replace(/^#+/, '').replace(/^client[-_]?/i, '').trim();

  // Every send goes through here: one flush at a time, only this client's logs.
  const sendQueue = useCallback(async () => {
    const res = await flushQueue(queueClientId);
    setOfflineQueue(res.queue);
    if (res.blocked) reportRefusal(res.blocked);
    for (const result of res.results.values()) {
      if (result.outcome === 'sent' && result.body?.progression) setProgression(result.body.progression);
    }
    return res;
  }, [queueClientId, reportRefusal]);

  // The plan never stays in memory behind a locked subscription.
  useEffect(() => {
    if (!isLocked) return;
    setClientProgram(null);
    setMeals([]);
    setWorkoutSession(null);
    setCardioPrescription(null);
    setClientStepsTarget(null);
  }, [isLocked]);

  // 5. Meals State
  // P0-A14: no demo meals before the first fetch — an empty list, never a fake plan.
  const [meals, setMeals] = useState([]);

  const [activeSwapItem, setActiveSwapItem] = useState(null);
  const [swapMealId, setSwapMealId] = useState(null);
  const [prehabCompleted, setPrehabCompleted] = useState(false);
  // P0-A14: no hardcoded cardio prescription — null hides the section until a real one is wired.
  const [cardioPrescription, setCardioPrescription] = useState(null);
  // B26-B (C12): the client's daily step target, separate from the session
  // card above. Steps are the client's daily movement goal whatever the
  // strategy — NO_ADDITIONAL_CARDIO still prescribes steps, so the number
  // must not be gated by the session card's strategy filter.
  const [clientStepsTarget, setClientStepsTarget] = useState(null);

  // 6. Autoregulation & Workout Session State
  // B26-A (P3): null until the client picks a readiness — the old
  // 'OPTIMAL' default reported "active and ready" on a day the client
  // never rated. An explicit choice is still stored for the next visit.
  const [dailyReadiness, setDailyReadiness] = useState(() => {
    try {
      return localStorage.getItem('kz_daily_readiness') || null;
    } catch {
      return null;
    }
  });

  const handleSetDailyReadiness = (status) => {
    setDailyReadiness(status);
    try {
      localStorage.setItem('kz_daily_readiness', status);
    } catch {}
  };

  // P0-A14: no demo workout before the first fetch — null renders the empty state.
  const [workoutSession, setWorkoutSession] = useState(null);

  // 7. Deterministic Program Data Application & Offline Storage
  const applyProgramData = useCallback((data, rawCode) => {
    if (!data) return;
    // P0-A3: an unapproved response must not leave previously loaded plan
    // content visible. Clear the in-memory program so derived tabs
    // (supplements, training weeks) empty out; the tab gates show the
    // pending notice instead. Per-day local caches are not deleted here:
    // they are never rendered while unapproved, and the version-key logic
    // refreshes them on the next approved fetch.
    const approvalStatus = data.plan_approval_status || data.user?.plan_approval_status;
    if (data.has_program === false || (approvalStatus && approvalStatus !== 'APPROVED' && approvalStatus !== 'PUBLISHED')) {
      setClientProgram(null);
      setCardioPrescription(null);
      setClientStepsTarget(null);
    }
    // P0-A4: store the server-reported clinical lockout so the app can show
    // the lockout screen instead of plan content. Only an object-shaped
    // field updates the state; its absence leaves the previous state alone.
    if (data.clinical_lockout && typeof data.clinical_lockout === 'object') {
      if (data.clinical_lockout.active === true) {
        setClinicalLockout({
          active: true,
          directive: data.clinical_lockout.emergency_directive || data.clinical_lockout.reason_ar || null,
          reason_ar: data.clinical_lockout.reason_ar || null,
          checkin_id: data.clinical_lockout.checkin_id || null,
          week_number: data.clinical_lockout.week_number || null,
        });
      } else {
        setClinicalLockout(null);
      }
    }
    if (data.user) {
      const rawAllergies = (data.user.allergies || data.master_program?.client?.allergies || []).map(a => String(a));
      const isCeliac = rawAllergies.some(a => {
        const s = a.toUpperCase();
        return s.includes('CELIAC') || s.includes('GLUTEN') || a.includes('قمح') || a.includes('جلوتين');
      });
      const isG6pd = rawAllergies.some(a => {
        const s = a.toUpperCase();
        return s.includes('G6PD') || s.includes('FAVISM') || a.includes('فول') || a.includes('بقول');
      });
      const isLactose = rawAllergies.some(a => {
        const s = a.toUpperCase();
        return s.includes('LACTOSE') || a.includes('لاكتوز');
      });
      const isGout = rawAllergies.some(a => {
        const s = a.toUpperCase();
        return s.includes('GOUT') || a.includes('نقرس') || a.includes('يوريك');
      });
      const rawInjuries = (data.user.injuries || data.master_program?.client?.injuries || []).map(i => String(i));
      const isBariatric = rawInjuries.some(inj => {
        const s = String(inj).toUpperCase();
        return s.includes('SLEEVE') || s.includes('BYPASS') || inj.includes('تكميم') || inj.includes('تحويل مسار');
      });
      const rawMedications = (data.user.medications || data.master_program?.client?.medications || []).map(m => String(m));
      const rawDiseases = (data.user.chronic_diseases || data.master_program?.client?.chronic_diseases || []).map(d => String(d));
      const allClinicalStrings = [...rawAllergies, ...rawMedications, ...rawDiseases, ...rawInjuries];

      const takesThyroidMed = allClinicalStrings.some(s => {
        const u = s.toUpperCase();
        return u.includes('ELTROXIN') || u.includes('THYROX') || u.includes('LEVOTHYROXINE') || u.includes('THYROID_MEDS') ||
               s.includes('التروكسين') || s.includes('الغدة الدرقية') || s.includes('كسل الغدة');
      });

      const prehabConditions = rawInjuries.filter(inj => {
        const s = inj.trim();
        return s && !s.includes('لا يوجد') && !s.includes('سليم') && !s.includes('متابعة سريرية');
      });

      // Intake-derived constraints sent by the API (GET active program); string matching above stays as a fallback.
      const constraints = data.clinical_constraints || {};

      const clientOrUser = data.user || data.master_program?.client || {};
      const extractedFasting = extractClientFastingProfile(clientOrUser, clientOrUser.answers);

      setClientData(prev => ({
        ...prev,
        name: sanitizeClientDisplayName(data.user.full_name || prev.name),
        package: data.user.subscription_package || prev.package,
        tier: data.user.subscription_package || prev.tier,
        // A plan the server withholds for review shows the review notice, not an empty plan.
        plan_approval_status: data.has_program === false && data.is_pending_review
          ? 'PENDING_COACH_REVIEW'
          : (data.user.plan_approval_status || prev.plan_approval_status),
        // B32-P12 (C24): the served user object carries the resolved
        // measurements (approved check-in, else program profile, else the
        // intake circumferences) — the profile tab reads them from here,
        // so a fresh client shows the intake waist/hips/neck.
        waist_cm: data.user.waist_cm ?? prev.waist_cm ?? null,
        hips_cm: data.user.hips_cm ?? prev.hips_cm ?? null,
        neck_cm: data.user.neck_cm ?? prev.neck_cm ?? null,
        enable_rest_timer: false,
        enable_weight_logging: false,
        fastingProfile: extractedFasting,
        sleep_schedule: { bedtime_hour: data.lifestyle?.bedtime_hour || prev.sleep_schedule?.bedtime_hour || null },
        clinicalProfile: {
          ...prev.clinicalProfile,
          is_celiac: isCeliac || constraints.is_celiac === true,
          is_g6pd: isG6pd || constraints.is_g6pd === true,
          is_lactose_intolerant: isLactose || constraints.is_lactose_intolerant === true,
          is_gout: isGout || constraints.is_gout === true,
          is_diabetic: constraints.is_diabetic === true,
          is_insulin_resistant: constraints.is_insulin_resistant === true,
          is_ibs: constraints.is_ibs === true,
          is_bariatric: isBariatric || constraints.is_bariatric === true,
          has_dumping_syndrome: constraints.has_dumping_syndrome === true,
          disliked_food_codes: webCodesForDislikes(constraints.disliked_foods),
          allergies: [...rawAllergies, ...(Array.isArray(constraints.allergies) ? constraints.allergies : [])],
          medications: rawMedications,
          takes_thyroid_med: takesThyroidMed,
          medical_conditions: prehabConditions,
          injuries: realInjuries([...rawInjuries, ...(data.master_program?.client_profile?.injuries || [])])
        },
        owned_equipment: data.master_program?.client_profile?.training_environment
          ? ownedEquipmentForSetup(data.master_program.client_profile.training_environment)
          : (prev.owned_equipment || null)
      }));
    }
    if (data.progression) setProgression(data.progression);
    setFastingContext(data.fasting_context || null);
    setEatingWindow(data.client_view?.eating_window || null);
    setHeatCountry(data.heat_advisory?.country_code || null);
    if (data.program_id) setProgramId(data.program_id);
    // P0-A3: only an approved response may (re)populate the in-memory
    // program; an unapproved one keeps the cleared state above even when it
    // carries a program row (e.g. an ACTIVE program still awaiting approval).
    if (data.has_program && data.master_program && (!approvalStatus || approvalStatus === 'APPROVED' || approvalStatus === 'PUBLISHED')) {
      setClientProgram(data.master_program);

      // P0-A16 (S1): the card reads from the engine's served prescription,
      // never from a hardcoded default (P0-A14 left it null). Strategy
      // decides what shows: nothing for NO_ADDITIONAL_CARDIO or a held
      // review, a walking card for STEPS_ONLY, the session card otherwise.
      // The served card already carries the engine's real duration,
      // sessions, talk-test cue and equipment.
      const servedCardio = data.client_view?.cardio;
      const cardioStrategy = data.master_program?.cardio_program?.plan_specification?.strategy;
      // B34-C: the engine's generation-time strategy alone must not hide
      // cardio the plan actually carries — stored weekly sessions, or a
      // coach-prescribed flat cardio saved from the editor, both reach
      // the client even when the engine's original strategy was
      // NO_ADDITIONAL_CARDIO. A REVIEW_REQUIRED hold still hides the card
      // (safety review pending), and a plan with genuinely no cardio
      // keeps it hidden.
      const hasServedSessions = Array.isArray(servedCardio?.sessions) && servedCardio.sessions.length > 0;
      const flatCardio = data.master_program?.cardio;
      const hasCoachCardio = Boolean(flatCardio) && Number(flatCardio.weekly_sessions ?? flatCardio.sessions_per_week ?? 0) > 0;
      if (servedCardio && cardioStrategy !== 'REVIEW_REQUIRED' && (cardioStrategy !== 'NO_ADDITIONAL_CARDIO' || hasServedSessions || hasCoachCardio)) {
        setCardioPrescription(servedCardio);
      } else {
        setCardioPrescription(null);
      }
      // B31-P8: one steps value everywhere — the plan's own prescription
      // target through the shared resolver. The old chain fell through to
      // the NEAT band string ("8,000 - 10,000") when the served number was
      // missing; a band is a generic recommendation, never the target.
      // A plan with no step data still shows "غير محدد".
      setClientStepsTarget(
        resolvePlanStepsTarget({
          served: servedCardio,
          prescription: data.master_program?.cardio_program?.prescription,
        })
      );

      const serverVersion = computeProgramVersionKey(data);
      const cachedVersion = localStorage.getItem(`kz_prog_ver_${rawCode}`);
      const programMeals = adaptProgramToInteractiveMeals(data.master_program);
      if (cachedVersion && cachedVersion !== serverVersion) {
        // A coach's save mid-day keeps what was already eaten today; food swaps go with the old plan.
        const eaten = eatenMealIds(`kz_meals_${rawCode}_day_${mealDay}`, localDate());
        for (let d = 1; d <= 7; d++) {
          localStorage.removeItem(`kz_meals_${rawCode}_day_${d}`);
        }
        if (programMeals.some((m) => eaten.has(m.id))) {
          const kept = programMeals.map((m) => (eaten.has(m.id) ? { ...m, completed: true, completed_on: localDate() } : m));
          localStorage.setItem(`kz_meals_${rawCode}_day_${mealDay}`, JSON.stringify(kept));
          setMeals(kept);
        }
      }
      localStorage.setItem(`kz_prog_ver_${rawCode}`, serverVersion);
      dropOtherPlanDays(rawCode, serverVersion);
      setPlanKey(serverVersion);

      if (programMeals.length > 0) {
        const currentCachedMeals = localStorage.getItem(`kz_meals_${rawCode}_day_${mealDay}`);
        if (!currentCachedMeals) {
          setMeals(programMeals);
        }
      }
      const tWeeks = (Array.isArray(data.master_program?.training_program?.weeks) && data.master_program.training_program.weeks.length > 0)
        ? data.master_program.training_program.weeks
        : ((Array.isArray(data.master_program?.training?.weeks) && data.master_program.training.weeks.length > 0)
          ? data.master_program.training.weeks
          : []);
      const wData = tWeeks.find(w => w.week_number === currentTrainingWeek) || tWeeks[0];
      const sessions = wData?.sessions 
        || data.master_program.training?.sessions 
        || data.master_program.training_split?.sessions 
        || [];
      // B23-26: a rest day shows the rest card, never a modulo session.
      // B25-C11: the session for the day comes from the shared day-map —
      // the session scheduled on this weekday, or the rest card.
      const restDays = data.master_program?.training_program?.rest_days ?? null;
      const dayInfo = resolveSessionDayInfo({ sessions, restDays, selectedDay });
      if (dayInfo.isRestDay) {
        setWorkoutSession({ is_rest_day: true, title: 'يوم راحة واستشفاء', exercises: [], warmupProtocol: '' });
      } else if (sessions.length > 0 && dayInfo.sessionIndex !== null && dayInfo.sessionIndex !== undefined) {
        const currentIdx = dayInfo.sessionIndex;
        const adapted = adaptSessionToInteractiveWorkout(sessions[currentIdx], currentIdx, wData);
        if (adapted) {
          setWorkoutSession(prev => ({
            ...prev,
            ...adapted,
            exercises: adapted.exercises || []
          }));
        }
      }
    }
  }, [currentTrainingWeek, selectedDay, mealDay]);

  // B26-A (P4): the live program fetch, shared by mount, tab-focus,
  // visibility return, the 60s poll and the sync button — a plan the
  // coach publishes must appear without a manual refresh. The in-flight
  // guard keeps the poll and a focus event from stacking requests.
  const programRefreshInFlight = useRef(false);
  const refreshProgram = useCallback(async () => {
    const rawCode = String(clientData?.code || '').replace(/^#+/, '').replace(/^client[-_]?/i, '').trim();
    if (!rawCode) return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { setIsOffline(true); return false; }
    if (programRefreshInFlight.current) return false;
    programRefreshInFlight.current = true;
    try {
      // B34-E: never serve this from the browser HTTP cache — the API
      // sends no Cache-Control, so the 60s poll and the focus refetch
      // could keep returning the pre-publish response and the app stayed
      // on «قيد المراجعة» until a manual reload forced a fresh fetch.
      const res = await fetch(`${API_BASE}/api/v1/programs/active/${rawCode}`, { cache: 'no-store' });
      if (!res.ok) {
        if (res.status === 403) reportRefusal(await res.json().catch(() => null));
        // The session was ended (password changed, signed out elsewhere): nothing of this account
        // stays on screen. Unsent logs stay queued for the same client.
        if (res.status === 401 && !isCoachPreview()) {
          setClientProgram(null);
          setMeals([]);
          setWorkoutSession(null);
          setCardioPrescription(null);
          setClientStepsTarget(null);
          clearClientStorage();
          await clearApiCache();
          window.location.assign('/login');
        }
        return false;
      }
      const data = await res.json().catch(() => null);
      if (!data) return false;
      applyProgramData(data, rawCode);
      cacheProgramLocally({ clientCode: rawCode, programData: data });
      setIsOffline(false);
      return true;
    } catch (err) {
      console.warn('Network offline or weak in gym, fallback to local cached program:', err);
      setIsOffline(true);
      return false;
    } finally {
      programRefreshInFlight.current = false;
    }
  }, [clientData?.code, applyProgramData, reportRefusal]);

  // C46 (batch 29): the client's own check-in history — the rows the
  // history section on the plan tab renders. Fetched from the existing
  // GET /api/v1/checkin/client/:code endpoint (the coach timeline already
  // reads the same endpoint); a failed fetch leaves the previous list
  // untouched instead of showing an empty state for real data.
  const [checkins, setCheckins] = useState([]);
  const refreshCheckins = useCallback(async () => {
    const rawCode = String(clientData?.code || '').replace(/^#+/, '').replace(/^client[-_]?/i, '').trim();
    if (!rawCode) return false;
    try {
      // B34-E: same no-store rule as the program fetch above — an
      // approved check-in must appear on the poll beat, not after a
      // manual reload.
      const res = await fetch(`${API_BASE}/api/v1/checkin/client/${rawCode}`, { cache: 'no-store' });
      if (!res.ok) return false;
      const data = await res.json().catch(() => null);
      if (!data || !Array.isArray(data.checkins)) return false;
      setCheckins(data.checkins);
      return true;
    } catch {
      return false;
    }
  }, [clientData?.code]);

  useEffect(() => {
    const rawCode = String(clientData?.code || '').replace(/^#+/, '').replace(/^client[-_]?/i, '').trim();
    if (!rawCode) return;

    // 1. Instant offline hydrate from local cache
    const localCached = getCachedProgram({ clientCode: rawCode });
    if (localCached) {
      applyProgramData(localCached, rawCode);
    }

    // 2. Fetch live data if online
    refreshProgram();
    // Send anything saved while offline on an earlier visit.
    if (!isCoachPreview()) sendQueue();
    // C46 (batch 29): the check-in history rides the same mount fetch.
    refreshCheckins();
    // B31-P7 (C45): the session counter rides the same mount fetch.
    refreshCompletedSessions();

    // 3. Pre-fetch and cache Gym Rush Equivalence Catalog for instant offline swaps
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      fetch(`${API_BASE}/api/v1/exercises/gym-rush/catalog`)
        .then(res => res.ok ? res.json() : null)
        .then(rushData => {
          if (rushData && rushData.catalog) {
            cacheGymRushCatalogLocally({ catalog: rushData.catalog });
          }
        })
        .catch(() => {});
    } else {
      setIsOffline(true);
    }
  }, [clientData?.code, applyProgramData, refreshProgram, refreshCheckins, refreshCompletedSessions, sendQueue]);

  // B31-P7 (C45): the counter follows the viewed training week — a week
  // switch refetches that week's logged days (and the first program load,
  // when programId first becomes known, fetches through here too).
  useEffect(() => {
    if (!programId) return;
    refreshCompletedSessions();
  }, [programId, currentTrainingWeek, refreshCompletedSessions]);

  // B26-A (P4): re-check for a newly published plan when the client
  // comes back to the tab and every 60s while it stays open.
  // C46 (batch 29): the check-in history refreshes on the same beat, so a
  // check-in the coach just approved appears without a manual reload.
  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return undefined;
    const onVisible = () => { if (document.visibilityState === 'visible') { refreshProgram(); refreshCheckins(); } };
    const onFocus = () => { refreshProgram(); refreshCheckins(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    // B26-A (P4) pins this exact line — the 60s program poll stays one
    // literal call. The history refreshes on its own 60s beat below.
    const timer = setInterval(() => { refreshProgram(); }, 60000);
    const checkinsTimer = setInterval(() => { refreshCheckins(); }, 60000);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      clearInterval(timer);
      clearInterval(checkinsTimer);
    };
  }, [refreshProgram, refreshCheckins]);


  // 8. Sync Workout Session on Day or Meso Week change
  useEffect(() => {
    const tWeeks = (Array.isArray(clientProgram?.master_program?.training_program?.weeks) && clientProgram.master_program.training_program.weeks.length > 0)
      ? clientProgram.master_program.training_program.weeks
      : ((Array.isArray(clientProgram?.training_program?.weeks) && clientProgram.training_program.weeks.length > 0)
        ? clientProgram.training_program.weeks
        : ((Array.isArray(clientProgram?.master_program?.training?.weeks) && clientProgram.master_program.training.weeks.length > 0)
          ? clientProgram.master_program.training.weeks
          : ((Array.isArray(clientProgram?.training?.weeks) && clientProgram.training.weeks.length > 0)
            ? clientProgram.training.weeks
            : [])));
    // P0-A14: no weeks at all means nothing to sync — never a fabricated week.
    if (tWeeks.length === 0) return;
    const wData = tWeeks.find(w => w.week_number === currentTrainingWeek) || tWeeks[0];

    if (!clientProgram) {
      setWorkoutSession(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          exercises: (prev.exercises || []).map(ex => ({
            ...ex,
            targetRir: wData.target_rir ?? 2,
            prescription: {
              ...(ex.prescription || {}),
              target_rir: wData.target_rir ?? 2
            }
          }))
        };
      });
      return;
    }

    const sessions = wData?.sessions 
      || clientProgram.training?.sessions 
      || clientProgram.training_split?.sessions 
      || clientProgram.master_program?.training?.sessions
      || clientProgram.master_program?.training_split?.sessions
      || [];
    // B23-26: a rest day shows the rest card, never a modulo session.
    // B25-C11: the session for the day comes from the shared day-map —
    // the session scheduled on this weekday, or the rest card.
    const restDays = clientProgram?.master_program?.training_program?.rest_days
      ?? clientProgram?.training_program?.rest_days
      ?? null;
    const dayInfo = resolveSessionDayInfo({ sessions, restDays, selectedDay });
    if (dayInfo.isRestDay) {
      setWorkoutSession({ is_rest_day: true, title: 'يوم راحة واستشفاء', exercises: [], warmupProtocol: '' });
    } else if (sessions.length > 0 && dayInfo.sessionIndex !== null && dayInfo.sessionIndex !== undefined) {
      const currentIdx = dayInfo.sessionIndex;
      const adapted = adaptSessionToInteractiveWorkout(sessions[currentIdx], currentIdx, wData);
      if (adapted) {
        setWorkoutSession(prev => ({
          ...prev,
          ...adapted,
          exercises: adapted.exercises || []
        }));
      }
    }
  }, [selectedDay, currentTrainingWeek, clientProgram]);

  // 9. Restore today's cached meals
  useEffect(() => {
    const cleanCode = String(clientData?.code || '').replace(/^#+/, '').replace(/^client[-_]?/i, '').trim();
    if (!cleanCode) return;
    try {
      const cached = localStorage.getItem(`kz_meals_${cleanCode}_day_${mealDay}`);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setMeals(ticksOfToday(parsed, mealDate));
          return;
        }
      }
      if (clientProgram) {
        const progMeals = adaptProgramToInteractiveMeals(clientProgram);
        if (progMeals.length > 0) {
          setMeals(progMeals);
        }
      }
    } catch {}
  }, [mealDay, mealDate, clientData?.code, clientProgram]);

  // A new day starts while the app stays open.
  useEffect(() => {
    const check = () => setMealDate(localDate());
    window.addEventListener('focus', check);
    const timer = setInterval(check, 60000);
    return () => { window.removeEventListener('focus', check); clearInterval(timer); };
  }, []);

  // 10. The day's swaps and "done" marks sit on top of the plan's session, which every refresh rebuilds.
  const dayKey = dayStateKey(queueClientId, planKey, currentTrainingWeek, selectedDay);
  const dayState = useMemo(() => readDayState(dayKey), [dayKey, dayRevision]);
  const injuryList = clientData?.clinicalProfile?.injuries;
  const sessionView = useMemo(() => {
    const view = applyDayState(workoutSession, dayState, injuryList);
    if (!view?.exercises) return view;
    // The swap list needs to know what the client owns.
    return { ...view, exercises: view.exercises.map((ex) => ({ ...ex, ownedEquipment: clientData.owned_equipment })) };
  }, [workoutSession, dayState, injuryList, clientData.owned_equipment]);

  const changeSession = useCallback((updater) => {
    if (!sessionView) return;
    const next = typeof updater === 'function' ? updater(sessionView) : updater;
    if (!dayKey) {
      setWorkoutSession(next);
      return;
    }
    writeDayState(dayKey, recordDayChanges(readDayState(dayKey), sessionView, next));
    setDayRevision((n) => n + 1);
  }, [sessionView, dayKey]);

  const handleToggleExerciseCompleted = (exerciseId) => {
    changeSession((prev) => (prev?.exercises ? {
      ...prev,
      exercises: prev.exercises.map((ex) => (ex.id === exerciseId ? { ...ex, completed: !ex.completed } : ex)),
    } : prev));
  };

  // 11. Meal Completion Toggle with Offline Enqueue
  const handleToggleMealCompleted = (mealId) => {
    const cleanCode = String(clientData?.code || '').replace(/^#+/, '').replace(/^client[-_]?/i, '').trim();
    setMeals(prev => {
      const updated = prev.map(m => (m.id === mealId ? { ...m, completed: !m.completed, completed_on: mealDate } : m));

      if (cleanCode) {
        try {
          localStorage.setItem(`kz_meals_${cleanCode}_day_${mealDay}`, JSON.stringify(updated));
        } catch {}

      }

      return updated;
    });

    // Saved on the device first, then sent at once when there is a network.
    // A coach previewing the client never writes a log for them.
    const meal = meals.find(m => m.id === mealId);
    if (!cleanCode || !meal || isCoachPreview()) return;
    enqueueLog({
      actionType: ACTION_TYPES.CHECK_MEAL,
      clientId: cleanCode,
      payload: { day: mealDay, mealId, mealTitle: meal.title, completed: !meal.completed }
    });
    setOfflineQueue(loadQueue());
    sendQueue();
  };

  // 12. Smart Food Swap Execution
  const handleExecuteSwap = (swapResult) => {
    if (!activeSwapItem || !swapMealId) return;
    const cleanCode = String(clientData?.code || '').replace(/^#+/, '').replace(/^client[-_]?/i, '').trim();

    setMeals(prevMeals => {
      const updated = prevMeals.map(meal => {
        if (meal.id !== swapMealId) return meal;
        const items = meal.items.map(item => {
            if (item.id !== activeSwapItem.id) return item;
            return {
              ...item,
              code: swapResult.replacement_food.code,
              name: swapResult.replacement_food.name_ar,
              amount: swapResult.replacement_food.portion_g,
              unit: 'جم',
              p: swapResult.replacement_food.macros.protein_g,
              c: swapResult.replacement_food.macros.carbs_g,
              f: swapResult.replacement_food.macros.fat_g,
              cal: swapResult.replacement_food.macros.calories_kcal,
              // P0-A8: a locally swapped item shows its own flags, never the
              // replaced item's flags.
              allergy_flags: foodAllergyFlags(swapResult.replacement_food.code),
              // Logistics: a locally swapped item never keeps the replaced
              // item's storage/heating instructions; the next server refresh
              // re-annotates it with real values, when known.
              logistics: foodLogistics()
            };
          });
        // The card header shows the meal totals: recompute them with the new item.
        return { ...meal, items, macros: mealTotalsFromItems(items) };
      });

      if (cleanCode) {
        try {
          localStorage.setItem(`kz_meals_${cleanCode}_day_${mealDay}`, JSON.stringify(updated));
        } catch {}
      }

      return updated;
    });

    setActiveSwapItem(null);
    setSwapMealId(null);
  };

  // 13. Offline Flush & Online Listener
  const [isOffline, setIsOffline] = useState(() => {
    return typeof navigator !== 'undefined' ? !navigator.onLine : false;
  });

  const handleTriggerSync = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    try {
      // B2-SYNC: real server sync per action type — never the old stub that
      // reported success without sending anything.
      if (offlineQueue.length > 0) {
        await sendQueue();
        refreshCompletedSessions();
      }
      // B26-A (P4): sync always re-checks the server for a newly published
      // plan — even with an empty offline queue, where the old code returned
      // immediately and the plan never appeared until a manual refresh.
      await refreshProgram();
    } catch (err) {
      console.warn('Sync flush error:', err);
    } finally {
      setIsSyncing(false);
    }
  };

  useEffect(() => {
    const onOnline = () => {
      setIsOffline(false);
      handleTriggerSync();
    };
    const onOffline = () => {
      setIsOffline(true);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  // مقصود: التأثير يعمل عند تغيّر مفتاحه فقط. إضافة الدوال للتبعيات تُعاد إنشاؤها كل رندر فتدخل في حلقة إعادة تشغيل.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offlineQueue, sendQueue]);

  // 14. Target Macros Calculation
  const targetMacros = useMemo(() => {
    const directTargets = clientProgram?.nutrition?.targets;
    if (directTargets && (directTargets.calories || directTargets.protein)) {
      return {
        cal: Number(directTargets.calories) || 0,
        p: Number(directTargets.protein) || 0,
        c: Number(directTargets.carbs) || 0,
        f: Number(directTargets.fats) || 0
      };
    }

    const macroTargets = clientProgram?.nutrition_program?.macro_targets 
      || clientProgram?.nutrition_program?.stages?.macro_targets;
    if (macroTargets && (macroTargets.calories_kcal || macroTargets.protein_g)) {
      return {
        cal: Math.round(Number(macroTargets.calories_kcal || macroTargets.target_calories || 0)),
        p: Math.round(Number(macroTargets.protein_g || 0)),
        c: Math.round(Number(macroTargets.carbohydrate_g || macroTargets.carb_g || macroTargets.carbs_g || 0)),
        f: Math.round(Number(macroTargets.fat_g || 0))
      };
    }

    // P1-B11: no sum-of-meals fallback. Summing the displayed meals made
    // targets always "match" the meals even when the engine's targets
    // differed. Zeros mean "targets unavailable" and the tab says so.
    // P0-A14: no fixed targets — zeros mean "no plan yet", never a fabricated plan.
    return { p: 0, c: 0, f: 0, cal: 0 };
  }, [clientProgram, meals]);

  // 15. Supplements State
  const [supplementsTaken, setSupplementsTaken] = useState(() => {
    try {
      const todayStr = new Date().toISOString().split('T')[0];
      const saved = localStorage.getItem(`kz_supps_taken_${todayStr}`);
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const toggleSupplementTaken = (suppId) => {
    setSupplementsTaken(prev => {
      const next = { ...prev, [suppId]: !prev[suppId] };
      try {
        const todayStr = new Date().toISOString().split('T')[0];
        localStorage.setItem(`kz_supps_taken_${todayStr}`, JSON.stringify(next));
      } catch (e) {
        console.warn(e);
      }
      return next;
    });
  };

  const supplementsList = useMemo(() => {
    const rawSupps = clientProgram?.cardio?.supplements 
      || clientProgram?.supplements 
      || clientProgram?.nutrition?.supplements;
    if (rawSupps && rawSupps.length > 0) {
      return rawSupps.map((s, idx) => ({
        id: s.id || `supp_${idx}`,
        name: s.name || 'مكمل غذائي',
        dose: s.dose || s.dosage || '',
        timing: s.timing || '',
        notes: s.notes || '',
        cal: Number(s.cal ?? s.calories) || 0,
        p: Number(s.p ?? s.protein) || 0,
        c: Number(s.c ?? s.carbs) || 0,
        f: Number(s.f ?? s.fats) || 0
      }));
    }
    return [];
  }, [clientProgram]);

  // 15b. Fasting view of the day's meals: applied at display time so the stored plan, per-day cache,
  // completion toggles and swaps keep working on the original items (ids are preserved).
  const displayedMeals = useMemo(
    () => applyFastingToMeals(meals, fastingContext, clientData?.clinicalProfile || {}),
    [meals, fastingContext, clientData?.clinicalProfile]
  );

  const cardioAdvisories = useMemo(() => {
    const notes = [];
    const heat = getGulfHeatAdvisory({ country_code: heatCountry });
    if (heat.active) notes.push(heat.message_ar);
    if (fastingContext?.active && fastingContext.mode === FASTING_MODES.RAMADAN) notes.push(RAMADAN_CARDIO_GUIDANCE_AR);
    return notes;
  }, [fastingContext, heatCountry]);

  // 16. Consumed Macros Calculation
  const consumedMacros = useMemo(() => {
    const acc = displayedMeals.reduce((mealAcc, meal) => {
      if (meal.completed) {
        (meal.items || []).forEach(item => {
          mealAcc.p += Number(item.p || 0);
          mealAcc.c += Number(item.c || 0);
          mealAcc.f += Number(item.f || 0);
          mealAcc.cal += Number(item.cal || 0);
        });
      }
      return mealAcc;
    }, { p: 0, c: 0, f: 0, cal: 0 });

    supplementsList.forEach(supp => {
      if (supplementsTaken[supp.id]) {
        acc.p += supp.p;
        acc.c += supp.c;
        acc.f += supp.f;
        acc.cal += supp.cal;
      }
    });

    return acc;
  }, [displayedMeals, supplementsList, supplementsTaken]);

  const syncStatus = getQueueSyncStatus(offlineQueue.filter(a => !queueClientId || a.clientId === queueClientId));

  // Approved deload: show the lighter version of the session (about 40% fewer sets, RIR 4).
  const isDeloadActive = progression?.deload?.status === 'ACTIVE';
  const displayedWorkoutSession = useMemo(() => {
    if (!isDeloadActive || !sessionView?.exercises) return sessionView;
    // P1-B9: the internal deload guard requires the active window itself.
    const deloaded = applyDeloadToSession({
      ...sessionView,
      exercises: sessionView.exercises.map((ex) => ({ ...ex, sets: Number(ex.targetSets) || 3, target_rir: Number(ex.targetRir) || 2 })),
    }, { deload: progression?.deload });
    return {
      ...deloaded,
      // No dose set yet: the lighter week does not invent one either.
      exercises: deloaded.exercises.map((ex) => ({ ...ex, targetSets: ex.doseMissing ? null : ex.sets, targetRir: ex.doseMissing ? null : ex.target_rir, safetyNote: [ex.cue, ex.coachNote].filter(Boolean).join(' ') })),
    };
  }, [isDeloadActive, sessionView]);

  // B26-A (P3): the log draft starts EMPTY — weight, last-set reps and
  // effort are the client's own answers, never the engine target, the top
  // of the rep range, or a pre-selected 'OK'. The target stays visible
  // as a hint in the card header. A draft the client already typed is kept.
  useEffect(() => {
    const exercises = sessionView?.exercises || [];
    setSessionLogDraft((prev) => {
      const next = {};
      for (const ex of exercises) {
        const code = ex.code || ex.id;
        next[code] = prev[code] || {
          weight_kg: '',
          last_set_reps: '',
          effort: null,
        };
      }
      return next;
    });
  }, [sessionView]);

  // The save message stays until the client moves to another day or week.
  useEffect(() => {
    setSessionLogStatus(null);
  }, [selectedDay, currentTrainingWeek]);

  const updateLogDraft = useCallback((code, field, value) => {
    setSessionLogDraft((prev) => ({ ...prev, [code]: { ...(prev[code] || {}), [field]: value } }));
  }, []);

  const repeatLastLog = useCallback((code, lastEntry) => {
    setSessionLogDraft((prev) => ({ ...prev, [code]: { weight_kg: lastEntry.weight_kg, last_set_reps: lastEntry.last_set_reps, effort: lastEntry.effort ?? null } }));
  }, []);

  const submitSessionLog = useCallback(async () => {
    const rawCode = String(clientData?.code || '').replace(/^#+/, '').replace(/^client[-_]?/i, '').trim();
    // B26-A (P3): a weighted exercise with reps but no weight is
    // incomplete, not a 0 kg lift; bodyweight work (increment 0) logs 0.
    for (const ex of sessionView?.exercises || []) {
      const code = ex.code || ex.id;
      const d = sessionLogDraft[code] || {};
      const reps = Number(d.last_set_reps);
      if (Number.isFinite(reps) && reps > 0 && resolveIncrementKg(code) > 0 && !(Number(d.weight_kg) > 0)) {
        setSessionLogStatus({ type: 'error', message: `اكتب الوزن اللي لعبت بيه في ${ex.nameAr || ex.nameEn || ex.name} قبل الحفظ.` });
        return;
      }
    }
    const logged = (sessionView?.exercises || []).map((ex) => {
      const code = ex.code || ex.id;
      const d = sessionLogDraft[code] || {};
      const [repMin, repMax] = resolveRepRange(ex);
      return {
        exercise_code: code,
        name: ex.nameAr || ex.nameEn || ex.name,
        weight_kg: Number(d.weight_kg) || 0,
        last_set_reps: Number(d.last_set_reps),
        effort: d.effort ?? null,
        rep_min: repMin,
        rep_max: repMax,
        sets: Number(ex.targetSets) || null,
      };
    }).filter((e) => Number.isFinite(e.last_set_reps) && e.last_set_reps > 0);
    if (logged.length === 0) {
      setSessionLogStatus({ type: 'error', message: 'سجّل عدات آخر مجموعة لتمرين واحد على الأقل.' });
      return;
    }
    if (isCoachPreview()) {
      setSessionLogStatus({ type: 'error', message: 'أنت في وضع المعاينة، والتسجيل متاح للمتدرب فقط.' });
      return;
    }
    setSessionLogStatus({ type: 'saving', message: 'جاري حفظ التسجيل...' });
    // Same queue online and offline: a dropped connection never loses the session,
    // and the action id stops a retry from storing it twice.
    const action = enqueueLog({
      actionType: ACTION_TYPES.LOG_SET,
      clientId: rawCode,
      payload: {
        program_id: programId,
        week_number: currentTrainingWeek,
        day_number: selectedDay,
        session_title: sessionView?.title,
        logged_exercises: logged,
      },
    });
    setOfflineQueue(loadQueue());
    const { results } = await sendQueue();
    const result = results.get(action.actionId);
    if (result?.outcome === 'sent') {
      setSessionLogStatus({ type: 'success', message: 'تم حفظ الجلسة، وأهدافك الجاية اتحدثت.' });
      // B31-P7 (C45): the saved session counts at once — no reload needed.
      refreshCompletedSessions();
    } else if (result?.outcome === 'reject') {
      // Refused for good: the client fixes it and saves again.
      removeAction(action.actionId);
      setOfflineQueue(loadQueue());
      setSessionLogStatus({ type: 'error', message: result.body?.error || 'تعذر حفظ التسجيل، حاول مرة أخرى.' });
    } else {
      setSessionLogStatus({ type: 'success', message: 'تم حفظ التسجيل على جهازك، وسيُرسل تلقائياً عند عودة الإنترنت.' });
    }
  }, [clientData?.code, sessionView, sessionLogDraft, programId, currentTrainingWeek, selectedDay, sendQueue, refreshCompletedSessions]);

  return {
    // Client & Program
    clientData,
    setClientData,
    subscription,
    isLocked,
    clientProgram,
    clinicalLockout,
    currentTrainingWeek,
    setCurrentTrainingWeek,
    trainingWeeks,
    selectedWeekData,
    selectedDay,
    setSelectedDay,

    // Nutrition
    meals: displayedMeals,
    setMeals,
    fastingContext,
    eatingWindow,
    targetMacros,
    consumedMacros,
    supplementsList,
    supplementsTaken,
    toggleSupplementTaken,
    handleToggleMealCompleted,
    handleExecuteSwap,
    activeSwapItem,
    setActiveSwapItem,
    swapMealId,
    setSwapMealId,

    // Offline Sync
    offlineQueue,
    isOffline,
    isSyncing,
    syncStatus,
    handleTriggerSync,

    // Workout
    workoutSession: displayedWorkoutSession,
    sessionDayInfo,
    // B31-P7 (C45): completed of planned sessions this week.
    sessionProgress,
    setWorkoutSession: changeSession,
    progression,
    isDeloadActive,
    sessionLogDraft,
    sessionLogStatus,
    updateLogDraft,
    repeatLastLog,
    submitSessionLog,
    dailyReadiness,
    handleSetDailyReadiness,
    handleToggleExerciseCompleted,
    prehabCompleted,
    setPrehabCompleted,
    cardioPrescription,
    cardioAdvisories,
    setCardioPrescription,
    clientStepsTarget,
    // C46 (batch 29): the client's own check-in history rows.
    checkins
  };
}

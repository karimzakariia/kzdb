// B37-4: honest steps-only display in the coach editor's cardio tab.
//
// A steps-only client has NO formal sessions and NO prescribed modality:
// the tab must say «خطوات فقط — لا جلسات رسمية» with the decision reason
// instead of inventing a walking modality, and the session counter must
// accept zero (the upgrade to formal sessions is the coach's manual
// decision alone — nothing here adds sessions automatically).

const STEPS_STRATEGIES = new Set(['STEPS_ONLY', 'NO_ADDITIONAL_CARDIO']);
export const MAX_MANUAL_WEEKLY_SESSIONS = 7;

/** True only for a real steps-only state: zero sessions + a steps strategy. */
export function isStepsOnlyCardio(cardio) {
  if (!cardio || typeof cardio !== 'object') return false;
  const sessions = Number(cardio.weekly_sessions);
  if (!Number.isFinite(sessions) || sessions !== 0) return false;
  return STEPS_STRATEGIES.has(cardio.strategy);
}

/**
 * The stamped new-cycle review flag shows for the cycle's first week
 * only (mirrors the backend window): a coach who decided to keep steps
 * is not nagged forever; it returns next cycle / next 4-week check-in.
 */
export function isCardioStepsReviewDue(flag, cycleStartedAt, now = new Date()) {
  if (!flag || flag.due !== true) return false;
  const anchorMs = Math.max(Date.parse(flag.flagged_at || '') || 0, Date.parse(cycleStartedAt || '') || 0);
  if (anchorMs > 0 && now.getTime() - anchorMs > 7 * 24 * 60 * 60 * 1000) return false;
  return true;
}

/** The counter step: zero is a real value, never floored back to one. */
export function nextWeeklySessions(current, delta) {
  const base = Number.isFinite(Number(current)) ? Math.round(Number(current)) : 0;
  const step = Number.isFinite(Number(delta)) ? Math.round(Number(delta)) : 0;
  return Math.max(0, Math.min(MAX_MANUAL_WEEKLY_SESSIONS, base + step));
}

// The engine's cardio decision reasons (src/intake-decision-engine/rules/
// cardio-rules.js) in the coach's Arabic. The specific steps reason wins
// over the generic fat-loss note that can precede it in the list.
const REASON_AR_BY_CODE = {
  STEPS_ONLY_LOW_DAILY_MOVEMENT:
    'سبب القرار: الحركة اليومية أقل من 5000 خطوة، فالخطة بتبني المشي اليومي الأول قبل أي جلسات كارديو رسمية.',
  STEPS_ONLY_UNKNOWN_DAILY_STEPS:
    'سبب القرار: الخطوات اليومية غير مسجلة، فالبداية المحافظة خطوات فقط لحد ما تتسجل خطوات العميل الفعلية.',
  STEPS_ONLY_LOW_STEPS_WITH_HIGH_SPORT_LOAD:
    'سبب القرار: الحمل الرياضي الخارجي عالي أصلاً وخطوات العميل قليلة، فالمشي اليومي بيبني الحركة من غير جلسات إضافية.',
  STEPS_ONLY_DAILY_MOVEMENT:
    'سبب القرار: الحركة اليومية هي الأولوية، ومفيش حاجة تستدعي جلسات كارديو رسمية دلوقتي.',
  STEPS_TARGET_FAT_LOSS_WITH_OBESITY:
    'سبب القرار: هدف خطوات يومي أساسي لنزول الدهون قبل أي جلسات رسمية.',
  STEPS_TARGET_FAT_LOSS_MINIMUM_MOVEMENT:
    'سبب القرار: كل عميل نزول دهون له هدف خطوات يومي كحد أدنى للحركة قبل أي جلسات رسمية.',
  NO_CARDIO_HIGH_ADDITIONAL_SPORT_LOAD:
    'سبب القرار: الحمل الرياضي الخارجي كافي أصلاً، فمفيش كارديو إضافي منفصل.',
  NO_CARDIO_ADEQUATE_DAILY_STEPS:
    'سبب القرار: الخطوات اليومية كافية أصلاً، فمفيش جلسات كارديو منفصلة مطلوبة.',
  NO_CARDIO_ADEQUATE_DAILY_ACTIVITY:
    'سبب القرار: النشاط اليومي المُبلغ عنه كافي أصلاً، فمفيش جلسات كارديو منفصلة مطلوبة.',
  NO_CARDIO_UNKNOWN_STEPS_ADEQUATE_ACTIVITY:
    'سبب القرار: النشاط اليومي كافي والخطوات غير مسجلة، فمفيش جلسات رسمية مستنتجة من رقم مجهول.',
  COACH_MANUAL_STEPS_ONLY:
    'سبب القرار: الكوتش رجّع العميل يدوياً لخطوات فقط من غير جلسات رسمية.',
};

const REASON_PRIORITY = [
  'COACH_MANUAL_STEPS_ONLY',
  'STEPS_ONLY_LOW_DAILY_MOVEMENT',
  'STEPS_ONLY_UNKNOWN_DAILY_STEPS',
  'STEPS_ONLY_LOW_STEPS_WITH_HIGH_SPORT_LOAD',
  'STEPS_TARGET_FAT_LOSS_WITH_OBESITY',
  'STEPS_TARGET_FAT_LOSS_MINIMUM_MOVEMENT',
  'STEPS_ONLY_DAILY_MOVEMENT',
  'NO_CARDIO_HIGH_ADDITIONAL_SPORT_LOAD',
  'NO_CARDIO_ADEQUATE_DAILY_STEPS',
  'NO_CARDIO_ADEQUATE_DAILY_ACTIVITY',
  'NO_CARDIO_UNKNOWN_STEPS_ADEQUATE_ACTIVITY',
];

export function resolveCardioStrategyReasonAr(reasons) {
  const codes = (Array.isArray(reasons) ? reasons : [])
    .map((reason) => (typeof reason === 'string' ? reason : reason?.code))
    .filter(Boolean);
  for (const code of REASON_PRIORITY) {
    if (codes.includes(code)) return REASON_AR_BY_CODE[code];
  }
  return 'سبب القرار: الخطة الحالية خطوات يومية من غير جلسات رسمية، والترقية لجلسات قرار يدوي للكوتش دايماً.';
}

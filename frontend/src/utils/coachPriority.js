/**
 * The coach's default queue order, shared by the server and the coach pages:
 * MAX clients first, then whoever has been waiting longest.
 */

export function priorityTier(item) {
  const raw = typeof item === 'string'
    ? item
    : item?.subscription_package || item?.user?.subscription_package || item?.client?.subscription_package
      || item?.package_code || item?.tier || item?.package_name || item?.user?.package_name || '';
  const value = String(raw || '').toUpperCase();
  if (value.includes('MAX') || value.includes('ماكس')) return 'MAX';
  return 'ELITE';
}

export function waitingSinceMs(item) {
  const raw = item?.waiting_since || item?.submitted_at || item?.createdAt || item?.created_at || item?.updatedAt;
  const ms = raw ? new Date(raw).getTime() : NaN;
  return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
}

export function compareCoachPriority(a, b) {
  const tier = (priorityTier(a) === 'MAX' ? 0 : 1) - (priorityTier(b) === 'MAX' ? 0 : 1);
  if (tier !== 0) return tier;
  return waitingSinceMs(a) - waitingSinceMs(b);
}

export function sortByCoachPriority(list) {
  return [...(list || [])].sort(compareCoachPriority);
}

/** Intake statuses still waiting for the coach to decide. */
export const isAwaitingCoach = (item) => ['PENDING_COACH_REVIEW', 'PAYMENT_CONFIRMED', 'DRAFT_GENERATED'].includes(item?.status);

import { sortCheckinHistoryNewestFirst, normalizeCheckinHistoryRow } from '../../../utils/checkinHistoryRows.js';

/** The weight of the newest check-in the coach approved, or null. */
export function latestApprovedWeight(checkins) {
  const row = sortCheckinHistoryNewestFirst(checkins)
    .map(normalizeCheckinHistoryRow)
    .find((r) => r.isApproved && r.weightKg > 0);
  return row ? row.weightKg : null;
}

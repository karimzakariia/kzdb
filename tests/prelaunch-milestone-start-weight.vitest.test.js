// The milestone card measures from the recorded starting weight, as the review page does.
import { describe, it, expect } from 'vitest';
import { resolveMilestoneMetrics } from '../frontend/src/utils/milestoneMetrics.js';

const history = [{ weight: 90 }, { weight: 85 }];

describe('milestone card starting weight', () => {
  it('correcting the first check-in does not move the start', () => {
    const client = { starting_weight: 92 };
    expect(resolveMilestoneMetrics({ client, history }).startWeight).toBe(92);
    const corrected = resolveMilestoneMetrics({ client, history: [{ weight: 88 }, { weight: 85 }] });
    expect(corrected.startWeight).toBe(92);
    expect(corrected.weightDropKg).toBe(7);
  });

  it('renders from a recorded start with a single check-in', () => {
    const result = resolveMilestoneMetrics({ client: { starting_weight: '92' }, history: [{ weight: 85 }] });
    expect(result.canRender).toBe(true);
    expect(result.weightDropKg).toBe(7);
  });

  it('keeps the old order when nothing valid is recorded', () => {
    for (const starting_weight of [null, undefined, 0, -5, 'abc']) {
      expect(resolveMilestoneMetrics({ client: { starting_weight }, history }).startWeight).toBe(90);
      expect(resolveMilestoneMetrics({ client: { starting_weight }, history: [{ weight: 85 }] }).canRender).toBe(false);
    }
  });
});

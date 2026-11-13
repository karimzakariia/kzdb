/**
 * B29 (P3 / C4): the goal must read the same in EVERY place.
 *
 * Batch 28 fixed the editor header, the plan PDF and the client profile
 * tab through one shared resolver. The second retest still found three
 * different spellings for the same client in the places Batch 28 did not
 * touch:
 *   - customers list: "إعادة تشكيل (ريكومب)" (backend cleanGoal)
 *   - coach editor client queue: "إعادة تشكيل وتنسيق" / "خسارة دهون وتنشيف"
 *     / "بناء عضلي صافي" (its own mapping — and it even mapped the
 *     canonical full recomposition label to muscle gain, because
 *     "بناء عضل" matches its bulk branch)
 *   - check-in review header: badge fell back to plain "نزول دهون ووزن"
 *     (goal_type was hardcoded null) and the "الهدف:" line read "غير محدد"
 *     (target_goal was hardcoded null)
 * The canonical wording comes from the generator/intake and is spelled by
 * frontend/src/utils/goalLabel.js — every display site now resolves
 * through it, so no site can re-spell or shorten the goal again.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  resolveGoalLabelAr,
  resolveGoalTypeAr,
} from '../frontend/src/utils/goalLabel.js';

const FULL_RECOMP = 'نزول دهون مع شد وبناء عضل';
const FAT_LOSS = 'نزول دهون ووزن';
const MUSCLE_GAIN = 'زيادة عضل ووزن';

describe('resolveGoalTypeAr (B29 P3)', () => {
  it('maps the engine goals to the review badge types', () => {
    expect(resolveGoalTypeAr('BODY_RECOMPOSITION')).toBe('RECOMP');
    expect(resolveGoalTypeAr('recomposition')).toBe('RECOMP');
    expect(resolveGoalTypeAr(FULL_RECOMP)).toBe('RECOMP');
    expect(resolveGoalTypeAr('FAT_LOSS')).toBe('CUTTING');
    expect(resolveGoalTypeAr('fat_loss')).toBe('CUTTING');
    expect(resolveGoalTypeAr('MUSCLE_GAIN')).toBe('BULKING');
    expect(resolveGoalTypeAr('muscle_gain')).toBe('BULKING');
    expect(resolveGoalTypeAr('HYPERTROPHY')).toBe('BULKING');
    expect(resolveGoalTypeAr('lean_bulk')).toBe('BULKING');
  });

  it('returns null for missing or unrecognized goals instead of guessing', () => {
    expect(resolveGoalTypeAr(null)).toBeNull();
    expect(resolveGoalTypeAr(undefined)).toBeNull();
    expect(resolveGoalTypeAr('')).toBeNull();
    expect(resolveGoalTypeAr('coach_decides')).toBeNull();
  });
});

describe('one canonical wording for the trial persona (B29 P3)', () => {
  it('every spelling of a recomposition goal resolves to the same full label', () => {
    expect(resolveGoalLabelAr('recomposition')).toBe(FULL_RECOMP);
    expect(resolveGoalLabelAr('BODY_RECOMPOSITION')).toBe(FULL_RECOMP);
    expect(resolveGoalLabelAr('إعادة تشكيل (ريكومب)')).toBe(FULL_RECOMP);
    expect(resolveGoalLabelAr('إعادة تشكيل وتنسيق')).toBe(FULL_RECOMP);
    expect(resolveGoalLabelAr(FULL_RECOMP)).toBe(FULL_RECOMP);
  });

  it('plain fat loss and muscle gain stay distinct from recomposition', () => {
    expect(resolveGoalLabelAr('fat_loss')).toBe(FAT_LOSS);
    expect(resolveGoalLabelAr('muscle_gain')).toBe(MUSCLE_GAIN);
    expect(resolveGoalLabelAr('lean_bulk')).toBeNull();
  });
});

describe('customers list goal (B29 P3)', () => {
  it('backend cleanGoal spells the canonical labels', () => {
    const backend = readFileSync('src/api/controllers/client.controller.js', 'utf8');
    expect(backend).toContain(`cleanGoal = '${FAT_LOSS}'`);
    expect(backend).toContain(`cleanGoal = '${FULL_RECOMP}'`);
    expect(backend).toContain(`cleanGoal = '${MUSCLE_GAIN}'`);
    expect(backend).not.toContain('إعادة تشكيل (ريكومب)');
    expect(backend).not.toContain('تنشيف ونزول دهون');
    expect(backend).not.toContain('تضخيم وبناء عضلي');
  });

  it('Customers filters, counters and option labels use the canonical labels', () => {
    const customers = readFileSync('frontend/src/pages/Customers.jsx', 'utf8');
    expect(customers).toContain(`label: '${FAT_LOSS}'`);
    expect(customers).toContain(`label: '${MUSCLE_GAIN}'`);
    expect(customers).toContain(`label: '${FULL_RECOMP}'`);
    expect(customers).toContain(`includes('${FAT_LOSS}')`);
    expect(customers).toContain(`includes('${MUSCLE_GAIN}')`);
    expect(customers).toContain(`includes('شد وبناء عضل')`);
    expect(customers).not.toContain('إعادة تشكيل (ريكومب)');
    expect(customers).not.toContain('تنشيف ونزول دهون');
    expect(customers).not.toContain('تضخيم وبناء عضلي');
  });
});

describe('check-in review header goal (B29 P3)', () => {
  it('the pending-checkins endpoint carries the resolved goal code', () => {
    const program = readFileSync('src/api/controllers/program.controller.js', 'utf8');
    expect(program).toContain('goal_code');
  });

  it('the review page resolves the header from that goal code, with no English suffix', () => {
    const review = readFileSync('frontend/src/pages/CheckinReviewDashboard.jsx', 'utf8');
    expect(review).toContain('goal_code');
    expect(review).toContain('resolveGoalLabelAr');
    expect(review).toContain('resolveGoalTypeAr');
    expect(review).not.toContain('(Recomp)');
    expect(review).not.toContain("label: 'تنشيف'");
  });

  it('the milestone card spells the goal through the shared resolver too', () => {
    const modal = readFileSync(
      'frontend/src/components/checkin/MilestoneProgressCardModal.jsx',
      'utf8'
    );
    expect(modal).toContain('resolveGoalLabelAr');
  });
});

describe('coach editor client queue goal (B29 P3)', () => {
  it('the queue resolves through the shared helper instead of its own spellings', () => {
    const queue = readFileSync(
      'frontend/src/pages/CoachEditor/components/CoachClientsQueue.jsx',
      'utf8'
    );
    expect(queue).toContain('resolveGoalLabelAr');
    expect(queue).not.toContain('خسارة دهون وتنشيف');
    expect(queue).not.toContain('بناء عضلي صافي');
    expect(queue).not.toContain('إعادة تشكيل وتنسيق');
  });
});

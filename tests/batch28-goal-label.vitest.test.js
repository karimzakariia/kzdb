/**
 * B28 (P10 / C4): the goal must read in full everywhere.
 *
 * A recomposition plan ("نزول دهون مع شد وبناء عضل") used to lose its
 * second half in the plan header, the plan PDF and the client profile
 * stage, printing plain "نزول دهون ووزن". Root cause: every display site
 * resolved the goal from `effective_goal`, which the engine only fills
 * on a redirect — a direct recomposition goal leaves it empty, and the
 * fallbacks all defaulted to fat loss. The engine always writes
 * `resolved_goal`, so all three sites now resolve through one shared
 * helper that prefers the engine's goals over any stored label.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  resolveGoalLabelAr,
  resolveGoalLabelFromSources,
} from '../frontend/src/utils/goalLabel.js';

const FULL_RECOMP = 'نزول دهون مع شد وبناء عضل';

describe('resolveGoalLabelAr (B28 P10)', () => {
  it('spells a recomposition goal in full, from any code spelling', () => {
    expect(resolveGoalLabelAr('BODY_RECOMPOSITION')).toBe(FULL_RECOMP);
    expect(resolveGoalLabelAr('recomposition')).toBe(FULL_RECOMP);
    expect(resolveGoalLabelAr('body_recomposition')).toBe(FULL_RECOMP);
    expect(resolveGoalLabelAr('RECOMP')).toBe(FULL_RECOMP);
    expect(resolveGoalLabelAr(FULL_RECOMP)).toBe(FULL_RECOMP);
  });

  it('keeps the plain fat-loss and muscle-gain labels unchanged', () => {
    expect(resolveGoalLabelAr('FAT_LOSS')).toBe('نزول دهون ووزن');
    expect(resolveGoalLabelAr('fat_loss')).toBe('نزول دهون ووزن');
    expect(resolveGoalLabelAr('MUSCLE_GAIN')).toBe('زيادة عضل ووزن');
    expect(resolveGoalLabelAr('muscle_gain')).toBe('زيادة عضل ووزن');
  });

  it('returns null for missing or unrecognized goals instead of guessing', () => {
    expect(resolveGoalLabelAr(null)).toBeNull();
    expect(resolveGoalLabelAr(undefined)).toBeNull();
    expect(resolveGoalLabelAr('')).toBeNull();
    expect(resolveGoalLabelAr('lean_bulk')).toBeNull();
  });
});

describe('resolveGoalLabelFromSources (B28 P10)', () => {
  it('prefers the engine resolved goal over a stored label baked by the old bug', () => {
    expect(
      resolveGoalLabelFromSources({
        effective_goal: null,
        resolved_goal: 'BODY_RECOMPOSITION',
        goal_label: 'نزول دهون ووزن',
        primary_goal: 'fat_loss',
      })
    ).toBe(FULL_RECOMP);
  });

  it('prefers a redirect destination over the resolved goal', () => {
    expect(
      resolveGoalLabelFromSources({
        effective_goal: 'BODY_RECOMPOSITION',
        resolved_goal: 'MUSCLE_GAIN',
        goal_label: null,
        primary_goal: 'muscle_gain',
      })
    ).toBe(FULL_RECOMP);
  });

  it('falls back to the stored primary goal when the engine has nothing', () => {
    expect(
      resolveGoalLabelFromSources({ primary_goal: 'recomposition' })
    ).toBe(FULL_RECOMP);
    expect(resolveGoalLabelFromSources({})).toBeNull();
  });
});

describe('goal wiring (B28 P10)', () => {
  it('editor, PDF and header resolve through the shared helper', () => {
    const editor = readFileSync(
      'frontend/src/pages/CoachEditor/hooks/useCoachEditorData.js',
      'utf8'
    );
    expect(editor).toContain('resolveGoalLabelFromSources');
    expect(editor).toContain('resolved_goal');

    const pdf = readFileSync('frontend/src/pages/ProgramPdfView.jsx', 'utf8');
    expect(pdf).toContain('nutrition_program?.targets?.resolved_goal');

    const header = readFileSync(
      'frontend/src/pages/CoachEditor/components/CoachHeaderBar.jsx',
      'utf8'
    );
    expect(header).toContain('resolveGoalLabelFromSources');

    const profile = readFileSync(
      'frontend/src/pages/ClientInteractiveApp/components/PlanProfileTab.jsx',
      'utf8'
    );
    expect(profile).toContain('هدف الخطة');
  });
});

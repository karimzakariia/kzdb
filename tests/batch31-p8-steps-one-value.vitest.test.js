// B31 (P8): one steps value everywhere. The editor showed 8500 (an invented
// fallback), the client board 7500 (the stored plan's prescription), the PDF
// "8000–10000" (a generic NEAT band string) — three numbers for one client.
// The plan's own value is cardio_program.prescription.daily_step_target
// (engine-written; the trial persona's is 8000). Every view reads it through
// the shared resolver, and nothing invents a number.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  resolvePlanStepsTarget,
  mirrorEditedStepsIntoProgram,
} from '../frontend/src/utils/planStepsTarget.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const PRESCRIPTION_8000 = { daily_step_target: 8000 };
const SERVED_8000 = { daily_steps_target: 8000 };
const FLAT_8500 = { neat_target_steps: 8500 };
const BAND = { range_display: '8,000 - 10,000 خطوة/اليوم' };

describe('resolvePlanStepsTarget — one number, the plan\'s own', () => {
  it('trial persona: served + prescription agree on 8000', () => {
    expect(resolvePlanStepsTarget({ served: SERVED_8000, prescription: PRESCRIPTION_8000 })).toBe(8000);
  });

  it('editor shape: prescription wins over the stale flat 8500', () => {
    // What update-custom stores after the coach opens and saves a plan:
    // the v2 prescription plus the editor's flat cardio (the old editor
    // fallback baked 8500 into stored plans). The editor must show the
    // plan's own 8000, never the stale flat 8500.
    expect(resolvePlanStepsTarget({ prescription: PRESCRIPTION_8000, flat: FLAT_8500 })).toBe(8000);
  });

  it('PDF shape: the number wins over the NEAT band string', () => {
    // The old PDF chain read neat_target.range_display FIRST, so the PDF
    // showed the generic desk-worker band "8,000 - 10,000" instead of the
    // client's own target. A band string is a recommendation, never the target.
    expect(resolvePlanStepsTarget({ served: { ...SERVED_8000, neat_target: BAND }, prescription: PRESCRIPTION_8000 })).toBe(8000);
  });

  it('board shape: served number first, then the prescription', () => {
    expect(resolvePlanStepsTarget({ served: SERVED_8000, prescription: PRESCRIPTION_8000 })).toBe(8000);
    expect(resolvePlanStepsTarget({ served: {}, prescription: PRESCRIPTION_8000 })).toBe(8000);
  });

  it('a band string alone is never the target', () => {
    expect(resolvePlanStepsTarget({ served: { neat_target: BAND } })).toBeNull();
    expect(resolvePlanStepsTarget({ served: { neat_target: BAND }, prescription: {}, flat: {} })).toBeNull();
  });

  it('legacy flat fields still work for pre-fix stored plans', () => {
    expect(resolvePlanStepsTarget({ flat: { neat_target_steps: 9000 } })).toBe(9000);
    expect(resolvePlanStepsTarget({ flat: { daily_steps: 7000 } })).toBe(7000);
    expect(resolvePlanStepsTarget({ flat: { target_daily_steps: 6500 } })).toBe(6500);
    expect(resolvePlanStepsTarget({ flat: { daily_step_target: 6000 } })).toBe(6000);
  });

  it('no number anywhere stays null — nothing is invented', () => {
    expect(resolvePlanStepsTarget({})).toBeNull();
    expect(resolvePlanStepsTarget({ served: {}, prescription: {}, flat: {} })).toBeNull();
    expect(resolvePlanStepsTarget({ prescription: { daily_step_target: 0 } })).toBeNull();
    expect(resolvePlanStepsTarget({ prescription: { daily_step_target: -100 } })).toBeNull();
    expect(resolvePlanStepsTarget({ prescription: { daily_step_target: NaN } })).toBeNull();
  });

  it('a numeric string still resolves (stored JSON sometimes strings numbers)', () => {
    expect(resolvePlanStepsTarget({ prescription: { daily_step_target: '8000' } })).toBe(8000);
  });
});

describe('mirrorEditedStepsIntoProgram — the editor stepper writes the canonical field', () => {
  it('a coach edit lands in prescription.daily_step_target', () => {
    const program = {
      cardio: { neat_target_steps: 9000 },
      cardio_program: { prescription: { daily_step_target: 8000 } },
    };
    const out = mirrorEditedStepsIntoProgram(program);
    expect(out.cardio_program.prescription.daily_step_target).toBe(9000);
    expect(out.cardio.neat_target_steps).toBe(9000);
    // The input is never mutated.
    expect(program.cardio_program.prescription.daily_step_target).toBe(8000);
  });

  it('no edit leaves the program untouched (same object back)', () => {
    const program = {
      cardio: { neat_target_steps: 8000 },
      cardio_program: { prescription: { daily_step_target: 8000 } },
    };
    expect(mirrorEditedStepsIntoProgram(program)).toBe(program);
  });

  it('no flat steps leaves the program untouched', () => {
    const program = { cardio: {}, cardio_program: { prescription: { daily_step_target: 8000 } } };
    expect(mirrorEditedStepsIntoProgram(program)).toBe(program);
    expect(mirrorEditedStepsIntoProgram(null)).toBeNull();
  });

  it('a plan with no prescription yet gains one from the coach edit', () => {
    const out = mirrorEditedStepsIntoProgram({ cardio: { neat_target_steps: 9000 }, cardio_program: {} });
    expect(out.cardio_program.prescription.daily_step_target).toBe(9000);
  });
});

describe('wiring — the three views use the shared resolver', () => {
  it('editor hook: no invented 8500 fallback; uses resolvePlanStepsTarget', () => {
    const src = read('frontend/src/pages/CoachEditor/hooks/useCoachEditorData.js');
    expect(src).not.toContain('|| 8500');
    expect(src).toContain('resolvePlanStepsTarget');
    // The save builds program_data through savePayload, which mirrors the edited steps.
    expect(src).toContain('programDataForSave(program, coachNotes)');
    expect(read('frontend/src/pages/CoachEditor/utils/savePayload.js')).toContain('mirrorEditedStepsIntoProgram(program)');
  });

  it('board hook: no band string in the steps chain; uses resolvePlanStepsTarget', () => {
    const src = read('frontend/src/pages/ClientInteractiveApp/hooks/useClientInteractiveData.js');
    expect(src).not.toContain('neat_target?.range_display');
    expect(src).toContain('resolvePlanStepsTarget');
  });

  it('PDF view: no band string as the steps value; uses resolvePlanStepsTarget', () => {
    const src = read('frontend/src/pages/ProgramPdfView.jsx');
    expect(src).not.toContain('cardio?.neat_target?.range_display');
    expect(src).toContain('resolvePlanStepsTarget');
  });
});

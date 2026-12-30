// The browser and the server flatten nested `answers` with the same rules.
import { describe, it, expect } from 'vitest';
import { unwrapIntakeAnswers } from '../frontend/src/utils/intakeDraft.js';
import { unwrapAnswers } from '../src/intake-decision-engine/adapters/engine-input.js';

const inner = {
  gender: 'female', weight_kg: '70', religion: 'MUSLIM', cardio: { walkingAbility: 'LIMITED' },
  health_data_consent: { accepted: true, version: 'v', accepted_at: 'd' },
  strict_allergies: ['eggs'], disliked_foods: ['تونة'], allergies_and_dislikes: 'soy, sesame',
  dangerous_symptoms: ['CHEST_PAIN'], current_meds_supplements_list: ['diabetes_meds'], current_meds_supplements: 'insulin',
  medical_conditions: { has_conditions: true, selected: ['diabetes'], other_condition_text: 'ربو', heart: { recent_events: ['heart_attack'] } },
  injuries_map: { has_injuries: true, selected_areas: ['knee'] },
};
const noneOuter = {
  weight_kg: '72', religion: 'OTHER', cardio: { walkingAbility: 'UNKNOWN' },
  health_data_consent: { accepted: false, version: '', accepted_at: '' },
  strict_allergies: ['none'], disliked_foods: [], allergies_and_dislikes: 'NONE',
  dangerous_symptoms: ['NONE'], current_meds_supplements_list: ['none', 'creatine'], current_meds_supplements: 'كرياتين',
  medical_conditions: { has_conditions: false, selected: ['none'], other_condition_text: '', heart: { recent_events: ['none'] } },
  injuries_map: { has_injuries: false, selected_areas: ['none'] },
};
const flatNone = { strict_allergies: ['none'], medical_conditions: { has_conditions: false, selected: ['none'], other_condition_text: 'x' }, injuries_map: { has_injuries: false, selected_areas: ['none', 'knee'] } };

const cases = {
  flat: flatNone,
  wrappedOnce: { answers: flatNone },
  nested: { answers: { ...noneOuter, answers: inner } },
  threeLevels: { answers: { ...noneOuter, answers: { ...noneOuter, answers: inner } } },
  bothNone: { ...flatNone, answers: { strict_allergies: [], medical_conditions: { selected: ['none'] } } },
  differentTexts: { current_meds_supplements: 'a', answers: { current_meds_supplements: 'b' } },
};

describe.each([['browser', unwrapIntakeAnswers], ['server', unwrapAnswers]])('%s unwrap', (_name, unwrap) => {
  it('leaves a flat or once-wrapped intake unchanged', () => {
    expect(unwrap(structuredClone(cases.flat))).toEqual(flatNone);
    expect(unwrap(structuredClone(cases.wrappedOnce))).toEqual(flatNone);
  });

  it.each(['nested', 'threeLevels'])('%s: an outer "none" hides nothing', (name) => {
    const out = unwrap(structuredClone(cases[name]));
    expect(out.strict_allergies).toEqual(['eggs']);
    expect(out.allergies_and_dislikes).toBe('soy, sesame');
    expect(out.disliked_foods).toEqual(['تونة']);
    expect(out.dangerous_symptoms).toEqual(['CHEST_PAIN']);
    expect(out.current_meds_supplements_list).toEqual(['diabetes_meds', 'creatine']);
    expect(out.current_meds_supplements).toBe('كرياتين | insulin');
    expect(out.medical_conditions).toMatchObject({ has_conditions: true, selected: ['diabetes'], other_condition_text: 'ربو', heart: { recent_events: ['heart_attack'] } });
    expect(out.injuries_map).toEqual({ has_injuries: true, selected_areas: ['knee'] });
    // Everything else keeps the outer-wins rule.
    expect(out.weight_kg).toBe('72');
    expect(out.religion).toBe('MUSLIM');
    expect(out.cardio.walkingAbility).toBe('LIMITED');
    expect(out.health_data_consent.accepted).toBe(true);
    expect(out.answers).toBeUndefined();
  });
});

describe('parity', () => {
  it.each(Object.keys(cases))('%s gives the same result on both sides', (name) => {
    expect(unwrapIntakeAnswers(structuredClone(cases[name]))).toEqual(unwrapAnswers(structuredClone(cases[name])));
  });
});

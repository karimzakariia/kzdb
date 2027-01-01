// @vitest-environment jsdom
// The "correct measurements" form keeps what the coach typed when the same check-in is replaced by a new object.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';

import { CorrectMeasurementsModal } from '../frontend/src/components/checkin/CorrectMeasurementsModal.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container, root, calls;

beforeEach(() => {
  calls = [];
  localStorage.clear();
  window.fetch = global.fetch = vi.fn((url, options) => {
    calls.push({ url: String(url), options });
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ success: true }) });
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const checkin = (extra = {}) => ({
  id: 'CHK_41',
  raw_id: 41,
  average_weight_kg: 80,
  waist_circumference_cm: 90,
  analysis_output: JSON.stringify({ hip_circumference_cm: 100 }),
  ...extra,
});
const render = (current, isOpen = true) => act(async () => {
  root.render(React.createElement(CorrectMeasurementsModal, { isOpen, onClose: vi.fn(), onSaved: vi.fn(), checkin: current }));
});

const inputs = () => ({
  weight: container.querySelector('input[placeholder="مثال: 81.8"]'),
  waist: container.querySelector('input[placeholder="مثال: 88"]'),
  hip: container.querySelector('input[placeholder="مثال: 104"]'),
  reason: container.querySelector('input[type="text"]'),
});
const values = () => Object.fromEntries(Object.entries(inputs()).map(([name, el]) => [name, el.value]));
const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
async function type(typed) {
  for (const [name, value] of Object.entries(typed)) {
    await act(async () => {
      const el = inputs()[name];
      setValue.call(el, value);
      el.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
  }
}
const lateTargets = { baseline_macros: { calories: 2000, protein: 150, carbs: 200, fats: 60 } };

describe('correct measurements form', () => {
  it('keeps every typed value when the same check-in arrives as a new object, and sends them', async () => {
    const typed = { weight: '78.5', waist: '85', hip: '97', reason: 'قراءة الميزان' };
    await render(checkin());
    await type(typed);
    await render(checkin(lateTargets));
    expect(values()).toEqual(typed);

    await act(async () => { container.querySelector('form').requestSubmit(); });
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0].options.body)).toEqual({
      average_weight_kg: 78.5,
      waist_circumference_cm: 85,
      hip_circumference_cm: 97,
      correction_reason: 'قراءة الميزان',
    });
  });

  it('lets an untouched field follow a late change of the stored value', async () => {
    await render(checkin());
    await type({ weight: '78.5' });
    await render(checkin({ waist_circumference_cm: 91 }));
    expect(values()).toMatchObject({ weight: '78.5', waist: '91' });
  });

  it('keeps a cleared field empty', async () => {
    await render(checkin());
    await type({ waist: '' });
    await render(checkin(lateTargets));
    expect(values().waist).toBe('');
  });

  it('shows another check-in\'s own values', async () => {
    await render(checkin());
    await type({ weight: '78.5', waist: '85', hip: '97', reason: 'نص' });
    await render(checkin({ id: 'CHK_42', raw_id: 42, average_weight_kg: 70, waist_circumference_cm: 75, analysis_output: { hip_circumference_cm: 95 } }));
    expect(values()).toEqual({ weight: '70', waist: '75', hip: '95', reason: '' });
  });

  it('discards unsaved typing on close and reopen', async () => {
    const same = checkin();
    await render(same);
    await type({ weight: '78.5', waist: '85', hip: '97', reason: 'نص' });
    await render(same, false);
    await render(same);
    expect(values()).toEqual({ weight: '80', waist: '90', hip: '100', reason: '' });
  });
});

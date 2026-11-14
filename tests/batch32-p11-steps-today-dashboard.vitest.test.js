// @vitest-environment jsdom
// B32-P11 (C12/C30 remainder): the client's Today dashboard (/client/today,
// default 'meals' tab) never showed the plan's steps target. The retest
// (Batch 27) saw steps only on the Plan tab — and with a different number
// (7500) than the plan (8500 in the editor, 8000–10000 in the PDF). Batch 31
// P8 fixed the value to ONE number everywhere (the plan's own
// prescription.daily_step_target, 8000 for the trial persona, read through
// resolvePlanStepsTarget as clientStepsTarget) — but the Today landing tab
// still shows no steps at all.
//
// The fix: the Today tab (MealsTab) shows the same clientStepsTarget the
// Plan tab already shows — no second steps value, nothing invented: a null
// target renders "غير محدد", never a made-up number.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';

import MealsTab from '../frontend/src/pages/ClientInteractiveApp/components/MealsTab.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// Trial persona plan: 2533 kcal / 180p / 314c / 62f, steps target 8000.
const TRIAL_MACROS = { cal: 2533, p: 180, c: 314, f: 62 };

describe('B32-P11 C12/C30: the Today dashboard shows the plan steps', () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const renderToday = (dailyStepsTarget) => {
    act(() => {
      root.render(React.createElement(MealsTab, {
        consumedMacros: { p: 0, c: 0, f: 0, cal: 0 },
        targetMacros: TRIAL_MACROS,
        meals: [],
        dailyStepsTarget,
      }));
    });
    return container.textContent;
  };

  it('trial persona: the Today tab shows the plan target 8,000 steps', () => {
    const text = renderToday(8000);
    expect(text).toContain('هدف الخطوات اليومي');
    expect(text).toContain('8,000');
    expect(text).toContain('خطوة');
  });

  it('no target known: no number is invented', () => {
    const text = renderToday(null);
    expect(text).toContain('غير محدد');
    expect(text).not.toContain('8,000');
    expect(text).not.toContain('8500');
    expect(text).not.toContain('7500');
  });
});

describe('B32-P11 C12/C30: wiring — the Today tab reads the single steps truth', () => {
  it('the app passes clientStepsTarget into the Today tab', () => {
    const src = read('frontend/src/pages/ClientInteractiveApp.jsx');
    expect(src).toContain('dailyStepsTarget={clientStepsTarget}');
    // The Today tab is the MealsTab render in the same file.
    const mealsTabAt = src.indexOf('<MealsTab');
    const stepsPropAt = src.indexOf('dailyStepsTarget={clientStepsTarget}');
    expect(mealsTabAt).toBeGreaterThan(-1);
    expect(stepsPropAt).toBeGreaterThan(mealsTabAt);
  });

  it('the Today tab renders the prop, never its own second steps value', () => {
    const src = read('frontend/src/pages/ClientInteractiveApp/components/MealsTab.jsx');
    expect(src).toContain('dailyStepsTarget');
    expect(src).not.toContain('|| 8500');
    expect(src).not.toContain('|| 7500');
    expect(src).not.toContain('neat_target');
    expect(src).not.toContain('cardioPrescription');
    expect(src).not.toContain('daily_step_target');
  });
});

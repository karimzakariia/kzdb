// @vitest-environment jsdom
// Step 4, group G: no change figure from a single check-in, and rounded "eaten today" numbers.
import { describe, it, expect, afterEach } from 'vitest';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import InteractivePhotoComparisonStudio from '../frontend/src/components/checkin/InteractivePhotoComparisonStudio.jsx';
import MealsTab from '../frontend/src/pages/ClientInteractiveApp/components/MealsTab.jsx';
import { resolveMilestoneMetrics } from '../frontend/src/utils/milestoneMetrics.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container; let root;
async function render(element) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(element); });
  return container.textContent;
}
afterEach(() => {
  if (root) act(() => root.unmount());
  container?.remove();
  root = null;
});

const week1 = { week: 1, weight: 80, waist: 85, photos: {} };
const week2 = { week: 2, weight: 79, waist: 84, photos: {} };
const NO_EARLIER = 'لا توجد متابعة سابقة للمقارنة';

describe('one check-in is not compared with itself', () => {
  it('photo studio says there is no earlier check-in and shows no 0 change', async () => {
    const text = await render(React.createElement(InteractivePhotoComparisonStudio, { history: [week1] }));
    expect(text).toContain(NO_EARLIER);
    expect(text).not.toMatch(/فارق الوزن:\s*0/);
    expect(text).not.toMatch(/تغير الخصر:\s*0/);
  });

  it('photo studio still compares two different weeks', async () => {
    const text = await render(React.createElement(InteractivePhotoComparisonStudio, { history: [week1, week2] }));
    expect(text).not.toContain(NO_EARLIER);
    expect(text).toContain('-1 كجم');
  });

  it('milestone card needs a starting reading besides today', () => {
    expect(resolveMilestoneMetrics({ history: [week1] }).canRender).toBe(false);
    expect(resolveMilestoneMetrics({ history: [week1, week2] }).weightDropKg).toBe(1);
  });
});

describe('eaten today', () => {
  it('rounds summed grams to one decimal', async () => {
    const text = await render(React.createElement(MealsTab, {
      meals: [],
      consumedMacros: { p: 52.300000000000004, c: 10, f: 0.1 + 0.2, cal: 400 },
      targetMacros: { p: 150, c: 200, f: 60, cal: 2000 },
    }));
    expect(text).toContain('بروتين 52.3 من 150');
    expect(text).toContain('دهون 0.3 من 60');
  });
});

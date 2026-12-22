// @vitest-environment jsdom
// B37-2: the client meals tab shows the plan's eating window as clear
// guidance. The window arrives from the plan response
// (client_view.eating_window); a plan with no window shows none.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';

import MealsTab from '../frontend/src/pages/ClientInteractiveApp/components/MealsTab.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('B37-2: eating window guidance in the client meals tab', () => {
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

  const render = (eatingWindow) => {
    act(() => {
      root.render(React.createElement(MealsTab, {
        consumedMacros: { p: 0, c: 0, f: 0, cal: 0 },
        targetMacros: { cal: 2100, p: 180, c: 200, f: 62 },
        meals: [],
        eatingWindow,
      }));
    });
    return container.textContent;
  };

  it('shows the window schedule and labels it timing info', () => {
    const text = render({
      protocol: '16_8',
      eating_window_hours: 8,
      eating_window_schedule_ar: 'نافذة تناول الطعام: 12:00 ظهراً إلى 8:00 مساءً (الصيام من 8 مساءً إلى 12 ظهر اليوم التالي)',
    });
    expect(text).toContain('نافذة الأكل');
    expect(text).toContain('16/8');
    expect(text).toContain('12:00 ظهراً إلى 8:00 مساءً');
    expect(text).toContain('معلومة توقيت');
  });

  it('a plan with no window shows no window', () => {
    const text = render(null);
    expect(text).not.toContain('نافذة الأكل');
  });
});

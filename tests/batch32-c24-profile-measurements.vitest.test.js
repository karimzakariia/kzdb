// @vitest-environment jsdom
// B32-P12 (C24): waist / hips / neck are empty in the profile. The Batch 27
// retest marked C24 "seems fixed" because waist 98 / hips 104 / neck 42
// showed in the PDF and the plan header — but it also noted the profile
// page itself was never read. It is still open there:
//
// - The backend already serves all three (C38, batch 25): for a fresh
//   client with no approved check-in, getActiveProgramByUserId returns
//   waist 100 / hips 104 / neck 42 from the intake circumferences
//   (test/batch25-c38-approved-checkin-measurements.test.js, third test).
// - The profile tab (PlanProfileTab) never reads hips or neck anywhere —
//   no cells, no props, no reads — and waist only shows when the program's
//   client block or client_profile carries it, which a freshly generated
//   plan does not (the engine never stores circumferences in
//   client_profile; only an approved check-in writes waist into it).
//   So a fresh trial client sees no waist either, even though the intake
//   carries 100 cm.
//
// The fix: carry the served measurements into clientData in the app hook
// (they come from data.user, the backend's own resolved chain) and render
// all three cells in the profile measurements grid. A missing measurement
// stays hidden, never a guessed number.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { MemoryRouter } from '../frontend/node_modules/react-router-dom/dist/index.js';
import PlanProfileTab from '../frontend/src/pages/ClientInteractiveApp/components/PlanProfileTab.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// Trial persona, intake circumferences: neck 42 / waist 100 / hips 104
// (same fixture as the C38 backend test).
const TRIAL_CLIENT = {
  name: 'عميل تجريبي',
  code: '1002',
  package: 'MAX',
  sleep_schedule: { bedtime_hour: '23:00' },
  waist_cm: 100,
  hips_cm: 104,
  neck_cm: 42,
};

// A freshly generated program: client_profile carries weight/height/age
// but NO circumferences (the engine never stores them), and there is no
// client block at all until an editor save or a check-in approval writes one.
const FRESH_PROGRAM = {
  client_profile: { age: 28, weight_kg: 92, height_cm: 178 },
  nutrition_program: { targets: {} },
};

let container = null;
let root = null;

function renderTab(clientData, program, extraProps = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      React.createElement(MemoryRouter, null,
        React.createElement(PlanProfileTab, {
          clientData,
          program,
          setEmergencyModalOpen: () => {},
          setPdfModalOpen: () => {},
          checkins: [],
          ...extraProps,
        })),
    );
  });
  return container.textContent;
}

beforeEach(() => {
  container = null;
  root = null;
});

afterEach(() => {
  if (root) act(() => root.unmount());
  if (container) container.remove();
});

describe('B32-P12 C24: waist / hips / neck in the client profile', () => {
  it('shows the intake waist, hips and neck for the trial persona', () => {
    const text = renderTab(TRIAL_CLIENT, FRESH_PROGRAM);
    expect(text).toContain('محيط الخصر');
    expect(text).toContain('100 سم');
    expect(text).toContain('محيط الأرداف');
    expect(text).toContain('104 سم');
    expect(text).toContain('محيط الرقبة');
    expect(text).toContain('42 سم');
  });

  it('keeps showing the approved-check-in waist from the program profile', () => {
    // 1001's approved check-in wrote waist 98 into client_profile; that
    // path must keep working when clientData carries no measurements.
    const program = {
      client_profile: { age: 28, weight_kg: 91, height_cm: 178, waist_cm: 98 },
      nutrition_program: { targets: {} },
    };
    const text = renderTab({ name: 'عميل تجريبي', code: '1001', package: 'MAX' }, program);
    expect(text).toContain('محيط الخصر');
    expect(text).toContain('98 سم');
  });

  it('hides a missing measurement instead of guessing one', () => {
    const text = renderTab(
      { name: 'عميل تجريبي', code: '1002', package: 'MAX' },
      { client_profile: { age: 28, weight_kg: 92, height_cm: 178 }, nutrition_program: { targets: {} } },
    );
    expect(text).not.toContain('محيط الخصر');
    expect(text).not.toContain('محيط الأرداف');
    expect(text).not.toContain('محيط الرقبة');
  });

  it('the app hook carries the served measurements into clientData', () => {
    // The tab reads clientData for the measurements; the hook is the only
    // place that can fill it from the served user object (data.user).
    const src = read('frontend/src/pages/ClientInteractiveApp/hooks/useClientInteractiveData.js');
    expect(src).toContain('waist_cm: data.user.waist_cm');
    expect(src).toContain('hips_cm: data.user.hips_cm');
    expect(src).toContain('neck_cm: data.user.neck_cm');
  });
});

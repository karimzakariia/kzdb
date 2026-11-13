// @vitest-environment jsdom
// B30 (P5 / C34): typing "90" in the adherence field first showed 100.
// Root cause: SliderNumberInput committed on EVERY keystroke with the
// step-5 snap, so "9" snapped to 10 and the next "0" made "100" — the
// client could never type 90 (or 85, or 95). The field now keeps its own
// text while typing (exactly what is typed, never rewritten mid-word)
// and commits on blur / Enter: empty commits null ("not chosen"),
// otherwise clamp + snap to step. Committed-value semantics unchanged.
// Same area, second defect (found by the Batch 29 P1 builder): the coach
// timeline's adherence cell rendered `{nutrition_adherence_percent || 100}%`
// — a null adherence (client chose nothing) showed as 100%, and so did a
// real 0%. Null now shows as "—" (timeline) / "غير محدد" (notification);
// 0 now shows as 0%.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { SliderNumberInput } from '../frontend/src/pages/WeeklyCheckinForm.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const roots = [];
afterEach(() => {
  while (roots.length) {
    const { root, container } = roots.pop();
    act(() => root.unmount());
    container.remove();
  }
});

function renderInput(props = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const commits = [];
  act(() => {
    root.render(
      React.createElement(SliderNumberInput, {
        value: null,
        min: 0,
        max: 100,
        step: 5,
        unit: '%',
        onCommit: (v) => commits.push(v),
        ariaLabel: 'اكتب نسبة الالتزام',
        ...props,
      })
    );
  });
  roots.push({ root, container });
  return { container, root, commits, input: container.querySelector('input') };
}

function typeValue(input, next) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  act(() => {
    setter.call(input, next);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
}

function blurInput(input) {
  act(() => {
    input.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true }));
  });
}

describe('B30 C34: typing 90 in the adherence field shows 90', () => {
  it('typing "9" then "0" shows "90" while typing and commits 90 on blur', () => {
    const { commits, input } = renderInput();
    typeValue(input, '9');
    expect(input.value).toBe('9');
    expect(commits).toEqual([]);
    typeValue(input, '90');
    expect(input.value).toBe('90');
    expect(commits).toEqual([]);
    blurInput(input);
    expect(commits).toEqual([90]);
    expect(input.value).toBe('90');
  });

  it('clearing the field commits null, never 0', () => {
    const { commits, input } = renderInput({ value: 90 });
    expect(input.value).toBe('90');
    typeValue(input, '');
    expect(input.value).toBe('');
    expect(commits).toEqual([]);
    blurInput(input);
    expect(commits).toEqual([null]);
  });

  it('snap and clamp apply at commit, not while typing', () => {
    const { commits, input } = renderInput();
    typeValue(input, '93');
    expect(input.value).toBe('93');
    expect(commits).toEqual([]);
    blurInput(input);
    expect(commits).toEqual([95]);
    typeValue(input, '150');
    expect(input.value).toBe('150');
    blurInput(input);
    expect(commits).toEqual([95, 100]);
  });

  it('an external value change (slider drag) syncs the text', () => {
    const { container, root, input } = renderInput({ value: 80 });
    expect(input.value).toBe('80');
    act(() => {
      root.render(
        React.createElement(SliderNumberInput, {
          value: 85,
          min: 0,
          max: 100,
          step: 5,
          unit: '%',
          onCommit: () => {},
          ariaLabel: 'اكتب نسبة الالتزام',
        })
      );
    });
    expect(container.querySelector('input').value).toBe('85');
  });

  it('Enter commits the typed value', () => {
    const { commits, input } = renderInput();
    typeValue(input, '90');
    act(() => {
      // jsdom blur() is a no-op unless the element is focused first.
      input.focus();
      input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(commits).toEqual([90]);
  });
});

describe('B30 C34: a null adherence never displays as 100%', () => {
  it('the coach timeline shows "—" for null and 0% for a real zero', () => {
    const src = read('frontend/src/pages/ClientTimelineProfile.jsx');
    expect(src).not.toContain('nutrition_adherence_percent || 100');
    expect(src).toContain("item.nutrition_adherence_percent == null ? '—' : `${item.nutrition_adherence_percent}%`");
  });

  it('the check-in notification shows "غير محدد" for null', () => {
    const src = read('frontend/src/components/NotificationsDropdown.jsx');
    expect(src).not.toContain('nutrition_adherence_percent || 100');
    expect(src).toContain("chk.nutrition_adherence_percent == null ? 'غير محدد'");
  });
});

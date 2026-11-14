// @vitest-environment jsdom
// B31 (C41): the coach's client-app preview is a static mock page with
// fixed demo data ("أحمد محمد / 8421 / Elite / 2450 سعرة / 82.5 كجم") —
// client 1002 is nowhere in it (Batch 27 retest: searching for 1002,
// عميل تجريبي, 2533, 92 returned zero results).
//
// The fix: frontend/public/c41-real-preview.js loads the real client's
// program from GET /api/v1/program/mobile/:code when ?code= is present
// and replaces the demo identity / targets / weight / goal / package /
// subscription dates with the real client's values. Without a code the
// page stays the design mock; a failed load with a code shows an explicit
// banner so the coach never mistakes demo data for the real client.
//
// This harness mounts the REAL preview markup (the #device-shell subtree
// of the shipped file) in jsdom, stubs fetch to the real server shape for
// client 1002, evaluates the loader, and proves the demo values are gone.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PREVIEW_PATH = path.join(ROOT, 'frontend/public/mobile_app_preview.html');
const LOADER_PATH = path.join(ROOT, 'frontend/public/c41-real-preview.js');

// Canned GET /api/v1/program/mobile/1002 shape (real 1002 values from the
// Batch 27 retest: name عميل تجريبي, MAX, intake 92 kg / 100 cm, latest
// approved check-in 91.0 kg / 98 cm, targets 2533 / 180 / 314 / 62,
// subscription 2026-11-10 → 2027-03-10).
const PROGRAM_1002 = {
  has_program: true,
  program_id: 99,
  user: {
    id: 3,
    client_code: '1002',
    full_name: 'عميل تجريبي',
    phone_number: '01099001190',
    email: 'client1002@example.com',
    subscription_package: 'MAX',
    plan_approval_status: 'PUBLISHED',
    weight_kg: 91,
    waist_cm: 98,
    subscription_start_date: '2026-11-10T00:00:00.000Z',
    subscription_end_date: '2027-03-10T00:00:00.000Z',
  },
  master_program: {
    client_profile: { age: 28, height_cm: 178, weight_kg: 92, waist_cm: 100 },
    nutrition_program: {
      targets: {
        target_calories_kcal: 2533,
        protein_g: 180,
        carbohydrate_g: 314,
        fat_g: 62,
        resolved_goal: 'BODY_RECOMPOSITION',
      },
    },
  },
  client_view: {
    target_macros: { calories: 2533, protein_g: 180, carbs_g: 314, fat_g: 62 },
  },
};

function mountRealShell() {
  const html = fs.readFileSync(PREVIEW_PATH, 'utf8');
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const shell = tpl.content.querySelector('#device-shell');
  expect(shell, 'preview page must contain #device-shell').not.toBeNull();
  document.body.innerHTML = '';
  document.body.appendChild(shell);
  return shell;
}

function evalLoader() {
  const src = fs.readFileSync(LOADER_PATH, 'utf8');
  (0, eval)(src); // eslint-disable-line no-eval
}

function setUrl(query) {
  window.history.pushState({}, '', '/mobile_app_preview.html' + query);
}

async function runLoader() {
  document.dispatchEvent(new window.Event('DOMContentLoaded'));
  await vi.waitFor(() => {
    expect(window.__c41RealDataApplied === true || document.getElementById('c41-real-preview-warning')?.style.display !== 'none').toBe(true);
  }, { timeout: 2000 });
}

function shellText() {
  return document.getElementById('device-shell').textContent;
}

describe('B31-C41 real client preview', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    window.localStorage.setItem('token', 'coach-test-token');
    delete window.__c41RealData;
    delete window.__c41RealDataApplied;
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  it('the loader is wired into the preview page', () => {
    expect(fs.existsSync(LOADER_PATH), 'c41-real-preview.js must exist').toBe(true);
    const html = fs.readFileSync(PREVIEW_PATH, 'utf8');
    expect(html).toContain('c41-real-preview.js');
    expect(html).toContain('c41-real-preview-warning');
  });

  it('?code=1002 replaces every flagged demo value with the real client', async () => {
    mountRealShell();
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => PROGRAM_1002 }));
    vi.stubGlobal('fetch', fetchMock);
    setUrl('?code=1002');
    evalLoader();
    await runLoader();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain('/api/v1/program/mobile/1002');
    expect(fetchMock.mock.calls[0][1]?.headers?.Authorization).toBe('Bearer coach-test-token');

    const text = shellText();
    // Real client is present (the Batch 27 retest search terms).
    expect(text).toContain('عميل تجريبي');
    expect(text).toContain('1002');
    expect(text).toContain('2,533');
    expect(text).toContain('91.0');
    expect(text).toContain('92.0');
    expect(text).toContain('نزول دهون مع شد وبناء عضل');
    expect(text).toContain('MAX');
    // Every flagged demo value is gone from the phone UI.
    expect(text).not.toContain('أحمد محمد');
    expect(text).not.toContain('8421');
    expect(text).not.toContain('2,450');
    expect(text).not.toContain('82.5');
    expect(text).not.toContain('Elite');
    expect(text).not.toContain('ahmed.mohamed@example.com');
    expect(text).not.toContain('نزول دهون وبناء عضل');
    expect(text).not.toContain('86.0');
    expect(text).not.toContain('83.8');
    expect(text).not.toContain('83.0');
    // No failure banner on success.
    expect(document.getElementById('c41-real-preview-warning').style.display).toBe('none');

    // Spot checks on the key displays.
    expect(document.getElementById('chk-weight-display').textContent).toBe('91.0');
    expect(document.getElementById('prog-trend-current').textContent).toContain('91.0');
    expect(document.getElementById('prog-trend-start').textContent).toContain('92.0');
    expect(document.getElementById('prog-weight-sub').textContent).toContain('92.0');
    expect(document.getElementById('prog-weight-sub').textContent).toContain('91.0');
    expect(document.getElementById('prog-weight-loss').textContent).toBe('-1.0');
  });

  it('without ?code= the page stays the design mock and never fetches', async () => {
    mountRealShell();
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => PROGRAM_1002 }));
    vi.stubGlobal('fetch', fetchMock);
    setUrl('?phone=1');
    evalLoader();
    document.dispatchEvent(new window.Event('DOMContentLoaded'));
    await new Promise((r) => setTimeout(r, 50));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(shellText()).toContain('أحمد محمد');
    expect(shellText()).toContain('8421');
    expect(document.getElementById('c41-real-preview-warning').style.display).toBe('none');
  });

  it('a failed load with ?code= shows the demo-data banner and keeps the mock', async () => {
    mountRealShell();
    const fetchMock = vi.fn(async () => ({ ok: false, status: 404, json: async () => ({ error: 'not found' }) }));
    vi.stubGlobal('fetch', fetchMock);
    setUrl('?code=9999');
    evalLoader();
    await runLoader();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(document.getElementById('c41-real-preview-warning').style.display).not.toBe('none');
    expect(document.getElementById('c41-real-preview-warning').textContent).toContain('تجريبية');
    // Demo data stays (fail-soft), but the coach is warned it is demo.
    expect(shellText()).toContain('أحمد محمد');
    expect(shellText()).not.toContain('عميل تجريبي');
  });
});

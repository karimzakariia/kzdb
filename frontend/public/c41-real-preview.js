/**
 * C41 (Batch 31): the coach's client-app preview (mobile_app_preview.html)
 * is a static design mock with fixed demo data ("أحمد محمد / 8421 / Elite /
 * 2450 سعرة / 82.5 كجم"). When the preview is opened with ?code=<client>,
 * load the real client's program from GET /api/v1/program/mobile/:code
 * (coach token from localStorage, same origin) and replace the demo
 * identity / targets / weight / goal / package / subscription dates with
 * the real client's values. Without a code the page stays the design
 * mock; when a code was requested but the real data could not be loaded,
 * a banner says so explicitly — the coach must never mistake demo data
 * for the real client.
 *
 * What stays a design mock on purpose: the individual meal items, the
 * workout sessions and the supplement list are illustrative UI content —
 * only the client's identity, targets, weight, goal, package and
 * subscription dates come from the real program. The weight-trend
 * sparkline shape is a static illustration (no numbers on it); the
 * numbers around it are real.
 */
(function () {
  'use strict';

  var DEMO_NAME = 'أحمد محمد';
  var DEMO_CODE = '8421';
  var DEMO_EMAIL = 'ahmed.mohamed@example.com';
  var DEMO_CALORIES = '2,450';
  var DEMO_PACKAGE = 'Elite';
  var DEMO_MONOGRAM = 'أ.م';

  // Same mapping as frontend/src/utils/goalLabel.js (Batch 29 P3).
  var GOAL_LABELS = {
    FAT_LOSS: 'نزول دهون ووزن',
    BODY_RECOMPOSITION: 'نزول دهون مع شد وبناء عضل',
    MUSCLE_GAIN: 'زيادة عضل ووزن',
    HYPERTROPHY: 'زيادة الكتلة العضلية والقوة البدنية',
    COACH_DECIDES: 'الهدف اللي حدده الكوتش ليك'
  };
  var PACKAGE_LABELS = { ELITE: 'Elite', MAX: 'MAX' };
  var AR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

  function resolveGoalLabel(goal) {
    if (goal === null || goal === undefined) return null;
    var str = String(goal).trim();
    if (!str) return null;
    var upper = str.toUpperCase();
    if (upper === 'BODY_RECOMPOSITION' || upper === 'RECOMPOSITION' || upper.indexOf('RECOMP') !== -1) return GOAL_LABELS.BODY_RECOMPOSITION;
    if (upper === 'FAT_LOSS' || upper === 'FATLOSS') return GOAL_LABELS.FAT_LOSS;
    if (upper === 'MUSCLE_GAIN' || upper === 'MUSCLEGAIN') return GOAL_LABELS.MUSCLE_GAIN;
    if (upper === 'HYPERTROPHY') return GOAL_LABELS.HYPERTROPHY;
    if (upper === 'COACH_DECIDES') return GOAL_LABELS.COACH_DECIDES;
    if (str.indexOf('شد وبناء عضل') !== -1) return GOAL_LABELS.BODY_RECOMPOSITION;
    if (str.indexOf('إعادة تشكيل') !== -1) return GOAL_LABELS.BODY_RECOMPOSITION;
    if (str.indexOf('زيادة الكتلة العضلية') !== -1) return GOAL_LABELS.HYPERTROPHY;
    if (str.indexOf('بناء عضلي') !== -1) return GOAL_LABELS.MUSCLE_GAIN;
    if (str.indexOf('نزول دهون ووزن') !== -1) return GOAL_LABELS.FAT_LOSS;
    if (str.indexOf('زيادة عضل ووزن') !== -1) return GOAL_LABELS.MUSCLE_GAIN;
    return null;
  }

  function apiBase() {
    try {
      var port = window.location.port;
      if (port === '5173' || port === '5174' || port === '3001') {
        return 'http://' + window.location.hostname + ':3000';
      }
    } catch (_) { /* ignore — same-origin default */ }
    return '';
  }

  function coachToken() {
    try {
      return window.localStorage.getItem('token') || window.localStorage.getItem('kz_client_token') || '';
    } catch (_) { return ''; }
  }

  function num(v) {
    var n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function fmtInt(n) { return Math.round(n).toLocaleString('en-US'); }
  function fmt1(n) { return (Math.round(n * 10) / 10).toFixed(1); }

  function fmtSignedLoss(loss) {
    if (loss === 0) return '0.0';
    return (loss > 0 ? '-' : '+') + fmt1(Math.abs(loss));
  }

  function fmtDate(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return null;
    return d.getDate() + ' ' + AR_MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  }

  function shell() { return document.getElementById('device-shell'); }

  function replaceShellText(from, to) {
    var root = shell();
    if (!root || !from || from === to) return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var nodes = [];
    var node;
    while ((node = walker.nextNode())) nodes.push(node);
    nodes.forEach(function (n) {
      var parent = n.parentNode;
      if (!parent || parent.nodeName === 'SCRIPT' || parent.nodeName === 'STYLE') return;
      if (n.nodeValue && n.nodeValue.indexOf(from) !== -1) {
        n.nodeValue = n.nodeValue.split(from).join(to);
      }
    });
  }

  function replaceShellHref(from, to) {
    // WhatsApp links carry the demo name/code with spaces as %20.
    var root = shell();
    if (!root || !from) return;
    var encodedFrom = from.split(' ').join('%20');
    var encodedTo = to.split(' ').join('%20');
    root.querySelectorAll('a[href]').forEach(function (a) {
      var href = a.getAttribute('href') || '';
      if (href.indexOf(encodedFrom) !== -1) {
        a.setAttribute('href', href.split(encodedFrom).join(encodedTo));
      } else if (href.indexOf(from) !== -1) {
        a.setAttribute('href', href.split(from).join(to));
      }
    });
  }

  function setText(id, text) {
    var el = document.getElementById(id);
    if (el && text !== null && text !== undefined) el.textContent = text;
  }

  function setMacroColumn(label, grams, pct) {
    var root = shell();
    if (!root || grams === null || grams === undefined) return;
    var spans = root.querySelectorAll('span');
    for (var i = 0; i < spans.length; i++) {
      if (spans[i].textContent.trim() !== label) continue;
      var col = spans[i].closest('div.space-y-1');
      if (!col) continue;
      var cells = col.querySelectorAll('span');
      for (var j = 0; j < cells.length; j++) {
        var n = cells[j];
        var next = n.nextElementSibling;
        if (next && next.textContent.trim() === 'g' && /^\d+(\.\d+)?$/.test(n.textContent.trim())) {
          n.textContent = String(Math.round(grams));
        }
        if (pct !== null && /^\d+%$/.test(n.textContent.trim())) {
          n.textContent = pct + '%';
        }
      }
    }
  }

  function setMacroRow(label, grams, pct) {
    var root = shell();
    if (!root || grams === null || grams === undefined) return;
    var spans = root.querySelectorAll('span');
    for (var i = 0; i < spans.length; i++) {
      if (spans[i].textContent.trim() !== label) continue;
      var row = spans[i].closest('div.flex.items-center.justify-between');
      if (!row) continue;
      var cells = row.querySelectorAll('span');
      for (var j = 0; j < cells.length; j++) {
        var n = cells[j];
        var next = n.nextElementSibling;
        if (next && next.textContent.trim() === 'جم' && /^\d+(\.\d+)?$/.test(n.textContent.trim())) {
          n.textContent = String(Math.round(grams));
        }
        if (pct !== null && /^\d+% من السعرات$/.test(n.textContent.trim())) {
          n.textContent = pct + '% من السعرات';
        }
      }
    }
  }

  function readTargets(data) {
    var vm = (data && data.client_view && data.client_view.target_macros) || {};
    var mp = (data && data.master_program && data.master_program.nutrition_program) || {};
    var mt = mp.macro_targets || {};
    var t = mp.targets || {};
    function pick() {
      for (var i = 0; i < arguments.length; i++) {
        var v = num(arguments[i]);
        if (v !== null) return v;
      }
      return null;
    }
    return {
      calories: pick(vm.calories, mt.calories_kcal, t.target_calories_kcal, t.calories_kcal, t.calories),
      protein: pick(vm.protein_g, mt.protein_g, mt.total_protein_g, t.protein_g, t.protein),
      carbs: pick(vm.carbs_g, mt.carbohydrate_g, mt.carb_g, t.carbohydrate_g, t.carb_g, t.carbs),
      fat: pick(vm.fat_g, mt.fat_g, mt.total_fat_g, t.fat_g, t.fats)
    };
  }

  function readGoal(data) {
    var mp = (data && data.master_program && data.master_program.nutrition_program) || {};
    var t = mp.targets || {};
    return resolveGoalLabel(
      t.effective_goal || t.resolved_goal || mp.effective_goal || mp.resolved_goal || mp.primary_goal || t.primary_goal || null
    );
  }

  function normalize(data) {
    if (!data || !data.user) return null;
    var user = data.user;
    var profile = (data.master_program && data.master_program.client_profile) || {};
    var targets = readTargets(data);
    var name = String(user.full_name || '').trim() || null;
    var code = String(user.client_code || '').trim() || null;
    var weight = num(user.weight_kg);
    if (!name || !code || weight === null || targets.calories === null) return null;
    return {
      name: name,
      code: code,
      email: String(user.email || '').trim() || null,
      pkg: PACKAGE_LABELS[String(user.subscription_package || '').toUpperCase()] || String(user.subscription_package || '').trim() || null,
      calories: targets.calories,
      protein: targets.protein,
      carbs: targets.carbs,
      fat: targets.fat,
      goal: readGoal(data),
      weight: weight,
      startWeight: num(profile.weight_kg),
      waist: num(user.waist_cm),
      startWaist: num(profile.waist_cm),
      subStart: user.subscription_start_date || null,
      subEnd: user.subscription_end_date || null
    };
  }

  function pctOf(grams, kcalPerGram, calories) {
    if (grams === null || !calories) return null;
    return Math.round((grams * kcalPerGram / calories) * 100);
  }

  function renderRealHistoryLogs(history) {
    for (var i = 1; i <= 3; i++) {
      var logEl = document.getElementById('history-log-' + i);
      if (!logEl) continue;
      var item = history[i - 1];
      // No real point for this row: clear it (not just hide it) so no
      // stale demo number stays in the DOM.
      if (!item) { logEl.innerHTML = ''; logEl.style.display = 'none'; continue; }
      logEl.style.display = '';
      // No adherence pill here: this payload carries no per-point
      // adherence, and an invented percentage must never be shown.
      logEl.innerHTML =
        '<span class="px-2.5 py-1 bg-[#F2F2F7] rounded-full text-[11px] font-bold text-[#1C1C1E]">' +
          'الوزن: <span class="font-inter" dir="ltr">' + fmt1(item.weightKg) + ' كجم</span>' +
        '</span> ' +
        '<span class="px-2.5 py-1 bg-[#F2F2F7] rounded-full text-[11px] font-bold text-[#1C1C1E]">' +
          'الخصر: <span class="font-inter" dir="ltr">' + fmt1(item.waistCm) + ' سم</span>' +
        '</span>';
    }
  }

  function applyReal(r) {
    if (!r) return;
    window.__c41Real = r;

    // Identity.
    replaceShellText(DEMO_NAME, r.name);
    replaceShellText(DEMO_EMAIL, r.email || '—');
    replaceShellText(DEMO_CODE, r.code);
    replaceShellHref(DEMO_NAME, r.name);
    replaceShellHref(DEMO_CODE, r.code);
    var firstName = r.name.split(/\s+/)[0] || r.name;
    var greeting = document.querySelector('#screen-today h1');
    if (greeting) greeting.textContent = 'صباح الخير، ' + firstName;
    var initials = r.name.split(/\s+/).filter(Boolean).slice(0, 2).map(function (w) { return w.charAt(0); }).join('.');
    if (shell()) {
      shell().querySelectorAll('*').forEach(function (el) {
        if (el.children.length === 0 && el.textContent.trim() === DEMO_MONOGRAM) el.textContent = initials;
      });
    }

    // Package + subscription dates.
    if (r.pkg) replaceShellText(DEMO_PACKAGE, r.pkg);
    if (r.subStart && r.subEnd) {
      var startStr = fmtDate(r.subStart);
      var endStr = fmtDate(r.subEnd);
      if (startStr && endStr) {
        replaceShellText('1 أكتوبر 2026 — 1 يناير 2027', startStr + ' — ' + endStr);
        var months = Math.round((new Date(r.subEnd).getTime() - new Date(r.subStart).getTime()) / (30 * 86400000));
        if (months > 0) replaceShellText('3 شهور', months + ' شهور');
        var daysLeft = Math.max(0, Math.ceil((new Date(r.subEnd).getTime() - Date.now()) / 86400000));
        replaceShellText('متبقي 81 يوم', 'متبقي ' + daysLeft + ' يوم');
      }
    }

    // Targets: calories, macros, goal.
    replaceShellText(DEMO_CALORIES, fmtInt(r.calories));
    setMacroColumn('كارب', r.carbs, pctOf(r.carbs, 4, r.calories));
    setMacroColumn('بروتين', r.protein, pctOf(r.protein, 4, r.calories));
    setMacroColumn('دهون', r.fat, pctOf(r.fat, 9, r.calories));
    setMacroRow('كاربوهيدرات', r.carbs, pctOf(r.carbs, 4, r.calories));
    setMacroRow('بروتين مستهدف', r.protein, pctOf(r.protein, 4, r.calories));
    setMacroRow('دهون صحية', r.fat, pctOf(r.fat, 9, r.calories));
    if (r.goal) {
      replaceShellText('نزول دهون وبناء عضل', r.goal);
      replaceShellText('خسارة دهون + بناء', r.goal);
      replaceShellText('التنشيف والشد', r.goal);
    }

    // Weight + waist: current wins, intake profile is the start point.
    var startWeight = r.startWeight !== null && r.startWeight !== undefined ? r.startWeight : r.weight;
    var startWaist = r.startWaist !== null && r.startWaist !== undefined ? r.startWaist : r.waist;
    var loss = startWeight - r.weight;
    setText('chk-weight-display', fmt1(r.weight));
    setText('prog-trend-current', fmt1(r.weight) + ' كجم (الحالي)');
    setText('prog-trend-start', fmt1(startWeight) + ' كجم (البداية)');
    setText('prog-weight-sub', fmt1(startWeight) + ' → ' + fmt1(r.weight) + ' kg');
    setText('prog-weight-loss', fmtSignedLoss(loss));
    var badge = document.getElementById('prog-trend-badge');
    if (badge) badge.style.display = 'none'; // weekly rate is unknown — never invent one
    if (r.waist !== null && r.waist !== undefined) {
      setText('chk-waist-display', fmt1(r.waist));
      var waistLoss = startWaist !== null && startWaist !== undefined ? startWaist - r.waist : 0;
      setText('prog-waist-loss', fmtSignedLoss(waistLoss));
      if (startWaist !== null && startWaist !== undefined) {
        setText('prog-waist-sub', fmt1(startWaist) + ' → ' + fmt1(r.waist) + ' cm');
      }
    }
    setText('chk-weight-baseline', fmt1(r.weight));
    if (r.waist !== null && r.waist !== undefined) setText('chk-waist-baseline', fmt1(r.waist));

    // Keep the page's own state objects honest too, so later re-renders
    // (unit switches, style switches, check-in steppers) stay real.
    try {
      if (typeof checkinBodyWeight !== 'undefined') checkinBodyWeight = r.weight;
      if (typeof checkinWaistCircumference !== 'undefined' && r.waist !== null && r.waist !== undefined) checkinWaistCircumference = r.waist;
    } catch (_) { /* state vars are const in some builds — DOM already updated */ }
    try {
      if (typeof canonicalState !== 'undefined' && canonicalState && canonicalState.checkin) {
        canonicalState.checkin.weightKg = r.weight;
        canonicalState.checkin.baselineWeightKg = r.weight;
        if (r.waist !== null && r.waist !== undefined) {
          canonicalState.checkin.waistCm = r.waist;
          canonicalState.checkin.baselineWaistCm = r.waist;
        }
      }
      if (typeof canonicalState !== 'undefined' && canonicalState && canonicalState.progress) {
        canonicalState.progress.totalWeightLossKg = -loss;
        if (r.waist !== null && r.waist !== undefined && startWaist !== null && startWaist !== undefined) {
          canonicalState.progress.totalWaistLossCm = -(startWaist - r.waist);
        }
        canonicalState.progress.history = [
          { week: 2, date: 'الحالي', weightKg: r.weight, waistCm: r.waist },
          { week: 1, date: 'البداية', weightKg: startWeight, waistCm: startWaist }
        ];
      }
    } catch (_) { /* DOM already updated */ }
    renderRealHistoryLogs([
      { weightKg: r.weight, waistCm: r.waist },
      { weightKg: startWeight, waistCm: startWaist }
    ]);
  }

  // After the page's own check-in display refresh runs, its hardcoded
  // baselines (83.0 / 84.5) would come back — re-anchor them to the real
  // baseline (the client's current weight/waist).
  function fixCheckinBaselines() {
    var r = window.__c41Real;
    if (!r) return;
    try {
      var metric = (typeof currentCheckinUnit === 'undefined') || currentCheckinUnit === 'metric';
      var baseW = metric ? r.weight : r.weight * 2.2046226218;
      var baseWaist = (r.waist === null || r.waist === undefined) ? null : (metric ? r.waist : r.waist * 0.393701);
      var wBase = document.getElementById('chk-weight-baseline');
      if (wBase) wBase.textContent = fmt1(baseW);
      var waistBase = document.getElementById('chk-waist-baseline');
      if (waistBase && baseWaist !== null) waistBase.textContent = fmt1(baseWaist);
      var curW = (typeof checkinBodyWeight !== 'undefined') ? checkinBodyWeight : r.weight;
      var curWaist = (typeof checkinWaistCircumference !== 'undefined') ? checkinWaistCircumference : r.waist;
      setDeltaBadge('chk-weight-delta-badge', curW - baseW, metric ? 'كجم' : 'lb');
      if (baseWaist !== null && curWaist !== null && curWaist !== undefined) {
        setDeltaBadge('chk-waist-delta-badge', curWaist - baseWaist, metric ? 'سم' : 'in');
      }
    } catch (_) { /* DOM already updated */ }
  }

  function setDeltaBadge(id, diff, unit) {
    var badge = document.getElementById(id);
    if (!badge) return;
    var d = Number(diff.toFixed(1));
    if (d < 0) {
      badge.className = 'apple-badge-green text-[10px] px-1.5 py-0.5 font-bold flex items-center gap-1 shrink-0';
      badge.innerHTML = '<span class="font-inter">' + d + '</span><span>' + unit + '</span>';
    } else if (d > 0) {
      badge.className = 'apple-badge-orange text-[10px] px-1.5 py-0.5 font-bold flex items-center gap-1 shrink-0';
      badge.innerHTML = '<span class="font-inter">+' + d + '</span><span>' + unit + '</span>';
    } else {
      badge.className = 'apple-badge-tint apple-badge-tint-gray text-[10px] px-1.5 py-0.5 font-bold flex items-center gap-1 shrink-0';
      badge.innerHTML = '<span>ثابت</span>';
    }
  }

  function showWarning() {
    var banner = document.getElementById('c41-real-preview-warning');
    if (!banner && shell()) {
      banner = document.createElement('div');
      banner.id = 'c41-real-preview-warning';
      banner.style.cssText = 'background:#FEF3C7;color:#92400E;font-size:12px;font-weight:700;text-align:center;padding:8px 12px;';
      banner.textContent = 'تعذّر تحميل بيانات العميل — المعروض بيانات تجريبية للتصميم فقط';
      shell().prepend(banner);
    }
    if (banner) banner.style.display = '';
  }

  function hideWarning() {
    var banner = document.getElementById('c41-real-preview-warning');
    if (banner) banner.style.display = 'none';
  }

  function loadRealClientPreview(code) {
    var token = coachToken();
    if (!token) { showWarning(); return; }
    fetch(apiBase() + '/api/v1/program/mobile/' + encodeURIComponent(code), {
      headers: { Authorization: 'Bearer ' + token }
    }).then(function (res) {
      if (!res || !res.ok) throw new Error('preview load failed: ' + (res && res.status));
      return res.json();
    }).then(function (data) {
      if (!data || !data.has_program || !data.master_program) throw new Error('no program for preview');
      var r = normalize(data);
      if (!r) throw new Error('preview data incomplete');
      hideWarning();
      applyReal(r);
      window.__c41RealDataApplied = true;
    }).catch(function () {
      showWarning();
    });
  }

  function wrapReRenderers() {
    if (typeof window.renderNutritionCard === 'function' && !window.renderNutritionCard.__c41Wrapped) {
      var origNutrition = window.renderNutritionCard;
      var wrappedNutrition = function () {
        origNutrition.apply(this, arguments);
        if (window.__c41Real) applyReal(window.__c41Real);
      };
      wrappedNutrition.__c41Wrapped = true;
      window.renderNutritionCard = wrappedNutrition;
    }
    if (typeof window.applyUnitPreferencesToUI === 'function' && !window.applyUnitPreferencesToUI.__c41Wrapped) {
      var origUnits = window.applyUnitPreferencesToUI;
      var wrappedUnits = function () {
        origUnits.apply(this, arguments);
        if (window.__c41Real) applyReal(window.__c41Real);
      };
      wrappedUnits.__c41Wrapped = true;
      window.applyUnitPreferencesToUI = wrappedUnits;
    }
    if (typeof window.updateCheckinMeasurementDisplays === 'function' && !window.updateCheckinMeasurementDisplays.__c41Wrapped) {
      var origCheckin = window.updateCheckinMeasurementDisplays;
      var wrappedCheckin = function () {
        origCheckin.apply(this, arguments);
        fixCheckinBaselines();
      };
      wrappedCheckin.__c41Wrapped = true;
      window.updateCheckinMeasurementDisplays = wrappedCheckin;
    }
    if (typeof window.toggleCheckinUnits === 'function' && !window.toggleCheckinUnits.__c41Wrapped) {
      var origToggle = window.toggleCheckinUnits;
      var wrappedToggle = function (unit, skipGlobalSync) {
        origToggle.apply(this, arguments);
        var r = window.__c41Real;
        if (!r) return;
        try {
          var metric = unit === 'metric';
          if (typeof checkinBodyWeight !== 'undefined') checkinBodyWeight = metric ? r.weight : Math.round(r.weight * 2.2046226218 * 10) / 10;
          if (typeof checkinWaistCircumference !== 'undefined' && r.waist !== null && r.waist !== undefined) {
            checkinWaistCircumference = metric ? r.waist : Math.round(r.waist * 0.393701 * 10) / 10;
          }
          if (typeof window.updateCheckinMeasurementDisplays === 'function') window.updateCheckinMeasurementDisplays();
        } catch (_) { /* DOM already updated */ }
      };
      wrappedToggle.__c41Wrapped = true;
      window.toggleCheckinUnits = wrappedToggle;
    }
  }

  function init() {
    var params;
    try {
      params = new URLSearchParams(window.location.search);
    } catch (_) { return; }
    var code = params.get('code') || params.get('client_code');
    if (!code) return;
    loadRealClientPreview(code);
  }

  wrapReRenderers();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

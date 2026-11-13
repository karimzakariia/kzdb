import test from 'node:test';
import assert from 'node:assert/strict';

import {
  getItemPortionMeta,
  formatItemPortionDisplay
} from '../src/execution-engines/kitchen-yield-engine.js';

// Batch 28 Package 3 (Batch 27 re-test, live PDF at /pdf?code=1001):
// the PDF meals table showed "0 جم" in front of most food items, while
// the editor showed the real quantities for the same plan (lunch rice
// 232 g). The generated plan stores the quantity in `portion_g` — the
// engine's canonical field (build-culinary-meals, macroResidualSolver,
// program.controller, the meals-tab adapters all read portion_g first) —
// but getItemPortionMeta only read amount_g / amount / grams / weight_g,
// so every portion_g-only item resolved to amount 0 and the badge read
// "0 جم". The PDF must show the same grams the editor shows.
//
// Item shapes below copy the trial plan's real items (client 1001 lunch:
// basmati rice 232 g, potato wedges 57 g, grilled chicken 132 g).

test('Batch 28 P3: PDF portion badge reads portion_g (the generated plan shape)', async (suite) => {
  await suite.test('1. Rice 232 g portion_g shows 232 g cooked, not 0 g', () => {
    const meta = getItemPortionMeta({
      name_ar: 'أرز بسمتي أبيض أو حبة طويلة مطبوخ',
      food_code: 'BASMATI_RICE_COOKED',
      portion_g: 232,
      unit: 'جم'
    });
    assert.equal(meta.amount, 232);
    assert.equal(meta.cooked_g, 232);
    assert.equal(meta.raw_g, 93);
    assert.ok(meta.badge_text.includes('232 جم مطبوخ'), `badge was: ${meta.badge_text}`);
    assert.ok(!meta.badge_text.startsWith('0 جم'), `badge was: ${meta.badge_text}`);
  });

  await suite.test('2. Grilled chicken 132 g portion_g shows 132 g cooked (176 g raw)', () => {
    const meta = getItemPortionMeta({
      name_ar: 'صدور دجاج متبلة مشوية على الجريل',
      food_code: 'CHICKEN_BREAST',
      portion_g: 132,
      unit: 'جم'
    });
    assert.equal(meta.amount, 132);
    assert.equal(meta.cooked_g, 132);
    assert.equal(meta.raw_g, 176);
    assert.ok(meta.badge_text.includes('132 جم مطبوخ'), `badge was: ${meta.badge_text}`);
    assert.ok(meta.badge_text.includes('176 جم نيئ'), `badge was: ${meta.badge_text}`);
  });

  await suite.test('3. A standard item (boiled egg, no yield rule) shows its portion_g as plain grams', () => {
    const meta = getItemPortionMeta({
      name_ar: 'بيض كامل مسلوق',
      portion_g: 100,
      unit: 'جم'
    });
    assert.equal(meta.amount, 100);
    assert.equal(meta.badge_text, '100 جم');
  });

  await suite.test('4. Potato wedges 57 g portion_g shows 57 g cooked (60 g raw)', () => {
    const meta = getItemPortionMeta({
      name_ar: 'بطاطس ودجز مشوية برشة زيت زيتون',
      food_code: 'AIRFRYER_POTATO_WEDGES',
      portion_g: 57,
      unit: 'جم'
    });
    assert.equal(meta.amount, 57);
    assert.ok(meta.badge_text.includes('57 جم مطبوخ'), `badge was: ${meta.badge_text}`);
    assert.ok(meta.badge_text.includes('60 جم نيئ'), `badge was: ${meta.badge_text}`);
  });

  await suite.test('5. portion_g wins over amount_g — the same precedence the editor adapters use', () => {
    const meta = getItemPortionMeta({
      name_ar: 'أرز بسمتي أبيض أو حبة طويلة مطبوخ',
      food_code: 'BASMATI_RICE_COOKED',
      portion_g: 232,
      amount_g: 999,
      unit: 'جم'
    });
    assert.equal(meta.amount, 232);
    assert.ok(meta.badge_text.includes('232 جم مطبوخ'), `badge was: ${meta.badge_text}`);
  });

  await suite.test('6. Backwards compatible: an amount_g-only item still resolves as before', () => {
    const meta = getItemPortionMeta({
      name_ar: 'صدور دجاج مشوية',
      food_code: 'CHICKEN_BREAST',
      amount_g: 150,
      unit: 'جم'
    });
    assert.equal(meta.amount, 150);
    assert.equal(meta.cooked_g, 150);
    assert.equal(meta.raw_g, 200);
    assert.ok(meta.badge_text.includes('150 جم مطبوخ'));
  });

  await suite.test('7. A whole trial-plan lunch never renders a 0 g badge', () => {
    const lunchItems = [
      { name_ar: 'طبق خضار سوتيه/مشوي', portion_g: 150, unit: 'جم' },
      { name_ar: 'أرز بسمتي أبيض أو حبة طويلة مطبوخ', food_code: 'BASMATI_RICE_COOKED', portion_g: 232, unit: 'جم' },
      { name_ar: 'بطاطس ودجز مشوية برشة زيت زيتون', food_code: 'AIRFRYER_POTATO_WEDGES', portion_g: 57, unit: 'جم' },
      { name_ar: 'صدور دجاج متبلة مشوية على الجريل', food_code: 'CHICKEN_BREAST', portion_g: 132, unit: 'جم' },
      { name_ar: 'زيت زيتون بكر ممتاز للطهي والتتبيل', portion_g: 13, unit: 'جم' }
    ];
    for (const item of lunchItems) {
      const meta = getItemPortionMeta(item);
      assert.ok(!meta.badge_text.startsWith('0 جم'), `${item.name_ar} badge was: ${meta.badge_text}`);
      assert.ok(meta.badge_text.includes(`${item.portion_g} جم`), `${item.name_ar} badge was: ${meta.badge_text}`);
    }
    const display = formatItemPortionDisplay({
      name_ar: 'بيض كامل مسلوق',
      portion_g: 100,
      unit: 'جم'
    });
    assert.ok(display.includes('100 جم'), `display was: ${display}`);
    assert.ok(display.includes('بيض كامل مسلوق'), `display was: ${display}`);
  });
});

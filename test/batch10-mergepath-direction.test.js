/* B10-mergepath: the merged food must move WITH the prescription, not
 * against it (the longitudinal FOOD_STALE sign + magnitude rules).
 *
 * The merge itself only sees the pre-merge food and the new targets, but
 * the census compares week-over-week MOVEMENT: when the prescription moves
 * >= 10 kcal, the food must not move >= 10 kcal the other way; when it
 * moves >= 30, the food must move >= 10 kcal the same way. A plate that
 * starts off-target trips this even when the merge lands it near the new
 * target:
 *
 * C10 week 18 (real journey): the food starts 3264 kcal, 21 over its old
 * target (3243); the prescription rises +11 to 3254, but the merge lands
 * the food at 3234 (-30) — the ratio pass leaves protein 3 g over target
 * and the residual solver's protein removal cuts 16 kcal off a day that
 * is already 4 kcal under its calorie target, then the fat removal cuts
 * more. The food swings from +21 over to -20 under while the
 * prescription barely moved.
 *
 * C20 week 32 (real journey): the food starts 2325 kcal, 23 under its
 * old target (2348); the prescription falls -18 to 2330, but the merge
 * lands the food at 2343 (+18) — the carb ratio is 1.078 (the plate is
 * carb-short: 230 g served vs the 248 g target), so the ratio pass scales
 * the day up +72 kcal; the guard pulls it down to 2341 (aiming at the
 * target, landing +11 over on whole-gram rounding) and the solver's carb
 * addition adds +2 more, up to the cap.
 *
 * Fix: after the rebalance, clamp the merged day to the landing the
 * harness rules allow — the new target clamped into the safe band around
 * the pre-merge food (and into the +/-29 day tolerance, which wins on
 * conflict). The fixtures below are synthetic plates tuned to the real
 * week totals (C10: 3264 / P177 / C485 / F70; C20: 2329 / P189 / C230 /
 * F66) with the same category structure; item kcal is 4P+4C+9F plus the
 * density gap the real plates carry (C10 -14, C20 +55 on the
 * calories_kcal field only, macros untouched).
 *
 * Fail-first: on the unpatched union the C10 merge lands at 3247
 * (food -17 while the target rose +11) and the C20 merge at 2344
 * (food +15 while the target fell -18) — both fail the direction
 * assertions below. After the fix the C10 day lands at ~3257 (food -7)
 * and the C20 day at 2330 (food +1). */
import test from "node:test";
import assert from "node:assert/strict";

import { mergeAdaptedPlanIntoProgram, directionSafeLandingKcal } from "../src/api/utils/planMergeEngine.js";

function item(code, cat, portion, p, c, f, kcalAdj = 0) {
  return { food_code: code, category: cat, portion_g: portion, protein_g: p, carb_g: c, fat_g: f, calories_kcal: Math.round(p * 4 + c * 4 + f * 9) + kcalAdj };
}

function dayTotals(meals) {
  let kcal = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  for (const meal of meals) {
    for (const it of meal.items || []) {
      kcal += Number(it.calories_kcal) || 0;
      protein += Number(it.protein_g) || 0;
      carbs += Number(it.carb_g) || 0;
      fat += Number(it.fat_g) || 0;
    }
  }
  return { kcal, protein, carbs, fat };
}

function veggiesPortions(meals) {
  const portions = [];
  for (const meal of meals) {
    for (const it of meal.items || []) {
      if (String(it.category || "").toUpperCase() === "VEGGIES") portions.push(it.portion_g);
    }
  }
  return portions;
}

function program(plate, oldTargets) {
  return {
    intake_decision: { plan_status: "ACTIVE" },
    nutrition_program: {
      status: "REVIEW_REQUIRED",
      macro_targets: { calories_kcal: oldTargets.kcal, protein_g: oldTargets.p, carbohydrate_g: oldTargets.c, fat_g: oldTargets.f },
      targets: { target_calories: oldTargets.kcal, protein_g: oldTargets.p, carbohydrate_g: oldTargets.c, fat_g: oldTargets.f },
      culinary_meals: structuredClone(plate),
    },
    nutrition: { targets: { calories: oldTargets.kcal, protein: oldTargets.p, carbs: oldTargets.c, fats: oldTargets.f } },
  };
}

function adaptation(nt) {
  return { adapted_nutrition: { target_calories_kcal: nt.kcal, protein_g: nt.p, carbohydrate_g: nt.c, fat_g: nt.f } };
}

// C10 week-18 shape: 3264 / P177 / C485 / F70; old targets 3243, new 3254.
const C10_PLATE = [
  { meal_number: 1, items: [
    item("EGGS_OMELETTE", "PROTEIN", 110, 13, 1, 10),
    item("COTTAGE_CHEESE", "PROTEIN", 150, 18, 5, 2),
    item("OATS", "CARBS", 150, 20, 100, 10),
    item("OLIVE_OIL", "FATS", 10, 0, 0, 10),
    item("SALAD", "VEGGIES", 150, 2, 4, 0, -7),
  ] },
  { meal_number: 2, items: [
    item("BASMATI_RICE", "CARBS", 480, 14, 135, 0),
    item("CHICKEN_BREAST", "PROTEIN", 113, 35, 0, 4),
    item("OLIVE_OIL", "FATS", 13, 0, 0, 13),
    item("VEGGIES", "VEGGIES", 150, 2, 4, 0, -7),
  ] },
  { meal_number: 3, items: [
    item("ROASTED_POTATOES", "CARBS", 420, 8, 84, 0),
    item("BREAD", "CARBS", 200, 16, 100, 2),
    item("CHICKEN_BREAST", "PROTEIN", 85, 26, 0, 3),
    item("OLIVE_OIL", "FATS", 10, 0, 0, 10),
    item("VEGGIES", "VEGGIES", 150, 2, 4, 0),
  ] },
  { meal_number: 4, items: [
    item("SWEET_POTATO", "CARBS", 200, 4, 41, 0),
    item("GREEK_YOGURT", "PROTEIN", 150, 15, 5, 1),
    item("RAW_ALMONDS", "FATS", 10, 2, 2, 5),
  ] },
];

// C20 week-32 shape: 2329 / P189 / C230 / F66; old targets 2348, new 2330.
const C20_PLATE = [
  { meal_number: 1, items: [
    item("EGGS_OMELETTE", "PROTEIN", 165, 20, 2, 15, 15),
    item("COTTAGE_CHEESE", "PROTEIN", 150, 18, 5, 2, 11),
    item("OATS", "CARBS", 80, 11, 53, 5),
    item("OLIVE_OIL", "FATS", 9, 0, 0, 9),
    item("SALAD", "VEGGIES", 150, 2, 4, 0),
  ] },
  { meal_number: 2, items: [
    item("BASMATI_RICE", "CARBS", 250, 8, 70, 0),
    item("CHICKEN_BREAST", "PROTEIN", 145, 45, 0, 4, 11),
    item("OLIVE_OIL", "FATS", 10, 0, 0, 10),
    item("VEGGIES", "VEGGIES", 150, 2, 4, 0),
  ] },
  { meal_number: 3, items: [
    item("ROASTED_POTATOES", "CARBS", 260, 5, 52, 0),
    item("CHICKEN_BREAST", "PROTEIN", 148, 46, 0, 5, 11),
    item("OLIVE_OIL", "FATS", 10, 0, 0, 10),
    item("VEGGIES", "VEGGIES", 150, 2, 4, 0),
  ] },
  { meal_number: 4, items: [
    item("SWEET_POTATO", "CARBS", 120, 2, 25, 0),
    item("GREEK_YOGURT", "PROTEIN", 260, 26, 9, 1, 11),
    item("RAW_ALMONDS", "FATS", 10, 2, 2, 5),
  ] },
];

test("B10-mergepath: the merged food must move WITH the prescription", async (suite) => {
  await suite.test("1. C10 week 18: the prescription rose +11, so the food must not fall 10+ kcal", () => {
    const prog = program(C10_PLATE, { kcal: 3243, p: 174, c: 486, f: 67 });
    const before = dayTotals(prog.nutrition_program.culinary_meals);
    assert.equal(before.kcal, 3264, "fixture must reproduce the real week-17 food total");
    assert.equal(before.protein, 177, "fixture protein must match the real plate");
    assert.equal(before.carbs, 485, "fixture carbs must match the real plate");
    const merged = mergeAdaptedPlanIntoProgram(prog, adaptation({ kcal: 3254, p: 174, c: 489, f: 67 }), null);
    const after = dayTotals(merged.nutrition_program.culinary_meals);
    const dFood = after.kcal - before.kcal;
    assert.ok(
      dFood >= -9,
      `food must not move 10+ kcal against the risen prescription (was ${before.kcal}, now ${after.kcal}, dFood ${dFood}); on the unpatched merge it falls to 3247 (dFood -17)`,
    );
    assert.ok(
      Math.abs(after.kcal - 3254) <= 29,
      `merged day (${after.kcal}) must stay within ±29 of the new target (3254)`,
    );
    assert.ok(after.protein >= 174 * 0.9, `protein (${after.protein}) must stay within 10% of target 174`);
    assert.ok(after.carbs >= 489 * 0.9, `carbs (${after.carbs}) must stay within 10% of target 489`);
    assert.ok(after.fat >= 67 * 0.9, `fat (${after.fat}) must stay within 10% of target 67`);
    assert.deepEqual(veggiesPortions(merged.nutrition_program.culinary_meals), veggiesPortions(C10_PLATE), "veggies stay locked at 1.0");
  });

  await suite.test("2. C20 week 32: the prescription fell -18, so the food must not rise 10+ kcal", () => {
    const prog = program(C20_PLATE, { kcal: 2348, p: 188, c: 253, f: 65 });
    const before = dayTotals(prog.nutrition_program.culinary_meals);
    assert.equal(before.kcal, 2329, "fixture must reproduce the real week-31 food total");
    assert.equal(before.protein, 189, "fixture protein must match the real plate");
    assert.equal(before.carbs, 230, "fixture carbs must match the real plate");
    const merged = mergeAdaptedPlanIntoProgram(prog, adaptation({ kcal: 2330, p: 188, c: 248, f: 65 }), null);
    const after = dayTotals(merged.nutrition_program.culinary_meals);
    const dFood = after.kcal - before.kcal;
    assert.ok(
      dFood <= 9,
      `food must not move 10+ kcal against the fallen prescription (was ${before.kcal}, now ${after.kcal}, dFood ${dFood}); on the unpatched merge it rises to 2344 (dFood +15)`,
    );
    assert.ok(
      Math.abs(after.kcal - 2330) <= 29,
      `merged day (${after.kcal}) must stay within ±29 of the new target (2330)`,
    );
    assert.ok(after.protein >= 188 * 0.9, `protein (${after.protein}) must stay within 10% of target 188`);
    assert.ok(after.carbs >= 248 * 0.9, `carbs (${after.carbs}) must stay within 10% of target 248`);
    assert.ok(after.fat >= 65 * 0.9, `fat (${after.fat}) must stay within 10% of target 65`);
    assert.deepEqual(veggiesPortions(merged.nutrition_program.culinary_meals), veggiesPortions(C20_PLATE), "veggies stay locked at 1.0");
  });

  await suite.test("3. Zero-delta merge: unchanged targets must leave the food untouched", () => {
    const prog = program(C10_PLATE, { kcal: 3243, p: 174, c: 486, f: 67 });
    const before = dayTotals(prog.nutrition_program.culinary_meals);
    const merged = mergeAdaptedPlanIntoProgram(prog, adaptation({ kcal: 3243, p: 174, c: 486, f: 67 }), null);
    const after = dayTotals(merged.nutrition_program.culinary_meals);
    assert.equal(after.kcal, before.kcal, "a merge that changes nothing must change nothing");
    assert.deepEqual(
      merged.nutrition_program.culinary_meals,
      prog.nutrition_program.culinary_meals,
      "the meals must be byte-identical after a zero-delta merge",
    );
  });
});

test("B10-mergepath: directionSafeLandingKcal — the landing the harness rules allow", () => {
  // The two real cases, as pure numbers.
  assert.equal(
    directionSafeLandingKcal({ preMergeKcal: 3264, prevTargetKcal: 3243, newTargetKcal: 3254, mergedKcal: 3247 }),
    3257,
    "C10: the prescription rose +11 and the food fell to 3247 — land at pre-merge minus 7 (3257), 3 kcal inside the 10 kcal line",
  );
  assert.equal(
    directionSafeLandingKcal({ preMergeKcal: 2329, prevTargetKcal: 2348, newTargetKcal: 2330, mergedKcal: 2344 }),
    2330,
    "C20: the prescription fell -18 and the food rose to 2344 — land on the new target (2330)",
  );
  // Magnitude regime: the prescription jumped +40, the food moved only +5 —
  // the food must move at least 10 kcal in the target's direction.
  assert.equal(
    directionSafeLandingKcal({ preMergeKcal: 2000, prevTargetKcal: 2000, newTargetKcal: 2040, mergedKcal: 2005 }),
    2040,
    "a +40 prescription jump with food +5 must land on the new target (food +40)",
  );
  assert.equal(
    directionSafeLandingKcal({ preMergeKcal: 2000, prevTargetKcal: 2000, newTargetKcal: 1960, mergedKcal: 1995 }),
    1960,
    "a -40 prescription drop with food -5 must land on the new target (food -40)",
  );
  // No-op cases: the merged day already satisfies the rules.
  assert.equal(
    directionSafeLandingKcal({ preMergeKcal: 2000, prevTargetKcal: 2000, newTargetKcal: 2005, mergedKcal: 2003 }),
    null,
    "a prescription move under 10 kcal never clamps",
  );
  assert.equal(
    directionSafeLandingKcal({ preMergeKcal: 2000, prevTargetKcal: 2000, newTargetKcal: 2020, mergedKcal: 2015 }),
    null,
    "food already moving the right way by 10+ kcal needs no clamp",
  );
  assert.equal(
    directionSafeLandingKcal({ preMergeKcal: 2000, prevTargetKcal: 2000, newTargetKcal: 2020, mergedKcal: 1995 }),
    null,
    "food 5 kcal the wrong way is under the 10 kcal line — no clamp",
  );
  assert.equal(
    directionSafeLandingKcal({ preMergeKcal: 2000, prevTargetKcal: 2000, newTargetKcal: 2050, mergedKcal: 2012 }),
    null,
    "food +12 on a +50 prescription jump already clears the magnitude rule",
  );
});

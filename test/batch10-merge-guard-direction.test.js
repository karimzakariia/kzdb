/* B10-2 guard repair: the post-scale kcal guard and the residual solver
 * must agree on the ceiling. The guard (R2 LO-1, B9-4) fires only when
 * the ratio-scaled day total reaches +30 kcal over the new target, but
 * closeMacroResiduals caps ADDITIONS only at target + 15 (or 5 kcal
 * under the pre-merge total when the target fell) — it cannot pull an
 * overshoot DOWN. Closing the day-0 protein gap (B10-2) removed the
 * protein-fallback growth that used to pad the scaled total over the
 * +30 line, so C07 week 2 now lands at 1625 (+27 over the 1598 target)
 * and L17 at 2272 (+19): under the guard, above the solver cap, and
 * the food moves UP while the target falls — FOOD_STALE in the
 * longitudinal census (61 safe / 2 broke vs 63 / 0).
 *
 * Fix: the guard fires when the ratio-scaled total exceeds the solver's
 * cap — min(target + 15, pre-merge − 5), never below the target itself —
 * and scales down to that cap, so the guard and the solver are
 * consistent: the guard pulls the food down to the cap, the solver adds
 * back up to it. The shared constant MERGE_KCAL_GUARD_TOLERANCE_KCAL
 * still feeds the cap (target + 30 − 15); the two are decoupled by
 * computing the cap in one shared helper, not by changing the constant.
 *
 * Fail-first: on the B10-2 branch head the live fixed C07 plate merges
 * to 1625 (+14 while the target fell −15) and the test below fails;
 * after the fix it merges to the cap (1606) and the food moves DOWN.
 * Fixture is the real served day-0 plate on the B10-2 branch
 * (matrix b10b2-after/client-C07-plan.json, culinary_meals), stripped
 * to the 7 fields rebalanceCulinaryMeals reads. Day-0 totals:
 * 1611 kcal / P162.3 / C119.5 / F49 vs headline 1613 / P163 / C121 / F53.
 * Week-2 targets: 1598 / P163 / C117 / F53. */
import test from "node:test";
import assert from "node:assert/strict";

import { rebalanceCulinaryMeals } from "../src/api/utils/planMergeEngine.js";

/* Live FIXED C07 day-0 plate (B10-2 branch: the protein fix makes the
 * day-0 protein exact, so the omelette stays 110 g instead of 127 g
 * and the day-0 fat drops 51 → 49 g). */
const C07_FIXED_DAY0 = [
  {
    meal_number: 1,
    items: [
      { food_code: "EGGS_OMELETTE", category: "PROTEIN", portion_g: 110, protein_g: 13, carb_g: 1, fat_g: 10, calories_kcal: 142 },
      { food_code: "MEDITERRANEAN_SALAD", category: "VEGGIES", portion_g: 150, protein_g: 2, carb_g: 4, fat_g: 0, calories_kcal: 25 },
      { food_code: "COTTAGE_CHEESE", category: "PROTEIN", portion_g: 150, protein_g: 18, carb_g: 5, fat_g: 2, calories_kcal: 113 },
      { food_code: "ROASTED_POTATOES", category: "CARBS", portion_g: 91, protein_g: 1.7, carb_g: 18.2, fat_g: 0, calories_kcal: 82 },
      { food_code: "EGG_WHITE_COOKED", category: "PROTEIN", portion_g: 99, protein_g: 10.6, carb_g: 2.3, fat_g: 0, calories_kcal: 51 },
      { food_code: "OLIVE_OIL", category: "FATS", portion_g: 5, protein_g: 0, carb_g: 0, fat_g: 5, calories_kcal: 45 }
    ]
  },
  {
    meal_number: 2,
    items: [
      { food_code: "SAUTEED_VEGGIES", category: "VEGGIES", portion_g: 150, protein_g: 2, carb_g: 4, fat_g: 0, calories_kcal: 25 },
      { food_code: "BASMATI_RICE", category: "CARBS", portion_g: 96, protein_g: 3, carb_g: 27, fat_g: 0, calories_kcal: 125 },
      { food_code: "CHICKEN_BREAST", category: "PROTEIN", portion_g: 132, protein_g: 41, carb_g: 0, fat_g: 4, calories_kcal: 218 },
      { food_code: "OLIVE_OIL", category: "FATS", portion_g: 10, protein_g: 0, carb_g: 0, fat_g: 10, calories_kcal: 90 }
    ]
  },
  {
    meal_number: 3,
    items: [
      { food_code: "MEDITERRANEAN_SALAD", category: "VEGGIES", portion_g: 150, protein_g: 2, carb_g: 4, fat_g: 0, calories_kcal: 25 },
      { food_code: "ROASTED_POTATOES", category: "CARBS", portion_g: 135, protein_g: 3, carb_g: 27, fat_g: 0, calories_kcal: 122 },
      { food_code: "CHICKEN_BREAST", category: "PROTEIN", portion_g: 132, protein_g: 41, carb_g: 0, fat_g: 4, calories_kcal: 218 },
      { food_code: "OLIVE_OIL", category: "FATS", portion_g: 10, protein_g: 0, carb_g: 0, fat_g: 10, calories_kcal: 90 }
    ]
  },
  {
    meal_number: 4,
    items: [
      { food_code: "SWEET_POTATO", category: "CARBS", portion_g: 92, protein_g: 2, carb_g: 19, fat_g: 0, calories_kcal: 83 },
      { food_code: "GREEK_YOGURT", category: "PROTEIN", portion_g: 206, protein_g: 21, carb_g: 7, fat_g: 1, calories_kcal: 122 },
      { food_code: "RAW_ALMONDS", category: "FATS", portion_g: 6, protein_g: 2, carb_g: 1, fat_g: 3, calories_kcal: 35 }
    ]
  }
];

function dayTotals(meals) {
  let kcal = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  for (const meal of meals) {
    for (const item of meal.items || []) {
      kcal += Number(item.calories_kcal) || 0;
      protein += Number(item.protein_g) || 0;
      carbs += Number(item.carb_g) || 0;
      fat += Number(item.fat_g) || 0;
    }
  }
  return { kcal, protein, carbs, fat };
}

function veggiesPortions(meals) {
  const portions = [];
  for (const meal of meals) {
    for (const item of meal.items || []) {
      if (String(item.category || "").toUpperCase() === "VEGGIES") portions.push(item.portion_g);
    }
  }
  return portions;
}

const WEEK2_TARGETS = { finalCalories: 1598, finalProtein: 163, finalCarbs: 117, finalFats: 53 };
// Solver cap for this merge: min(1598 + 15, max(1598, 1611 − 5)) = 1606.
const SOLVER_CAP = 1606;

test("B10-2: guard must fire at the solver cap when the target falls", async (suite) => {
  await suite.test("1. C07 week-2 merge: a scaled total in the +16..+29 band must come down to the cap", () => {
    const served = structuredClone(C07_FIXED_DAY0);
    const before = dayTotals(served);
    assert.equal(before.kcal, 1611, "fixture must reproduce the real fixed day-0 total");
    const merged = rebalanceCulinaryMeals(served, WEEK2_TARGETS);
    const after = dayTotals(merged);
    assert.ok(
      after.kcal < before.kcal,
      `food must move DOWN with the fallen target (was ${before.kcal}, now ${after.kcal}); on the unpatched guard it moves UP to 1625`,
    );
    assert.ok(
      after.kcal <= SOLVER_CAP + 5,
      `merged day kcal (${after.kcal}) must land at the solver cap (${SOLVER_CAP}) within whole-gram rounding — small portions cannot shrink below their rounded gram, so the guarded total sits a few kcal around the cap (measured 1604); was 1625 (+27) on the unpatched guard`,
    );
    assert.ok(
      after.kcal <= 1598 + 29,
      `merged day kcal (${after.kcal}) must stay within ±29 of the new target (1598)`,
    );
    // Macros must stay in tolerance: within 10% of the week-2 targets.
    assert.ok(after.protein >= 163 * 0.9, `protein (${after.protein}) must stay within 10% of target 163`);
    assert.ok(after.carbs >= 117 * 0.9, `carbs (${after.carbs}) must stay within 10% of target 117`);
    assert.ok(after.fat >= 53 * 0.9, `fat (${after.fat}) must stay within 10% of target 53`);
    assert.deepEqual(veggiesPortions(merged), veggiesPortions(C07_FIXED_DAY0), "veggies stay locked at 1.0");
    // actual_macros must agree with the guarded items, not the pre-guard scaling.
    const reported = merged.reduce((s, m) => s + (m.actual_macros?.calories_kcal || 0), 0);
    assert.equal(reported, after.kcal, "reported day kcal must match the guarded items");
  });

  await suite.test("2. Boundary: the guard stays silent when the scaled total is at/below the cap", () => {
    // Targets equal to the plate's own totals: the ratio pass leaves the
    // day at ~1611, far below the cap (1626 when the target did not
    // fall), so the guard must not touch it — the day stays put.
    const served = structuredClone(C07_FIXED_DAY0);
    const before = dayTotals(served);
    const merged = rebalanceCulinaryMeals(served, { finalCalories: 1611, finalProtein: 162, finalCarbs: 120, finalFats: 49 });
    const after = dayTotals(merged);
    assert.ok(
      Math.abs(after.kcal - before.kcal) <= 2,
      `a day already at/below the cap must stay put (was ${before.kcal}, now ${after.kcal})`,
    );
    assert.deepEqual(veggiesPortions(merged), veggiesPortions(C07_FIXED_DAY0), "veggies stay locked at 1.0");
  });
});

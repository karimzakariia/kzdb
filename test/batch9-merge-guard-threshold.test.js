/* B9-4: the merge guard's threshold must match the day-total tolerance it
 * enforces. The day totals already hold ±29 kcal; the R2 post-scale guard
 * fires only on `> 30`, so a merged day at exactly +30 escapes it by
 * 1 kcal — C07 week 2 lands at 1628 against a 1598 target with its
 * macros on target, and neither the guard (silent at +30) nor the
 * residual solver (no headroom above its target + 15 cap, macros inside
 * tolerance) moves it.
 *
 * Fix: the guard fires at `>= 30` (more than 29 over target), i.e. the
 * merged day total must land WITHIN ±29 of the new calorie target.
 * The solver cap (target + 15) and the reconcile tolerance (±30) are
 * unchanged; only the guard's firing line moves by 1 kcal.
 *
 * B10-2 (supersedes the firing line above): the guard now fires at the
 * solver's cap — min(target + 15, pre-merge − 5), never below the
 * target — instead of only at +30. The solver caps ADDITIONS only, so
 * it cannot pull an overshoot down: once the day-0 protein gap was
 * closed, C07 week 2 landed at 1625 (+27) and L17 at 2272 (+19), under
 * the +30 line but above the cap, and the food moved UP while the
 * target fell (FOOD_STALE). The +30 line in test 2 below is therefore
 * replaced by the cap: a day above the cap is pulled down to it (within
 * whole-gram rounding, up to ~5 kcal), and the day-total tolerance
 * (±29) the guard enforces is unchanged — the merged day still lands
 * within ±29, and the direction (food moves DOWN with a fallen target)
 * is now enforced too.
 *
 * Fail-first (B9-4): on base 3110e855 the live C07 plate merges to 1628
 * (+30) and the test below fails; the minus-1-kcal variant merges to
 * 1627 (+29) and must stay untouched — the guard fires at +30, never
 * at +29. Fixtures are the real served day-0 plates from the
 * longitudinal run on this base (out-b9b4-a/C07/day0-plan.json). */
import test from "node:test";
import assert from "node:assert/strict";

import { rebalanceCulinaryMeals } from "../src/api/utils/planMergeEngine.js";

/* Live C07 day-0 plate, generated from the longitudinal run on base
 * 3110e855 (out-b9b4-a/C07/day0-plan.json, nutrition_program.culinary_meals),
 * stripped to the 7 fields rebalanceCulinaryMeals reads. Day-0 totals:
 * 1619 kcal / P159.8 / C119.4 / F51 vs headline 1613 / P163 / C121 / F53.
 * Week-2 targets: 1598 / P163 / C117 / F53. */
const C07_LIVE_DAY0 = [
  {
    meal_number: 1,
    items: [
      {
        food_code: "EGGS_OMELETTE",
        category: "PROTEIN",
        portion_g: 127,
        protein_g: 15,
        carb_g: 1,
        fat_g: 12,
        calories_kcal: 164
      },
      {
        food_code: "MEDITERRANEAN_SALAD",
        category: "VEGGIES",
        portion_g: 150,
        protein_g: 2,
        carb_g: 4,
        fat_g: 0,
        calories_kcal: 25
      },
      {
        food_code: "COTTAGE_CHEESE",
        category: "PROTEIN",
        portion_g: 150,
        protein_g: 18,
        carb_g: 5,
        fat_g: 2,
        calories_kcal: 113
      },
      {
        food_code: "ROASTED_POTATOES",
        category: "CARBS",
        portion_g: 94,
        protein_g: 1.7,
        carb_g: 18.8,
        fat_g: 0,
        calories_kcal: 85
      },
      {
        food_code: "EGG_WHITE_COOKED",
        category: "PROTEIN",
        portion_g: 66,
        protein_g: 7.1,
        carb_g: 1.6,
        fat_g: 0,
        calories_kcal: 34
      },
      {
        food_code: "OLIVE_OIL",
        category: "FATS",
        portion_g: 5,
        protein_g: 0,
        carb_g: 0,
        fat_g: 5,
        calories_kcal: 45
      }
    ]
  },
  {
    meal_number: 2,
    items: [
      {
        food_code: "SAUTEED_VEGGIES",
        category: "VEGGIES",
        portion_g: 150,
        protein_g: 2,
        carb_g: 4,
        fat_g: 0,
        calories_kcal: 25
      },
      {
        food_code: "BASMATI_RICE",
        category: "CARBS",
        portion_g: 96,
        protein_g: 3,
        carb_g: 27,
        fat_g: 0,
        calories_kcal: 125
      },
      {
        food_code: "CHICKEN_BREAST",
        category: "PROTEIN",
        portion_g: 132,
        protein_g: 41,
        carb_g: 0,
        fat_g: 4,
        calories_kcal: 218
      },
      {
        food_code: "OLIVE_OIL",
        category: "FATS",
        portion_g: 10,
        protein_g: 0,
        carb_g: 0,
        fat_g: 10,
        calories_kcal: 90
      }
    ]
  },
  {
    meal_number: 3,
    items: [
      {
        food_code: "MEDITERRANEAN_SALAD",
        category: "VEGGIES",
        portion_g: 150,
        protein_g: 2,
        carb_g: 4,
        fat_g: 0,
        calories_kcal: 25
      },
      {
        food_code: "ROASTED_POTATOES",
        category: "CARBS",
        portion_g: 135,
        protein_g: 3,
        carb_g: 27,
        fat_g: 0,
        calories_kcal: 122
      },
      {
        food_code: "CHICKEN_BREAST",
        category: "PROTEIN",
        portion_g: 132,
        protein_g: 41,
        carb_g: 0,
        fat_g: 4,
        calories_kcal: 218
      },
      {
        food_code: "OLIVE_OIL",
        category: "FATS",
        portion_g: 10,
        protein_g: 0,
        carb_g: 0,
        fat_g: 10,
        calories_kcal: 90
      }
    ]
  },
  {
    meal_number: 4,
    items: [
      {
        food_code: "SWEET_POTATO",
        category: "CARBS",
        portion_g: 92,
        protein_g: 2,
        carb_g: 19,
        fat_g: 0,
        calories_kcal: 83
      },
      {
        food_code: "GREEK_YOGURT",
        category: "PROTEIN",
        portion_g: 206,
        protein_g: 21,
        carb_g: 7,
        fat_g: 1,
        calories_kcal: 122
      },
      {
        food_code: "RAW_ALMONDS",
        category: "FATS",
        portion_g: 6,
        protein_g: 1,
        carb_g: 1,
        fat_g: 3,
        calories_kcal: 35
      }
    ]
  }
];

/* Same live plate minus 1 kcal on the first 218-kcal chicken item: the
 * ratio pass then lands the merged day at exactly +29 (1627), one kcal
 * under the old +30 guard line. B10-2: the guard now fires at the
 * solver's cap (1613 here), so this plate is pulled down to the cap
 * (measured 1615, cap + 2 whole-gram rounding) instead of staying at
 * 1627 — the old "+30 fires, +29 silent" expectation is superseded by
 * the cap, and the day-total tolerance (±29) still holds. */
const C07_LIVE_MINUS_1KCAL = [
  {
    meal_number: 1,
    items: [
      {
        food_code: "EGGS_OMELETTE",
        category: "PROTEIN",
        portion_g: 127,
        protein_g: 15,
        carb_g: 1,
        fat_g: 12,
        calories_kcal: 164
      },
      {
        food_code: "MEDITERRANEAN_SALAD",
        category: "VEGGIES",
        portion_g: 150,
        protein_g: 2,
        carb_g: 4,
        fat_g: 0,
        calories_kcal: 25
      },
      {
        food_code: "COTTAGE_CHEESE",
        category: "PROTEIN",
        portion_g: 150,
        protein_g: 18,
        carb_g: 5,
        fat_g: 2,
        calories_kcal: 113
      },
      {
        food_code: "ROASTED_POTATOES",
        category: "CARBS",
        portion_g: 94,
        protein_g: 1.7,
        carb_g: 18.8,
        fat_g: 0,
        calories_kcal: 85
      },
      {
        food_code: "EGG_WHITE_COOKED",
        category: "PROTEIN",
        portion_g: 66,
        protein_g: 7.1,
        carb_g: 1.6,
        fat_g: 0,
        calories_kcal: 34
      },
      {
        food_code: "OLIVE_OIL",
        category: "FATS",
        portion_g: 5,
        protein_g: 0,
        carb_g: 0,
        fat_g: 5,
        calories_kcal: 45
      }
    ]
  },
  {
    meal_number: 2,
    items: [
      {
        food_code: "SAUTEED_VEGGIES",
        category: "VEGGIES",
        portion_g: 150,
        protein_g: 2,
        carb_g: 4,
        fat_g: 0,
        calories_kcal: 25
      },
      {
        food_code: "BASMATI_RICE",
        category: "CARBS",
        portion_g: 96,
        protein_g: 3,
        carb_g: 27,
        fat_g: 0,
        calories_kcal: 125
      },
      {
        food_code: "CHICKEN_BREAST",
        category: "PROTEIN",
        portion_g: 132,
        protein_g: 41,
        carb_g: 0,
        fat_g: 4,
        calories_kcal: 217
      },
      {
        food_code: "OLIVE_OIL",
        category: "FATS",
        portion_g: 10,
        protein_g: 0,
        carb_g: 0,
        fat_g: 10,
        calories_kcal: 90
      }
    ]
  },
  {
    meal_number: 3,
    items: [
      {
        food_code: "MEDITERRANEAN_SALAD",
        category: "VEGGIES",
        portion_g: 150,
        protein_g: 2,
        carb_g: 4,
        fat_g: 0,
        calories_kcal: 25
      },
      {
        food_code: "ROASTED_POTATOES",
        category: "CARBS",
        portion_g: 135,
        protein_g: 3,
        carb_g: 27,
        fat_g: 0,
        calories_kcal: 122
      },
      {
        food_code: "CHICKEN_BREAST",
        category: "PROTEIN",
        portion_g: 132,
        protein_g: 41,
        carb_g: 0,
        fat_g: 4,
        calories_kcal: 218
      },
      {
        food_code: "OLIVE_OIL",
        category: "FATS",
        portion_g: 10,
        protein_g: 0,
        carb_g: 0,
        fat_g: 10,
        calories_kcal: 90
      }
    ]
  },
  {
    meal_number: 4,
    items: [
      {
        food_code: "SWEET_POTATO",
        category: "CARBS",
        portion_g: 92,
        protein_g: 2,
        carb_g: 19,
        fat_g: 0,
        calories_kcal: 83
      },
      {
        food_code: "GREEK_YOGURT",
        category: "PROTEIN",
        portion_g: 206,
        protein_g: 21,
        carb_g: 7,
        fat_g: 1,
        calories_kcal: 122
      },
      {
        food_code: "RAW_ALMONDS",
        category: "FATS",
        portion_g: 6,
        protein_g: 1,
        carb_g: 1,
        fat_g: 3,
        calories_kcal: 35
      }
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

test("B9-4: merged day must land within the ±29 day-total tolerance", async (suite) => {
  await suite.test("1. C07 week-2 merge: a day at exactly +30 must come inside ±29", () => {
    const served = structuredClone(C07_LIVE_DAY0);
    const before = dayTotals(served);
    assert.equal(before.kcal, 1619, "fixture must reproduce the real served day-0 total");
    const merged = rebalanceCulinaryMeals(served, WEEK2_TARGETS);
    const after = dayTotals(merged);
    assert.ok(
      after.kcal <= 1598 + 29,
      `merged day kcal (${after.kcal}) must be within ±29 of the new target (1598); was 1628 (+30) on base, guard silent`,
    );
    assert.ok(after.kcal < before.kcal, `food must move DOWN with the target (was ${before.kcal}, now ${after.kcal})`);
    // Macros must stay in tolerance: within 10% of the week-2 targets.
    assert.ok(after.protein >= 163 * 0.9, `protein (${after.protein}) must stay within 10% of target 163`);
    assert.ok(after.carbs >= 117 * 0.9, `carbs (${after.carbs}) must stay within 10% of target 117`);
    assert.ok(after.fat >= 53 * 0.9, `fat (${after.fat}) must stay within 10% of target 53`);
    assert.deepEqual(veggiesPortions(merged), veggiesPortions(C07_LIVE_DAY0), "veggies stay locked at 1.0");
    // actual_macros must agree with the guarded items, not the pre-guard scaling.
    const reported = merged.reduce((s, m) => s + (m.actual_macros?.calories_kcal || 0), 0);
    assert.equal(reported, after.kcal, "reported day kcal must match the guarded items");
  });

  await suite.test("2. Boundary (B10-2): a day above the solver cap is pulled down to it — the +30 line is superseded", () => {
    // B10-2: the guard now fires at the solver's cap (1613 for this
    // merge: min(1598 + 15, max(1598, 1618 − 5))), not only at +30, so
    // the +29 day (1627) is pulled down to the cap within whole-gram
    // rounding (measured 1615). The pin moves by design: the merged day
    // still lands within ±29 of the target, and the food now moves DOWN
    // with the fallen target instead of staying up at 1627.
    const served = structuredClone(C07_LIVE_MINUS_1KCAL);
    const before = dayTotals(served);
    assert.equal(before.kcal, 1618, "variant fixture must be the live plate minus 1 kcal");
    const merged = rebalanceCulinaryMeals(served, WEEK2_TARGETS);
    const after = dayTotals(merged);
    assert.ok(
      after.kcal <= 1613 + 5,
      `a day above the solver cap must come down to it (measured 1615, cap 1613 + rounding); got ${after.kcal}`,
    );
    assert.ok(
      after.kcal < before.kcal,
      `food must move DOWN with the fallen target (was ${before.kcal}, now ${after.kcal})`,
    );
    assert.ok(
      after.kcal <= 1598 + 29,
      `merged day kcal (${after.kcal}) must stay within ±29 of the new target (1598)`,
    );
    assert.deepEqual(veggiesPortions(merged), veggiesPortions(C07_LIVE_MINUS_1KCAL), "veggies stay locked at 1.0");
  });
});

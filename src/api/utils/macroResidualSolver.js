// B26-A (P5-C8): the day-level macro residual solver, shared by the merge
// path (planMergeEngine.js) and fresh generation (build-master-engine-v2.js).
// These three functions moved here VERBATIM from planMergeEngine.js — no
// behaviour change — so the two paths can never disagree about how a day's
// food is closed to its targets: per-category scaling in steps of at most
// 3% a round, removals first (they free kcal headroom), additions capped
// at target + 15 kcal, VEGGIES/BEVERAGE never in a macro category.
// The wrapper reconcileGenerationDayMacros is the generation entry point:
// best-effort only — a malformed plate logs and passes through unchanged,
// it never blocks generation or flags REVIEW_REQUIRED.

/**
 * Scale one meal item (portion, macros, swaps, household measurement) by
 * a ratio. Shared by the per-category scaling below and the R2 LO-1
 * post-scale kcal guard, so both use exactly the same mechanics.
 */
function scaleMealItem(item, ratio) {
  if (!item || typeof item !== "object") return;
  const origPortion = Number(item.portion_g ?? item.amount_g ?? item.amount) || 0;
  if (origPortion > 0 && Math.abs(ratio - 1.0) > 0.0001) {
    const newPortion = Math.max(5, Math.round(origPortion * ratio));
    item.portion_g = newPortion;
    if (item.amount_g !== undefined) item.amount_g = newPortion;
    if (item.amount !== undefined) item.amount = newPortion;

    const effectiveRatio = newPortion / origPortion;

    if (item.calories_kcal !== undefined) item.calories_kcal = Math.round(item.calories_kcal * effectiveRatio);
    if (item.protein_g !== undefined) item.protein_g = Math.round(item.protein_g * effectiveRatio);
    if (item.carb_g !== undefined) item.carb_g = Math.round(item.carb_g * effectiveRatio);
    if (item.fat_g !== undefined) item.fat_g = Math.round(item.fat_g * effectiveRatio);

    // Update leading portion number in household measurement if it matches origPortion
    if (typeof item.household_measurement === 'string') {
      const m = item.household_measurement.match(/^(\d+(?:\.\d+)?)/);
      if (m && Math.abs(Number(m[1]) - origPortion) <= 1) {
        item.household_measurement = item.household_measurement.replace(/^(\d+(?:\.\d+)?)/, String(newPortion));
      }
    }

    // Synchronously rebalance swap alternatives
    if (Array.isArray(item.swaps)) {
      for (const swap of item.swaps) {
        const origSwap = Number(swap.equivalent_grams ?? swap.portion_g) || 0;
        if (origSwap > 0) {
          const newSwap = Math.max(5, Math.round(origSwap * effectiveRatio));
          swap.equivalent_grams = newSwap;
          if (swap.portion_g !== undefined) swap.portion_g = newSwap;

          const swapRatio = newSwap / origSwap;
          if (swap.calories_kcal !== undefined) swap.calories_kcal = Math.round(swap.calories_kcal * swapRatio);
          if (swap.protein_g !== undefined) swap.protein_g = Math.round(swap.protein_g * swapRatio);
          if (swap.carb_g !== undefined) swap.carb_g = Math.round(swap.carb_g * swapRatio);
          if (swap.fat_g !== undefined) swap.fat_g = Math.round(swap.fat_g * swapRatio);

          if (typeof swap.household_measurement === 'string') {
            const sm = swap.household_measurement.match(/^(\d+(?:\.\d+)?)/);
            if (sm && Math.abs(Number(sm[1]) - origSwap) <= 1) {
              swap.household_measurement = swap.household_measurement.replace(/^(\d+(?:\.\d+)?)/, String(newSwap));
            }
          }
        }
      }
    }
  }
}

// B2-5: per-item residual solver. The per-category ratio scaling in
// rebalanceCulinaryMeals cannot hit the macro targets because items
// carry all three macros — a CARBS item's protein scales by the carb
// ratio, not the protein ratio — so the served food drifts off target
// and, on tight plates, barely moves at all (L23 week 3: targets
// +31 kcal, served food +9 kcal). After the ratio pass and the kcal
// guard, close the per-macro residuals by scaling the items richest in
// each macro, in small steps. Removals run first (they free kcal
// headroom), then additions, carbs first — the usual titration lever.
// No category moves more than 3% in one round. The corrected day never
// rises above target + 15 kcal, so it never re-triggers the guard
// threshold (+30) — and when the calorie target FELL, it never rises
// above 5 kcal under the pre-merge day total, so the food still moves
// DOWN with the target (the LO-1 guard's direction). Totals are
// re-measured from the items before every job: whole-gram rounding
// makes estimated kcal deltas drift, and the headroom must come from
// reality, not an estimate. VEGGIES/BEVERAGE are never in a macro
// category, so they stay locked, same as the ratio scaling.
function closeMacroResiduals(meals, { finalCalories, finalProtein, finalCarbs, finalFats, preMergeKcal } = {}) {
  const targetKcal = Number(finalCalories);
  const kcalCap = mergeKcalCap(targetKcal, preMergeKcal);

  const sumDayTotals = () => {
    let kcal = 0;
    let protein = 0;
    let carbs = 0;
    let fat = 0;
    for (const meal of meals) {
      if (!Array.isArray(meal?.items)) continue;
      for (const item of meal.items) {
        kcal += Number(item.calories_kcal) || 0;
        protein += Number(item.protein_g) || 0;
        carbs += Number(item.carb_g) || 0;
        fat += Number(item.fat_g) || 0;
      }
    }
    return { kcal, protein, carbs, fat };
  };

  for (let round = 0; round < 2; round++) {
    const totals = sumDayTotals();
    const residuals = [
      { macro: "C", residual: (Number(finalCarbs) || 0) - totals.carbs, cat: "CARBS", key: "carb_g", tol: 1 },
      { macro: "P", residual: (Number(finalProtein) || 0) - totals.protein, cat: "PROTEIN", key: "protein_g", tol: 1 },
      { macro: "F", residual: (Number(finalFats) || 0) - totals.fat, cat: "FATS", key: "fat_g", tol: 0.5 },
    ];
    if (residuals.every((job) => Math.abs(job.residual) <= job.tol)) break;
    // Removals (served over target) first — they free headroom for the
    // additions that follow. Stable sort keeps CARBS, PROTEIN, FATS
    // order inside each group.
    const jobs = residuals.sort((a, b) => (a.residual < 0 ? 0 : 1) - (b.residual < 0 ? 0 : 1));

    for (const job of jobs) {
      // Re-measure before every job: the previous job moved the food.
      const now = sumDayTotals();
      const residual = (Number(job.macro === "C" ? finalCarbs : job.macro === "P" ? finalProtein : finalFats) || 0)
        - (job.macro === "C" ? now.carbs : job.macro === "P" ? now.protein : now.fat);
      if (Math.abs(residual) <= job.tol) continue;
      let catMacro = 0;
      let catKcal = 0;
      for (const meal of meals) {
        if (!Array.isArray(meal?.items)) continue;
        for (const item of meal.items) {
          if (String(item.category || "").toUpperCase() !== job.cat) continue;
          catMacro += Number(item[job.key]) || 0;
          catKcal += Number(item.calories_kcal) || 0;
        }
      }
      if (catMacro <= 0 || catKcal <= 0) continue;
      let factor = (catMacro + residual) / catMacro;
      factor = Math.max(0.97, Math.min(1.03, factor));
      const kcalDelta = (factor - 1) * catKcal;
      if (kcalDelta > 0) {
        // An addition must not push the day past the cap: shrink it to
        // the remaining headroom, or skip it when there is none.
        const headroom = kcalCap - now.kcal;
        if (headroom <= 0) continue;
        if (kcalDelta > headroom) {
          factor = 1 + headroom / catKcal;
          if (factor <= 1.001) continue;
        }
      }
      for (const meal of meals) {
        if (!Array.isArray(meal?.items)) continue;
        for (const item of meal.items) {
          if (String(item.category || "").toUpperCase() !== job.cat) continue;
          scaleMealItem(item, factor);
        }
      }
    }
  }
}

// R2 LO-1: the kcal tolerance the post-scale guard shares with
// reconcileDayCaloriesToTarget (its default toleranceKcal = 30). The
// guard fires when the scaled day total reaches this overshoot over the
// new calorie target; it never changes the tolerance itself.
// B9-4: the day-total tolerance the guard enforces is ±29 kcal, so a
// day at exactly +30 is already outside it — the guard must fire at
// >= 30, not only above it (a `>` comparison let a +30 day escape).
const MERGE_KCAL_GUARD_TOLERANCE_KCAL = 30;

// B10-2: the ceiling the post-scale guard and the residual solver share.
// The guard FIRES at this cap, not only at +30 over target: the solver
// caps ADDITIONS only, so it cannot pull an overshoot down — a
// ratio-scaled total in the +16…+29 band escapes the old guard and the
// served food moves UP while the calorie target falls (C07/L17
// FOOD_STALE once the day-0 protein gap was closed). The cap is
// target + 15 (the solver's addition ceiling: target + tolerance − 15),
// tightened to 5 kcal under the pre-merge day total when the target
// fell, and never below the target itself. Both the guard and
// closeMacroResiduals compute it here so they can never disagree again;
// the shared constant still feeds it (target + 30 − 15) — do not change
// the constant to a smaller number, it is not a guard-only threshold.
// Landing point: the guard fires at the cap but lands the food on the
// TARGET — the uniform scale-down rounds portions to whole grams and
// lands a few kcal above wherever it aims, so the target leaves the
// solver's headroom to absorb that overshoot (measured: aiming at the
// cap landed the R2 C07 fixture at 1618, food UP from 1613).
function mergeKcalCap(targetKcal, preMergeKcal) {
  if (!Number.isFinite(targetKcal)) return Infinity;
  let cap = targetKcal + MERGE_KCAL_GUARD_TOLERANCE_KCAL - 15;
  if (Number.isFinite(Number(preMergeKcal)) && targetKcal < Number(preMergeKcal)) {
    // The calorie target fell: the food must end below where it started.
    cap = Math.min(cap, Math.max(targetKcal, Number(preMergeKcal) - 5));
  }
  return cap;
}

export { scaleMealItem, mergeKcalCap, closeMacroResiduals, MERGE_KCAL_GUARD_TOLERANCE_KCAL };

/**
 * B26-A (P5-C8): close ONE generated day's macro residuals to the plan's
 * targets, reusing the merge path's closeMacroResiduals. `meals` is the
 * day's culinary meals (items with category/portion_g/macros); `targets`
 * is the universal target set. Without a pre-merge total the kcal cap is
 * target + 15, exactly as in the merge path. Returns the same array
 * (mutated in place by the solver); with missing targets, an empty plate
 * or any error it returns the plate untouched and only logs.
 *
 * Snack guard: a snack is a small, exactly-balanced meal — the builder
 * grows a compensating second starch so the plate lands exactly on its
 * protein, carbs and fat (B7-2: 29/90/11), and the plate-matches guard
 * asserts that exactness. A day-level scaler that touches it re-opens
 * that balance by a gram, so the day's residual is closed on the mains
 * instead: snack meals (meal_number >= 4 — the engine names meals 1-3
 * breakfast/lunch/dinner and 4+ snacks, build-master-engine-v2.js meal
 * naming) are snapshotted before the solver runs and restored
 * byte-identical afterwards. A meal without a meal_number is treated as
 * a main, never a snack.
 */
export function reconcileGenerationDayMacros(meals, { calories, protein, carbs, fat } = {}) {
  if (!Array.isArray(meals) || meals.length === 0) return meals;
  const targets = {
    finalCalories: Number(calories),
    finalProtein: Number(protein),
    finalCarbs: Number(carbs),
    finalFats: Number(fat),
  };
  if (![targets.finalCalories, targets.finalProtein, targets.finalCarbs, targets.finalFats].every(Number.isFinite)) {
    return meals;
  }
  const snackSnapshots = new Map();
  for (const meal of meals) {
    if (Number(meal?.meal_number) >= 4 && Array.isArray(meal.items)) {
      snackSnapshots.set(meal, JSON.parse(JSON.stringify(meal.items)));
    }
  }
  try {
    closeMacroResiduals(meals, targets);
  } catch (err) {
    console.warn("B26-A (P5-C8): generation macro reconciliation skipped (best-effort):", err?.message || err);
  }
  for (const [meal, items] of snackSnapshots) meal.items = items;
  return meals;
}

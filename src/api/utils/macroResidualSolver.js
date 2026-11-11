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
 *
 * B28-F (plate redesign): a CARBS item scaled UP never passes its own
 * portion cap — the reconciler used to push rice 250 g to 256 g, and the
 * second pass then re-split it and brought the pasta back. The caps mirror
 * carbPortionLimit's non-diabetic branches in build-culinary-meals.js
 * (rice 250, baladi bread 180, everything else 400); the finer caps
 * (fresh fruit 250, dates 80, diabetic potato 200) still bind in the
 * post-reconciliation split pass, which re-runs after this solver.
 */
const CARB_PORTION_CAPS = { BASMATI_RICE: 250, EGYPTIAN_RICE: 250, KABSA_SPICED_RICE: 250, BALADI_BREAD: 180 };
const CARB_PORTION_CAP_DEFAULT = 400;
function scaleMealItem(item, ratio) {
  if (!item || typeof item !== "object") return;
  const origPortion = Number(item.portion_g ?? item.amount_g ?? item.amount) || 0;
  if (origPortion > 0 && Math.abs(ratio - 1.0) > 0.0001) {
    let newPortion = Math.max(5, Math.round(origPortion * ratio));
    if (ratio > 1 && String(item.category || "").toUpperCase() === "CARBS") {
      const cap = CARB_PORTION_CAPS[item.food_code] ?? CARB_PORTION_CAP_DEFAULT;
      if (newPortion > cap) newPortion = cap;
    }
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
function closeMacroResiduals(meals, { finalCalories, finalProtein, finalCarbs, finalFats, preMergeKcal } = {}, options = {}) {
  const targetKcal = Number(finalCalories);
  // B26-C8: the generation path may pass its own addition cap. The merge
  // path never passes one, so it keeps the shared target+15 cap exactly.
  const kcalCap = Number.isFinite(Number(options.kcalCap)) ? Number(options.kcalCap) : mergeKcalCap(targetKcal, preMergeKcal);
  // B26-C8: the generation path may pass its own addition order. The
  // default C,P,F reproduces the merge path's historical order exactly.
  const additionOrder = Array.isArray(options.additionOrder) && options.additionOrder.length === 3
    ? options.additionOrder
    : ["C", "P", "F"];
  const orderIndex = (macro) => {
    const i = additionOrder.indexOf(macro);
    return i === -1 ? 99 : i;
  };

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
    // additions that follow. Inside each group the order is the caller's
    // addition order (merge: C,P,F as always; generation: P,C,F — protein
    // first, see the wrapper). A job whose macro is missing from the
    // order sorts last.
    const jobs = residuals.sort((a, b) => {
      const groupA = a.residual < 0 ? 0 : 1;
      const groupB = b.residual < 0 ? 0 : 1;
      if (groupA !== groupB) return groupA - groupB;
      return orderIndex(a.macro) - orderIndex(b.macro);
    });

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

export { scaleMealItem, mergeKcalCap, closeMacroResiduals, trimFatToTarget, MERGE_KCAL_GUARD_TOLERANCE_KCAL };

// B28-F (plate redesign): a calorie-neutral swap step, generation path
// only (the merge path calls closeMacroResiduals directly and never sees
// this). When the day's carbs cannot be closed by scaling inside the
// target+15 kcal cap — the food labels run above the 4/4/9 macro sum, so
// no scaling can satisfy the label-kcal target and all three macro
// targets at once — swap the CARBS items that carry the label gap for
// equivalents whose labels track their macros: baladi bread for tamees
// or saj. Bread only: a rice swap changes the served rice variety, and
// the pinned plates track their rice by name ("Basmati rice must exist
// in Meal 2"), while a flatbread-for-flatbread swap keeps the plate's
// character — the trial plate closes its gap on its two breads. A swap
// qualifies only when it keeps the item's protein, carbs and fat each
// within 2 g (the day's macros do not move), saves at least 1 kcal,
// carries no oil change, and lands inside its own portion cap. Proteins
// are never swapped here: the protein rotation was dropped (the numbers
// close without it), and a single protein swap would change the plate's
// protein character — dinner variety stays the C18 diversify step's job.
// One swap per item at most: a second candidate for the same item would
// re-swap an already swapped food, and the last one applied would win.
// Main meals only: snacks (meal_number >= 4) are restored byte-identical
// by the wrapper and are never touched. Best-effort: when the day already
// closes by scaling, or no swap qualifies, the plate passes through
// unchanged and closeMacroResiduals still runs as before.
const EQUIVALENT_MACRO_TOL_G = 2;
const BREAD_CODES = new Set(["BALADI_BREAD", "TAMEES_BREAD_WHOLEWHEAT", "SAJ_BREAD_WHOLEWHEAT", "BROWN_TOAST"]);

function dayTotalsOf(meals) {
  let kcal = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  let carbsKcal = 0;
  let carbsGrams = 0;
  for (const meal of meals) {
    if (!Array.isArray(meal?.items)) continue;
    for (const item of meal.items) {
      kcal += Number(item.calories_kcal) || 0;
      protein += Number(item.protein_g) || 0;
      carbs += Number(item.carb_g) || 0;
      fat += Number(item.fat_g) || 0;
      if (String(item.category || "").toUpperCase() === "CARBS") {
        carbsKcal += Number(item.calories_kcal) || 0;
        carbsGrams += Number(item.carb_g) || 0;
      }
    }
  }
  return { kcal, protein, carbs, fat, carbsKcal, carbsGrams };
}

function applyCalorieNeutralSwaps(meals, { calories, protein, carbs, fat } = {}) {
  if (!Array.isArray(meals) || meals.length === 0) return;
  const targetKcal = Number(calories);
  const targetCarbs = Number(carbs);
  if (!Number.isFinite(targetKcal) || !Number.isFinite(targetCarbs)) return;
  const kcalCap = mergeKcalCap(targetKcal);
  const totals = dayTotalsOf(meals);
  const carbResidual = targetCarbs - totals.carbs;
  // B28-F gate: the step only fires on a material carb gap (>= 8 g).
  // A small residual stays inside the scaling tolerance and must never
  // change a served food's identity. Step-time residuals measured:
  // trial 13.6 g (fires), C14 8.0 g and X14 10.7 g (also fire, but
  // bread-only, so their rice is untouched), C13 2.7 g (never fires).
  if (carbResidual < 8) return;
  const kcalPerCarbGram = totals.carbsGrams > 0 ? totals.carbsKcal / totals.carbsGrams : 4.6;
  const kcalNeeded = carbResidual * kcalPerCarbGram;
  if (kcalCap - totals.kcal >= kcalNeeded) return;

  const mainMeals = meals.filter((meal) => Number(meal?.meal_number) < 4 || !Number.isFinite(Number(meal?.meal_number)));
  const noOilChange = (swap) => !(Number(swap?.oil_deduction_g) > 0) && !(Number(swap?.oil_addition_g) > 0);
  const candidates = [];
  for (const meal of mainMeals) {
    for (const item of meal.items || []) {
      if (String(item?.category || "").toUpperCase() !== "CARBS") continue;
      // B28-F bread-only: a rice swap changes the served rice variety.
      if (!BREAD_CODES.has(item.food_code)) continue;
      if (!Array.isArray(item?.swaps) || item.swaps.length === 0) continue;
      for (const swap of item.swaps) {
        if (!swap?.food_code) continue;
        if (!BREAD_CODES.has(swap.food_code)) continue;
        const swapGrams = Number(swap.equivalent_grams ?? swap.portion_g) || 0;
        if (swapGrams <= 0) continue;
        if (Math.abs((Number(swap.protein_g) || 0) - (Number(item.protein_g) || 0)) > EQUIVALENT_MACRO_TOL_G) continue;
        if (Math.abs((Number(swap.carb_g) || 0) - (Number(item.carb_g) || 0)) > EQUIVALENT_MACRO_TOL_G) continue;
        if (Math.abs((Number(swap.fat_g) || 0) - (Number(item.fat_g) || 0)) > EQUIVALENT_MACRO_TOL_G) continue;
        const kcalSaving = (Number(item.calories_kcal) || 0) - (Number(swap.calories_kcal) || 0);
        if (kcalSaving < 1) continue;
        if (!noOilChange(swap)) continue;
        const cap = CARB_PORTION_CAPS[swap.food_code] ?? CARB_PORTION_CAP_DEFAULT;
        if (swapGrams > cap) continue;
        candidates.push({ meal, item, swap, kcalSaving });
      }
    }
  }
  candidates.sort((a, b) => b.kcalSaving - a.kcalSaving || (a.swap.food_code < b.swap.food_code ? -1 : 1));
  const swappedItems = new Set();
  for (const { meal, item, swap } of candidates) {
    if (swappedItems.has(item)) continue;
    const now = dayTotalsOf(meals);
    const residual = targetCarbs - now.carbs;
    if (residual <= 1) break;
    const perGram = now.carbsGrams > 0 ? now.carbsKcal / now.carbsGrams : 4.6;
    if (kcalCap - now.kcal >= residual * perGram) break;
    const oldPortion = Number(item.portion_g) || 0;
    const newPortion = Number(swap.equivalent_grams ?? swap.portion_g) || 0;
    const back = {
      food_code: item.food_code,
      name_ar: item.name_ar,
      name_en: item.name_en,
      equivalent_grams: item.portion_g,
      household_desc: item.household_measurement,
      oil_deduction_g: 0,
      oil_addition_g: 0,
      protein_g: item.protein_g,
      carb_g: item.carb_g,
      fat_g: item.fat_g,
      calories_kcal: item.calories_kcal,
    };
    const remaining = (item.swaps || []).filter((s) => s !== swap);
    item.food_code = swap.food_code;
    item.name_ar = swap.name_ar;
    item.name_en = swap.name_en;
    item.portion_g = newPortion;
    item.household_measurement = swap.household_desc ?? item.household_measurement;
    item.protein_g = swap.protein_g;
    item.carb_g = swap.carb_g;
    item.fat_g = swap.fat_g;
    item.calories_kcal = swap.calories_kcal;
    if (item.split_from_portion_g !== undefined) delete item.split_from_portion_g;
    // The remaining equivalents were calibrated to the old portion; scale
    // them by the portion ratio (the same approximation scaleMealItem
    // already uses), so the client still sees correct swap sizes.
    if (oldPortion > 0 && newPortion > 0) {
      const ratio = newPortion / oldPortion;
      for (const rest of remaining) {
        const origSwap = Number(rest.equivalent_grams ?? rest.portion_g) || 0;
        if (origSwap <= 0) continue;
        const newSwap = Math.max(5, Math.round(origSwap * ratio));
        rest.equivalent_grams = newSwap;
        if (rest.portion_g !== undefined) rest.portion_g = newSwap;
        const swapRatio = newSwap / origSwap;
        if (rest.calories_kcal !== undefined) rest.calories_kcal = Math.round(rest.calories_kcal * swapRatio);
        if (rest.protein_g !== undefined) rest.protein_g = Math.round(rest.protein_g * swapRatio);
        if (rest.carb_g !== undefined) rest.carb_g = Math.round(rest.carb_g * swapRatio);
        if (rest.fat_g !== undefined) rest.fat_g = Math.round(rest.fat_g * swapRatio);
      }
    }
    item.swaps = [back, ...remaining];
    swappedItems.add(item);
  }
}

// B26-C8: exact-gram fat trim, generation path only (the merge path never
// sees this). The bread swaps (B28-F) free kcal headroom but add up to
// +1 g of fat each, and the day then lands ~1 g over its fat target —
// while the solver's 3%-a-round fat job cannot move a 13 g oil item by a
// whole gram (13 x 0.97 rounds back to 13), so the excess fat stays and
// its 9 kcal of headroom stay locked. This trims pure-fat mains items
// (oil: ~1 g fat per 1 g portion) by the exact excess grams, largest
// first, never below a 5 g portion and never more than 3 g a day. The
// trim only ever undoes fat the SWAP STEP added (see the wrapper): a
// plate whose fat was already over target before the swaps — C13's
// 65.2 g vs a 63 g target, a pinned control case the top-up must leave
// alone — is never touched, because the trim budget is the swap-added
// fat, not the total excess. The mains may carry at most (target fat -
// snack fat): a snack that already eats the fat target is a snack
// problem, and the mains are never distorted to compensate for it.
// Snacks (meal 4+) are never touched — they are restored byte-identical
// by the wrapper.
// B26-C8 (floor-aware): a meal's fat may only be trimmed down to its own
// per-meal tolerance floor — its target minus the B10-4 bound (max(10%,
// 1 g)) — so the trim can never push a meal out of the per-meal balance
// the engine's oil top-up built (C02's lunch sat AT its 18 g target and
// was trimmed 18 -> 16 g by the old largest-oil-first order while the
// swap-added fat sat in another meal). Candidates sort by their meal's
// excess over its own fat target first (the meal that actually carries
// the excess is corrected first), then by portion. A meal with no
// target_macros has no per-meal cap (the synthetic unit fixtures use none).
const FAT_TRIM_MAX_G = 3;
function trimFatToTarget(meals, targetFat, maxTrimG = FAT_TRIM_MAX_G) {
  if (!Array.isArray(meals) || meals.length === 0) return;
  const target = Number(targetFat);
  if (!Number.isFinite(target)) return;
  const totals = dayTotalsOf(meals);
  let snackFat = 0;
  for (const meal of meals) {
    if (Number(meal?.meal_number) >= 4 && Array.isArray(meal.items)) {
      for (const item of meal.items) snackFat += Number(item.fat_g) || 0;
    }
  }
  const budget = target - snackFat;
  if (budget <= 0) return;
  // Total grams trimmable today, bounded: the excess over the mains'
  // budget, at most the fat the swap step added (never more — this trim
  // undoes the swaps' side effect, it never corrects a pre-existing
  // excess), and at most FAT_TRIM_MAX_G a day. A single remaining budget —
  // recomputing the cap per item would let every oil trim up to the cap.
  let trimBudget = Math.min((totals.fat - snackFat) - budget, Number(maxTrimG) || 0, FAT_TRIM_MAX_G);
  if (trimBudget <= 0) return;
  const oils = [];
  const mealAllowanceLeft = new Map();
  for (let mi = 0; mi < meals.length; mi++) {
    const meal = meals[mi];
    if (Number(meal?.meal_number) >= 4) continue;
    const mealFatTarget = Number(meal?.target_macros?.fat_g);
    let mealFat = 0;
    for (const item of meal.items || []) mealFat += Number(item.fat_g) || 0;
    const floorFat = Number.isFinite(mealFatTarget) && mealFatTarget > 0
      ? mealFatTarget - Math.max(mealFatTarget * 0.1, 1)
      : -Infinity;
    const mealExcess = Number.isFinite(mealFatTarget) ? mealFat - mealFatTarget : 0;
    for (const item of meal.items || []) {
      if (String(item?.category || "").toUpperCase() !== "FATS") continue;
      const portion = Number(item.portion_g) || 0;
      const fat = Number(item.fat_g) || 0;
      if (portion <= 5 || fat <= 0) continue;
      if (fat / portion < 0.95) continue;
      // Whole grams this meal can still give up without dropping below
      // its per-meal floor (the floor division keeps the guarantee exact
      // for any fatPerGram). Shared per meal: two oils in one meal draw
      // from the same allowance, tracked in mealAllowanceLeft.
      const allowance = Number.isFinite(floorFat)
        ? Math.max(0, Math.floor((mealFat - floorFat) / (fat / portion)))
        : Infinity;
      mealAllowanceLeft.set(mi, allowance);
      oils.push({ item, mealIndex: mi, mealExcess, portion });
    }
  }
  oils.sort((a, b) => (b.mealExcess - a.mealExcess) || (b.portion - a.portion));
  for (const { item, mealIndex } of oils) {
    if (trimBudget <= 0) break;
    const portion = Number(item.portion_g) || 0;
    const fatPerGram = (Number(item.fat_g) || 0) / portion;
    const grams = Math.min(
      Math.ceil(trimBudget / fatPerGram),
      portion - 5,
      mealAllowanceLeft.get(mealIndex) ?? 0,
    );
    if (grams <= 0) continue;
    scaleMealItem(item, (portion - grams) / portion);
    trimBudget -= grams;
    mealAllowanceLeft.set(mealIndex, (mealAllowanceLeft.get(mealIndex) ?? 0) - grams);
  }
}

// B26-C8: the generation path lands the served day ON the targets, so its
// addition cap is target + 5 — the C8 acceptance (kcal ±5) — not the
// merge path's +15. The merge path never passes a cap and keeps +15
// exactly. 5 is the bound, not a target: the solver fills the headroom
// it is given, so the cap is what keeps a carb-short day from landing
// +12/+14 over target the way the live plate did (2536 served vs 2533,
// and 2545 on the current engine).
const GENERATION_KCAL_CAP_ABOVE_TARGET = 5;

/**
 * B26-A (P5-C8): close ONE generated day's macro residuals to the plan's
 * targets, reusing the merge path's closeMacroResiduals. `meals` is the
 * day's culinary meals (items with category/portion_g/macros); `targets`
 * is the universal target set. The generation cap is target + 5 (B26-C8,
 * the C8 acceptance), not the merge path's +15 — the merge path calls
 * closeMacroResiduals directly and keeps +15 exactly. Returns the same array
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
    // B28-F: free kcal headroom with calorie-neutral swaps first, so the
    // scaling below can close the carb residual inside the cap.
    const preSwapFat = dayTotalsOf(meals).fat;
    applyCalorieNeutralSwaps(meals, { calories: targets.finalCalories, protein: targets.finalProtein, carbs: targets.finalCarbs, fat: targets.finalFats });
    // B26-C8: trim the exact fat excess the swaps leave (see
    // trimFatToTarget). The budget is ONLY the fat the swaps added —
    // a plate already over on fat before the swaps is left alone.
    const swapAddedFat = Math.max(0, dayTotalsOf(meals).fat - preSwapFat);
    trimFatToTarget(meals, targets.finalFats, swapAddedFat);
    // B26-C8: generation closes protein first, then carbs, then fat.
    // Protein is the label-expensive macro (about 6 label-kcal per gram
    // through meat scaling, against ~3.7 for carbs) and its bound is the
    // strictest (0); carbs first spends the headroom and starves it — the
    // live plate landed P -2.8 that way while carbs were already inside
    // their bound. The merge path keeps its historical C,P,F order.
    closeMacroResiduals(meals, targets, {
      kcalCap: targets.finalCalories + GENERATION_KCAL_CAP_ABOVE_TARGET,
      additionOrder: ["P", "C", "F"],
    });
  } catch (err) {
    console.warn("B26-A (P5-C8): generation macro reconciliation skipped (best-effort):", err?.message || err);
  }
  for (const [meal, items] of snackSnapshots) meal.items = items;
  return meals;
}

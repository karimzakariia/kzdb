import { isCountUnit } from '../../../utils/mealPortionBalancer.js';
import { isEggText } from '../../../utils/eggText.js';

/** The item the add-food window adds to a meal; its preview shows exactly this. A piece is 50 g. */
export function newFoodItem(selectedFood, nutrition, mealId) {
  const targetP = Number(nutrition?.target_protein || nutrition?.protein || 150);
  const targetC = Number(nutrition?.target_carbs || nutrition?.carbs || 200);
  const targetF = Number(nutrition?.target_fats || nutrition?.fats || 50);

  let curP = 0, curC = 0, curF = 0;
  (nutrition?.meals || []).forEach(m => {
    (m.items || []).forEach(it => {
      curP += Number(it.p) || 0;
      curC += Number(it.c) || 0;
      curF += Number(it.f) || 0;
    });
  });

  const rawCat = String(selectedFood.macro_type || selectedFood.category || 'PROTEIN').toUpperCase();
  const macroCat = (rawCat === 'FATS' || rawCat === 'FAT') ? 'FAT'
    : (rawCat === 'CARBS' || rawCat === 'CARB') ? 'CARB'
    : (rawCat === 'PROTEINS' || rawCat === 'PROTEIN') ? 'PROTEIN'
    : rawCat;

  const p100 = Number(selectedFood.protein_per_100g || selectedFood.p || 0);
  const c100 = Number(selectedFood.carbs_per_100g || selectedFood.c || 0);
  const f100 = Number(selectedFood.fat_per_100g || selectedFood.f || 0);
  const cal100 = Number(selectedFood.calories_per_100g || selectedFood.cal || 0);

  const targetMeal = (nutrition?.meals || []).find(m => m.id === mealId);
  const totalMeals = Math.max(1, (nutrition?.meals || []).length);
  const mealShareP = Math.max(25, Math.round(targetP / totalMeals));
  const mealShareC = Math.max(30, Math.round(targetC / totalMeals));
  const mealShareF = Math.max(8, Math.round(targetF / totalMeals));

  // Calculate what this specific meal already contains
  let mealCurP = 0, mealCurC = 0, mealCurF = 0;
  (targetMeal?.items || []).forEach(it => {
    mealCurP += Number(it.p) || 0;
    mealCurC += Number(it.c) || 0;
    mealCurF += Number(it.f) || 0;
  });

  let smartAmount = selectedFood.default_amount || selectedFood.default_portion || selectedFood.amount || 100;
  const isEgg = [selectedFood.code, selectedFood.name_ar, selectedFood.name].some(isEggText);

  // Eggs are a count only when the food's own unit says so; a gram unit gets grams.
  const unit = selectedFood.serving_unit || selectedFood.unit || (isEgg ? 'بيضة' : 'جم');
  const isCount = isCountUnit(unit);

  // A count that is not an egg keeps the food's own number of pieces.
  if (isCount && !isEgg) {
    smartAmount = selectedFood.amount || 1;
  } else if (macroCat === 'PROTEIN' && p100 > 0) {
    const remDailyP = targetP - curP;
    const neededP = Math.max(20, Math.min(remDailyP > 0 ? remDailyP : mealShareP, mealShareP - mealCurP));
    if (isCount) {
      smartAmount = Math.max(2, Math.min(4, Math.round(neededP / 6.5)));
    } else {
      smartAmount = Math.max(90, Math.min(220, Math.round((neededP / p100) * 20) * 5));
    }
  } else if (macroCat === 'CARB' && c100 > 0) {
    const remDailyC = targetC - curC;
    const neededC = Math.max(25, Math.min(remDailyC > 0 ? remDailyC : mealShareC, mealShareC - mealCurC));
    const isOat = String(selectedFood.code || selectedFood.name).toUpperCase().includes('OAT') || String(selectedFood.name || '').includes('شوفان');
    if (isOat) {
      smartAmount = Math.max(35, Math.min(80, Math.round((neededC / c100) * 20) * 5));
    } else {
      smartAmount = Math.max(100, Math.min(220, Math.round((neededC / c100) * 20) * 5));
    }
  } else if (macroCat === 'FAT' && f100 > 0) {
    const remDailyF = targetF - curF;
    const neededF = Math.max(3, Math.min(remDailyF > 0 ? remDailyF : mealShareF, mealShareF - mealCurF));
    const foodStr = String((selectedFood.code || '') + ' ' + (selectedFood.name_ar || '') + ' ' + (selectedFood.name || '')).toUpperCase();
    const isOilOrGhee = /OIL|GHEE|BUTTER|زيت|سمن|زبدة/.test(foodStr) && !/PEANUT|فول/.test(foodStr);
    const isSeeds = /CHIA|SEEDS|FLAX|شيا|بذور|كتان/.test(foodStr);
    const isNutButter = /TAHINI|PEANUT|طحينة|فول سوداني/.test(foodStr);
    if (isOilOrGhee) {
      smartAmount = Math.max(5, Math.min(10, Math.round(neededF)));
    } else if (isSeeds) {
      smartAmount = Math.max(5, Math.min(10, Math.round((neededF / f100) * 100)));
    } else if (isNutButter) {
      smartAmount = Math.max(10, Math.min(15, Math.round((neededF / f100) * 100)));
    } else {
      smartAmount = Math.max(15, Math.min(25, Math.round((neededF / f100) * 20) * 5));
    }
  }

  const factor = isCount ? (smartAmount * 0.5) : (smartAmount / 100);
  return {
    code: selectedFood.code || `FOOD_${Date.now()}`,
    name: selectedFood.name_ar || selectedFood.name,
    amount: smartAmount,
    unit,
    p: Number((p100 * factor).toFixed(1)),
    c: Number((c100 * factor).toFixed(1)),
    f: Number((f100 * factor).toFixed(1)),
    cal: Math.round(cal100 * factor),
    category: macroCat
  };
}

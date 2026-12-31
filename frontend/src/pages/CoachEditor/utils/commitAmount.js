import { dynamicRippleRebalanceDailyPlan } from '../../../utils/mealPortionBalancer.js';

/** The plan after an amount edit is committed. An unchanged amount rebalances nothing. */
export function commitAmountEdit(program, { mealId, itemIdx, original }) {
  const amount = program.nutrition.meals.find(m => m.id === mealId)?.items?.[itemIdx]?.amount;
  if (Number(amount) === original) return program;
  const targets = program.nutrition.targets;
  const meals = dynamicRippleRebalanceDailyPlan({
    meals: program.nutrition.meals,
    supplements: program.cardio?.supplements || [],
    targets: {
      calories: targets?.calories || 2000,
      protein: targets?.protein || 150,
      carbs: targets?.carbs || 200,
      fats: targets?.fats || 50
    },
    anchorMealId: mealId,
    beverageSugarSpoons: program.nutrition.beverage_sugar_spoons || 0,
    autoRippleEnabled: true
  });
  return { ...program, nutrition: { ...program.nutrition, meals } };
}

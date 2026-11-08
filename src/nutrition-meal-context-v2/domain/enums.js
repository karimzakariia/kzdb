export const NUTRITION_MEAL_CONTEXT_V2_VERSION = "nutrition-meal-context-v2";

export const ErgonomicPortionCaps = Object.freeze({
  POTATO_BOILED_MAX_G: 250,
  RICE_COOKED_MAX_G: 250,
  OATS_DRY_MAX_G: 80,
  CUCUMBER_MAX_G: 150,
  CARROT_MAX_G: 100,
  TOMATO_MAX_G: 150,
  OLIVE_OIL_MAX_G: 15,
  EGG_WHITE_MAX_G: 150,
  WHOLE_EGG_MAX_G: 150, // ~3 eggs
  CHICKEN_BREAST_MAX_G: 200,
  // B23-32: the smallest real chicken piece on a plate (cooked). A template
  // anchor below this is a sliver nobody weighs — floor it, never serve it.
  CHICKEN_BREAST_MIN_G: 50,
});

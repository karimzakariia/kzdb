// The one test for "does this code or name say egg?". Whole words only: EGGPLANT, أبيض, بيضاء are not eggs.
const EGG_CODE = /(^|[^A-Z])(EGGS?|OMELETTE|SHAKSHOUKA)(?![A-Z])/;
const EGG_AR = /(^|[^ء-ي])(?:و|ف)?(?:ال|بال|لل|ب|ل)?(?:بيض(?:ة|ه|تين|تان|ات)?|صفار|[أا]ومليت|شكشوك[ةه])(?![ء-ي])/;

export const isEggText = (text) => {
  const value = String(text || '');
  return EGG_CODE.test(value.toUpperCase()) || EGG_AR.test(value);
};

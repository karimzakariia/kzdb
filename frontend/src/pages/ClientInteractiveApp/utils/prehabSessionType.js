const LEG_CODE = /SQUAT|LEG_|LUNGE|DEADLIFT|HIP_|CALF|GLUTE|HAMSTRING/;

/** Which warm-up routine today's session needs: from its code and name, else its exercises. */
export function resolvePrehabSessionType(session) {
  const label = `${session?.sessionCode || ''} ${session?.title || ''}`;
  if (/full|كامل/i.test(label)) return 'FULL_BODY';
  if (/leg|lower|squat|رجل|أرجل|ارجل|سفلي/i.test(label)) return 'LOWER';
  if (/upper|push|pull|chest|back|shoulder|علوي|دفع|سحب|صدر|ظهر|كتف/i.test(label)) return 'UPPER';
  const exercises = session?.exercises || [];
  const legs = exercises.filter((ex) => LEG_CODE.test(String(ex.code || ex.id || '').toUpperCase())).length;
  return exercises.length > 0 && legs * 2 >= exercises.length ? 'LOWER' : 'UPPER';
}

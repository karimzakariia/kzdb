// B26-B (K9): the customers list's cardio label — one shared wording for
// the list and the drawer, so a client with a published plan is never
// called "pending" again.
//
// The list used to print "0 جلسات (مُعلق)" for a client whose published
// plan has cardio, while a client with no plan at all showed 3 sessions.
// The number now comes from the published plan (see
// resolveClientCardioSummary in the client controller); the label only
// describes what that number means: sessions, steps only, no cardio, or
// no plan yet — never "pending".

export function resolveCardioSessionsLabel({ sessions, stepsTarget, strategy, hasPlan } = {}) {
  const n = Number(sessions);
  if (!hasPlan) return 'لم يحدد بعد';
  if (Number.isFinite(n) && n > 0) return `${n} جلسات / أسبوع`;
  if (stepsTarget || strategy === 'STEPS_ONLY' || strategy === 'NO_ADDITIONAL_CARDIO') {
    return 'خطوات فقط';
  }
  return 'بدون كارديو';
}

/**
 * B28 (P10 / C4): one shared resolver for the client's goal in Arabic.
 *
 * The goal used to be re-spelled in three places (coach editor, plan PDF,
 * client profile) and each one fell back to "نزول دهون ووزن" whenever the
 * engine's `effective_goal` was empty — which it always is for a direct
 * recomposition goal, because `effective_goal` only records a redirect.
 * The engine always writes `resolved_goal`, so callers must resolve from
 * `effective_goal || resolved_goal || primary_goal` and spell the result
 * through this one function. Unknown / empty values return null so the
 * caller — never this helper — decides what "missing" looks like.
 */

const GOAL_LABELS = {
  FAT_LOSS: 'نزول دهون ووزن',
  BODY_RECOMPOSITION: 'نزول دهون مع شد وبناء عضل',
  MUSCLE_GAIN: 'زيادة عضل ووزن',
  HYPERTROPHY: 'زيادة الكتلة العضلية والقوة البدنية',
  COACH_DECIDES: 'الهدف اللي حدده الكوتش ليك',
};

export function resolveGoalLabelAr(goal) {
  if (goal === null || goal === undefined) return null;
  const str = String(goal).trim();
  if (!str) return null;
  const upper = str.toUpperCase();
  // Canonical engine codes and intake ids, in any casing.
  if (upper === 'BODY_RECOMPOSITION' || upper === 'RECOMPOSITION' || upper.includes('RECOMP')) {
    return GOAL_LABELS.BODY_RECOMPOSITION;
  }
  if (upper === 'FAT_LOSS' || upper === 'FATLOSS') return GOAL_LABELS.FAT_LOSS;
  if (upper === 'MUSCLE_GAIN' || upper === 'MUSCLEGAIN') return GOAL_LABELS.MUSCLE_GAIN;
  if (upper === 'HYPERTROPHY') return GOAL_LABELS.HYPERTROPHY;
  if (upper === 'COACH_DECIDES') return GOAL_LABELS.COACH_DECIDES;

  // Already-Arabic labels pass through unchanged, so a stored full label
  // is never re-shortened. Recomposition first: its wording contains
  // "نزول دهون" too, and must not be mistaken for plain fat loss.
  // ("خسارة دهون / تنشيف" spellings are deliberately NOT mapped here:
  // the plan PDF keeps its own longer wording for them, and the editor
  // shows the plain intake wording instead.)
  if (str.includes('شد وبناء عضل')) return GOAL_LABELS.BODY_RECOMPOSITION;
  if (str.includes('إعادة تشكيل')) return GOAL_LABELS.BODY_RECOMPOSITION;
  if (str.includes('زيادة الكتلة العضلية')) return GOAL_LABELS.HYPERTROPHY;
  if (str.includes('بناء عضلي')) return GOAL_LABELS.MUSCLE_GAIN;
  if (str.includes('نزول دهون ووزن')) return GOAL_LABELS.FAT_LOSS;
  if (str.includes('زيادة عضل ووزن')) return GOAL_LABELS.MUSCLE_GAIN;

  return null;
}

/**
 * Resolve the goal label from the several places it can live, in priority
 * order: the engine redirect, the engine resolved goal (always present and
 * the source of truth — a stored label baked by the old bug must not win
 * over it), then an already-computed label, then the stored primary goal.
 */
export function resolveGoalLabelFromSources(sources = {}) {
  const candidates = [
    sources.effective_goal,
    sources.resolved_goal,
    sources.goal_label,
    sources.primary_goal,
  ];
  for (const candidate of candidates) {
    const label = resolveGoalLabelAr(candidate);
    if (label) return label;
  }
  return null;
}

/**
 * B29 (P3 / C4): the review badge only knows three goal types, so the
 * canonical label maps to one of them. A lean bulk has no canonical
 * label (the label resolver returns null for it on purpose), but it is
 * a muscle-gain goal for the badge. Unknown / empty values return null
 * so the caller — never this helper — decides what "missing" looks like.
 */
export function resolveGoalTypeAr(goal) {
  if (goal === null || goal === undefined) return null;
  const str = String(goal).trim();
  if (!str) return null;
  const upper = str.toUpperCase();
  if (upper === 'LEAN_BULK' || upper.includes('LEAN_BULK')) return 'BULKING';
  const label = resolveGoalLabelAr(goal);
  if (label === GOAL_LABELS.BODY_RECOMPOSITION) return 'RECOMP';
  if (label === GOAL_LABELS.MUSCLE_GAIN || label === GOAL_LABELS.HYPERTROPHY) return 'BULKING';
  if (label === GOAL_LABELS.FAT_LOSS) return 'CUTTING';
  return null;
}

export default resolveGoalLabelAr;

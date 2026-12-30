import { useEffect, useState } from 'react';
import { API_BASE } from '../../../config/api.js';

const codeOf = (v) => String(v || '').toUpperCase().trim();

/**
 * A plan exercise carries its code and names but not always its muscle or
 * equipment: read those from the exercise library when the video opens.
 */
export function useCatalogExercise(exercise) {
  const [catalog, setCatalog] = useState(null);
  const open = Boolean(exercise);
  useEffect(() => {
    if (!open || catalog) return undefined;
    let cancelled = false;
    Promise.resolve(fetch(`${API_BASE}/api/v1/exercises`))
      .then((res) => (res?.ok ? res.json() : null))
      .then((data) => { if (!cancelled && Array.isArray(data?.exercises)) setCatalog(data.exercises); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [open, catalog]);

  if (!exercise) return null;
  const code = codeOf(exercise.code || exercise.id);
  const entry = catalog?.find((e) => codeOf(e.id) === code || codeOf(e.code) === code
    || (e.aliases || []).some((a) => codeOf(a) === code));
  if (!entry) return exercise;
  return {
    ...exercise,
    muscle_group: exercise.muscle_group || entry.muscle_group,
    muscle_ar: exercise.muscle_ar || entry.muscle_ar,
    equipment: exercise.equipment || entry.equipment,
    equipment_ar: exercise.equipment_ar || entry.equipment_ar,
  };
}

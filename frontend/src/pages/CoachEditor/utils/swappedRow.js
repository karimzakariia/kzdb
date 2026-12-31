/** The editor row after the coach replaces its exercise: the dose stays, the movement's own fields do not. */
export function swappedRow(oldEx, targetEx, { id, code, names }, sessionRows = []) {
  const {
    // The engine's held / review marks no longer describe the filled row.
    held_for_review: _h, held_note_ar: _n, coach_action_ar: _a, needs_coach_review: _r, coach_review_reason_ar: _c,
    // Every other field below describes the replaced movement, and a reader would show it.
    video_url: _v1, video_id: _v2, videoUrl: _v3, videoId: _v4, youtube_url: _v5, demo_url: _v6,
    cues: _t1, cues_ar: _t2, safety_note: _t3, mistakes: _t4, mistakes_ar: _t5,
    muscle: _m1, muscle_ar: _m2, muscle_group: _m3, target_muscle: _m4, target_muscle_ar: _m5,
    primary_muscle: _m6, secondary_muscles: _m7, equipment_ar: _e, isCompound: _i,
    substitute: _s1, alternative: _s2, alternative_ar: _s3, swap_name: _s4, images: _g1, thumbnail_url: _g2,
    ...kept
  } = oldEx;
  const safetyNote = targetEx.safety_tip_ar || targetEx.safetyNote || 'أداء محكوم مع عزل المفاصل';
  // Two rows of one session never share an id.
  const taken = sessionRows.some((row) => row !== oldEx && row.id === id);
  return {
    ...kept,
    id: taken ? `${id}_${sessionRows.indexOf(oldEx)}` : id,
    code,
    name: names.nameEn,
    name_ar: names.nameAr,
    name_en: names.nameEn,
    equipment: targetEx.equipment || oldEx.equipment,
    equipment_ar: targetEx.equipment_ar || '',
    muscle_group: targetEx.muscle_group === 'GENERAL' ? '' : targetEx.muscle_group || '',
    muscle_ar: targetEx.muscle_ar || '',
    safetyNote,
    cues_ar: safetyNote,
    mistakes_ar: '',
    profile: targetEx.profile || targetEx.mechanics || oldEx.profile,
    // Its own video or none: no video hides the button.
    video_url: targetEx.video_url || (targetEx.video_id ? `https://www.youtube.com/watch?v=${targetEx.video_id}` : ''),
    image_stretch: targetEx.image_stretch || `/exercises/${code}/0.jpg`,
    image_contraction: targetEx.image_contraction || `/exercises/${code}/1.jpg`,
  };
}

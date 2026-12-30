/** One canonical client code: no leading '#' or "client-" prefix. */
export function cleanClientCode(value) {
  return String(value || '').replace(/^#+/, '').replace(/^client[-_]?/i, '').trim();
}

/** A coach previewing the client app keeps the coach session in z_coach_user. */
export function isCoachPreview() {
  try {
    return Boolean(localStorage.getItem('z_coach_user'));
  } catch {
    return false;
  }
}

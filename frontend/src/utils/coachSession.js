// B26-B (K8): the coach session a client preview must never destroy.
//
// A coach logs in (token + user), then previews a client: the client login
// overwrites the shared `token`/`user` keys with the CLIENT identity, but
// the coach login also wrote the same identity under `z_auth_token` /
// `z_coach_user` (ClientLogin.jsx). Those two keys are the preserved coach
// session. The route guard used to read only `user.role`, so every staff
// route after a preview sent the coach to /client/today and the coach
// dashboard became unreachable — the only way back was logging in again
// in a fresh tab.
//
// These helpers are pure and take the storage object, so node:test can
// drive them with an in-memory store. Nothing here clears the client keys:
// the client view still knows its client after a restore.

const COACH_ROLES = new Set(['ADMIN', 'COACH']);

function isCoachUser(user) {
  return Boolean(user && typeof user === 'object' && COACH_ROLES.has(user.role));
}

/**
 * The preserved coach session, or null when no complete staff session is
 * stored. A stored CLIENT, a half-preserved pair, or an unparseable user
 * is not a coach session.
 */
export function readCoachSession(storage) {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store) return null;
  const token = store.getItem('z_auth_token');
  const userStr = store.getItem('z_coach_user');
  if (!token || !userStr) return null;
  let user = null;
  try {
    user = JSON.parse(userStr);
  } catch {
    return null;
  }
  if (!isCoachUser(user)) return null;
  return { user, token };
}

export function hasCoachSession(storage) {
  return readCoachSession(storage) !== null;
}

/**
 * Puts the preserved coach identity back into the shared keys, so the
 * coach dashboard is reachable again. Returns false when there is no
 * preserved session to restore. The coach keys and every client key are
 * left untouched.
 */
export function restoreCoachSession(storage) {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store) return false;
  const session = readCoachSession(store);
  if (!session) return false;
  store.setItem('token', session.token);
  store.setItem('user', JSON.stringify(session.user));
  return true;
}

/**
 * What a staff-guarded route does with the current identity.
 * Returns one of 'render' | 'restore-coach' | 'client-today' | 'login' | 'home'.
 *
 * - 'restore-coach': the current identity is a CLIENT, the route is staff
 *   only, but a coach session is preserved — the guard restores it and
 *   renders the staff page instead of trapping the coach in the client app.
 * - 'client-today': a real client with no coach session behind them.
 * - 'login': nobody is signed in at all.
 * - 'home': a signed-in non-client role outside the allowed list.
 * - 'render': everything else, exactly as the old guard rendered it.
 */
export function decideStaffRoute({ token, user, allowedRoles, coachSession } = {}) {
  if (!token && !user) return 'login';
  if (allowedRoles && allowedRoles.length > 0 && user?.role) {
    if (!allowedRoles.includes(user.role)) {
      if (user.role === 'CLIENT') {
        const preserved = coachSession && coachSession.token
          && isCoachUser(coachSession.user) ? coachSession : null;
        return preserved ? 'restore-coach' : 'client-today';
      }
      return 'home';
    }
  }
  return 'render';
}

/**
 * The client's send queue for meal and workout logs.
 *
 * Storage (kz_offline_queue) is the source of truth, every write goes through
 * one flush at a time, and every log carries a stable action id the server
 * deduplicates on.
 *
 * - No network, 5xx, 401, 429 or a subscription block: the log stays queued.
 * - Any other 4xx: the server will never accept it, so it is marked REJECTED
 *   and not retried.
 * - Only the logs of the signed-in client are ever sent, so a shared device
 *   cannot send one client's logs under another account.
 */
import { API_BASE } from '../../../config/api.js';
import { enqueueOfflineAction, buildSyncHandler, SYNC_STATUS } from '../../../utils/offlineSyncEngine.js';
import { clearCsrfToken } from '../../../utils/csrfToken.js';

export const QUEUE_KEY = 'kz_offline_queue';
export const REJECTED = 'REJECTED';

export function loadQueue() {
  try {
    let raw = localStorage.getItem('kz_offline_queue');
    // Legacy key from before the refactor: move it over without losing data.
    if (!raw) {
      const alt = localStorage.getItem('zcc_client_offline_queue');
      if (alt) {
        raw = alt;
        localStorage.setItem('kz_offline_queue', alt);
        localStorage.removeItem('zcc_client_offline_queue');
      }
    }
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const QUEUE_EVENT = 'kz-queue-changed';

export function saveQueue(queue) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(QUEUE_EVENT));
  } catch {
    // Storage full or blocked: nothing else to do.
  }
}

export function enqueueLog({ actionType, clientId, payload }) {
  const res = enqueueOfflineAction({ queue: loadQueue(), actionType, clientId, payload });
  saveQueue(res.queue);
  return res.enqueued_action;
}

const isWaiting = (a) => a.syncStatus === SYNC_STATUS.PENDING || a.syncStatus === SYNC_STATUS.FAILED;

function classify(status, body) {
  if (!status || status >= 500 || status === 401 || status === 408 || status === 425 || status === 429) return 'keep';
  if (status === 403) {
    if (String(body?.code || '').startsWith('SUBSCRIPTION_')) return 'blocked';
    if (/csrf/i.test(String(body?.error || ''))) return 'csrf';
  }
  if (status >= 400) return 'reject';
  return 'keep';
}

async function sendOne(action) {
  let last = { status: 0, body: null };
  const handler = buildSyncHandler({
    apiBase: API_BASE,
    fetchImpl: async (url, options) => {
      const res = await fetch(url, options);
      const body = await res.json().catch(() => null);
      last = { status: res.status || (res.ok ? 200 : 0), body };
      return { ok: res.ok, status: res.status, json: async () => body };
    },
  });
  const result = await handler(action);
  return { sent: result?.success === true, status: last.status, body: last.body, error: result?.error };
}

let running = Promise.resolve();

/**
 * Sends the waiting logs of one client, oldest first.
 * Returns { queue, results: Map(actionId -> {outcome, body}), blocked }.
 */
export function flushQueue(clientId) {
  const run = running.then(() => doFlush(clientId));
  running = run.catch(() => {});
  return run;
}

async function doFlush(clientId) {
  const results = new Map();
  let blocked = null;
  if (!clientId || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return { queue: loadQueue(), results, blocked };
  }
  const mine = loadQueue().filter((a) => a.clientId === clientId && isWaiting(a));
  for (const action of mine) {
    let res = await sendOne(action);
    if (!res.sent && classify(res.status, res.body) === 'csrf') {
      // The token is bound to the network address: fetch a fresh one once.
      clearCsrfToken();
      res = await sendOne(action);
    }
    const kind = res.sent ? 'sent' : classify(res.status, res.body);
    results.set(action.actionId, { outcome: kind, body: res.body, error: res.error });
    // Re-read: the client may have added logs while this one was in flight.
    const queue = loadQueue();
    if (kind === 'sent') {
      saveQueue(queue.filter((a) => a.actionId !== action.actionId));
      continue;
    }
    saveQueue(queue.map((a) => (a.actionId === action.actionId
      ? {
        ...a,
        syncStatus: kind === 'reject' ? REJECTED : SYNC_STATUS.FAILED,
        retryCount: (a.retryCount || 0) + 1,
        errorMessage: res.error || 'SYNC_NOT_ACKNOWLEDGED',
      }
      : a)));
    if (kind === 'reject') continue;
    if (kind === 'blocked') blocked = res.body;
    // Keep the order: the rest waits for the next try.
    break;
  }
  return { queue: loadQueue(), results, blocked };
}

export function removeAction(actionId) {
  saveQueue(loadQueue().filter((a) => a.actionId !== actionId));
}

/** On logout only unsent logs stay, each still owned by its client. */
export function keepOnlyUnsent() {
  saveQueue(loadQueue().filter(isWaiting));
}

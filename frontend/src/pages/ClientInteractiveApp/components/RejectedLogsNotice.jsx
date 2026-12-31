import React, { useEffect, useState } from 'react';
import { loadQueue, removeAction, QUEUE_EVENT, REJECTED } from '../utils/clientOfflineQueue.js';
import { cleanClientCode } from '../utils/clientIdentity.js';

const mine = () => {
  const code = cleanClientCode(localStorage.getItem('kz_client_code'));
  return loadQueue().filter((a) => a.syncStatus === REJECTED && a.clientId === code);
};

const describe = (action) => (action.actionType === 'CHECK_MEAL'
  ? `وجبة: ${action.payload?.mealTitle || ''}`
  : `تمرين: ${action.payload?.session_title || ''}`);

/** A log the server refused is never sent again: the client is told instead of losing it silently. */
export default function RejectedLogsNotice() {
  const [refused, setRefused] = useState(mine);
  useEffect(() => {
    const read = () => setRefused(mine());
    window.addEventListener(QUEUE_EVENT, read);
    return () => window.removeEventListener(QUEUE_EVENT, read);
  }, []);
  if (refused.length === 0) return null;
  return (
    <div role="alert" style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '12px', padding: '10px 12px', fontSize: '0.74rem', color: '#991B1B', lineHeight: 1.7 }}>
      <strong style={{ display: 'block' }}>لم يُسجَّل عند الكوتش (رفضه الخادم):</strong>
      {refused.map((action) => (
        <div key={action.actionId}>
          {describe(action)} — {new Date(action.timestamp).toLocaleDateString('ar-EG')}
        </div>
      ))}
      <button type="button" onClick={() => refused.forEach((a) => removeAction(a.actionId))} style={{ marginTop: '6px', background: '#FFFFFF', border: '1px solid #FECACA', borderRadius: '8px', padding: '4px 12px', fontSize: '0.72rem', fontWeight: 800, color: '#991B1B', cursor: 'pointer' }}>
        حسناً
      </button>
    </div>
  );
}

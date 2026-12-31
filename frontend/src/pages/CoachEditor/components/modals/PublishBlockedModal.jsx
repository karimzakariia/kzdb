import React from 'react';
import { arabizeExerciseCodes } from '../../utils/arabicCodes.js';

/**
 * The server refused to save or publish. Either the client could not be served this plan
 * (PLAN_NOT_SERVABLE, nothing to override), or some slots are still empty (HELD_SLOTS_UNFILLED:
 * the coach is warned and may go on without them), or some exercises have no sets or reps
 * (DOSE_MISSING, found by the editor itself: same choice).
 */
export default function PublishBlockedModal({ block, onClose, onPublishWithout }) {
  if (!block) return null;
  const held = block.code === 'HELD_SLOTS_UNFILLED';
  const dose = block.code === 'DOSE_MISSING';
  const rows = dose
    ? block.rows.map((row) => `اليوم ${row.day} — ${row.name}${row.weeks.length ? ` (أسابيع ${row.weeks.join('، ')})` : ''}`)
    : held
      ? block.heldSlots.map((slot) => [slot.day, slot.name, slot.reason_ar].filter(Boolean).join(' — '))
      : block.issues.map((issue) => issue.message_ar || issue.code);
  const buttonStyle = { flex: 1, padding: '9px 12px', borderRadius: '9999px', fontWeight: 800, fontSize: '12px', cursor: 'pointer' };
  return (
    <div
      dir="rtl"
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 99998, padding: '16px' }}
    >
      <div
        role="alertdialog"
        aria-label="لم يتم النشر"
        onClick={(e) => e.stopPropagation()}
        style={{ background: '#FFFFFF', borderRadius: '24px', maxWidth: '480px', width: '100%', maxHeight: '85vh', overflowY: 'auto', padding: '18px 20px', boxSizing: 'border-box' }}
      >
        <strong style={{ display: 'block', fontSize: '14px', color: '#991B1B', marginBottom: '8px' }}>
          {dose ? 'فيه تمارين من غير جولات أو تكرارات' : held ? 'فيه خانات تمارين لسه فاضية' : 'لم يتم الحفظ: العميل مش هيقدر يشوف الخطة بالشكل ده'}
        </strong>
        {block.message && <p style={{ fontSize: '12px', color: '#334155', lineHeight: 1.6, margin: '0 0 8px 0' }}>{block.message}</p>}
        <ul style={{ fontSize: '12px', color: '#334155', lineHeight: 1.8, margin: '0 0 14px 0', paddingInlineStart: '18px' }}>
          {rows.map((row, index) => <li key={index}>{arabizeExerciseCodes(row)}</li>)}
        </ul>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button type="button" onClick={onClose} style={{ ...buttonStyle, border: '1px solid #CBD5E1', background: '#FFFFFF', color: '#0F172A' }}>
            ارجع للتعديل
          </button>
          {(held || dose) && (
            <button type="button" onClick={onPublishWithout} style={{ ...buttonStyle, border: 'none', background: '#991B1B', color: '#FFFFFF' }}>
              {dose ? (block.isPublish ? 'انشر كده' : 'احفظ كده') : (block.isPublish ? 'انشر بدونها' : 'احفظ بدونها')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

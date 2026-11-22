import React from 'react';

// B34-A: تنبيه أن المعروض مسودة أحدث من الخطة النشطة، حتى لا يظن الكوتش
// أنه يعدل الخطة المنشورة. Extracted from CoachEditor.jsx so the editor
// shell stays under its 500-line modularization guard.
export function CoachEditingDraftNotice() {
  return (
    <div
      data-testid="coach-editing-draft-line"
      dir="rtl"
      style={{
        background: '#FFFAEB',
        border: '1px solid #FEDF89',
        borderRadius: '24px',
        padding: '10px 16px',
        fontSize: '12px',
        fontWeight: 700,
        color: '#B54708',
        boxShadow: '0 1px 3px rgba(16, 24, 40, 0.04)'
      }}
    >
      أنت تراجع مسودة أحدث من الخطة النشطة الحالية — الحفظ والنشر سيطبقان على هذه المسودة، والخطة المنشورة للعميل لن تتغير حتى تنشر المسودة.
    </div>
  );
}

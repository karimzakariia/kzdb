import { useEffect } from 'react';

export const confirmLeaveUnsaved = () => window.confirm('فيه تعديلات لسه ما اتحفظتش. تسيب الصفحة من غير حفظ؟');

let unsaved = false;
/** For buttons that call navigate(): true when it is fine to leave. */
export const confirmNavigation = () => !unsaved || confirmLeaveUnsaved();

/** Warns before losing unsaved edits: closing or reloading the tab, and links inside the app. */
export function useUnsavedGuard(dirty) {
  useEffect(() => {
    if (!dirty) return undefined;
    unsaved = true;
    const onBeforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    const onClick = (event) => {
      const link = event.target.closest?.('a[href]');
      // New tabs, downloads and in-page anchors keep the editor open.
      if (!link || link.target === '_blank' || link.hasAttribute('download')) return;
      if (link.getAttribute('href').startsWith('#') || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (confirmLeaveUnsaved()) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      unsaved = false;
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty]);
}

'use client';
import { useCallback, useEffect, useRef } from 'react';

import { useEditorStore } from '../store/editorStore';

export interface UseAutoSaveOptions {
  interval?: number;
  enabled?: boolean;
  onSave?: () => void;
  onError?: (error: Error) => void;
}

/** Save the current document locally without tying unmount cleanup to every edit. */
export const useAutoSave = (options: UseAutoSaveOptions = {}) => {
  const { interval = 30, enabled = true } = options;
  const callbacks = useRef(options);
  callbacks.current = options;
  const lastSaved = useEditorStore((state) => state.lastSaved);
  const save = useCallback(() => {
    const saved = useEditorStore.getState().saveToLocalStorage();
    if (saved) callbacks.current.onSave?.();
    else callbacks.current.onError?.(new Error('Your browser could not save this document. Export a JSON copy to keep your changes.'));
    return saved;
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const saveIfDirty = () => { if (useEditorStore.getState().isDirty) save(); };
    const timer = window.setInterval(saveIfDirty, interval * 1000);
    const protect = (event: BeforeUnloadEvent) => {
      if (useEditorStore.getState().isDirty && !save()) {
        event.preventDefault(); event.returnValue = '';
      }
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') saveIfDirty(); };
    const protectNavigation = (event: Event) => {
      if (useEditorStore.getState().isDirty && !save()) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    const protectLink = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (target && !event.defaultPrevented && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) protectNavigation(event);
    };
    window.addEventListener('beforeunload', protect);
    window.addEventListener('provacx:before-workspace-change', protectNavigation);
    document.addEventListener('click', protectLink, true);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('beforeunload', protect);
      window.removeEventListener('provacx:before-workspace-change', protectNavigation);
      document.removeEventListener('click', protectLink, true);
      document.removeEventListener('visibilitychange', onVisibility);
      saveIfDirty();
    };
  }, [enabled, interval, save]);
  return { save, lastSaved: lastSaved ? new Date(lastSaved).getTime() : 0 };
};
export default useAutoSave;

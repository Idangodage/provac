/**
 * The editor's right panel width, resizable by its left edge: one width for Properties (320 px at first) and one for
 * the Auto route review (400 px at first, room for its tiles), each kept in the browser as a convenience. Drag the edge,
 * or focus it and use the arrow keys; a double click puts the default back.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';

export type RightPanelMode = 'properties' | 'review';

const KEY = 'provacx.rightPanel.widths';
export const RIGHT_PANEL_DEFAULTS: Readonly<Record<RightPanelMode, number>> = { properties: 320, review: 400 };
export const RIGHT_PANEL_MIN = 280;
export const RIGHT_PANEL_MAX = 640;
const STEP = 16;

export const clampRightPanelWidth = (width: number) => Math.round(Math.max(RIGHT_PANEL_MIN, Math.min(RIGHT_PANEL_MAX, width)));

function read(): Record<RightPanelMode, number> {
  try {
    const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(KEY);
    const value = raw ? JSON.parse(raw) as Partial<Record<RightPanelMode, unknown>> : {};
    const pick = (mode: RightPanelMode) => (typeof value[mode] === 'number' ? clampRightPanelWidth(value[mode] as number) : RIGHT_PANEL_DEFAULTS[mode]);
    return { properties: pick('properties'), review: pick('review') };
  } catch {
    return { ...RIGHT_PANEL_DEFAULTS };
  }
}

function write(widths: Record<RightPanelMode, number>): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(widths));
  } catch {
    // A convenience only: without storage the width lasts for the page.
  }
}

export function useRightPanelWidth(mode: RightPanelMode) {
  const [widths, setWidths] = useState<Record<RightPanelMode, number>>(() => ({ ...RIGHT_PANEL_DEFAULTS }));
  // Read after mount (the server render has no storage).
  useEffect(() => { setWidths(read()); }, []);
  const set = useCallback((width: number, save: boolean) => {
    setWidths((current) => {
      const next = { ...current, [mode]: clampRightPanelWidth(width) };
      if (save) write(next);
      return next;
    });
  }, [mode]);
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);
  const width = widths[mode];

  const startResize = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    let latest = startWidth;
    let frame = 0;
    const move = (pointer: PointerEvent) => {
      // The panel is on the right: the edge going left widens it.
      latest = clampRightPanelWidth(startWidth + (startX - pointer.clientX));
      if (!frame) frame = window.requestAnimationFrame(() => { frame = 0; set(latest, false); });
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      if (frame) window.cancelAnimationFrame(frame);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      cleanup.current = null;
      set(latest, true);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    cleanup.current = stop;
  }, [width, set]);

  const onKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'ArrowLeft') set(width + STEP, true);
    else if (event.key === 'ArrowRight') set(width - STEP, true);
    else if (event.key === 'Home') set(RIGHT_PANEL_DEFAULTS[mode], true);
    else return;
    event.preventDefault();
  }, [width, set, mode]);

  const reset = useCallback(() => set(RIGHT_PANEL_DEFAULTS[mode], true), [set, mode]);
  return { width, startResize, onKeyDown, reset };
}

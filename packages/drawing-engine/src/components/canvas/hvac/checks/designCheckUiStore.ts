/**
 * How the user wants the design checks shown: notes (advisories) on the drawing or only in the list, markers on the
 * drawing at all, and which levels the list shows. Kept in the browser as a convenience (a private window starts
 * from the defaults: errors and warnings on the drawing, notes in the list). Also the element just gone to, which the
 * drawing's marker layer pulses (not kept).
 */
import { create } from 'zustand';

import type { HvacElement } from '../../../../types';
import { requestFrameModel } from '../viewFrameRequest';

import { elementBounds, grownBounds, type MarkerLevel } from './designCheckMarkers';

const KEY = 'provacx.designChecks.ui';

export interface DesignCheckUiState {
  showNotes: boolean;
  showOnDrawing: boolean;
  levels: Record<MarkerLevel, boolean>;
  /** The element just gone to (the marker layer pulses it for a moment). */
  pulse: { elementId: string; at: number } | null;
  /** The Design checks panel is open (else its pill shows); anything may open it (the applied toast's Review checks). */
  panelOpen: boolean;
  setShowNotes: (value: boolean) => void;
  setShowOnDrawing: (value: boolean) => void;
  toggleLevel: (level: MarkerLevel) => void;
  requestPulse: (elementId: string) => void;
  setPanelOpen: (open: boolean) => void;
}

type Stored = Pick<DesignCheckUiState, 'showNotes' | 'showOnDrawing' | 'levels'>;
const DEFAULTS: Stored = { showNotes: false, showOnDrawing: true, levels: { error: true, warning: true, advisory: true } };

function read(): Stored {
  try {
    const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const value = JSON.parse(raw) as Partial<Stored>;
    return {
      showNotes: typeof value.showNotes === 'boolean' ? value.showNotes : DEFAULTS.showNotes,
      showOnDrawing: typeof value.showOnDrawing === 'boolean' ? value.showOnDrawing : DEFAULTS.showOnDrawing,
      levels: { ...DEFAULTS.levels, ...(value.levels ?? {}) },
    };
  } catch {
    return DEFAULTS;
  }
}

function write(state: Stored): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // A convenience only: without storage the choice lasts for the page.
  }
}

export const useDesignCheckUiStore = create<DesignCheckUiState>((set, get) => {
  const save = (next: Partial<Stored>) => {
    set(next);
    const { showNotes, showOnDrawing, levels } = get();
    write({ showNotes, showOnDrawing, levels });
  };
  return {
    ...read(),
    pulse: null,
    panelOpen: false,
    setShowNotes: (value) => save({ showNotes: value }),
    setShowOnDrawing: (value) => save({ showOnDrawing: value }),
    toggleLevel: (level) => save({ levels: { ...get().levels, [level]: !get().levels[level] } }),
    requestPulse: (elementId) => set({ pulse: { elementId, at: Date.now() } }),
    setPanelOpen: (open) => set({ panelOpen: open }),
  };
});

/** Takes the plan to an element (framed with room round it, clear of a panel `insetRightPx` wide) and pulses it. */
export function goToElement(element: HvacElement, minSpanMm = 2500, insetRightPx = 0): void {
  requestFrameModel({ ...grownBounds(elementBounds(element), minSpanMm), insetRightPx });
  useDesignCheckUiStore.getState().requestPulse(element.id);
}

/** Takes the plan to a point (a proposed route's fault: nothing is in the drawing there yet to pulse). */
export function goToPoint(point: { x: number; y: number }, spanMm = 4000): void {
  requestFrameModel({ ...grownBounds({ minX: point.x, minY: point.y, maxX: point.x, maxY: point.y }, spanMm), insetRightPx: 0 });
}

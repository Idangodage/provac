/**
 * How the user wants the design checks shown: notes (advisories) on the drawing or only in the list, markers on the
 * drawing at all, and which levels the list shows. Kept in the browser as a convenience (a private window starts
 * from the defaults: errors and warnings on the drawing, notes in the list).
 */
import { create } from 'zustand';

import type { MarkerLevel } from './designCheckMarkers';

const KEY = 'provacx.designChecks.ui';

export interface DesignCheckUiState {
  showNotes: boolean;
  showOnDrawing: boolean;
  levels: Record<MarkerLevel, boolean>;
  setShowNotes: (value: boolean) => void;
  setShowOnDrawing: (value: boolean) => void;
  toggleLevel: (level: MarkerLevel) => void;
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
    setShowNotes: (value) => save({ showNotes: value }),
    setShowOnDrawing: (value) => save({ showOnDrawing: value }),
    toggleLevel: (level) => save({ levels: { ...get().levels, [level]: !get().levels[level] } }),
  };
});

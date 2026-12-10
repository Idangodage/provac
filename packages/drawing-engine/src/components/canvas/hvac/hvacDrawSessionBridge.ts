/**
 * Lightweight transient bridge between the active canvas drawing hooks
 * (`useDuctTool`, `useRefrigerantPipeTool`, `drainDrawSession`) and chrome
 * outside `DrawingCanvas` (`HvacDrawBar`, `SmartPortOverlay`, `UnitDesignPanel`).
 *
 * Keeps `SmartDrawingEditor` and `DrawingCanvas` decoupled while giving any UI
 * surface 1-click port launches, open-end continuation, and inline length/undo/
 * finish controls during active drawing.
 */
import { create } from 'zustand';

import type { SmartPortLaunch } from './equipmentConnectionState';

export interface ActiveDraftBridgeState {
  domain: 'duct' | 'refrigerant' | 'drain' | null;
  started: boolean;
  /** Live numeric characters typed directly on the keyboard during drawing ("1250"). */
  typedLength: string;
  /** Current elevation/clear-bottom (mm) of the active drawing cursor, when applicable. */
  elevationMm: number | null;
}

export interface HvacDrawBridgeHandlers {
  launchSmartPort: (launch: SmartPortLaunch) => boolean;
  extendDuctRun: (runId: string, end: 'start' | 'end') => boolean;
  appendDraftLength: (lengthMm: number) => boolean;
  undoDraftStep: () => void;
  finishDraft: () => void;
  cancelDraft: () => void;
  setDraftElevation: (elevationMm: number) => void;
  placeRefrigerantBranchKit: () => void;
}

interface HvacDrawSessionStore extends ActiveDraftBridgeState {
  handlers: HvacDrawBridgeHandlers | null;
  setDraftState: (next: Partial<ActiveDraftBridgeState>) => void;
  resetDraftState: () => void;
  registerHandlers: (handlers: HvacDrawBridgeHandlers | null) => void;
}

const INITIAL_DRAFT_STATE: ActiveDraftBridgeState = {
  domain: null,
  started: false,
  typedLength: '',
  elevationMm: null,
};

export const useHvacDrawSessionStore = create<HvacDrawSessionStore>((set) => ({
  ...INITIAL_DRAFT_STATE,
  handlers: null,
  setDraftState: (next) =>
    set((state) => {
      const updated = { ...state, ...next };
      if (
        updated.domain === state.domain &&
        updated.started === state.started &&
        updated.typedLength === state.typedLength &&
        updated.elevationMm === state.elevationMm
      ) {
        return state;
      }
      return updated;
    }),
  resetDraftState: () => set(INITIAL_DRAFT_STATE),
  registerHandlers: (handlers) => set({ handlers }),
}));

export function launchSmartPort(launch: SmartPortLaunch): boolean {
  return useHvacDrawSessionStore.getState().handlers?.launchSmartPort(launch) ?? false;
}

export function extendDuctRun(runId: string, end: 'start' | 'end' = 'end'): boolean {
  return useHvacDrawSessionStore.getState().handlers?.extendDuctRun(runId, end) ?? false;
}

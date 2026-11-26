/**
 * Transient Auto route preview state (ducts / gas / liquid / condensate) shared by the
 * toolbar action, the plan overlays, the 3D preview and the properties panel.
 * Never persisted and never part of undo history: only Apply commits (one
 * store command).
 */
import { create } from 'zustand';

import type { AutoRouteServices, UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import type { CondensateGenerationResult } from './condensateGenerator';

export interface CondensateProgress {
  stage: string;
  completed: number;
  total: number;
  /** For the progress bar (autoRouteProgress.ts): the share of the run's time gone, redrawn about four times a second. */
  fraction?: number;
  /** About how long is left (ms); null until the estimate has settled. */
  timeLeftMs?: number | null;
}

export interface AutoRouteSignatures {
  /** Refrigerant source signature (autoRouteSourceSignature) at generation time. */
  refrigerant: string | null;
  /** Condensate source signature at generation time. */
  condensate: string | null;
  /** Duct source signature (the drawing and the duct settings) at generation time. */
  ducts: string | null;
  /** The building's routing key at generation time (null: routed without a building). */
  building?: string | null;
}

/** What the last Apply did, for the toast that offers Undo (the parts in words: "32 duct runs for 3 units"). */
export interface AutoRouteApplied {
  at: number;
  parts: string[];
  /** The parts left out, in words, when only the complete ones were applied. */
  leftOut: string | null;
  /** The faults it took with it (routeFaults.ts). */
  faults?: number;
}

export interface CondensatePreviewState {
  /** The whole Auto route proposal (every ticked service). */
  unified: UnifiedAutoRouteResult | null;
  /** Condensate part of the proposal (read by the condensate overlay and panel). */
  result: CondensateGenerationResult | null;
  signatures: AutoRouteSignatures | null;
  running: boolean;
  progress: CondensateProgress | null;
  message: string | null;
  /** Refrigerant hop proposals the user approved (by proposal key). */
  approvedHopKeys: string[];
  highlightUnitId: string | null;
  /** The last Apply (kept after the preview is cleared, until the next run starts). */
  applied: AutoRouteApplied | null;
  /** The proposal being worked out otherwise (its ducts' insulation switched), in words; Apply waits for it. */
  reworking: string | null;
  setReworking: (reworking: string | null) => void;
  setRunning: (progress: CondensateProgress | null) => void;
  setUnified: (unified: UnifiedAutoRouteResult | null, signatures: AutoRouteSignatures | null) => void;
  /** The proposal so far, while the run goes on: the overlays show it; Apply waits for setUnified. */
  setPartial: (unified: UnifiedAutoRouteResult) => void;
  setMessage: (message: string | null) => void;
  toggleHop: (key: string) => void;
  setHighlightUnit: (unitId: string | null) => void;
  setApplied: (applied: AutoRouteApplied | null) => void;
  clear: () => void;
}

export const useCondensatePreviewStore = create<CondensatePreviewState>((set) => ({
  unified: null,
  result: null,
  signatures: null,
  running: false,
  progress: null,
  message: null,
  approvedHopKeys: [],
  highlightUnitId: null,
  applied: null,
  reworking: null,
  setReworking: (reworking) => set({ reworking }),
  // A new run puts the last Apply's toast away.
  setRunning: (progress) => set(progress !== null ? { running: true, progress, applied: null } : { running: false, progress }),
  setUnified: (unified, signatures) => set({
    unified,
    result: unified?.condensate ?? null,
    signatures,
    running: false,
    progress: null,
    approvedHopKeys: [],
  }),
  setPartial: (unified) => set({ unified, result: unified.condensate, signatures: null }),
  setMessage: (message) => set({ message }),
  toggleHop: (key) => set((state) => ({
    approvedHopKeys: state.approvedHopKeys.includes(key)
      ? state.approvedHopKeys.filter((candidate) => candidate !== key)
      : [...state.approvedHopKeys, key],
  })),
  setHighlightUnit: (unitId) => set({ highlightUnitId: unitId }),
  setApplied: (applied) => set({ applied }),
  clear: () => set({
    unified: null, result: null, signatures: null, running: false, progress: null, message: null, approvedHopKeys: [], highlightUnitId: null,
  }),
}));

/** The ticked services, remembered for the browser session. */
export const AUTO_ROUTE_SERVICES_STORAGE_KEY = 'provacx.autoRoute.services';

export function readStoredAutoRouteServices(): AutoRouteServices {
  const fallback: AutoRouteServices = { gas: true, liquid: true, condensate: true, supplyDuct: true, returnDuct: true };
  try {
    const raw = typeof window !== 'undefined' ? window.sessionStorage.getItem(AUTO_ROUTE_SERVICES_STORAGE_KEY) : null;
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<AutoRouteServices>;
    return {
      gas: typeof parsed.gas === 'boolean' ? parsed.gas : true,
      liquid: typeof parsed.liquid === 'boolean' ? parsed.liquid : true,
      condensate: typeof parsed.condensate === 'boolean' ? parsed.condensate : true,
      supplyDuct: typeof parsed.supplyDuct === 'boolean' ? parsed.supplyDuct : true,
      returnDuct: typeof parsed.returnDuct === 'boolean' ? parsed.returnDuct : true,
    };
  } catch {
    return fallback;
  }
}

export function storeAutoRouteServices(services: AutoRouteServices): void {
  try {
    window.sessionStorage.setItem(AUTO_ROUTE_SERVICES_STORAGE_KEY, JSON.stringify(services));
  } catch {
    // Storage unavailable (private mode): the ticks simply reset next session.
  }
}

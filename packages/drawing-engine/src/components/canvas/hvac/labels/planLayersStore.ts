/**
 * Which services the plan shows, to read one at a time in a dense building: ducts (with their terminals),
 * refrigerant lines, drains, and the tags (duct sizes, drain falls, levels). The design-check signs have their own
 * switch (designCheckUiStore: showOnDrawing), which the Layers menu shows too. The plan only: 3D shows everything.
 * Kept in the browser as a convenience (a private window starts with every layer on).
 */
import { create } from 'zustand';

export type PlanLayer = 'ducts' | 'refrigerant' | 'drains' | 'tags';

const KEY = 'provacx.planLayers';
const ALL_ON: Record<PlanLayer, boolean> = { ducts: true, refrigerant: true, drains: true, tags: true };

function read(): Record<PlanLayer, boolean> {
  try {
    const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(KEY);
    if (!raw) return ALL_ON;
    const value = JSON.parse(raw) as Partial<Record<PlanLayer, unknown>>;
    return {
      ducts: value.ducts !== false,
      refrigerant: value.refrigerant !== false,
      drains: value.drains !== false,
      tags: value.tags !== false,
    };
  } catch {
    return ALL_ON;
  }
}

interface PlanLayersState {
  layers: Record<PlanLayer, boolean>;
  toggle: (layer: PlanLayer) => void;
  showAll: () => void;
}

export const usePlanLayersStore = create<PlanLayersState>((set, get) => {
  const save = (layers: Record<PlanLayer, boolean>) => {
    set({ layers });
    try {
      window.localStorage.setItem(KEY, JSON.stringify(layers));
    } catch {
      // A convenience only: without storage the choice lasts for the page.
    }
  };
  return {
    layers: read(),
    toggle: (layer) => save({ ...get().layers, [layer]: !get().layers[layer] }),
    showAll: () => save(ALL_ON),
  };
});

/** Whether every plan layer is on (the Layers button shows a dot when some are off). */
export function allLayersOn(layers: Record<PlanLayer, boolean>): boolean {
  return layers.ducts && layers.refrigerant && layers.drains && layers.tags;
}

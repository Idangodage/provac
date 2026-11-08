/**
 * Which services the drawing shows, to read one at a time in a dense building: ducts (with their terminals),
 * refrigerant lines and drains, on the plan and in 3D, and the plan's tags (duct sizes, drain falls, levels); and
 * the building's top: roofs and slabs (see-through or solid in 3D) and the ceilings. The design-check signs have
 * their own switch (designCheckUiStore: showOnDrawing), which the Layers menu shows too.
 * Kept in the browser as a convenience (a private window starts with every layer on).
 */
import { create } from 'zustand';

export type PlanLayer = 'ducts' | 'refrigerant' | 'drains' | 'tags' | 'roof' | 'ceiling';
/** How roofs and slabs draw in 3D: solid (the default) or see-through (the services in the void stay in view). */
export type RoofLook = 'see-through' | 'solid';
/** The Roof button's three choices: the look, or the roof and slab hidden (the Roof & slab layer off). */
export type RoofShow = 'solid' | 'see-through' | 'hidden';

const KEY = 'provacx.planLayers';
// (A new key: the look was see-through by default before 8 November 2026; everyone starts from solid now.)
const LOOK_KEY = 'provacx.roofLook.v2';
const ALL_ON: Record<PlanLayer, boolean> = { ducts: true, refrigerant: true, drains: true, tags: true, roof: true, ceiling: true };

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
      roof: value.roof !== false,
      ceiling: value.ceiling !== false,
    };
  } catch {
    return ALL_ON;
  }
}

function readLook(): RoofLook {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(LOOK_KEY) === 'see-through' ? 'see-through' : 'solid';
  } catch {
    return 'solid';
  }
}

interface PlanLayersState {
  layers: Record<PlanLayer, boolean>;
  roofLook: RoofLook;
  /** The void depth map on the plan (an analysis, not a layer of the drawing: Show all leaves it). */
  voidMap: boolean;
  toggle: (layer: PlanLayer) => void;
  showAll: () => void;
  setRoofLook: (look: RoofLook) => void;
  /** The Roof button: solid, see-through, or hidden (one choice for the look and the Roof & slab layer). */
  setRoofShow: (show: RoofShow) => void;
  setVoidMap: (on: boolean) => void;
}

/** What the Roof button shows as chosen. */
export function roofShowOf(state: Pick<PlanLayersState, 'layers' | 'roofLook'>): RoofShow {
  return state.layers.roof ? state.roofLook : 'hidden';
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
    roofLook: readLook(),
    voidMap: false,
    toggle: (layer) => save({ ...get().layers, [layer]: !get().layers[layer] }),
    showAll: () => save(ALL_ON),
    setVoidMap: (voidMap) => set({ voidMap }),
    setRoofLook: (roofLook) => {
      set({ roofLook });
      try {
        window.localStorage.setItem(LOOK_KEY, roofLook);
      } catch {
        // A convenience only.
      }
    },
    setRoofShow: (show) => {
      if (show === 'hidden') {
        if (get().layers.roof) save({ ...get().layers, roof: false });
        return;
      }
      if (!get().layers.roof) save({ ...get().layers, roof: true });
      get().setRoofLook(show);
    },
  };
});

/** Whether every plan layer is on (the Layers button shows a dot when some are off). */
export function allLayersOn(layers: Record<PlanLayer, boolean>): boolean {
  return layers.ducts && layers.refrigerant && layers.drains && layers.tags && layers.roof && layers.ceiling;
}

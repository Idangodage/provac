/**
 * What the plan's overlays have already put down, for the labels of the others to keep off: the duct size tags
 * (placed by the duct overlay) and the design-check signs (by the checks overlay). Model millimetres; each list is
 * replaced only when it really changes, so a reader re-renders only then.
 */
import { create } from 'zustand';

import type { Point2D } from '../../../../types';
import type { TagBox } from '../duct/ductTagLayout';

export interface PlanMarkerSpot {
  /** Model mm. */
  anchor: Point2D;
  /** On screen (px). */
  radiusPx: number;
}

interface PlanLabelRegistryState {
  ductTags: readonly TagBox[];
  markers: readonly PlanMarkerSpot[];
  setDuctTags: (boxes: readonly TagBox[]) => void;
  setMarkers: (spots: readonly PlanMarkerSpot[]) => void;
}

const sameBoxes = (a: readonly TagBox[], b: readonly TagBox[]) => a.length === b.length && a.every((box, index) => {
  const other = b[index]!;
  return box.centre.x === other.centre.x && box.centre.y === other.centre.y && box.halfAlong === other.halfAlong
    && box.halfAcross === other.halfAcross && box.axis.x === other.axis.x && box.axis.y === other.axis.y;
});
const sameSpots = (a: readonly PlanMarkerSpot[], b: readonly PlanMarkerSpot[]) => a.length === b.length
  && a.every((spot, index) => spot.anchor.x === b[index]!.anchor.x && spot.anchor.y === b[index]!.anchor.y && spot.radiusPx === b[index]!.radiusPx);

export const usePlanLabelRegistry = create<PlanLabelRegistryState>((set, get) => ({
  ductTags: [],
  markers: [],
  setDuctTags: (boxes) => {
    if (!sameBoxes(get().ductTags, boxes)) set({ ductTags: boxes });
  },
  setMarkers: (spots) => {
    if (!sameSpots(get().markers, spots)) set({ markers: spots });
  },
}));

/** A sign's spot as a box a label keeps off. */
export function markerObstacle(spot: PlanMarkerSpot, k: number): TagBox {
  const half = spot.radiusPx / Math.max(k, 1e-6);
  return { centre: spot.anchor, axis: { x: 1, y: 0 }, halfAlong: half, halfAcross: half };
}

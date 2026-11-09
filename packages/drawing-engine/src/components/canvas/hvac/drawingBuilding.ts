/**
 * The drawing's building as Auto route reads it: its routing envelope (building/buildingRouting.ts) from the roof,
 * slab and ceiling parts, the walls and the rooms; null without parts. Kept for the same parts, walls and rooms.
 */
import { useMemo } from 'react';
import { shallow } from 'zustand/shallow';

import { resolveBuilding } from '../../../building/buildingModel';
import { buildingRoutingOf, type BuildingRouting } from '../../../building/buildingRouting';
import { useSmartDrawingStore } from '../../../store';
import type { BuildingPart, Room, Wall } from '../../../types';

export function drawingBuildingRouting(state: { buildingParts: readonly BuildingPart[]; walls: readonly Wall[]; rooms: readonly Room[] }): BuildingRouting | null {
  if (!state.buildingParts.length) return null;
  return buildingRoutingOf(resolveBuilding(state.buildingParts, state.walls, state.rooms));
}

/**
 * The building's levels while Auto route keeps to them (the drawing has parts and "inside the ceiling void" is on):
 * the settings panels show them "from the building" in place of their own soffit and ceiling.
 */
export function useBuildingLevels(): BuildingRouting | null {
  const { parts, walls, rooms, inside } = useSmartDrawingStore((state) => ({
    parts: state.buildingParts, walls: state.walls, rooms: state.rooms, inside: state.buildingSettings.routeInsideVoid,
  }), shallow);
  return useMemo(() => (inside ? drawingBuildingRouting({ buildingParts: parts, walls, rooms }) : null), [parts, walls, rooms, inside]);
}

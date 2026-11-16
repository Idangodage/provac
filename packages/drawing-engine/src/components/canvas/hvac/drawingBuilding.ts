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

import { ductSettingsInBuilding, routingBuildingOf, type RoutingBuilding } from './buildingRoutingState';
import type { DuctDesignSettings } from './duct/ductSettings';

export function drawingBuildingRouting(state: { buildingParts: readonly BuildingPart[]; walls: readonly Wall[]; rooms: readonly Room[] }): BuildingRouting | null {
  if (!state.buildingParts.length) return null;
  return buildingRoutingOf(resolveBuilding(state.buildingParts, state.walls, state.rooms));
}

let kept: { parts: readonly BuildingPart[]; walls: readonly Wall[]; rooms: readonly Room[]; inside: boolean; building: BuildingRouting | null } | null = null;

/**
 * The building now, while the drawing keeps to it (it has parts and "inside the ceiling void" is on), as Auto route
 * reads it; null otherwise. Kept for the same parts, walls and rooms.
 */
export function drawingBuildingNow(): BuildingRouting | null {
  const state = useSmartDrawingStore.getState();
  const inside = state.buildingSettings.routeInsideVoid;
  if (!kept || kept.parts !== state.buildingParts || kept.walls !== state.walls || kept.rooms !== state.rooms || kept.inside !== inside) {
    kept = { parts: state.buildingParts, walls: state.walls, rooms: state.rooms, inside, building: inside ? drawingBuildingRouting(state) : null };
  }
  return kept.building;
}

/**
 * A duct design outside Auto route (the Auto duct card, a system re-designed, a turned unit's ducts) under the same
 * building as Auto route's: the building's soffit in the settings (withBuildingLevels) and the building for the run
 * (its keep-outs, its void's floor). A rooftop unit's ducts come down through the roof into that void.
 */
export function ductDesignInBuilding(settings: DuctDesignSettings): { settings: DuctDesignSettings; building: RoutingBuilding | null } {
  const building = drawingBuildingNow();
  return { settings: ductSettingsInBuilding(settings, building), building: building ? routingBuildingOf(building) : null };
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

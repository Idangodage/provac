/**
 * Auto duct designed under the drawing's building, as Auto route's run is (buildingRoutingState.ts): its keep-outs
 * join the solids the ducts clear and its void's floor is where a crossover may drop to. Shared by the worker and the
 * main-thread fallback.
 */
import type { HvacElement } from '../../../../../types';
import { setActiveRoutingBuilding, type RoutingBuilding } from '../../buildingRoutingState';
import { generateAutoDuctInShape, type AutoDuctRequest, type AutoDuctResult } from '../ductAutoLayout';
import type { DuctDesignSettings } from '../ductSettings';

/** The layout designed with `building` as the run's building (null: none), put back after whatever happens. */
export function generateAutoDuctInBuilding(scene: readonly HvacElement[], request: AutoDuctRequest, settings: DuctDesignSettings, building: RoutingBuilding | null): AutoDuctResult {
  const previous = setActiveRoutingBuilding(building);
  try {
    return generateAutoDuctInShape(scene, request, settings);
  } finally {
    setActiveRoutingBuilding(previous);
  }
}

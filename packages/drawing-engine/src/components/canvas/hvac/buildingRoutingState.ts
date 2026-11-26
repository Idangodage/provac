/**
 * The building for the Auto route run under way (building/buildingRouting.ts). The run sets it from its options, in
 * its worker and in each pool task, and puts back what was there after: its keep-outs join the solid bodies every
 * service clears (duct/ductVolumes.ts solidBoxesInScene), and its void's floor is where the refrigerant corridor
 * starts. Outside a run it is unset, so editing reads only the drawing, exactly as before.
 */
import type { BuildingKeepOut, BuildingRouting } from '../../../building/buildingRouting';

import type { CondensateDesignSettings } from './condensate/condensateSettings';
import type { DuctDesignSettings } from './duct/ductSettings';
import type { DuctBox } from './duct/ductVolumes';
import type { PipeRoutingSettings } from './pipeRoutingSettings';

/** What a run carries of the building (plain data: it crosses to the worker). */
export type RoutingBuilding = Pick<BuildingRouting, 'key' | 'ceilingFaceMm' | 'voidBottomMm' | 'soffitMm' | 'keepOuts'>
  & Partial<Pick<BuildingRouting, 'outlines' | 'lowestStructureMm'>>;

/** How far above the void's floor a drain may rise at most (mm): just above the ceiling, as drains are laid. */
export const DRAIN_VOID_DEPTH_MM = 400;

/** A keep-out's mark, as clash messages and the review read it. */
export const BUILDING_STRUCTURE_MARK = 'building structure';
export const BUILDING_CEILING_MARK = 'building ceiling';

let active: RoutingBuilding | null = null;
let activeBoxes: DuctBox[] = [];

/** A keep-out as the solid bodies are kept: an upright box along the plan's axes. */
export function keepOutBox(keepOut: BuildingKeepOut): DuctBox {
  const halfLength = (keepOut.maxX - keepOut.minX) / 2;
  const halfWidth = (keepOut.maxY - keepOut.minY) / 2;
  const halfHeight = (keepOut.maxZ - keepOut.minZ) / 2;
  return {
    elementId: keepOut.id,
    mark: keepOut.reason === 'structure' ? BUILDING_STRUCTURE_MARK : BUILDING_CEILING_MARK,
    centre: { x: keepOut.minX + halfLength, y: keepOut.minY + halfWidth, z: keepOut.minZ + halfHeight },
    axisT: { x: 1, y: 0, z: 0 },
    axisN: { x: 0, y: 1, z: 0 },
    axisU: { x: 0, y: 0, z: 1 },
    halfLength,
    halfWidth,
    halfHeight,
    bounds: { minX: keepOut.minX, maxX: keepOut.maxX, minY: keepOut.minY, maxY: keepOut.maxY, minZ: keepOut.minZ, maxZ: keepOut.maxZ },
  };
}

export function getActiveRoutingBuilding(): RoutingBuilding | null {
  return active;
}

/** Sets the run's building (null: none); gives back the one it replaces, to put back. */
export function setActiveRoutingBuilding(building: RoutingBuilding | null | undefined): RoutingBuilding | null {
  const previous = active;
  active = building ?? null;
  activeBoxes = active ? active.keepOuts.map(keepOutBox) : [];
  return previous;
}

/** The keep-outs of the run's building as solid bodies (none outside a run). */
export function activeKeepOutBoxes(): readonly DuctBox[] {
  return activeBoxes;
}

/** What a run carries of the building: its routing envelope, plain. */
export function routingBuildingOf(routing: BuildingRouting): RoutingBuilding {
  return {
    key: routing.key, ceilingFaceMm: routing.ceilingFaceMm, voidBottomMm: routing.voidBottomMm, soffitMm: routing.soffitMm,
    keepOuts: routing.keepOuts, outlines: routing.outlines, lowestStructureMm: routing.lowestStructureMm,
  };
}

/**
 * The services' settings with the building's levels (it is the one source while it has them): the soffit for the
 * routing ceiling limit and the ducts' soffit; the void's floor for the drains' ceiling plane, and no more than
 * DRAIN_VOID_DEPTH_MM above it for their soffit (a pump's high point: drains run just above the ceiling; in a tall
 * roof space they rose so high that runs crossed). Where a pitched roof comes lower, its keep-outs hold every
 * service under it (drains: as height bands).
 */
export function withBuildingLevels(
  settings: { routing: PipeRoutingSettings; condensate: CondensateDesignSettings; duct: DuctDesignSettings },
  building: Pick<RoutingBuilding, 'soffitMm' | 'voidBottomMm'>,
): { routing: PipeRoutingSettings; condensate: CondensateDesignSettings; duct: DuctDesignSettings } {
  const soffit = building.soffitMm;
  return {
    routing: soffit !== null ? { ...settings.routing, ceilingLimitMm: soffit } : settings.routing,
    condensate: {
      ...settings.condensate,
      ...(soffit !== null ? { soffitMm: building.voidBottomMm !== null ? Math.min(soffit, building.voidBottomMm + DRAIN_VOID_DEPTH_MM) : soffit } : {}),
      ...(building.voidBottomMm !== null ? { ceilingPlaneMm: building.voidBottomMm } : {}),
    },
    duct: ductSettingsInBuilding(settings.duct, building),
  };
}

const IN_BUILDING = new WeakMap<DuctDesignSettings, DuctDesignSettings>();

/**
 * The ducts' settings under the building: its soffit in place of their own while it has one (withBuildingLevels). The
 * same object comes back for the same settings and soffit, so the plans made with it stay made.
 */
export function ductSettingsInBuilding(duct: DuctDesignSettings, building: Pick<RoutingBuilding, 'soffitMm'> | null): DuctDesignSettings {
  if (!building || building.soffitMm === null) return duct;
  let inside = IN_BUILDING.get(duct);
  if (!inside || inside.soffitMm !== building.soffitMm) IN_BUILDING.set(duct, (inside = { ...duct, soffitMm: building.soffitMm }));
  return inside;
}

/** Whether a solid body is the building's (a keep-out), not an element's. */
export function isBuildingBody(body: Pick<DuctBox, 'mark'>): boolean {
  return body.mark === BUILDING_STRUCTURE_MARK || body.mark === BUILDING_CEILING_MARK;
}

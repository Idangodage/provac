/**
 * A drawing's whole design-check list, worked out at once (the canvas works it out live, part by part): the
 * refrigerant rules, the drains', the ducts', the building's and the packaged and split units', each with the settings
 * the canvas gives it. For a drawing that is not on the canvas (what an Auto route would lay: routeFaultAudit.ts), so
 * what a run says of itself is what the drawing says once it is applied.
 *
 * The settings and the building the planners read are the drawing's while it runs, and put back after (worker-safe).
 */
import { resolveBuilding } from '../../../../building/buildingModel';
import type { BuildingPart, HvacElement, Room, Wall } from '../../../../types';
import type { ManufacturerRuleProfile, VrfValidationIssue } from '../../../../vrf/rules';
import { validateHvacElementsAsVrf } from '../../hooks/useVrfLiveValidation';
import { buildingCheckReport } from '../buildingChecks';
import { ductSettingsInBuilding } from '../buildingRoutingState';
import { withActiveBuildingUnderside } from '../buildingUnderside';
import type { CondensateDesignSettings } from '../condensate/condensateSettings';
import { validateCondensateNetwork } from '../condensate/condensateValidation';
import { drawingBuildingRouting } from '../drawingBuilding';
import { ductRoomsFromRooms, ductWallsFromWalls, getActiveDuctBuilding, withActiveDuctBuilding } from '../duct/ductBuilding';
import { ductDesignChecks, hasDuctCheckSubjects } from '../duct/ductDesignChecks';
import { getActiveDuctSettings, setActiveDuctSettings, type DuctDesignSettings } from '../duct/ductSettings';
import { packagedCheckReport } from '../packaged/packagedChecks';
import { getActivePipeRoutingSettings, setActivePipeRoutingSettings, type PipeRoutingSettings } from '../pipeRoutingSettings';

/** What the design checks read of a drawing besides its HVAC elements. */
export interface DesignCheckSetting {
  walls: Wall[];
  rooms: Room[];
  buildingParts: BuildingPart[];
  /** "Inside the ceiling void" is on: the ducts' soffit is the building's. */
  routeInsideVoid: boolean;
  pipeRoutingSettings: PipeRoutingSettings;
  condensateSettings: CondensateDesignSettings;
  ductSettings: DuctDesignSettings;
  profile?: ManufacturerRuleProfile;
}

const PACKAGED_TYPES = new Set(['packaged-ac', 'condensing-unit', 'air-handler']);

export function drawingDesignChecks(elements: readonly HvacElement[], drawing: DesignCheckSetting): VrfValidationIssue[] {
  const { walls, rooms, buildingParts, pipeRoutingSettings, condensateSettings } = drawing;
  const building = drawing.routeInsideVoid ? drawingBuildingRouting(drawing) : null;
  const ductSettings = ductSettingsInBuilding(drawing.ductSettings, building);
  const priorDucts = getActiveDuctSettings();
  const priorRouting = getActivePipeRoutingSettings();
  setActiveDuctSettings(ductSettings);
  setActivePipeRoutingSettings(pipeRoutingSettings);
  try {
    return withActiveBuildingUnderside(buildingParts, walls, rooms, () => withActiveDuctBuilding(ductWallsFromWalls(walls), ductRoomsFromRooms(rooms), () => [
      ...validateHvacElementsAsVrf(elements, drawing.profile, pipeRoutingSettings).issues,
      ...validateCondensateNetwork([...elements], { settings: condensateSettings, routingSettings: pipeRoutingSettings }).issues,
      ...(hasDuctCheckSubjects(elements)
        ? ductDesignChecks(elements, ductSettings, rooms, getActiveDuctBuilding(), buildingParts.some((part) => part.kind !== 'ceiling')).issues
        : []),
      ...(buildingParts.length ? buildingCheckReport(elements, resolveBuilding(buildingParts, walls, rooms)).issues : []),
      ...(elements.some((element) => PACKAGED_TYPES.has(element.type))
        ? packagedCheckReport(elements, { trapSealMarginMm: condensateSettings.trapSealMarginMm }).issues : []),
    ]));
  } finally {
    setActiveDuctSettings(priorDucts);
    setActivePipeRoutingSettings(priorRouting);
  }
}

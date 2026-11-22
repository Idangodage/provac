/**
 * The ducts' part of the drawing's design-check list: each run's own checks, each sized system against its own rule,
 * the air systems', whether the walls reach the soffit (without a slab or roof), and refrigerant in the rooms. One
 * composition for the live checks
 * (useDuctLiveValidation.ts) and for what an Auto route would lay (checks/drawingDesignChecks.ts). PURE.
 */
import type { HvacElement, Room } from '../../../../types';
import type { VrfValidationReport } from '../../../../vrf/rules';
import { checkWallsReachSoffit } from '../buildingSection';
import { isCondensatePipe } from '../condensate/condensateTypes';
import { checkRefrigerantAboveCeiling } from '../refrigerantCeilingCheck';

import { checkAirSystems } from './ductAirSystemChecks';
import type { DuctBuilding } from './ductBuilding';
import { checkSystemRules } from './ductRuleBreaks';
import type { DuctDesignSettings } from './ductSettings';
import { resolveSoffitZ } from './ductSupports';
import { isDuctTerminalElement } from './ductTerminals';
import { isDuctElement } from './ductTypes';
import { validateDuctRuns } from './ductValidation';

/** Whether a drawing has anything these checks read. */
export function hasDuctCheckSubjects(elements: readonly HvacElement[]): boolean {
  return elements.some((element) => isDuctElement(element) || isDuctTerminalElement(element) || isCondensatePipe(element) || element.type === 'refrigerant-pipe');
}

export function ductDesignChecks(
  elements: readonly HvacElement[],
  settings: DuctDesignSettings,
  rooms: ReadonlyArray<Pick<Room, 'id' | 'vertices' | 'name' | 'designCriteria'>>,
  building: Pick<DuctBuilding, 'walls'> | undefined,
  coveredBuilding: boolean,
): VrfValidationReport {
  return validateDuctRuns(elements, settings, [
    ...checkSystemRules(elements, settings, rooms),
    ...checkAirSystems(elements, settings, rooms, building?.walls),
    ...(coveredBuilding ? [] : checkWallsReachSoffit(building?.walls ?? [], resolveSoffitZ(settings))),
    ...checkRefrigerantAboveCeiling(elements, rooms),
  ]);
}

import { useEffect, useState } from 'react';

import type { HvacElement, Room } from '../../../types';
import type { VrfValidationReport } from '../../../vrf/rules';
import type { DuctBuilding } from '../hvac/duct/ductBuilding';
import { ductDesignChecks, hasDuctCheckSubjects } from '../hvac/duct/ductDesignChecks';
import type { DuctDesignSettings } from '../hvac/duct/ductSettings';

export const DUCT_VALIDATION_DEBOUNCE_MS = 125;

const EMPTY: VrfValidationReport = { issues: [], commitBlocked: false, counts: { error: 0, warning: 0, advisory: 0, information: 0 } };
const NO_ROOMS: ReadonlyArray<Pick<Room, 'id' | 'vertices' | 'name' | 'designCriteria'>> = [];

/**
 * Debounced duct design checks (DU_*) with the air-system checks and whether
 * the walls reach the soffit; silent (and free) until a duct, a pipe, a drain or
 * an air terminal exists. `building` (the walls the runs pass through, which the
 * plans read, and which price the far-unit check) re-runs them when a wall changes.
 * With a slab or roof (`coveredBuilding`), the walls' tops are the building's (a
 * wall under a roof stops at its wall plate), so the walls-reach-the-soffit check
 * does not run.
 */
export function useDuctLiveValidation(
  elements: readonly HvacElement[],
  settings: DuctDesignSettings,
  rooms: ReadonlyArray<Pick<Room, 'id' | 'vertices' | 'name' | 'designCriteria'>> = NO_ROOMS,
  building?: Pick<DuctBuilding, 'walls'>,
  coveredBuilding = false,
): VrfValidationReport {
  const [report, setReport] = useState<VrfValidationReport>(EMPTY);
  useEffect(() => {
    if (!hasDuctCheckSubjects(elements)) {
      setReport((current) => (current.issues.length ? EMPTY : current));
      return undefined;
    }
    const timer = setTimeout(() => {
      try {
        setReport(ductDesignChecks(elements, settings, rooms, building, coveredBuilding));
      } catch (error) {
        setReport({
          issues: [{
            id: 'DU_ENGINE:runs',
            code: 'DU_ENGINE',
            level: 'warning',
            message: `Duct checks could not complete: ${error instanceof Error ? error.message : 'unknown error'}`,
          }],
          commitBlocked: false,
          counts: { error: 0, warning: 1, advisory: 0, information: 0 },
        });
      }
    }, DUCT_VALIDATION_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [elements, settings, rooms, building, coveredBuilding]);
  return report;
}

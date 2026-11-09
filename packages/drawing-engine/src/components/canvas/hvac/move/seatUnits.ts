/**
 * "Seat units in the ceiling" (building/unitFit.ts): each unit and terminal off its place moved up or down to it,
 * with what the move model carries along (pipes re-attached, ducts and drains following), all as one command. A
 * unit the move model refuses stays where it is, and says why.
 */
import type { UnitFit } from '../../../../building/unitFit';
import type { HvacElement } from '../../../../types';
import { applyServiceRouteCommand } from '../serviceRouteValidation';

import { hvacMoveChanges, hvacMoveCommand, planHvacMove, type HvacMoveContext } from './hvacMoveModel';

export interface SeatUnitsResult {
  command: { add: HvacElement[]; removeIds: string[]; updates: Array<{ id: string; updates: Partial<HvacElement> }> } | null;
  seatedIds: string[];
  messages: string[];
}

export function seatUnitsCommand(scene: readonly HvacElement[], fits: readonly UnitFit[], context: HvacMoveContext): SeatUnitsResult {
  let current: HvacElement[] = [...scene];
  const seatedIds: string[] = [];
  const messages: string[] = [];
  for (const fit of fits) {
    if (fit.status !== 'off' || fit.seatElevationMm === null) continue;
    const unit = current.find((element) => element.id === fit.unitId);
    if (!unit) continue;
    const dz = fit.seatElevationMm - unit.elevation;
    if (Math.abs(dz) < 0.5) continue;
    const plan = planHvacMove(current, { ids: [unit.id], delta: { x: 0, y: 0, z: dz }, seat: true }, context);
    if (!hvacMoveChanges(plan)) {
      messages.push(...plan.messages);
      continue;
    }
    current = applyServiceRouteCommand(current, hvacMoveCommand(plan));
    seatedIds.push(unit.id);
  }
  if (!seatedIds.length) return { command: null, seatedIds, messages };
  // The whole as one command: what the seated drawing added, removed and changed.
  const before = new Map(scene.map((element) => [element.id, element]));
  const after = new Set(current.map((element) => element.id));
  return {
    command: {
      add: current.filter((element) => !before.has(element.id)),
      removeIds: scene.filter((element) => !after.has(element.id)).map((element) => element.id),
      updates: current.filter((element) => before.has(element.id) && before.get(element.id) !== element).map(({ id, ...updates }) => ({ id, updates })),
    },
    seatedIds,
    messages,
  };
}

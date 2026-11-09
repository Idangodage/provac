/**
 * "Seat units in the ceiling" (building/unitFit.ts): each unit and terminal off its place moved up or down to it,
 * with what the move model carries along (pipes re-attached, ducts and drains following), all as one command. A
 * unit the move model refuses stays where it is, and says why.
 */
import type { UnitFit } from '../../../../building/unitFit';
import type { HvacElement } from '../../../../types';

import { hvacMoveCommand, type HvacMoveContext } from './hvacMoveModel';
import { chainVerticalMoves } from './verticalMoves';

export interface SeatUnitsResult {
  command: { add: HvacElement[]; removeIds: string[]; updates: Array<{ id: string; updates: Partial<HvacElement> }> } | null;
  seatedIds: string[];
  messages: string[];
}

export function seatUnitsCommand(scene: readonly HvacElement[], fits: readonly UnitFit[], context: HvacMoveContext): SeatUnitsResult {
  const byId = new Map(scene.map((element) => [element.id, element]));
  // One move per unit: each goes its own distance.
  const groups = fits.flatMap((fit) => {
    const unit = byId.get(fit.unitId);
    if (fit.status !== 'off' || fit.seatElevationMm === null || !unit) return [];
    const dz = fit.seatElevationMm - unit.elevation;
    return Math.abs(dz) < 0.5 ? [] : [{ ids: [unit.id], dz }];
  });
  const chained = chainVerticalMoves(scene, groups, context, groups.length === 1 ? 'Seat a unit in the ceiling' : 'Seat units in the ceiling');
  return { command: chained.plan ? hvacMoveCommand(chained.plan) : null, seatedIds: chained.movedIds, messages: chained.messages };
}

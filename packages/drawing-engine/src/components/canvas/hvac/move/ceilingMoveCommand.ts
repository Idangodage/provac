/**
 * A ceiling moved up or down with what goes with it (building/ceilingMove.ts): the ceiling part's new level (the
 * rooms' ceiling heights following), and the units it carries moved through the move model — their ducts, pipes and
 * drains following — as one undo step. A drag previews the same without the drains (they are the slow part), and
 * settles them when the pointer rests.
 */
import { updatePartCommand, type BuildingCommand } from '../../../../building/buildingCommands';
import type { CeilingMovePlan } from '../../../../building/ceilingMove';
import type { BuildingPart, HvacElement, Room, Wall } from '../../../../types';

import { hvacMoveCommand, type HvacMoveContext } from './hvacMoveModel';
import { chainVerticalMoves, type ChainedVerticalMoves, type VerticalMoveGroup } from './verticalMoves';

/** The riders together (one move: the ceiling's own distance), each lifted unit on its own (its own distance). */
export function ceilingMoveGroups(plan: CeilingMovePlan): VerticalMoveGroup[] {
  const delta = plan.levelMm - plan.fromMm;
  const riders = plan.moves.filter((move) => move.why !== 'lifted').map((move) => move.unitId);
  return [
    ...(riders.length ? [{ ids: riders, dz: delta }] : []),
    ...plan.moves.filter((move) => move.why === 'lifted').map((move) => ({ ids: [move.unitId], dz: move.dz })),
  ];
}

const label = (plan: CeilingMovePlan) => `${plan.levelMm > plan.fromMm ? 'Raise' : 'Lower'} the ceiling to ${Math.round(plan.levelMm).toLocaleString('en-GB')} mm`;

/** The units and their services as the ceiling leaves them (a preview: give a context without `condensate`). */
export function ceilingMoveServices(scene: readonly HvacElement[], plan: CeilingMovePlan, context: HvacMoveContext): ChainedVerticalMoves {
  return chainVerticalMoves(scene, ceilingMoveGroups(plan), context, label(plan));
}

/** The whole change as one building command: the ceiling's level, the rooms' heights, the units and services. */
export function ceilingMoveBuildingCommand(
  state: { buildingParts: readonly BuildingPart[]; walls: readonly Wall[]; rooms: readonly Room[]; hvacElements: readonly HvacElement[] },
  plan: CeilingMovePlan,
  context: HvacMoveContext,
): { command: BuildingCommand; label: string; messages: string[] } {
  const command = updatePartCommand(plan.partId, { levelMm: plan.levelMm }, state.buildingParts, state.walls, state.rooms);
  const services = ceilingMoveServices(state.hvacElements, plan, context);
  return {
    command: services.plan ? { ...command, hvac: hvacMoveCommand(services.plan) } : command,
    label: label(plan),
    messages: services.messages,
  };
}

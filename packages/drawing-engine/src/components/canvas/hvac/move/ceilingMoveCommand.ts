/**
 * A ceiling moved up or down with what goes with it (building/ceilingMove.ts): the ceiling part's new level (the
 * rooms' ceiling heights following), and the units it carries moved through the move model — their ducts, pipes and
 * drains following — as one undo step. A drag previews the same without the drains (they are the slow part), and
 * settles them when the pointer rests; let go there and the settled services are the ones stored.
 */
import { ownRoomCeiling, roomCeilingUpdates, updatePartCommand, type BuildingCommand } from '../../../../building/buildingCommands';
import { resolveBuilding } from '../../../../building/buildingModel';
import { buildingRoutingOf } from '../../../../building/buildingRouting';
import type { CeilingMovePlan } from '../../../../building/ceilingMove';
import type { BuildingPart, CeilingPart, HvacElement, Room, Wall } from '../../../../types';
import type { CondensateEditContext } from '../condensate/condensateEditing';

import { hvacMoveCommand, type HvacMoveContext } from './hvacMoveModel';
import { chainVerticalMoves, type ChainedVerticalMoves, type VerticalMoveGroup } from './verticalMoves';

type DrawingState = { buildingParts: readonly BuildingPart[]; walls: readonly Wall[]; rooms: readonly Room[]; hvacElements: readonly HvacElement[] };

/** The riders together (one move: the ceiling's own distance), each lifted unit on its own (its own distance). */
export function ceilingMoveGroups(plan: CeilingMovePlan): VerticalMoveGroup[] {
  const delta = plan.levelMm - plan.fromMm;
  const riders = plan.moves.filter((move) => move.why !== 'lifted').map((move) => move.unitId);
  return [
    ...(riders.length ? [{ ids: riders, dz: delta }] : []),
    ...plan.moves.filter((move) => move.why === 'lifted').map((move) => ({ ids: [move.unitId], dz: move.dz })),
  ];
}

/** The undo step's name: "Raise the ceiling to 2,450 mm". */
export const ceilingMoveLabel = (plan: CeilingMovePlan) => `${plan.levelMm > plan.fromMm ? 'Raise' : 'Lower'} the ceiling to ${Math.round(plan.levelMm).toLocaleString('en-GB')} mm`;

/**
 * The drains' context for a ceiling move: their room rides with the ceiling. Their floor follows by itself (it is
 * worked out from the units, which ride); their top is a fixed level (the drainage soffit, or the routing ceiling
 * limit), so a raised ceiling raises it as far — the units and terminals keep the room they had over them — up to
 * the structure (`structureMm`: the building's routing soffit with the ceiling where it goes). Without a structure
 * drawn, that level is all that is known of it, and it stays.
 */
export function ceilingMoveCondensate(context: CondensateEditContext, plan: CeilingMovePlan, structureMm: number | null): CondensateEditContext {
  const rise = plan.levelMm - plan.fromMm;
  const top = context.settings.soffitMm ?? context.routingSettings.ceilingLimitMm;
  if (rise <= 0 || structureMm === null || structureMm <= top) return context;
  return { ...context, settings: { ...context.settings, soffitMm: Math.min(top + rise, structureMm) } };
}

/** The structure services stay under once the ceiling is where the plan takes it (the building's routing soffit). */
export function ceilingMoveStructureMm(state: Pick<DrawingState, 'buildingParts' | 'walls' | 'rooms'>, plan: CeilingMovePlan): number | null {
  const parts = state.buildingParts.map((part) => (part.id === plan.partId && part.kind === 'ceiling' ? { ...part, levelMm: plan.levelMm } : part));
  return buildingRoutingOf(resolveBuilding(parts, state.walls, state.rooms))?.soffitMm ?? null;
}

/** The units and their services as the ceiling leaves them (a preview: give a context without `condensate`). */
export function ceilingMoveServices(scene: readonly HvacElement[], plan: CeilingMovePlan, context: HvacMoveContext): ChainedVerticalMoves {
  return chainVerticalMoves(scene, ceilingMoveGroups(plan), context, ceilingMoveLabel(plan));
}

/** The whole change as one building command, from services already worked out (a drag's settled ones). */
export function ceilingMoveCommandFrom(state: DrawingState, plan: CeilingMovePlan, services: ChainedVerticalMoves): BuildingCommand {
  const command = updatePartCommand(plan.partId, { levelMm: plan.levelMm }, state.buildingParts, state.walls, state.rooms);
  return services.plan ? { ...command, hvac: hvacMoveCommand(services.plan) } : command;
}

/**
 * "This room only": the parts with the room's own ceiling added (a copy of the ceiling `partId`, at its level, id
 * `id`), which a move of that room's ceiling alone is planned on. Null when the part or the room is not there.
 */
export function withOwnRoomCeiling(parts: readonly BuildingPart[], rooms: readonly Room[], partId: string, roomId: string, id: string): { parts: BuildingPart[]; own: CeilingPart } | null {
  const template = parts.find((part): part is CeilingPart => part.id === partId && part.kind === 'ceiling');
  const room = rooms.find((candidate) => candidate.id === roomId);
  if (!template || !room) return null;
  const own = ownRoomCeiling(room, template, id);
  return { parts: [...parts, own], own };
}

/** The room's own ceiling put in at the plan's level, the rooms' heights, and what is in that room moved: one command. */
export function ownRoomCeilingCommandFrom(state: DrawingState, own: CeilingPart, plan: CeilingMovePlan, services: ChainedVerticalMoves): BuildingCommand {
  const placed: CeilingPart = { ...own, levelMm: plan.levelMm };
  return {
    add: [placed],
    roomUpdates: roomCeilingUpdates([...state.buildingParts, placed], state.walls, state.rooms),
    ...(services.plan ? { hvac: hvacMoveCommand(services.plan) } : {}),
  };
}

/** The whole change as one building command: the ceiling's level, the rooms' heights, the units and services. */
export function ceilingMoveBuildingCommand(state: DrawingState, plan: CeilingMovePlan, context: HvacMoveContext): { command: BuildingCommand; label: string; messages: string[] } {
  const services = ceilingMoveServices(state.hvacElements, plan, context);
  return { command: ceilingMoveCommandFrom(state, plan, services), label: ceilingMoveLabel(plan), messages: services.messages };
}

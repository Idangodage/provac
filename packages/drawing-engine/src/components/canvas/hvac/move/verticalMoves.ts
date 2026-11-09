/**
 * Units moved up or down by different amounts, as one move: seated in the ceiling (seatUnits.ts), or carried by a
 * moving ceiling (ceilingMoveCommand.ts). Each group's move is planned through the move model on the drawing as the
 * ones before left it (pipes re-attached, ducts and drains following), and the whole merged into one plan that the
 * previews and the commit read like any move's (its elements as they end, what it adds and removes).
 */
import type { HvacElement } from '../../../../types';
import { applyServiceRouteCommand } from '../serviceRouteValidation';

import { hvacMoveChanges, hvacMoveCommand, planHvacMove, type HvacMoveContext, type HvacMoveOutcome, type HvacMovePlan } from './hvacMoveModel';

export interface VerticalMoveGroup {
  ids: readonly string[];
  /** Up (+) or down (−), mm. */
  dz: number;
}

export interface ChainedVerticalMoves {
  /** The whole as one plan (null: nothing moved). */
  plan: HvacMovePlan | null;
  /** The units that moved. */
  movedIds: string[];
  /** Why any did not, and what is left to do. */
  messages: string[];
}

export function chainVerticalMoves(scene: readonly HvacElement[], groups: readonly VerticalMoveGroup[], context: HvacMoveContext, label: string): ChainedVerticalMoves {
  let current: HvacElement[] = [...scene];
  const outcomes = new Map<string, HvacMoveOutcome>();
  const messages: string[] = [];
  const infos: string[] = [];
  const movedIds: string[] = [];
  let limitedBy: HvacMovePlan['limitedBy'] = null;
  let first: number | null = null;
  for (const group of groups) {
    if (!group.ids.length || Math.abs(group.dz) < 0.5) continue;
    // `seat`: the ceiling's own units move up and down here too (they go with it).
    const plan = planHvacMove(current, { ids: group.ids, delta: { x: 0, y: 0, z: group.dz }, seat: true }, context);
    messages.push(...plan.messages);
    infos.push(...(plan.infos ?? []));
    limitedBy ??= plan.limitedBy;
    if (!hvacMoveChanges(plan)) continue;
    current = applyServiceRouteCommand(current, hvacMoveCommand(plan));
    for (const [id, outcome] of plan.outcomes) outcomes.set(id, outcome);
    movedIds.push(...group.ids);
    first ??= group.dz;
  }
  if (!movedIds.length) return { plan: null, movedIds, messages: [...new Set(messages)] };
  const before = new Map(scene.map((element) => [element.id, element]));
  const after = new Set(current.map((element) => element.id));
  const lift = { x: 0, y: 0, z: first ?? 0 };
  return {
    plan: {
      requested: lift,
      applied: lift,
      fraction: 1,
      limitedBy,
      updated: current.filter((element) => before.has(element.id) && before.get(element.id) !== element),
      add: current.filter((element) => !before.has(element.id)),
      removeIds: scene.filter((element) => !after.has(element.id)).map((element) => element.id),
      outcomes,
      messages: [...new Set(messages)],
      infos: [...new Set(infos)],
      label,
    },
    movedIds,
    messages: [...new Set(messages)],
  };
}

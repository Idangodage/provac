// A ceiling moved with what it carries, as one command: the part's level, and the units through the move model.
import { describe, expect, it } from 'vitest';

import { applyScenarioCommand } from '../../../../building/buildingCommands';
import { planCeilingMove } from '../../../../building/ceilingMove';
import type { HvacElement, Room, Wall } from '../../../../types';
import { DEFAULT_CONDENSATE_SETTINGS } from '../condensate/condensateSettings';
import { DEFAULT_DUCT_SETTINGS } from '../duct/ductSettings';
import { DEFAULT_PIPE_ROUTING_SETTINGS } from '../pipeRoutingSettings';

import { ceilingMoveBuildingCommand, ceilingMoveCondensate, ceilingMoveGroups } from './ceilingMoveCommand';

function wall(id: string, x0: number, y0: number, x1: number, y1: number): Wall {
  return {
    id, startPoint: { x: x0, y: y0 }, endPoint: { x: x1, y: y1 }, thickness: 200, material: 'brick', layer: 'structural',
    properties3D: { height: 2900, baseElevation: 0 }, openings: [], connectedWalls: [],
  } as unknown as Wall;
}
const WALLS: Wall[] = [wall('s', 0, 0, 8000, 0), wall('e', 8000, 0, 8000, 6000), wall('n', 8000, 6000, 0, 6000), wall('w', 0, 6000, 0, 0)];
const ROOMS: Room[] = [{ id: 'r', name: 'Office', vertices: [{ x: 100, y: 100 }, { x: 7900, y: 100 }, { x: 7900, y: 5900 }, { x: 100, y: 5900 }], properties3D: { ceilingHeight: 2400 } } as unknown as Room];
const unit = (id: string, type: HvacElement['type'], x: number, elevation: number): HvacElement => ({
  id, type, label: id, position: { x, y: 2500 }, rotation: 0, elevation, width: 800, depth: 800, height: 250, properties: {},
} as unknown as HvacElement);

describe('raising a tile ceiling with two cassettes, a ducted unit low in it and one just over it', () => {
  let n = 0;
  const parts = applyScenarioCommand('slab-tiles', [], WALLS, ROOMS, { wallTopMm: 2900, ceilingMm: 2400, newId: () => `p${(n += 1)}` }).add ?? [];
  const ceiling = parts.find((part) => part.kind === 'ceiling')!;
  // (The tiles' void floor is at 2400 + 40 + 75 = 2515: "low" hangs in the clear space, "high" is 15 mm over it.)
  const hvacElements = [unit('c1', 'ceiling-cassette-ac', 1000, 2400), unit('c2', 'ceiling-cassette-ac', 3000, 2400), unit('low', 'ducted-ac', 5000, 2450),
    unit('high', 'ducted-ac', 6500, 2530)];
  const plan = planCeilingMove(parts, WALLS, ROOMS, hvacElements, { partId: ceiling.id, levelMm: 2450 })!;

  it('the riders move together (the low unit with them, as it was), the lifted unit on its own', () => {
    expect(ceilingMoveGroups(plan)).toEqual([{ ids: ['c1', 'c2', 'low'], dz: 50 }, { ids: ['high'], dz: 2515 + 50 - 2530 }]);
  });

  it('one command: the ceiling\'s level, the rooms\' height, every unit where it goes', () => {
    const { command, label } = ceilingMoveBuildingCommand({ buildingParts: parts, walls: WALLS, rooms: ROOMS, hvacElements }, plan, { ductSettings: DEFAULT_DUCT_SETTINGS });
    expect(label).toBe('Raise the ceiling to 2,450 mm');
    expect(command.updates).toEqual([{ id: ceiling.id, updates: { levelMm: 2450 } }]);
    expect(command.roomUpdates?.[0]?.ceilingHeight).toBe(2450);
    const elevations = Object.fromEntries((command.hvac?.updates ?? []).map((entry) => [entry.id, entry.updates.elevation]));
    expect(elevations.c1).toBe(2450);
    expect(elevations.c2).toBe(2450);
    expect(elevations.low).toBe(2500);
    expect(elevations.high).toBe(2450 + 40 + 75);
  });
});

describe('the drains\' room rides with a raised ceiling', () => {
  const context = {
    settings: { ...DEFAULT_CONDENSATE_SETTINGS, soffitMm: null },
    routingSettings: { ...DEFAULT_PIPE_ROUTING_SETTINGS, ceilingLimitMm: 2900 },
  };
  const plan = (fromMm: number, levelMm: number) => ({ partId: 'c', fromMm, levelMm, limitedBy: null, moves: [], voidMm: { min: 0, max: 0 }, readout: '' });

  it('raised: their top goes up as far, under the structure', () => {
    expect(ceilingMoveCondensate(context, plan(2400, 2460), 3475).settings.soffitMm).toBe(2960);
    expect(ceilingMoveCondensate(context, plan(2400, 3000), 3475).settings.soffitMm).toBe(3475);
    expect(ceilingMoveCondensate({ ...context, settings: { ...context.settings, soffitMm: 2800 } }, plan(2400, 2500), 3475).settings.soffitMm).toBe(2900);
  });

  it('lowered, or with no structure drawn (or none over their top): as it was', () => {
    expect(ceilingMoveCondensate(context, plan(2400, 2300), 3475)).toBe(context);
    expect(ceilingMoveCondensate(context, plan(2400, 2460), null)).toBe(context);
    expect(ceilingMoveCondensate(context, plan(2400, 2460), 2850)).toBe(context);
  });
});

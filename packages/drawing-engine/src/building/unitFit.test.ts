// Whether units fit the ceiling void where they stand; where they sit seated; what would make a unit fit.
import { describe, expect, it } from 'vitest';

import type { HvacElement, Room, Wall } from '../types';

import { ceilingSystem } from './buildingCatalog';
import { applyScenarioCommand } from './buildingCommands';
import { resolveBuilding } from './buildingModel';
import { UNIT_TOP_CLEARANCE_MM, unitFits, unitFitSummary } from './unitFit';

function wall(id: string, x0: number, y0: number, x1: number, y1: number): Wall {
  return {
    id, startPoint: { x: x0, y: y0 }, endPoint: { x: x1, y: y1 }, thickness: 200, material: 'brick', layer: 'structural',
    properties3D: { height: 2700, baseElevation: 0 }, openings: [], connectedWalls: [],
  } as unknown as Wall;
}
const WALLS: Wall[] = [wall('s', 0, 0, 8000, 0), wall('e', 8000, 0, 8000, 6000), wall('n', 8000, 6000, 0, 6000), wall('w', 0, 6000, 0, 0)];
const ROOMS: Room[] = [{ id: 'r', name: 'Office', vertices: [{ x: 100, y: 100 }, { x: 7900, y: 100 }, { x: 7900, y: 5900 }, { x: 100, y: 5900 }], properties3D: { ceilingHeight: 2400 } } as unknown as Room];

function unit(id: string, type: HvacElement['type'], x: number, y: number, elevation: number, size: { width: number; depth: number; height: number }): HvacElement {
  return { id, type, label: id, position: { x, y }, rotation: 0, elevation, ...size, properties: {} } as unknown as HvacElement;
}
const CASSETTE = { width: 840, depth: 840, height: 250 };
const DUCTED = { width: 1000, depth: 700, height: 250 };

function building(scenario: Parameters<typeof applyScenarioCommand>[0], ceilingMm: number) {
  let n = 0;
  return resolveBuilding(applyScenarioCommand(scenario, [], WALLS, ROOMS, { wallTopMm: 2700, ceilingMm, newId: () => `p${(n += 1)}` }).add ?? [], WALLS, ROOMS);
}

describe('cassettes under a slab with a tile ceiling at 2400', () => {
  const slab = building('slab-tiles', 2400);
  const fits = unitFits([
    unit('flush', 'ceiling-cassette-ac', 1000, 1000, 2400, CASSETTE),
    unit('low', 'ceiling-cassette-ac', 3000, 1000, 2300, CASSETTE),
    unit('tall', 'ceiling-cassette-ac', 5000, 1000, 2400, { ...CASSETTE, height: 320 }),
  ], slab);
  const byId = new Map(fits.map((fit) => [fit.unitId, fit]));

  it('one flush with the ceiling fits; one 100 mm low is seated flush', () => {
    expect(byId.get('flush')!.status).toBe('fits');
    expect(byId.get('low')!.status).toBe('off');
    expect(byId.get('low')!.seatElevationMm).toBe(2400);
    expect(byId.get('low')!.message).toContain('100 mm below');
  });

  it('one too tall for the void says by how much, and what would make it fit', () => {
    const tall = byId.get('tall')!;
    const deficit = 2400 + 320 + UNIT_TOP_CLEARANCE_MM - 2700;
    expect(tall.status).toBe('cannot');
    expect(tall.seatElevationMm).toBeNull();
    expect(tall.message).toContain(`Lower the ceiling to ${(2400 - deficit).toLocaleString('en-GB')} mm`);
    expect(tall.message).toContain(`raise the slab by ${deficit} mm`);
  });

  it('those that cannot fit come first; the summary counts', () => {
    expect(fits[0]!.unitId).toBe('tall');
    expect(unitFitSummary(fits)).toEqual({ fitting: 1, total: 3, toSeat: 1, cannot: 1 });
  });
});

describe('ducted units over a board ceiling at 2300, under a slab at 2700', () => {
  const slab = building('slab-board', 2300);
  const board = ceilingSystem('board');
  const floor = 2300 + board.depthMm + board.clearAboveMm;
  const highest = 2700 - DUCTED.height - UNIT_TOP_CLEARANCE_MM;
  const fits = unitFits([
    unit('in', 'ducted-ac', 1000, 1000, floor + 5, DUCTED),
    unit('hanging', 'ducted-ac', 3000, 1000, 2250, DUCTED),
    unit('high', 'ducted-ac', 5000, 3000, 2550, DUCTED),
  ], slab);
  const byId = new Map(fits.map((fit) => [fit.unitId, fit]));

  it('one in the void is left where it is', () => {
    expect(byId.get('in')!.status).toBe('fits');
    expect(byId.get('in')!.seatElevationMm).toBe(floor + 5);
  });

  it('one hanging into the room is seated just above the ceiling', () => {
    expect(byId.get('hanging')!.status).toBe('off');
    expect(byId.get('hanging')!.seatElevationMm).toBe(floor);
    expect(byId.get('hanging')!.message).toContain('into the room');
  });

  it('one reaching into the slab is lowered until its hangers fit', () => {
    expect(byId.get('high')!.status).toBe('off');
    expect(byId.get('high')!.seatElevationMm).toBe(highest);
    expect(byId.get('high')!.message).toContain('into the slab');
  });
});

describe('a ducted unit under a hip roof', () => {
  const roof = building('clay-roof-board', 2400);

  it('reads the roof over its whole footprint: near the eaves it is lower', () => {
    // At x = 150 the roof's underside is 2700 + 250 tan 30° ≈ 2844: a unit topping out at 2875 (+ hangers) reaches it.
    const [middle] = unitFits([unit('middle', 'ducted-ac', 3500, 2600, 2600, DUCTED)], roof);
    const [eave] = unitFits([unit('eave', 'ducted-ac', 150, 2600, 2600, DUCTED)], roof);
    expect(middle!.status).toBe('fits');
    expect(eave!.structureMm!).toBeLessThan(middle!.structureMm!);
    expect(eave!.status).toBe('off');
    expect(eave!.seatElevationMm!).toBeLessThan(2600);
    expect(eave!.message).toContain('into the roof');
  });
});

describe('no building', () => {
  it('nothing to fit', () => {
    expect(unitFits([unit('a', 'ducted-ac', 0, 0, 2500, DUCTED)], resolveBuilding([], WALLS, ROOMS))).toEqual([]);
  });
});

// A ceiling moved up or down: who rides along (flush units, seated ducted units), who is lifted, where it stops.
import { describe, expect, it } from 'vitest';

import type { HvacElement, Room, Wall } from '../types';

import { ceilingSystem } from './buildingCatalog';
import { applyScenarioCommand } from './buildingCommands';
import { LOWEST_CEILING_MM, planCeilingMove } from './ceilingMove';
import { UNIT_TOP_CLEARANCE_MM } from './unitFit';

function wall(id: string, x0: number, y0: number, x1: number, y1: number, height: number): Wall {
  return {
    id, startPoint: { x: x0, y: y0 }, endPoint: { x: x1, y: y1 }, thickness: 200, material: 'brick', layer: 'structural',
    properties3D: { height, baseElevation: 0 }, openings: [], connectedWalls: [],
  } as unknown as Wall;
}
const walls = (height: number): Wall[] => [wall('s', 0, 0, 8000, 0, height), wall('e', 8000, 0, 8000, 6000, height), wall('n', 8000, 6000, 0, 6000, height), wall('w', 0, 6000, 0, 0, height)];
const ROOMS: Room[] = [{ id: 'r', name: 'Office', vertices: [{ x: 100, y: 100 }, { x: 7900, y: 100 }, { x: 7900, y: 5900 }, { x: 100, y: 5900 }], properties3D: { ceilingHeight: 2400 } } as unknown as Room];

const unit = (id: string, type: HvacElement['type'], x: number, elevation: number, height = 250): HvacElement => ({
  id, type, label: id, position: { x, y: 2500 }, rotation: 0, elevation, width: 800, depth: 800, height, properties: {},
} as unknown as HvacElement);

function setup(scenario: Parameters<typeof applyScenarioCommand>[0], wallHeight: number) {
  let n = 0;
  const parts = applyScenarioCommand(scenario, [], walls(wallHeight), ROOMS, { wallTopMm: wallHeight, ceilingMm: 2400, newId: () => `p${(n += 1)}` }).add ?? [];
  const ceiling = parts.find((part) => part.kind === 'ceiling')!;
  return { parts, ceiling, wallsNow: walls(wallHeight) };
}

describe('a tile ceiling at 2400 under a slab at 2900', () => {
  const { parts, ceiling, wallsNow } = setup('slab-tiles', 2900);
  const tiles = ceilingSystem('tile-600');
  const floor = 2400 + tiles.depthMm + tiles.clearAboveMm;
  const elements = [
    unit('c1', 'ceiling-cassette-ac', 1000, 2400), unit('c2', 'ceiling-cassette-ac', 2500, 2400), unit('d1', 'diffuser', 4000, 2400, 300),
    unit('off', 'ceiling-cassette-ac', 5200, 2300),
    unit('seated', 'ducted-ac', 1000, floor), unit('high', 'ducted-ac', 4000, 2600), unit('low', 'ducted-ac', 6000, 2450),
  ].map((element, index) => ({ ...element, position: { x: element.position.x, y: 1000 + (index % 3) * 1500 } }));
  const move = (levelMm: number) => planCeilingMove(parts, wallsNow, ROOMS, elements, { partId: ceiling.id, levelMm })!;

  it('raised 50 mm: the flush units, the seated unit and the one low in the ceiling ride along; the high one stays', () => {
    const plan = move(2450);
    expect(plan.levelMm).toBe(2450);
    expect(plan.limitedBy).toBeNull();
    const dz = Object.fromEntries(plan.moves.map((m) => [m.unitId, [m.dz, m.why]]));
    // (The low one keeps where it was against the ceiling — 50 mm, not lifted out of its clear space: Seat does that.)
    expect(dz).toEqual({ c1: [50, 'flush'], c2: [50, 'flush'], d1: [50, 'flush'], seated: [50, 'seated'], low: [50, 'seated'] });
    expect(plan.readout).toBe(`Ceiling 2,450 · 2 cassettes, 1 terminal and 2 ducted units follow · void ${2900 - 2450 - tiles.depthMm} mm`);
  });

  it('raised under a unit higher up: it is lifted just enough to stay seated', () => {
    const plan = move(2400 + (2600 - floor) + 30);
    const high = plan.moves.find((m) => m.unitId === 'high');
    expect(high).toEqual({ unitId: 'high', dz: floor + (plan.levelMm - 2400) - 2600, why: 'lifted' });
    expect(high!.dz).toBeGreaterThan(20);
  });

  it('raised too far: it stops where the seated unit would reach the slab, and says so', () => {
    const plan = move(2700);
    const most = 2900 - UNIT_TOP_CLEARANCE_MM - 250 - floor;
    expect(plan.levelMm).toBe(2400 + Math.floor(most / 5) * 5);
    expect(plan.limitedBy?.unitId).toBe('seated');
    expect(plan.limitedBy?.reason).toContain('reaches the slab at 2,900 mm');
  });

  it('lowered: the riders go down, the rest stay', () => {
    const plan = move(2300);
    expect(Object.fromEntries(plan.moves.map((m) => [m.unitId, m.dz]))).toEqual({ c1: -100, c2: -100, d1: -100, seated: -100, low: -100 });
  });

  it('no lower than the lowest a ceiling goes', () => {
    const plan = move(1200);
    expect(plan.levelMm).toBe(LOWEST_CEILING_MM);
    expect(plan.limitedBy?.reason).toContain('no lower');
  });

  it('unchanged: nothing moves', () => {
    expect(move(2400).moves).toEqual([]);
  });
});

describe('a board ceiling under a clay hip roof', () => {
  const { parts, ceiling, wallsNow } = setup('clay-roof-board', 2700);

  it('stops where its top meets the roof at the walls', () => {
    const plan = planCeilingMove(parts, wallsNow, ROOMS, [], { partId: ceiling.id, levelMm: 3000 })!;
    expect(plan.levelMm).toBeLessThan(3000);
    expect(plan.levelMm).toBeGreaterThan(2400);
    expect(plan.limitedBy?.unitId).toBeNull();
    expect(plan.limitedBy?.reason).toContain('meets the roof');
    expect(plan.voidMm!.min).toBeLessThan(10);
  });

  it('is not a ceiling: null', () => {
    expect(planCeilingMove(parts, wallsNow, ROOMS, [], { partId: parts.find((part) => part.kind === 'roof')!.id, levelMm: 2500 })).toBeNull();
  });
});

// The building as Auto route reads it: the void's floor and the soffit; keep-outs where a roof comes lower or a
// ceiling sits higher; nothing kept out outside the wall line.
import fs from 'node:fs';

import { describe, expect, it } from 'vitest';

import type { BuildingPart, CeilingPart, Room, Wall } from '../types';

import { ceilingSystem, defaultCeiling } from './buildingCatalog';
import { applyScenarioCommand } from './buildingCommands';
import { envelopeAt, resolveBuilding } from './buildingModel';
import { buildingRouting, keepOutsAt, ROUTING_DEPTH_MM } from './buildingRouting';

function wall(id: string, x0: number, y0: number, x1: number, y1: number, height = 2700): Wall {
  return {
    id, startPoint: { x: x0, y: y0 }, endPoint: { x: x1, y: y1 }, thickness: 200, material: 'brick', layer: 'structural',
    properties3D: { height, baseElevation: 0 }, openings: [], connectedWalls: [],
  } as unknown as Wall;
}

function room(id: string, x0: number, y0: number, x1: number, y1: number): Room {
  return { id, name: id, vertices: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], properties3D: { ceilingHeight: 2400 } } as unknown as Room;
}

/** 8 × 6 m (wall centre lines), split at x = 4000 into two rooms; walls 2700. */
const WALLS: Wall[] = [
  wall('s', 0, 0, 8000, 0), wall('e', 8000, 0, 8000, 6000), wall('n', 8000, 6000, 0, 6000), wall('w', 0, 6000, 0, 0),
  wall('mid', 4000, 0, 4000, 6000),
];
const ROOMS: Room[] = [room('a', 100, 100, 3900, 5900), room('b', 4100, 100, 7900, 5900)];

function scenarioParts(id: Parameters<typeof applyScenarioCommand>[0], ceilingMm = 2400): BuildingPart[] {
  let n = 0;
  return applyScenarioCommand(id, [], WALLS, ROOMS, { wallTopMm: 2700, ceilingMm, newId: () => `p${(n += 1)}` }).add ?? [];
}

describe('a concrete slab over a tile ceiling', () => {
  const parts = scenarioParts('slab-tiles');
  const routing = buildingRouting(resolveBuilding(parts, WALLS, ROOMS))!;

  it('services keep between the tiles\' top plus their lift-in space and the slab\'s soffit', () => {
    const tiles = ceilingSystem('tile-600');
    expect(routing.ceilingFaceMm).toBe(2400);
    expect(routing.voidBottomMm).toBe(2400 + tiles.depthMm + tiles.clearAboveMm);
    expect(routing.soffitMm).toBe(2700);
    expect(routing.lowestStructureMm).toBe(2700);
  });

  it('keeps nothing out: one soffit, one ceiling', () => {
    expect(routing.keepOuts).toEqual([]);
  });

  it('says it in one line', () => {
    expect(routing.summary).toBe(`Concrete slab · soffit 2700 · ${ceilingSystem('tile-600').short.toLowerCase()} at 2400 · void ${2700 - 2440} mm`);
  });
});

describe('a clay tile hip roof over a board ceiling', () => {
  const parts = scenarioParts('clay-roof-board');
  const building = resolveBuilding(parts, WALLS, ROOMS);
  const routing = buildingRouting(building)!;
  const board = ceilingSystem('board');
  const floor = 2400 + board.depthMm + board.clearAboveMm;

  it('the soffit level is capped above the void\'s floor; the lowest is at the rooms\' edge, just above the wall plate', () => {
    expect(routing.voidBottomMm).toBe(floor);
    expect(routing.soffitMm).toBe(floor + ROUTING_DEPTH_MM);
    // Over the ceilings (from the walls' inner face, 200 mm in from the outer face where the roof rises at 30°).
    expect(routing.lowestStructureMm).toBeGreaterThanOrEqual(2700);
    expect(routing.lowestStructureMm).toBeLessThanOrEqual(2700 + Math.ceil(200 * Math.tan(Math.PI / 6)));
  });

  it('keeps services out of the roof towards the eaves, never under its underside', () => {
    const structure = routing.keepOuts.filter((box) => box.reason === 'structure');
    expect(structure.length).toBeGreaterThan(3);
    for (const box of structure) {
      // Every box sits on or above the roof's underside at each of its corners (it never reaches into the void).
      for (const point of [{ x: box.minX, y: box.minY }, { x: box.maxX, y: box.minY }, { x: box.minX, y: box.maxY }, { x: box.maxX, y: box.maxY }]) {
        const at = envelopeAt(building, point);
        if (at.structureMm !== null) expect(box.minZ).toBeLessThanOrEqual(at.structureMm + 1);
      }
      expect(box.maxZ).toBeGreaterThan(routing.soffitMm!);
      expect(box.partId).toBe(parts.find((part) => part.kind === 'roof')!.id);
    }
  });

  it('near an outer wall, a level above the roof\'s underside is kept out; low down, or in the middle, it is free', () => {
    // The roof rises from the walls' outer face (x = −100): 300 mm in, its underside is at 2700 + 300 tan 30° ≈ 2873.
    expect(keepOutsAt(routing, { x: 200, y: 3000 }, 2900).length).toBeGreaterThan(0);
    expect(keepOutsAt(routing, { x: 200, y: 3000 }, floor + 50)).toEqual([]);
    expect(keepOutsAt(routing, { x: 2000, y: 3000 }, 2900)).toEqual([]);
  });

  it('gives the wall line its services come in through (the roof sits on the walls\' outer face)', () => {
    expect(routing.outlines).toHaveLength(1);
    const xs = routing.outlines[0]!.map((point) => point.x);
    expect(Math.min(...xs)).toBe(-100);
    expect(Math.max(...xs)).toBe(8100);
  });

  it('keeps nothing out beyond the wall line (the overhang)', () => {
    for (const box of routing.keepOuts) {
      expect(box.minX).toBeGreaterThanOrEqual(0);
      expect(box.maxX).toBeLessThanOrEqual(8000);
      expect(box.minY).toBeGreaterThanOrEqual(0);
      expect(box.maxY).toBeLessThanOrEqual(6000);
    }
  });
});

describe('a room with a higher ceiling', () => {
  const parts = scenarioParts('slab-board');
  const raised: CeilingPart = { ...defaultCeiling('board', 2550), id: 'high', name: 'Higher', source: { kind: 'rooms', rooms: [{ id: 'b' }] } } as unknown as CeilingPart;
  const routing = buildingRouting(resolveBuilding([...parts, raised], WALLS, ROOMS))!;

  it('the void\'s floor is the one most of the ceilings have; the higher room is kept out below its own', () => {
    const board = ceilingSystem('board');
    expect(routing.ceilingFaceMm).toBe(2400);
    const ceiling = routing.keepOuts.filter((box) => box.reason === 'ceiling');
    expect(ceiling.length).toBeGreaterThan(0);
    expect(Math.max(...ceiling.map((box) => box.maxZ))).toBeGreaterThanOrEqual(2550 + board.depthMm + board.clearAboveMm);
    for (const box of ceiling) expect(box.minX).toBeGreaterThanOrEqual(4000);
  });
});

describe('an exposed slab (no ceiling)', () => {
  it('has a soffit and no void floor', () => {
    const routing = buildingRouting(resolveBuilding(scenarioParts('slab-exposed'), WALLS, ROOMS))!;
    expect(routing.voidBottomMm).toBeNull();
    expect(routing.soffitMm).toBe(2700);
    expect(routing.summary).toContain('no ceiling');
  });
});

describe('nothing to read', () => {
  it('is null without parts', () => {
    expect(buildingRouting(resolveBuilding([], WALLS, ROOMS))).toBeNull();
  });
});

describe('the user\'s building (three-rectangle hip roof)', () => {
  const path = 'D:/claude-perf/scenes/building-routed.json';
  it.skipIf(!fs.existsSync(path))('makes a modest number of keep-outs, quickly', () => {
    const { scene } = JSON.parse(fs.readFileSync(path, 'utf8'));
    const parts = applyScenarioCommand('clay-roof-board', [], scene.walls, scene.rooms, { wallTopMm: 2700, ceilingMm: 2400 }).add ?? [];
    const building = resolveBuilding(parts, scene.walls, scene.rooms);
    const started = performance.now();
    const routing = buildingRouting(building)!;
    const ms = performance.now() - started;
    expect(routing.keepOuts.length).toBeGreaterThan(0);
    expect(routing.keepOuts.length).toBeLessThan(400);
    expect(ms).toBeLessThan(4000);
    expect(routing.summary).toMatch(/roof, 30°/);
  });
});

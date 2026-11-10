// The building section from the parts: outlines from the walls and rooms, slabs, roofs, ceilings sharing the rooms,
// the void at a point; the scenario command (walls and room heights follow); the reflected ceiling plan (balanced
// grid, openings, access panels); saved parts read back.
import { describe, expect, it } from 'vitest';

import type { BuildingPart, CeilingPart, HvacElement, Room, Wall } from '../types';

import { ceilingSystem, defaultCeiling } from './buildingCatalog';
import { applyScenarioCommand, isGeneratedPart, longAxisDeg, roomCeilingUpdates, topOfWalls, updatePartCommand } from './buildingCommands';
import { envelopeAt, resolveBuilding, voidDepthAt, voidGrid } from './buildingModel';
import { normalizeBuildingParts } from './buildingNormalize';
import { buildingOutline, roomRef } from './buildingOutline';
import { accessPanels, ceilingLines, ceilingOpenings } from './ceilingLayout';
import { polygonsArea } from './polygon2d';

function wall(id: string, x0: number, y0: number, x1: number, y1: number, height = 2900, extra: Partial<Wall> = {}): Wall {
  return {
    id, startPoint: { x: x0, y: y0 }, endPoint: { x: x1, y: y1 }, thickness: 200, material: 'brick', layer: 'structural',
    properties3D: { height, baseElevation: 0 }, openings: [], connectedWalls: [], ...extra,
  } as unknown as Wall;
}

function room(id: string, x0: number, y0: number, x1: number, y1: number, name = id): Room {
  return {
    id, name, vertices: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }],
    properties3D: { ceilingHeight: 2400 },
  } as unknown as Room;
}

/** A 6 × 4 m box (wall centre lines), 200 mm walls, split by a wall at x = 3000 into two rooms. */
const WALLS: Wall[] = [
  wall('s', 0, 0, 6000, 0), wall('e', 6000, 0, 6000, 4000), wall('n', 6000, 4000, 0, 4000), wall('w', 0, 4000, 0, 0),
  wall('mid', 3000, 0, 3000, 4000),
];
const ROOMS: Room[] = [room('a', 100, 100, 2900, 3900, 'Office A'), room('b', 3100, 100, 5900, 3900, 'Office B')];

function ids(): () => string {
  let next = 0;
  return () => `p${(next += 1)}`;
}

function applied(scenario: Parameters<typeof applyScenarioCommand>[0], existing: BuildingPart[] = []): BuildingPart[] {
  const command = applyScenarioCommand(scenario, existing, WALLS, ROOMS, { newId: ids() });
  return [...existing.filter((part) => !(command.removeIds ?? []).includes(part.id)), ...(command.add ?? [])];
}

describe('outlines', () => {
  it('the building outline is the walls\' outer faces', () => {
    const outline = buildingOutline(WALLS, ROOMS);
    expect(outline).toHaveLength(1);
    expect(polygonsArea(outline) / 1e6).toBeCloseTo(6.2 * 4.2, 2);
  });

  it('a ridge runs along the long side', () => {
    expect(longAxisDeg(buildingOutline(WALLS, ROOMS)) % 180).toBeCloseTo(0, 6);
    const tall = [wall('s', 0, 0, 4000, 0), wall('e', 4000, 0, 4000, 9000), wall('n', 4000, 9000, 0, 9000), wall('w', 0, 9000, 0, 0)];
    expect(Math.abs(longAxisDeg(buildingOutline(tall, [])) % 180)).toBeCloseTo(90, 6);
  });
});

describe('a concrete slab and a tile ceiling', () => {
  const parts = applied('slab-tiles');
  const building = resolveBuilding(parts, WALLS, ROOMS);

  it('makes a slab on the building and a ceiling over every room', () => {
    expect(parts.map((part) => part.kind)).toEqual(['slab', 'ceiling']);
    expect(building.slabs[0]!.soffitMm).toBe(3000);
    expect(building.slabs[0]!.areaM2).toBeCloseTo(6.2 * 4.2, 2);
    expect(building.ceilings[0]!.roomIds.sort()).toEqual(['a', 'b']);
  });

  it('the void runs from the tiles\' top to the soffit', () => {
    const at = envelopeAt(building, { x: 1500, y: 2000 });
    expect(at).toMatchObject({ ceilingFaceMm: 2700, ceilingTopMm: 2700 + ceilingSystem('tile-600').depthMm, structureMm: 3000, structureKind: 'slab' });
    expect(voidDepthAt(building, { x: 1500, y: 2000 })).toBe(3000 - 2740);
    // Inside the wall there is no ceiling.
    expect(voidDepthAt(building, { x: 3000, y: 2000 })).toBeNull();
  });

  it('beams under the slab lower the services\' underside', () => {
    const slab = parts.find((part) => part.kind === 'slab')!;
    const withBeams = parts.map((part) => (part.id === slab.id ? { ...part, beams: { downstandMm: 300, widthMm: 225 } } : part)) as BuildingPart[];
    const b = resolveBuilding(withBeams, WALLS, ROOMS);
    expect(b.slabs[0]!.beams.length).toBeGreaterThanOrEqual(5);
    expect(envelopeAt(b, { x: 1500, y: 2000 }).structureMm).toBe(2700);
  });

  it('the command takes the walls to the soffit and the rooms to the ceiling', () => {
    const command = applyScenarioCommand('slab-tiles', [], WALLS, ROOMS, { newId: ids() });
    expect(command.wallUpdates!.map((entry) => entry.id).sort()).toEqual(['e', 'mid', 'n', 's', 'w']);
    expect(command.wallUpdates!.every((entry) => entry.updates.properties3D!.height === 3000)).toBe(true);
    expect(command.roomUpdates).toEqual([{ id: 'a', ceilingHeight: 2700 }, { id: 'b', ceilingHeight: 2700 }]);
  });

  it('a void map over the ceilings', () => {
    const grid = voidGrid(building, 250)!;
    expect(grid.min).toBe(260);
    expect(grid.max).toBe(260);
  });
});

describe('a clay tile roof and a board ceiling', () => {
  const parts = applied('clay-roof-board');
  const building = resolveBuilding(parts, WALLS, ROOMS);
  const t30 = Math.tan(Math.PI / 6);

  it('a hip roof on the building outline, deeper in the middle than at the walls', () => {
    const roof = building.roofs[0]!;
    expect(roof.part).toMatchObject({ form: 'hip', covering: 'clay-tile', pitchDeg: 30, wallPlateMm: 3000 });
    expect(envelopeAt(building, { x: 1500, y: 2000 }).structureMm).toBeCloseTo(3000 + 1600 * t30, 3);
    const middle = voidDepthAt(building, { x: 1500, y: 2000 })!;
    const nearWall = voidDepthAt(building, { x: 1500, y: 200 })!;
    expect(middle).toBeGreaterThan(nearWall);
    expect(nearWall).toBeCloseTo(3000 + 300 * t30 - 2765, 3);
  });

  it('applying another scenario replaces the parts made from the building, not drawn ones', () => {
    const drawn: BuildingPart = { ...defaultCeiling('strip', 2600), id: 'mine', name: 'Corridor', source: { kind: 'drawn', points: [{ x: 200, y: 200 }, { x: 1000, y: 200 }, { x: 1000, y: 1000 }] } };
    const next = applied('slab-board', [...parts, drawn]);
    expect(next.filter(isGeneratedPart).map((part) => part.kind).sort()).toEqual(['ceiling', 'slab']);
    expect(next.some((part) => part.id === 'mine')).toBe(true);
  });

  it('raising the wall plate takes the walls that met it along', () => {
    const roof = parts.find((part) => part.kind === 'roof')!;
    const walls = WALLS.map((entry) => ({ ...entry, properties3D: { ...entry.properties3D, height: 3000 } })) as Wall[];
    const command = updatePartCommand(roof.id, { wallPlateMm: 3200 }, parts, walls, ROOMS);
    expect(command.wallUpdates!.length).toBe(5);
    expect(command.wallUpdates!.every((entry) => entry.updates.properties3D!.height === 3200)).toBe(true);
  });
});

describe('ceilings share the rooms', () => {
  it('a room\'s own ceiling wins over the one for every room', () => {
    const all: CeilingPart = { ...defaultCeiling('tile-600', 2700), id: 'all', name: 'All', source: { kind: 'rooms', rooms: 'all' } };
    const own: CeilingPart = { ...defaultCeiling('board', 2500), id: 'own', name: 'B', source: { kind: 'rooms', rooms: [roomRef(ROOMS[1]!)] } };
    const building = resolveBuilding([all, own], WALLS, ROOMS);
    expect(envelopeAt(building, { x: 1500, y: 2000 }).ceilingId).toBe('all');
    expect(envelopeAt(building, { x: 4500, y: 2000 })).toMatchObject({ ceilingId: 'own', ceilingFaceMm: 2500 });
    // Each covers the rooms it still has: the room with its own is that one's, and takes its height.
    expect(building.ceilings.map((ceiling) => [ceiling.part.id, ceiling.roomIds])).toEqual([['all', ['a']], ['own', ['b']]]);
    expect(roomCeilingUpdates([all, own], WALLS, ROOMS)).toEqual([{ id: 'a', ceilingHeight: 2700 }, { id: 'b', ceilingHeight: 2500 }]);
  });

  it('a room found again by its anchor when its id changes', () => {
    const own: CeilingPart = { ...defaultCeiling('board', 2500), id: 'own', name: 'B', source: { kind: 'rooms', rooms: [{ id: 'gone', anchor: { x: 4500, y: 2000 } }] } };
    const building = resolveBuilding([own], WALLS, ROOMS);
    expect(building.ceilings[0]!.roomIds).toEqual(['b']);
  });
});

describe('the reflected ceiling plan', () => {
  const zone = [[{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 2000 }, { x: 0, y: 2000 }]];
  const tiles = { part: { ...defaultCeiling('tile-600'), id: 'c', name: 'c', source: { kind: 'rooms' as const, rooms: 'all' as const } }, system: ceilingSystem('tile-600') };

  it('a balanced grid: equal cut tiles at opposite walls, at least half a tile', () => {
    const lines = ceilingLines(tiles, zone);
    const xs = lines.filter((line) => Math.abs(line.a.x - line.b.x) < 1e-6).map((line) => Math.round(line.a.x)).sort((p, q) => p - q);
    const ys = lines.filter((line) => Math.abs(line.a.y - line.b.y) < 1e-6).map((line) => Math.round(line.a.y)).sort((p, q) => p - q);
    expect(xs).toEqual([300, 900, 1500, 2100, 2700]);
    expect(ys).toEqual([400, 1000, 1600]);
  });

  const ducted = {
    id: 'u', type: 'ducted-ac', position: { x: 1000, y: 500 }, width: 900, depth: 600, height: 280, elevation: 2750, rotation: 0,
    properties: {},
  } as unknown as HvacElement;
  const kit = { id: 'k', type: 'refrigerant-branch-kit', position: { x: 2500, y: 1500 }, width: 100, depth: 100, height: 100, elevation: 2800, rotation: 0, properties: {} } as unknown as HvacElement;
  const cassette = { id: 'c1', type: 'ceiling-cassette-ac', position: { x: 200, y: 200 }, width: 600, depth: 600, height: 250, elevation: 2700, rotation: 0, properties: {} } as unknown as HvacElement;

  it('a board ceiling gets a panel under each ducted unit\'s control side and each branch kit', () => {
    const board = { ...tiles, part: { ...tiles.part, system: 'board' as const }, system: ceilingSystem('board') };
    const panels = accessPanels(board, zone, [ducted, kit, cassette], () => ({ x: -1, y: 0 }));
    expect(panels.map((panel) => panel.kind).sort()).toEqual(['branch-kit', 'unit']);
    const unit = panels.find((panel) => panel.kind === 'unit')!;
    expect(unit.widthMm).toBe(600);
    expect(unit.center.x).toBeCloseTo(1450 - (450 - 300 - 50), 6);
  });

  it('tiles lift out: no panels; cassettes cut their opening', () => {
    expect(accessPanels(tiles, zone, [ducted, kit], () => null)).toEqual([]);
    expect(ceilingOpenings(zone, [ducted, cassette]).map((opening) => opening.elementId)).toEqual(['c1']);
  });
});

describe('saved parts', () => {
  it('read back checked and clamped, unreadable ones dropped', () => {
    const parts = normalizeBuildingParts([
      { id: 'r', kind: 'roof', name: 'Roof', source: { kind: 'building' }, form: 'hip', covering: 'metal-sheet', pitchDeg: 120 },
      { id: 'c', kind: 'ceiling', source: { kind: 'building' } },
      { id: 'x', kind: 'wall' },
      { id: 'r', kind: 'slab', source: { kind: 'building' } },
      { id: 's', kind: 'slab', source: { kind: 'drawn', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }, thicknessMm: 10 },
    ]);
    expect(parts.map((part) => part.id)).toEqual(['r', 's']);
    expect(parts[0]).toMatchObject({ pitchDeg: 75, covering: 'metal-sheet', structure: 'steel-purlins' });
    expect(parts[1]).toMatchObject({ thicknessMm: 75 });
  });

  it('the walls\' usual top', () => {
    expect(topOfWalls(WALLS)).toBe(2900);
  });
});

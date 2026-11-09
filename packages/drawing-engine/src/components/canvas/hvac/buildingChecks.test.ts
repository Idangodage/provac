// The building's checks: units off the ceiling (seated by the fix), services in the slab or in the space over the
// ceiling, a roof pitched too low, a ceiling with no void.
import { describe, expect, it } from 'vitest';

import { ceilingSystem, defaultCeiling } from '../../../building/buildingCatalog';
import { applyScenarioCommand } from '../../../building/buildingCommands';
import { resolveBuilding } from '../../../building/buildingModel';
import type { BuildingPart, HvacElement, Room, RoofPart, Wall } from '../../../types';

import { buildingCheckReport, checkBuilding } from './buildingChecks';

function wall(id: string, x0: number, y0: number, x1: number, y1: number): Wall {
  return {
    id, startPoint: { x: x0, y: y0 }, endPoint: { x: x1, y: y1 }, thickness: 200, material: 'brick', layer: 'structural',
    properties3D: { height: 2700, baseElevation: 0 }, openings: [], connectedWalls: [],
  } as unknown as Wall;
}
const WALLS: Wall[] = [wall('s', 0, 0, 8000, 0), wall('e', 8000, 0, 8000, 6000), wall('n', 8000, 6000, 0, 6000), wall('w', 0, 6000, 0, 0)];
const ROOMS: Room[] = [{ id: 'r', name: 'Office', vertices: [{ x: 100, y: 100 }, { x: 7900, y: 100 }, { x: 7900, y: 5900 }, { x: 100, y: 5900 }], properties3D: { ceilingHeight: 2400 } } as unknown as Room];

function parts(scenario: Parameters<typeof applyScenarioCommand>[0]): BuildingPart[] {
  let n = 0;
  return applyScenarioCommand(scenario, [], WALLS, ROOMS, { wallTopMm: 2700, ceilingMm: 2400, newId: () => `p${(n += 1)}` }).add ?? [];
}
function pipe(id: string, type: 'refrigerant-pipe' | 'condensate-pipe', z: number, extra: Record<string, unknown> = {}): HvacElement {
  const nodes = [{ x: 1000, y: 3000, z }, { x: 7000, y: 3000, z }];
  return {
    id, type, label: id, position: { x: 1000, y: 3000 }, rotation: 0, elevation: z, width: 6000, depth: 30, height: 30,
    properties: { routeNodes3d: nodes, routePoints: nodes.map(({ x, y }) => ({ x, y })), ...extra },
  } as unknown as HvacElement;
}
const cassette = (id: string, elevation: number): HvacElement => ({
  id, type: 'ceiling-cassette-ac', label: id, position: { x: 1500, y: 1500 }, rotation: 0, elevation, width: 840, depth: 840, height: 250, properties: {},
} as unknown as HvacElement);

describe('a slab over a tile ceiling at 2400', () => {
  const building = resolveBuilding(parts('slab-tiles'), WALLS, ROOMS);
  const tiles = ceilingSystem('tile-600');
  const floor = 2400 + tiles.depthMm + tiles.clearAboveMm;

  it('a cassette 100 mm low: not seated, and the fix seats it', () => {
    const [issue] = checkBuilding([cassette('c1', 2300)], building);
    expect(issue!.code).toBe('BUILDING_UNIT_OFF');
    expect(issue!.fix).toEqual({ kind: 'seat-units', unitIds: ['c1'] });
    expect(checkBuilding([cassette('c2', 2400)], building)).toEqual([]);
  });

  it('a refrigerant line through the slab is an error; one in the void is fine', () => {
    const into = checkBuilding([pipe('high', 'refrigerant-pipe', 2690)], building);
    expect(into.map((issue) => issue.code)).toEqual(['BUILDING_IN_STRUCTURE']);
    expect(into[0]!.level).toBe('error');
    expect(checkBuilding([pipe('in', 'refrigerant-pipe', floor + 60)], building)).toEqual([]);
  });

  it('a drain in the space kept over the tiles (above their face) is flagged', () => {
    const issues = checkBuilding([pipe('drain', 'condensate-pipe', 2470)], building);
    expect(issues.map((issue) => issue.code)).toEqual(['BUILDING_LIFT_SPACE']);
  });

  it('as a report, counted by level', () => {
    const report = buildingCheckReport([cassette('c1', 2300), pipe('high', 'refrigerant-pipe', 2690)], building);
    expect(report.counts.error).toBe(1);
    expect(report.counts.warning).toBe(1);
    expect(report.commitBlocked).toBe(false);
  });
});

describe('roofs and ceilings', () => {
  it('a metal roof pitched under its covering\'s minimum', () => {
    const list = parts('metal-roof-tiles').map((part) => (part.kind === 'roof' ? { ...part, pitchDeg: 3 } as RoofPart : part));
    const issues = checkBuilding([], resolveBuilding(list, WALLS, ROOMS));
    expect(issues.map((issue) => issue.code)).toContain('BUILDING_PITCH_LOW');
    expect(issues.find((issue) => issue.code === 'BUILDING_PITCH_LOW')!.fix).toEqual({ kind: 'open-building-panel' });
  });

  it('a ceiling at the slab leaves no void', () => {
    const slab = parts('slab-exposed').filter((part) => part.kind === 'slab');
    const high = { ...defaultCeiling('board', 2680), id: 'high', name: 'High ceiling', source: { kind: 'rooms', rooms: 'all' } } as unknown as BuildingPart;
    const issues = checkBuilding([], resolveBuilding([...slab, high], WALLS, ROOMS));
    expect(issues.map((issue) => issue.code)).toEqual(['BUILDING_CEILING_HIGH']);
  });

  it('nothing without parts', () => {
    expect(checkBuilding([cassette('c', 2000)], resolveBuilding([], WALLS, ROOMS))).toEqual([]);
  });
});

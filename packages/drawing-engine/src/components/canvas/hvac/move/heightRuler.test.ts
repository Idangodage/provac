// The height ruler: the unit against the ceiling and the slab, its stops, its clearances in words.
import { describe, expect, it } from 'vitest';

import { applyScenarioCommand } from '../../../../building/buildingCommands';
import { resolveBuilding } from '../../../../building/buildingModel';
import type { HvacElement, Room, Wall } from '../../../../types';

import { heightRulerScale, heightRulerView, spreadLabelYs } from './heightRuler';

function wall(id: string, x0: number, y0: number, x1: number, y1: number): Wall {
  return {
    id, startPoint: { x: x0, y: y0 }, endPoint: { x: x1, y: y1 }, thickness: 200, material: 'brick', layer: 'structural',
    properties3D: { height: 2900, baseElevation: 0 }, openings: [], connectedWalls: [],
  } as unknown as Wall;
}
const WALLS: Wall[] = [wall('s', 0, 0, 8000, 0), wall('e', 8000, 0, 8000, 6000), wall('n', 8000, 6000, 0, 6000), wall('w', 0, 6000, 0, 0)];
const ROOMS: Room[] = [{ id: 'r', name: 'Office', vertices: [{ x: 100, y: 100 }, { x: 7900, y: 100 }, { x: 7900, y: 5900 }, { x: 100, y: 5900 }], properties3D: { ceilingHeight: 2400 } } as unknown as Room];
const ducted = (elevation: number): HvacElement => ({ id: 'd', type: 'ducted-ac', label: 'FDU-1', position: { x: 3000, y: 2500 }, rotation: 0, elevation, width: 1000, depth: 700, height: 250, properties: {} } as unknown as HvacElement);

describe('a ducted unit under a slab at 2900 over tiles at 2400', () => {
  let n = 0;
  const building = resolveBuilding(applyScenarioCommand('slab-tiles', [], WALLS, ROOMS, { wallTopMm: 2900, ceilingMm: 2400, newId: () => `p${(n += 1)}` }).add ?? [], WALLS, ROOMS);
  const fallback = { ceilingMm: 2400, soffitMm: 2900 };

  it('seated: fits, with its clearances; its stops are seated and the highest that fits', () => {
    const ruler = heightRulerView(ducted(2515), building, fallback)!;
    expect(ruler.status).toBe('fits');
    expect(ruler.stops).toEqual([{ mm: 2515, label: 'seated' }, { mm: 2900 - 250 - 25, label: 'highest that fits' }]);
    expect(ruler.summary).toBe('110 mm to the slab · 0 mm over the ceiling');
  });

  it('low: in the clear space; lower still: below the ceiling (a clash)', () => {
    expect(heightRulerView(ducted(2470), building, fallback)!).toMatchObject({ status: 'clear-space', summary: '155 mm to the slab · 45 mm into the ceiling\'s clear space' });
    expect(heightRulerView(ducted(2350), building, fallback)!.status).toBe('clash');
  });

  it('high: into the slab', () => {
    expect(heightRulerView(ducted(2700), building, fallback)!).toMatchObject({ status: 'clash', summary: '75 mm into the slab (hangers) · 185 mm over the ceiling' });
  });

  it('no building: the drawing\'s ceiling and soffit', () => {
    const ruler = heightRulerView(ducted(2500), null, fallback)!;
    expect(ruler.structureWord).toBe('soffit');
    expect(ruler.stops).toEqual([{ mm: 2625, label: 'highest that fits' }]);
  });
});

describe('the ruler\'s scale', () => {
  const view = (structureMm: number, stops: number[] = []) => ({
    bottomMm: 2400, topMm: 2650, ceilingFaceMm: 2400, voidBottomMm: 2515, structureMm, structureWord: 'roof',
    stops: stops.map((mm, index) => ({ mm, label: index ? 'highest that fits' : 'seated' })), status: 'clear-space' as const, summary: '',
  });

  it('a roof far over the unit is drawn short, across a break; the levels near the unit keep their scale', () => {
    const near = heightRulerScale(view(2900), 8, 104);
    expect(near.breaks).toEqual([]);
    const far = heightRulerScale(view(5235), 8, 104);
    expect(far.breaks).toHaveLength(1);
    // The ceiling and the void's floor stand well apart on the tall roof's ruler too.
    expect(far.y(2400) - far.y(2515)).toBeGreaterThan(10);
    expect(far.y(5235)).toBeCloseTo(8 + (50 / (60 + 250 + 180 + 50)) * 96, 5);
    // In order, top to bottom.
    expect(far.y(5235)).toBeLessThan(far.breaks[0]!);
    expect(far.breaks[0]!).toBeLessThan(far.y(2650));
  });

  it('labels too close are moved apart, in their order, within the ruler', () => {
    expect(spreadLabelYs([50, 52, 20], 10)).toEqual([50, 60, 20]);
    expect(spreadLabelYs([100, 104], 10, 105)).toEqual([95, 105]);
  });
});

// The building's top on the plan: tags placed clear of the equipment, a slab's tag with the plan's tags, a flat roof's
// name (it has no ridge to be picked by), access panels in a board ceiling, the void map's runs.
import { describe, expect, it } from 'vitest';

import { ceilingSystem, defaultCeiling, defaultRoof, defaultSlab } from '../../../building/buildingCatalog';
import { resolveBuilding } from '../../../building/buildingModel';
import type { BuildingPart, HvacElement, Room, Wall } from '../../../types';

import { ceilingPlanMarkup, roofPlanMarkup, slabPlanMarkup, tagPoint, voidMapMarkup } from './buildingPlanMarkup';

const zone = [[{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }]];
const unit = {
  id: 'u', type: 'ducted-ac', position: { x: 2400, y: 1500 }, width: 1200, depth: 1000, height: 280, elevation: 2750, rotation: 0, properties: {},
} as unknown as HvacElement;
const rect = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const drawn = (points: ReturnType<typeof rect>) => ({ kind: 'drawn' as const, points });

describe('tags on the plan', () => {
  it('a tag goes where it does not sit on a unit', () => {
    const at = tagPoint(zone, [unit], 400);
    const inside = at.x + 400 > unit.position.x && at.x - 400 < unit.position.x + unit.width && at.y > unit.position.y && at.y < unit.position.y + unit.depth;
    expect(inside).toBe(false);
    expect(at.x).toBeGreaterThan(0);
    expect(at.x).toBeLessThan(6000);
  });

  it('a slab shows its tag with the plan\'s tags, at the point given', () => {
    const slab: BuildingPart = { ...defaultSlab('roof'), id: 's', name: 'Slab', source: drawn(rect(0, 0, 6000, 4000)) };
    const resolved = resolveBuilding([slab], [] as Wall[], [] as Room[]).slabs[0]!;
    expect(slabPlanMarkup(resolved, { k: 0.1, selected: false })).not.toContain('Slab · soffit');
    const tagged = slabPlanMarkup(resolved, { k: 0.1, selected: false }, { x: 1000, y: 3000 }, true);
    expect(tagged).toContain('Slab · soffit 3000');
    expect(tagged).toContain('x="1000" y="3000"');
  });

  it('a roof with no ridge or hip shows its name (it is picked by it); a gable only when selected', () => {
    const flat: BuildingPart = { ...defaultRoof('metal-sheet', 'flat'), id: 'f', name: 'Metal sheet roof', source: drawn(rect(0, 0, 6000, 4000)) };
    const gable: BuildingPart = { ...defaultRoof('clay-tile', 'gable'), id: 'g', name: 'Clay tile roof', source: drawn(rect(0, 0, 6000, 4000)) };
    const [flatRoof, gableRoof] = resolveBuilding([flat, gable], [] as Wall[], [] as Room[]).roofs;
    expect(roofPlanMarkup(flatRoof!, { k: 0.1, selected: false })).toContain('Metal sheet roof · flat');
    expect(roofPlanMarkup(gableRoof!, { k: 0.1, selected: false })).not.toContain('Clay tile roof ·');
    expect(roofPlanMarkup(gableRoof!, { k: 0.1, selected: true })).toContain('Clay tile roof · 30°');
  });
});

describe('the reflected ceiling plan', () => {
  it('a board ceiling marks an access panel under the ducted unit; tiles do not', () => {
    const board = { part: { ...defaultCeiling('board'), id: 'c', name: 'c', source: drawn(rect(0, 0, 6000, 4000)) }, system: ceilingSystem('board'), zones: [zone], roomIds: [], faceMm: 2700, topMm: 2765, areaM2: 24 };
    expect(ceilingPlanMarkup(board, { k: 0.1, selected: false }, { hvacElements: [unit], tags: true })).toContain('data-access-panel="unit:u"');
    const tiles = { ...board, part: { ...board.part, system: 'tile-600' as const }, system: ceilingSystem('tile-600') };
    expect(ceilingPlanMarkup(tiles, { k: 0.1, selected: false }, { hvacElements: [unit], tags: true })).not.toContain('data-access-panel');
  });

  it('the void map merges a row\'s cells of one colour', () => {
    const grid = { originX: 0, originY: 0, cellMm: 100, columns: 4, rows: 1, depths: Float64Array.from([500, 600, 300, Number.NaN]), min: 300, max: 600 };
    const markup = voidMapMarkup(grid);
    expect(markup.match(/<rect /g)).toHaveLength(2);
    expect(markup).toContain('width="200"');
  });
});

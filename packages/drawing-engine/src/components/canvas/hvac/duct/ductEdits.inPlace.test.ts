// A placed duct edited in place (DuctOverlay's handles): a point put in a straight to offset half of it, taken out
// again, a corner moved with its legs keeping their angles, the take-offs on the run staying where they are in the room.
import { describe, expect, it } from 'vitest';

import type { HvacElement } from '../../../../types';

import { applyInsertDuctVertex, applyRemoveDuctCollinearVertex, insertDuctVertex, moveDuctCorner } from './ductEdits';
import { buildDuctRunElement, readDuctRunSpec, type DuctPoint3, type DuctRunSpec } from './ductTypes';

function spec(path: DuctPoint3[], extra: Partial<DuctRunSpec> = {}): DuctRunSpec {
  return {
    version: 1, service: 'supply', construction: 'gi-bare', path,
    legs: path.slice(1).map(() => ({ widthMm: 400, heightMm: 250 })), insulationThicknessMm: 0, pressureClassPa: null, jointSystem: null,
    start: { kind: 'unit-port', unitId: 'u1', portId: 'sa', connector: true }, end: { kind: 'end-cap' }, nodeOverrides: {}, locked: false,
    ...extra,
  } as DuctRunSpec;
}

const z = 2700;
const straight = spec([{ x: 0, y: 0, z }, { x: 3000, y: 0, z }]);
const main = buildDuctRunElement(straight, { id: 'main' }) as HvacElement;
/** A branch taken off the main's straight 2000 mm along. */
const branch = buildDuctRunElement(spec([{ x: 2000, y: 0, z }, { x: 2000, y: 1500, z }], {
  legs: [{ widthMm: 200, heightMm: 200 }],
  start: { kind: 'tap', parentRunId: 'main', legIndex: 0, stationMm: 2000, side: 1, style: 'shoe-45' },
} as Partial<DuctRunSpec>), { id: 'branch' }) as HvacElement;

const axisAligned = (path: DuctPoint3[]) => path.slice(1).every((p, i) => Math.abs(p.x - path[i]!.x) < 0.5 || Math.abs(p.y - path[i]!.y) < 0.5);

describe('a placed duct edited in place', () => {
  it('a point put in a straight splits it where clicked (to 10 mm), two legs of its section', () => {
    const split = insertDuctVertex(straight, 0, { x: 1234, y: 60 })!;
    expect(split.insertedNodeIndex).toBe(1);
    expect(split.stationMm).toBe(1230);
    expect(split.spec.path.map((p) => [p.x, p.y])).toEqual([[0, 0], [1230, 0], [3000, 0]]);
    expect(split.spec.legs).toEqual([{ widthMm: 400, heightMm: 250 }, { widthMm: 400, heightMm: 250 }]);
  });

  it('the take-off past the new point keeps its place in the room; taking the point out puts it back as it was', () => {
    const inserted = applyInsertDuctVertex([main, branch], main, 0, { x: 1230, y: 0 })!;
    const run = inserted.find((element) => element.id === 'main')!;
    const moved = inserted.find((element) => element.id === 'branch')!;
    expect(readDuctRunSpec(run)!.path).toHaveLength(3);
    expect(readDuctRunSpec(moved)!.start).toMatchObject({ kind: 'tap', legIndex: 1, stationMm: 770 });
    const removed = applyRemoveDuctCollinearVertex([run, moved], run, 1)!;
    expect(readDuctRunSpec(removed.find((element) => element.id === 'main')!)!.path.map((p) => [p.x, p.y])).toEqual([[0, 0], [3000, 0]]);
    expect(readDuctRunSpec(removed.find((element) => element.id === 'branch')!)!.start).toMatchObject({ legIndex: 0, stationMm: 2000 });
  });

  it('a corner moved keeps every leg square (the legs either side move across, to 10 mm)', () => {
    const run = spec([{ x: 0, y: 0, z }, { x: 1000, y: 0, z }, { x: 1000, y: 2000, z }, { x: 3000, y: 2000, z }]);
    const moved = moveDuctCorner(run, 2, { x: 1303, y: 2000 })!;
    expect(moved).not.toBeNull();
    const path = moved.spec.path;
    expect(path[2]!.x).toBeCloseTo(1300, 6);
    expect(path[2]!.y).toBeCloseTo(2000, 6);
    expect(axisAligned(path)).toBe(true);
    // Its ends stay where they were.
    expect([path[0]!.x, path[0]!.y]).toEqual([0, 0]);
    expect([path.at(-1)!.x, path.at(-1)!.y]).toEqual([3000, 2000]);
  });

  it('nothing to move: an end, or a corner not moved', () => {
    const run = spec([{ x: 0, y: 0, z }, { x: 1000, y: 0, z }, { x: 1000, y: 2000, z }]);
    expect(moveDuctCorner(run, 0, { x: 50, y: 50 })).toBeNull();
    expect(moveDuctCorner(run, 1, { x: 1002, y: 0 })).toBeNull();
  });
});

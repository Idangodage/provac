/** Where a searched layout may lie: inside the one room it serves (docs/hvac-route-quality.md, step 2). */
import { describe, expect, it } from 'vitest';

import type { Point2D } from '../../../../../types';
import type { ServiceCtx } from '../ductAutoContext';

import { insideOutline, layoutGround, runoutInside } from './layoutBounds';

const box = (minX: number, minY: number, maxX: number, maxY: number): Point2D[] => [
  { x: minX, y: minY }, { x: minX, y: maxY }, { x: maxX, y: minY }, { x: maxX, y: maxY },
];
/** An L: 20 by 20 m less its corner beyond (12, 8). */
const L_ROOM: Point2D[] = [
  { x: 0, y: 0 }, { x: 20_000, y: 0 }, { x: 20_000, y: 8000 }, { x: 12_000, y: 8000 }, { x: 12_000, y: 20_000 }, { x: 0, y: 20_000 },
];

describe('a duct inside its room', () => {
  it('inside, and flush with the wall face; not past it, by however little', () => {
    expect(insideOutline(box(1000, 1000, 9000, 1600), L_ROOM)).toBe(true);
    expect(insideOutline(box(1000, 0, 19_000, 600), L_ROOM)).toBe(true);
    expect(insideOutline(box(1000, 19_400, 11_000, 20_000), L_ROOM)).toBe(true);
    expect(insideOutline(box(1000, 19_410, 11_000, 20_010), L_ROOM)).toBe(false);
    expect(insideOutline(box(16_000, 1000, 20_646, 1600), L_ROOM)).toBe(false);
  });

  it("not across a notch of the room, though every corner of it is inside", () => {
    const across = [{ x: 11_000, y: 12_000 }, { x: 11_300, y: 12_300 }, { x: 18_000, y: 5000 }, { x: 18_300, y: 5300 }];
    expect(insideOutline(across, L_ROOM)).toBe(false);
  });

  it('a runout with the radius round it', () => {
    expect(runoutInside([{ x: 5000, y: 200 }, { x: 5500, y: 400 }], 150, L_ROOM)).toBe(true);
    expect(runoutInside([{ x: 5000, y: 100 }, { x: 5500, y: 400 }], 150, L_ROOM)).toBe(false);
  });
});

describe('the ground a service is searched on', () => {
  const service = (terminalsAt: Point2D[], drawn: Partial<ServiceCtx>) => ({
    port: { lip: { x: 2000, y: 2000, z: 2905 } },
    terminals: terminalsAt.map((point, index) => ({ element: { id: `t${index}`, position: { x: point.x - 300, y: point.y - 300 }, width: 600, depth: 600 } })),
    ...drawn,
  }) as unknown as ServiceCtx;
  const wall = { id: 'w', a: { x: 0, y: 0 }, b: { x: 20_000, y: 0 }, thicknessMm: 150, baseZ: 0, topZ: 2700, structural: false };
  const rooms = [{ id: 'L', vertices: L_ROOM }, { id: 'east', vertices: box(21_000, 0, 30_000, 20_000) }];

  it('open where nothing is drawn round it', () => {
    expect(layoutGround(service([{ x: 5000, y: 5000 }], {})).kind).toBe('open');
  });

  it('the room that holds all of it', () => {
    expect(layoutGround(service([{ x: 5000, y: 5000 }, { x: 18_000, y: 4000 }], { rooms, walls: [wall] }))).toEqual({ kind: 'room', outline: L_ROOM });
  });

  it('none where it spans rooms, stands outside them, or has walls and no room', () => {
    expect(layoutGround(service([{ x: 5000, y: 5000 }, { x: 25_000, y: 4000 }], { rooms, walls: [wall] })).kind).toBe('none');
    expect(layoutGround(service([{ x: 18_000, y: 15_000 }], { rooms, walls: [wall] })).kind).toBe('none');
    expect(layoutGround(service([{ x: 5000, y: 5000 }], { walls: [wall] })).kind).toBe('none');
  });
});

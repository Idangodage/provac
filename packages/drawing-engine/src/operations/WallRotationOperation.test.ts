import { describe, expect, it, vi } from 'vitest';

import { WallRotationOperation } from './WallRotationOperation';

const wall = { id: 'wall', startPoint: { x: -100, y: 0 }, endPoint: { x: 100, y: 0 } };
const free = { shift: false, ctrl: false };
const at = (deg: number) => ({
  x: 50 * Math.cos(deg * Math.PI / 180), y: 50 * Math.sin(deg * Math.PI / 180),
});

describe('rotating a wall from its grip', () => {
  it('starts at the wall angle even when the press is off axis', () => {
    const op = new WallRotationOperation(wall, { updateWall: vi.fn() }, at(-68));
    const initial = op.onDrag(at(-68), free);
    expect(initial.startPoint).toEqual(wall.startPoint);
    expect(initial.endPoint).toEqual(wall.endPoint);
    const moved = op.onDrag(at(-58), free);
    expect(moved.deltaAngleDeg).toBeCloseTo(10);
    expect(moved.endPoint.x).toBeCloseTo(100 * Math.cos(Math.PI / 18));
  });

  it('crosses the angle wrap smoothly and snaps the wall to the chosen increment', () => {
    const updateWall = vi.fn();
    const op = new WallRotationOperation(wall, { updateWall }, at(179));
    expect(op.onDrag(at(-179), free).deltaAngleDeg).toBeCloseTo(2);
    expect(op.onDrag(at(-163), { shift: true, ctrl: false }).absoluteAngleDeg).toBe(15);
    expect(op.onDrag(at(-151), { shift: false, ctrl: true }).absoluteAngleDeg).toBe(45);
    const preview = op.commit();
    expect(updateWall).toHaveBeenCalledWith(wall.id, { startPoint: preview!.startPoint, endPoint: preview!.endPoint });
  });
});

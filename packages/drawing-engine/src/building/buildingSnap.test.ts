// A drawn corner lands on a building corner when one is near, square to the previous corner with Shift, else on a
// 10 mm grid.
import { describe, expect, it } from 'vitest';

import { rectangleCorners, snapCorner } from './buildingSnap';

describe('drawn corners', () => {
  const corners = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }];

  it('snap to the nearest corner within the threshold', () => {
    expect(snapCorner({ x: 5990, y: 12 }, corners, 50, null, false)).toEqual({ point: { x: 6000, y: 0 }, kind: 'corner' });
  });

  it('keep square to the previous corner with Shift', () => {
    expect(snapCorner({ x: 3004, y: 220 }, corners, 50, { x: 1000, y: 200 }, true)).toEqual({ point: { x: 3000, y: 200 }, kind: 'square' });
    expect(snapCorner({ x: 1030, y: 2996 }, corners, 50, { x: 1000, y: 200 }, true)).toEqual({ point: { x: 1000, y: 3000 }, kind: 'square' });
  });

  it('else round to 10 mm', () => {
    expect(snapCorner({ x: 1234.4, y: 5678.6 }, corners, 50, null, false)).toEqual({ point: { x: 1230, y: 5680 }, kind: null });
  });

  it('a rectangle from two corners', () => {
    expect(rectangleCorners({ x: 0, y: 0 }, { x: 10, y: 5 })).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }, { x: 0, y: 5 }]);
  });
});

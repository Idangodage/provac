import { describe, expect, it } from 'vitest';

import { getWallGripLayout } from './wallGripLayout';
import { wallLengthChipPosition } from './wallLengthChipPosition';

describe('wall length editor placement', () => {
  const viewport = { width: 800, height: 600 };
  const chip = { width: 195, height: 38 };
  it.each([
    [{ x: 400, y: 30 }, { x: 400, y: 570 }],
    [{ x: 772, y: 565 }, { x: 42, y: 565 }],
    [{ x: 50, y: 220 }, { x: 67, y: 237 }],
  ])('keeps the expanded input on screen and outside the edit targets', (start, end) => {
    const position = wallLengthChipPosition(start, end, 12, 0, chip, viewport)!;
    expect(position.x).toBeGreaterThanOrEqual(0);
    expect(position.y).toBeGreaterThanOrEqual(0);
    expect(position.x + chip.width).toBeLessThanOrEqual(viewport.width);
    expect(position.y + chip.height).toBeLessThanOrEqual(viewport.height);
    const grips = getWallGripLayout(start, end, 12, 0);
    for (const point of [grips.start, grips.end, grips.center, grips.interior, grips.exterior, grips.rotation]) {
      expect(point.x < position.x - 12 || point.x > position.x + chip.width + 12 ||
        point.y < position.y - 12 || point.y > position.y + chip.height + 12).toBe(true);
    }
  });
  it('hides the editor when its wall midpoint leaves the viewport', () => {
    expect(wallLengthChipPosition({ x: -350, y: 300 }, { x: -50, y: 300 }, 12, 0, chip, viewport)).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';

import { getWallGripLayout } from './wallGripLayout';

describe('wall edit grip placement', () => {
  it('keeps every 24px hit box clear at arbitrary wall angles and zoom levels', () => {
    for (const screenLength of [4, 17, 34, 52, 70, 120, 600]) {
      for (const angle of [0, Math.PI / 8, Math.PI / 4, Math.PI / 2, Math.PI]) {
        for (const mmPerPixel of [0.25, 4, 50]) {
          const length = screenLength * mmPerPixel;
          const layout = getWallGripLayout(
            { x: 100, y: 80 },
            { x: 100 + Math.cos(angle) * length, y: 80 + Math.sin(angle) * length },
            180, 0, mmPerPixel,
          );
          const points = [layout.start, layout.end, layout.center, layout.interior, layout.exterior, layout.rotation];
          points.forEach((point, index) => {
            for (const other of points.slice(index + 1)) {
              const screenGap = Math.max(Math.abs(point.x - other.x), Math.abs(point.y - other.y)) / mmPerPixel;
              expect(screenGap).toBeGreaterThanOrEqual(24);
            }
          });
        }
      }
    }
  });

  it('anchors face controls to the corresponding face of an offset wall', () => {
    const layout = getWallGripLayout({ x: 0, y: 100 }, { x: 800, y: 100 }, 80, 10);
    expect(layout.mid).toEqual({ x: 400, y: 100 });
    expect(layout.center).toEqual(layout.mid);
    expect(layout.interiorAnchor.y).toBe(150);
    expect(layout.exteriorAnchor.y).toBe(70);
    expect(layout.interior.y).toBeGreaterThan(layout.interiorAnchor.y);
    expect(layout.exterior.y).toBeLessThan(layout.exteriorAnchor.y);
    expect(layout.rotationAnchor.x).toBeGreaterThan(layout.mid.x);
    expect(layout.interiorAnchor.x).toBeLessThan(layout.mid.x);
  });
});

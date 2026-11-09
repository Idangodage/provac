import { describe, expect, it } from 'vitest';

import { DEFAULT_BEVEL_CONTROL, DEFAULT_WALL_3D, type Point2D, type Wall } from '../../../types';
import { computeOffsetLines } from '../wall/WallGeometry';

import { buildUnifiedWallBands } from './wallBands';

function area(ring: Point2D[]): number {
  return Math.abs(ring.reduce((sum, p, index) => {
    const q = ring[(index + 1) % ring.length]!;
    return sum + p.x * q.y - q.x * p.y;
  }, 0)) / 2;
}

describe('opening cutouts in the legacy isometric view', () => {
  it.each(['center', 'left', 'right'] as const)('cuts through the full thickness of a rotated %s-justified wall', (justification) => {
    const startPoint = { x: 800, y: 400 };
    const endPoint = { x: 4400, y: 5200 };
    const thickness = 400;
    const centerlineOffset = justification === 'left' ? -200 : justification === 'right' ? 200 : 0;
    const wall: Wall = {
      id: 'wall', startPoint, endPoint, thickness, centerlineOffset, material: 'brick', layer: 'structural',
      graph: { a: 'a', b: 'b', justification },
      ...computeOffsetLines(startPoint, endPoint, thickness, centerlineOffset),
      startBevel: { ...DEFAULT_BEVEL_CONTROL }, endBevel: { ...DEFAULT_BEVEL_CONTROL }, connectedWalls: [],
      properties3D: { ...DEFAULT_WALL_3D, baseElevation: 300, height: 3000 },
      openings: [{ id: 'window', type: 'window', position: 3000, width: 1200, height: 1200, sillHeight: 900 }],
    };
    const bands = buildUnifiedWallBands([wall]);
    const openingBand = bands.filter((band) => band.baseElevation <= 1800 && band.baseElevation + band.height > 1800);
    const wallArea = openingBand.reduce((sum, band) => sum + area(band.polygon[0]!) - band.polygon.slice(1).reduce((holes, ring) => holes + area(ring), 0), 0);
    expect(wallArea).toBeCloseTo((6000 - 1200) * thickness, 3);
  });
});

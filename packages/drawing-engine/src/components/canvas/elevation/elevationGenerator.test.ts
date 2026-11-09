import { describe, expect, it } from 'vitest';

import { DEFAULT_WALL_3D, type Wall } from '../../../types';

import { createStandardElevationViews } from './elevationGenerator';

describe('hosted openings in elevation drawings', () => {
  it.each([0, 450, 3200])('keeps doors and window sills on their host wall at elevation %s', (baseElevation) => {
    const wall = {
      id: 'wall', startPoint: { x: 0, y: 0 }, endPoint: { x: 6000, y: 0 }, thickness: 200,
      material: 'brick', properties3D: { ...DEFAULT_WALL_3D, baseElevation },
      openings: [
        { id: 'door', type: 'door', position: 1500, width: 900, height: 2100 },
        { id: 'window', type: 'window', position: 4000, width: 1200, height: 1200, sillHeight: 900 },
      ],
    } as Wall;
    for (const view of createStandardElevationViews([wall], [])) {
      const projection = view.walls[0]!;
      expect(projection.openings[0]).toMatchObject({ yBottom: baseElevation, yTop: baseElevation + 2100 });
      expect(projection.openings[1]).toMatchObject({ yBottom: baseElevation + 900, yTop: baseElevation + 2100 });
      const old = { ...view, sourceHash: view.sourceHash.replace(/^v2:/, '') };
      expect(createStandardElevationViews([wall], [old]).find((next) => next.kind === view.kind)).not.toBe(old);
    }
  });
});

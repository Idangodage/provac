// Scratch (not committed): writes the user's "Open Space 1" (62.3 x 39.8 m, a down-flow IntelliPak-50 on the roof, 60
// square diffusers in front of it) as an app scene for the canvas driver: the capture's walls stretched to the room, a
// roof slab (top 4000), the project's criteria.
import fs from 'node:fs';

import { describe, it } from 'vitest';

import type { Point2D } from '../../../../types';

import { designCriteriaSettings, RECOMMENDED_DESIGN_CRITERIA } from './ductDesignCriteria';
import { theHall } from './zzHall60Probe.test';

const X0 = 1700;
const Y0 = 2600;
const X1 = 64000;
const Y1 = 42500;

describe('scene', () => {
  it('writes the open space', () => {
    const capture = JSON.parse(fs.readFileSync('D:/claude-perf/scenes/user-hall-1117.json', 'utf8')).scene;
    const t = 75;
    const walls = capture.walls.map((wall: Record<string, unknown> & { startPoint: Point2D; endPoint: Point2D }) => {
      const horizontal = Math.abs(wall.startPoint.y - wall.endPoint.y) < 1;
      const low = horizontal ? wall.startPoint.y < 3000 : wall.startPoint.x < 5000;
      const map = (p: Point2D) => (horizontal
        ? { x: p.x < 5000 ? X0 - t : X1 + t, y: low ? Y0 - t : Y1 + t }
        : { x: low ? X0 - t : X1 + t, y: p.y < 3000 ? Y0 - t : Y1 + t });
      const startPoint = map(wall.startPoint);
      const endPoint = map(wall.endPoint);
      const inward = horizontal ? { x: 0, y: low ? t : -t } : { x: low ? t : -t, y: 0 };
      const line = (sign: number) => ({ start: { x: startPoint.x + inward.x * sign, y: startPoint.y + inward.y * sign }, end: { x: endPoint.x + inward.x * sign, y: endPoint.y + inward.y * sign } });
      const length = Math.hypot(endPoint.x - startPoint.x, endPoint.y - startPoint.y);
      return { ...wall, startPoint, endPoint, interiorLine: line(1), exteriorLine: line(-1), properties3D: { ...(wall.properties3D as object), computedLength: length } };
    });
    const W = X1 - X0;
    const H = Y1 - Y0;
    const room = {
      ...capture.rooms[0], id: 'room', name: 'Open Space 1',
      vertices: [{ x: X1, y: Y1 }, { x: X0, y: Y1 }, { x: X0, y: Y0 }, { x: X1, y: Y0 }],
      area: W * H, perimeter: 2 * (W + H), centroid: { x: (X0 + X1) / 2, y: (Y0 + Y1) / 2 },
      properties3D: { ...capture.rooms[0].properties3D, ceilingHeight: 2400, computedAreaM2: (W * H) / 1e6, computedVolumeM3: (W * H * 2400) / 1e9 },
    };
    const scene = {
      ...capture, hvacElements: theHall(), walls, rooms: [room],
      ductSettings: { ...capture.ductSettings, soffitMm: 3800, ...designCriteriaSettings(RECOMMENDED_DESIGN_CRITERIA) },
      buildingParts: [{ id: 'room-roof', kind: 'slab', name: 'Roof slab', source: { kind: 'rooms', rooms: 'all' }, topMm: 4000, thicknessMm: 200, beams: null, edgeMm: 0, role: 'roof' }],
    };
    fs.writeFileSync('D:/claude-perf/scenes/open-space-1118.json', JSON.stringify({ scene }));
  });
});

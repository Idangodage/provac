// Scratch (not committed): writes the user's second 18 Nov room as an app scene for the canvas driver: the walls of the
// 17 November capture stretched to the 29.8 x 20.4 m room, a roof slab (top 4000), a Daikin UATQ180 on it in the middle,
// 20 square diffusers and 18 egg-crate grilles placed for it (as read off the screenshot), the project's criteria.
import fs from 'node:fs';

import { describe, it } from 'vitest';

import type { HvacElement, Point2D } from '../../../../types';

import { designCriteriaSettings, RECOMMENDED_DESIGN_CRITERIA } from './ductDesignCriteria';
import { theRoom } from './zzRoom2Probe.test';

const W = 29800;
const H = 20400;

describe('scene', () => {
  it('writes the room', () => {
    const capture = JSON.parse(fs.readFileSync('D:/claude-perf/scenes/user-hall-1117.json', 'utf8')).scene;
    const t = 75;
    const walls = capture.walls.map((wall: Record<string, unknown> & { startPoint: Point2D; endPoint: Point2D }) => {
      const horizontal = Math.abs(wall.startPoint.y - wall.endPoint.y) < 1;
      const low = horizontal ? wall.startPoint.y < 3000 : wall.startPoint.x < 5000;
      const map = (p: Point2D) => (horizontal
        ? { x: p.x < 5000 ? -t : W + t, y: low ? -t : H + t }
        : { x: low ? -t : W + t, y: p.y < 3000 ? -t : H + t });
      const startPoint = map(wall.startPoint);
      const endPoint = map(wall.endPoint);
      const inward = horizontal ? { x: 0, y: low ? t : -t } : { x: low ? t : -t, y: 0 };
      const line = (sign: number) => ({ start: { x: startPoint.x + inward.x * sign, y: startPoint.y + inward.y * sign }, end: { x: endPoint.x + inward.x * sign, y: endPoint.y + inward.y * sign } });
      const length = Math.hypot(endPoint.x - startPoint.x, endPoint.y - startPoint.y);
      return { ...wall, startPoint, endPoint, interiorLine: line(1), exteriorLine: line(-1), properties3D: { ...(wall.properties3D as object), computedLength: length } };
    });
    const room = {
      ...capture.rooms[0], id: 'room', name: 'Room',
      vertices: [{ x: W, y: H }, { x: 0, y: H }, { x: 0, y: 0 }, { x: W, y: 0 }],
      area: W * H, perimeter: 2 * (W + H), centroid: { x: W / 2, y: H / 2 },
      properties3D: { ...capture.rooms[0].properties3D, ceilingHeight: 2400, computedAreaM2: (W * H) / 1e6, computedVolumeM3: (W * H * 2400) / 1e9 },
    };
    const elements: HvacElement[] = theRoom();
    const scene = {
      ...capture, hvacElements: elements, walls, rooms: [room],
      ductSettings: { ...capture.ductSettings, soffitMm: 3800, ...designCriteriaSettings(RECOMMENDED_DESIGN_CRITERIA) },
      buildingParts: [{ id: 'room-roof', kind: 'slab', name: 'Roof slab', source: { kind: 'rooms', rooms: 'all' }, topMm: 4000, thicknessMm: 200, beams: null, edgeMm: 0, role: 'roof' }],
    };
    fs.writeFileSync('D:/claude-perf/scenes/room2-1118.json', JSON.stringify({ scene }));
  });
});

// Scratch (not committed): writes the user's 18 Nov room (29.8 x 20.4 m, a Carrier 50TJM-34 on the roof in the middle,
// 24 square diffusers placed for it along three walls) as an app scene for the canvas driver: the four walls of the
// 17 November capture stretched to the room, a roof slab (top 4000), the unit on it, its diffusers (as read off the
// screenshot at 43.67 mm per pixel), and the user's own duct settings.
import fs from 'node:fs';

import { describe, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';
import { upgradePackagedSupport } from '../packaged/packagedPlacement';

import { terminalEnvelope, typicalTerminalSpec } from './ductTerminals';

const W = 29800;
const H = 20400;
const PX = 43.67;
const at = ([px, py]: [number, number]): Point2D => ({ x: Math.round((px - 203) * PX), y: Math.round((py - 229) * PX) });
const DIFFUSERS: Array<[number, number]> = [
  [258, 286], [250, 320], [245, 361], [245, 408], [246, 457], [245, 521], [245, 573],
  [238, 642], [297, 644], [354, 646], [418, 644], [480, 644], [552, 639], [601, 643], [669, 642], [730, 646], [800, 647], [856, 650],
  [847, 290], [848, 349], [845, 406], [845, 461], [843, 525], [855, 584],
];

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
    const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === '50TJM-34')!;
    const centre = at([542, 477]);
    const unit = upgradePackagedSupport({
      id: 'pk', type: 'packaged-ac', category: 'packaged-unit', subtype: definition.subtype, modelLabel: definition.modelLabel,
      position: { x: centre.x - definition.widthMm / 2, y: centre.y - definition.depthMm / 2 },
      rotation: 0, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation: 4000, mountType: 'floor',
      label: definition.name, supplyZoneRatio: 0.5,
      properties: { definitionId: definition.id, ...definition.defaultProperties, packagedStand: 'roof', airSystemTag: 'DU-1' },
    } as HvacElement);
    const diffusers = DIFFUSERS.map((px, index): HvacElement => {
      const spec = typicalTerminalSpec('square-4way', 250);
      const envelope = terminalEnvelope(spec);
      const c = at(px);
      return {
        id: `sd${index + 1}`, type: 'diffuser', position: { x: c.x - envelope.widthMm / 2, y: c.y - envelope.depthMm / 2 },
        rotation: 0, width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: 2400, mountType: 'ceiling',
        label: `SAD-${index + 1}`, supplyZoneRatio: 0.5, roomId: 'room', properties: { terminal: spec, airSystem: { unitId: 'pk' } },
      } as HvacElement;
    });
    const scene = {
      ...capture, hvacElements: [unit, ...diffusers], walls, rooms: [room],
      ductSettings: { ...capture.ductSettings, soffitMm: 3800 },
      buildingParts: [{ id: 'room-roof', kind: 'slab', name: 'Roof slab', source: { kind: 'rooms', rooms: 'all' }, topMm: 4000, thicknessMm: 200, beams: null, edgeMm: 0, role: 'roof' }],
    };
    fs.writeFileSync('D:/claude-perf/scenes/tjm-room-1118.json', JSON.stringify({ scene }));
    console.log('WROTE', scene.hvacElements.length, 'elements; unit', JSON.stringify({ el: unit.elevation, stand: unit.properties.packagedStand, support: unit.properties.packagedSupport }));
  });
});

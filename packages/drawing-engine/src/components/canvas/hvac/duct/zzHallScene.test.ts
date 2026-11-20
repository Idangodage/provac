// Scratch (not committed): writes the user's IntelliPak-50 hall (62 x 44 m) as an app scene for the canvas driver:
// the four walls and the room of the user's 17 November capture stretched to the hall, a roof slab (top 4000), the unit
// on it, its 10 + 6 terminals and what Propose terminals adds, and the user's own duct settings.
import fs from 'node:fs';

import { describe, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';
import { upgradePackagedSupport } from '../packaged/packagedPlacement';

import { resolveDuctSettings } from './ductSettings';
import { terminalEnvelope, typicalTerminalSpec, type DuctTerminalKind } from './ductTerminals';
import { proposeTerminals } from './ductUnitAdvice';

const W = 62000;
const H = 44000;

function terminal(id: string, centre: Point2D, kind: DuctTerminalKind, neck: number): HvacElement {
  const spec = typicalTerminalSpec(kind, neck);
  const envelope = terminalEnvelope(spec);
  return {
    id, type: spec.service === 'return' ? 'return-grille' : 'diffuser', position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 },
    rotation: 0, width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: 2400, mountType: 'ceiling',
    label: id.toUpperCase(), supplyZoneRatio: 0.5, roomId: 'hall', properties: { terminal: spec },
  } as HvacElement;
}

describe('scene', () => {
  it('writes the hall', () => {
    const capture = JSON.parse(fs.readFileSync('D:/claude-perf/scenes/user-hall-1117.json', 'utf8')).scene;
    const t = 75;
    // The capture's walls: top, right, bottom, left of one room; stretched to the hall (centre lines half a wall out).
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
      ...capture.rooms[0], id: 'hall', name: 'Hall',
      vertices: [{ x: W, y: H }, { x: 0, y: H }, { x: 0, y: 0 }, { x: W, y: 0 }],
      area: W * H, perimeter: 2 * (W + H), centroid: { x: W / 2, y: H / 2 },
      properties3D: { ...capture.rooms[0].properties3D, ceilingHeight: 2400, computedAreaM2: (W * H) / 1e6, computedVolumeM3: (W * H * 2400) / 1e9 },
    };
    const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === 'IntelliPak-50')!;
    const unit = upgradePackagedSupport({
      id: 'pk', type: 'packaged-ac', category: 'packaged-unit', subtype: definition.subtype, modelLabel: definition.modelLabel,
      position: { x: W / 2 - definition.widthMm / 2, y: H / 2 - definition.depthMm / 2 },
      rotation: 0, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation: 4357, mountType: 'floor',
      label: 'DU-1', supplyZoneRatio: 0.5, roomId: 'hall', properties: { definitionId: definition.id, ...definition.defaultProperties, packagedStand: 'roof' },
    } as HvacElement);
    const diffusers = [[3500, 3000], [9500, 3200], [21000, 2800], [28000, 3000], [5500, 15000], [12000, 17000], [20000, 18000], [26000, 16000], [3500, 20000], [28500, 20500]]
      .map(([x, y], index) => terminal(`sd${index + 1}`, { x: x! * 2, y: y! * 2 }, 'square-4way', 200));
    const returns = [[3000, 8000], [9000, 8500], [22000, 9000], [28000, 10000], [27500, 13000], [18000, 15000]]
      .map(([x, y], index) => terminal(`rg${index + 1}`, { x: x! * 2, y: y! * 2 }, 'return-egg-crate', 250));
    let elements: HvacElement[] = [unit, ...diffusers, ...returns];
    const settings = resolveDuctSettings({ ...capture.ductSettings, soffitMm: 3800 });
    let counter = 0;
    for (const service of ['supply', 'return'] as const) {
      const ids = elements.filter((element) => element.type === 'diffuser' || element.type === 'return-grille').map((element) => element.id);
      const proposal = proposeTerminals(elements, [room], 'pk', ids, service, 33978, settings, () => `hall-${service}-${(counter += 1)}`);
      if (!proposal) continue;
      const updates = new Map(proposal.updates.map((update) => [update.id, update]));
      elements = [...elements.map((element) => updates.get(element.id) ?? element), ...proposal.add];
    }
    const scene = {
      ...capture, hvacElements: elements, walls, rooms: [room],
      ductSettings: { ...capture.ductSettings, soffitMm: 3800 },
      buildingParts: [{ id: 'pk-roof', kind: 'slab', name: 'Roof slab', source: { kind: 'rooms', rooms: 'all' }, topMm: 4000, thicknessMm: 200, beams: null, edgeMm: 0, role: 'roof' }],
    };
    fs.writeFileSync('D:/claude-perf/scenes/hall-intellipak50.json', JSON.stringify({ scene }));
    console.log('WROTE', elements.length, 'elements:', elements.filter((element) => element.type === 'diffuser').length, 'diffusers,',
      elements.filter((element) => element.type === 'return-grille').length, 'grilles');
  });
});

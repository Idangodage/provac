// The rooftop hall the Auto duct card is tested in under a roof slab (ductAutoPreviewBuilding.test.ts).
import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import { useSmartDrawingStore } from '../../../../store';
import type { BuildingPart, HvacElement, Point2D, Room } from '../../../../types';

import { terminalEnvelope, typicalTerminalSpec, type DuctTerminalKind } from './ductTerminals';

export const ROOF_TOP_MM = 4000;
export const SOFFIT_MM = 3800;
const square = (x0: number, y0: number, x1: number, y1: number): Point2D[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const room: Room = { id: 'hall', name: 'Hall', vertices: square(0, 0, 12000, 9000) } as Room;
export const roof = (topMm: number): BuildingPart => ({
  id: 'roof-slab', kind: 'slab', name: 'Roof slab', source: { kind: 'rooms', rooms: 'all' }, topMm, thicknessMm: 200, beams: null, edgeMm: 0, role: 'roof',
} as BuildingPart);

/** A Carrier 50TJM-24 on the roof on its plinths and steel frame (base 1219 mm over the roof: AHRI Guideline B). */
function rooftopUnit(): HvacElement {
  const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === '50TJM-24')!;
  const centre = { x: 6000, y: 2600 };
  return {
    id: 'pk', type: 'packaged-ac', category: 'packaged-unit', position: { x: centre.x - definition.widthMm / 2, y: centre.y - definition.depthMm / 2 },
    rotation: 0, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation: ROOF_TOP_MM + 1219, mountType: 'floor',
    label: 'RTU-1', supplyZoneRatio: 0.5,
    properties: { ...definition.defaultProperties, packagedStand: 'roof', airflowLps: 500, packagedBaseTopMm: ROOF_TOP_MM, packagedSupport: 'plinths-frame' },
  } as HvacElement;
}
function terminal(id: string, centre: Point2D, kind: DuctTerminalKind): HvacElement {
  const spec = typicalTerminalSpec(kind, 300);
  const envelope = terminalEnvelope(spec);
  return {
    id, type: spec.service === 'return' ? 'return-grille' : 'diffuser', position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 },
    rotation: 0, width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: 2400, mountType: 'ceiling',
    label: id.toUpperCase(), supplyZoneRatio: 0.5, properties: { terminal: spec },
  };
}
export const terminals = [
  terminal('sd1', { x: 2500, y: 6500 }, 'square-4way'), terminal('sd2', { x: 2500, y: 3000 }, 'square-4way'),
  terminal('rg1', { x: 9500, y: 7000 }, 'return-egg-crate'), terminal('rg2', { x: 9500, y: 4500 }, 'return-egg-crate'),
];

export function drawRooftopHall(): void {
  useSmartDrawingStore.setState({
    hvacElements: [rooftopUnit(), ...terminals], walls: [], rooms: [room], buildingParts: [roof(ROOF_TOP_MM)],
    buildingSettings: { ...useSmartDrawingStore.getState().buildingSettings, routeInsideVoid: true },
  } as never);
}
export const request = { unitId: 'pk', terminalIds: terminals.map((element) => element.id), fanSpeed: 'hi' as const, layout: 'auto' as const, shape: 'optimal' as const, services: { supply: true, return: true }, rebuildExisting: false };

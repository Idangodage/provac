/**
 * Indoor-unit drain ports in model (world) space.
 *
 * Cassette and ducted units draw a real drain port; the world tip uses exactly
 * the endpoint formula the plan and 3D renderers use for that port
 * (x + axis·(collarLength + length − 0.15·flange)), rotated about the unit
 * centre, so the generated pipe starts on the visible stub. A unit with maker
 * data drains from the maker's outlet (unitConnections.ts): its pump's, with
 * the supplied hose its model shows, or its gravity outlet. Wall-mounted,
 * split and ceiling-suspended units have no drawn drain port — theirs is
 * synthesised from typical manufacturer positions and marked `synthesized`.
 */
import type { HvacElement, Point2D } from '../../../../types';
import { buildCeilingCassetteModel, getCeilingCassettePipePortEndpointLocal } from '../ceilingCassetteModel';
import { buildDuctedIndoorUnitModel, getDuctedIndoorUnitPipePortEndpointLocal } from '../ductedIndoorUnitModel';
import { airHandlerArrangement, airHandlerModel } from '../split/splitUnitModel';
import { unitBodyBoundsMm } from '../unitConnections';
import { unitHasDrainPump } from '../unitDrainPump';

import type { CondensateDesignSettings } from './condensateSettings';

export const CONDENSATE_INDOOR_UNIT_TYPES: ReadonlySet<HvacElement['type']> = new Set<HvacElement['type']>([
  'ceiling-cassette-ac',
  'ducted-ac',
  'wall-mounted-ac',
  'split-ac',
  'ceiling-suspended-ac',
  // A split system's air handler hung on its side (its drain underneath); upright on its floor it drains on the
  // surface (surfaceDrainPlanner.ts).
  'air-handler',
]);

/** A unit the ceiling-void drain network serves: an indoor unit, and an air handler hung (not one standing upright). */
export function isVoidDrainUnit(element: Pick<HvacElement, 'type' | 'properties'>): boolean {
  if (!CONDENSATE_INDOOR_UNIT_TYPES.has(element.type)) return false;
  return element.type !== 'air-handler' || airHandlerArrangement(element) === 'horizontal';
}

export interface IndoorDrainPort {
  unitId: string;
  unitType: HvacElement['type'];
  label: string;
  /** Plan position of the drain stub tip (where the field pipe starts). */
  point: Point2D;
  /** Unit outflow direction in plan (unit vector). */
  direction: Point2D;
  /** Drain outlet centreline elevation (mm above FFL). */
  z: number;
  outletOuterDiameterMm: number;
  hasDrainPump: boolean;
  pumpMaxLiftMm: number;
  /** Draw-through fan: the drain pan is below atmospheric pressure. */
  negativePressure: boolean;
  externalStaticPressurePa: number | null;
  capacityKw: number;
  /** Plan AABB of the unit body: its casing where the maker's data has one, else its footprint. */
  boundsMm: { minX: number; minY: number; maxX: number; maxY: number };
  bodyBottomZ: number;
  bodyTopZ: number;
  synthesized: boolean;
  /** The point is the end of the maker's supplied drain hose, which the maker's model shows: no hose is drawn over it. */
  hoseInModel: boolean;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function readFlexibleNumber(properties: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = properties[key];
    if (finite(value)) return value;
    if (typeof value === 'string') {
      const parsed = Number.parseFloat(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

function readBoolean(properties: Record<string, unknown>, key: string): boolean | null {
  const value = properties[key];
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === 'yes') return true;
  if (value === 'false' || value === 'no') return false;
  return null;
}

function rotate(point: Point2D, angleDeg: number): Point2D {
  const radians = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { x: point.x * cos - point.y * sin, y: point.x * sin + point.y * cos };
}

function unitCenter(element: Pick<HvacElement, 'position' | 'width' | 'depth'>): Point2D {
  return { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 };
}

export function unitFootprintBoundsMm(
  element: Pick<HvacElement, 'position' | 'width' | 'depth' | 'rotation'>,
): IndoorDrainPort['boundsMm'] {
  const center = unitCenter(element);
  const hw = element.width / 2;
  const hd = element.depth / 2;
  const corners = [
    { x: -hw, y: -hd }, { x: hw, y: -hd }, { x: hw, y: hd }, { x: -hw, y: hd },
  ].map((corner) => {
    const rotated = rotate(corner, element.rotation ?? 0);
    return { x: center.x + rotated.x, y: center.y + rotated.y };
  });
  return {
    minX: Math.min(...corners.map((corner) => corner.x)),
    minY: Math.min(...corners.map((corner) => corner.y)),
    maxX: Math.max(...corners.map((corner) => corner.x)),
    maxY: Math.max(...corners.map((corner) => corner.y)),
  };
}

interface LocalDrainPort {
  tip: Point2D;
  localZ: number;
  outletOuterDiameterMm: number;
  synthesized: boolean;
  /** Outward along local x. */
  axis: 1 | -1;
  hoseInModel: boolean;
}

function localDrainPort(element: HvacElement): LocalDrainPort | null {
  const properties = element.properties ?? {};
  const outletOverride = readFlexibleNumber(properties, ['drainOutletDiameterMm', 'drainPipeDiameter1Mm', 'Drain Pipe Diameter 1 (mm)']);
  switch (element.type) {
    case 'ceiling-cassette-ac': {
      const port = buildCeilingCassetteModel(element).pipePorts.find((candidate) => candidate.kind === 'drain');
      if (!port) return null;
      return {
        tip: getCeilingCassettePipePortEndpointLocal(port),
        localZ: port.z,
        outletOuterDiameterMm: outletOverride ?? port.radius * 2,
        synthesized: false,
        axis: port.axis ?? 1,
        hoseInModel: port.inModel === true && port.joint === 'hose',
      };
    }
    case 'ducted-ac': {
      const port = buildDuctedIndoorUnitModel(element).pipePorts.find((candidate) => candidate.kind === 'drain');
      if (!port) return null;
      return {
        tip: getDuctedIndoorUnitPipePortEndpointLocal(port),
        localZ: port.z,
        outletOuterDiameterMm: outletOverride ?? port.radius * 2,
        synthesized: false,
        axis: port.axis ?? 1,
        hoseInModel: port.inModel === true && port.joint === 'hose',
      };
    }
    case 'air-handler': {
      // Hung on its side: its drain nipple underneath, near its +x end (split/splitUnitModel.ts); the stub's tip below
      // it, the run leaving toward that end. Upright it drains on its floor (surfaceDrainPlanner.ts).
      if (airHandlerArrangement(element) !== 'horizontal') return null;
      const drain = airHandlerModel(element).drain;
      return {
        tip: { x: drain.centre.x + 40, y: drain.centre.y },
        localZ: drain.centre.z - 80,
        outletOuterDiameterMm: outletOverride ?? drain.diameterMm,
        synthesized: false,
        axis: drain.centre.x >= 0 ? 1 : -1,
        hoseInModel: false,
      };
    }
    case 'wall-mounted-ac':
    case 'split-ac': {
      // Drain hose leaves the rear-bottom on the piping side, below the service valves.
      const height = finite(element.height) ? element.height : 320;
      return {
        tip: { x: element.width * 0.38 + 60, y: 48 },
        localZ: height * 0.1,
        outletOuterDiameterMm: outletOverride ?? 21.5,
        synthesized: true,
        axis: 1,
        hoseInModel: false,
      };
    }
    case 'ceiling-suspended-ac': {
      const height = finite(element.height) ? element.height : 235;
      return {
        tip: { x: element.width * 0.4 + 60, y: 60 },
        localZ: height * 0.35,
        outletOuterDiameterMm: outletOverride ?? 26,
        synthesized: true,
        axis: 1,
        hoseInModel: false,
      };
    }
    default:
      return null;
  }
}

export function getIndoorUnitDrainPort(
  element: HvacElement,
  settings?: Pick<CondensateDesignSettings, 'defaultPumpMaxLiftMm'>,
): IndoorDrainPort | null {
  if (!isVoidDrainUnit(element)) return null;
  const local = localDrainPort(element);
  if (!local) return null;
  const properties = element.properties ?? {};
  const rotation = element.rotation ?? 0;
  const center = unitCenter(element);
  const tipOffset = rotate(local.tip, rotation);
  const direction = rotate({ x: local.axis, y: 0 }, rotation);
  const hasDrainPump = unitHasDrainPump(element);
  // (An air handler's trap from the most static its drives give: its fan draws through its coil.)
  const esp = readFlexibleNumber(properties, ['externalStaticPressurePa', 'staticPressurePa', 'espPa', 'External Static Pressure (Pa)'])
    ?? (element.type === 'air-handler' ? readFlexibleNumber(properties, ['maxEspPa']) : null);
  const negativePressure = readBoolean(properties, 'drainNegativePressure')
    ?? ((element.type === 'ducted-ac' || element.type === 'air-handler') && !hasDrainPump);
  const elevation = finite(element.elevation) ? element.elevation : 0;
  return {
    unitId: element.id,
    unitType: element.type,
    label: element.label || element.modelLabel || element.id,
    point: { x: center.x + tipOffset.x, y: center.y + tipOffset.y },
    direction,
    z: elevation + local.localZ,
    outletOuterDiameterMm: Math.max(10, local.outletOuterDiameterMm),
    hasDrainPump,
    pumpMaxLiftMm: hasDrainPump
      ? Math.max(0, readFlexibleNumber(properties, ['drainPumpMaxLiftMm', 'Drain Pump Head (mm)']) ?? settings?.defaultPumpMaxLiftMm ?? 600)
      : 0,
    negativePressure,
    externalStaticPressurePa: esp,
    capacityKw: Math.max(0, readFlexibleNumber(properties, ['capacityKw', 'coolingCapacityKw', 'Cooling Capacity (kW)']) ?? 0),
    boundsMm: unitBodyBoundsMm(element),
    bodyBottomZ: elevation,
    bodyTopZ: elevation + (finite(element.height) ? element.height : 0),
    synthesized: local.synthesized,
    hoseInModel: local.hoseInModel,
  };
}

export function getIndoorUnitDrainPorts(
  elements: readonly HvacElement[],
  settings?: Pick<CondensateDesignSettings, 'defaultPumpMaxLiftMm'>,
): IndoorDrainPort[] {
  const ports: IndoorDrainPort[] = [];
  for (const element of elements) {
    const port = getIndoorUnitDrainPort(element, settings);
    if (port) ports.push(port);
  }
  return ports;
}

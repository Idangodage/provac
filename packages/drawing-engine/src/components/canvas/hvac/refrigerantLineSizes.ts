/**
 * The tube sizes of a refrigerant line, as the maker's rules have them (MHI KX / KXZ design data):
 *  - a line from a branch kit to an indoor unit is the unit's own connection size, its gas and its liquid (the kit's
 *    outlet is cut to it: the reducers come with the kit);
 *  - a main, from the outdoor unit to a kit or between two kits, keeps its size (Auto route lays it at the outdoor
 *    unit's connection size); a branch that a new kit splits carries two units' refrigerant from there and becomes a
 *    main at the size of the main that feeds its kit. (Sizing a main from the capacity downstream of it needs the units'
 *    capacity indices, which the data does not have yet; a main is never made smaller.)
 * A pipe drawn by hand takes the sizes of the port or line it starts from: an indoor unit's connection, the outdoor
 * unit's, or the line it continues; else where it ends.
 *
 * Sizes are copper tube outside diameters (mm), as the units' connections give them (unitConnections.ts: the maker's
 * where the program has the model). Pure.
 */
import type { HvacElement } from '../../../types';

import {
  getRefrigerantPipeBundleSnapTargets,
  resolveRefrigerantPipeSpec,
  type RefrigerantPipeBundleConnection,
} from './refrigerantPipePairModel';

export interface LineSizes { gasPipeDiameterMm: number; liquidPipeDiameterMm: number }
type Line = 'gas' | 'liquid';

/** Sizes are the same to a twentieth of a millimetre (9.525 is the 9.52 the tables say). */
const SAME_SIZE_MM = 0.05;

const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
const isOutdoorUnit = (element: HvacElement) => element.type === 'outdoor-unit' || element.category === 'outdoor-unit';

/** The ACR copper tube series (mm), as refrigerantPieceFigures.ts lists it with its inch sizes. */
const COPPER_TUBE_MM = [6.35, 9.52, 12.7, 15.88, 19.05, 22.22, 25.4, 28.58, 31.75, 34.92, 38.1, 41.28, 44.45, 53.98];
/**
 * Whether a figure is a copper tube size of the series (to a twentieth of a millimetre, 9.525 being the 9.52). A
 * connection may carry another figure in the same field (an insulated outside, as a pipe's open end does): that is not
 * taken as the tube.
 */
const isTubeSize = (value: unknown): value is number => positive(value) && COPPER_TUBE_MM.some((size) => Math.abs(size - value) <= SAME_SIZE_MM);

/** A unit connection's sizes, from its port (null: not a unit's connection, or its sizes not copper tube sizes). */
export function portLineSizes(port: Pick<RefrigerantPipeBundleConnection, 'connectionKind' | 'gasOuterDiameterMm' | 'liquidOuterDiameterMm'> | null | undefined):
  LineSizes | null {
  if (port?.connectionKind !== 'unit-port' || !isTubeSize(port.gasOuterDiameterMm) || !isTubeSize(port.liquidOuterDiameterMm)) return null;
  return { gasPipeDiameterMm: port.gasOuterDiameterMm, liquidPipeDiameterMm: port.liquidOuterDiameterMm };
}

/** A unit's connection sizes. */
export function unitLineSizes(unit: HvacElement | undefined): LineSizes | null {
  if (!unit) return null;
  return portLineSizes(getRefrigerantPipeBundleSnapTargets([unit]).find((target) => target.sourceElementId === unit.id));
}

export const lineSize = (sizes: LineSizes, line: Line): number => (line === 'gas' ? sizes.gasPipeDiameterMm : sizes.liquidPipeDiameterMm);

/** The line at another tube size, its insulated outside following. Its levels are the caller's to lay again. */
export function resizedLine(element: HvacElement, pipeDiameterMm: number): HvacElement {
  if (element.type !== 'refrigerant-pipe' || !positive(pipeDiameterMm)) return element;
  const spec = resolveRefrigerantPipeSpec(element.properties);
  if (Math.abs(spec.pipeDiameterMm - pipeDiameterMm) <= SAME_SIZE_MM) return element;
  return { ...element, properties: { ...element.properties, pipeDiameterMm, nominal_diameter_mm: pipeDiameterMm,
    outerDiameterMm: pipeDiameterMm + 2 * spec.insulationThicknessMm } };
}

/**
 * The size a line takes by the rules above: `toIndoorUnit` (it runs from a kit to an indoor unit), the unit's at its
 * connection; else (a main) the size of the main that feeds the kit it leaves, never smaller than it is: a branch a new
 * kit has split carries two units' refrigerant from there and is a main now. A main from the outdoor unit keeps its
 * size. Null: nothing to go by (the line stays as it is).
 */
export function ruledLineSize(element: HvacElement, scene: readonly HvacElement[], outdoorUnitIds: ReadonlySet<string>, toIndoorUnit: boolean): number | null {
  if (element.type !== 'refrigerant-pipe') return null;
  const spec = resolveRefrigerantPipeSpec(element.properties);
  const line: Line = spec.lineKind === 'liquid' ? 'liquid' : 'gas';
  const ends = [spec.startConnection, spec.endConnection];
  if (toIndoorUnit) {
    const unitId = ends.find((connection) => connection?.connectionKind === 'unit-port'
      && connection.sourceElementId && !outdoorUnitIds.has(connection.sourceElementId))?.sourceElementId;
    const sizes = unitLineSizes(scene.find((element) => element.id === unitId));
    return sizes ? lineSize(sizes, line) : null;
  }
  const kitId = ends.find((connection) => connection?.connectionKind === 'field-pipe'
    && (connection.terminalRole === 'branch-outlet' || connection.terminalRole === 'run-outlet'))?.sourceElementId;
  if (!kitId) return null;
  const feeding = scene.find((candidate) => candidate.id !== element.id && candidate.type === 'refrigerant-pipe'
    && resolveRefrigerantPipeSpec(candidate.properties).lineKind === spec.lineKind
    && [resolveRefrigerantPipeSpec(candidate.properties).startConnection, resolveRefrigerantPipeSpec(candidate.properties).endConnection]
      .some((connection) => connection?.sourceElementId === kitId && connection.terminalRole === 'inlet'));
  if (!feeding) return null;
  return Math.max(spec.pipeDiameterMm, resolveRefrigerantPipeSpec(feeding.properties).pipeDiameterMm);
}

/**
 * The sizes a pipe drawn by hand takes: at an indoor unit's connection the unit's (with the outdoor unit at its other
 * end, the larger of the two, as a main from one to the other); at the outdoor unit's, its; else the line it
 * continues. Empty: the program's default sizes.
 */
export function drawnLineSizes(start: RefrigerantPipeBundleConnection | null | undefined, end: RefrigerantPipeBundleConnection | null | undefined,
  scene: readonly HvacElement[]): Partial<LineSizes> {
  const outdoorIds = new Set(scene.filter(isOutdoorUnit).map((element) => element.id));
  const atOutdoor = (port: RefrigerantPipeBundleConnection | null | undefined) => port?.connectionKind === 'unit-port' && outdoorIds.has(port.sourceElementId ?? '');
  const ends = [start, end];
  const indoor = portLineSizes(ends.find((port) => port?.connectionKind === 'unit-port' && !atOutdoor(port)));
  const outdoor = portLineSizes(ends.find(atOutdoor));
  if (indoor && outdoor) {
    return { gasPipeDiameterMm: Math.max(indoor.gasPipeDiameterMm, outdoor.gasPipeDiameterMm),
      liquidPipeDiameterMm: Math.max(indoor.liquidPipeDiameterMm, outdoor.liquidPipeDiameterMm) };
  }
  if (indoor ?? outdoor) return (indoor ?? outdoor)!;
  for (const port of ends) {
    const sizes: Partial<LineSizes> = {};
    for (const id of [port?.gasSourceElementId, port?.liquidSourceElementId, port?.sourceElementId]) {
      const pipe = id ? scene.find((element) => element.id === id && element.type === 'refrigerant-pipe') : undefined;
      if (!pipe) continue;
      const spec = resolveRefrigerantPipeSpec(pipe.properties);
      const key = spec.lineKind === 'liquid' ? 'liquidPipeDiameterMm' : 'gasPipeDiameterMm';
      if (sizes[key] === undefined && positive(spec.pipeDiameterMm)) sizes[key] = spec.pipeDiameterMm;
    }
    if (Object.keys(sizes).length) return sizes;
  }
  return {};
}

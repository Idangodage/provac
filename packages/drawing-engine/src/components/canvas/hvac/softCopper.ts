/**
 * Soft (annealed) copper from the branch kit to the indoor unit.
 *
 * A VRF main is hard copper: straight lengths, a brazed socket elbow at every turn. After the refnet joint the line
 * to its indoor unit is small tube, and a fitter runs it in soft copper from a coil: bent with a bender to smooth
 * bends, an offset where the level or the side changes, a sweep onto the unit's flare. No elbow is brazed near the
 * unit, and the tube gives a little where the unit hangs.
 *
 * The rule here: a line from a branch kit's outlet to an indoor unit's connection, of tube no larger than the limit
 * set, is soft copper (Route defaults, on by default up to 15.88 mm). Everything else is hard: the mains, the lines
 * between two kits, and any larger line. The rule decides when a line is made and the line keeps its copper after:
 * a kit's connection to a unit (hard where the pipe tool draws in hard copper), Auto route's branches once grown. Laying
 * a network's levels again changes no line's copper; a kit splitting a soft line keeps the half to the unit soft and
 * makes the half that has become a main (between two kits) hard.
 *
 * In the model a soft line is soft copper all along (`segmentMaterials` 'flexible'), its bends formed at the tube's
 * bend radius (`fieldBendConstruction: 'formed-tube'`, drawn as swept tube), and it carries `softCopper: true`: the
 * rule made it so. A line whose bends a user chose by hand (`fieldBendConstructionChosen`) is left as chosen.
 *
 * Pure: properties in, properties out.
 */
import type { HvacElement } from '../../../types';

import type { PipeRoutingSettings } from './pipeRoutingSettings';

/** Tube sizes are compared to a hundredth: 15.875 is the 15.88 the setting says. */
const SIZE_TOLERANCE_MM = 0.02;

type SoftSettings = Pick<PipeRoutingSettings, 'softCopperBranches' | 'softCopperMaxDiameterMm'>;

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? value as Record<string, unknown> : {});

/** Whether tube of this outside diameter is run in soft copper on a branch to an indoor unit. */
export function softCopperSize(pipeDiameterMm: number | undefined, settings: SoftSettings): boolean {
  return settings.softCopperBranches === true && typeof pipeDiameterMm === 'number' && Number.isFinite(pipeDiameterMm)
    && pipeDiameterMm > 0 && pipeDiameterMm <= settings.softCopperMaxDiameterMm + SIZE_TOLERANCE_MM;
}

/** Whether a line runs from a branch kit's outlet to an indoor unit's connection (`outdoorUnitIds`: units that are not). */
export function isKitToIndoorUnit(properties: Record<string, unknown>, outdoorUnitIds: ReadonlySet<string>): boolean {
  const ends = [record(properties.startConnection), record(properties.endConnection)];
  const atUnit = (end: Record<string, unknown>) => end.connectionKind === 'unit-port' && typeof end.sourceElementId === 'string'
    && !outdoorUnitIds.has(end.sourceElementId);
  const atKit = (end: Record<string, unknown>) => end.connectionKind === 'field-pipe' && typeof end.terminalRole === 'string';
  return (atUnit(ends[0]!) && atKit(ends[1]!)) || (atUnit(ends[1]!) && atKit(ends[0]!));
}

/** Whether the rule makes this line soft copper. */
export function isSoftCopperBranch(element: Pick<HvacElement, 'type' | 'properties'>, outdoorUnitIds: ReadonlySet<string>, settings: SoftSettings): boolean {
  if (element.type !== 'refrigerant-pipe') return false;
  const diameter = element.properties.pipeDiameterMm;
  return softCopperSize(typeof diameter === 'number' ? diameter : undefined, settings) && isKitToIndoorUnit(element.properties, outdoorUnitIds);
}

/** Whether a line is soft copper by the rule, as it was last laid. */
export function isSoftCopper(element: Pick<HvacElement, 'properties'>): boolean {
  return element.properties.softCopper === true && element.properties.fieldBendConstruction === 'formed-tube';
}

const segmentCount = (properties: Record<string, unknown>) => Math.max(1, (Array.isArray(properties.routePoints) ? properties.routePoints.length : 2) - 1);

/**
 * The line as the rule has it: soft copper all along, or (a line the rule made soft that no longer qualifies) hard
 * again, all along, as the mains are made. A line whose bends were chosen by hand is returned as it is; so is one
 * the rule has nothing to change on.
 */
export function withSoftCopper<T extends Pick<HvacElement, 'properties'>>(element: T, soft: boolean): T {
  const properties = element.properties;
  if (properties.fieldBendConstructionChosen === true) return element;
  const count = segmentCount(properties);
  if (soft) {
    const materials = Array.isArray(properties.segmentMaterials) ? properties.segmentMaterials : [];
    if (properties.softCopper === true && properties.fieldBendConstruction === 'formed-tube'
      && materials.length === count && materials.every((material) => material === 'flexible')) return element;
    return { ...element, properties: { ...properties, softCopper: true, fieldBendConstruction: 'formed-tube',
      segmentMaterials: Array.from({ length: count }, () => 'flexible') } };
  }
  if (properties.softCopper !== true) return element;
  const { softCopper: _soft, fieldBendConstruction: _construction, ...rest } = properties;
  return { ...element, properties: { ...rest, segmentMaterials: Array.from({ length: count }, () => 'hard') } };
}

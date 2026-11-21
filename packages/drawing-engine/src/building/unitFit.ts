/**
 * Whether each unit and air terminal fits the building's ceiling void where it stands, and where it sits once
 * seated:
 *  - Cassettes, diffusers and return grilles sit flush with the ceiling face of their room (their bottom on it).
 *  - Ducted units hang in the void: their bottom over the ceiling system and the clear space kept above it, their top
 *    under the structure with room for the hanger nuts. Seated, they move only as far as they must (a unit that fits
 *    is left where it is).
 * The structure is read over the unit's whole footprint (a pitched roof is lowest at the corner nearest the eaves).
 * When a unit cannot fit, it says what would: the ceiling lowered to a level, or the slab or roof raised. Pure.
 */
import type { HvacElement, Point2D } from '../types';

import { envelopeAt, type ResolvedBuilding } from './buildingModel';

/** Room above a unit's body for its hanger nuts and brackets (mm). */
export const UNIT_TOP_CLEARANCE_MM = 25;
/** How far off flush, or out of the void, still counts as fitting (mm). */
const TOLERANCE_MM = 5;

export type UnitFitKind = 'flush' | 'in-void';
export type UnitFitStatus = 'fits' | 'off' | 'cannot';

export interface UnitFit {
  unitId: string;
  label: string;
  kind: UnitFitKind;
  status: UnitFitStatus;
  /** Where its bottom sits seated (mm), null when it cannot fit. Equal to its elevation when it fits. */
  seatElevationMm: number | null;
  elevationMm: number;
  ceilingFaceMm: number | null;
  /** The void's floor: the ceiling system's top plus its clear space (mm). */
  voidBottomMm: number | null;
  /** The structure's underside, lowest over the unit (mm). */
  structureMm: number | null;
  /** In plain words. */
  message: string;
  /** One that cannot fit: the height it needs over its floor (the ceiling face, or the void's floor) and what the void has there (mm). */
  neededMm?: number;
  availableMm?: number;
}

/** The ceiling's own units: flush with its face. */
export const FLUSH_TYPES = new Set<HvacElement['type']>(['ceiling-cassette-ac', 'diffuser', 'return-grille']);

function kindOf(element: HvacElement): UnitFitKind | null {
  if (FLUSH_TYPES.has(element.type)) return 'flush';
  if (element.type === 'ducted-ac') return 'in-void';
  return null;
}

/** The unit's footprint: its centre and corners (turned with it). */
export function unitFootprint(element: HvacElement): Point2D[] {
  const angle = ((element.rotation ?? 0) * Math.PI) / 180;
  const centre = { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 };
  const along = { x: Math.cos(angle), y: Math.sin(angle) };
  const across = { x: -along.y, y: along.x };
  const corners = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([a, b]) => ({
    x: centre.x + along.x * (a! * element.width) / 2 + across.x * (b! * element.depth) / 2,
    y: centre.y + along.y * (a! * element.width) / 2 + across.y * (b! * element.depth) / 2,
  }));
  return [centre, ...corners];
}

const mm = (value: number) => `${Math.round(value).toLocaleString('en-GB')} mm`;

/** One unit's fit (null: not a ceiling unit). */
export function unitFit(element: HvacElement, building: ResolvedBuilding, clearAboveOf: (ceilingId: string) => number): UnitFit | null {
  const kind = kindOf(element);
  if (!kind) return null;
  const points = unitFootprint(element);
  const centre = envelopeAt(building, points[0]!);
  const structures = points.map((point) => envelopeAt(building, point).structureMm).filter((value): value is number => value !== null);
  const structureMm = structures.length ? Math.min(...structures) : null;
  const ceilingFaceMm = centre.ceilingFaceMm;
  const voidBottomMm = centre.ceilingTopMm !== null && centre.ceilingId ? centre.ceilingTopMm + clearAboveOf(centre.ceilingId) : null;
  const label = element.label || (kind === 'flush' ? 'The terminal' : 'The unit');
  const height = Math.max(0, element.height);
  const elevation = element.elevation;
  const base = { unitId: element.id, label, kind, elevationMm: elevation, ceilingFaceMm, voidBottomMm, structureMm };
  const coverWord = building.slabs.length && !building.roofs.length ? 'slab' : building.roofs.length && !building.slabs.length ? 'roof' : 'slab or roof';
  const tooTall = (floor: number, needed: number): UnitFit => {
    const deficit = Math.ceil(needed - (structureMm! - floor));
    const lowerTo = ceilingFaceMm !== null ? ceilingFaceMm - deficit : null;
    return {
      ...base, status: 'cannot', seatElevationMm: null, neededMm: Math.round(needed), availableMm: Math.round(Math.max(0, structureMm! - floor)),
      message: `${label} needs ${mm(needed)} above the ${kind === 'flush' ? 'ceiling face' : 'ceiling'}; the void has ${mm(Math.max(0, structureMm! - floor))} here. `
        + `${lowerTo !== null ? `Lower the ceiling to ${mm(lowerTo)}, or raise` : 'Raise'} the ${coverWord} by ${mm(deficit)}.`,
    };
  };

  if (kind === 'flush') {
    if (ceilingFaceMm === null) {
      return { ...base, status: 'fits', seatElevationMm: elevation, message: `${label} is not under a ceiling.` };
    }
    const needed = height + UNIT_TOP_CLEARANCE_MM;
    if (structureMm !== null && ceilingFaceMm + needed > structureMm + TOLERANCE_MM) return tooTall(ceilingFaceMm, needed);
    const off = elevation - ceilingFaceMm;
    if (Math.abs(off) <= TOLERANCE_MM) return { ...base, status: 'fits', seatElevationMm: elevation, message: `${label} sits flush with the ${mm(ceilingFaceMm)} ceiling.` };
    return {
      ...base, status: 'off', seatElevationMm: ceilingFaceMm,
      message: `${label} sits ${mm(Math.abs(off))} ${off > 0 ? 'above' : 'below'} the ${mm(ceilingFaceMm)} ceiling: seated, it is flush with it.`,
    };
  }

  // In the void: between its floor and the structure, hangers included.
  const floor = voidBottomMm;
  const needed = height + UNIT_TOP_CLEARANCE_MM;
  const highest = structureMm !== null ? structureMm - needed : Number.POSITIVE_INFINITY;
  if (floor !== null && structureMm !== null && floor > highest + TOLERANCE_MM) return tooTall(floor, needed);
  if (floor === null && structureMm === null) return { ...base, status: 'fits', seatElevationMm: elevation, message: `${label} is not under a ceiling or a slab.` };
  const seat = Math.min(Math.max(elevation, floor ?? Number.NEGATIVE_INFINITY), highest);
  if (Math.abs(seat - elevation) <= TOLERANCE_MM) {
    return { ...base, status: 'fits', seatElevationMm: elevation, message: `${label} fits the void (${mm(Math.max(0, (structureMm ?? elevation + needed) - elevation - needed))} to spare above).` };
  }
  return {
    ...base, status: 'off', seatElevationMm: Math.round(seat),
    message: seat > elevation
      ? `${label} hangs ${mm(seat - elevation)} into the room, below the ceiling void: seated, it sits just above the ceiling at ${mm(seat)}.`
      : `${label} reaches ${mm(elevation - seat)} into the ${coverWord}: seated, it hangs at ${mm(seat)}, its hangers under it.`,
  };
}

/** Every ceiling unit's and terminal's fit, the ones that do not fit first. */
export function unitFits(elements: readonly HvacElement[], building: ResolvedBuilding): UnitFit[] {
  if (building.empty) return [];
  const clear = new Map(building.ceilings.map((ceiling) => [ceiling.part.id, ceiling.system.clearAboveMm]));
  const order: Record<UnitFitStatus, number> = { cannot: 0, off: 1, fits: 2 };
  return elements
    .map((element) => unitFit(element, building, (id) => clear.get(id) ?? 0))
    .filter((fit): fit is UnitFit => fit !== null)
    .sort((a, b) => order[a.status] - order[b.status] || a.label.localeCompare(b.label));
}

/**
 * Where a unit's bottom stops while it is dragged up or down (the height ruler's marks): seated (a ducted unit just
 * above the ceiling and the space kept over it; a cassette or terminal flush with the ceiling's face) and the
 * highest that fits (under the slab or roof, room for the hangers). Null where the building does not say.
 */
export function unitHeightStops(element: HvacElement, building: ResolvedBuilding): { seatedMm: number | null; highestMm: number | null; fit: UnitFit | null } {
  if (building.empty) return { seatedMm: null, highestMm: null, fit: null };
  const clear = new Map(building.ceilings.map((ceiling) => [ceiling.part.id, ceiling.system.clearAboveMm]));
  const fit = unitFit(element, building, (id) => clear.get(id) ?? 0);
  if (!fit) return { seatedMm: null, highestMm: null, fit: null };
  const seatedMm = fit.kind === 'flush' ? fit.ceilingFaceMm : fit.voidBottomMm;
  const highestMm = fit.structureMm !== null ? fit.structureMm - Math.max(0, element.height) - UNIT_TOP_CLEARANCE_MM : null;
  return { seatedMm, highestMm, fit };
}

/** The fits in one line: "units fit 6/7". */
export function unitFitSummary(fits: readonly UnitFit[]): { fitting: number; total: number; toSeat: number; cannot: number } {
  return {
    fitting: fits.filter((fit) => fit.status === 'fits').length,
    total: fits.length,
    toSeat: fits.filter((fit) => fit.status === 'off').length,
    cannot: fits.filter((fit) => fit.status === 'cannot').length,
  };
}

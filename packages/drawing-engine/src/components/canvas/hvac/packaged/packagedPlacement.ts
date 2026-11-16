/**
 * Where a packaged unit stands (Phase 2): on a flat roof where one covers it — a roof slab, open to the sky, or a
 * flat roof — else on the ground outside the building; and on what (packagedSupport.ts): its base at the top it stands
 * on plus its support's height. Not on a pitched roof, not partly off a roof (the support with it: a frame's plinths
 * reach past the casing), not on the ground inside a room; a down-flow unit only on a roof (its supply and return drop
 * through its curb into the void below).
 *
 * PURE: the resolved building and the unit's plan placement in, where it stands out.
 */
import type { ResolvedBuilding } from '../../../../building/buildingModel';
import { pointInPolygon } from '../../../../building/polygon2d';
import { roofUndersideAt } from '../../../../building/roofGeometry';
import type { HvacElement, Point2D } from '../../../../types';
import { airHandlerModel, condensingUnitModel, condensingUnitStand } from '../split/splitUnitModel';

import {
  PACKAGED_SUPPORT_LABELS,
  packagedSupport,
  packagedSupportConstruction,
  type PackagedIsolationKind,
  type PackagedStandKind,
  type PackagedSupport,
  type PackagedSupportConfiguration,
  type PackagedSupportKind,
  type PackagedSupportUnit,
} from './packagedSupport';
import { packagedStandOf, packagedUnitModel } from './packagedUnitModel';

export interface PackagedStand {
  kind: 'roof' | 'ground';
  /** The unit's base (mm above the floor): the top it stands on and its support's height. */
  elevationMm: number;
  /** The top it stands on (mm): the roof's, or the ground's (0). */
  baseTopMm: number;
  roofTopMm: number | null;
  /** The roof part it stands on. */
  partId: string | null;
  support: PackagedSupportKind;
  supportHeightMm: number;
  /** The isolation under it and the deflection it is chosen at (recorded with the unit). */
  isolation: PackagedIsolationKind;
  deflectionMm: number;
  /** Why it cannot stand here (null: it can). */
  invalidReason: string | null;
}

interface FlatTop { topMm: number; partId: string; covers: (point: Point2D) => boolean }

export interface PackagedPlacementInput {
  /** The casing's footprint centre and the unit's rotation in plan. */
  centre: Point2D;
  rotationDeg: number;
  /** The centre is inside a room. */
  insideRoom: boolean;
  /** The support asked for, its height and its isolation (else the defaults where it stands; the rule's height). */
  support?: unknown;
  supportHeightMm?: unknown;
  isolation?: unknown;
  deflectionMm?: unknown;
}

const toWorld = (input: Pick<PackagedPlacementInput, 'centre' | 'rotationDeg'>) => {
  const radians = (input.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return (point: Point2D): Point2D => ({ x: input.centre.x + point.x * cos - point.y * sin, y: input.centre.y + point.x * sin + point.y * cos });
};

/** The flat roofs over the drawing: roof slabs (open to the sky) and flat roofs on their structure, each with its top. */
function flatTops(building: ResolvedBuilding, at: Point2D): { tops: FlatTop[]; pitched: boolean } {
  const tops: FlatTop[] = building.slabs
    .filter((slab) => slab.part.role === 'roof')
    .map((slab) => ({ topMm: slab.topMm, partId: slab.part.id, covers: (point: Point2D) => slab.polygons.some((polygon) => pointInPolygon(point, polygon)) }));
  let pitched = false;
  for (const roof of building.roofs) {
    const underside = roofUndersideAt(roof.geometry, at);
    if (underside === null) continue;
    if (roof.part.form !== 'flat') { pitched = true; continue; }
    tops.push({ topMm: underside + roof.part.depthMm, partId: roof.part.id, covers: (point) => roofUndersideAt(roof.geometry, point) !== null });
  }
  return { tops, pitched };
}

/** The top of the flat roof over a point (the highest that covers it), or null where none does. */
export function flatRoofTopAt(building: ResolvedBuilding, point: Point2D): { topMm: number; partId: string } | null {
  const under = flatTops(building, point).tops.filter((top) => top.covers(point)).sort((a, b) => b.topMm - a.topMm)[0];
  return under ? { topMm: under.topMm, partId: under.partId } : null;
}

export function packagedStandAt(building: ResolvedBuilding, unit: PackagedSupportUnit, input: PackagedPlacementInput): PackagedStand {
  const world = toWorld(input);
  const { width, depth } = unit.casing;
  const casing = [{ x: -width / 2, y: -depth / 2 }, { x: width / 2, y: -depth / 2 }, { x: width / 2, y: depth / 2 }, { x: -width / 2, y: depth / 2 }].map(world);
  const centre = input.centre;
  const request = { kind: input.support, heightMm: input.supportHeightMm, isolation: input.isolation, deflectionMm: input.deflectionMm };
  const invalid = (reason: string, kind: 'roof' | 'ground' = 'ground'): PackagedStand => {
    const support = packagedSupport(unit, kind, request);
    return {
      kind, elevationMm: support.heightMm, baseTopMm: 0, roofTopMm: null, partId: null, support: support.kind, supportHeightMm: support.heightMm,
      isolation: support.isolation.kind, deflectionMm: support.isolation.deflectionMm, invalidReason: reason,
    };
  };
  // Roof slabs first (open to the sky); a flat roof on its structure next; the highest that covers the centre wins.
  const { tops, pitched } = flatTops(building, centre);
  const under = tops.filter((top) => top.covers(centre)).sort((a, b) => b.topMm - a.topMm)[0];
  if (under) {
    const support = packagedSupport(unit, 'roof', request);
    if (!casing.every((corner) => under.covers(corner))) return invalid('Partly off the roof: move it fully onto the roof.', 'roof');
    if (!support.footprint.map(world).every((corner) => under.covers(corner))) {
      return invalid(`Its support (${PACKAGED_SUPPORT_LABELS[support.kind].toLowerCase()}) reaches off the roof: move it further onto the roof.`, 'roof');
    }
    return {
      kind: 'roof', elevationMm: under.topMm + support.heightMm, baseTopMm: under.topMm, roofTopMm: under.topMm, partId: under.partId,
      support: support.kind, supportHeightMm: support.heightMm, isolation: support.isolation.kind, deflectionMm: support.isolation.deflectionMm, invalidReason: null,
    };
  }
  if (pitched) return invalid('A rooftop unit needs a flat roof: this roof is pitched.');
  if (unit.configuration === 'downflow') return invalid('A down-flow unit stands on a roof curb: place it on a flat roof.');
  if (input.insideRoom) return invalid('Place it on the ground outside the building, or on a flat roof.');
  const pad = packagedSupport(unit, 'ground', request);
  return {
    kind: 'ground', elevationMm: pad.heightMm, baseTopMm: 0, roofTopMm: null, partId: null, support: pad.kind, supportHeightMm: pad.heightMm,
    isolation: pad.isolation.kind, deflectionMm: pad.isolation.deflectionMm, invalidReason: null,
  };
}

type PlacedUnit = Pick<HvacElement, 'type' | 'width' | 'depth' | 'height' | 'elevation' | 'properties'>;

/** What a placed unit stands on: its support, how its casing sits on it, and where (null: it hangs). */
export interface PlacedUnitSupport {
  support: PackagedSupport;
  configuration: PackagedSupportConfiguration;
  stand: PackagedStandKind;
}

/**
 * A placed unit's support: a packaged unit's; a split system's condensing unit's (free-standing, on a roof or the
 * ground, as a packaged unit stands); an upright air handler's pad and isolators on its floor. A hung air handler has
 * none (null).
 */
export function placedUnitSupport(element: PlacedUnit): PlacedUnitSupport | null {
  if (element.type === 'condensing-unit') {
    return { support: condensingUnitModel(element).support, configuration: 'free-standing', stand: condensingUnitStand(element) };
  }
  if (element.type === 'air-handler') {
    const support = airHandlerModel(element).support;
    return support ? { support, configuration: 'free-standing', stand: 'ground' } : null;
  }
  const model = packagedUnitModel(element);
  return { support: model.support, configuration: model.configuration, stand: packagedStandOf(element) };
}

/** The top a placed unit stands on (mm): as its placement recorded it, else its base less its support's height. */
export function packagedBaseTopMm(element: PlacedUnit): number {
  const recorded = element.properties.packagedBaseTopMm;
  if (typeof recorded === 'number' && Number.isFinite(recorded)) return recorded;
  return element.elevation - (placedUnitSupport(element)?.support.heightMm ?? 0);
}

/** A change to a placed unit's support: its kind, its height, its isolation and that isolation's deflection. */
export interface PackagedSupportChange {
  kind?: PackagedSupportKind;
  heightMm?: number;
  isolation?: PackagedIsolationKind;
  deflectionMm?: number;
}

/**
 * A placed unit on another support, built otherwise, raised, or on other isolators: its new base (the top it stands
 * on and the new support's height) and the properties that record it. Another construction starts at its own height
 * (a frame's 1219 mm is no concrete plinth's); isolation the new support cannot have falls back to its default.
 */
export function packagedSupportChange(element: PlacedUnit, change: PackagedSupportChange): Pick<HvacElement, 'elevation' | 'properties'> {
  const placed = placedUnitSupport(element);
  if (!placed) return { elevation: element.elevation, properties: element.properties };
  const baseTopMm = packagedBaseTopMm(element);
  const before = placed.support;
  const rebuilt = change.kind !== undefined && packagedSupportConstruction(change.kind) !== before.construction;
  const { packagedSupportHeightMm: _height, ...rest } = element.properties;
  const properties = {
    ...(rebuilt ? rest : element.properties),
    ...(change.kind ? { packagedSupport: change.kind } : {}),
    ...(change.heightMm !== undefined ? { packagedSupportHeightMm: change.heightMm } : {}),
    ...(change.isolation ? { packagedIsolation: change.isolation } : {}),
    ...(change.deflectionMm !== undefined ? { packagedIsolationDeflectionMm: change.deflectionMm } : {}),
    packagedBaseTopMm: baseTopMm,
  };
  const support = placedUnitSupport({ ...element, properties })?.support ?? before;
  return {
    elevation: baseTopMm + support.heightMm,
    properties: { ...properties, packagedSupport: support.kind, packagedIsolation: support.isolation.kind, packagedIsolationDeflectionMm: support.isolation.deflectionMm },
  };
}

/**
 * A packaged unit placed before it had a support (15 November 2026: a side-discharge unit straight on the roof or the
 * ground, a down-flow unit on its curb): the top it stood on recorded, its support set (the default where it stands)
 * and its base raised onto it. A unit already recorded, or never placed, as it is.
 */
export function upgradePackagedSupport<T extends PlacedUnit>(element: T): T {
  if (element.type !== 'packaged-ac') return element;
  const stand = element.properties.packagedStand;
  if (stand !== 'roof' && stand !== 'ground') return element;
  const recorded = element.properties.packagedBaseTopMm;
  if (typeof recorded === 'number' && Number.isFinite(recorded)) {
    // Placed before the isolators were chosen (16 November 2026): its isolation recorded (the default there) and its
    // base on it (a frame's or a curb's height takes the isolators in; a pad's has them on top).
    if (typeof element.properties.packagedIsolation === 'string') return element;
    const support = packagedUnitModel(element).support;
    return {
      ...element, elevation: recorded + support.heightMm,
      properties: { ...element.properties, packagedIsolation: support.isolation.kind, packagedIsolationDeflectionMm: support.isolation.deflectionMm },
    };
  }
  const model = packagedUnitModel(element);
  // (Then: a down-flow unit's base on its curb's top; any other unit's on the roof's or the ground's top.)
  const baseTopMm = element.elevation - (model.configuration === 'downflow' && packagedStandOf(element) === 'roof' ? model.curb?.heightMm ?? 0 : 0);
  const properties = {
    ...element.properties, packagedBaseTopMm: baseTopMm, packagedSupport: model.support.kind,
    packagedIsolation: model.support.isolation.kind, packagedIsolationDeflectionMm: model.support.isolation.deflectionMm,
  };
  return { ...element, elevation: baseTopMm + model.support.heightMm, properties };
}

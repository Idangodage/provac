/**
 * A placed packaged or rooftop unit's geometry in its local frame (the duct ports' frame, duct/ductAirPorts.ts:
 * origin at the footprint's centre, x along the casing's width, y along its depth with +y its front, z up from its
 * base): casing, supply and return openings, the curb under a down-flow unit, the drain, the condenser's fans on top.
 * From the maker's data (data/packagedUnitSpecifications.ts) for the unit's model; a unit drawn to another size keeps
 * the maker's positions in proportion. A unit with no model in the data is a generic one of its size (planning:
 * side-by-side front openings sized for 5 m/s at its airflow).
 *
 * PURE.
 */
import {
  packagedSpecificationFor,
  type PackagedConfiguration,
  type PackagedOpening,
  type PackagedUnitSpecification,
} from '../../../../data/packagedUnitSpecifications';
import type { HvacElement } from '../../../../types';

import { packagedSupport, type PackagedStandKind, type PackagedSupport } from './packagedSupport';

export interface PackagedFan { x: number; y: number; diameterMm: number }

export interface PackagedUnitModel {
  spec: PackagedUnitSpecification | null;
  configuration: PackagedConfiguration;
  casing: { width: number; depth: number; height: number };
  openings: PackagedOpening[];
  /** The maker's roof curb under a down-flow unit: outside length (y) × width (x), height, centre (mm); z from -height to 0. */
  curb: { lengthMm: number; widthMm: number; heightMm: number; centreY: number } | null;
  /** What it stands on where it stands (packagedSupport.ts): curb, plinths and frame, curb with adapter, or pad. */
  support: PackagedSupport;
  drain: PackagedUnitSpecification['drain'];
  /** On top, over the condenser coil. */
  fans: PackagedFan[];
  /** The casing end the condenser coil is at. */
  coilEnd: 'back' | 'front';
  /** Supply airflow the unit is designed for (L/s). */
  airflowLs: number;
  /** The maker's data, or a generic unit of the element's size. */
  basis: 'maker' | 'generic';
}

type UnitShape = Pick<HvacElement, 'width' | 'depth' | 'height' | 'properties'>;

/** L/s of a placed unit: its stored design airflow (m³/min at Hi), else 400 cfm per ton of its capacity. */
function elementAirflowLs(element: UnitShape): number {
  const airflow = element.properties.airflowM3min as Record<string, unknown> | undefined;
  const hi = airflow && typeof airflow.hi === 'number' ? airflow.hi : null;
  if (hi && hi > 0) return (hi * 1000) / 60;
  const kw = typeof element.properties.capacityKw === 'number' ? element.properties.capacityKw : 50;
  return (kw / 3.51685) * 400 * 0.4719474;
}

/** The condenser fans in rows of two across the width (a last odd one centred), from the coil's end inwards. */
function fanLayout(casing: { width: number; depth: number }, count: number, diameterMm: number, end: 'back' | 'front'): PackagedFan[] {
  const sign = end === 'back' ? -1 : 1;
  const fans: PackagedFan[] = [];
  for (let index = 0; index < count; index += 1) {
    const row = Math.floor(index / 2);
    const alone = index === count - 1 && count % 2 === 1;
    const x = alone ? 0 : (index % 2 === 0 ? -1 : 1) * casing.width / 4;
    const inset = Math.min(diameterMm * (0.75 + 1.2 * row), casing.depth / 2 - diameterMm / 2);
    fans.push({ x, y: sign * (casing.depth / 2 - inset), diameterMm });
  }
  return fans;
}

/** Where a placed unit stands, as its placement recorded it (a unit not yet placed: on a roof). */
export function packagedStandOf(element: Pick<HvacElement, 'properties'>): PackagedStandKind {
  return element.properties?.packagedStand === 'ground' ? 'ground' : 'roof';
}

/** A unit's weight with no maker's figure: 20 kg per kW of cooling (planning, between the library's 14 and 27). */
const PLANNING_KG_PER_KW = 20;

/** The weight the support's isolators carry: the maker's figure, else the planning estimate from its capacity. */
function weightOf(element: UnitShape, spec: PackagedUnitSpecification | null): PackagedSupport['weight'] {
  if (spec?.weightKg) return { kg: spec.weightKg.value, basis: spec.weightKg.basis === 'published' ? 'published' : 'planning' };
  const kw = typeof element.properties?.capacityKw === 'number' && element.properties.capacityKw > 0 ? element.properties.capacityKw : spec?.coolingKw ?? null;
  return kw ? { kg: Math.round(kw * PLANNING_KG_PER_KW), basis: 'planning' } : null;
}

/** The support a unit's properties ask for (its kind, height, isolation and deflection), on the unit as modelled. */
function supportOf(element: UnitShape, unit: Pick<PackagedUnitModel, 'casing' | 'configuration' | 'curb' | 'openings'>, spec: PackagedUnitSpecification | null): PackagedSupport {
  const properties = element.properties ?? {};
  return packagedSupport({ ...unit, weight: weightOf(element, spec) }, packagedStandOf(element), {
    kind: properties.packagedSupport, heightMm: properties.packagedSupportHeightMm,
    isolation: properties.packagedIsolation, deflectionMm: properties.packagedIsolationDeflectionMm,
  });
}

export function packagedUnitModel(element: UnitShape): PackagedUnitModel {
  const casing = { width: Math.max(1, element.width), depth: Math.max(1, element.depth), height: Math.max(1, element.height) };
  const spec = packagedSpecificationFor(element);
  if (spec) {
    // (The maker's positions, in proportion where the element was drawn to another size.)
    const sx = casing.width / spec.casingMm.width;
    const sy = casing.depth / spec.casingMm.depth;
    const sz = casing.height / spec.casingMm.height;
    const scale = (point: { x: number; y: number; z: number }) => ({ x: point.x * sx, y: point.y * sy, z: point.z * sz });
    const openings = spec.openings.map((opening) => ({ ...opening, centre: scale(opening.centre),
      widthMm: opening.widthMm * (opening.face === 'left' || opening.face === 'right' ? sy : sx),
      heightMm: opening.heightMm * (opening.face === 'base' ? sy : sz) }));
    const curb = spec.curb ? { lengthMm: spec.curb.lengthMm * sy, widthMm: spec.curb.widthMm * sx, heightMm: spec.curb.heightMm, centreY: spec.curb.centreY * sy } : null;
    return {
      spec,
      configuration: spec.configuration,
      casing,
      openings,
      curb,
      support: supportOf(element, { casing, configuration: spec.configuration, curb, openings }, spec),
      drain: { ...spec.drain, centre: scale(spec.drain.centre) },
      fans: fanLayout(casing, spec.condenserFans.count, spec.condenserFans.diameterMm, spec.condenserFans.end),
      coilEnd: spec.condenserFans.end,
      airflowLs: spec.airflow.nominalLs,
      basis: 'maker',
    };
  }
  const airflowLs = elementAirflowLs(element);
  const heightMm = casing.height * 0.5;
  const widthMm = Math.min(casing.width * 0.4, (airflowLs / 1000 / 5) / (heightMm / 1000) * 1000);
  const gap = casing.width * 0.05;
  const z = casing.height * 0.15 + heightMm / 2;
  const openings: PackagedOpening[] = [
    { kind: 'supply', face: 'front', centre: { x: -casing.width / 2 + gap + widthMm / 2, y: casing.depth / 2, z }, widthMm, heightMm, basis: 'planning' },
    { kind: 'return', face: 'front', centre: { x: casing.width / 2 - gap - widthMm / 2, y: casing.depth / 2, z }, widthMm, heightMm, basis: 'planning' },
  ];
  return {
    spec: null,
    configuration: 'horizontal',
    casing,
    openings,
    curb: null,
    support: supportOf(element, { casing, configuration: 'horizontal', curb: null, openings }, null),
    drain: { connection: '3/4 in. (planning)', diameterMm: 19.05, face: 'right', centre: { x: casing.width / 2, y: casing.depth / 2 - 500, z: 150 }, basis: 'planning' },
    fans: fanLayout(casing, 2, Math.min(762, casing.width / 2.6), 'back'),
    coilEnd: 'back',
    airflowLs,
    basis: 'generic',
  };
}

/** The outward direction of a face in the local plan frame (base: none; its air goes down). */
export function packagedFaceNormal(face: PackagedOpening['face']): { x: number; y: number } | null {
  switch (face) {
    case 'front': return { x: 0, y: 1 };
    case 'back': return { x: 0, y: -1 };
    case 'left': return { x: -1, y: 0 };
    case 'right': return { x: 1, y: 0 };
    default: return null;
  }
}

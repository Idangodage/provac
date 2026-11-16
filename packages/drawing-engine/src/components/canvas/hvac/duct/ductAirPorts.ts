/**
 * Air connection ports of the units ducts start from (ducted indoor units,
 * packaged and rooftop units), in world millimetres.
 *
 * Resolution order:
 *  1. `properties.airPorts` on the element (explicit data);
 *  2. MEASURED_UNIT_AIR_PORTS by model code (collars measured on the real model);
 *  3. a packaged unit's openings from its maker's data (packagedUnitModel):
 *     collars on a side face, or openings in its base (a down-flow rooftop
 *     unit's, over its curb: the duct drops straight from them); a split
 *     system's air handler's (split/splitUnitModel.ts): its fan outlets on top
 *     (upright) or at its end (on its side), its return in its front;
 *  4. the procedural ducted-unit openings — only a fallback, flagged unverified,
 *     because they do not match any real unit's collars.
 *
 * Local frame (same as the plan renderer and the GLB placement): origin at the
 * element's footprint centre, X/Y along the unrotated element axes (model space,
 * Y down), z measured up from the unit's bottom face (= element.elevation).
 */
import { packagedSpecificationFor } from '../../../../data/packagedUnitSpecifications';
import type { HvacElement, Point2D } from '../../../../types';
import { buildDuctedIndoorUnitModel, getDuctedIndoorUnitOpeningPlanProjection } from '../ductedIndoorUnitModel';
import { packagedFaceNormal, packagedUnitModel } from '../packaged/packagedUnitModel';
import { airHandlerModel, splitAirHandlerSpecFor } from '../split/splitUnitModel';

import { isAirSystemUnit, isPackagedUnit } from './airSystemUnits';
import type { DuctRuleProvenance } from './ductSources';
import type { DuctLeg, DuctNodeOverride, DuctPoint3, DuctService } from './ductTypes';

export interface LocalAirPortSpec {
  id: string;
  kind: DuctService;
  /** Centre of the collar lip in the unit's local frame (z from the unit bottom). */
  lip: DuctPoint3;
  /** Outward direction in the local plan frame (axis-aligned unit vector). */
  normal: Point2D;
  /** Collar outside dimensions = the duct's clear inside section (mm). */
  widthMm: number;
  heightMm: number;
  /** Collar projection from the casing face (mm). */
  collarDepthMm: number;
  /** A collar on top: the air enters it downward (`normal` is then only the side a duct comes from). */
  vertical?: boolean;
  /**
   * An opening in the unit's base (a down-flow rooftop unit's, over its curb): its duct drops straight down from the
   * lip. `normal` is then the way the drop's elbow turns by default (along the opening's short side, away from the
   * casing's centre), `widthMm` the opening across that and `heightMm` along it.
   */
  base?: boolean;
  /**
   * A curb adapter's down opening (packaged/packagedSupport.ts): the plenum's outlet, its flexible connector at the
   * unit's collar inside the adapter, so the duct from here has none of its own.
   */
  adapter?: boolean;
}

export interface DuctAirPort {
  unitId: string;
  portId: string;
  kind: DuctService;
  lip: DuctPoint3;
  normal: Point2D;
  widthMm: number;
  heightMm: number;
  collarDepthMm: number;
  /** Plan endpoints of the lip edge (for markers and hit testing). */
  edgeA: Point2D;
  edgeB: Point2D;
  source: 'element' | 'measured' | 'procedural';
  provenance: DuctRuleProvenance;
  /** A round spigot (an air terminal's): its diameter; width and height equal it. */
  diameterMm?: number;
  /** A collar on top: the air enters it downward, its lip its top (`normal` is then only the side a duct comes from). */
  vertical?: boolean;
  /** An opening in the unit's base: its duct drops straight from the lip (`normal` is the way its elbow turns by default). */
  base?: boolean;
  /** A curb adapter's down opening: the flexible connector is at the unit's collar, inside the adapter, not on the duct. */
  adapter?: boolean;
  /**
   * A packaged unit's collar in the void (packagedDuctConnection.ts): the connection from the unit's own port to here
   * (its path at clear-bottom levels, from the unit's lip to this lip, and a section per leg). A run drawn from this
   * port starts with it, from the unit's own port.
   */
  lead?: { path: DuctPoint3[]; legs: DuctLeg[]; nodeOverrides?: Record<string, DuctNodeOverride> };
}

/** The way air goes into a port at its lip: square into a side collar, straight down into a top one, up into a base opening. */
export function portEntryDirection(port: Pick<DuctAirPort, 'normal' | 'vertical' | 'base'>): DuctPoint3 {
  if (port.base) return { x: 0, y: 0, z: 1 };
  return port.vertical ? { x: 0, y: 0, z: -1 } : { x: -port.normal.x, y: -port.normal.y, z: 0 };
}

/**
 * FDUM140/160KXE6F (one cabinet): collars measured on the MEPcontent MACO VRF
 * GLB (bounding box 1684 × 802 × 300) the same way as the FDUM22's; the IFC
 * gives the duct connections as 1200 × 170 (supply) and 1280 × 235 (return).
 */
const FDUM_LARGE_AIR_PORTS: readonly LocalAirPortSpec[] = [
  { id: 'supply', kind: 'supply', lip: { x: -127, y: -401, z: 152 }, normal: { x: 0, y: -1 }, widthMm: 1194, heightMm: 164, collarDepthMm: 30 },
  { id: 'return', kind: 'return', lip: { x: -127, y: 401, z: 139 }, normal: { x: 0, y: 1 }, widthMm: 1274, heightMm: 229, collarDepthMm: 30 },
];

/**
 * FDU224/280KXZE1 (one cabinet, 1600 × 893 × 379): MHI dimension drawing
 * PJG000Z287. Both duct connections 1450 × 250, centred on the casing, with
 * 25 mm flanges; the supply's top 50 mm below the casing top, the return's
 * bottom 50 mm above the casing bottom. Supply on the long face nearer the
 * refrigerant connections (the control-box end is +X), return opposite.
 */
const FDU_AIR_PORTS: readonly LocalAirPortSpec[] = [
  { id: 'supply', kind: 'supply', lip: { x: 0, y: 471.5, z: 204 }, normal: { x: 0, y: 1 }, widthMm: 1450, heightMm: 250, collarDepthMm: 25 },
  { id: 'return', kind: 'return', lip: { x: 0, y: -471.5, z: 175 }, normal: { x: 0, y: -1 }, widthMm: 1450, heightMm: 250, collarDepthMm: 25 },
];

/**
 * Collars measured on the MEPcontent MACO VRF GLB (bounding box 1084 × 697 ×
 * 300, rendered centred with its bottom at the element elevation). Face
 * assignment confirmed against the MHI dimensions: pressure side ≈680 × 170,
 * suction side ≈660 × 200.
 */
export const MEASURED_UNIT_AIR_PORTS: Record<string, readonly LocalAirPortSpec[]> = {
  'FDUM22KXE6F-W': [
    { id: 'supply', kind: 'supply', lip: { x: -117, y: -348.5, z: 152 }, normal: { x: 0, y: -1 }, widthMm: 674, heightMm: 164, collarDepthMm: 30 },
    { id: 'return', kind: 'return', lip: { x: -117, y: 348.5, z: 139 }, normal: { x: 0, y: 1 }, widthMm: 654, heightMm: 194, collarDepthMm: 30 },
  ],
  FDUM140KXE6F: FDUM_LARGE_AIR_PORTS,
  FDUM160KXE6F: FDUM_LARGE_AIR_PORTS,
  FDU224KXZE1: FDU_AIR_PORTS,
  FDU280KXZE1: FDU_AIR_PORTS,
};

/** What port resolution reads from a unit. */
type UnitShape = Pick<HvacElement, 'type' | 'width' | 'depth' | 'height' | 'properties'>;

const MEASURED_PROVENANCE: DuctRuleProvenance = {
  sourceId: 'fdum22-glb-measured', verified: true, reference: 'docs/hvac-duct-smacna-research.md, "Unit air ports"',
};
/** Where each model's measured collars come from (the FDUM22's unless listed). */
const MEASURED_PROVENANCE_BY_MODEL: Record<string, DuctRuleProvenance> = {
  FDUM140KXE6F: { sourceId: 'fdum140-glb-measured', verified: true, reference: 'MEPcontent MACO VRF IFC (duct sizes); collars measured on its GLB' },
  FDUM160KXE6F: { sourceId: 'fdum140-glb-measured', verified: true, reference: 'Same cabinet as FDUM140KXE6F (MHI \'12•KX-DB-175)' },
  FDU224KXZE1: { sourceId: 'mhi-kx-t-222-drawing', verified: true, reference: 'MHI \'14•KX-T-222 §2.1, drawing PJG000Z287' },
  FDU280KXZE1: { sourceId: 'mhi-kx-t-222-drawing', verified: true, reference: 'MHI \'14•KX-T-222 §2.1, drawing PJG000Z287' },
};
const PROCEDURAL_PROVENANCE: DuctRuleProvenance = {
  sourceId: 'fabricator-practice', verified: false,
  note: 'Procedural placeholder openings; this unit has no measured collars (DU_MOUTH_APPROX).',
};
const ELEMENT_PROVENANCE: DuctRuleProvenance = { sourceId: 'project-configuration', verified: false, note: 'airPorts stored on the element.' };

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function modelCodeOf(element: Pick<HvacElement, 'properties'>): string | null {
  for (const key of ['modelCode', 'model']) {
    const value = element.properties[key];
    if (typeof value === 'string' && MEASURED_UNIT_AIR_PORTS[value]) return value;
  }
  return null;
}

function readElementAirPorts(element: Pick<HvacElement, 'properties'>): LocalAirPortSpec[] | null {
  const raw = element.properties.airPorts;
  if (!Array.isArray(raw)) return null;
  const ports = raw.flatMap((entry): LocalAirPortSpec[] => {
    if (!entry || typeof entry !== 'object') return [];
    const candidate = entry as Record<string, unknown>;
    const lip = candidate.lip as Record<string, unknown> | undefined;
    const normal = candidate.normal as Record<string, unknown> | undefined;
    if (typeof candidate.id !== 'string' || !lip || !normal) return [];
    if (![lip.x, lip.y, lip.z, normal.x, normal.y, candidate.widthMm, candidate.heightMm].every(finite)) return [];
    return [{
      id: candidate.id,
      kind: candidate.kind === 'return' ? 'return' : 'supply',
      lip: { x: lip.x as number, y: lip.y as number, z: lip.z as number },
      normal: { x: normal.x as number, y: normal.y as number },
      widthMm: candidate.widthMm as number,
      heightMm: candidate.heightMm as number,
      collarDepthMm: finite(candidate.collarDepthMm) ? candidate.collarDepthMm : 30,
    }];
  });
  return ports.length > 0 ? ports : null;
}

function proceduralAirPorts(element: UnitShape): LocalAirPortSpec[] {
  if (element.type !== 'ducted-ac') return [];
  const model = buildDuctedIndoorUnitModel(element);
  return model.airOpenings.map((opening) => {
    const projection = getDuctedIndoorUnitOpeningPlanProjection(model, opening);
    return {
      id: opening.kind,
      kind: opening.kind,
      lip: { x: opening.x, y: projection.collarOuterEdgeY, z: opening.z },
      normal: { x: 0, y: projection.outwardDirectionY },
      widthMm: opening.openingWidth,
      heightMm: opening.openingHeight,
      collarDepthMm: opening.collarProjection,
    };
  });
}

/** A packaged unit's side opening: its duct flange beyond the casing face (mm, planning). */
export const PACKAGED_COLLAR_MM = 25;

/**
 * A packaged unit's openings as ports: a side opening's collar on its face; a base opening (over the curb) whose duct
 * drops from it, its elbow turning along the opening's short side (a 1.75 m × 0.7 m opening turns along its 0.7 m:
 * turned the other way the duct would stand 1.75 m tall in the void), away from the casing's centre by default.
 */
function packagedAirPorts(element: UnitShape): LocalAirPortSpec[] {
  const model = packagedUnitModel(element);
  // On a full roof curb with its adapter, the ducts start from the plenums' down openings into the curb, their
  // elbows in the void turning out from the face as the side openings blew (packagedSupport.ts).
  if (model.support.adapterOpenings.length) {
    return model.support.adapterOpenings.map((opening): LocalAirPortSpec => ({
      id: opening.kind, kind: opening.kind, lip: { ...opening.centre }, normal: { ...opening.normal },
      widthMm: opening.widthMm, heightMm: opening.heightMm, collarDepthMm: 0, base: true, adapter: true,
    }));
  }
  return model.openings.map((opening): LocalAirPortSpec => {
    const normal = packagedFaceNormal(opening.face);
    if (normal) {
      return {
        id: opening.kind, kind: opening.kind,
        lip: { x: opening.centre.x + normal.x * PACKAGED_COLLAR_MM, y: opening.centre.y + normal.y * PACKAGED_COLLAR_MM, z: opening.centre.z },
        normal, widthMm: opening.widthMm, heightMm: opening.heightMm, collarDepthMm: PACKAGED_COLLAR_MM,
      };
    }
    // (A base opening's widthMm is across the casing's width, x; its heightMm along its depth, y.)
    const turnsAlongY = opening.widthMm >= opening.heightMm;
    const sign = (turnsAlongY ? opening.centre.y : opening.centre.x) < 0 ? -1 : 1;
    return {
      id: opening.kind, kind: opening.kind,
      lip: { x: opening.centre.x, y: opening.centre.y, z: 0 },
      normal: turnsAlongY ? { x: 0, y: sign } : { x: sign, y: 0 },
      widthMm: turnsAlongY ? opening.widthMm : opening.heightMm,
      heightMm: turnsAlongY ? opening.heightMm : opening.widthMm,
      collarDepthMm: 0,
      base: true,
    };
  });
}

/** Where a packaged unit's openings come from: its maker's data (document and page), else planning openings of its size. */
function packagedProvenance(element: UnitShape): { source: DuctAirPort['source']; provenance: DuctRuleProvenance } {
  const spec = packagedSpecificationFor(element);
  const document = spec?.sources[0];
  if (!spec || !document) {
    return { source: 'procedural', provenance: { sourceId: 'packaged-unit-data', verified: false, note: 'A packaged unit with no maker data: planning openings of its size.' } };
  }
  const planning = spec.openings.some((opening) => opening.basis === 'planning');
  return {
    source: planning ? 'procedural' : 'measured',
    provenance: {
      sourceId: 'packaged-unit-data', verified: !planning, reference: `${document.document}: ${document.reference}`,
      ...(planning ? { note: 'The maker publishes no opening positions for this model: planning openings until its dimension drawing is loaded.' } : {}),
    },
  };
}

/** An air handler's collars (the duct flanges round its fan outlets and its return frame) beyond its casing (mm). */
export const AIR_HANDLER_SUPPLY_COLLAR_MM = 35;
export const AIR_HANDLER_RETURN_COLLAR_MM = 20;

/**
 * A split system's air handler's openings as ports: its fan outlets (two on the larger units, taken together as the
 * discharge plenum over both that site practice joins them into, so one duct leaves it) on its top when upright, the
 * duct rising from them; at its end when on its side; its return in its front.
 */
function airHandlerAirPorts(element: UnitShape): LocalAirPortSpec[] {
  const model = airHandlerModel(element);
  const ports: LocalAirPortSpec[] = [];
  const outlets = model.supplyOutlets;
  if (outlets.length) {
    const first = outlets[0]!;
    const onTop = first.normal.z > 0.5;
    // Each outlet's rectangle on its face: across x and y on the top; across y and up z on its end.
    const spans = outlets.map((outlet) => (onTop
      ? { a0: outlet.centre.x - outlet.widthMm / 2, a1: outlet.centre.x + outlet.widthMm / 2, b0: outlet.centre.y - outlet.heightMm / 2, b1: outlet.centre.y + outlet.heightMm / 2 }
      : { a0: outlet.centre.y - outlet.widthMm / 2, a1: outlet.centre.y + outlet.widthMm / 2, b0: outlet.centre.z - outlet.heightMm / 2, b1: outlet.centre.z + outlet.heightMm / 2 }));
    const a0 = Math.min(...spans.map((span) => span.a0));
    const a1 = Math.max(...spans.map((span) => span.a1));
    const b0 = Math.min(...spans.map((span) => span.b0));
    const b1 = Math.max(...spans.map((span) => span.b1));
    if (onTop) {
      ports.push({
        id: 'supply', kind: 'supply', lip: { x: (a0 + a1) / 2, y: (b0 + b1) / 2, z: first.centre.z + AIR_HANDLER_SUPPLY_COLLAR_MM },
        normal: { x: 0, y: 1 }, widthMm: a1 - a0, heightMm: b1 - b0, collarDepthMm: AIR_HANDLER_SUPPLY_COLLAR_MM, vertical: true,
      });
    } else {
      const normal = { x: Math.sign(first.normal.x) || -1, y: 0 };
      ports.push({
        id: 'supply', kind: 'supply', lip: { x: first.centre.x + normal.x * AIR_HANDLER_SUPPLY_COLLAR_MM, y: (a0 + a1) / 2, z: (b0 + b1) / 2 },
        normal, widthMm: a1 - a0, heightMm: b1 - b0, collarDepthMm: AIR_HANDLER_SUPPLY_COLLAR_MM,
      });
    }
  }
  const back = model.returnOpening;
  const normal = { x: back.normal.x, y: back.normal.y };
  ports.push({
    id: 'return', kind: 'return',
    lip: { x: back.centre.x + normal.x * AIR_HANDLER_RETURN_COLLAR_MM, y: back.centre.y + normal.y * AIR_HANDLER_RETURN_COLLAR_MM, z: back.centre.z },
    normal, widthMm: back.widthMm, heightMm: back.heightMm, collarDepthMm: AIR_HANDLER_RETURN_COLLAR_MM,
  });
  return ports;
}

/** Where an air handler's openings come from: its maker's dimensioned drawing, else planning openings of its size. */
function airHandlerProvenance(element: UnitShape): { source: DuctAirPort['source']; provenance: DuctRuleProvenance } {
  const spec = splitAirHandlerSpecFor(element);
  const document = spec?.sources[0];
  if (!spec || !document) {
    return { source: 'procedural', provenance: { sourceId: 'split-unit-data', verified: false, note: 'An air handler with no maker data: planning openings of its size.' } };
  }
  return { source: 'measured', provenance: { sourceId: 'split-unit-data', verified: true, reference: `${document.document}: ${document.reference}` } };
}

function rotate(point: Point2D, angleDeg: number): Point2D {
  const radians = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { x: point.x * cos - point.y * sin, y: point.x * sin + point.y * cos };
}

/** Local port → world port for a placed unit. */
export function toWorldAirPort(
  element: Pick<HvacElement, 'id' | 'position' | 'width' | 'depth' | 'rotation' | 'elevation'>,
  local: LocalAirPortSpec,
  source: DuctAirPort['source'],
  provenance?: DuctRuleProvenance,
): DuctAirPort {
  const centre = { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 };
  const rotation = element.rotation ?? 0;
  const toWorld = (point: Point2D): Point2D => {
    const rotated = rotate(point, rotation);
    return { x: centre.x + rotated.x, y: centre.y + rotated.y };
  };
  const lipPlan = toWorld(local.lip);
  const normal = rotate(local.normal, rotation);
  const length = Math.hypot(normal.x, normal.y) || 1;
  const tangent = { x: -local.normal.y, y: local.normal.x };
  const half = local.widthMm / 2;
  return {
    unitId: element.id,
    portId: local.id,
    kind: local.kind,
    lip: { x: lipPlan.x, y: lipPlan.y, z: element.elevation + local.lip.z },
    normal: { x: normal.x / length, y: normal.y / length },
    widthMm: local.widthMm,
    heightMm: local.heightMm,
    collarDepthMm: local.collarDepthMm,
    edgeA: toWorld({ x: local.lip.x - tangent.x * half, y: local.lip.y - tangent.y * half }),
    edgeB: toWorld({ x: local.lip.x + tangent.x * half, y: local.lip.y + tangent.y * half }),
    source,
    provenance: provenance ?? (source === 'measured' ? MEASURED_PROVENANCE : source === 'element' ? ELEMENT_PROVENANCE : PROCEDURAL_PROVENANCE),
    ...(local.vertical ? { vertical: true } : {}),
    ...(local.base ? { base: true } : {}),
    ...(local.adapter ? { adapter: true } : {}),
  };
}

/** The unit's ports in its local frame, with where they came from. */
export function resolveLocalAirPorts(element: UnitShape): { ports: LocalAirPortSpec[]; source: DuctAirPort['source']; provenance: DuctRuleProvenance } {
  const own = readElementAirPorts(element);
  if (own) return { ports: own, source: 'element', provenance: ELEMENT_PROVENANCE };
  const code = modelCodeOf(element);
  if (code) return { ports: [...MEASURED_UNIT_AIR_PORTS[code]!], source: 'measured', provenance: MEASURED_PROVENANCE_BY_MODEL[code] ?? MEASURED_PROVENANCE };
  if (isPackagedUnit(element)) return { ports: packagedAirPorts(element), ...packagedProvenance(element) };
  if (element.type === 'air-handler') return { ports: airHandlerAirPorts(element), ...airHandlerProvenance(element) };
  return { ports: proceduralAirPorts(element), source: 'procedural', provenance: PROCEDURAL_PROVENANCE };
}

export function resolveUnitAirPorts(element: HvacElement): DuctAirPort[] {
  const { ports, source, provenance } = resolveLocalAirPorts(element);
  return ports.map((port) => toWorldAirPort(element, port, source, provenance));
}

/** Every air port in the scene: the collars of every unit that supplies air (ducted and packaged units). */
export function listAirPorts(elements: readonly HvacElement[]): DuctAirPort[] {
  return elements.flatMap((element) => (isAirSystemUnit(element) ? resolveUnitAirPorts(element) : []));
}

export function findAirPort(elements: readonly HvacElement[], unitId: string, portId: string): DuctAirPort | null {
  const unit = elements.find((element) => element.id === unitId);
  if (!unit) return null;
  return resolveUnitAirPorts(unit).find((port) => port.portId === portId) ?? null;
}

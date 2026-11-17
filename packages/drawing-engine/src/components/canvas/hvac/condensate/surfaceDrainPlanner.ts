/**
 * Drains for units that stand on a surface, not in a ceiling void: packaged and rooftop units on a roof or the
 * ground, and a split air handler upright on its floor. Each drains on its own, as site practice has it (a trap is
 * never shared):
 *
 *  - its trap at the unit (a draw-through fan's drain pan is below atmospheric pressure: the trap its negative static
 *    in mm of water plus the seal margin deep, condensateElements' unit trap);
 *  - down to the surface and along it on stands (a roof, the ground) or the floor, falling at the design slope to its
 *    outlet: a roof unit's to a roof drain on its roof, a ground unit's to a yard gully outside, an air handler's to a
 *    floor gully in its room (IMC 307.2: to an approved place, never onto a walkway; ends with an air break);
 *  - where there is none on its roof, outside, or in its room, one is proposed beside it (on a roof, at the roof's
 *    edge nearest the unit) for the designer to keep, move or replace.
 *
 * The networks are ordinary solved drain networks: the drain builder makes their pipes, fittings, trap and bill.
 *
 * PURE: the scene, the settings and the roof outlines in.
 */
import { availableStaticPa, packagedSpecificationFor } from '../../../../data/packagedUnitSpecifications';
import type { HvacElement, Point2D, Room } from '../../../../types';
import { findObstacleAwareOrthogonalRoute, type OrthogonalRouteObstacle } from '../obstacleAwareOrthogonalRoute';
import { packagedBaseTopMm } from '../packaged/packagedPlacement';
import { packagedFaceNormal, packagedUnitModel } from '../packaged/packagedUnitModel';
import { airHandlerFloorMm } from '../split/splitArrangement';
import { airHandlerArrangement, airHandlerModel, condensingUnitModel } from '../split/splitUnitModel';

import { buildCondensateSink, type CondensateSink } from './condensateEnvironment';
import type { CondensateUnitResult, NetNode, SolvedCondensateNetwork, SolvedUnit } from './condensateNetworkPlanner';
import { selectCondensatePipeSize } from './condensatePipeCatalog';
import type { IndoorDrainPort } from './condensatePorts';
import type { CondensateDesignSettings } from './condensateSettings';
import {
  CONDENSATE_GULLY_TYPE,
  isCondensateGully,
  isSurfaceDrainNetworkId,
  readCondensateGullySpec,
  ROOF_DRAIN_STRAINER_MM,
  SURFACE_DRAIN_NETWORK_PREFIX,
  type CondensateTerminationKind,
} from './condensateTypes';

export type SurfaceStand = 'roof' | 'ground' | 'floor';

export interface SurfaceDrainSource {
  unit: HvacElement;
  stand: SurfaceStand;
  /** The top it stands on: the roof's, the ground's, its floor's (mm). */
  surfaceZ: number;
  port: IndoorDrainPort;
}

export interface SurfaceDrainPlan {
  sources: IndoorDrainPort[];
  networks: SolvedCondensateNetwork[];
  perUnit: CondensateUnitResult[];
  /** Outlets proposed where a unit had none within reach (new elements, marked as proposed). */
  proposed: HvacElement[];
  /** The surface drains these replace (their earlier pipes, owned by these units). */
  replaceableIds: string[];
  issues: string[];
}

export interface SurfaceDrainOptions {
  settings: CondensateDesignSettings;
  rooms?: readonly Room[];
  /** The roofs' and slabs' outlines (plan rings): a roof drain is proposed at the edge of the one a unit stands on. */
  roofOutlines?: readonly Point2D[][];
  unitIds?: readonly string[];
  idFactory?: (prefix: string) => string;
}

/** The drain's stub out of a packaged unit's face, and a split air handler's nipple and coupling (mm). */
const PACKAGED_STUB_MM = 110;
const AIR_HANDLER_STUB_MM = 80;
/** Past the stub, the trap's run before the drain turns down (mm). */
const TRAP_RUN_MM = 150;
/** Over its outlet a run turns down: the elbow and the short leg ending its air break (mm). */
const DOWNTURN_MM = 100;
/** A run on a roof or the ground rests on stands: its centreline at least this high above the surface (mm). */
const STAND_RUN_MM = 100;
/** A proposed outlet: this far beside the unit's drain side (a gully), or in from the roof's edge (a roof drain), mm. */
const PROPOSED_BESIDE_MM = 700;
const PROPOSED_EDGE_INSET_MM = 450;
/** Clear of other units and their supports (mm). */
const UNIT_CLEAR_MM = 150;
/** The farthest a unit's outlet may be (mm): beyond it, one is proposed beside the unit. */
const MAX_REACH_MM = 40_000;

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function rotate(point: Point2D, deg: number): Point2D {
  const r = (deg * Math.PI) / 180;
  return { x: point.x * Math.cos(r) - point.y * Math.sin(r), y: point.x * Math.sin(r) + point.y * Math.cos(r) };
}

function centreOf(element: Pick<HvacElement, 'position' | 'width' | 'depth'>): Point2D {
  return { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 };
}

function footprint(element: Pick<HvacElement, 'position' | 'width' | 'depth' | 'rotation'>, growMm = 0): OrthogonalRouteObstacle {
  const c = centreOf(element);
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    const local = { x: sx! * (element.width / 2 + growMm), y: sy! * (element.depth / 2 + growMm) };
    const turned = rotate(local, element.rotation ?? 0);
    return { x: c.x + turned.x, y: c.y + turned.y };
  });
  return {
    minX: Math.min(...corners.map((p) => p.x)), minY: Math.min(...corners.map((p) => p.y)),
    maxX: Math.max(...corners.map((p) => p.x)), maxY: Math.max(...corners.map((p) => p.y)),
  };
}

/** A unit's support (packaged unit, condensing unit, upright air handler), else none. */
function unitSupport(element: HvacElement) {
  return element.type === 'packaged-ac' ? packagedUnitModel(element).support
    : element.type === 'condensing-unit' ? condensingUnitModel(element).support
      : element.type === 'air-handler' ? airHandlerModel(element).support : null;
}

/**
 * Whether a piece of equipment stands where a surface drain runs: its body, or its support down to the surface it
 * stands on, within the height from that surface up past the unit's outlet. Equipment under a roof (a diffuser or a
 * grille in the ceiling, a unit in the void) is not on the roof, and blocks no drain there.
 */
function standsWhereDrainRuns(element: HvacElement, source: SurfaceDrainSource): boolean {
  const bottom = element.elevation - (unitSupport(element)?.heightMm ?? 0);
  const top = element.elevation + Math.max(0, element.height);
  return top > source.surfaceZ - 50 && bottom < Math.max(source.port.z, source.surfaceZ + STAND_RUN_MM) + 300;
}

/**
 * The parts of a unit's support that stand on the surface (plinths, footings, a pad, a kerb or curb, posts and their
 * base plates), as plan boxes: a drain on the surface goes round them (a frame's rails are above it).
 */
function supportPartBoxes(element: HvacElement): OrthogonalRouteObstacle[] {
  const support = unitSupport(element);
  if (!support) return [];
  const c = centreOf(element);
  const surfaceZ = -support.heightMm;
  return support.parts
    // (Local z from the unit's base, down to the surface at −height: a part whose bottom is on the surface.)
    .filter((part) => part.centre.z - part.size.z / 2 <= surfaceZ + 50)
    .map((part) => {
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
        const turned = rotate({ x: part.centre.x + sx! * part.size.x / 2, y: part.centre.y + sy! * part.size.y / 2 }, element.rotation ?? 0);
        return { x: c.x + turned.x, y: c.y + turned.y };
      });
      return {
        id: `${element.id}:support`,
        minX: Math.min(...corners.map((p) => p.x)), minY: Math.min(...corners.map((p) => p.y)),
        maxX: Math.max(...corners.map((p) => p.x)), maxY: Math.max(...corners.map((p) => p.y)),
      };
    });
}

const inBox = (point: Point2D, box: OrthogonalRouteObstacle, marginMm: number) =>
  point.x > box.minX - marginMm && point.x < box.maxX + marginMm && point.y > box.minY - marginMm && point.y < box.maxY + marginMm;

function pointInRing(point: Point2D, ring: readonly Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i]!;
    const b = ring[j]!;
    if ((a.y > point.y) !== (b.y > point.y) && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function roomOf(point: Point2D, rooms: readonly Room[]): Room | null {
  return rooms.find((room) => room.vertices.length >= 3 && pointInRing(point, room.vertices)) ?? null;
}

/**
 * The drain outlet of a unit that drains on a surface, as a drain port: a packaged unit's stub out of its face; an
 * upright air handler's nipple low on its side. Its fan draws through its coil: the trap's depth from its external
 * static. Null for any other unit.
 */
export function surfaceDrainPort(element: HvacElement): IndoorDrainPort | null {
  const c = centreOf(element);
  const toWorld = (local: Point2D) => {
    const turned = rotate(local, element.rotation ?? 0);
    return { x: c.x + turned.x, y: c.y + turned.y };
  };
  const capacityKw = finite(element.properties.capacityKw) ? element.properties.capacityKw : 0;
  const base = {
    unitId: element.id, unitType: element.type, label: element.label || element.modelLabel || element.id,
    hasDrainPump: false, pumpMaxLiftMm: 0, negativePressure: true, capacityKw,
    boundsMm: footprint(element), bodyBottomZ: element.elevation, bodyTopZ: element.elevation + element.height, synthesized: false, hoseInModel: false,
  };
  if (element.type === 'packaged-ac') {
    const model = packagedUnitModel(element);
    const normal = packagedFaceNormal(model.drain.face);
    if (!normal) return null;
    const spec = packagedSpecificationFor(element);
    const fan = spec ? availableStaticPa(spec, spec.airflow.nominalLs) : null;
    const tip = toWorld({ x: model.drain.centre.x + normal.x * PACKAGED_STUB_MM, y: model.drain.centre.y + normal.y * PACKAGED_STUB_MM });
    return {
      ...base, point: tip, direction: rotate(normal, element.rotation ?? 0), z: element.elevation + model.drain.centre.z,
      outletOuterDiameterMm: model.drain.diameterMm, externalStaticPressurePa: fan?.maxPa ?? (finite(element.properties.maxEspPa) ? element.properties.maxEspPa : 250),
    };
  }
  if (element.type === 'air-handler' && airHandlerArrangement(element) === 'vertical') {
    const model = airHandlerModel(element);
    const n = { x: Math.sign(model.drain.normal.x), y: Math.sign(model.drain.normal.y) };
    const tip = toWorld({ x: model.drain.centre.x + n.x * AIR_HANDLER_STUB_MM, y: model.drain.centre.y + n.y * AIR_HANDLER_STUB_MM });
    return {
      ...base, point: tip, direction: rotate(n, element.rotation ?? 0), z: element.elevation + model.drain.centre.z,
      outletOuterDiameterMm: model.drain.diameterMm, externalStaticPressurePa: model.maxEspPa ?? 400,
    };
  }
  return null;
}

/** The units that drain on a surface, where each stands. */
export function surfaceDrainSources(scene: readonly HvacElement[]): SurfaceDrainSource[] {
  const out: SurfaceDrainSource[] = [];
  for (const unit of scene) {
    const port = surfaceDrainPort(unit);
    if (!port) continue;
    if (unit.type === 'packaged-ac') {
      const stand: SurfaceStand = unit.properties.packagedStand === 'ground' ? 'ground' : 'roof';
      out.push({ unit, stand, surfaceZ: packagedBaseTopMm(unit), port });
    } else {
      out.push({ unit, stand: 'floor', surfaceZ: airHandlerFloorMm(unit), port });
    }
  }
  return out.sort((a, b) => a.unit.id.localeCompare(b.unit.id));
}

/** The outlets a unit may drain to where it stands: a roof drain on its roof, a gully outside, one in its room. */
function outletsFor(source: SurfaceDrainSource, gullies: readonly HvacElement[], rooms: readonly Room[], roof: readonly Point2D[] | null): HvacElement[] {
  const unitRoom = roomOf(centreOf(source.unit), rooms);
  return gullies.filter((gully) => {
    const spec = readCondensateGullySpec(gully);
    const at = centreOf(gully);
    if (source.stand === 'roof') {
      return spec.terminationKind === 'roof-drain' && Math.abs(spec.inletElevationMm - source.surfaceZ) <= 300 && (!roof || pointInRing(at, roof));
    }
    if (spec.terminationKind !== 'floor-gully' || Math.abs(spec.inletElevationMm - source.surfaceZ) > 300) return false;
    const room = roomOf(at, rooms);
    return source.stand === 'ground' ? room === null : (unitRoom ? room?.id === unitRoom.id : true);
  });
}

/** A proposed outlet's element (a gully or a roof drain), marked as proposed by Auto route. */
function proposedOutlet(id: string, kind: CondensateTerminationKind, at: Point2D, surfaceZ: number, label: string, forUnit: string): HvacElement {
  const size = kind === 'roof-drain' ? 300 : 200;
  return {
    id, type: CONDENSATE_GULLY_TYPE, category: 'accessory', subtype: kind,
    modelLabel: kind === 'roof-drain' ? 'Roof drain + dome strainer' : 'Gully + tundish',
    position: { x: at.x - size / 2, y: at.y - size / 2 }, rotation: 0, width: size, depth: size, height: kind === 'roof-drain' ? ROOF_DRAIN_STRAINER_MM : 60,
    elevation: surfaceZ, mountType: 'floor', label, supplyZoneRatio: 0.5,
    properties: {
      // (A unit on a surface drains an air gap above the outlet's grate or strainer: its own trap is at the unit, and a
      // tundish would stand higher than its trap's outlet.)
      terminationKind: kind, inletElevationMm: surfaceZ + (kind === 'roof-drain' ? 0 : 50), airBreakMm: 25,
      terminalTrap: 'none', proposedBy: 'auto-route', proposedFor: forUnit,
    },
  } as HvacElement;
}

/** The point on a ring's edges nearest `point`, and the inward normal there. */
function nearestEdge(point: Point2D, ring: readonly Point2D[]): { at: Point2D; inward: Point2D } | null {
  let best: { at: Point2D; inward: Point2D; distance: number } | null = null;
  const centroid = ring.reduce((acc, p) => ({ x: acc.x + p.x / ring.length, y: acc.y + p.y / ring.length }), { x: 0, y: 0 });
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const ab = { x: b.x - a.x, y: b.y - a.y };
    const length2 = ab.x * ab.x + ab.y * ab.y;
    if (length2 < 1) continue;
    const t = Math.max(0, Math.min(1, ((point.x - a.x) * ab.x + (point.y - a.y) * ab.y) / length2));
    const at = { x: a.x + ab.x * t, y: a.y + ab.y * t };
    const distance = Math.hypot(point.x - at.x, point.y - at.y);
    if (best && distance >= best.distance) continue;
    const length = Math.sqrt(length2);
    let inward = { x: -ab.y / length, y: ab.x / length };
    if ((centroid.x - at.x) * inward.x + (centroid.y - at.y) * inward.y < 0) inward = { x: -inward.x, y: -inward.y };
    best = { at, inward, distance };
  }
  return best ? { at: best.at, inward: best.inward } : null;
}

/** Where to propose an outlet for a unit: at its roof's nearest edge, else beside its drain side; clear of units. */
function proposalPoint(source: SurfaceDrainSource, roof: readonly Point2D[] | null, blocked: readonly OrthogonalRouteObstacle[]): Point2D | null {
  const port = source.port;
  const clear = (at: Point2D) => !blocked.some((box) => at.x > box.minX - UNIT_CLEAR_MM && at.x < box.maxX + UNIT_CLEAR_MM && at.y > box.minY - UNIT_CLEAR_MM && at.y < box.maxY + UNIT_CLEAR_MM)
    && (!roof || pointInRing(at, roof));
  const candidates: Point2D[] = [];
  if (source.stand === 'roof' && roof) {
    const edge = nearestEdge(port.point, roof);
    if (edge) {
      const base = { x: edge.at.x + edge.inward.x * PROPOSED_EDGE_INSET_MM, y: edge.at.y + edge.inward.y * PROPOSED_EDGE_INSET_MM };
      const along = { x: -edge.inward.y, y: edge.inward.x };
      for (const shift of [0, 600, -600, 1200, -1200, 2400, -2400]) candidates.push({ x: base.x + along.x * shift, y: base.y + along.y * shift });
    }
  }
  for (const reach of [PROPOSED_BESIDE_MM, PROPOSED_BESIDE_MM * 2]) {
    candidates.push({ x: port.point.x + port.direction.x * reach, y: port.point.y + port.direction.y * reach });
  }
  return candidates.find(clear) ?? null;
}

const CARDINALS: Point2D[] = [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }];

/** The shortest clear plan route from the trap to an outlet (arriving from whichever side is shortest). */
function routeTo(start: Point2D, direction: Point2D, end: Point2D, obstacles: readonly OrthogonalRouteObstacle[], roof: readonly Point2D[] | null): Point2D[] | null {
  let best: { points: Point2D[]; length: number } | null = null;
  for (const endDirection of CARDINALS) {
    const route = findObstacleAwareOrthogonalRoute({
      start, end, startDirection: direction, endDirection, startStraightMm: 100, endStraightMm: 0, bendRadiusMm: 0,
      obstacles, clearanceMm: 50, bendPenaltyMm: 600, maxCandidateChecks: 16,
      ...(roof ? { acceptRoute: (points: readonly Point2D[]) => points.every((point) => pointInRing(point, roof)) } : {}),
    });
    if (!route) continue;
    const length = route.points.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.x - route.points[index]!.x, point.y - route.points[index]!.y), 0);
    if (!best || length < best.length) best = { points: route.points.map((point) => ({ ...point })), length };
  }
  return best?.points ?? null;
}

/** The drain's network from its unit to its outlet: the stub, the trap, down to the surface, along it, the drop. */
function surfaceNetwork(source: SurfaceDrainSource, sink: CondensateSink, route: readonly Point2D[], settings: CondensateDesignSettings): { network: SolvedCondensateNetwork; result: CondensateUnitResult } {
  const port = source.port;
  const lengths = route.slice(1).map((point, index) => Math.hypot(point.x - route[index]!.x, point.y - route[index]!.y));
  const runLength = lengths.reduce((sum, length) => sum + length, 0);
  // (Over its outlet the run turns down: an elbow and a short leg, ending the air break above it.)
  const endZ = sink.terminalZ + sink.minimumDropMm + DOWNTURN_MM;
  // The preferred fall where the trap's outlet stands high enough for it, else the least allowed.
  const trapOutletZ = port.z - Math.ceil((port.externalStaticPressurePa ?? 100) * 0.102 + settings.trapSealMarginMm) / 2;
  const slope = endZ + (runLength * settings.preferredSlopePercent) / 100 <= trapOutletZ ? settings.preferredSlopePercent : settings.minSlopePercent;
  const size = selectCondensatePipeSize({
    upstreamCapacityKw: port.capacityKw, largestOutletOuterDiameterMm: port.outletOuterDiameterMm, upstreamUnitCount: 1, slopePercent: slope,
  }, settings).size;
  const radius = size.outerDiameterMm / 2;
  // The run's start: as low as its stands allow and still falls to the outlet; never above the trap's outlet.
  const lowest = source.stand === 'floor' ? source.surfaceZ + radius + 20 : source.surfaceZ + STAND_RUN_MM;
  const startZ = Math.max(lowest, endZ + (runLength * slope) / 100);
  const label = source.unit.label || source.unit.id;
  const base: CondensateUnitResult = { unitId: source.unit.id, label, gullyId: sink.gullyId, status: 'gravity', lengthMm: runLength, fallUsedMm: (runLength * slope) / 100, headMarginMm: trapOutletZ - startZ, liftMm: 0 };
  const nodes = new Map<string, NetNode>();
  const node = (id: string, kind: NetNode['kind'], point: Point2D, z: number, down: string | null, edge: NetNode['edge']) => {
    nodes.set(id, { id, kind, point: { ...point }, z, down, edge, unitId: kind === 'port' ? source.unit.id : undefined, slackMm: 0 });
  };
  // port → stub (the trap, the stub falling into it) → down to the run → its corners → over the outlet → the outlet.
  const stubAt = route[0]!;
  const stubFallMm = (Math.hypot(stubAt.x - port.point.x, stubAt.y - port.point.y) * slope) / 100;
  node('p', 'port', port.point, port.z, 's', 'stub');
  node('s', 'stub', stubAt, port.z - stubFallMm, 'v0', 'run');
  let z = startZ;
  route.forEach((point, index) => {
    if (index > 0) z -= (lengths[index - 1]! * slope) / 100;
    const id = `v${index}`;
    const last = index === route.length - 1;
    node(id, last ? 'drop-top' : 'vertex', point, z, last ? 'r' : `v${index + 1}`, last ? 'drop' : 'run');
  });
  node('r', 'root', sink.point, sink.terminalZ, null, 'none');
  const unitIds = [source.unit.id];
  const upstreamUnits = new Map([...nodes.keys()].map((id) => [id, unitIds]));
  const sizes = new Map([...nodes.keys()].map((id) => [id, size]));
  const slopes = new Map([...nodes.keys()].map((id) => [id, slope]));
  const unit: SolvedUnit = {
    source: port, portId: 'p', stubId: 's', liftTopId: 's', pumped: false, liftMm: 0,
    trap: port.negativePressure && settings.trapNegativePressureUnits, routeLengthMm: runLength,
  };
  if (startZ > trapOutletZ + 0.5) {
    return {
      network: { networkId: `${SURFACE_DRAIN_NETWORK_PREFIX}${source.unit.id}`, sink, exposed: true, nodes, rootId: 'r', dropTopId: `v${route.length - 1}`, units: [unit], slopes, sizes, upstreamUnits, mainSlopePercent: slope, wallCrossings: [], crossings: [], feasible: false },
      result: { ...base, status: 'infeasible', shortfallMm: Math.round(startZ - trapOutletZ),
        reason: `Not enough fall: its drain needs ${Math.round(startZ - trapOutletZ)} mm more between its trap and ${sink.label}. Move the outlet closer, or raise the unit.` },
    };
  }
  return {
    network: { networkId: `${SURFACE_DRAIN_NETWORK_PREFIX}${source.unit.id}`, sink, exposed: true, nodes, rootId: 'r', dropTopId: `v${route.length - 1}`, units: [unit], slopes, sizes, upstreamUnits, mainSlopePercent: slope, wallCrossings: [], crossings: [], feasible: true },
    result: base,
  };
}

/** Plans every surface drain in scope: each unit to its nearest outlet (or a proposed one), routed clear of the units. */
export function planSurfaceDrains(scene: readonly HvacElement[], options: SurfaceDrainOptions): SurfaceDrainPlan {
  const { settings } = options;
  const rooms = options.rooms ?? [];
  const scope = options.unitIds ? new Set(options.unitIds) : null;
  const sources = surfaceDrainSources(scene).filter((source) => !scope || scope.has(source.unit.id));
  const plan: SurfaceDrainPlan = { sources: sources.map((source) => source.port), networks: [], perUnit: [], proposed: [], replaceableIds: [], issues: [] };
  if (!sources.length) return plan;
  let counter = 0;
  const idFactory = options.idFactory ?? ((prefix: string) => `${prefix}-surface-${(counter += 1).toString(36)}`);
  const ids = new Set(sources.map((source) => source.unit.id));
  // Their earlier surface drains are replaced.
  for (const element of scene) {
    const owner = element.properties?.condensateNetwork as { networkId?: unknown; unitIds?: unknown } | undefined;
    if (owner && typeof owner.networkId === 'string' && isSurfaceDrainNetworkId(owner.networkId) && Array.isArray(owner.unitIds) && owner.unitIds.some((id) => ids.has(id as string))) {
      plan.replaceableIds.push(element.id);
    }
  }
  const gullies = scene.filter(isCondensateGully);
  // Units, the parts of their supports on the surface, and any equipment there: the drains go round them (each drain
  // round what stands where it runs: not the terminals in a ceiling under its roof).
  const equipment = scene.filter((element) => !isCondensateGully(element) && element.type !== 'condensate-pipe' && element.type !== 'duct'
    && element.type !== 'refrigerant-pipe' && element.type !== 'refrigerant-pipe-pair' && element.width > 0 && element.depth > 0);
  const blockedFor = (source: SurfaceDrainSource) => equipment
    .filter((element) => element.id === source.unit.id || standsWhereDrainRuns(element, source))
    .flatMap((element) => [{ id: element.id, ...footprint(element) }, ...supportPartBoxes(element)]);
  const proposals: HvacElement[] = [];
  let roofDrains = gullies.filter((gully) => readCondensateGullySpec(gully).terminationKind === 'roof-drain').length;
  let yardGullies = gullies.filter((gully) => readCondensateGullySpec(gully).terminationKind === 'floor-gully').length;
  for (const source of sources) {
    const roof = source.stand === 'roof' ? options.roofOutlines?.find((ring) => ring.length >= 3 && pointInRing(centreOf(source.unit), ring)) ?? null : null;
    const own = blockedFor(source).filter((box) => box.id !== source.unit.id && box.id !== `${source.unit.id}:support`);
    // Its own casing and support stay clear too (its drain never runs under it, nor through a plinth): the drop past
    // its trap comes down clear of them.
    const obstacles = [...own, { id: source.unit.id, ...footprint(source.unit) }, ...supportPartBoxes(source.unit)];
    let reach = TRAP_RUN_MM;
    const startAt = (mm: number) => ({ x: source.port.point.x + source.port.direction.x * mm, y: source.port.point.y + source.port.direction.y * mm });
    while (reach < TRAP_RUN_MM + 800 && obstacles.some((box) => inBox(startAt(reach), box, 60))) reach += 50;
    const start = startAt(reach);
    const candidates = [...outletsFor(source, [...gullies, ...proposals], rooms, roof)]
      .map((gully) => ({ gully, distance: Math.hypot(centreOf(gully).x - start.x, centreOf(gully).y - start.y) }))
      .filter((candidate) => candidate.distance <= MAX_REACH_MM)
      .sort((a, b) => a.distance - b.distance);
    let chosen: { gully: HvacElement; route: Point2D[] } | null = null;
    for (const { gully } of candidates.slice(0, 4)) {
      const route = routeTo(start, source.port.direction, centreOf(gully), obstacles, roof);
      if (route) { chosen = { gully, route }; break; }
    }
    if (!chosen) {
      const at = proposalPoint(source, roof, own.concat([{ id: source.unit.id, ...footprint(source.unit, 300) }]));
      if (at) {
        const kind: CondensateTerminationKind = source.stand === 'roof' ? 'roof-drain' : 'floor-gully';
        const label = kind === 'roof-drain' ? `RD-${(roofDrains += 1)}` : `G-${(yardGullies += 1)}`;
        const gully = proposedOutlet(idFactory('gully'), kind, at, source.surfaceZ, label, source.unit.id);
        const route = routeTo(start, source.port.direction, at, obstacles, roof);
        if (route) {
          proposals.push(gully);
          chosen = { gully, route };
          plan.issues.push(`${source.port.label}: no ${kind === 'roof-drain' ? 'roof drain on its roof' : source.stand === 'ground' ? 'gully outside near it' : 'floor gully in its room'}; ${label} is proposed ${kind === 'roof-drain' && roof ? 'at the roof\'s edge nearest it' : 'beside it'}: keep it, move it, or place your own.`);
        }
      }
    }
    if (!chosen) {
      plan.perUnit.push({ unitId: source.unit.id, label: source.port.label, gullyId: null, status: 'infeasible', lengthMm: 0, fallUsedMm: 0, headMarginMm: 0, liftMm: 0,
        reason: 'No outlet can be reached clear of the units round it: place a roof drain or gully near it.' });
      continue;
    }
    const sink = buildCondensateSink(chosen.gully, settings, []);
    const route = [start, ...chosen.route.slice(1)];
    const made = surfaceNetwork(source, sink, route, settings);
    plan.perUnit.push(made.result);
    if (made.network.feasible) plan.networks.push(made.network);
  }
  plan.proposed = proposals;
  return plan;
}


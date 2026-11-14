/**
 * Condensate network planner — "route in plan, solve in Z, repair, size, fit".
 *
 * 1. Environment: drain sources, terminations, ceiling-void envelope, plan
 *    obstacles, walls, refrigerant centrelines.
 * 2. Assignment: every unit is routed to its K nearest terminations; each gets
 *    the cheapest one it can DRAIN to (gravity preferred over pump lift),
 *    respecting termination capacity limits (greedy by regret).
 * 3. Tree growth per termination (a gravity arborescence): units farthest-first
 *    so the critical unit forms the trunk; each next unit runs a multi-target
 *    search to the termination or any admissible station on the tree, and a
 *    target is accepted only if the branch can still fall to it. Several trunk
 *    orders are tried and the cheapest complete tree kept.
 * 4. Sizing by connected capacity (never smaller than an outlet, never
 *    decreasing downstream), then the exact Z solve (condensateProfileSolver):
 *    steepest uniform fall in [min, preferred], minimal pump lifts, steeper
 *    branches where they have spare head without lowering the main.
 * 5. Refrigerant coordination with gravity priority: each crossing window is
 *    held below the refrigerant run, else above it, else a refrigerant hop is
 *    proposed (the drain keeps its fall).
 *
 * Pure and deterministic (injectable id factory); safe to run in a worker.
 */
import type { HvacElement, Point2D } from '../../../../types';
import { beginWork, declareWork, endWork, skipWork, tickWork, workHeard } from '../autoRouteWork';
import { segmentBoxDistance } from '../duct/ductVolumes';
import { getActivePipeRoutingSettings, resolvePipeRoutingSettings, setActivePipeRoutingSettings, type PipeRoutingSettings } from '../pipeRoutingSettings';

import {
  UNIT_CONNECTION_ZONE_MM,
  buildCondensateEnvironment,
  type CondensateEnvelope,
  type CondensateEnvironment,
  type CondensateEnvironmentOptions,
  type CondensateSink,
  type ServiceSegment,
} from './condensateEnvironment';
import { add, closestOnSegment, distance, dot, normalize, pointToSegmentDistance, scale, segmentIntersection, segmentSegmentDistance, simplifyPolylineWithin, sub } from './condensateGeometry';
import { getCondensatePipeSystem, selectCondensatePipeSize, type CondensatePipeSize } from './condensatePipeCatalog';
import type { IndoorDrainPort } from './condensatePorts';
import { maxFeasibleSlope, solveProfile, type ProfileNode, type ProfileSolution } from './condensateProfileSolver';
import { condensateSegmentDistance, riserTopBelowPipe } from './condensateRiserClearance';
import { routeCondensateBranch, type RouteTarget, type RouterBox, type RouterServiceLine, type RouterTreeSegment } from './condensateRouter';
import type { CondensateDesignSettings } from './condensateSettings';
import { condensateSocketExitLength } from './condensateSocketClearance';
import { catalogPart, leastFittingSpacingMm, teePart } from './condensateStandardFittings';
import type { Point3 } from './condensateTypes';

// ---------------------------------------------------------------------------
// Public result shapes
// ---------------------------------------------------------------------------

export type CondensateUnitStatus = 'gravity' | 'pumped' | 'infeasible' | 'skipped';

export interface CondensateUnitResult {
  unitId: string;
  label: string;
  gullyId: string | null;
  status: CondensateUnitStatus;
  lengthMm: number;
  fallUsedMm: number;
  headMarginMm: number;
  liftMm: number;
  shortfallMm?: number;
  reason?: string;
  /** Short of fall by gravity, with no drain pump: a pump of the project's lift would carry it. */
  pumpWouldHelp?: boolean;
}

export interface CondensateCrossing {
  key: string;
  serviceElementId: string;
  /** All refrigerant lines inside this crossing window (a pair crosses as one). */
  serviceElementIds: string[];
  point: Point2D;
  relation: 'below' | 'above' | 'hop' | 'unresolved';
  condensateZ: number;
  serviceZMin: number;
  serviceZMax: number;
  requiredClearanceMm: number;
  networkId: string;
  /** Over a duct or air terminal, not a crossing of pipes. */
  overBody?: boolean;
}

export interface RefrigerantHopProposal {
  key: string;
  refrigerantElementId: string;
  point: Point2D;
  networkId: string;
  condensateZ: number;
  /** Refrigerant centreline must rise to at least this level over the drain. */
  requiredCentrelineZ: number;
  /** Plan half-span of the drain's clash window (for the hop's flat top). */
  halfWindowMm: number;
  withinSoffit: boolean;
}

export type NetNodeKind = 'port' | 'stub' | 'lift-top' | 'vertex' | 'junction' | 'branch-end' | 'crossing' | 'drop-top' | 'root';
export type NetEdgeKind = 'stub' | 'lift' | 'run' | 'join' | 'drop' | 'none';

export interface NetNode {
  id: string;
  kind: NetNodeKind;
  point: Point2D;
  down: string | null;
  edge: NetEdgeKind;
  unitId?: string;
  /** Solved centreline elevation. */
  z: number;
  slackMm: number;
  /** Extra bounds (crossing windows, the Mitsubishi −100 mm rule…). */
  upper?: number;
  lower?: number;
  upperReason?: string;
  lowerReason?: string;
  crossingKey?: string;
}

export interface SolvedUnit {
  source: IndoorDrainPort;
  portId: string;
  stubId: string;
  liftTopId: string;
  pumped: boolean;
  liftMm: number;
  trap: boolean;
  routeLengthMm: number;
}

export interface SolvedCondensateNetwork {
  networkId: string;
  sink: CondensateSink;
  exposed: boolean;
  nodes: Map<string, NetNode>;
  rootId: string;
  dropTopId: string;
  units: SolvedUnit[];
  /** Slope per node edge (percent) for sloped edges. */
  slopes: Map<string, number>;
  /** Selected pipe size per node edge. */
  sizes: Map<string, CondensatePipeSize>;
  upstreamUnits: Map<string, string[]>;
  mainSlopePercent: number;
  wallCrossings: Array<{ wallId: string; point: Point2D }>;
  crossings: CondensateCrossing[];
  feasible: boolean;
}

export interface CondensateNetworkPlan {
  environment: CondensateEnvironment;
  envelope: CondensateEnvelope;
  networks: SolvedCondensateNetwork[];
  perUnit: CondensateUnitResult[];
  hopProposals: RefrigerantHopProposal[];
  unresolvedPaths: Array<{ unitId: string; points: Point2D[]; shortfallMm: number | null }>;
  issues: string[];
}

export interface CondensatePlanOptions extends Omit<CondensateEnvironmentOptions, 'routingSettings'> {
  routingSettings?: Partial<PipeRoutingSettings>;
  idFactory?: (prefix: string) => string;
  onProgress?: (progress: { stage: string; completed: number; total: number }) => void;
  /** Re-solve one existing network along given plan routes (micro-editing) instead of routing it. */
  fixedNetwork?: CondensateFixedNetwork;
  /** A prebuilt environment for this scene and these options (an edit session reuses it per frame). */
  environment?: CondensateEnvironment;
}

/** One unit's drain path in a fixed-route re-solve. */
export interface CondensateFixedRoute {
  unitId: string;
  /** Plan route: drain outlet, riser foot / stub end, bends…, end (termination point or wye point). */
  points: Point2D[];
  /** The termination, or the point where it joins a route inserted before it. */
  target: 'sink' | { junction: Point2D };
  /** Route this unit again with the router (onto the others) instead of along `points`. */
  reroute?: boolean;
}

export interface CondensateFixedNetwork {
  networkId: string;
  gullyId: string;
  /** Insertion order: the trunk first, then each branch after the route it joins. */
  routes: CondensateFixedRoute[];
  /** Cap on a pumped unit's riser height above its outlet (mm). */
  liftLimitMm?: Record<string, number>;
  /** Minimum outer diameter per run, keyed by its upstream units ('a+b'). */
  sizeFloorsMm?: Record<string, number>;
  /** Hand-set level limits: every point of the run along `points` stays at or below `capZ`. */
  levelCaps?: Array<{ points: Point2D[]; capZ: number }>;
}

/** Key of a run by the units draining through it (size floors, id mapping). */
export function condensateRunKey(unitIds: readonly string[]): string {
  return [...unitIds].sort().join('+');
}

// ---------------------------------------------------------------------------
// Constants of the drainage installation (geometry, not rules)
// ---------------------------------------------------------------------------

const STUB_LENGTH_MM = 150;
const LEAD_IN_MM = 150;
const DEFAULT_NOMINAL = { nominalSize: '32', outerDiameterMm: 32, innerDiameterMm: 28.4 };
const PUMP_ASSIGNMENT_PENALTY_MM = 3000;
const INFEASIBLE_PENALTY = 1e9;
const LIFT_STEP_MM = 25;
/** Clear gap kept between two drains of one network where they do not join (insulation and hangers; practice). */
const DRAIN_GAP_MM = 25;
/** How far the plan router's simplified picture of another service may stray from its true path (mm). */
const SERVICE_PLAN_TOLERANCE_MM = 10;

function defaultIdFactory(): (prefix: string) => string {
  let counter = 0;
  const salt = Math.random().toString(36).slice(2, 8);
  return (prefix) => `${prefix}-${salt}${(counter++).toString(36)}`;
}

function radiusOf(size: { outerDiameterMm: number }, settings: CondensateDesignSettings): number {
  return size.outerDiameterMm / 2 + settings.insulationThicknessMm;
}

// ---------------------------------------------------------------------------
// Router inputs
// ---------------------------------------------------------------------------

interface RouterContext {
  obstaclesFor: (unitId: string | null, gullyId: string) => RouterBox[];
  services: RouterServiceLine[];
  walls: Array<{ id: string; a: Point2D; b: Point2D }>;
}

function buildRouterContext(environment: CondensateEnvironment, defaultRadius: number, overLowBodies: boolean): RouterContext {
  const { settings } = environment;
  const inflate = settings.equipmentClearanceMm + defaultRadius;
  const overGap = defaultRadius + DRAIN_GAP_MM;
  const casings = new Map(environment.solids.filter(solid => solid.mark === 'equipment casing').map(solid => [solid.elementId, solid]));
  const sourceBox = (raw: RouterBox): RouterBox => {
    const casing = casings.get(raw.id);
    if (!casing) return { ...raw, minX: raw.minX - 2, minY: raw.minY - 2, maxX: raw.maxX + 2, maxY: raw.maxY + 2 };
    const halfLength = casing.halfLength + defaultRadius + 0.5;
    const halfWidth = casing.halfWidth + defaultRadius + 0.5;
    const extentX = Math.abs(casing.axisT.x) * halfLength + Math.abs(casing.axisN.x) * halfWidth;
    const extentY = Math.abs(casing.axisT.y) * halfLength + Math.abs(casing.axisN.y) * halfWidth;
    return { id: raw.id, minX: casing.centre.x - extentX, maxX: casing.centre.x + extentX,
      minY: casing.centre.y - extentY, maxY: casing.centre.y + extentY,
      oriented: { centre: casing.centre, axis: casing.axisT, halfLength, halfWidth } };
  };
  const inflated = environment.obstacles.map((obstacle) => ({
    minZ: obstacle.minZ,
    maxZ: obstacle.maxZ,
    passAt: overLowBodies && obstacle.crossable ? obstacle.maxZ + overGap : null,
    // (A building's structure: a band in every pass, the drain under it wherever its level clears it.)
    band: obstacle.structure ? { zMin: obstacle.minZ, zMax: obstacle.maxZ, gapMm: overGap }
      : overLowBodies && obstacle.passableUnder
        ? { zMin: obstacle.minZ, zMax: obstacle.maxZ, gapMm: defaultRadius + settings.refrigerantClearanceMm } : null,
    raw: { id: obstacle.id, minX: obstacle.minX, minY: obstacle.minY, maxX: obstacle.maxX, maxY: obstacle.maxY },
    padded: {
      id: obstacle.id,
      minX: obstacle.minX - inflate,
      minY: obstacle.minY - inflate,
      maxX: obstacle.maxX + inflate,
      maxY: obstacle.maxY + inflate,
    },
  }));
  // The other services as the plan router sees them: each run's plan path within SERVICE_PLAN_TOLERANCE_MM (a bend's
  // many short chords become two or three), as wide as the run plus that tolerance. Risers (no plan length) and every
  // crossing's heights are taken from the exact segments (crossing windows), never from these lines.
  const services: RouterServiceLine[] = [];
  let chain: { elementId: string; service: string; radiusMm: number; points: Point2D[]; segments3d: Array<{ a: Point3; b: Point3 }>;
    hopStretches?: ReadonlyArray<{ a: Point2D; b: Point2D }>; connectedUnitIds: readonly string[] } | null = null;
  const outlets = new Map(environment.sources.map((source) => [source.unitId, source.point]));
  const ceilingLimit = getActivePipeRoutingSettings().ceilingLimitMm;
  const flush = () => {
    if (!chain) return;
    const points = simplifyPolylineWithin(chain.points, SERVICE_PLAN_TOLERANCE_MM);
    const ownPorts = chain.connectedUnitIds.map((unitId) => outlets.get(unitId)).filter((port): port is Point2D => port !== undefined);
    for (let index = 1; index < points.length; index += 1) {
      if (distance(points[index - 1]!, points[index]!) < 1) continue;
      services.push({
        id: `${chain.elementId}#${services.length}`, a: points[index - 1]!, b: points[index]!,
        halfWidthMm: chain.radiusMm + defaultRadius + settings.refrigerantClearanceMm + SERVICE_PLAN_TOLERANCE_MM,
        segments3d: chain.segments3d,
        ...(ownPorts.length && chain.service !== 'drain' ? { ownZone: { ports: ownPorts, radiusMm: UNIT_CONNECTION_ZONE_MM } } : {}),
        // Up to the soffit, by two of its bends at least; only where its elbows clear its port stubs and corners.
        ...(chain.service !== 'drain' ? { hop: { topMm: ceilingLimit - chain.radiusMm, minRiseMm: 4 * chain.radiusMm,
          ...(chain.hopStretches ? { stretches: chain.hopStretches, windowMm: chain.radiusMm + defaultRadius + settings.refrigerantClearanceMm } : {}) } } : {}),
      });
    }
    chain = null;
  };
  for (const segment of environment.services) {
    const a = { x: segment.a.x, y: segment.a.y };
    const b = { x: segment.b.x, y: segment.b.y };
    const last = chain?.points.at(-1);
    if (!chain || chain.elementId !== segment.elementId || !last || distance(last, a) > 0.5) {
      flush();
      chain = { elementId: segment.elementId, service: segment.service, radiusMm: segment.radiusMm, points: [a], segments3d: [],
        connectedUnitIds: segment.connectedUnitIds, ...(segment.hopStretches ? { hopStretches: segment.hopStretches } : {}) };
    }
    chain.segments3d.push({ a: segment.a, b: segment.b });
    chain.radiusMm = Math.max(chain.radiusMm, segment.radiusMm);
    if (distance(chain.points.at(-1)!, b) >= 0.5) chain.points.push(b);
  }
  flush();
  return {
    obstaclesFor: (unitId, gullyId) => {
      const source = environment.sources.find((candidate) => candidate.unitId === unitId);
      const voidFloor = environment.envelope.voidFloorMm + defaultRadius;
      const exposed = source !== undefined && runsExposed(source, voidFloor);
      const lower = exposed ? getActivePipeRoutingSettings().floorLimitMm + defaultRadius : voidFloor;
      const pumpLift = source?.hasDrainPump && !exposed && settings.pumpPolicy !== 'never' ? source.pumpMaxLiftMm : 0;
      const upper = source ? Math.min(environment.envelope.voidTopMm - defaultRadius, source.z + pumpLift) : environment.envelope.voidTopMm;
      return inflated
        .filter(({ raw, minZ, maxZ }) => raw.id !== gullyId && (raw.id === unitId || maxZ + inflate > lower && minZ - inflate < upper))
        .map(({ raw, padded, passAt, band }) => (raw.id === unitId ? sourceBox(raw) : band ? { ...padded, clearBand: band }
          : passAt !== null && passAt <= upper ? { ...padded, passOverAtZ: passAt } : padded));
    },
    services,
    walls: environment.walls.map((wall) => ({ id: wall.id, a: wall.a, b: wall.b })),
  };
}

// ---------------------------------------------------------------------------
// Network construction
// ---------------------------------------------------------------------------

interface UnitPlan {
  source: IndoorDrainPort;
  exposed: boolean;
  pumped: boolean;
  headTopZ: number;
  stubEnd: Point2D;
  stubLength: number;
  failureReason?: string;
}

interface CandidateRoute {
  sink: CondensateSink;
  points: Point2D[];
  lengthMm: number;
  cost: number;
  feasibleGravity: boolean;
  feasiblePumped: boolean;
  shortfallMm: number;
}

class NetBuilder {
  nodes = new Map<string, NetNode>();
  rootId: string;
  dropTopId: string;
  units: Array<{ plan: UnitPlan; portId: string; stubId: string; liftTopId: string; routeLengthMm: number; routeCost: number }> = [];
  wallCrossings: Array<{ wallId: string; point: Point2D }> = [];
  totalCost = 0;
  private counter = 0;

  constructor(readonly networkId: string, readonly sink: CondensateSink) {
    this.rootId = this.add({ kind: 'root', point: sink.point, down: null, edge: 'none' });
    this.dropTopId = this.add({ kind: 'drop-top', point: sink.point, down: this.rootId, edge: 'drop' });
  }

  clone(): NetBuilder {
    const copy = new NetBuilder(this.networkId, this.sink);
    copy.nodes = new Map([...this.nodes].map(([id, node]) => [id, { ...node, point: { ...node.point } }]));
    copy.rootId = this.rootId;
    copy.dropTopId = this.dropTopId;
    copy.units = this.units.map((unit) => ({ ...unit }));
    copy.wallCrossings = [...this.wallCrossings];
    copy.totalCost = this.totalCost;
    copy.counter = this.counter;
    return copy;
  }

  add(node: Omit<NetNode, 'id' | 'z' | 'slackMm'>): string {
    const id = `${this.networkId}:n${this.counter++}`;
    this.nodes.set(id, { ...node, id, z: 0, slackMm: 0 });
    return id;
  }

  upstreamOf(id: string): string[] {
    return [...this.nodes.values()].filter((node) => node.down === id).map((node) => node.id);
  }

  /** Splits the run from `upId` to its downstream node at `point`; returns the new node id. */
  split(upId: string, point: Point2D, kind: NetNodeKind): string {
    const up = this.nodes.get(upId)!;
    const id = this.add({ kind, point: { ...point }, down: up.down, edge: 'run' });
    up.down = id;
    return id;
  }

  /** Horizontal run edges available as attach targets. */
  treeSegments(settings: CondensateDesignSettings): RouterTreeSegment[] {
    const segments: RouterTreeSegment[] = [];
    for (const node of this.nodes.values()) {
      if (node.edge !== 'run' || !node.down) continue;
      const down = this.nodes.get(node.down)!;
      const length = distance(node.point, down.point);
      if (length < 2 * settings.junctionSpacingMm) continue;
      segments.push({
        edgeId: node.id,
        a: node.point,
        b: down.point,
        minStation: settings.junctionSpacingMm,
        maxStation: length - settings.junctionSpacingMm,
      });
    }
    // The termination point itself is also an attach target (handled as the sink).
    return segments.sort((a, b) => a.edgeId.localeCompare(b.edgeId));
  }

  /**
   * Every piece of pipe laid so far, in plan (a riser is a point): stubs,
   * risers, runs and joins, but not the drop into the termination, where
   * branches arrive. `except`: edges to leave out. `nearTermination`: also
   * the pieces that end at the termination.
   */
  pieces(except: ReadonlySet<string> = new Set(), nearTermination = false): Array<{ id: string; a: Point2D; b: Point2D }> {
    const out: Array<{ id: string; a: Point2D; b: Point2D }> = [];
    for (const node of this.nodes.values()) {
      if (!node.down || except.has(node.id) || node.edge === 'drop' || node.edge === 'none') continue;
      const down = this.nodes.get(node.down)!;
      if (!nearTermination && (down.id === this.dropTopId || down.id === this.rootId)) continue;
      out.push({ id: node.id, a: node.point, b: down.point });
    }
    return out;
  }

  hasInflow(): boolean {
    return this.upstreamOf(this.dropTopId).length > 0;
  }
}

/**
 * Riser foot positions tried beside a pumped unit, as (along the outlet,
 * across it) in mm, ordered by how far they sit from the usual foot 150 mm
 * straight out. The flexible drain hose reaches any of them; a foot tight
 * against the unit face or beside the unit's own refrigerant stubs is often the
 * only one that climbs clear of them.
 */
const RISER_FOOT_ALONG_MM = [150, 100, 60, 220, 280] as const;
/** The nearest a pumped unit's riser foot stands out from its outlet (mm): a foot tight against the unit face. */
export const LEAST_RISER_FOOT_ALONG_MM = Math.min(...RISER_FOOT_ALONG_MM);
const RISER_FOOT_OFFSETS: ReadonlyArray<readonly [number, number]> = (() => {
  const offsets: Array<[number, number]> = [];
  for (const along of RISER_FOOT_ALONG_MM) {
    for (const across of [0, 25, -25, 60, -60, 110, -110, 160, -160, 220, -220, 260, -260]) offsets.push([along, across]);
  }
  return offsets.sort((a, b) => Math.hypot(a[0] - 150, a[1]) - Math.hypot(b[0] - 150, b[1])
    || Math.abs(a[1]) - Math.abs(b[1]) || b[1] - a[1]);
})();

/**
 * Highest centreline level a plumb riser at `foot` can reach from `baseZ`
 * before it comes within clearance of a service pipe (the unit's OWN
 * refrigerant included: a riser climbs straight through their level) or
 * null when the riser foot itself is already too close. With `source`, within
 * the manufacturer's connection zone round its drain outlet the unit's own
 * refrigerant stubs need only their physical outer radii, as its departure
 * hose and the final validator take them (a cassette's pair can leave right
 * beside its drain socket).
 */
function clearRiserTop(
  foot: Point2D,
  baseZ: number,
  topZ: number,
  radius: number,
  environment: CondensateEnvironment,
  source?: IndoorDrainPort,
): number | null {
  let top = topZ;
  const start = { ...foot, z: baseZ };
  // Exact capsule-to-solid clearance, including terminal plenums and curved
  // duct fabrication pieces. A riser must stop before the first body it meets.
  for (const solid of environment.solids) {
    if (segmentBoxDistance(start, { ...foot, z: top }, solid).distance >= radius) continue;
    if (segmentBoxDistance(start, start, solid).distance < radius) return null;
    let clear = baseZ;
    let blocked = top;
    for (let iteration = 0; iteration < 35; iteration += 1) {
      const mid = (clear + blocked) / 2;
      if (segmentBoxDistance(start, { ...foot, z: mid }, solid).distance < radius) blocked = mid;
      else clear = mid;
    }
    top = Math.min(top, clear);
  }
  // A branch kit over the foot: the riser stops under it (a drain passes under a kit, never through it).
  const kitGap = radius + environment.settings.refrigerantClearanceMm;
  for (const kit of environment.obstacles) {
    if (!kit.passableUnder || kit.maxZ + kitGap <= baseZ) continue;
    if (foot.x <= kit.minX - kitGap || foot.x >= kit.maxX + kitGap || foot.y <= kit.minY - kitGap || foot.y >= kit.maxY + kitGap) continue;
    if (kit.minZ - kitGap < baseZ) return null;
    top = Math.min(top, kit.minZ - kitGap);
  }
  const ownZone = source !== undefined && distance(foot, source.point) <= UNIT_CONNECTION_ZONE_MM;
  for (const service of environment.services) {
    const own = ownZone && service.service !== 'drain' && service.connectedUnitIds.includes(source!.unitId);
    const required = service.radiusMm + radius + (own ? 0 : environment.settings.refrigerantClearanceMm);
    if (pointToSegmentDistance(foot, service.a, service.b) >= required) continue;
    const allowed = riserTopBelowPipe(foot, baseZ, top, service.a, service.b, required);
    if (allowed === null) return null;
    top = Math.min(top, allowed);
  }
  return top;
}

function insideObstacle(point: Point2D, z: number, environment: CondensateEnvironment, margin: number): boolean {
  const centre = { ...point, z };
  return environment.solids.some((solid) => segmentBoxDistance(centre, centre, solid).distance < margin);
}

/** Check the actual outlet-to-foot connection as well as the vertical riser.
 * A clear foot alone does not prove that its connecting hose misses a casing.
 * Only the source's live socket receives the same bounded allowance as the
 * final scene validator. Other equipment and services remain solid. */
function departureIsClear(source: IndoorDrainPort, foot: Point2D, environment: CondensateEnvironment, radius: number): boolean {
  const start = { ...source.point, z: source.z };
  const length = distance(source.point, foot);
  const falls = [0, length * environment.settings.preferredSlopePercent / 100];
  for (const fall of falls) {
    const end = { ...foot, z: source.z - fall };
    const arcLength = Math.hypot(length, fall);
    for (const solid of environment.solids) {
      const allowance = condensateSocketExitLength(source, solid, radius, [start, end]);
      const fraction = arcLength > 0 ? Math.min(1, allowance / arcLength) : 0;
      const trimmed = { x: start.x + (end.x - start.x) * fraction,
        y: start.y + (end.y - start.y) * fraction, z: start.z + (end.z - start.z) * fraction };
      if (segmentBoxDistance(trimmed, end, solid).distance < radius - 1e-6) return false;
    }
    for (const service of environment.services) {
      // Manufacturer sockets can be closer than the general service gap. Their
      // short connecting hoses still need their full physical outer radii.
      const gap = service.connectedUnitIds.includes(source.unitId) ? 0 : environment.settings.refrigerantClearanceMm;
      if (condensateSegmentDistance(start, end, service.a, service.b) < radius + service.radiusMm + gap - 1e-6) return false;
    }
  }
  return true;
}

/**
 * A unit's riser foot as Auto route seats it (the nearest one its connection reaches clear, its riser climbing clear of
 * what is above), for a drain drawn from its outlet by hand; null when none is clear. `editNetworkId`: the network the
 * drain will be part of (its runs are not in the way, and a hand-edited one does not hold the unit back).
 */
export function seatedRiserFoot(
  scene: HvacElement[],
  unitId: string,
  options: Pick<CondensatePlanOptions, 'settings' | 'routingSettings' | 'walls' | 'rooms' | 'editNetworkId'>,
): Point2D | null {
  const routing = resolvePipeRoutingSettings({ ...getActivePipeRoutingSettings(), ...(options.routingSettings ?? {}) });
  const previousRouting = getActivePipeRoutingSettings();
  // Refrigerant lane geometry reads the active routing singleton.
  setActivePipeRoutingSettings(routing);
  try {
    const environment = buildCondensateEnvironment(scene, { ...options, routingSettings: routing, unitIds: [unitId] });
    const source = environment.sources.find((candidate) => candidate.unitId === unitId);
    if (!source) return null;
    const plan = makeUnitPlan(source, environment, radiusOf(DEFAULT_NOMINAL, options.settings));
    return plan.failureReason ? null : { ...plan.stubEnd };
  } finally {
    setActivePipeRoutingSettings(previousRouting);
  }
}

/** Units hidden above the ceiling: their drains stay in the void (a pump lifts from an outlet below it). */
const CONCEALED_UNIT_TYPES: ReadonlySet<HvacElement['type']> = new Set<HvacElement['type']>(['ducted-ac', 'ceiling-cassette-ac']);

/**
 * A drain that runs exposed in the room, below the ceiling void: a wall,
 * split or suspended unit's whose outlet is below it. A concealed unit's
 * drain never does; with its outlet below the void, its pump lifts it into
 * the void, or (on gravity) it cannot drain until the unit is raised.
 */
function runsExposed(source: Pick<IndoorDrainPort, 'unitType' | 'z'>, voidLowerZ: number): boolean {
  return !CONCEALED_UNIT_TYPES.has(source.unitType) && source.z < voidLowerZ - 1;
}

/** A concealed gravity unit's outlet below the ceiling void: no fall to drain by gravity. */
function outletBelowVoid(source: Pick<IndoorDrainPort, 'unitType' | 'z'>, voidLowerZ: number): boolean {
  return CONCEALED_UNIT_TYPES.has(source.unitType) && source.z < voidLowerZ - 1;
}

/** A unit's riser foot / stub end when none is searched for: straight out of its outlet, on the router's 0.5 mm grid. */
export function gravityRiserFoot(source: Pick<IndoorDrainPort, 'point' | 'direction'>, settings: Pick<CondensateDesignSettings, 'liftMaxHorizontalMm'>): Point2D {
  const end = add(source.point, scale(source.direction, Math.min(STUB_LENGTH_MM, settings.liftMaxHorizontalMm)));
  return { x: Math.round(end.x * 2) / 2, y: Math.round(end.y * 2) / 2 };
}

/**
 * `blocked`: riser feet to pass over as well (the drains a network already
 * has there); none passing gives the plan a failure reason.
 */
function makeUnitPlan(source: IndoorDrainPort, environment: CondensateEnvironment, defaultRadius: number, searchRiserFoot = true,
  blocked?: (foot: Point2D) => boolean): UnitPlan {
  const { settings, envelope } = environment;
  const voidLower = envelope.voidFloorMm + defaultRadius;
  const voidUpper = envelope.voidTopMm - defaultRadius;
  const exposed = runsExposed(source, voidLower);
  const pumped = source.hasDrainPump && settings.pumpPolicy !== 'never' && source.pumpMaxLiftMm > 0 && !exposed;
  // Snapped to the router's 0.5 mm grid so the riser and the first run share one vertical.
  const footAt = (along: number, across: number): Point2D => {
    const side = { x: -source.direction.y, y: source.direction.x };
    const end = add(add(source.point, scale(source.direction, along)), scale(side, across));
    return { x: Math.round(end.x * 2) / 2, y: Math.round(end.y * 2) / 2 };
  };
  const gravityFoot = gravityRiserFoot(source, settings);
  // Site practice: the drain rises plumb beside the unit to its high point —
  // the pump head or the soffit, and below any service over the riser.
  const headLimit = Math.max(source.z, Math.min(source.z + source.pumpMaxLiftMm, voidUpper));
  if (!searchRiserFoot) {
    // The foot is given (a micro-edit): `withRiserFoot` checks that one position.
    return { source, exposed, pumped, headTopZ: headLimit, stubEnd: gravityFoot, stubLength: distance(source.point, gravityFoot) };
  }
  // `zone`: the unit's own refrigerant stubs need only their physical radii within its connection zone — tried only
  // where no foot keeps the full coordination gap from them (a pair leaving right beside the drain socket).
  const search = (zone: boolean) => {
    let best: { foot: Point2D; top: number } | null = null;
    for (const [along, across] of RISER_FOOT_OFFSETS) {
      if (Math.hypot(along, across) > settings.liftMaxHorizontalMm + 1e-6) continue;
      const foot = footAt(along, across);
      if (blocked?.(foot)) continue;
      if (!departureIsClear(source, foot, environment, defaultRadius)) continue;
      if (insideObstacle(foot, source.z, environment, defaultRadius)) continue;
      const top = pumped ? clearRiserTop(foot, source.z, headLimit, defaultRadius, environment, zone ? source : undefined) : source.z;
      if (top === null) continue;
      // Prefer the nearest foot unless another one climbs meaningfully higher.
      if (!best || top > best.top + 10) best = { foot, top };
      if (!pumped) break;
    }
    return best;
  };
  const best = search(false) ?? (pumped ? search(true) : null);
  const chosen = best ?? { foot: gravityFoot, top: source.z };
  return {
    source,
    exposed,
    pumped,
    headTopZ: Math.max(source.z, chosen.top),
    stubEnd: chosen.foot,
    stubLength: distance(source.point, chosen.foot),
    ...(!best ? { failureReason: 'no unobstructed connection from the drain outlet' } : {}),
  };
}

/** The unit plan with its riser foot / stub end where the user put it, and an optional lift cap. */
function withRiserFoot(
  plan: UnitPlan,
  foot: Point2D | undefined,
  liftLimitMm: number | undefined,
  environment: CondensateEnvironment,
  defaultRadius: number,
  force = false,
): UnitPlan {
  const { source } = plan;
  let next = plan;
  if (foot && (force || distance(foot, source.point) > 1)) {
    const snapped = { x: Math.round(foot.x * 2) / 2, y: Math.round(foot.y * 2) / 2 };
    const voidUpper = environment.envelope.voidTopMm - defaultRadius;
    const headLimit = Math.max(source.z, Math.min(source.z + source.pumpMaxLiftMm, voidUpper));
    const top = plan.pumped
      ? clearRiserTop(snapped, source.z, headLimit, defaultRadius, environment) ?? clearRiserTop(snapped, source.z, headLimit, defaultRadius, environment, source)
      : null;
    const clear = departureIsClear(source, snapped, environment, defaultRadius)
      && (!plan.pumped || top !== null);
    next = {
      ...plan,
      stubEnd: snapped,
      stubLength: distance(source.point, snapped),
      headTopZ: plan.pumped ? Math.max(source.z, top ?? source.z) : source.z,
      failureReason: clear ? undefined : 'no unobstructed connection from the drain outlet',
    };
  }
  if (next.pumped && liftLimitMm !== undefined && Number.isFinite(liftLimitMm)) {
    next = { ...next, headTopZ: Math.max(source.z, Math.min(next.headTopZ, source.z + Math.max(0, liftLimitMm))) };
  }
  return next;
}

function polylineLength(points: readonly Point2D[]): number {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) total += distance(points[index - 1]!, points[index]!);
  return total;
}

function wallCrossingsAlong(points: readonly Point2D[], walls: CondensateEnvironment['walls']): Array<{ wallId: string; point: Point2D }> {
  const crossings: Array<{ wallId: string; point: Point2D }> = [];
  for (let index = 1; index < points.length; index += 1) {
    for (const wall of walls) {
      const hit = segmentIntersection(points[index - 1]!, points[index]!, wall.a, wall.b);
      if (hit) crossings.push({ wallId: wall.id, point: hit.point });
    }
  }
  return crossings;
}

/** The run edge of a network that passes through `point` (where a branch joins it). */
function treeTargetAt(net: NetBuilder, point: Point2D): RouteTarget | null {
  let best: { edgeId: string; distance: number; station: number } | null = null;
  for (const node of net.nodes.values()) {
    if (node.edge !== 'run' || !node.down) continue;
    const down = net.nodes.get(node.down);
    if (!down) continue;
    const gap = pointToSegmentDistance(point, node.point, down.point);
    if (gap > 1 || (best && gap >= best.distance)) continue;
    best = { edgeId: node.id, distance: gap, station: distance(node.point, point) };
  }
  return best ? { kind: 'tree', edgeId: best.edgeId, point: { ...point }, station: best.station } : null;
}

function classLower(environment: CondensateEnvironment, exposed: boolean, radius: number, routing: PipeRoutingSettings): number {
  return exposed ? routing.floorLimitMm + radius : environment.envelope.voidFloorMm + radius;
}

function sinkLowerZ(sink: CondensateSink, lower: number): number {
  return Math.max(lower, sink.terminalZ + sink.minimumDropMm);
}

/**
 * How far a branch's level stands over its main's centre where it joins (mm). With wyes: the two radii and the socket
 * allowance. From standard fittings the branch drops plumb into a tee from the top: the bend at the top of its drop and
 * the tee's branch socket, centre to centre, with a pipe home in both (condensateStandardFittings.ts), if that is more.
 */
function joinDropMm(settings: CondensateDesignSettings, mainOd = DEFAULT_NOMINAL.outerDiameterMm, branchOd = DEFAULT_NOMINAL.outerDiameterMm): number {
  const wye = mainOd / 2 + branchOd / 2 + settings.joinSocketAllowanceMm;
  if (settings.fittingSet !== 'standard') return wye;
  const sizes = getCondensatePipeSystem(settings.pipeSystem).sizes;
  if (!sizes.length) return wye;
  const nominal = (od: number) => sizes.reduce((best, size) => (Math.abs(size.outerDiameterMm - od) < Math.abs(best.outerDiameterMm - od) ? size : best)).nominalSize;
  const branch = nominal(branchOd);
  const bend = catalogPart(settings.pipeSystem, 'bend-90-short', branch);
  const tee = teePart(settings.pipeSystem, nominal(mainOd), branch);
  if (!bend || !tee) return wye;
  return Math.max(wye, leastFittingSpacingMm({ zMm: bend.zRunMm, socketDepthMm: bend.socketDepthMm },
    { zMm: tee.zBranchMm ?? tee.zRunMm, socketDepthMm: tee.branchSocketDepthMm ?? tee.socketDepthMm }));
}

/** Inserts a routed branch into the network. */
function insertBranch(
  net: NetBuilder,
  plan: UnitPlan,
  route: { points: Point2D[]; target: RouteTarget; wallCrossings: Array<{ wallId: string; point: Point2D }>; lengthMm: number; cost: number },
  settings: CondensateDesignSettings,
  obstacles: RouterBox[],
  services: readonly RouterServiceLine[],
): void {
  const { source } = plan;
  const portId = net.add({ kind: 'port', point: source.point, down: null, edge: 'stub', unitId: source.unitId });
  const stubId = net.add({ kind: 'stub', point: plan.stubEnd, down: null, edge: 'lift', unitId: source.unitId });
  const liftTopId = net.add({ kind: 'lift-top', point: plan.stubEnd, down: null, edge: 'run', unitId: source.unitId });
  net.nodes.get(portId)!.down = stubId;
  net.nodes.get(stubId)!.down = liftTopId;
  const points = [...route.points];
  // The router starts at the stub end; drop that duplicate vertex.
  if (points.length && distance(points[0]!, plan.stubEnd) < 0.6) points.shift();

  let joinId: string;
  let lastEdge: NetEdgeKind = 'run';
  if (route.target.kind === 'sink') {
    joinId = net.dropTopId;
    if (net.hasInflow()) lastEdge = 'join';
  } else {
    const target = route.target;
    const up = net.nodes.get(target.edgeId)!;
    const down = net.nodes.get(up.down!)!;
    const flow = normalize(sub(down.point, up.point));
    let junctionPoint = target.point;
    // 45° wye lead-in: enter the main in the direction of flow. (Not from standard fittings: the branch drops plumb
    // into a tee's top from whichever side it comes, so it ends straight over the main without a bend in plan.)
    const last = points[points.length - 1];
    const previous = points.length >= 2 ? points[points.length - 2] : plan.stubEnd;
    if (last && previous && settings.fittingSet !== 'standard') {
      const approach = distance(previous, last);
      const downstreamRoom = distance(target.point, down.point) - settings.junctionSpacingMm / 2;
      const leadIn = Math.min(LEAD_IN_MM, approach / 2, downstreamRoom);
      const arrival = normalize(sub(last, previous));
      if (leadIn >= 60 && Math.abs(dot(arrival, flow)) < 0.01) {
        const bend = sub(last, scale(arrival, leadIn));
        const entry = add(target.point, scale(flow, leadIn));
        const blocked = obstacles.some((box) => {
          const mid = { x: (bend.x + entry.x) / 2, y: (bend.y + entry.y) / 2 };
          return box.passOverAtZ === undefined && mid.x > box.minX && mid.x < box.maxX && mid.y > box.minY && mid.y < box.maxY;
        })
          // The shifted junction must not sit inside another service's footprint either.
          || services.some((service) => distance(service.a, service.b) > 1
            && pointToSegmentDistance(entry, service.a, service.b) < service.halfWidthMm);
        if (!blocked) {
          points[points.length - 1] = bend;
          points.push(entry);
          junctionPoint = entry;
        }
      }
    }
    joinId = net.split(target.edgeId, junctionPoint, 'junction');
    lastEdge = 'join';
  }
  // Vertices of the branch run.
  let cursor = liftTopId;
  const lastIndex = points.length - 1;
  points.forEach((point, index) => {
    if (index === lastIndex) return;
    const id = net.add({ kind: 'vertex', point, down: null, edge: 'run' });
    net.nodes.get(cursor)!.down = id;
    cursor = id;
  });
  if (lastEdge === 'join') {
    const endPoint = points[lastIndex] ?? plan.stubEnd;
    const branchEnd = net.add({ kind: 'branch-end', point: endPoint, down: joinId, edge: 'join' });
    net.nodes.get(cursor)!.down = branchEnd;
    net.nodes.get(cursor)!.edge = 'run';
  } else {
    net.nodes.get(cursor)!.down = joinId;
    net.nodes.get(cursor)!.edge = 'run';
  }
  net.units.push({ plan, portId, stubId, liftTopId, routeLengthMm: route.lengthMm + plan.stubLength, routeCost: route.cost });
  net.wallCrossings.push(...route.wallCrossings);
  net.totalCost += route.cost;
}

// ---------------------------------------------------------------------------
// Profile construction
// ---------------------------------------------------------------------------

interface ProfileInputs {
  settings: CondensateDesignSettings;
  environment: CondensateEnvironment;
  routing: PipeRoutingSettings;
  exposed: boolean;
  /**
   * The "main 100 mm below gravity outlets" rule is applied first; when the
   * ceiling void cannot satisfy it the planner relaxes it (branches still
   * enter from the top with a continuous fall) and reports an advisory.
   */
  relaxMainBelowPorts?: boolean;
  sizes: Map<string, CondensatePipeSize>;
  upstreamUnits: Map<string, string[]>;
  lifts: Map<string, number>;
  slopes: Map<string, number>;
  defaultSlope: number;
}

function upstreamUnitsByNode(net: NetBuilder): Map<string, string[]> {
  const result = new Map<string, Set<string>>();
  for (const unit of net.units) {
    let cursor: string | null = unit.portId;
    const guard = new Set<string>();
    while (cursor && !guard.has(cursor)) {
      guard.add(cursor);
      const set = result.get(cursor) ?? new Set<string>();
      set.add(unit.plan.source.unitId);
      result.set(cursor, set);
      cursor = net.nodes.get(cursor)?.down ?? null;
    }
  }
  return new Map([...result].map(([id, set]) => [id, [...set].sort()]));
}

function edgeLength(net: NetBuilder, node: NetNode): number {
  if (!node.down) return 0;
  if (node.edge !== 'run' && node.edge !== 'stub') return 0;
  return distance(node.point, net.nodes.get(node.down)!.point);
}

function buildProfileNodes(net: NetBuilder, inputs: ProfileInputs): ProfileNode[] {
  const { settings, environment, sizes, upstreamUnits, lifts, slopes } = inputs;
  const unitByPort = new Map(net.units.map((unit) => [unit.portId, unit]));
  const unitByStub = new Map(net.units.map((unit) => [unit.stubId, unit]));
  const unitByLiftTop = new Map(net.units.map((unit) => [unit.liftTopId, unit]));
  const gravityPortZ = new Map(net.units.filter((unit) => !unit.plan.pumped || (lifts.get(unit.plan.source.unitId) ?? 0) <= 0)
    .map((unit) => [unit.plan.source.unitId, unit.plan.source.z]));
  const nodes: ProfileNode[] = [];
  for (const node of net.nodes.values()) {
    const size = sizes.get(node.id) ?? DEFAULT_NOMINAL;
    const radius = radiusOf(size, settings);
    const lower = classLower(environment, inputs.exposed, radius, inputs.routing);
    const upperVoid = environment.envelope.voidTopMm - radius;
    const slope = (slopes.get(node.id) ?? inputs.defaultSlope) / 100;
    let w = 0;
    let upper = Number.POSITIVE_INFINITY;
    let lowerBound = Number.NEGATIVE_INFINITY;
    let upperReason: string | undefined;
    let lowerReason: string | undefined;
    switch (node.kind) {
      case 'port': {
        const unit = unitByPort.get(node.id)!;
        upper = unit.plan.source.z;
        upperReason = `drain outlet of ${unit.plan.source.label}`;
        break;
      }
      case 'stub':
      case 'lift-top': {
        const unit = unitByStub.get(node.id) ?? unitByLiftTop.get(node.id)!;
        if (node.kind === 'lift-top') {
          upper = unit.plan.pumped ? upperVoid : unit.plan.source.z;
          upperReason = unit.plan.pumped ? 'soffit above the pump riser' : `drain outlet of ${unit.plan.source.label}`;
        }
        break;
      }
      case 'root':
        upper = net.sink.terminalZ;
        lowerBound = net.sink.terminalZ;
        upperReason = `${net.sink.label} termination level`;
        lowerReason = `${net.sink.label} termination level`;
        break;
      default:
        upper = upperVoid;
        lowerBound = lower;
        upperReason = 'ceiling void soffit';
        lowerReason = inputs.exposed ? 'floor clearance' : 'ceiling void (top of ceiling tiles)';
    }
    if (node.kind === 'junction' && !inputs.relaxMainBelowPorts) {
      const units = upstreamUnits.get(node.id) ?? [];
      const gravityPorts = units.map((id) => gravityPortZ.get(id)).filter((z): z is number => z !== undefined);
      if (units.length >= 2 && gravityPorts.length) {
        const limit = Math.min(...gravityPorts) - settings.mainBelowPortsMm;
        if (limit < upper) {
          upper = limit;
          upperReason = `collective main ${settings.mainBelowPortsMm} mm below the drain outlets`;
        }
      }
    }
    if (node.upper !== undefined && node.upper < upper) {
      upper = node.upper;
      upperReason = node.upperReason;
    }
    if (node.lower !== undefined && node.lower > lowerBound) {
      lowerBound = node.lower;
      lowerReason = node.lowerReason;
    }
    switch (node.edge) {
      case 'stub': {
        const unit = unitByPort.get(node.id)!;
        const lifted = unit.plan.pumped && (lifts.get(unit.plan.source.unitId) ?? 0) > 0;
        w = lifted ? 0 : slope * edgeLength(net, node);
        break;
      }
      case 'lift': {
        const unit = unitByStub.get(node.id)!;
        w = -(unit.plan.pumped ? lifts.get(unit.plan.source.unitId) ?? 0 : 0);
        break;
      }
      case 'run':
        w = slope * edgeLength(net, node);
        break;
      case 'join': {
        const down = node.down ? net.nodes.get(node.down) : null;
        const mainSize = down ? sizes.get(down.id) ?? DEFAULT_NOMINAL : DEFAULT_NOMINAL;
        w = joinDropMm(settings, mainSize.outerDiameterMm, size.outerDiameterMm);
        break;
      }
      case 'drop':
        w = net.sink.minimumDropMm;
        break;
      default:
        w = 0;
    }
    nodes.push({
      id: node.id,
      down: node.down,
      w,
      upper,
      lower: lowerBound,
      ...(upperReason ? { upperReason } : {}),
      ...(lowerReason ? { lowerReason } : {}),
    });
  }
  return nodes;
}

// ---------------------------------------------------------------------------
// Sizing
// ---------------------------------------------------------------------------

function sizeNetwork(
  net: NetBuilder,
  settings: CondensateDesignSettings,
  upstreamUnits: Map<string, string[]>,
  floorsMm: ReadonlyMap<string, number> = new Map(),
): Map<string, CondensatePipeSize> {
  const unitById = new Map(net.units.map((unit) => [unit.plan.source.unitId, unit.plan.source]));
  const sizes = new Map<string, CondensatePipeSize>();
  // Leaves → root so each pipe knows the largest pipe feeding it.
  const order = topologicalLeavesFirst(net);
  for (const id of order) {
    const node = net.nodes.get(id)!;
    const units = (upstreamUnits.get(id) ?? []).map((unitId) => unitById.get(unitId)).filter((unit): unit is IndoorDrainPort => Boolean(unit));
    const feeding = net.upstreamOf(id).map((upId) => sizes.get(upId)?.outerDiameterMm ?? 0);
    const selection = selectCondensatePipeSize({
      upstreamCapacityKw: units.reduce((sum, unit) => sum + unit.capacityKw, 0),
      largestOutletOuterDiameterMm: Math.max(0, ...units.map((unit) => unit.outletOuterDiameterMm)),
      upstreamUnitCount: units.length,
      slopePercent: settings.minSlopePercent,
      // A run the user upsized keeps at least that size (never smaller than what feeds it).
      minimumOuterDiameterMm: Math.max(0, ...feeding, floorsMm.get(condensateRunKey(upstreamUnits.get(id) ?? [])) ?? 0),
    }, settings);
    sizes.set(node.id, selection.size);
  }
  return sizes;
}

function topologicalLeavesFirst(net: NetBuilder): string[] {
  const children = new Map<string, string[]>();
  for (const node of net.nodes.values()) {
    if (!node.down) continue;
    const list = children.get(node.down) ?? [];
    list.push(node.id);
    children.set(node.down, list);
  }
  const order: string[] = [];
  const visit = (id: string, guard: Set<string>) => {
    if (guard.has(id)) return;
    guard.add(id);
    for (const child of (children.get(id) ?? []).sort()) visit(child, guard);
    order.push(id);
  };
  visit(net.rootId, new Set());
  return order;
}

// ---------------------------------------------------------------------------
// Crossings with other services
// ---------------------------------------------------------------------------

interface CrossingWindow {
  upId: string;
  downId: string;
  /** The edge as detected; splits never change these, so t stays meaningful. */
  a: Point2D;
  b: Point2D;
  t1: number;
  t2: number;
  point: Point2D;
  /** Every service segment inside the window (a gas/liquid pair crosses as one). */
  services: ServiceSegment[];
  zMin: number;
  zMax: number;
  requiredMm: number;
  condensateRadiusMm: number;
}

/** Overlapping windows on one edge become one window: one pass-below / pass-above decision. */
function mergeCrossingWindows(windows: CrossingWindow[]): CrossingWindow[] {
  const byEdge = new Map<string, CrossingWindow[]>();
  for (const window of windows) {
    const list = byEdge.get(window.upId) ?? [];
    list.push(window);
    byEdge.set(window.upId, list);
  }
  const merged: CrossingWindow[] = [];
  for (const list of byEdge.values()) {
    list.sort((left, right) => left.t1 - right.t1);
    let current: CrossingWindow | null = null;
    for (const window of list) {
      if (current && window.t1 <= current.t2 + 1e-6) {
        const tighter: CrossingWindow = window.requiredMm > current.requiredMm ? window : current;
        const base: CrossingWindow = current;
        current = {
          ...base,
          t2: Math.max(current.t2, window.t2),
          point: tighter.point,
          services: [...current.services, ...window.services],
          zMin: Math.min(current.zMin, window.zMin),
          zMax: Math.max(current.zMax, window.zMax),
          requiredMm: Math.max(current.requiredMm, window.requiredMm),
        };
      } else {
        if (current) merged.push(current);
        current = { ...window };
      }
    }
    if (current) merged.push(current);
  }
  return merged;
}

function planDistanceAt(a: Point2D, b: Point2D, t: number, c: Point2D, d: Point2D): number {
  return pointToSegmentDistance({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, c, d);
}

function findCrossingWindows(
  net: NetBuilder,
  services: readonly ServiceSegment[],
  sizes: Map<string, CondensatePipeSize>,
  settings: CondensateDesignSettings,
  unitPorts: ReadonlyMap<string, Point2D>,
): CrossingWindow[] {
  // A unit's drain and its OWN refrigerant stubs share the manufacturer's
  // connection zone; coordination clearances start outside it.
  const inOwnConnectionZone = (service: ServiceSegment, point: Point2D) => service.service !== 'drain' && service.connectedUnitIds.some((unitId) => {
    const port = unitPorts.get(unitId);
    return port !== undefined && distance(port, point) <= UNIT_CONNECTION_ZONE_MM;
  });
  const windows: CrossingWindow[] = [];
  for (const node of net.nodes.values()) {
    if (node.edge !== 'run' || !node.down) continue;
    const down = net.nodes.get(node.down)!;
    const a = node.point;
    const b = down.point;
    if (distance(a, b) < 1) continue;
    const radius = radiusOf(sizes.get(node.id) ?? DEFAULT_NOMINAL, settings);
    for (const service of services) {
      const required = radius + service.radiusMm + settings.refrigerantClearanceMm;
      const c = { x: service.a.x, y: service.a.y };
      const d = { x: service.b.x, y: service.b.y };
      // Exact early reject: a pair farther apart than the clearance never forms a window.
      if (segmentSegmentDistance(a, b, c, d) > required) continue;
      // Convex in t: ternary search for the closest station, then bisect the window edges.
      let lo = 0;
      let hi = 1;
      for (let iteration = 0; iteration < 60; iteration += 1) {
        const m1 = lo + (hi - lo) / 3;
        const m2 = hi - (hi - lo) / 3;
        if (planDistanceAt(a, b, m1, c, d) <= planDistanceAt(a, b, m2, c, d)) hi = m2; else lo = m1;
      }
      const tMin = (lo + hi) / 2;
      // In its own connection zone a line owes the drain no gap, only that they do not touch.
      const need = inOwnConnectionZone(service, { x: a.x + (b.x - a.x) * tMin, y: a.y + (b.y - a.y) * tMin }) ? radius + service.radiusMm : required;
      if (planDistanceAt(a, b, tMin, c, d) > need) continue;
      const edge = (from: number, to: number) => {
        if (planDistanceAt(a, b, to, c, d) <= need) return to;
        let inside = from;
        let outside = to;
        for (let iteration = 0; iteration < 40; iteration += 1) {
          const mid = (inside + outside) / 2;
          if (planDistanceAt(a, b, mid, c, d) <= need) inside = mid; else outside = mid;
        }
        return outside;
      };
      const t1 = edge(tMin, 0);
      const t2 = edge(tMin, 1);
      const zAt = (t: number) => {
        const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        const { t: u } = closestOnSegment(p, c, d);
        return service.a.z + (service.b.z - service.a.z) * u;
      };
      const vertical = distance(c, d) < 1;
      const zs = vertical ? [service.a.z, service.b.z] : [zAt(t1), zAt(tMin), zAt(t2)];
      windows.push({
        upId: node.id,
        downId: down.id,
        a: { ...a },
        b: { ...b },
        t1,
        t2,
        point: { x: a.x + (b.x - a.x) * tMin, y: a.y + (b.y - a.y) * tMin },
        services: [service],
        zMin: Math.min(...zs),
        zMax: Math.max(...zs),
        requiredMm: need,
        condensateRadiusMm: radius,
      });
    }
  }
  return mergeCrossingWindows(windows);
}

/**
 * Where a run passes over a duct or air terminal: a crossing window that holds it above the body. A drain the search
 * sent over one has the fall for it. `planPadMm` beyond the run's radius: how near in plan a body counts.
 */
function findLowBodyWindows(
  net: NetBuilder,
  obstacles: CondensateEnvironment['obstacles'],
  sizes: Map<string, CondensatePipeSize>,
  settings: CondensateDesignSettings,
  planPadMm: number,
): CrossingWindow[] {
  const windows: CrossingWindow[] = [];
  const bodies = obstacles.filter((obstacle) => obstacle.crossable || obstacle.passableUnder);
  for (const node of net.nodes.values()) {
    if (node.edge !== 'run' || !node.down) continue;
    const down = net.nodes.get(node.down)!;
    const a = node.point;
    const b = down.point;
    if (distance(a, b) < 1) continue;
    const radius = radiusOf(sizes.get(node.id) ?? DEFAULT_NOMINAL, settings);
    const pad = radius + planPadMm;
    for (const body of bodies) {
      let t1 = 0;
      let t2 = 1;
      for (const [from, delta, min, max] of [[a.x, b.x - a.x, body.minX - pad, body.maxX + pad], [a.y, b.y - a.y, body.minY - pad, body.maxY + pad]] as const) {
        if (Math.abs(delta) < 1e-9) {
          if (from <= min || from >= max) { t2 = -1; break; }
          continue;
        }
        const enter = (min - from) / delta;
        const leave = (max - from) / delta;
        t1 = Math.max(t1, Math.min(enter, leave));
        t2 = Math.min(t2, Math.max(enter, leave));
      }
      if (t2 <= t1 + 1e-9) continue;
      const mid = (t1 + t2) / 2;
      windows.push({
        upId: node.id, downId: down.id, a: { ...a }, b: { ...b }, t1, t2,
        point: { x: a.x + (b.x - a.x) * mid, y: a.y + (b.y - a.y) * mid },
        services: [{ elementId: body.id, service: body.passableUnder ? 'kit' : 'duct', a: { x: body.minX, y: body.minY, z: body.maxZ }, b: { x: body.maxX, y: body.maxY, z: body.maxZ }, radiusMm: 0, connectedUnitIds: [] }],
        zMin: body.minZ, zMax: body.maxZ, requiredMm: radius + (body.passableUnder ? settings.refrigerantClearanceMm : DRAIN_GAP_MM), condensateRadiusMm: radius,
      });
    }
  }
  return windows;
}

// ---------------------------------------------------------------------------
// Solve one network
// ---------------------------------------------------------------------------

interface NetworkSolveResult {
  solution: ProfileSolution;
  slopes: Map<string, number>;
  lifts: Map<string, number>;
  mainSlope: number;
}

function solveNetwork(net: NetBuilder, base: Omit<ProfileInputs, 'slopes' | 'lifts' | 'defaultSlope'>): NetworkSolveResult | { failure: ProfileSolution } {
  const { settings } = base;
  const maxLifts = new Map(net.units.map((unit) => [unit.plan.source.unitId, unit.plan.pumped ? Math.max(0, unit.plan.headTopZ - unit.plan.source.z) : 0]));
  const build = (lifts: Map<string, number>, slopes: Map<string, number>) => (slope: number) =>
    buildProfileNodes(net, { ...base, lifts, slopes, defaultSlope: slope });
  const minSlope = settings.minSlopePercent;
  // Gravity first: a drain pump is only relied on by the units that need it.
  let allowed = new Map(maxLifts);
  let search = settings.pumpPolicy === 'always'
    ? null
    : maxFeasibleSlope(build(new Map(net.units.map((unit) => [unit.plan.source.unitId, 0])), new Map()), minSlope, settings.preferredSlopePercent);
  if (search) {
    allowed = new Map(net.units.map((unit) => [unit.plan.source.unitId, 0]));
  } else {
    const permissive = solveProfile(build(maxLifts, new Map())(minSlope));
    if (!permissive.feasible) return { failure: permissive };
    if (settings.pumpPolicy !== 'always') {
      const byNeed = net.units
        .filter((unit) => (maxLifts.get(unit.plan.source.unitId) ?? 0) > 0)
        .map((unit) => ({ id: unit.plan.source.unitId, need: (permissive.zLow.get(unit.liftTopId) ?? 0) - unit.plan.source.z }))
        .sort((a, b) => a.need - b.need || a.id.localeCompare(b.id));
      for (const { id } of byNeed) {
        const trial = new Map(allowed);
        trial.set(id, 0);
        if (solveProfile(build(trial, new Map())(minSlope)).feasible) allowed = trial;
      }
    }
    search = maxFeasibleSlope(build(allowed, new Map()), minSlope, settings.preferredSlopePercent);
    if (!search) return { failure: permissive };
  }
  const mainSlope = search.slopePercent;
  // Minimal pump lifts at the chosen fall.
  const lifts = new Map<string, number>();
  for (const unit of net.units) {
    const id = unit.plan.source.unitId;
    const max = allowed.get(id) ?? 0;
    if (!unit.plan.pumped || max <= 0) { lifts.set(id, 0); continue; }
    if (settings.pumpPolicy === 'always') { lifts.set(id, max); continue; }
    const needed = (search.solution.zLow.get(unit.liftTopId) ?? unit.plan.source.z) - unit.plan.source.z;
    const lift = needed <= 1e-6 ? 0 : Math.min(max, Math.ceil((needed + settings.liftMarginMm) / LIFT_STEP_MM) * LIFT_STEP_MM);
    lifts.set(id, lift);
  }
  let solution = solveProfile(build(lifts, new Map())(mainSlope));
  if (!solution.feasible) {
    // Rounding pushed a lift past the head; fall back to the full head.
    for (const [id, max] of allowed) if (max > 0) lifts.set(id, max);
    solution = solveProfile(build(lifts, new Map())(mainSlope));
  }
  // Steeper unit branches where they have spare head, without lowering the main.
  const slopes = new Map<string, number>();
  const upstream = base.upstreamUnits;
  for (const unit of [...net.units].sort((a, b) => a.plan.source.unitId.localeCompare(b.plan.source.unitId))) {
    const unitId = unit.plan.source.unitId;
    const chain: string[] = [];
    let cursor: string | null = unit.portId;
    while (cursor) {
      const node: NetNode = net.nodes.get(cursor)!;
      if ((upstream.get(cursor) ?? []).length !== 1 || node.kind === 'drop-top' || node.kind === 'root') break;
      chain.push(cursor);
      cursor = node.down;
    }
    const exit = cursor;
    const sloped = chain.filter((id) => {
      const node = net.nodes.get(id)!;
      return node.edge === 'run' || (node.edge === 'stub' && (lifts.get(unitId) ?? 0) <= 0);
    });
    const chainLength = sloped.reduce((sum, id) => sum + edgeLength(net, net.nodes.get(id)!), 0);
    if (!exit || chainLength < 1 || mainSlope >= settings.preferredSlopePercent - 1e-6) continue;
    const before = solution.zHigh.get(exit)!;
    const last = chain[chain.length - 1]!;
    const lastNode = net.nodes.get(last)!;
    const lastJoin = lastNode.edge === 'join' ? joinDropMm(settings) : 0;
    const spare = (solution.zHigh.get(last)! - lastJoin) - before;
    if (spare <= 1) continue;
    const candidate = Math.min(settings.preferredSlopePercent, mainSlope + (spare / chainLength) * 100);
    const trial = new Map(slopes);
    for (const id of sloped) trial.set(id, candidate);
    const trialSolution = solveProfile(build(lifts, trial)(mainSlope));
    if (trialSolution.feasible && Math.abs((trialSolution.zHigh.get(exit) ?? 0) - before) <= 0.5) {
      for (const id of sloped) slopes.set(id, candidate);
      solution = trialSolution;
    }
  }
  return { solution, slopes, lifts, mainSlope };
}

// ---------------------------------------------------------------------------
// Planner
// ---------------------------------------------------------------------------

export function planCondensateNetwork(scene: HvacElement[], options: CondensatePlanOptions): CondensateNetworkPlan {
  const routing = resolvePipeRoutingSettings({ ...getActivePipeRoutingSettings(), ...(options.routingSettings ?? {}) });
  const previousRouting = getActivePipeRoutingSettings();
  // Refrigerant lane geometry reads the active routing singleton.
  setActivePipeRoutingSettings(routing);
  try {
    return planWithRouting(scene, options, routing);
  } finally {
    setActivePipeRoutingSettings(previousRouting);
  }
}

/**
 * The drains may pass over low ducts and terminals where they are still high enough. The profile solver has the last
 * word on each crossing; where that leaves a unit out, the routes that keep round every body are tried too.
 */
function planWithRouting(scene: HvacElement[], options: CondensatePlanOptions, routing: PipeRoutingSettings): CondensateNetworkPlan {
  // The progress bar's pieces (autoRouteWork.ts): the drains' surroundings, the pass over low bodies, and the pass round
  // them that runs only when the first leaves a unit out.
  const heard = workHeard() && !options.fixedNetwork;
  const environmentPiece = heard && !options.environment ? declareWork('env', 'cond-env', { elements: scene.length, walls: options.walls?.length ?? 0 }) : null;
  if (environmentPiece) beginWork(environmentPiece);
  const environment = options.environment ?? buildCondensateEnvironment(scene, { ...options, routingSettings: routing });
  if (environmentPiece) endWork(environmentPiece);
  const passFeatures = heard ? { units: environment.sources.length, sinks: environment.sinks.length, candidates: options.settings.gullyCandidateCount,
    services: environment.services.length, walls: options.walls?.length ?? 0 } : undefined;
  const overPiece = heard ? declareWork('over', 'cond-pass', passFeatures) : null;
  const roundPiece = heard ? declareWork('round', 'cond-pass', passFeatures, { maybe: true }) : null;
  if (overPiece) beginWork(overPiece);
  const over = planNetworks(scene, options, routing, environment, true);
  if (overPiece) endWork(overPiece);
  if (options.fixedNetwork || !over.perUnit.some((unit) => unit.status === 'infeasible')) {
    if (roundPiece) skipWork(roundPiece);
    return over;
  }
  if (roundPiece) beginWork(roundPiece);
  const round = planNetworks(scene, options, routing, environment, false);
  if (roundPiece) endWork(roundPiece);
  const connected = (plan: CondensateNetworkPlan) => plan.perUnit.filter((unit) => unit.status === 'gravity' || unit.status === 'pumped').length;
  return connected(round) > connected(over) ? round : over;
}

/** Of a pass, the share of its time routing each unit to its gullies takes; the trees take the rest (for the progress bar). */
const ROUTING_SHARE = 0.3;

function planNetworks(scene: HvacElement[], options: CondensatePlanOptions, routing: PipeRoutingSettings, environment: CondensateEnvironment, overLowBodies: boolean): CondensateNetworkPlan {
  const settings = options.settings;
  const idFactory = options.idFactory ?? defaultIdFactory();
  const progress = options.onProgress ?? (() => undefined);
  const issues: string[] = [];
  let sizeFloors: ReadonlyMap<string, number> = new Map();
  const perUnit: CondensateUnitResult[] = environment.skipped.map((skip) => ({
    unitId: skip.unitId,
    label: scene.find((element) => element.id === skip.unitId)?.label ?? skip.unitId,
    gullyId: null,
    status: 'skipped',
    lengthMm: 0,
    fallUsedMm: 0,
    headMarginMm: 0,
    liftMm: 0,
    reason: skip.reason,
  }));
  const plan: CondensateNetworkPlan = {
    environment,
    envelope: environment.envelope,
    networks: [],
    perUnit,
    hopProposals: [],
    unresolvedPaths: [],
    issues,
  };
  if (!environment.sinks.length) {
    issues.push('Place at least one condensate termination (floor gully, stack connection or external discharge).');
    return plan;
  }
  if (!environment.sources.length) {
    issues.push('No indoor units with a drain outlet are in scope.');
    return plan;
  }

  const defaultRadius = radiusOf(DEFAULT_NOMINAL, settings);
  const router = buildRouterContext(environment, defaultRadius, overLowBodies);
  // The environment may be cached by an edit session. Keep coordination state
  // local, and publish each solved sink network to subsequent searches.
  const coordinatedServices = [...environment.services];
  const costs = {
    bendPenaltyMm: settings.bendPenaltyMm,
    wallPenaltyMm: settings.wallPenetrationPenaltyMm,
    crossingPenaltyMm: settings.refrigerantCrossingPenaltyMm,
    corridorBonusRatio: settings.corridorBonusRatio,
    overlapPenaltyRatio: 2,
    junctionPenaltyMm: settings.junctionSpacingMm,
  };
  const minSlope = settings.minSlopePercent / 100;
  // A fixed-route re-solve keeps each unit's riser foot, so it skips the foot search.
  const unitPlans = environment.sources.map((source) => makeUnitPlan(source, environment, defaultRadius, !options.fixedNetwork));

  if (options.fixedNetwork) {
    planFixedNetwork(options.fixedNetwork);
    plan.perUnit.sort((a, b) => a.label.localeCompare(b.label) || a.unitId.localeCompare(b.unitId));
    progress({ stage: 'done', completed: 1, total: 1 });
    return plan;
  }

  // ---- 1. Candidate terminations per unit --------------------------------
  const candidates = new Map<string, CandidateRoute[]>();
  unitPlans.forEach((unitPlan, index) => {
    // The count first: a narrow progress line still shows it.
    progress({ stage: `${overLowBodies ? '' : 'second try, '}unit ${index + 1} of ${unitPlans.length} to a gully`, completed: index, total: unitPlans.length });
    tickWork(ROUTING_SHARE * index / unitPlans.length, 'route');
    if (unitPlan.failureReason) { candidates.set(unitPlan.source.unitId, []); return; }
    const ranked = [...environment.sinks]
      .sort((a, b) => (Math.abs(a.point.x - unitPlan.stubEnd.x) + Math.abs(a.point.y - unitPlan.stubEnd.y))
        - (Math.abs(b.point.x - unitPlan.stubEnd.x) + Math.abs(b.point.y - unitPlan.stubEnd.y)) || a.gullyId.localeCompare(b.gullyId))
      .slice(0, settings.gullyCandidateCount);
    const list: CandidateRoute[] = [];
    const lower = classLower(environment, unitPlan.exposed, defaultRadius, routing);
    for (const sink of ranked) {
      const route = routeCondensateBranch({
        start: unitPlan.stubEnd,
        startHeading: unitPlan.source.direction,
        sink: sink.point,
        treeSegments: [],
        obstacles: router.obstaclesFor(unitPlan.source.unitId, sink.gullyId),
        walls: router.walls,
        services: router.services,
        costs,
        levelAt: (pathLengthMm) => unitPlan.headTopZ - minSlope * (pathLengthMm + unitPlan.stubLength),
      });
      if (!route) continue;
      const length = route.lengthMm + unitPlan.stubLength;
      const need = sinkLowerZ(sink, lower) + minSlope * length;
      const feasibleGravity = unitPlan.source.z >= need - 1e-6;
      const feasiblePumped = unitPlan.pumped && unitPlan.headTopZ >= need - 1e-6;
      list.push({
        sink,
        points: route.points,
        lengthMm: length,
        cost: route.cost + (feasibleGravity ? 0 : feasiblePumped ? PUMP_ASSIGNMENT_PENALTY_MM : INFEASIBLE_PENALTY),
        feasibleGravity,
        feasiblePumped,
        shortfallMm: Math.max(0, need - unitPlan.headTopZ),
      });
    }
    list.sort((a, b) => a.cost - b.cost || a.sink.gullyId.localeCompare(b.sink.gullyId));
    candidates.set(unitPlan.source.unitId, list);
  });

  tickWork(ROUTING_SHARE, 'routed');

  // ---- 2. Assignment (greedy by regret, capacity-aware) -------------------
  const remainingCapacity = new Map(environment.sinks.map((sink) => [sink.gullyId, sink.maxConnectedCapacityKw ?? Number.POSITIVE_INFINITY]));
  const regret = (unitId: string) => {
    const list = candidates.get(unitId) ?? [];
    return list.length >= 2 ? list[1]!.cost - list[0]!.cost : Number.POSITIVE_INFINITY;
  };
  const assignment = new Map<string, CandidateRoute>();
  const order = [...unitPlans].sort((a, b) => regret(b.source.unitId) - regret(a.source.unitId) || a.source.unitId.localeCompare(b.source.unitId));
  for (const unitPlan of order) {
    const list = candidates.get(unitPlan.source.unitId) ?? [];
    const choice = list.find((candidate) => (candidate.feasibleGravity || candidate.feasiblePumped)
      && (remainingCapacity.get(candidate.sink.gullyId) ?? 0) >= unitPlan.source.capacityKw);
    if (!choice) {
      const best = list[0];
      // The fall a gravity drain needs over its route, against what the void gives between the outlet (or the pump's
      // head) and the lowest a run may go at the termination.
      const fall = best && !best.feasibleGravity && !best.feasiblePumped ? {
        needed: minSlope * best.lengthMm,
        available: Math.max(0, unitPlan.headTopZ - sinkLowerZ(best.sink, classLower(environment, unitPlan.exposed, defaultRadius, routing))),
      } : null;
      const pumpWouldHelp = Boolean(fall && !unitPlan.source.hasDrainPump && !unitPlan.exposed && settings.pumpPolicy !== 'never'
        && best!.shortfallMm < settings.defaultPumpMaxLiftMm - settings.liftMarginMm);
      plan.perUnit.push({
        unitId: unitPlan.source.unitId,
        label: unitPlan.source.label,
        gullyId: best?.sink.gullyId ?? null,
        status: 'infeasible',
        lengthMm: best?.lengthMm ?? 0,
        fallUsedMm: 0,
        headMarginMm: 0,
        liftMm: 0,
        ...(best ? { shortfallMm: Math.round(best.shortfallMm) } : {}),
        ...(pumpWouldHelp ? { pumpWouldHelp } : {}),
        reason: !best
          ? unitPlan.failureReason ?? 'no plan route to any termination'
          : !fall
            ? 'termination capacity limit reached'
            : !unitPlan.pumped && outletBelowVoid(unitPlan.source, environment.envelope.voidFloorMm + defaultRadius)
              ? `its drain outlet is ${Math.round(environment.envelope.voidFloorMm + defaultRadius - unitPlan.source.z)} mm below the ceiling void, `
                + `so a gravity drain cannot fall from it (about ${Math.round(best.shortfallMm / 10) * 10} mm short)`
              : `about ${Math.round(best.lengthMm / 1000)} m of drain to ${best.sink.label} needs about ${Math.round(fall.needed / 10) * 10} mm of fall; `
              + `the void gives about ${Math.round(fall.available / 10) * 10} mm${unitPlan.pumped ? ' even with the drain pump' : unitPlan.source.hasDrainPump ? '' : ' (no drain pump)'}`
              + ` — ${Math.round(best.shortfallMm)} mm short`,
      });
      if (best) plan.unresolvedPaths.push({ unitId: unitPlan.source.unitId, points: [unitPlan.source.point, ...best.points], shortfallMm: best.shortfallMm });
      continue;
    }
    assignment.set(unitPlan.source.unitId, choice);
    remainingCapacity.set(choice.sink.gullyId, (remainingCapacity.get(choice.sink.gullyId) ?? 0) - unitPlan.source.capacityKw);
  }

  // ---- 3. Trees per termination and envelope class ------------------------
  const groups = new Map<string, UnitPlan[]>();
  for (const unitPlan of unitPlans) {
    const choice = assignment.get(unitPlan.source.unitId);
    if (!choice) continue;
    const key = `${choice.sink.gullyId}|${unitPlan.exposed ? 'exposed' : 'void'}`;
    const list = groups.get(key) ?? [];
    list.push(unitPlan);
    groups.set(key, list);
  }
  const groupKeys = [...groups.keys()].sort();
  groupKeys.forEach((key, groupIndex) => {
    progress({ stage: `${overLowBodies ? '' : 'second try, '}tree ${groupIndex + 1} of ${groupKeys.length}`, completed: groupIndex, total: groupKeys.length });
    const unitEnvironment = plan.networks.length ? { ...environment, services: coordinatedServices } : environment;
    const members = groups.get(key)!.map((member) => plan.networks.length ? makeUnitPlan(member.source, unitEnvironment, defaultRadius) : member);
    const sink = assignment.get(members[0]!.source.unitId)!.sink;
    const exposed = members[0]!.exposed;
    const lengthOf = (unitPlan: UnitPlan) => assignment.get(unitPlan.source.unitId)!.lengthMm;
    const farthestFirst = [...members].sort((a, b) => lengthOf(b) - lengthOf(a) || a.source.unitId.localeCompare(b.source.unitId));
    const orders: UnitPlan[][] = [farthestFirst];
    if (farthestFirst.length > 2) {
      orders.push([farthestFirst[1]!, farthestFirst[0]!, ...farthestFirst.slice(2)]);
      orders.push([...farthestFirst].reverse());
    }
    const networkId = idFactory('cdn');
    let best: { net: NetBuilder; failed: Map<string, { points: Point2D[]; shortfallMm: number | null; reason: string }> } | null = null;
    for (const unitOrder of orders) {
      tickWork(ROUTING_SHARE + (1 - ROUTING_SHARE) * (groupIndex + orders.indexOf(unitOrder) / orders.length) / groupKeys.length, 'tree');
      const attempt = growTree(networkId, sink, unitOrder, exposed, unitEnvironment);
      if (!best
        || attempt.net.units.length > best.net.units.length
        || (attempt.net.units.length === best.net.units.length && attempt.net.totalCost < best.net.totalCost - 1e-6)) {
        best = attempt;
      }
    }
    if (!best) return;
    for (const [unitId, failure] of best.failed) {
      const source = members.find((member) => member.source.unitId === unitId)!.source;
      plan.perUnit.push({
        unitId,
        label: source.label,
        gullyId: sink.gullyId,
        status: 'infeasible',
        lengthMm: 0,
        fallUsedMm: 0,
        headMarginMm: 0,
        liftMm: 0,
        ...(failure.shortfallMm !== null ? { shortfallMm: Math.round(failure.shortfallMm) } : {}),
        reason: failure.reason,
      });
      plan.unresolvedPaths.push({ unitId, points: failure.points, shortfallMm: failure.shortfallMm });
    }
    if (!best.net.units.length) return;
    finishNetwork(best.net, exposed);
  });

  plan.perUnit.sort((a, b) => a.label.localeCompare(b.label) || a.unitId.localeCompare(b.unitId));
  const connected = plan.perUnit.filter((unit) => unit.status === 'gravity' || unit.status === 'pumped').length;
  if (connected < environment.sources.length) {
    issues.push(`${environment.sources.length - connected} of ${environment.sources.length} indoor unit drains could not be connected.`);
  }
  progress({ stage: 'done', completed: 1, total: 1 });
  return plan;

  // -------------------------------------------------------------------------

  function growTree(networkId: string, sink: CondensateSink, unitOrder: UnitPlan[], exposed: boolean, unitEnvironment: CondensateEnvironment) {
    const net = new NetBuilder(networkId, sink);
    const failed = new Map<string, { points: Point2D[]; shortfallMm: number | null; reason: string }>();
    for (const planned of unitOrder) {
      const unitPlan = seatClearOfNetwork(net, planned, unitEnvironment);
      const routed = routeIntoNet(net, unitPlan, sink, exposed, reservedFor(unitPlan, unitOrder));
      if ('failure' in routed) {
        failed.set(unitPlan.source.unitId, routed.failure);
        continue;
      }
      insertBranch(net, unitPlan, routed.route, settings, router.obstaclesFor(unitPlan.source.unitId, sink.gullyId), router.services);
    }
    return { net, failed };
  }

  /** Every other unit's planned outlet stub and riser (this group's plans first): spots a branch keeps clear of. */
  function reservedFor(unitPlan: UnitPlan, group: readonly UnitPlan[]): UnitPlan[] {
    const byUnit = new Map<string, UnitPlan>(unitPlans.map((plan) => [plan.source.unitId, plan]));
    for (const plan of group) byUnit.set(plan.source.unitId, plan);
    byUnit.delete(unitPlan.source.unitId);
    return [...byUnit.values()].filter((plan) => !plan.failureReason);
  }

  /**
   * A riser cannot stand on a drain the network already runs there, nor its
   * hose from the outlet cross one (unit plans are made before the network
   * grows): such a unit's riser is seated again beside it, clear of them.
   */
  function seatClearOfNetwork(net: NetBuilder, unitPlan: UnitPlan, unitEnvironment: CondensateEnvironment): UnitPlan {
    if (unitPlan.failureReason || !net.units.length) return unitPlan;
    const keep = 2 * defaultRadius + DRAIN_GAP_MM;
    const pieces = net.pieces(new Set(), true);
    const blocked = (foot: Point2D) => pieces.some((piece) => segmentSegmentDistance(unitPlan.source.point, foot, piece.a, piece.b) < keep);
    if (!blocked(unitPlan.stubEnd)) return unitPlan;
    const seated = makeUnitPlan(unitPlan.source, unitEnvironment, defaultRadius, true, blocked);
    return seated.failureReason ? { ...unitPlan, failureReason: 'no riser position beside the unit clear of the drains already run there' } : seated;
  }

  /** Routes one unit onto the network (or to the termination) so it can still fall to it. */
  function routeIntoNet(net: NetBuilder, unitPlan: UnitPlan, sink: CondensateSink, exposed: boolean, reserved: readonly UnitPlan[] = []):
    { route: NonNullable<ReturnType<typeof routeCondensateBranch>> } | { failure: { points: Point2D[]; shortfallMm: number | null; reason: string } } {
    if (unitPlan.failureReason) return { failure: { points: [unitPlan.source.point], shortfallMm: null, reason: unitPlan.failureReason } };
    {
      const sizes = new Map<string, CondensatePipeSize>();
      const upstream = upstreamUnitsByNode(net);
      const lower = classLower(environment, exposed, defaultRadius, routing);
      const lows = net.units.length
        ? solveProfile(buildProfileNodes(net, {
          settings, environment, routing, exposed, sizes, upstreamUnits: upstream,
          lifts: new Map(net.units.map((unit) => [unit.plan.source.unitId, unit.plan.pumped ? unit.plan.headTopZ - unit.plan.source.z : 0])),
          slopes: new Map(), defaultSlope: settings.minSlopePercent,
        })).zLow
        : new Map<string, number>();
      const join = joinDropMm(settings);
      const acceptTarget = (target: RouteTarget, pathLength: number, heldDownMm = 0) => {
        const available = unitPlan.headTopZ - heldDownMm - minSlope * (pathLength + unitPlan.stubLength);
        if (target.kind === 'sink') {
          const needed = sinkLowerZ(sink, lower) + (net.hasInflow() ? join : 0);
          return available >= needed - 1e-6;
        }
        const up = net.nodes.get(target.edgeId)!;
        const down = net.nodes.get(up.down!)!;
        const remaining = distance(target.point, down.point);
        const zLowAtTarget = Math.max(lower, (lows.get(down.id) ?? lower) + minSlope * remaining);
        return available - join >= zLowAtTarget - 1e-6;
      };
      // The router arrives on the joinable runs and never runs along or through them. Every other piece laid so far
      // (short jogs, stubs, risers, joins) is a keep-out it may not pass through: it joins only where it may.
      const joinable = net.treeSegments(settings);
      const keep = 2 * defaultRadius + DRAIN_GAP_MM;
      const keepOut: RouterBox[] = net.pieces(new Set(joinable.map((segment) => segment.edgeId))).map((piece) => ({
        id: `keep-${piece.id}`,
        minX: Math.min(piece.a.x, piece.b.x) - keep, maxX: Math.max(piece.a.x, piece.b.x) + keep,
        minY: Math.min(piece.a.y, piece.b.y) - keep, maxY: Math.max(piece.a.y, piece.b.y) + keep,
      })).filter((box) => !(unitPlan.stubEnd.x > box.minX && unitPlan.stubEnd.x < box.maxX && unitPlan.stubEnd.y > box.minY && unitPlan.stubEnd.y < box.maxY));
      // The other units' outlet stubs and risers are kept clear too, so a branch laid first does not take the spot a
      // later unit's riser needs. Where that leaves no route at all, the branch routes without them (and such a unit
      // seats its riser elsewhere beside it, or reports why it cannot).
      const spots: RouterBox[] = reserved.map((plan) => ({
        id: `spot-${plan.source.unitId}`,
        minX: Math.min(plan.source.point.x, plan.stubEnd.x) - keep, maxX: Math.max(plan.source.point.x, plan.stubEnd.x) + keep,
        minY: Math.min(plan.source.point.y, plan.stubEnd.y) - keep, maxY: Math.max(plan.source.point.y, plan.stubEnd.y) + keep,
      }));
      const request = {
        start: unitPlan.stubEnd,
        startHeading: unitPlan.source.direction,
        sink: sink.point,
        treeSegments: joinable,
        walls: router.walls,
        services: router.services,
        costs,
        acceptTarget,
        levelAt: (pathLengthMm: number) => unitPlan.headTopZ - minSlope * (pathLengthMm + unitPlan.stubLength),
      };
      const obstacles = [...router.obstaclesFor(unitPlan.source.unitId, sink.gullyId), ...keepOut];
      const search = (levels: boolean) => {
        const asked = levels ? request : { ...request, levelAt: undefined };
        return (spots.length ? routeCondensateBranch({ ...asked, obstacles: [...obstacles, ...spots] }) : null)
          ?? routeCondensateBranch({ ...asked, obstacles });
      };
      // Where no route keeps its fall past what it crosses, the plain search's: its crossings are then judged (a hop, or why not).
      let route = search(true);
      if (!route?.accepted) route = search(false) ?? route;
      if (!route || !route.accepted) {
        const shortfall = route
          ? Math.max(0, sinkLowerZ(sink, lower) - (unitPlan.headTopZ - minSlope * (route.lengthMm + unitPlan.stubLength)))
          : null;
        return {
          failure: {
            points: route ? [unitPlan.source.point, ...route.points] : [unitPlan.source.point],
            shortfallMm: shortfall,
            reason: route ? `cannot fall into the ${sink.label} network${shortfall ? ` (short by ~${Math.round(shortfall)} mm)` : ''}` : 'no plan route into the network',
          },
        };
      }
      return { route };
    }
  }

  /** Micro-edit re-solve: the network is rebuilt along the given routes, then finished as usual. */
  function planFixedNetwork(fixed: CondensateFixedNetwork) {
    const sink = environment.sinks.find((candidate) => candidate.gullyId === fixed.gullyId);
    if (!sink) {
      issues.push('The termination this drain network runs to is no longer in the drawing.');
      return;
    }
    sizeFloors = new Map(Object.entries(fixed.sizeFloorsMm ?? {}));
    const plansById = new Map(unitPlans.map((unitPlan) => [unitPlan.source.unitId, unitPlan]));
    const net = new NetBuilder(fixed.networkId, sink);
    let exposed: boolean | null = null;
    const fail = (unitId: string, label: string, reason: string, points: Point2D[], shortfallMm: number | null = null) => {
      plan.perUnit.push({
        unitId, label, gullyId: sink.gullyId, status: 'infeasible', lengthMm: 0, fallUsedMm: 0, headMarginMm: 0, liftMm: 0,
        ...(shortfallMm !== null ? { shortfallMm: Math.round(shortfallMm) } : {}), reason,
      });
      plan.unresolvedPaths.push({ unitId, points, shortfallMm });
    };
    for (const route of fixed.routes) {
      const base = plansById.get(route.unitId);
      if (!base) {
        fail(route.unitId, route.unitId, 'the unit or its drain outlet is not available', route.points);
        continue;
      }
      const unitPlan = route.reroute
        ? withRiserFoot(makeUnitPlan(base.source, environment, defaultRadius), undefined, fixed.liftLimitMm?.[route.unitId], environment, defaultRadius)
        : withRiserFoot(base, route.points[1] ?? base.stubEnd, fixed.liftLimitMm?.[route.unitId], environment, defaultRadius, true);
      if (unitPlan.failureReason) {
        fail(route.unitId, unitPlan.source.label, unitPlan.failureReason, route.points);
        continue;
      }
      if (exposed === null) exposed = unitPlan.exposed;
      const obstacles = router.obstaclesFor(unitPlan.source.unitId, sink.gullyId);
      if (route.reroute) {
        const routed = routeIntoNet(net, unitPlan, sink, exposed);
        if ('failure' in routed) {
          fail(route.unitId, unitPlan.source.label, routed.failure.reason, routed.failure.points, routed.failure.shortfallMm);
          continue;
        }
        insertBranch(net, unitPlan, routed.route, settings, obstacles, router.services);
        continue;
      }
      const points = route.points.slice(1).map((point) => ({ ...point }));
      if (!points.length) points.push({ ...unitPlan.stubEnd });
      const target: RouteTarget | null = route.target === 'sink'
        ? { kind: 'sink', point: sink.point }
        : treeTargetAt(net, route.target.junction);
      if (!target) {
        fail(route.unitId, unitPlan.source.label, 'the pipe it drains into is no longer there', [unitPlan.source.point, ...points]);
        continue;
      }
      // The route ends exactly on the termination / wye point.
      points[points.length - 1] = { ...target.point };
      const path = [unitPlan.stubEnd, ...points.slice(1)];
      const lengthMm = polylineLength(path);
      insertBranch(net, unitPlan, {
        points, target, wallCrossings: wallCrossingsAlong(path, environment.walls), lengthMm, cost: lengthMm,
      }, settings, obstacles, router.services);
    }
    if (!net.units.length) return;
    // Level limits: the run's nodes (not the outlet or the termination) stay at or below the cap.
    for (const cap of fixed.levelCaps ?? []) {
      for (const node of net.nodes.values()) {
        if (node.kind === 'port' || node.kind === 'stub' || node.kind === 'root' || node.kind === 'drop-top') continue;
        const onRun = cap.points.some((point, index) => index > 0 && pointToSegmentDistance(node.point, cap.points[index - 1]!, point) <= 1);
        if (!onRun || (node.upper !== undefined && node.upper <= cap.capZ)) continue;
        node.upper = cap.capZ;
        node.upperReason = 'level limit set by hand';
      }
    }
    finishNetwork(net, exposed ?? false);
  }

  function finishNetwork(net: NetBuilder, exposed: boolean) {
    const upstreamUnits = upstreamUnitsByNode(net);
    const sizes = sizeNetwork(net, settings, upstreamUnits, sizeFloors);
    const base: Omit<ProfileInputs, 'slopes' | 'lifts' | 'defaultSlope'> = { settings, environment, routing, exposed, sizes, upstreamUnits };
    let solved = solveNetwork(net, base);
    if ('failure' in solved && settings.mainBelowPortsMm > 0) {
      const relaxed = solveNetwork(net, { ...base, relaxMainBelowPorts: true });
      if (!('failure' in relaxed)) {
        base.relaxMainBelowPorts = true;
        solved = relaxed;
        issues.push(`${net.sink.label}: the ceiling void is too shallow to keep the collective main ${settings.mainBelowPortsMm} mm below the gravity drain outlets; it runs as high as the fall allows and every branch still enters from the top.`);
      }
    }
    // Remove units that make the network infeasible (their fall is reported).
    const guard = new Set<string>();
    while ('failure' in solved && net.units.length) {
      const diagnosis = solved.failure.diagnosis;
      const binding = diagnosis ? net.nodes.get(diagnosis.bindingNodeId) : undefined;
      // A unit port binds directly; otherwise blame the unit with the least
      // head among those draining through the binding point.
      const through = binding ? upstreamUnitsByNode(net).get(binding.id) ?? [] : [];
      const weakest = net.units
        .filter((unit) => through.includes(unit.plan.source.unitId))
        .sort((a, b) => a.plan.headTopZ - b.plan.headTopZ || a.plan.source.unitId.localeCompare(b.plan.source.unitId))[0];
      const culprit = net.units.find((unit) => unit.plan.source.unitId === binding?.unitId)
        ?? weakest
        ?? net.units[net.units.length - 1]!;
      const unitId = culprit.plan.source.unitId;
      if (guard.has(unitId)) break;
      guard.add(unitId);
      plan.perUnit.push({
        unitId,
        label: culprit.plan.source.label,
        gullyId: net.sink.gullyId,
        status: 'infeasible',
        lengthMm: culprit.routeLengthMm,
        fallUsedMm: 0,
        headMarginMm: 0,
        liftMm: 0,
        ...(diagnosis ? { shortfallMm: Math.round(diagnosis.shortfallMm) } : {}),
        reason: diagnosis ? `lacks ${Math.round(diagnosis.shortfallMm)} mm of fall (${diagnosis.lowerReason ?? 'network level'})` : 'network infeasible',
      });
      removeUnit(net, unitId);
      const refreshed = upstreamUnitsByNode(net);
      base.upstreamUnits = refreshed;
      base.sizes = sizeNetwork(net, settings, refreshed, sizeFloors);
      solved = solveNetwork(net, base);
    }
    if ('failure' in solved || !net.units.length) return;

    // Refrigerant crossings: hold each window below, else above, else propose a hop.
    const crossings: CondensateCrossing[] = [];
    // Far end of each edge first: a split always lands between the edge's up node
    // and the windows already inserted further downstream.
    const unitPorts = new Map(net.units.map((unit) => [unit.plan.source.unitId, unit.plan.source.point]));
    // (A drain drawn by hand near a body is not held off it: only one over it in plan.)
    const lowBodies = overLowBodies ? findLowBodyWindows(net, environment.obstacles, base.sizes, settings, options.fixedNetwork ? 0 : DRAIN_GAP_MM) : [];
    const windows = mergeCrossingWindows([...findCrossingWindows(net, coordinatedServices, base.sizes, settings, unitPorts), ...lowBodies])
      .sort((a, b) => a.upId.localeCompare(b.upId) || b.t1 - a.t1);
    const initial = solved.solution;
    // Every window is split into its run first (far end of each edge first, as above); then they are judged as the
    // drain meets them, from the outlets down: a crossing nearer the outlet holds the drain down for those after it,
    // and nothing further on is given its side first (a body passed over there could leave no way under the line).
    const placed: Array<{ window: CrossingWindow; ids: string[]; key: string; elementIds: string[]; currentZ: number }> = [];
    for (const window of windows) {
      const up = net.nodes.get(window.upId);
      if (!up?.down) continue;
      const { a, b } = window;
      const p1 = { x: a.x + (b.x - a.x) * window.t1, y: a.y + (b.y - a.y) * window.t1 };
      const p2 = { x: a.x + (b.x - a.x) * window.t2, y: a.y + (b.y - a.y) * window.t2 };
      const elementIds = [...new Set(window.services.map((service) => service.elementId))].sort();
      const key = `${elementIds.join('+')}@${Math.round(window.point.x / 50)},${Math.round(window.point.y / 50)}`;
      const first = net.split(up.id, p1, 'crossing');
      const second = distance(p1, p2) > 1 ? net.split(first, p2, 'crossing') : first;
      const ids = first === second ? [first] : [first, second];
      const currentZ = (() => {
        const zUp = initial.zHigh.get(up.id) ?? 0;
        const zDown = initial.zHigh.get(window.downId) ?? zUp;
        return zUp + (zDown - zUp) * ((window.t1 + window.t2) / 2);
      })();
      placed.push({ window, ids, key, elementIds, currentZ });
    }
    const toOutfall = (id: string) => {
      let length = 0;
      for (let node = net.nodes.get(id); node?.down; node = net.nodes.get(node.down)) length += distance(node.point, net.nodes.get(node.down)!.point);
      return length;
    };
    const fromOutlets = placed.map((entry) => ({ entry, reach: toOutfall(entry.ids[0]!) }))
      .sort((left, right) => right.reach - left.reach).map(({ entry }) => entry);
    /** The crossings judged from the outlets down; `aboveFirst`: each passed over where it can, before under. */
    const resolveCrossings = (aboveFirst: boolean) => {
    for (const { window, ids, key, elementIds, currentZ } of fromOutlets) {
      const includesDrain = window.services.some((service) => service.service === 'drain');
      const includesBody = window.services.some((service) => service.service === 'duct' || service.service === 'kit');
      const serviceKind = window.services.every((service) => service.service === 'drain') ? 'drain'
        : window.services.every((service) => service.service === 'duct') ? 'duct'
          : window.services.every((service) => service.service === 'kit') ? 'branch kit'
            : includesDrain || includesBody ? 'service' : 'refrigerant';
      const serviceLabel = elementIds.length > 1 ? `${serviceKind} runs ${elementIds.join(', ')}` : `${serviceKind} ${elementIds[0]}`;
      const below = window.zMin - window.requiredMm;
      const above = window.zMax + window.requiredMm;
      const tryBound = (bound: { upper?: number; lower?: number; reason: string }) => {
        for (const id of ids) {
          const node = net.nodes.get(id)!;
          node.upper = bound.upper;
          node.lower = bound.lower;
          node.upperReason = bound.upper !== undefined ? bound.reason : undefined;
          node.lowerReason = bound.lower !== undefined ? bound.reason : undefined;
          node.crossingKey = key;
        }
        base.upstreamUnits = upstreamUnitsByNode(net);
        const attempt = solveNetwork(net, base);
        if ('failure' in attempt) return false;
        solved = attempt;
        return true;
      };
      // Lines at two levels in one window (a unit's connection at its port's level over a main lower down): the drain may
      // thread between them, over the lower and under the upper, each by its own gap.
      const threaded = includesBody || elementIds.length < 2 ? null : (() => {
        const bands = elementIds.map((elementId) => {
          const lines = window.services.filter((service) => service.elementId === elementId);
          const zs = lines.flatMap((service) => [service.a.z, service.b.z]);
          return { elementId, zMin: Math.min(...zs), zMax: Math.max(...zs),
            needMm: window.condensateRadiusMm + Math.max(...lines.map((service) => service.radiusMm)) + settings.refrigerantClearanceMm };
        }).sort((left, right) => left.zMin - right.zMin);
        for (let split = 1; split < bands.length; split += 1) {
          const under = bands.slice(0, split);
          const over = bands.slice(split);
          const lower = Math.max(...under.map((band) => band.zMax + band.needMm));
          const upper = Math.min(...over.map((band) => band.zMin - band.needMm));
          if (lower <= upper) return { under, over, lower, upper };
        }
        return null;
      })();
      let relation: CondensateCrossing['relation'];
      let between: NonNullable<typeof threaded> | null = null;
      const preferAbove = aboveFirst || currentZ >= above - 1e-6;
      if (!preferAbove && tryBound({ upper: below, reason: `below ${serviceLabel}` })) relation = 'below';
      else if (tryBound({ lower: above, reason: `above ${serviceLabel}` })) relation = 'above';
      else if (tryBound({ upper: below, reason: `below ${serviceLabel}` })) relation = 'below';
      else if (threaded && tryBound({ lower: threaded.lower, upper: threaded.upper, reason: `between ${serviceLabel}` })) {
        relation = 'above';
        between = threaded;
      } else {
        tryBound({ reason: '' });
        for (const id of ids) {
          const node = net.nodes.get(id)!;
          delete node.upper;
          delete node.lower;
        }
        base.upstreamUnits = upstreamUnitsByNode(net);
        const reset = solveNetwork(net, base);
        if (!('failure' in reset)) solved = reset;
        // Gravity drains cannot take a refrigerant hop, including a merged
        // crossing window containing both a drain and refrigerant lines; a duct cannot hop at all.
        relation = includesDrain || includesBody ? 'unresolved' : 'hop';
      }
      const zHere = (() => {
        const zs = ids.map((id) => (solved as NetworkSolveResult).solution.zHigh.get(id) ?? currentZ);
        return zs.reduce((sum, z) => sum + z, 0) / zs.length;
      })();
      if (between) {
        // Threaded between: over the lower lines, under the upper ones (a crossing each way).
        for (const [bands, side] of [[between.under, 'above'], [between.over, 'below']] as const) {
          const ids = bands.map((band) => band.elementId).sort();
          crossings.push({
            key: `${ids.join('+')}@${Math.round(window.point.x / 50)},${Math.round(window.point.y / 50)}`,
            serviceElementId: ids[0]!,
            serviceElementIds: ids,
            point: window.point,
            relation: side,
            condensateZ: zHere,
            serviceZMin: Math.min(...bands.map((band) => band.zMin)),
            serviceZMax: Math.max(...bands.map((band) => band.zMax)),
            requiredClearanceMm: Math.max(...bands.map((band) => band.needMm)),
            networkId: net.networkId,
          });
        }
      } else {
        crossings.push({
          key,
          serviceElementId: elementIds[0]!,
          serviceElementIds: elementIds,
          point: window.point,
          relation,
          condensateZ: zHere,
          serviceZMin: window.zMin,
          serviceZMax: window.zMax,
          requiredClearanceMm: window.requiredMm,
          networkId: net.networkId,
          ...(serviceKind === 'duct' || serviceKind === 'branch kit' ? { overBody: true } : {}),
        });
      }
      if (relation === 'hop') {
        // One hop per refrigerant line in the window; each clears the drain by its own radius.
        for (const elementId of elementIds) {
          const lines = window.services.filter((service) => service.elementId === elementId);
          const serviceRadius = Math.max(...lines.map((service) => service.radiusMm));
          const requiredCentrelineZ = zHere + window.condensateRadiusMm + serviceRadius + settings.refrigerantClearanceMm;
          // The hop sits on THIS line: project the window point onto it (a pair is ~60 mm apart).
          const onLine = lines
            .map((service) => closestOnSegment(window.point, service.a, service.b).point)
            .sort((left, right) => distance(left, window.point) - distance(right, window.point))[0] ?? window.point;
          const proposal: RefrigerantHopProposal = {
            key: `${elementId}@${Math.round(window.point.x / 50)},${Math.round(window.point.y / 50)}`,
            refrigerantElementId: elementId,
            point: { x: onLine.x, y: onLine.y },
            networkId: net.networkId,
            condensateZ: zHere,
            requiredCentrelineZ,
            halfWindowMm: window.requiredMm,
            withinSoffit: requiredCentrelineZ + serviceRadius <= environment.envelope.soffitMm,
          };
          plan.hopProposals.push(proposal);
          if (!proposal.withinSoffit) {
            issues.push(`Condensate crosses refrigerant ${elementId} with no room to pass: the refrigerant cannot hop over within the soffit.`);
          }
        }
      }
    }
    };
    // A hop its line cannot make (no straight for it; or a gas main laid lower than its units, whose rise and fall would
    // hold oil: Auto route refuses that, condensateEnvironment.ts) is worse than a drain kept higher on its pump's lift.
    // Where the first answer (each crossing passed under where it could, from the outlets down) leaves one, the crossings
    // are judged again passing over first; the answer with fewer such hops is kept, the first on a tie.
    const hopCanStand = (proposal: RefrigerantHopProposal) => {
      const stretches = environment.services.find((service) => service.elementId === proposal.refrigerantElementId && service.hopStretches)?.hopStretches;
      return !stretches || stretches.some(({ a, b }) => pointToSegmentDistance(proposal.point, a, b) <= 5);
    };
    const hopsFrom = plan.hopProposals.length;
    const issuesFrom = issues.length;
    const unsolved = solved;
    const unmakeable = () => plan.hopProposals.slice(hopsFrom).filter((proposal) => !hopCanStand(proposal)).length;
    resolveCrossings(false);
    const firstUnmakeable = unmakeable();
    if (firstUnmakeable > 0) {
      const windowIds = placed.flatMap((entry) => entry.ids);
      const first = { crossings: [...crossings], hops: plan.hopProposals.slice(hopsFrom), issues: issues.slice(issuesFrom), solved,
        bounds: windowIds.map((id) => {
          const node = net.nodes.get(id)!;
          return { id, upper: node.upper, lower: node.lower, upperReason: node.upperReason, lowerReason: node.lowerReason, crossingKey: node.crossingKey };
        }) };
      const clear = () => {
        crossings.length = 0;
        plan.hopProposals.length = hopsFrom;
        issues.length = issuesFrom;
        for (const id of windowIds) {
          const node = net.nodes.get(id)!;
          delete node.upper; delete node.lower; delete node.upperReason; delete node.lowerReason; delete node.crossingKey;
        }
      };
      clear();
      solved = unsolved;
      base.upstreamUnits = upstreamUnitsByNode(net);
      resolveCrossings(true);
      if (unmakeable() >= firstUnmakeable) {
        clear();
        crossings.push(...first.crossings);
        plan.hopProposals.push(...first.hops);
        issues.push(...first.issues);
        for (const bound of first.bounds) {
          const node = net.nodes.get(bound.id)!;
          node.upper = bound.upper; node.lower = bound.lower; node.upperReason = bound.upperReason; node.lowerReason = bound.lowerReason;
          node.crossingKey = bound.crossingKey;
        }
        solved = first.solved;
        base.upstreamUnits = upstreamUnitsByNode(net);
      }
    }

    // Write the solved profile back onto the nodes.
    // `tryBound` only ever stores feasible solves, so this is a solved network.
    const final = solved as NetworkSolveResult;
    // Head margin = how far each point sits above the lowest profile that still
    // meets the MINIMUM fall — i.e. the spare head after the design uses its
    // steeper fall, not the (zero) slack against the chosen fall.
    const atMinimum = solveProfile(buildProfileNodes(net, {
      ...base, lifts: final.lifts, slopes: new Map(), defaultSlope: settings.minSlopePercent,
    }));
    for (const node of net.nodes.values()) {
      node.z = final.solution.zHigh.get(node.id) ?? 0;
      node.slackMm = Math.max(0, node.z - (atMinimum.zLow.get(node.id) ?? node.z));
    }
    const slopes = new Map<string, number>();
    for (const node of net.nodes.values()) {
      if (node.edge === 'run' || node.edge === 'stub') slopes.set(node.id, final.slopes.get(node.id) ?? final.mainSlope);
    }
    const feasible = !crossings.some((crossing) => crossing.relation === 'unresolved')
      && !plan.hopProposals.some((proposal) => proposal.networkId === net.networkId && !proposal.withinSoffit);
    if (!feasible) issues.push(`${net.sink.label}: a service crossing has no feasible clearance; move the route or change the available level before applying.`);
    const solvedUnits: SolvedUnit[] = net.units.map((unit) => {
      const lift = final.lifts.get(unit.plan.source.unitId) ?? 0;
      const pumped = unit.plan.pumped && lift > 0;
      const root = net.nodes.get(net.dropTopId)!;
      const top = net.nodes.get(pumped ? unit.liftTopId : unit.portId)!;
      plan.perUnit.push({
        unitId: unit.plan.source.unitId,
        label: unit.plan.source.label,
        gullyId: net.sink.gullyId,
        status: feasible ? pumped ? 'pumped' : 'gravity' : 'infeasible',
        ...(!feasible ? { reason: 'a service crossing has no feasible clearance' } : {}),
        lengthMm: unit.routeLengthMm,
        fallUsedMm: Math.max(0, top.z - root.z),
        headMarginMm: Math.max(0, net.nodes.get(unit.liftTopId)!.slackMm),
        liftMm: Math.round(lift),
      });
      return {
        source: unit.plan.source,
        portId: unit.portId,
        stubId: unit.stubId,
        liftTopId: unit.liftTopId,
        pumped,
        liftMm: lift,
        trap: settings.trapNegativePressureUnits && unit.plan.source.negativePressure && !pumped,
        routeLengthMm: unit.routeLengthMm,
      };
    });
    plan.networks.push({
      networkId: net.networkId,
      sink: net.sink,
      exposed,
      nodes: net.nodes,
      rootId: net.rootId,
      dropTopId: net.dropTopId,
      units: solvedUnits,
      slopes,
      sizes: base.sizes,
      upstreamUnits: base.upstreamUnits,
      mainSlopePercent: final.mainSlope,
      wallCrossings: net.wallCrossings,
      crossings,
      feasible,
    });
    for (const node of net.nodes.values()) {
      if (!node.down || node.edge === 'none') continue;
      const down = net.nodes.get(node.down);
      if (!down) continue;
      const radiusMm = radiusOf(base.sizes.get(node.id) ?? DEFAULT_NOMINAL, settings);
      const service: ServiceSegment = {
        elementId: `${net.networkId}:${node.id}`, service: 'drain',
        a: { ...node.point, z: node.z }, b: { ...down.point, z: down.z }, radiusMm,
        connectedUnitIds: [],
      };
      coordinatedServices.push(service);
      if (distance(service.a, service.b) > 1) router.services.push({
        id: service.elementId, a: service.a, b: service.b,
        halfWidthMm: radiusMm + defaultRadius + settings.refrigerantClearanceMm,
      });
    }
  }

  function removeUnit(net: NetBuilder, unitId: string) {
    const unit = net.units.find((candidate) => candidate.plan.source.unitId === unitId);
    if (!unit) return;
    const upstream = upstreamUnitsByNode(net);
    // Delete the nodes only this unit drains through.
    for (const [id, units] of upstream) {
      if (units.length === 1 && units[0] === unitId) net.nodes.delete(id);
    }
    // Merge junctions left with a single inflow back into plain vertices.
    for (const node of [...net.nodes.values()]) {
      if (node.kind !== 'junction') continue;
      const inflow = net.upstreamOf(node.id);
      if (inflow.length === 1) {
        const upNode = net.nodes.get(inflow[0]!)!;
        if (upNode.edge === 'join') {
          upNode.edge = 'run';
          upNode.kind = 'vertex';
        }
        node.kind = 'vertex';
      }
    }
    // A drop top left with a single branch-end inflow becomes a plain run end.
    for (const id of net.upstreamOf(net.dropTopId)) {
      const node = net.nodes.get(id)!;
      if (net.upstreamOf(net.dropTopId).length === 1 && node.edge === 'join') {
        node.edge = 'run';
        node.kind = 'vertex';
      }
    }
    net.units = net.units.filter((candidate) => candidate.plan.source.unitId !== unitId);
  }
}

export { buildCondensateEnvironment };

/**
 * A split system's refrigerant lines, as Auto route lays them (16 November 2026): each circuit's suction and liquid
 * line from the condensing unit's service valves to the air handler's coil connections, as site practice runs them.
 *
 *  - A band of lines side by side on stands over the roof (or low over the ground), round the units and their supports
 *    on it and never off it: each circuit's suction and liquid, a two-circuit system's four, a lane each.
 *  - Each line off its own lane at either end, so none passes through another: straight out of its valve (the lower
 *    valve's line coming down nearer the unit, the other passing over it) and down onto its lane; at an upright air
 *    handler, down through the roof beside it and straight into its connection (the highest connection's line coming
 *    down nearest it); hung, its lane over its connection and the line straight down onto it.
 *  - Sized from the maker's table by the run's length and its equivalent length (its bends added), within its limits:
 *    its longest runs; the condensing unit no more than 60 m above its air handler, its suction riser no larger than the
 *    maker allows (else a speed riser); the air handler above it by no more than the band's lift (a larger liquid line
 *    where the maker allows one).
 *  - Insulated (closed-cell, 19 mm: the suction as the maker asks, the liquid too over a hot roof).
 *  - Said with it: a filter drier and a sight glass in each liquid line at the coil, a liquid-line solenoid valve past
 *    the maker's length, an oil trap at the foot of a suction riser.
 *
 * The lines are refrigerant pipes (drawn, edited, clash-checked and billed as any), each on its own 3D path, marked as
 * a split system's (`properties.splitLine`): the VRF checks leave them out. A system whose lines were edited by hand or
 * locked keeps them.
 *
 * PURE: the scene and the roofs' outlines in.
 */
import { splitLineSizes, type SplitCondensingUnitSpecification, type SplitPipingBand } from '../../../../data/splitSystemSpecifications';
import type { HvacElement, Point2D } from '../../../../types';
import { findObstacleAwareOrthogonalRoute, type OrthogonalRouteObstacle } from '../obstacleAwareOrthogonalRoute';
import { packagedBaseTopMm } from '../packaged/packagedPlacement';
import { clearanceObstacles, unitClearanceZones } from '../packaged/unitClearances';
import { isPipeRouteLocked, ownedElementSignature } from '../pipeEditRetention';
import { attachPipeRoute3dToElements } from '../pipeRoute3d';
import { getActivePipeRoutingSettings } from '../pipeRoutingSettings';
import { buildRefrigerantPipeElements, buildUnitPortBundleConnection } from '../refrigerantPipePairModel';

import { isSplitLineElement } from './splitLineMark';
import { splitCounterpart, splitSystemTagOf } from './splitPairing';
import { airHandlerModel, condensingUnitModel, condensingUnitStand, splitCondensingUnitSpecFor, splitUnitPipeSockets, type SplitPipeSocket } from './splitUnitModel';

type V3 = { x: number; y: number; z: number };

/** A split line's mark: its system, circuit and line, its two units, and its signature as laid (a field edit changes it). */
export interface SplitLineOwnership {
  version: 1;
  tag: string;
  circuit: 1 | 2;
  line: 'suction' | 'liquid';
  condensingUnitId: string;
  airHandlerId: string;
  signature: string;
}

export interface SplitLineCircuitResult {
  circuit: 1 | 2;
  linearM: number;
  equivalentM: number;
  suction: { odIn: string; odMm: number };
  liquid: { odIn: string; odMm: number };
  /** The condensing unit above its air handler (+), below it (−), m. */
  riseM: number;
  notes: string[];
}

export interface SplitLineSystemResult {
  tag: string;
  condensingUnitId: string;
  airHandlerId: string;
  status: 'routed' | 'kept' | 'failed';
  circuits: SplitLineCircuitResult[];
  reason?: string;
}

export interface SplitLinePlan {
  elementsToAdd: HvacElement[];
  removeElementIds: string[];
  systems: SplitLineSystemResult[];
  issues: string[];
}

export interface SplitLineOptions {
  /** The roofs' and slabs' outlines (plan rings): a roof run stays on them (across the walls' gaps between a slab's rings). */
  roofOutlines?: readonly Point2D[][];
  /** Only the systems of these units (else every paired system). */
  unitIds?: readonly string[];
  idFactory?: (prefix: string) => string;
}

/** Out of the valves before the lines may come down: the valves' access and the lines' first bends (mm). */
const VALVE_CLEAR_MM = 400;
/** The lines' centres over a roof on their stands, and over the ground on their supports (mm). */
export const SPLIT_ROOF_RUN_MM = 300;
const GROUND_RUN_MM = 300;
/** Beside an upright air handler's connections: where the line nearest it comes down through the roof (mm). */
const AIR_HANDLER_APPROACH_MM = 600;
/** The shortest straight between two of a line's bends: the two elbows and a clamp between them (mm). */
const MIN_LEG_MM = 100;
/** The outermost line's clearance off what stands on the roof, and the corridor's least bend radius in plan (mm). */
const ROUTE_CLEARANCE_MM = 100;
const ROUTE_BEND_MM = 150;
/** Closed-cell insulation on both lines (mm). */
const INSULATION_MM = 19;
/**
 * A short-radius elbow's equivalent length by tube OD (m): planning values from the usual fitting-loss tables, until
 * the maker's own are loaded. The suction line's bends govern the equivalent length.
 */
const ELBOW_EQUIVALENT_M: ReadonlyArray<{ odMm: number; m: number }> = [
  { odMm: 9.53, m: 0.3 }, { odMm: 12.7, m: 0.43 }, { odMm: 15.88, m: 0.49 }, { odMm: 19.05, m: 0.55 }, { odMm: 22.23, m: 0.61 },
  { odMm: 28.58, m: 0.79 }, { odMm: 34.93, m: 1.0 }, { odMm: 41.28, m: 1.22 }, { odMm: 53.98, m: 1.52 },
];

function rotate(point: Point2D, deg: number): Point2D {
  const r = (deg * Math.PI) / 180;
  return { x: point.x * Math.cos(r) - point.y * Math.sin(r), y: point.x * Math.sin(r) + point.y * Math.cos(r) };
}

function centreOf(element: Pick<HvacElement, 'position' | 'width' | 'depth'>): Point2D {
  return { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 };
}

function footprintBox(element: Pick<HvacElement, 'position' | 'width' | 'depth' | 'rotation'>, growMm = 0): OrthogonalRouteObstacle {
  const c = centreOf(element);
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    const turned = rotate({ x: sx! * (element.width / 2 + growMm), y: sy! * (element.depth / 2 + growMm) }, element.rotation ?? 0);
    return { x: c.x + turned.x, y: c.y + turned.y };
  });
  return {
    minX: Math.min(...corners.map((p) => p.x)), minY: Math.min(...corners.map((p) => p.y)),
    maxX: Math.max(...corners.map((p) => p.x)), maxY: Math.max(...corners.map((p) => p.y)),
  };
}

/** A slab made over rooms has a ring per room, a wall's width apart: a point this near one is on the roof (mm). */
const ROOF_GAP_MM = 300;

/** The plan distance from a point to a ring's edges (mm). */
function distanceToRing(point: Point2D, ring: readonly Point2D[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const ab = { x: b.x - a.x, y: b.y - a.y };
    const length2 = ab.x * ab.x + ab.y * ab.y;
    const t = length2 > 0 ? Math.max(0, Math.min(1, ((point.x - a.x) * ab.x + (point.y - a.y) * ab.y) / length2)) : 0;
    best = Math.min(best, Math.hypot(point.x - (a.x + ab.x * t), point.y - (a.y + ab.y * t)));
  }
  return best;
}

/** On the roof: inside one of its rings, or across a wall's gap between two. */
function onRoof(point: Point2D, rings: readonly (readonly Point2D[])[]): boolean {
  return rings.some((ring) => pointInRing(point, ring)) || rings.some((ring) => distanceToRing(point, ring) <= ROOF_GAP_MM);
}

/** Every point of a route's legs on the roof (each leg sampled). */
function routeOnRoof(points: readonly Point2D[], rings: readonly (readonly Point2D[])[]): boolean {
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!;
    const b = points[index]!;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 150));
    for (let step = 0; step <= steps; step += 1) {
      if (!onRoof({ x: a.x + ((b.x - a.x) * step) / steps, y: a.y + ((b.y - a.y) * step) / steps }, rings)) return false;
    }
  }
  return true;
}

function pointInRing(point: Point2D, ring: readonly Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i]!;
    const b = ring[j]!;
    if ((a.y > point.y) !== (b.y > point.y) && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

const inBox = (point: Point2D, box: OrthogonalRouteObstacle, marginMm: number) =>
  point.x > box.minX - marginMm && point.x < box.maxX + marginMm && point.y > box.minY - marginMm && point.y < box.maxY + marginMm;

/** A refrigerant pipe laid by this planner, and its mark. */
export function splitLineOf(element: Pick<HvacElement, 'type' | 'properties'>): SplitLineOwnership | null {
  if (element.type !== 'refrigerant-pipe') return null;
  const value = element.properties?.splitLine as Partial<SplitLineOwnership> | undefined;
  return value?.version === 1 && typeof value.tag === 'string' && typeof value.signature === 'string' ? value as SplitLineOwnership : null;
}

export function isSplitLine(element: Pick<HvacElement, 'type' | 'properties'>): boolean {
  return isSplitLineElement(element) && splitLineOf(element) !== null;
}

/** A short-radius elbow's equivalent length for a tube (m): the nearest size's. */
function elbowEquivalentM(odMm: number): number {
  return ELBOW_EQUIVALENT_M.reduce((best, row) => (Math.abs(row.odMm - odMm) < Math.abs(best.odMm - odMm) ? row : best)).m;
}

/** The maker's band for a run: its equivalent length counted with the band's own suction bends (two rounds settle it). */
function bandFor(spec: SplitCondensingUnitSpecification, linearM: number, elbows: number): { band: SplitPipingBand; equivalentM: number } | null {
  let band = splitLineSizes(spec, linearM, linearM);
  for (let round = 0; round < 4 && band; round += 1) {
    const equivalentM = linearM + elbows * elbowEquivalentM(band.suction.odMm);
    const next = splitLineSizes(spec, linearM, equivalentM);
    if (!next) return null;
    if (next.upToLinearM === band.upToLinearM && next.upToEquivalentM === band.upToEquivalentM) return { band: next, equivalentM };
    band = next;
  }
  return band ? { band, equivalentM: linearM + elbows * elbowEquivalentM(band.suction.odMm) } : null;
}

/**
 * A circuit's run as the maker's table reads it, from its suction line's path (the planner's and the checks' one
 * reading): its length, its equivalent length (its bends added) and the band they fall in (null: beyond the table).
 */
export function splitCircuitFigures(spec: SplitCondensingUnitSpecification, suctionPath: readonly V3[]): { linearM: number; equivalentM: number; band: SplitPipingBand | null } {
  const linearM = pathLength(suctionPath) / 1000;
  const elbows = elbowCount(suctionPath);
  const sized = bandFor(spec, linearM, elbows);
  const largest = spec.piping.bands[spec.piping.bands.length - 1]?.suction.odMm ?? 22.23;
  const equivalentM = sized?.equivalentM ?? linearM + elbows * elbowEquivalentM(largest);
  return { linearM: Math.round(linearM * 10) / 10, equivalentM: Math.round(equivalentM * 10) / 10, band: sized?.band ?? null };
}

/** The turns of a 3D polyline (elbows): each change of direction over 20°. */
function elbowCount(points: readonly V3[]): number {
  let count = 0;
  for (let index = 1; index < points.length - 1; index += 1) {
    const a = points[index - 1]!;
    const b = points[index]!;
    const c = points[index + 1]!;
    const u = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
    const v = { x: c.x - b.x, y: c.y - b.y, z: c.z - b.z };
    const lu = Math.hypot(u.x, u.y, u.z);
    const lv = Math.hypot(v.x, v.y, v.z);
    if (lu < 1 || lv < 1) continue;
    const cos = (u.x * v.x + u.y * v.y + u.z * v.z) / (lu * lv);
    if (cos < Math.cos((20 * Math.PI) / 180)) count += 1;
  }
  return count;
}

function dedupe(points: readonly V3[]): V3[] {
  const out: V3[] = [];
  for (const point of points) {
    const last = out[out.length - 1];
    if (last && Math.hypot(point.x - last.x, point.y - last.y, point.z - last.z) < 1) continue;
    out.push(point);
  }
  return out;
}

const leftOf = (d: Point2D): Point2D => ({ x: -d.y + 0, y: d.x + 0 });
const unitOf = (d: Point2D): Point2D => {
  const length = Math.hypot(d.x, d.y) || 1;
  return { x: d.x / length, y: d.y / length };
};
const minus = (a: Point2D, b: Point2D): Point2D => ({ x: a.x - b.x, y: a.y - b.y });
const along = (point: Point2D, direction: Point2D, mm: number): Point2D => ({ x: point.x + direction.x * mm, y: point.y + direction.y * mm });
const dot = (a: Point2D, b: Point2D) => a.x * b.x + a.y * b.y;
const cross = (a: Point2D, b: Point2D) => a.x * b.y - a.y * b.x;
const flat = (point: { x: number; y: number }): Point2D => ({ x: point.x, y: point.y });
/** The nearest of the four plan directions (the router's corridors are square to the plan). */
const cardinal = (d: Point2D): Point2D => (Math.abs(d.x) >= Math.abs(d.y) ? { x: Math.sign(d.x) || 1, y: 0 } : { x: 0, y: Math.sign(d.y) || 1 });
const reverse = (d: Point2D): Point2D => ({ x: -d.x + 0, y: -d.y + 0 });

function planLength(points: readonly Point2D[]): number {
  return points.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.x - points[index]!.x, point.y - points[index]!.y), 0);
}

function pathLength(points: readonly V3[]): number {
  return points.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.x - points[index]!.x, point.y - points[index]!.y, point.z - points[index]!.z), 0);
}

/** An orthogonal route moved sideways by `distanceMm` (+: to its left), its corners where the moved legs meet. */
function offsetRoute(points: readonly Point2D[], distanceMm: number): Point2D[] {
  if (points.length < 2) return points.map((point) => ({ ...point }));
  const normals = points.slice(1).map((point, index) => leftOf(unitOf(minus(point, points[index]!))));
  return points.map((point, index) => {
    const before = normals[index - 1];
    const after = normals[index];
    const n = !before ? after! : !after ? before : Math.abs(dot(before, after)) > 0.99 ? before : { x: before.x + after.x, y: before.y + after.y };
    return along(point, n, distanceMm);
  });
}

/** Lays every paired split system's lines in scope (each circuit a pair), or says why one cannot be laid. */
export function planSplitLines(scene: readonly HvacElement[], options: SplitLineOptions = {}): SplitLinePlan {
  const plan: SplitLinePlan = { elementsToAdd: [], removeElementIds: [], systems: [], issues: [] };
  const scope = options.unitIds ? new Set(options.unitIds) : null;
  let counter = 0;
  const salt = Math.random().toString(36).slice(2, 7);
  const idFactory = options.idFactory ?? ((prefix: string) => `${prefix}-${salt}${(counter += 1).toString(36)}`);
  const label = (element: HvacElement) => element.label || element.modelLabel || element.id;
  for (const cu of scene.filter((element) => element.type === 'condensing-unit')) {
    const tag = splitSystemTagOf(cu);
    const ahu = splitCounterpart(cu, scene);
    if (!tag || !ahu) {
      if (!scope || scope.has(cu.id)) plan.issues.push(`${label(cu)}: no air handler is paired with it, so it has no lines: place its air handler, or pair one on its card.`);
      continue;
    }
    if (scope && !scope.has(cu.id) && !scope.has(ahu.id)) continue;
    const earlier = scene.filter((element) => splitLineOf(element)?.tag === tag);
    const edited = earlier.filter((element) => isPipeRouteLocked(element) || ownedElementSignature(element, 'splitLine') !== splitLineOf(element)!.signature);
    const base = { tag, condensingUnitId: cu.id, airHandlerId: ahu.id };
    if (edited.length) {
      plan.systems.push({ ...base, status: 'kept', circuits: [], reason: `${tag}'s lines were edited by hand or locked: kept as they are.` });
      continue;
    }
    const spec = splitCondensingUnitSpecFor(cu);
    if (!spec) {
      plan.systems.push({ ...base, status: 'failed', circuits: [], reason: `${label(cu)} has no maker data to size its lines from.` });
      continue;
    }
    const made = layLines(scene, cu, ahu, tag, spec, options, idFactory);
    if (made.reason) {
      plan.systems.push({ ...base, status: 'failed', circuits: made.circuits, reason: made.reason });
      plan.issues.push(`${tag}: ${made.reason}`);
      continue;
    }
    plan.removeElementIds.push(...earlier.map((element) => element.id));
    plan.elementsToAdd.push(...made.elements);
    plan.systems.push({ ...base, status: 'routed', circuits: made.circuits });
    for (const circuit of made.circuits) {
      for (const note of circuit.notes) plan.issues.push(`${tag} circuit ${circuit.circuit}: ${note}`);
    }
  }
  return plan;
}

/** One of a system's lines: its circuit, which line, and the stub it leaves and the one it reaches. */
interface LineDraft {
  circuit: 1 | 2;
  line: 'suction' | 'liquid';
  valve: SplitPipeSocket;
  connection: SplitPipeSocket;
}

/**
 * The lanes, centre to centre: the largest insulated tubes the maker's table gives (so a longer run's sizes still
 * fit) and the drawing's gap between a pair's lines (mm).
 */
function laneSpacingMm(spec: SplitCondensingUnitSpecification): number {
  const suction = Math.max(...spec.piping.bands.map((band) => band.suction.odMm));
  const liquid = Math.max(...spec.piping.bands.map((band) => Math.max(band.liquid.odMm, band.liquidLarger?.odMm ?? 0)));
  return (suction + liquid) / 2 + 2 * INSULATION_MM + getActivePipeRoutingSettings().defaultPipeGapMm;
}

/**
 * One system's lines as a band of lanes along one corridor over the roof, each line off its own lane at either end.
 *
 * The corridor leaves the valves' side sideways, so each line can come straight out of its valve and down onto its
 * lane, and comes to the air handler along its connections' face (hung: across the line of its connections), so each
 * comes off its lane straight in (or down). Where the lanes lie at the air handler is fixed by its connections
 * (upright: the highest connection's lane nearest it, so a line coming in never passes through another's riser; hung:
 * each lane over its connection); at the condensing unit, the line from the lower valve must then come down nearer the
 * unit, so the other passes over its riser. Of the corridors tried (either way out of the valves' side, either way
 * along the air handler), the shortest that keeps that order at both ends, its lanes square, long enough between
 * their bends for the elbows and on the roof.
 */
function layLines(scene: readonly HvacElement[], cu: HvacElement, ahu: HvacElement, tag: string, spec: SplitCondensingUnitSpecification,
  options: SplitLineOptions, idFactory: (prefix: string) => string): { elements: HvacElement[]; circuits: SplitLineCircuitResult[]; reason?: string } {
  const circuits = Math.min(condensingUnitModel(cu).circuits, airHandlerModel(ahu).circuits);
  const valves = splitUnitPipeSockets(cu);
  const connections = splitUnitPipeSockets(ahu);
  const drafts: LineDraft[] = [];
  for (const circuit of ([1, 2] as const).slice(0, circuits)) {
    for (const line of ['suction', 'liquid'] as const) {
      const valve = valves.find((socket) => socket.circuit === circuit && socket.line === line);
      const connection = connections.find((socket) => socket.circuit === circuit && socket.line === line);
      if (!valve || !connection) return { elements: [], circuits: [], reason: 'its units have no stubs to join.' };
      drafts.push({ circuit, line, valve, connection });
    }
  }
  const standsOnRoof = condensingUnitStand(cu) === 'roof';
  const surfaceZ = packagedBaseTopMm(cu);
  const zRun = surfaceZ + (standsOnRoof ? SPLIT_ROOF_RUN_MM : GROUND_RUN_MM);
  // (On a roof: its rings, the condensing unit on one of them; none known, anywhere.)
  const rings = standsOnRoof && options.roofOutlines?.length ? options.roofOutlines.filter((candidate) => candidate.length >= 3) : null;
  const nCu = cardinal(flat(drafts[0]!.valve.normal));
  const tCu = leftOf(nCu);
  const fromAbove = drafts[0]!.connection.normal.z > 0.5;
  const nA = fromAbove ? null : cardinal(flat(drafts[0]!.connection.normal));
  const middle = (points: readonly Point2D[]): Point2D => ({
    x: points.reduce((sum, point) => sum + point.x, 0) / points.length, y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
  });
  const pCu = middle(drafts.map((draft) => flat(draft.valve.point)));
  const pA = middle(drafts.map((draft) => flat(draft.connection.point)));
  const spacing = laneSpacingMm(spec);
  // Hung: the line its connections lie on (each lane comes in across it, over its own).
  const connectionLine = fromAbove ? cardinal(minus(flat(drafts[0]!.connection.point), flat(drafts[1]!.connection.point))) : null;
  // Each lane at the air handler, from the middle of them: upright, out from it (the highest connection's nearest it, a
  // lane's width apart); hung, along its connections' line, over its own.
  const byHeight = [...drafts].sort((a, b) => b.connection.point.z - a.connection.point.z);
  const positions = drafts.map((draft) => (connectionLine
    ? dot(minus(flat(draft.connection.point), pA), connectionLine)
    : (byHeight.indexOf(draft) - (drafts.length - 1) / 2) * spacing));
  const maxOffset = Math.max(...positions.map(Math.abs));
  // The corridor keeps the outermost lane clear by the route's clearance, and bends wide enough for every lane's bends.
  const outerRadius = (Math.max(...spec.piping.bands.map((band) => band.suction.odMm)) + 2 * INSULATION_MM) / 2;
  const clearance = ROUTE_CLEARANCE_MM + maxOffset + outerRadius;
  const bend = Math.max(ROUTE_BEND_MM, maxOffset + MIN_LEG_MM / 2);
  const padding = clearance + bend + 10;
  // What stands where the lines run: on a roof, the units and equipment on it (at its level); on the ground, the low
  // equipment; each with its support's footprint round it.
  const obstacles: OrthogonalRouteObstacle[] = scene
    .filter((element) => element.id !== ahu.id && element.width > 0 && element.depth > 0
      && element.type !== 'refrigerant-pipe' && element.type !== 'refrigerant-pipe-pair' && element.type !== 'condensate-pipe' && element.type !== 'duct'
      && (standsOnRoof ? element.elevation >= surfaceZ - 50 : element.elevation < zRun + 1500))
    .map((element) => footprintBox(element, element.type === 'packaged-ac' || element.type === 'condensing-unit' ? 300 : 0));
  // Out of the valves, clear of the condensing unit's own support by the corridor's padding, so it can leave there.
  let reach = VALVE_CLEAR_MM;
  while (reach < VALVE_CLEAR_MM + 3000 && obstacles.some((box) => inBox(along(pCu, nCu, reach), box, padding))) reach += 50;
  const eCu = along(pCu, nCu, reach);
  const eA = fromAbove ? pA : along(pA, nA!, AIR_HANDLER_APPROACH_MM + maxOffset);
  const free = obstacles.filter((box) => !inBox(eCu, box, padding) && !inBox(eA, box, padding));
  // A riser may stand along a lane's first straight past where the lane starts (the valves side by side), and its
  // last straight past where the lane ends (an upright air handler's connections side by side).
  const valveSpread = Math.max(...drafts.map((draft) => Math.abs(dot(minus(flat(draft.valve.point), pCu), tCu))));
  const connectionSpread = nA ? Math.max(...drafts.map((draft) => Math.abs(dot(minus(flat(draft.connection.point), pA), leftOf(nA))))) : 0;

  // The lane of each line along a corridor (its offset, + to the left), if the corridor keeps the order at both ends.
  const laneOffsets = (route: readonly Point2D[]): number[] | null => {
    const u0 = unitOf(minus(route[1]!, route[0]!));
    const uLast = unitOf(minus(route[route.length - 1]!, route[route.length - 2]!));
    const nLast = leftOf(uLast);
    const offsets = positions.map((position) => position * Math.sign(dot(nLast, connectionLine ?? nA!)));
    const towardCu = Math.sign(dot(leftOf(u0), nCu));
    const stubs = offsets.map((offset) => reach + offset * towardCu);
    for (let i = 0; i < drafts.length; i += 1) {
      for (let j = i + 1; j < drafts.length; j += 1) {
        const a = drafts[i]!;
        const b = drafts[j]!;
        if (Math.abs(dot(minus(flat(a.valve.point), flat(b.valve.point)), tCu)) >= spacing) continue;
        // Side by side at the valves: the higher valve's line comes down farther out, over the other's riser.
        const higher = a.valve.point.z - b.valve.point.z;
        if (Math.abs(higher) < 1 || higher * (stubs[i]! - stubs[j]!) <= 0) return null;
      }
    }
    for (const [index, draft] of drafts.entries()) {
      const lane = offsetRoute(route, offsets[index]!);
      const riserCu = along(flat(draft.valve.point), nCu, stubs[index]!);
      const riserA = connectionLine ? flat(draft.connection.point) : along(flat(draft.connection.point), nA!, dot(minus(lane[lane.length - 1]!, flat(draft.connection.point)), nA!));
      const run = [riserCu, ...lane.slice(1, -1), riserA];
      for (let leg = 1; leg < run.length; leg += 1) {
        const direction = unitOf(minus(route[leg]!, route[leg - 1]!));
        const step = minus(run[leg]!, run[leg - 1]!);
        if (Math.abs(cross(step, direction)) > 1 || dot(step, direction) < MIN_LEG_MM) return null;
      }
      if (rings && !routeOnRoof(run, rings)) return null;
    }
    return offsets;
  };

  const across = connectionLine ? leftOf(connectionLine) : leftOf(nA!);
  const search = (avoid: readonly OrthogonalRouteObstacle[]) => {
    let found: { route: Point2D[]; offsets: number[]; length: number } | null = null;
    for (const startDirection of [tCu, reverse(tCu)]) {
      for (const endDirection of [across, reverse(across)]) {
        const corridor = findObstacleAwareOrthogonalRoute({
          start: eCu, end: eA, startDirection, endDirection, startStraightMm: maxOffset + valveSpread + MIN_LEG_MM,
          endStraightMm: maxOffset + connectionSpread + MIN_LEG_MM, bendRadiusMm: bend, obstacles: avoid, clearanceMm: clearance,
          bendPenaltyMm: 1500, maxCandidateChecks: 24,
          ...(rings ? { acceptRoute: (points: readonly Point2D[]) => routeOnRoof(points, rings) } : {}),
        });
        if (!corridor || corridor.points.length < 2) continue;
        const route = corridor.points.map((point) => ({ ...point }));
        const offsets = laneOffsets(route);
        if (!offsets) continue;
        const length = planLength(route);
        if (!found || length < found.length) found = { route, offsets, length };
      }
    }
    return found;
  };
  // The other units' air paths and service spaces where the lines run (packaged/unitClearances.ts): kept clear where
  // the lines can go round them; else crossed, and said.
  const zones = clearanceObstacles(unitClearanceZones(scene).filter((zone) => zone.unit.id !== cu.id && zone.unit.id !== ahu.id
    && Math.abs(zone.surfaceZ - surfaceZ) < 500)).filter((box) => !inBox(eCu, box, padding) && !inBox(eA, box, padding));
  let best = search(zones.length ? [...free, ...zones] : free);
  const crossesClearance = !best && zones.length > 0;
  if (crossesClearance) best = search(free);
  if (!best) {
    return { elements: [], circuits: [], reason: `no way ${standsOnRoof ? 'over the roof' : 'over the ground'} from its condensing unit to its air handler clear of the units ${standsOnRoof ? 'on the roof' : 'round them'}: move one of them.` };
  }

  // Each line's path: out of its valve, down onto its lane, along it, and off it into (or down onto) its connection.
  const { route, offsets } = best;
  const towardCu = Math.sign(dot(leftOf(unitOf(minus(route[1]!, route[0]!))), nCu));
  const uLast = unitOf(minus(route[route.length - 1]!, route[route.length - 2]!));
  const paths = drafts.map((draft, index): V3[] => {
    const lane = offsetRoute(route, offsets[index]!);
    const v = draft.valve.point;
    const c = draft.connection.point;
    const riserCu = along(flat(v), nCu, reach + offsets[index]! * towardCu);
    const riserA = connectionLine ? flat(c) : along(flat(c), nA!, dot(minus(lane[lane.length - 1]!, flat(c)), nA!));
    const tail: V3[] = connectionLine ? [{ ...riserA, z: zRun }, { ...c }] : [{ ...riserA, z: zRun }, { ...riserA, z: c.z }, { ...c }];
    return dedupe([{ ...v }, { ...riserCu, z: v.z }, { ...riserCu, z: zRun }, ...lane.slice(1, -1).map((point) => ({ ...point, z: zRun })), ...tail]);
  });

  const elements: HvacElement[] = [];
  const results: SplitLineCircuitResult[] = [];
  const insulated = (odMm: number) => odMm + 2 * INSULATION_MM;
  for (const circuit of ([1, 2] as const).slice(0, circuits)) {
    const suctionAt = drafts.findIndex((draft) => draft.circuit === circuit && draft.line === 'suction');
    const liquidAt = drafts.findIndex((draft) => draft.circuit === circuit && draft.line === 'liquid');
    const suctionPath = paths[suctionAt]!;
    const linearMm = pathLength(suctionPath);
    const figures = splitCircuitFigures(spec, suctionPath);
    const linearM = figures.linearM;
    if (!figures.band) {
      return { elements: [], circuits: results, reason: `its lines would run ${linearM} m: beyond the maker's table (${spec.piping.maxLinearM} m, ${spec.piping.maxEquivalentM} m equivalent). Bring the condensing unit nearer its air handler.` };
    }
    const sized = { band: figures.band, equivalentM: figures.equivalentM };
    const { valve: vS, connection: cS } = drafts[suctionAt]!;
    const { valve: vL, connection: cL } = drafts[liquidAt]!;
    const riseM = Math.round(((vS.point.z + vL.point.z) / 2 - (cS.point.z + cL.point.z) / 2) / 100) / 10;
    const notes: string[] = [];
    let liquid = sized.band.liquid;
    if (riseM > 0) {
      if (riseM > spec.piping.maxAboveM) {
        return { elements: [], circuits: results, reason: `its condensing unit is ${riseM} m above its air handler: the maker allows ${spec.piping.maxAboveM} m.` };
      }
      if (sized.band.suction.odMm > spec.piping.maxRiserSuctionOdMm + 0.01) {
        notes.push(`the suction rises ${riseM} m: its riser no larger than the maker's ${Math.round(spec.piping.maxRiserSuctionOdMm * 100) / 100} mm OD (a speed riser) for the oil to return.`);
      }
      if (riseM >= 3) notes.push(`an oil trap at the foot of its ${riseM} m suction riser.`);
    } else if (riseM < 0) {
      const lift = -riseM;
      if (lift > sized.band.liquid.maxLiftM) {
        if (sized.band.liquidLarger && lift <= sized.band.liquidLarger.maxLiftM) {
          liquid = sized.band.liquidLarger;
          notes.push(`its air handler is ${lift} m above it: the larger ${liquid.odIn} in. liquid line the maker allows lifts it.`);
        } else {
          return { elements: [], circuits: results, reason: `its air handler is ${lift} m above its condensing unit: the maker allows a ${sized.band.liquid.maxLiftM} m lift for this run.` };
        }
      }
    }
    if (spec.piping.solenoidOverM !== null && linearMm / 1000 > spec.piping.solenoidOverM) {
      notes.push(`a liquid-line solenoid valve at the air handler (its liquid line is over ${spec.piping.solenoidOverM} m).`);
    }
    notes.push('a filter drier and a sight glass in its liquid line at the coil.');
    if (crossesClearance) notes.push('its lines cross another unit\'s air path or service space on the roof: there was no way round it (the design checks show where).');
    const suction = sized.band.suction;
    results.push({ circuit, linearM, equivalentM: Math.round(sized.equivalentM * 10) / 10, suction: { odIn: suction.odIn, odMm: suction.odMm }, liquid: { odIn: liquid.odIn, odMm: liquid.odMm }, riseM, notes });

    // Each line its own pipe on its own path, its ends bound to its stubs.
    const startBundle = buildUnitPortBundleConnection({
      gasPoint: flat(vS.point), liquidPoint: flat(vL.point), direction: nCu,
      gasOuterDiameterMm: insulated(suction.odMm), liquidOuterDiameterMm: insulated(liquid.odMm), gasElevationMm: vS.point.z, liquidElevationMm: vL.point.z,
      sourceElementId: cu.id, sourceBoundsMm: footprintBox(cu),
    });
    const endBundle = buildUnitPortBundleConnection({
      gasPoint: flat(cS.point), liquidPoint: flat(cL.point),
      // (Connections on top: the lines come down onto them; in plan, back the way they came.)
      direction: connectionLine ? reverse(uLast) : nA!,
      gasOuterDiameterMm: insulated(suction.odMm), liquidOuterDiameterMm: insulated(liquid.odMm), gasElevationMm: cS.point.z, liquidElevationMm: cL.point.z,
      sourceElementId: ahu.id, ...(connectionLine ? {} : { sourceBoundsMm: footprintBox(ahu) }),
    });
    for (const index of [suctionAt, liquidAt]) {
      const draft = drafts[index]!;
      const path = paths[index]!;
      const plan = dedupe(path.map((point) => ({ x: point.x, y: point.y, z: 0 }))).map(flat);
      const made = buildRefrigerantPipeElements(plan, {
        lineMode: draft.line === 'suction' ? 'gas' : 'liquid', gasPipeDiameterMm: suction.odMm, liquidPipeDiameterMm: liquid.odMm,
        insulationThicknessMm: INSULATION_MM, segmentMaterialMode: 'hard', bundleId: `split-${tag}-c${circuit}`,
        startBundleConnection: startBundle, endBundleConnection: endBundle,
      });
      for (const laid of attachPipeRoute3dToElements(made, path)) {
        const element = { ...laid, id: idFactory(`split-${draft.line}`), label: `${tag} ${draft.line} C${circuit}`, rotation: 0, properties: { ...(laid.properties ?? {}) } } as HvacElement;
        const mark: SplitLineOwnership = { version: 1, tag, circuit, line: draft.line, condensingUnitId: cu.id, airHandlerId: ahu.id, signature: '' };
        mark.signature = ownedElementSignature(element, 'splitLine');
        element.properties.splitLine = mark;
        elements.push(element);
      }
    }
  }
  return { elements, circuits: results };
}

/** The lines' lengths in words, for a system's card: "SS-1: 12.4 m, 7/8 in. suction, 3/8 in. liquid". */
export function splitLineSummary(result: SplitLineSystemResult): string {
  if (result.status !== 'routed') return `${result.tag}: ${result.reason ?? result.status}`;
  const several = result.circuits.length > 1;
  return `${result.tag}: ${result.circuits.map((circuit) => `${several ? `circuit ${circuit.circuit} ` : ''}${circuit.linearM} m, ${circuit.suction.odIn} in. suction, ${circuit.liquid.odIn} in. liquid`).join('; ')}`;
}

/**
 * Plan router for condensate branches: a heading-aware, multi-target A* on a
 * Hanan grid.
 *
 * Unlike the refrigerant router (point-to-point, uniform costs), a drain
 * branch may end at the termination OR at any admissible station on the
 * network already built, and its costs are those of a drainage installer:
 * length, fittings (bends), wall penetrations, crossings of refrigerant runs,
 * running directly over/under a refrigerant run (discouraged — it hides the
 * drain in plan and complicates hangers) versus running tidily in a parallel
 * corridor lane beside it (encouraged). A target is only accepted when the
 * branch can still fall to it (`acceptTarget`), so the search never commits
 * to a junction the gravity profile cannot reach.
 *
 * Deterministic: grid coordinates are rounded, ties break on insertion order,
 * and the search is bounded by grid and expansion caps.
 */
import type { Point2D } from '../../../../types';
import { BoxIndex, lazyBoxIndex, type PlanBox } from '../spatial/boxIndex';

import { distance, EPS, pointToSegmentDistance as pointToSegmentPlanDistance, segmentIntersection, segmentSegmentDistance, simplifyPolyline } from './condensateGeometry';

export interface RouterBox {
  id: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** Exact rotated source footprint; the bounds above still supply grid stations. */
  oriented?: { centre: Point2D; axis: Point2D; halfLength: number; halfWidth: number };
  /** A low body: a route may pass over it where the drain's centreline can be at or above this level (mm). */
  passOverAtZ?: number;
  /** A branch kit: a route may pass under it or over it, its centreline clear of this height band by `gapMm`. */
  clearBand?: { zMin: number; zMax: number; gapMm: number };
}

export interface RouterWall {
  id: string;
  a: Point2D;
  b: Point2D;
}

/** Plan projection of a refrigerant (or other service) run with its clash half-width. */
export interface RouterServiceLine {
  id: string;
  a: Point2D;
  b: Point2D;
  halfWidthMm: number;
  /** The run's true stretches, for its level where a route crosses it (absent: the level is not judged). */
  segments3d?: ReadonlyArray<{ a: { x: number; y: number; z: number }; b: { x: number; y: number; z: number } }>;
  /**
   * A refrigerant line: it may hop over a drain where its centre can rise this far (mm), by at least `minRiseMm`; with
   * `stretches`, only on them (the drain's `windowMm` either side), not on a port stub, riser or corner.
   */
  hop?: { topMm: number; minRiseMm: number; stretches?: ReadonlyArray<{ a: Point2D; b: Point2D }>; windowMm?: number };
  /** The drain outlets of the units it serves: within `radiusMm` of one a route beside it is not judged (the maker's connection zone). */
  ownZone?: { ports: ReadonlyArray<Point2D>; radiusMm: number };
}

export interface RouterTreeSegment {
  edgeId: string;
  a: Point2D;
  b: Point2D;
  /** Admissible attach interval measured from `a` (junction spacing already applied). */
  minStation: number;
  maxStation: number;
}

export type RouteTarget =
  | { kind: 'sink'; point: Point2D }
  | { kind: 'tree'; edgeId: string; point: Point2D; station: number };

export interface CondensateRouteCosts {
  bendPenaltyMm: number;
  wallPenaltyMm: number;
  crossingPenaltyMm: number;
  /** Fraction of length discounted on a corridor lane beside a service run. */
  corridorBonusRatio: number;
  /** Extra cost per mm of running inside a service run's plan footprint. */
  overlapPenaltyRatio: number;
  junctionPenaltyMm: number;
}

export interface CondensateRouteRequest {
  start: Point2D;
  /** Initial heading (unit vector); snapped to the nearest axis. */
  startHeading: Point2D;
  sink: Point2D | null;
  treeSegments: readonly RouterTreeSegment[];
  obstacles: readonly RouterBox[];
  walls: readonly RouterWall[];
  services: readonly RouterServiceLine[];
  costs: CondensateRouteCosts;
  /** Gravity check at a candidate target given the branch plan length so far, and how far below its best level the route holds it (mm). */
  acceptTarget?: (target: RouteTarget, pathLengthMm: number, heldDownMm?: number) => boolean;
  /** The highest the drain can be after this much of its route (mm): what a low body is judged against. Absent: every body blocks. */
  levelAt?: (pathLengthMm: number) => number;
  marginMm?: number;
  maxGridNodes?: number;
  maxExpandedStates?: number;
}

export interface CondensateRoute {
  points: Point2D[];
  lengthMm: number;
  bends: number;
  cost: number;
  target: RouteTarget;
  wallCrossings: Array<{ wallId: string; point: Point2D }>;
  serviceCrossings: Array<{ serviceId: string; point: Point2D }>;
  /** False when no target passed `acceptTarget`; the cheapest rejected route is returned for diagnostics. */
  accepted: boolean;
}

const DIRECTIONS: Point2D[] = [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }];
const ROUND = (value: number) => Math.round(value * 2) / 2;

function snapHeading(direction: Point2D): number {
  let best = 0;
  let bestDot = Number.NEGATIVE_INFINITY;
  DIRECTIONS.forEach((candidate, index) => {
    const value = candidate.x * direction.x + candidate.y * direction.y;
    if (value > bestDot + 1e-9) {
      bestDot = value;
      best = index;
    }
  });
  return best;
}

/**
 * A binary min-heap on (key, insertion order): keys within 1e-9 are equal and the earlier pushed comes first. Its
 * entries live in three parallel arrays (no object per entry: a search pushes hundreds of thousands).
 */
class MinHeap<T> {
  private keys: number[] = [];
  private orders: number[] = [];
  private values: T[] = [];
  private counter = 0;
  get size(): number { return this.keys.length; }
  push(key: number, value: T): void {
    const order = this.counter++;
    let index = this.keys.length;
    this.keys.push(key); this.orders.push(order); this.values.push(value);
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (this.less(this.keys[parent]!, this.orders[parent]!, key, order)) break;
      this.keys[index] = this.keys[parent]!; this.orders[index] = this.orders[parent]!; this.values[index] = this.values[parent]!;
      index = parent;
    }
    this.keys[index] = key; this.orders[index] = order; this.values[index] = value;
  }
  pop(): T | undefined {
    if (!this.keys.length) return undefined;
    const top = this.values[0];
    const lastKey = this.keys.pop()!; const lastOrder = this.orders.pop()!; const lastValue = this.values.pop()!;
    const size = this.keys.length;
    if (size) {
      let index = 0;
      for (;;) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallestKey = lastKey; let smallestOrder = lastOrder;
        let smallestIndex = -1;
        if (left < size && this.less(this.keys[left]!, this.orders[left]!, smallestKey, smallestOrder)) {
          smallestKey = this.keys[left]!; smallestOrder = this.orders[left]!; smallestIndex = left;
        }
        if (right < size && this.less(this.keys[right]!, this.orders[right]!, smallestKey, smallestOrder)) {
          smallestIndex = right;
        }
        if (smallestIndex < 0) break;
        this.keys[index] = this.keys[smallestIndex]!; this.orders[index] = this.orders[smallestIndex]!; this.values[index] = this.values[smallestIndex]!;
        index = smallestIndex;
      }
      this.keys[index] = lastKey; this.orders[index] = lastOrder; this.values[index] = lastValue;
    }
    return top;
  }
  private less(aKey: number, aOrder: number, bKey: number, bOrder: number): boolean {
    return aKey < bKey - 1e-9 || (Math.abs(aKey - bKey) <= 1e-9 && aOrder < bOrder);
  }
}

function insideBox(point: Point2D, box: RouterBox): boolean {
  return point.x > box.minX + EPS && point.x < box.maxX - EPS && point.y > box.minY + EPS && point.y < box.maxY - EPS;
}

/** True when the open axis-aligned segment passes through a box interior. */
function segmentHitsBox(a: Point2D, b: Point2D, box: RouterBox): boolean {
  if (box.oriented) {
    const { centre, axis, halfLength, halfWidth } = box.oriented;
    let enter = 0; let leave = 1;
    for (const [x, y, half] of [[axis.x, axis.y, halfLength], [-axis.y, axis.x, halfWidth]]) {
      const start = (a.x - centre.x) * x! + (a.y - centre.y) * y!;
      const advance = (b.x - a.x) * x! + (b.y - a.y) * y!;
      const extent = half! - EPS;
      if (Math.abs(advance) <= EPS) {
        if (Math.abs(start) >= extent) return false;
        continue;
      }
      const near = (-extent - start) / advance; const far = (extent - start) / advance;
      enter = Math.max(enter, Math.min(near, far));
      leave = Math.min(leave, Math.max(near, far));
      if (leave <= enter + EPS) return false;
    }
    return leave > enter + EPS;
  }
  if (Math.abs(a.y - b.y) <= EPS) {
    const y = a.y;
    if (y <= box.minY + EPS || y >= box.maxY - EPS) return false;
    const lo = Math.min(a.x, b.x);
    const hi = Math.max(a.x, b.x);
    return hi > box.minX + EPS && lo < box.maxX - EPS;
  }
  if (Math.abs(a.x - b.x) <= EPS) {
    const x = a.x;
    if (x <= box.minX + EPS || x >= box.maxX - EPS) return false;
    const lo = Math.min(a.y, b.y);
    const hi = Math.max(a.y, b.y);
    return hi > box.minY + EPS && lo < box.maxY - EPS;
  }
  return insideBox({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, box);
}

function projectStation(point: Point2D, a: Point2D, b: Point2D): { station: number; offset: number } {
  const length = distance(a, b);
  if (length <= EPS) return { station: 0, offset: distance(point, a) };
  const ux = (b.x - a.x) / length;
  const uy = (b.y - a.y) / length;
  const dx = point.x - a.x;
  const dy = point.y - a.y;
  return { station: dx * ux + dy * uy, offset: Math.abs(-dx * uy + dy * ux) };
}

/** A segment's plan box, padded. */
function paddedBox(a: Point2D, b: Point2D, padMm: number): PlanBox {
  return { minX: Math.min(a.x, b.x) - padMm, minY: Math.min(a.y, b.y) - padMm, maxX: Math.max(a.x, b.x) + padMm, maxY: Math.max(a.y, b.y) + padMm };
}

/** Slack on the padded boxes below the tests' own tolerances (0.6 mm on the network, 1 mm for parallel runs). */
const INDEX_SLACK_MM = 2;

/** The walls' index, one per wall list (a network's searches share the list). */
const wallIndexOf = lazyBoxIndex<RouterWall>((wall) => paddedBox(wall.a, wall.b, INDEX_SLACK_MM));

function manhattanToSegment(point: Point2D, a: Point2D, b: Point2D): number {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  const dx = point.x < minX ? minX - point.x : point.x > maxX ? point.x - maxX : 0;
  const dy = point.y < minY ? minY - point.y : point.y > maxY ? point.y - maxY : 0;
  return dx + dy;
}

interface EdgeInfo {
  blocked: boolean;
  /** The level the drain must hold along this edge to pass over the low bodies under it. */
  overZ: number;
  cost: number;
  walls: Array<{ wallId: string; point: Point2D }>;
  crossings: Array<{ serviceId: string; point: Point2D }>;
  /** The levels of what it crosses here, and how far above or below them the drain keeps. */
  levels: Array<{ zMin: number; zMax: number; gapMm: number; hop?: RouterServiceLine['hop'] }>;
}

/** How high a crossed run is where a route crosses it (the stretches within its half width of that point). */
function serviceLevelAt(line: RouterServiceLine, point: Point2D): EdgeInfo['levels'][number] | null {
  if (!line.segments3d) return null;
  let zMin = Number.POSITIVE_INFINITY;
  let zMax = Number.NEGATIVE_INFINITY;
  for (const { a, b } of line.segments3d) {
    if (pointToSegmentPlanDistance(point, a, b) > line.halfWidthMm) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / Math.max(dx * dx + dy * dy, EPS)));
    const planar = dx * dx + dy * dy > EPS;
    const low = planar ? a.z + (b.z - a.z) * t : Math.min(a.z, b.z);
    const high = planar ? low : Math.max(a.z, b.z);
    zMin = Math.min(zMin, low);
    zMax = Math.max(zMax, high);
  }
  return zMin <= zMax ? { zMin, zMax, gapMm: line.halfWidthMm, ...(line.hop && hopStandsAt(line.hop, point) ? { hop: line.hop } : {}) } : null;
}

/**
 * How high a run is where a route passes within its half width without crossing it (alongside it, or stopping short of
 * it): its stretches within that width of the edge. The drain keeps over or under it there; a line cannot hop a drain
 * that runs beside it. Not judged in the connection zone of a unit the run serves.
 */
function serviceLevelNear(line: RouterServiceLine, a: Point2D, b: Point2D): EdgeInfo['levels'][number] | null {
  if (!line.segments3d) return null;
  if (line.ownZone?.ports.some((port) => pointToSegmentPlanDistance(port, a, b) <= line.ownZone!.radiusMm)) return null;
  let zMin = Number.POSITIVE_INFINITY;
  let zMax = Number.NEGATIVE_INFINITY;
  for (const segment of line.segments3d) {
    if (segmentSegmentDistance(a, b, segment.a, segment.b) >= line.halfWidthMm) continue;
    zMin = Math.min(zMin, segment.a.z, segment.b.z);
    zMax = Math.max(zMax, segment.a.z, segment.b.z);
  }
  return zMin <= zMax ? { zMin, zMax, gapMm: line.halfWidthMm } : null;
}

/** How far off its stretches a crossing on a line's plan path is still taken to be on them (the path's tolerance, mm). */
const HOP_STRETCH_TOLERANCE_MM = 40;

/** Whether a line could hop where a route crosses it: on one of its stretches, with the drain's window either side. */
function hopStandsAt(hop: NonNullable<RouterServiceLine['hop']>, point: Point2D): boolean {
  if (!hop.stretches) return true;
  const window = hop.windowMm ?? 0;
  return hop.stretches.some(({ a, b }) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    const along = length > EPS ? ((point.x - a.x) * dx + (point.y - a.y) * dy) / length : 0;
    if (along < window || along > length - window) return false;
    return Math.abs(((point.x - a.x) * dy - (point.y - a.y) * dx) / Math.max(length, EPS)) <= HOP_STRETCH_TOLERANCE_MM;
  });
}

/** The search area's margin round the branch's ends when the caller sets none (mm). */
const LOCAL_MARGIN_MM = 1500;
/** The next margin tried when the local area has no route at all (mm). */
const WIDER_MARGIN_MM = 6000;
/** How many times the grid and search caps grow for a widened search. */
const WIDE_CAP_FACTOR = 3;

/**
 * A branch route. The search covers the branch's ends and a margin. When a
 * caller sets no margin and the local area has no route that can be taken —
 * none at all (ducts or equipment wall it off), or only to places the branch
 * cannot fall into — the search widens: 6 m round the ends, then the whole
 * drawing (every obstacle and wall), with larger caps; a wider area can reach
 * the termination, or a lower place on the network. Failing that, the best
 * route found is returned (one that cannot fall, for its diagnosis).
 */
export function routeCondensateBranch(request: CondensateRouteRequest): CondensateRoute | null {
  const local = searchCondensateBranch(request);
  if (local?.accepted || request.marginMm !== undefined) return local;
  const caps = {
    maxGridNodes: (request.maxGridNodes ?? 40000) * WIDE_CAP_FACTOR,
    maxExpandedStates: (request.maxExpandedStates ?? 120000) * WIDE_CAP_FACTOR,
  };
  const wider = searchCondensateBranch({ ...request, ...caps, marginMm: WIDER_MARGIN_MM });
  if (wider?.accepted) return wider;
  const whole = wholeDrawingMarginMm(request);
  const all = whole > WIDER_MARGIN_MM ? searchCondensateBranch({ ...request, ...caps, marginMm: whole }) : null;
  return all?.accepted ? all : local ?? wider ?? all;
}

/** The margin that brings every obstacle and wall into the search area (mm). */
function wholeDrawingMarginMm(request: CondensateRouteRequest): number {
  const anchors = [request.start, ...(request.sink ? [request.sink] : []), ...request.treeSegments.flatMap((segment) => [segment.a, segment.b])];
  const minX = Math.min(...anchors.map((p) => p.x));
  const maxX = Math.max(...anchors.map((p) => p.x));
  const minY = Math.min(...anchors.map((p) => p.y));
  const maxY = Math.max(...anchors.map((p) => p.y));
  let reach = 0;
  for (const box of request.obstacles) reach = Math.max(reach, minX - box.minX, box.maxX - maxX, minY - box.minY, box.maxY - maxY);
  for (const wall of request.walls) {
    for (const p of [wall.a, wall.b]) reach = Math.max(reach, minX - p.x, p.x - maxX, minY - p.y, p.y - maxY);
  }
  return reach + LOCAL_MARGIN_MM;
}

function searchCondensateBranch(request: CondensateRouteRequest): CondensateRoute | null {
  const margin = request.marginMm ?? LOCAL_MARGIN_MM;
  const maxGridNodes = request.maxGridNodes ?? 40000;
  const maxExpanded = request.maxExpandedStates ?? 120000;
  const costs = request.costs;
  const start = { x: ROUND(request.start.x), y: ROUND(request.start.y) };
  const sink = request.sink ? { x: ROUND(request.sink.x), y: ROUND(request.sink.y) } : null;
  const tree = request.treeSegments.filter((segment) => segment.maxStation - segment.minStation > -EPS);
  if (!sink && !tree.length) return null;

  // --- Grid ---------------------------------------------------------------
  const xs = new Set<number>([start.x]);
  const ys = new Set<number>([start.y]);
  if (sink) { xs.add(sink.x); ys.add(sink.y); }
  const boundsPoints: Point2D[] = [start, ...(sink ? [sink] : [])];
  for (const segment of tree) {
    for (const p of [segment.a, segment.b]) { xs.add(ROUND(p.x)); ys.add(ROUND(p.y)); boundsPoints.push(p); }
  }
  for (const box of request.obstacles) {
    xs.add(ROUND(box.minX)); xs.add(ROUND(box.maxX));
    ys.add(ROUND(box.minY)); ys.add(ROUND(box.maxY));
  }
  const minX = Math.min(...boundsPoints.map((p) => p.x)) - margin;
  const maxX = Math.max(...boundsPoints.map((p) => p.x)) + margin;
  const minY = Math.min(...boundsPoints.map((p) => p.y)) - margin;
  const maxY = Math.max(...boundsPoints.map((p) => p.y)) + margin;
  // Only the service lines that reach into the search area count (every edge is tested against each).
  const services = request.services.filter((service) => Math.max(service.a.x, service.b.x) + service.halfWidthMm >= minX
    && Math.min(service.a.x, service.b.x) - service.halfWidthMm <= maxX
    && Math.max(service.a.y, service.b.y) + service.halfWidthMm >= minY
    && Math.min(service.a.y, service.b.y) - service.halfWidthMm <= maxY);
  const corridorXs = new Set<number>();
  const corridorYs = new Set<number>();
  for (const service of services) {
    const horizontal = Math.abs(service.a.y - service.b.y) <= 1;
    const vertical = Math.abs(service.a.x - service.b.x) <= 1;
    const lane = service.halfWidthMm + 5;
    if (horizontal) { corridorYs.add(ROUND(service.a.y - lane)); corridorYs.add(ROUND(service.a.y + lane)); }
    if (vertical) { corridorXs.add(ROUND(service.a.x - lane)); corridorXs.add(ROUND(service.a.x + lane)); }
  }
  xs.add(ROUND(minX)); xs.add(ROUND(maxX)); ys.add(ROUND(minY)); ys.add(ROUND(maxY));
  const within = (value: number, lo: number, hi: number) => value >= lo - EPS && value <= hi + EPS;
  let gridX = [...xs].filter((x) => within(x, minX, maxX));
  let gridY = [...ys].filter((y) => within(y, minY, maxY));
  const withCorridorX = [...new Set([...gridX, ...[...corridorXs].filter((x) => within(x, minX, maxX))])];
  const withCorridorY = [...new Set([...gridY, ...[...corridorYs].filter((y) => within(y, minY, maxY))])];
  if (withCorridorX.length * withCorridorY.length <= maxGridNodes) {
    gridX = withCorridorX;
    gridY = withCorridorY;
  }
  gridX.sort((a, b) => a - b);
  gridY.sort((a, b) => a - b);
  // Keep at most maxGridNodes by thinning lines far from any terminal. The branch's ends and the network's own lines
  // stay: with those gone a branch cannot land on the main where it first meets it, and runs on beside it to a line left.
  const keepX = new Set([start.x, ...(sink ? [sink.x] : []), ...tree.flatMap((segment) => [ROUND(segment.a.x), ROUND(segment.b.x)])]);
  const keepY = new Set([start.y, ...(sink ? [sink.y] : []), ...tree.flatMap((segment) => [ROUND(segment.a.y), ROUND(segment.b.y)])]);
  const thin = (values: number[], keep: Set<number>) => values.filter((value, index) => keep.has(value) || index % 2 === 0 || index === values.length - 1);
  while (gridX.length * gridY.length > maxGridNodes && (gridX.length > 8 || gridY.length > 8)) {
    const before = gridX.length * gridY.length;
    if (gridX.length >= gridY.length) gridX = thin(gridX, keepX); else gridY = thin(gridY, keepY);
    // (All kept, along the longer side: the other side thins.)
    if (gridX.length * gridY.length === before) {
      if (gridX.length >= gridY.length) gridY = thin(gridY, keepY); else gridX = thin(gridX, keepX);
      if (gridX.length * gridY.length === before) break;
    }
  }
  const nx = gridX.length;
  const ny = gridY.length;
  const xIndex = new Map(gridX.map((x, index) => [x, index]));
  const yIndex = new Map(gridY.map((y, index) => [y, index]));
  const nodePoint = (node: number): Point2D => ({ x: gridX[Math.floor(node / ny)]!, y: gridY[node % ny]! });
  const startNode = (xIndex.get(start.x) ?? 0) * ny + (yIndex.get(start.y) ?? 0);
  const sinkNode = sink ? (xIndex.get(sink.x)! * ny + yIndex.get(sink.y)!) : -1;
  const corridorXSet = corridorXs;
  const corridorYSet = corridorYs;
  // Obstacles by grid line: an edge runs along one line, so it can only meet the boxes whose open span holds that
  // line (the same test as segmentHitsBox, looked up once per line). Rotated casings are tested whole.
  const rotated = request.obstacles.filter((box) => box.oriented);
  const square = request.obstacles.filter((box) => !box.oriented);
  const rowBoxes = gridY.map((y) => square.filter((box) => y > box.minY + EPS && y < box.maxY - EPS));
  const columnBoxes = gridX.map((x) => square.filter((box) => x > box.minX + EPS && x < box.maxX - EPS));

  // Each test below passes only within a segment's plan box padded by its tolerance (a service's half-width, the
  // network's 0.6 mm): the indexes hand over just the segments a point or an edge can meet, in the lists' order, so
  // every first find, crossing list and running sum is the one a scan of every segment gives.
  const serviceIndex = new BoxIndex(services, (service) => paddedBox(service.a, service.b, service.halfWidthMm + INDEX_SLACK_MM));
  const serviceLengths = services.map((service) => distance(service.a, service.b));
  const treeIndex = new BoxIndex(tree, (segment) => paddedBox(segment.a, segment.b, INDEX_SLACK_MM));
  // (A wall is crossed only where an edge meets its plan line: within its box.)
  const wallIndex = wallIndexOf(request.walls);

  // --- Tree targets ------------------------------------------------------
  const targetCache = new Map<number, RouteTarget | null>();
  const onTree = (point: Point2D): { segment: RouterTreeSegment; station: number } | null => {
    let station = 0;
    const segment = treeIndex.find(point.x, point.y, point.x, point.y, (candidate) => {
      const projected = projectStation(point, candidate.a, candidate.b);
      const length = distance(candidate.a, candidate.b);
      station = projected.station;
      return projected.offset <= 0.6 && projected.station >= -0.6 && projected.station <= length + 0.6;
    });
    return segment ? { segment, station } : null;
  };
  /** Whether a grid node lies on the network (by node: a search asks of each node many times). */
  const onTreeCache = new Map<number, boolean>();
  const onTreeAt = (node: number): boolean => {
    const cached = onTreeCache.get(node);
    if (cached !== undefined) return cached;
    const hit = onTree(nodePoint(node)) !== null;
    onTreeCache.set(node, hit);
    return hit;
  };
  const treeTargetAt = (node: number): RouteTarget | null => {
    if (targetCache.has(node)) return targetCache.get(node)!;
    const point = nodePoint(node);
    const hit = onTree(point);
    // A branch drops vertically into the crown of the main at the junction, so a
    // junction inside another service's plan footprint would pass through it.
    const underService = serviceIndex.some(point.x, point.y, point.x, point.y, (service) => distance(service.a, service.b) > EPS
      && pointToSegmentPlanDistance(point, service.a, service.b) < service.halfWidthMm);
    const target = hit && !underService && hit.station >= hit.segment.minStation - 0.6 && hit.station <= hit.segment.maxStation + 0.6
      ? { kind: 'tree' as const, edgeId: hit.segment.edgeId, point, station: hit.station }
      : null;
    targetCache.set(node, target);
    return target;
  };

  // --- Edge evaluation ---------------------------------------------------
  const edgeCache = new Map<number, EdgeInfo>();
  const nodeCount = nx * ny;
  const evaluateEdge = (from: number, to: number): EdgeInfo => {
    const key = from < to ? from * nodeCount + to : to * nodeCount + from;
    const cached = edgeCache.get(key);
    if (cached) return cached;
    const a = nodePoint(from);
    const b = nodePoint(to);
    const length = distance(a, b);
    const horizontal = Math.abs(a.y - b.y) <= EPS;
    const along = horizontal ? rowBoxes[from % ny]! : columnBoxes[Math.floor(from / ny)]!;
    const low = horizontal ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
    const high = horizontal ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
    let blocked = rotated.some((box) => segmentHitsBox(a, b, box));
    let overZ = Number.NEGATIVE_INFINITY;
    const bands: EdgeInfo['levels'] = [];
    for (const box of along) {
      if (blocked) break;
      if (!(horizontal ? high > box.minX + EPS && low < box.maxX - EPS : high > box.minY + EPS && low < box.maxY - EPS)) continue;
      if (box.passOverAtZ !== undefined && request.levelAt) overZ = Math.max(overZ, box.passOverAtZ);
      else if (box.clearBand && request.levelAt) bands.push(box.clearBand);
      else blocked = true;
    }
    const edgeMinX = Math.min(a.x, b.x); const edgeMaxX = Math.max(a.x, b.x);
    const edgeMinY = Math.min(a.y, b.y); const edgeMaxY = Math.max(a.y, b.y);
    // Never run along or through the network already built (only arrive on it).
    if (!blocked) {
      for (const treeAt of treeIndex.candidates(edgeMinX, edgeMinY, edgeMaxX, edgeMaxY)) {
        const segment = tree[treeAt]!;
        const segHorizontal = Math.abs(segment.a.y - segment.b.y) <= 0.6;
        const segVertical = Math.abs(segment.a.x - segment.b.x) <= 0.6;
        if (horizontal && segHorizontal && Math.abs(a.y - segment.a.y) <= 0.6) {
          const lo = Math.max(Math.min(a.x, b.x), Math.min(segment.a.x, segment.b.x));
          const hi = Math.min(Math.max(a.x, b.x), Math.max(segment.a.x, segment.b.x));
          if (hi - lo > 0.6) { blocked = true; break; }
        } else if (!horizontal && segVertical && Math.abs(a.x - segment.a.x) <= 0.6) {
          const lo = Math.max(Math.min(a.y, b.y), Math.min(segment.a.y, segment.b.y));
          const hi = Math.min(Math.max(a.y, b.y), Math.max(segment.a.y, segment.b.y));
          if (hi - lo > 0.6) { blocked = true; break; }
        } else {
          const hit = segmentIntersection(a, b, segment.a, segment.b, false);
          if (hit && distance(hit.point, b) > 0.6 && distance(hit.point, a) > 0.6) { blocked = true; break; }
        }
      }
    }
    const walls: EdgeInfo['walls'] = [];
    const crossings: EdgeInfo['crossings'] = [];
    const levels: EdgeInfo['levels'] = [...bands];
    let cost = length;
    if (!blocked) {
      for (const wallAt of wallIndex.candidates(edgeMinX, edgeMinY, edgeMaxX, edgeMaxY)) {
        const wall = request.walls[wallAt]!;
        const hit = segmentIntersection(a, b, wall.a, wall.b, false);
        if (hit) walls.push({ wallId: wall.id, point: hit.point });
      }
      let overlap = 0;
      for (const serviceAt of serviceIndex.candidates(edgeMinX, edgeMinY, edgeMaxX, edgeMaxY)) {
        const service = services[serviceAt]!;
        const hit = segmentIntersection(a, b, service.a, service.b, false);
        const serviceLength = serviceLengths[serviceAt]!;
        if (hit && serviceLength > EPS) {
          // Parallel runs never intersect properly; a proper hit is a crossing.
          crossings.push({ serviceId: service.id, point: hit.point });
          const level = request.levelAt ? serviceLevelAt(service, hit.point) : null;
          if (level) levels.push(level);
          continue;
        }
        if (serviceLength <= EPS) continue;
        const sa = projectStation(a, service.a, service.b);
        const sb = projectStation(b, service.a, service.b);
        const parallel = Math.abs(sa.offset - sb.offset) <= 1 && Math.abs(Math.abs(sa.station - sb.station) - length) <= 1;
        if (parallel && sa.offset < service.halfWidthMm) {
          const lo = Math.max(0, Math.min(sa.station, sb.station));
          const hi = Math.min(serviceLength, Math.max(sa.station, sb.station));
          if (hi > lo) overlap += hi - lo;
        }
        if (request.levelAt && segmentSegmentDistance(a, b, service.a, service.b) < service.halfWidthMm) {
          const level = serviceLevelNear(service, a, b);
          if (level) levels.push(level);
        }
      }
      const onCorridor = horizontal ? corridorYSet.has(a.y) : corridorXSet.has(a.x);
      // Over a low body it crosses, not runs along: each mm costs as much as running in a service's footprint.
      if (overZ > Number.NEGATIVE_INFINITY || bands.length) overlap += length;
      cost = length * (onCorridor ? 1 - costs.corridorBonusRatio : 1)
        + overlap * costs.overlapPenaltyRatio
        + walls.length * costs.wallPenaltyMm
        + crossings.length * costs.crossingPenaltyMm;
    }
    const info = { blocked, overZ, cost, walls, crossings, levels };
    edgeCache.set(key, info);
    return info;
  };

  // --- A* ----------------------------------------------------------------
  const heuristicScale = 1 - costs.corridorBonusRatio;
  const heuristicCache = new Map<number, number>();
  const heuristic = (node: number): number => {
    const cached = heuristicCache.get(node);
    if (cached !== undefined) return cached;
    const point = nodePoint(node);
    let best = sink ? Math.abs(point.x - sink.x) + Math.abs(point.y - sink.y) : Number.POSITIVE_INFINITY;
    for (const segment of tree) best = Math.min(best, manhattanToSegment(point, segment.a, segment.b) + costs.junctionPenaltyMm);
    const value = best * heuristicScale;
    heuristicCache.set(node, value);
    return value;
  };

  /** `heldDown`: how far below its best level the route holds the drain, having had to pass under a run (mm). */
  interface State { node: number; heading: number; g: number; length: number; bends: number; heldDown: number; parent: State | null; terminal: RouteTarget | null }
  const heap = new MinHeap<State>();
  // At one place and heading, a route that got there for no more and is as high (the highest the drain can still be
  // there) makes another redundant: whatever lies ahead, it clears as well. Held down further is a different place to be.
  // (Each front is a flat list of [g, level] pairs, kept in the order they came.)
  const fronts = new Map<number, number[]>();
  const levelOf = (state: Pick<State, 'length' | 'heldDown'>) => (request.levelAt ? request.levelAt(state.length) - state.heldDown : 0);
  const dominated = (node: number, heading: number, g: number, level: number, strictly: boolean) => {
    const front = fronts.get(node * 4 + heading);
    if (!front) return false;
    for (let at = 0; at < front.length; at += 2) {
      const entryG = front[at]!; const entryLevel = front[at + 1]!;
      if (strictly
        ? (entryG < g - 1e-9 && entryLevel >= level - 1e-6) || (entryG <= g + 1e-9 && entryLevel > level + 1e-6)
        : entryG <= g + 1e-9 && entryLevel >= level - 1e-6) return true;
    }
    return false;
  };
  const remember = (node: number, heading: number, g: number, level: number) => {
    const key = node * 4 + heading;
    const front = fronts.get(key);
    if (!front) { fronts.set(key, [g, level]); return; }
    // (Those the new one makes redundant leave; it joins at the end.)
    let kept = 0;
    for (let at = 0; at < front.length; at += 2) {
      const entryG = front[at]!; const entryLevel = front[at + 1]!;
      if (g <= entryG + 1e-9 && level >= entryLevel - 1e-6) continue;
      front[kept] = entryG; front[kept + 1] = entryLevel; kept += 2;
    }
    front.length = kept;
    front.push(g, level);
  };
  const startHeading = snapHeading(request.startHeading);
  const startState: State = { node: startNode, heading: startHeading, g: 0, length: 0, bends: 0, heldDown: 0, parent: null, terminal: null };
  heap.push(heuristic(startNode), startState);
  remember(startNode, startHeading, 0, levelOf(startState));
  let rejected: State | null = null;
  let expanded = 0;

  const tryTerminal = (state: State, target: RouteTarget, extraCost: number): void => {
    const accepted = request.acceptTarget ? request.acceptTarget(target, state.length, state.heldDown) : true;
    const terminal: State = { ...state, g: state.g + extraCost, terminal: target };
    if (accepted) heap.push(terminal.g, terminal);
    else if (!rejected || terminal.g < rejected.g) rejected = terminal;
  };

  if (sink && startNode === sinkNode) tryTerminal(startState, { kind: 'sink', point: sink }, 0);

  while (heap.size && expanded < maxExpanded) {
    const state = heap.pop()!;
    if (state.terminal) return buildRoute(state, true);
    if (dominated(state.node, state.heading, state.g, levelOf(state), true)) continue;
    expanded += 1;
    const ix = Math.floor(state.node / ny);
    const iy = state.node % ny;
    for (let heading = 0; heading < 4; heading += 1) {
      if (state.parent && (heading + 2) % 4 === state.heading) continue; // no U-turn
      const direction = DIRECTIONS[heading]!;
      const jx = ix + direction.x;
      const jy = iy + direction.y;
      if (jx < 0 || jx >= nx || jy < 0 || jy >= ny) continue;
      const next = jx * ny + jy;
      const edge = evaluateEdge(state.node, next);
      if (edge.blocked) continue;
      const turned = state.parent !== null || heading !== startHeading ? heading !== state.heading : false;
      const g = state.g + edge.cost + (turned ? costs.bendPenaltyMm : 0);
      // (A step is along one grid line: its length is the one difference that is not zero, as Math.hypot gives it.)
      const length = state.length + Math.abs(gridX[ix]! - gridX[jx]!) + Math.abs(gridY[iy]! - gridY[jy]!);
      // What it crosses on this edge: over a run it still clears, else under it, which holds the drain down from here on.
      let heldDown = state.heldDown;
      if (edge.levels.length) {
        const best = request.levelAt!(length);
        for (const { zMin, zMax, gapMm, hop } of edge.levels) {
          const level = best - heldDown;
          if (level >= zMax + gapMm) continue;
          // The line can rise over the drain here (gravity has priority: a hop is proposed once the profile is solved).
          if (hop && Math.max(level + gapMm, zMax + hop.minRiseMm) <= hop.topMm) continue;
          heldDown = Math.max(heldDown, best - (zMin - gapMm));
        }
      }
      // Only as far as the drain, falling all the way, is still high enough (where it is at its lowest on this edge).
      if (edge.overZ > Number.NEGATIVE_INFINITY && request.levelAt!(length) - heldDown < edge.overZ - 1e-6) continue;
      const nextState: State = { node: next, heading, g, length, bends: state.bends + (turned ? 1 : 0), heldDown, parent: state, terminal: null };
      if (next === sinkNode) {
        tryTerminal(nextState, { kind: 'sink', point: sink! }, 0);
        continue;
      }
      const target = tree.length ? treeTargetAt(next) : null;
      if (target) {
        // Arrive square to the main; a branch may not run along it.
        tryTerminal(nextState, target, costs.junctionPenaltyMm);
        continue;
      }
      if (tree.length && onTreeAt(next)) continue; // on the network but not admissible
      const level = levelOf(nextState);
      if (!dominated(next, heading, g, level, false)) {
        remember(next, heading, g, level);
        heap.push(g + heuristic(next), nextState);
      }
    }
  }
  return rejected ? buildRoute(rejected, false) : null;

  function buildRoute(terminal: State, accepted: boolean): CondensateRoute {
    const states: State[] = [];
    for (let cursor: State | null = terminal; cursor; cursor = cursor.parent) states.push(cursor);
    states.reverse();
    const raw = states.map((state) => nodePoint(state.node));
    const walls: CondensateRoute['wallCrossings'] = [];
    const crossings: CondensateRoute['serviceCrossings'] = [];
    for (let index = 1; index < states.length; index += 1) {
      const edge = evaluateEdge(states[index - 1]!.node, states[index]!.node);
      walls.push(...edge.walls);
      crossings.push(...edge.crossings);
    }
    const points = simplifyPolyline(raw);
    return {
      points,
      lengthMm: terminal.length,
      bends: Math.max(0, points.length - 2),
      cost: terminal.g,
      target: terminal.terminal!,
      wallCrossings: walls,
      serviceCrossings: crossings,
      accepted,
    };
  }
}

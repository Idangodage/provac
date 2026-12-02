import type { Point2D } from '../../../types';

import {
  buildOrthogonalConnectionRouteCandidates,
  getOrthogonalConnectionRouteCost,
  type OrthogonalConnectionRouteOptions,
} from './orthogonalConnectionRoute';

export interface OrthogonalRouteObstacle {
  id?: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface ObstacleAwareOrthogonalRouteOptions extends OrthogonalConnectionRouteOptions {
  /** Source/target equipment require their own port corridor and are excluded by the caller. */
  obstacles?: readonly OrthogonalRouteObstacle[];
  /** Bundle envelope plus the required clear space outside that envelope. */
  clearanceMm?: number;
  /** Installation-cost proxy expressed as an equivalent length per elbow. */
  bendPenaltyMm?: number;
  maxGridNodes?: number;
  maxExpandedStates?: number;
  /**
   * Among many obstacles (a ceiling void full of ducts) the grid of their edges passes `maxGridNodes` and the search
   * above stops at the analytic candidates. Where none of those is clear, with this the search goes on over that
   * grid: what blocks each grid edge is worked out once, a way that does not exist is found out by a flood fill first,
   * and the search itself is the same. (Only then: a route the simple candidates give is kept as it was, so a
   * network grown from them grows as before.)
   */
  largeGrid?: { maxGridNodes: number; maxExpandedStates: number };
  /** Final physical geometry can reject a plan detour without blocking valid 3D crossings. */
  acceptRoute?: (points: readonly Point2D[]) => boolean;
  /** Bounds potentially expensive physical-geometry checks across alternate approaches. */
  maxCandidateChecks?: number;
  /**
   * Each step of the search asks every obstacle whether the segment from where it started crosses it, as the search
   * did before it read the grid's marks (the same answer, slower): for the test that holds the two equal.
   */
  checkEverySegment?: boolean;
}

export interface ObstacleAwareOrthogonalRoute {
  points: Point2D[];
  lengthMm: number;
  bends: number;
  objectiveMm: number;
}

const EPS = 1e-6;
const DIRECTIONS: readonly Point2D[] = [
  { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 },
];
const finitePoint = (point: Point2D) => Number.isFinite(point.x) && Number.isFinite(point.y);
const distance = (a: Point2D, b: Point2D) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

function directionIndex(direction: Point2D): number {
  if (!finitePoint(direction)) return -1;
  const magnitude = Math.hypot(direction.x, direction.y);
  if (magnitude < EPS) return -1;
  return DIRECTIONS.findIndex(value => Math.abs(value.x - direction.x / magnitude) < EPS
    && Math.abs(value.y - direction.y / magnitude) < EPS);
}

function inside(point: Point2D, box: OrthogonalRouteObstacle): boolean {
  return point.x > box.minX + EPS && point.x < box.maxX - EPS
    && point.y > box.minY + EPS && point.y < box.maxY - EPS;
}

function crosses(a: Point2D, b: Point2D, box: OrthogonalRouteObstacle): boolean {
  if (Math.abs(a.y - b.y) < EPS) {
    return a.y > box.minY + EPS && a.y < box.maxY - EPS
      && Math.max(a.x, b.x) > box.minX + EPS && Math.min(a.x, b.x) < box.maxX - EPS;
  }
  return a.x > box.minX + EPS && a.x < box.maxX - EPS
    && Math.max(a.y, b.y) > box.minY + EPS && Math.min(a.y, b.y) < box.maxY - EPS;
}

function hasSelfIntersection(points: Point2D[]): boolean {
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!; const b = points[index]!;
    for (let other = index + 2; other < points.length; other += 1) {
      const c = points[other - 1]!; const d = points[other]!;
      if (Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) <= Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) + EPS
        && Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) <= Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) + EPS) return true;
    }
  }
  return false;
}

interface SearchEntry { state: number; cost: number; priority: number }

class SearchQueue {
  private entries: SearchEntry[] = [];

  private before(a: SearchEntry, b: SearchEntry): boolean {
    return a.priority < b.priority || (a.priority === b.priority && (a.cost < b.cost
      || (a.cost === b.cost && a.state < b.state)));
  }

  push(entry: SearchEntry): void {
    let index = this.entries.length;
    this.entries.push(entry);
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (!this.before(entry, this.entries[parent]!)) break;
      this.entries[index] = this.entries[parent]!;
      index = parent;
    }
    this.entries[index] = entry;
  }

  pop(): SearchEntry | undefined {
    const first = this.entries[0];
    const last = this.entries.pop();
    if (!last || !this.entries.length) return first;
    let index = 0;
    while (2 * index + 1 < this.entries.length) {
      let child = 2 * index + 1;
      if (child + 1 < this.entries.length && this.before(this.entries[child + 1]!, this.entries[child]!)) child += 1;
      if (!this.before(this.entries[child]!, last)) break;
      this.entries[index] = this.entries[child]!;
      index = child;
    }
    this.entries[index] = last;
    return first;
  }
}

/** Lines of the large grid closer than this are one (mm): a flexible duct's samples give hundreds of near-equal edges. */
const LARGE_GRID_LINE_MERGE_MM = 5;

function mergedLines(sorted: number[], kept: Set<number>): number[] {
  const lines: number[] = [];
  for (const value of sorted) {
    const last = lines.at(-1);
    if (last === undefined || value - last >= LARGE_GRID_LINE_MERGE_MM) lines.push(value);
    else if (kept.has(value)) {
      if (kept.has(last)) lines.push(value);
      else lines[lines.length - 1] = value;
    }
  }
  return lines;
}

/** First index whose value is greater than `limit`. */
function firstAbove(values: number[], limit: number): number {
  let low = 0; let high = values.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (values[mid]! > limit) high = mid; else low = mid + 1;
  }
  return low;
}

/** First index whose value is not less than `limit`. */
function firstAtLeast(values: number[], limit: number): number {
  let low = 0; let high = values.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (values[mid]! >= limit) high = mid; else low = mid + 1;
  }
  return low;
}

// (Kept between searches: one search's tables are megabytes, and Auto route asks for hundreds.)
let pooledCost = new Float64Array(0);
let pooledPrevious = new Int32Array(0);
let pooledMarks = new Uint8Array(0);

/**
 * Marks what blocks the grid, from each obstacle's own index ranges: 1 the node is inside an obstacle, 2 the edge to the
 * next column is crossed by one, 4 the edge to the next row. The same open intervals as `inside` and `crosses`.
 */
function markObstacleGrid(obstacles: readonly OrthogonalRouteObstacle[], xValues: number[], yValues: number[], marks: Uint8Array): void {
  const width = xValues.length; const height = yValues.length;
  for (const box of obstacles) {
    const columnFrom = firstAbove(xValues, box.minX + EPS); const columnTo = firstAtLeast(xValues, box.maxX - EPS) - 1;
    const rowFrom = firstAbove(yValues, box.minY + EPS); const rowTo = firstAtLeast(yValues, box.maxY - EPS) - 1;
    for (let row = rowFrom; row <= rowTo; row += 1) {
      const offset = row * width;
      for (let column = columnFrom; column <= columnTo; column += 1) marks[offset + column]! |= 1;
      // (An edge is crossed when it reaches into the obstacle: from the column before its first inside one.)
      for (let column = Math.max(0, columnFrom - 1); column <= Math.min(width - 2, columnTo); column += 1) marks[offset + column]! |= 2;
    }
    for (let row = Math.max(0, rowFrom - 1); row <= Math.min(height - 2, rowTo); row += 1) {
      const offset = row * width;
      for (let column = columnFrom; column <= columnTo; column += 1) marks[offset + column]! |= 4;
    }
  }
}

/**
 * Whether a walk along a grid line may be checked edge by edge from the marks, with the answer `crosses` gives for the
 * whole segment from where it started: every obstacle is wider than its two open-interval margins (a segment then
 * crosses it exactly when one of its edges does), and no two grid lines are closer than EPS (so a step across lines
 * is never taken for one along them). Else the segment is checked against every obstacle, as it always was.
 */
function marksAnswerExactly(obstacles: readonly OrthogonalRouteObstacle[], xValues: readonly number[], yValues: readonly number[]): boolean {
  for (const box of obstacles) {
    if (!(box.maxX - box.minX > 2 * EPS) || !(box.maxY - box.minY > 2 * EPS)) return false;
  }
  for (const values of [xValues, yValues]) {
    for (let index = 1; index < values.length; index += 1) if (!(values[index]! - values[index - 1]! >= EPS)) return false;
  }
  return true;
}

/**
 * The same search as below over a grid too large for it as written: there each step asks every obstacle whether it is
 * crossed. Here what blocks a grid node and each grid edge is marked once (an obstacle's own index ranges), a flood
 * fill says at once when the end cannot be reached at all, and the search then reads the marks.
 */
function searchLargeGrid(input: {
  options: ObstacleAwareOrthogonalRouteOptions;
  obstacles: OrthogonalRouteObstacle[];
  best: ObstacleAwareOrthogonalRoute | null;
  assess: (points: Point2D[]) => ObstacleAwareOrthogonalRoute;
  accepted: (points: Point2D[]) => boolean;
  bendPenalty: number;
  radius: number;
  startDirection: number;
  endDirection: number;
  incomingDirection: number;
  xValues: number[];
  yValues: number[];
  maxGridNodes: number;
  maxExpandedStates: number;
}): ObstacleAwareOrthogonalRoute | null {
  const { options, obstacles, assess, accepted, bendPenalty, radius, startDirection, endDirection, incomingDirection, xValues, yValues } = input;
  let best = input.best;
  const width = xValues.length; const height = yValues.length;
  const count = width * height;
  if (count > input.maxGridNodes) return best;
  const startColumn = xValues.indexOf(options.start.x); const startRow = yValues.indexOf(options.start.y);
  const endColumn = xValues.indexOf(options.end.x); const endRow = yValues.indexOf(options.end.y);
  if (startColumn < 0 || startRow < 0 || endColumn < 0 || endRow < 0) return best;
  const startNode = startRow * width + startColumn; const endNode = endRow * width + endColumn;
  // Marks: 1 the node is inside an obstacle, 2 the edge to the next column is crossed by one, 4 the edge to the next row.
  if (pooledMarks.length < count) pooledMarks = new Uint8Array(count);
  const marks = pooledMarks.fill(0, 0, count);
  markObstacleGrid(obstacles, xValues, yValues, marks);
  if (marks[startNode]! & 1 || marks[endNode]! & 1) return best;
  // Can the end be reached at all? (Any way round, whatever its bends: a flood fill from the start.)
  if (pooledPrevious.length < count * 4) pooledPrevious = new Int32Array(count * 4);
  const previous = pooledPrevious;
  const queue = previous.subarray(0, count);
  const seen = new Uint8Array(count);
  let head = 0; let tail = 0;
  queue[tail++] = startNode; seen[startNode] = 1;
  while (head < tail && !seen[endNode]) {
    const node = queue[head++]!;
    const column = node % width; const row = (node - column) / width;
    const visit = (next: number) => { if (!seen[next] && !(marks[next]! & 1)) { seen[next] = 1; queue[tail++] = next; } };
    if (column + 1 < width && !(marks[node]! & 2)) visit(node + 1);
    if (column > 0 && !(marks[node - 1]! & 2)) visit(node - 1);
    if (row + 1 < height && !(marks[node]! & 4)) visit(node + width);
    if (row > 0 && !(marks[node - width]! & 4)) visit(node - width);
  }
  if (!seen[endNode]) return best;
  if (pooledCost.length < count * 4) pooledCost = new Float64Array(count * 4);
  const cost = pooledCost.fill(Infinity, 0, count * 4);
  previous.fill(-1, 0, count * 4);
  const pointOf = (node: number): Point2D => ({ x: xValues[node % width]!, y: yValues[Math.floor(node / width)]! });
  const search = new SearchQueue();
  const initialState = count * 4;
  search.push({ state: initialState, cost: 0, priority: distance(options.start, options.end) });
  const endTravel = (endDirection + 2) % 4;
  for (let expanded = 0; expanded < input.maxExpandedStates; expanded += 1) {
    const current = search.pop();
    if (!current) break;
    if (best && current.priority > best.objectiveMm + EPS) break;
    const initial = current.state === initialState;
    if (!initial && current.cost > cost[current.state]! + EPS) continue;
    const node = initial ? startNode : Math.floor(current.state / 4);
    const heading = initial ? incomingDirection : current.state % 4;
    const point = pointOf(node);
    const column = node % width; const row = Math.floor(node / width);
    for (let direction = 0; direction < 4; direction += 1) {
      if ((initial && startDirection >= 0 && direction !== startDirection)
        || (heading >= 0 && (direction === (heading + 2) % 4 || (!initial && direction === heading)))) continue;
      const turn = heading >= 0 && heading !== direction;
      const delta = DIRECTIONS[direction]!;
      for (let x = column + delta.x, y = row + delta.y; x >= 0 && x < width && y >= 0 && y < height; x += delta.x, y += delta.y) {
        const targetNode = y * width + x;
        // (The edge just walked: marked at its lower end.)
        const edge = delta.x !== 0 ? marks[y * width + Math.min(x, x - delta.x)]! & 2 : marks[Math.min(y, y - delta.y) * width + x]! & 4;
        if (edge || marks[targetNode]! & 1) break;
        const final = targetNode === endNode;
        if (final && direction !== endTravel) continue;
        const target = pointOf(targetNode);
        const length = distance(point, target);
        const required = initial && final ? Math.max(options.startStraightMm, options.endStraightMm) + (turn ? radius : 0)
          : (initial ? options.startStraightMm + (turn ? radius : 0) : radius)
            + (final ? options.endStraightMm : radius);
        if (length < EPS || length + EPS < required) continue;
        const nextCost = current.cost + length + (turn ? bendPenalty : 0);
        const priority = nextCost + distance(target, options.end);
        if (best && priority > best.objectiveMm + EPS) continue;
        if (final) {
          const points: Point2D[] = [{ ...options.end }];
          let state = initial ? -1 : current.state;
          while (state >= 0) { points.push(pointOf(Math.floor(state / 4))); state = previous[state]!; }
          points.push({ ...options.start }); points.reverse();
          if (!hasSelfIntersection(points) && accepted(points)) {
            const candidate = assess(points);
            if (!best || candidate.objectiveMm < best.objectiveMm - EPS
              || (Math.abs(candidate.objectiveMm - best.objectiveMm) < EPS && candidate.bends < best.bends)) best = candidate;
          }
          continue;
        }
        const state = targetNode * 4 + direction;
        if (nextCost >= cost[state]! - EPS) continue;
        cost[state] = nextCost; previous[state] = initial ? -1 : current.state;
        search.push({ state, cost: nextCost, priority });
      }
    }
  }
  return best;
}

/**
 * A bounded plan-space search for installable cardinal approaches. Straight
 * lengths include elbow setbacks. The objective is length plus a stated elbow
 * cost, not a refrigerant pressure-drop calculation. Grid/cap exhaustion can
 * return the best validated analytic candidate, or null; neither result proves
 * global optimality. Walls are not implicit barriers: penetrations need project
 * data. No vertical bypass, oil trap, or sloping pipe is invented by this solver.
 */
export function findObstacleAwareOrthogonalRoute(
  options: ObstacleAwareOrthogonalRouteOptions,
): ObstacleAwareOrthogonalRoute | null {
  const radius = options.bendRadiusMm ?? 0;
  const clearance = options.clearanceMm ?? 0;
  const bendPenalty = options.bendPenaltyMm ?? 1000;
  const gridCap = options.maxGridNodes ?? 6400;
  const searchCap = options.maxExpandedStates ?? 12000;
  const candidateCap = options.maxCandidateChecks ?? 48;
  const startDirection = options.startDirection ? directionIndex(options.startDirection) : -1;
  const endDirection = directionIndex(options.endDirection);
  const incomingDirection = options.incomingDirection ? directionIndex(options.incomingDirection) : -1;
  if (!finitePoint(options.start) || !finitePoint(options.end) || !Number.isFinite(distance(options.start, options.end))
    || distance(options.start, options.end) < EPS
    || ![radius, clearance, bendPenalty, options.startStraightMm, options.endStraightMm].every(value => Number.isFinite(value) && value >= 0)
    || ![gridCap, searchCap, candidateCap].every(value => Number.isFinite(value) && value >= 1)
    || endDirection < 0 || (options.startDirection && startDirection < 0)
    || (options.incomingDirection && incomingDirection < 0)) return null;

  const obstacles: OrthogonalRouteObstacle[] = [];
  for (const box of options.obstacles ?? []) {
    if (![box.minX, box.minY, box.maxX, box.maxY].every(Number.isFinite)
      || box.minX > box.maxX || box.minY > box.maxY) return null;
    // A rounded guide corner cuts inward by up to its radius. This conservative
    // envelope preserves the requested clearance after elbow rendering as well.
    const padding = clearance + radius;
    const expanded = { minX: box.minX - padding, minY: box.minY - padding,
      maxX: box.maxX + padding, maxY: box.maxY + padding };
    if (!Object.values(expanded).every(Number.isFinite)) return null;
    obstacles.push(expanded);
  }
  if (obstacles.some(box => inside(options.start, box) || inside(options.end, box))) return null;
  const freeSegment = (a: Point2D, b: Point2D) => !obstacles.some(box => crosses(a, b, box));
  const assess = (points: Point2D[]): ObstacleAwareOrthogonalRoute => {
    const cost = getOrthogonalConnectionRouteCost(points, options.incomingDirection);
    return { points, ...cost, objectiveMm: cost.lengthMm + cost.bends * bendPenalty };
  };
  const checked = new Map<string, boolean>();
  const accepted = (points: Point2D[]) => {
    if (!options.acceptRoute) return true;
    const key = JSON.stringify(points);
    const previous = checked.get(key);
    if (previous !== undefined) return previous;
    if (checked.size >= candidateCap) return false;
    const valid = options.acceptRoute(points);
    checked.set(key, valid);
    return valid;
  };
  let best: ObstacleAwareOrthogonalRoute | null = null;
  const analytic = buildOrthogonalConnectionRouteCandidates(options).map(assess)
    .sort((a, b) => a.objectiveMm - b.objectiveMm || a.bends - b.bends);
  for (const route of analytic) {
    const points = route.points;
    if (!points.slice(1).every((point, index) => freeSegment(points[index]!, point))) continue;
    if (!accepted(points)) continue;
    if (!best || route.objectiveMm < best.objectiveMm - EPS
      || (Math.abs(route.objectiveMm - best.objectiveMm) < EPS && route.bends < best.bends)) best = route;
  }
  if ((!obstacles.length && !options.acceptRoute)
    || (best && best.bends <= 1 && best.lengthMm <= distance(options.start, options.end) + EPS)) return best;

  const step = Math.max(1, 2 * radius, options.startStraightMm + radius, options.endStraightMm + radius);
  const xs = [options.start.x, options.end.x]; const ys = [options.start.y, options.end.y];
  for (const [point, straight] of [[options.start, options.startStraightMm], [options.end, options.endStraightMm]] as const) {
    for (const delta of [-step, step, -straight - radius, straight + radius]) {
      xs.push(point.x + delta); ys.push(point.y + delta);
    }
  }
  for (const box of obstacles) { xs.push(box.minX, box.maxX); ys.push(box.minY, box.maxY); }
  xs.push(Math.min(...xs) - step, Math.max(...xs) + step);
  ys.push(Math.min(...ys) - step, Math.max(...ys) + step);
  if (![...xs, ...ys].every(Number.isFinite)) return best;
  const unique = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);
  const xValues = unique(xs); const yValues = unique(ys);
  const width = xValues.length; const height = yValues.length;
  if (width * height > gridCap) {
    if (!options.largeGrid || best) return best;
    // (The lines of the two ends are kept as they are; the obstacles' lines closer than a few millimetres are one.)
    const endLines = (count: number) => new Set((count === 0 ? xs : ys).slice(0, 10));
    return searchLargeGrid({ options, obstacles, best, assess, accepted, bendPenalty, radius,
      startDirection, endDirection, incomingDirection,
      xValues: mergedLines(xValues, endLines(0)), yValues: mergedLines(yValues, endLines(1)),
      maxGridNodes: options.largeGrid.maxGridNodes, maxExpandedStates: options.largeGrid.maxExpandedStates });
  }
  const nodes = yValues.flatMap(y => xValues.map(x => ({ x, y })));
  const startNode = nodes.findIndex(point => point.x === options.start.x && point.y === options.start.y);
  const endNode = nodes.findIndex(point => point.x === options.end.x && point.y === options.end.y);
  // What blocks each node and grid edge, worked out once from the obstacles' index ranges where that gives every step
  // the same answer as asking each obstacle (marksAnswerExactly); else each step asks them all, as before.
  const marks = !options.checkEverySegment && marksAnswerExactly(obstacles, xValues, yValues) ? new Uint8Array(width * height) : null;
  if (marks) markObstacleGrid(obstacles, xValues, yValues, marks);
  const freeNode = marks ? null : nodes.map(point => !obstacles.some(box => inside(point, box)));
  const cost = new Float64Array(nodes.length * 4).fill(Infinity);
  const previous = new Int32Array(nodes.length * 4).fill(-1);
  const queue = new SearchQueue();
  const initialState = nodes.length * 4;
  queue.push({ state: initialState, cost: 0, priority: distance(options.start, options.end) });
  const endTravel = (endDirection + 2) % 4;

  for (let expanded = 0; expanded < searchCap; expanded += 1) {
    const current = queue.pop();
    if (!current) break;
    if (best && current.priority > best.objectiveMm + EPS) break;
    const initial = current.state === initialState;
    if (!initial && current.cost > cost[current.state]! + EPS) continue;
    const node = initial ? startNode : Math.floor(current.state / 4);
    const heading = initial ? incomingDirection : current.state % 4;
    const point = nodes[node]!;
    const column = node % width; const row = Math.floor(node / width);
    for (let direction = 0; direction < 4; direction += 1) {
      if ((initial && startDirection >= 0 && direction !== startDirection)
        || (heading >= 0 && (direction === (heading + 2) % 4 || (!initial && direction === heading)))) continue;
      const turn = heading >= 0 && heading !== direction;
      const delta = DIRECTIONS[direction]!;
      for (let x = column + delta.x, y = row + delta.y; x >= 0 && x < width && y >= 0 && y < height; x += delta.x, y += delta.y) {
        const targetNode = y * width + x;
        if (marks) {
          // (The walk so far is clear, so the segment from its start is clear exactly when the edge just walked is:
          // marked at its lower end.)
          const edge = delta.x !== 0 ? marks[y * width + Math.min(x, x - delta.x)]! & 2 : marks[Math.min(y, y - delta.y) * width + x]! & 4;
          if (edge || marks[targetNode]! & 1) break;
        } else if (!freeNode![targetNode] || !freeSegment(point, nodes[targetNode]!)) break;
        const final = targetNode === endNode;
        if (final && direction !== endTravel) continue;
        const length = distance(point, nodes[targetNode]!);
        const required = initial && final ? Math.max(options.startStraightMm, options.endStraightMm) + (turn ? radius : 0)
          : (initial ? options.startStraightMm + (turn ? radius : 0) : radius)
            + (final ? options.endStraightMm : radius);
        if (length < EPS || length + EPS < required) continue;
        const nextCost = current.cost + length + (turn ? bendPenalty : 0);
        const priority = nextCost + distance(nodes[targetNode]!, options.end);
        if (best && priority > best.objectiveMm + EPS) continue;
        if (final) {
          // Keep arrivals from distinct approach lanes. A rejected cheaper goal
          // must not label the terminal state as solved and suppress a valid
          // detour on the other side of equipment or an existing pipe network.
          const points: Point2D[] = [{ ...options.end }];
          let state = initial ? -1 : current.state;
          while (state >= 0) { points.push(nodes[Math.floor(state / 4)]!); state = previous[state]!; }
          points.push({ ...options.start }); points.reverse();
          if (!hasSelfIntersection(points) && accepted(points)) {
            const candidate = assess(points);
            if (!best || candidate.objectiveMm < best.objectiveMm - EPS
              || (Math.abs(candidate.objectiveMm - best.objectiveMm) < EPS && candidate.bends < best.bends)) best = candidate;
          }
          continue;
        }
        const state = targetNode * 4 + direction;
        if (nextCost >= cost[state]! - EPS) continue;
        cost[state] = nextCost; previous[state] = initial ? -1 : current.state;
        queue.push({ state, cost: nextCost, priority });
      }
    }
  }
  return best;
}

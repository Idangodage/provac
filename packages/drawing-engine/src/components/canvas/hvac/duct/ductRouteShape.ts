/**
 * Where a duct doubles back to reach its terminal (plans/duct-no-doubling-back.md): along the path the terminal's
 * air takes from its unit's collar — the trunk, each branch it is taken off, its own branch — the distance to the
 * terminal's spigot should only shrink. A branch that runs past its terminal and turns back to it (a U), or rises
 * over the line it arrives on and comes down into it (a hump, 45° pieces or not), moves away from the spigot first:
 * along the terminal's own branch (after its last take-off) by more than DOUBLE_BACK_MM, that is doubling back.
 * So is a trunk carried past the terminals, or away from them, so that a branch comes back: along the whole path
 * from the collar by more than DOUBLE_BACK_PATH_MM (a trunk stepping aside round a terminal in its way, its branch
 * coming back to it, goes away by less). Work and room a fitter would not spend, and more fan pressure. Pure.
 */
import type { HvacElement, Point2D } from '../../../../types';

import { ductParentRunId, readDuctRunSpec, type DuctRunSpec } from './ductTypes';

/** A terminal's own branch going this much further from its spigot before it comes back doubles back (mm). */
export const DOUBLE_BACK_MM = 300;
/** The whole path from the collar going this much further from the spigot doubles back (mm). */
export const DOUBLE_BACK_PATH_MM = 600;
/** Sampling along the path (mm). */
const STEP_MM = 50;

export interface DoublingBack {
  /** The run ending at the terminal. */
  runId: string;
  terminalId: string;
  /** The unit whose collar the path starts at (null: it starts elsewhere, an open start). */
  unitId: string | null;
  /** How much further from the spigot the path goes before it comes back (mm). */
  awayMm: number;
  /** Where it turns away (world point: the nearest it had come before going away), and the run that is on. */
  at: Point2D;
  atRunId: string;
}

/** A terminal's path from its unit's collar, in plan, with the run each of its segments is on. */
export interface TerminalPath {
  runId: string;
  terminalId: string;
  unitId: string | null;
  points: Point2D[];
  /** The run segment i (points[i] → points[i + 1]) is on. */
  segmentRuns: string[];
  /** The terminal's own branch: its run from its last take-off (or its start), in plan. */
  own: Point2D[];
}

const distance = (a: Point2D, b: Point2D) => Math.hypot(b.x - a.x, b.y - a.y);

/** Where leg `legIndex` of a path reaches at `stationMm` along it (plan). */
function pointOnLeg(path: readonly Point2D[], legIndex: number, stationMm: number): Point2D {
  const a = path[Math.min(legIndex, path.length - 1)]!;
  const b = path[Math.min(legIndex + 1, path.length - 1)]!;
  const length = distance(a, b);
  const t = length > 1e-9 ? Math.max(0, Math.min(1, stationMm / length)) : 0;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/**
 * How far a polyline goes away from `target` before coming back: the most its distance to the target rises above
 * the least it had reached, where that least was, and the segment it is on.
 */
export function awayAndBack(points: readonly Point2D[], target: Point2D): { awayMm: number; at: Point2D | null; atSegment: number } {
  let least = Infinity;
  let leastAt: Point2D | null = null;
  let leastSegment = -1;
  let worst = 0;
  let worstAt: Point2D | null = null;
  let worstSegment = -1;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const length = distance(a, b);
    if (length < 1e-9) continue;
    for (let t = 0; t < length + STEP_MM; t += STEP_MM) {
      const s = Math.min(t, length);
      const q = { x: a.x + ((b.x - a.x) * s) / length, y: a.y + ((b.y - a.y) * s) / length };
      const d = distance(q, target);
      if (d < least) { least = d; leastAt = q; leastSegment = i - 1; }
      if (d - least > worst) { worst = d - least; worstAt = leastAt; worstSegment = leastSegment; }
    }
  }
  return { awayMm: worst, at: worstAt, atSegment: worstSegment };
}

/**
 * Every terminal's path from its unit's collar among `runs`: each run's ancestors (a take-off's main up to the
 * take-off, a split's or a plenum's run to its end), then its own path. A parent not among `runs` ends the climb.
 */
export function terminalPaths(runs: readonly HvacElement[]): TerminalPath[] {
  const specs = new Map<string, DuctRunSpec>();
  for (const run of runs) {
    const spec = readDuctRunSpec(run);
    if (spec) specs.set(run.id, spec);
  }
  const memo = new Map<string, { points: Point2D[]; segmentRuns: string[]; unitId: string | null }>();
  const chain = (id: string, seen: ReadonlySet<string>): { points: Point2D[]; segmentRuns: string[]; unitId: string | null } => {
    const known = memo.get(id);
    if (known) return known;
    const spec = specs.get(id)!;
    const own = spec.path.map((point) => ({ x: point.x, y: point.y }));
    const parentId = ductParentRunId(spec);
    // The path up to where this run starts, and the run each of its segments is on.
    let upstream: Point2D[] = [];
    let upstreamRuns: string[] = [];
    let unitId: string | null = spec.start.kind === 'unit-port' ? spec.start.unitId : null;
    if (parentId && specs.has(parentId) && !seen.has(parentId)) {
      const parent = chain(parentId, new Set([...seen, id]));
      unitId = parent.unitId;
      if (spec.start.kind === 'tap') {
        // The main's path up to the take-off: its vertices to the leg it leaves, then the point on that leg.
        const parentOwn = specs.get(parentId)!.path.map((point) => ({ x: point.x, y: point.y }));
        const keep = parent.points.length - parentOwn.length + Math.min(spec.start.legIndex, parentOwn.length - 1) + 1;
        upstream = [...parent.points.slice(0, keep), pointOnLeg(parentOwn, spec.start.legIndex, spec.start.stationMm)];
        upstreamRuns = [...parent.segmentRuns.slice(0, keep - 1), parentId];
      } else {
        // Off a split or a plenum at the end of its run.
        upstream = parent.points;
        upstreamRuns = parent.segmentRuns;
      }
    }
    // (The joint from the main onto this run is on this run.)
    const value = {
      points: [...upstream, ...own],
      segmentRuns: [...upstreamRuns, ...(upstream.length ? [id] : []), ...own.slice(1).map(() => id)],
      unitId,
    };
    memo.set(id, value);
    return value;
  };
  // Where each run's last take-off leaves it (mm along it).
  const lastTap = new Map<string, number>();
  for (const spec of specs.values()) {
    if (spec.start.kind !== 'tap' || !specs.has(spec.start.parentRunId)) continue;
    const parent = specs.get(spec.start.parentRunId)!.path;
    const at = parent.slice(1, spec.start.legIndex + 1).reduce((total, point, index) => total + distance(parent[index]!, point), 0) + spec.start.stationMm;
    lastTap.set(spec.start.parentRunId, Math.max(lastTap.get(spec.start.parentRunId) ?? 0, at));
  }
  const out: TerminalPath[] = [];
  for (const [id, spec] of specs) {
    if (spec.end.kind !== 'terminal' || spec.path.length < 2) continue;
    const { points, segmentRuns, unitId } = chain(id, new Set());
    const own = alongFrom(spec.path.map((point) => ({ x: point.x, y: point.y })), lastTap.get(id) ?? 0);
    out.push({ runId: id, terminalId: spec.end.terminalId, unitId, points, segmentRuns, own });
  }
  return out;
}

/** A polyline from `fromMm` along it on. */
function alongFrom(points: readonly Point2D[], fromMm: number): Point2D[] {
  if (fromMm <= 0) return [...points];
  let travelled = 0;
  for (let i = 1; i < points.length; i += 1) {
    const length = distance(points[i - 1]!, points[i]!);
    if (travelled + length > fromMm) {
      const t = (fromMm - travelled) / length;
      const a = points[i - 1]!;
      const b = points[i]!;
      return [{ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, ...points.slice(i)];
    }
    travelled += length;
  }
  return [points[points.length - 1]!];
}

/**
 * Each terminal whose duct doubles back — its own branch by more than DOUBLE_BACK_MM, or its whole path from the
 * collar by more than DOUBLE_BACK_PATH_MM — how far and where (its own branch first: that is where it is mended).
 */
export function doublingBacks(runs: readonly HvacElement[]): DoublingBack[] {
  const out: DoublingBack[] = [];
  for (const path of terminalPaths(runs)) {
    const spigot = path.points[path.points.length - 1]!;
    const own = awayAndBack(path.own, spigot);
    if (own.awayMm > DOUBLE_BACK_MM && own.at) {
      out.push({ runId: path.runId, terminalId: path.terminalId, unitId: path.unitId, awayMm: Math.round(own.awayMm), at: own.at, atRunId: path.runId });
      continue;
    }
    const whole = awayAndBack(path.points, spigot);
    if (whole.awayMm > DOUBLE_BACK_PATH_MM && whole.at) {
      out.push({
        runId: path.runId, terminalId: path.terminalId, unitId: path.unitId, awayMm: Math.round(whole.awayMm), at: whole.at,
        atRunId: path.segmentRuns[whole.atSegment] ?? path.runId,
      });
    }
  }
  return out;
}

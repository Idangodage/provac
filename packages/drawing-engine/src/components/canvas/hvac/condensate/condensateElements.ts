/**
 * Solved condensate network → persisted `condensate-pipe` elements.
 *
 * One element per pipe between significant nodes (unit outlet, junction,
 * top of drop, termination). Fittings are derived here from the solved
 * geometry and stored on the element they sit on: socket bends, the wye
 * where a branch drops into the crown of a main, P-traps for
 * negative-pressure gravity units, rodding eyes and air vents at the head of
 * collective mains, wall sleeves, and the termination fitting (tundish,
 * waterless valve, external outlet).
 *
 * From standard fittings (settings `fittingSet: 'standard'`, condensateStandardFittings.ts) each carries its catalogue
 * part: the junction a tee with the branch dropping into it from the top (the branch's plumb drop kept), turns short
 * or long bends, a reducer where a main grows at a junction, a socket at each stock length, a cap on each rodding eye;
 * and a 45 degree offset too short for its two bends with a pipe between is not made (the run falls steeper instead).
 */
import type { HvacElement, Point2D } from '../../../../types';
import { segmentBoxDistance, type DuctBox } from '../duct/ductVolumes';
import { ownedElementSignature } from '../pipeEditRetention';

import { UNIT_CONNECTION_ZONE_MM, type ServiceSegment } from './condensateEnvironment';
import { distance, normalize, planStations, pointToSegmentDistance, samePoint } from './condensateGeometry';
import { LEAST_RISER_FOOT_ALONG_MM, type CondensateNetworkPlan, type NetNode, type SolvedCondensateNetwork } from './condensateNetworkPlanner';
import { getCondensatePipeSystem } from './condensatePipeCatalog';
import { condensateSegmentClosest, condensateSegmentDistance } from './condensateRiserClearance';
import type { CondensateDesignSettings } from './condensateSettings';
import { bendFitting, catalogPart, couplersOnStraights, leastFittingSpacingMm, teePart } from './condensateStandardFittings';
import { condensatePipeBounds } from './condensateTransforms';
import {
  CONDENSATE_PIPE_TYPE,
  isSurfaceDrainNetworkId,
  type CondensateConnection,
  type CondensateFitting,
  type CondensateNetworkOwnership,
  type CondensateSegmentRole,
  type Point3,
} from './condensateTypes';

export function hashCondensateText(text: string): string {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
  return (hash >>> 0).toString(36);
}

const round = (value: number) => Math.round(value * 2) / 2;

/** Fingerprint of the inputs a network was solved against (unit outlets + termination). */
export function condensateNetworkSourceSignature(network: {
  sink: Pick<SolvedCondensateNetwork['sink'], 'gullyId' | 'point' | 'terminalZ' | 'kind'>;
  units: ReadonlyArray<{ source: Pick<SolvedCondensateNetwork['units'][number]['source'], 'unitId' | 'point' | 'z'> }>;
}): string {
  return hashCondensateText(JSON.stringify({
    sink: [network.sink.gullyId, round(network.sink.point.x), round(network.sink.point.y), round(network.sink.terminalZ), network.sink.kind],
    units: network.units
      .map((unit) => [unit.source.unitId, round(unit.source.point.x), round(unit.source.point.y), round(unit.source.z)])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  }));
}

interface Chain {
  nodes: NetNode[];
  /** Crown point where the chain drops into a main (branches only). */
  crown: Point3 | null;
  joinTarget: NetNode | null;
  role: CondensateSegmentRole;
}

function vec3(node: NetNode): Point3 {
  return { x: node.point.x, y: node.point.y, z: node.z };
}

function buildChains(network: SolvedCondensateNetwork): Chain[] {
  const { nodes } = network;
  const byId = (id: string | null) => (id ? nodes.get(id) ?? null : null);
  const starts = [...nodes.values()].filter((node) => node.kind === 'port' || node.kind === 'junction' || node.kind === 'drop-top')
    .sort((a, b) => a.id.localeCompare(b.id));
  const chains: Chain[] = [];
  for (const start of starts) {
    const chainNodes: NetNode[] = [start];
    let crown: Point3 | null = null;
    let joinTarget: NetNode | null = null;
    let cursor = start;
    const guard = new Set<string>([start.id]);
    for (;;) {
      const next = byId(cursor.down);
      if (!next || guard.has(next.id)) break;
      guard.add(next.id);
      if (cursor.edge === 'join') {
        const main = network.sizes.get(next.id);
        crown = { x: next.point.x, y: next.point.y, z: next.z + (main?.outerDiameterMm ?? 32) / 2 };
        joinTarget = next;
        break;
      }
      chainNodes.push(next);
      if (next.kind === 'junction' || next.kind === 'drop-top' || next.kind === 'root') break;
      cursor = next;
    }
    const units = network.upstreamUnits.get(start.id) ?? [];
    const role: CondensateSegmentRole = start.kind === 'drop-top'
      ? (network.sink.kind === 'floor-gully' || network.sink.kind === 'roof-drain' ? 'drop' : 'terminal')
      : units.length <= 1 ? 'unit-branch' : 'main';
    if (chainNodes.length >= 2 || crown) chains.push({ nodes: chainNodes, crown, joinTarget, role });
  }
  return chains;
}

function dedupe3(points: Point3[]): Point3[] {
  const result: Point3[] = [];
  for (const point of points) {
    const last = result[result.length - 1];
    if (last && Math.abs(last.x - point.x) < 0.01 && Math.abs(last.y - point.y) < 0.01 && Math.abs(last.z - point.z) < 0.01) continue;
    result.push(point);
  }
  return result;
}

function direction3(a: Point3, b: Point3): Point3 {
  const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) || 1;
  return { x: (b.x - a.x) / length, y: (b.y - a.y) / length, z: (b.z - a.z) / length };
}

/** A drain from standard fittings: its pipe system. */
interface StandardFittings { pipeSystem: CondensateDesignSettings['pipeSystem'] }

function bendFittings(points: Point3[], nominalSize: string, outerDiameterMm: number, prefix: string, standard?: StandardFittings): CondensateFitting[] {
  const fittings: CondensateFitting[] = [];
  for (let index = 1; index < points.length - 1; index += 1) {
    const before = direction3(points[index - 1]!, points[index]!);
    const after = direction3(points[index]!, points[index + 1]!);
    const cosine = before.x * after.x + before.y * after.y + before.z * after.z;
    const angle = (Math.acos(Math.max(-1, Math.min(1, cosine))) * 180) / Math.PI;
    if (angle < 8) continue; // a slope change along a straight run needs no fitting
    const chosen = standard ? bendFitting(standard.pipeSystem, nominalSize, before, after, angle) : null;
    fittings.push({
      id: `${prefix}-bend-${index}`,
      kind: chosen?.kind ?? (angle > 60 ? 'elbow-90' : 'elbow-45'),
      point: points[index]!,
      nominalSize,
      outerDiameterMm,
      axis: after,
      note: `${Math.round(angle)}°`,
      ...(chosen?.part ? { part: chosen.part } : {}),
    });
  }
  return fittings;
}

/** Plan run kept at the design fall between a bend and the start of a 45° offset (mm). */
const OFFSET_MARGIN_MM = 20;
/** Extra fall (mm) above the design fall on one segment that is shaped as an offset. */
const OFFSET_TOLERANCE_MM = 3;
/** What a 45 degree offset needs from a range's fittings of a size (offsetDive), or none when the range lacks them. */
function offsetRoom(pipeSystem: CondensateDesignSettings['pipeSystem'], size: string): OffsetRoom | undefined {
  const bend45 = catalogPart(pipeSystem, 'bend-45', size);
  const bend90 = catalogPart(pipeSystem, 'bend-90-long', size) ?? catalogPart(pipeSystem, 'bend-90-short', size);
  const tee = catalogPart(pipeSystem, 'tee', size);
  if (!bend45) return undefined;
  const half = { zMm: bend45.zRunMm, socketDepthMm: bend45.socketDepthMm };
  const corner = bend90 ? { zMm: bend90.zRunMm, socketDepthMm: bend90.socketDepthMm } : half;
  // (At the segment's end the next fitting: a bend, or the tee a main runs into at a junction.)
  const next = tee && tee.zRunMm + tee.socketDepthMm > corner.zMm + corner.socketDepthMm ? { zMm: tee.zRunMm, socketDepthMm: tee.socketDepthMm } : corner;
  const short = catalogPart(pipeSystem, 'bend-90-short', size);
  const top = short ? { zMm: short.zRunMm, socketDepthMm: short.socketDepthMm } : corner;
  return { marginMm: Math.max(OFFSET_MARGIN_MM, leastFittingSpacingMm(corner, half)), endMarginMm: leastFittingSpacingMm(next, half),
    leastDiagonalMm: leastFittingSpacingMm(half, half) / Math.SQRT2, leastPlumbMm: leastFittingSpacingMm(top, half),
    leastDropMm: leastFittingSpacingMm(top, corner) };
}

/** Flexible drain hose climbs this far up the riser before the rigid pipe starts (mm). */
const DRAIN_HOSE_RISE_MM = 80;

function planDistance3(a: Point3, b: Point3): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/**
 * The segment a → b falls further than its design slope allows for (a level
 * change forced by a crossing, a lower main, or a branch dropping into a wye).
 * Site practice keeps the design fall and makes the step as a 45° offset right
 * before b; when the plan run is too short for all of it, the remainder is a
 * plumb drop at the top of the offset.
 */
/**
 * Room a 45 degree offset needs from standard fittings (mm): the plan run kept before it (a bend at the segment's
 * start, then the offset's first 45, a pipe home in both), and the least run of its slope (its two 45s with a pipe
 * between, centre to centre along the slope, over the square root of two in plan).
 */
interface OffsetRoom {
  marginMm: number; endMarginMm: number; leastDiagonalMm: number;
  /** A plumb drop between the offset's top bend (a short 90) and its 45: their two fittings with a pipe between. */
  leastPlumbMm: number;
  /** A plumb drop alone (no 45): its short 90 at the top and long 90 at the bottom with a pipe between. */
  leastDropMm: number;
}

function offsetDive(a: Point3, b: Point3, slope: number, room?: OffsetRoom): Point3[] {
  const run = planDistance3(a, b);
  const excess = (a.z - b.z) - slope * run;
  if (run < 1 || excess <= OFFSET_TOLERANCE_MM) return [a, b];
  const along = (distanceFromA: number) => (run > 1e-9 ? distanceFromA / run : 0);
  const ideal = excess / (1 - slope);
  if (room) return roomyOffsetDive(a, b, slope, run, ideal, room);
  const diagonal = Math.min(ideal, Math.max(0, run - OFFSET_MARGIN_MM));
  const startT = along(run - diagonal);
  const top: Point3 = { x: a.x + (b.x - a.x) * startT, y: a.y + (b.y - a.y) * startT, z: a.z - slope * (run - diagonal) };
  const plumb = (a.z - b.z) - slope * (run - diagonal) - diagonal;
  if (plumb <= 0.5) return [a, top, b];
  return [a, top, { ...top, z: top.z - plumb }, b];
}

/**
 * offsetDive from standard fittings: the offset keeps a straight before it for the fitting at the segment's start
 * and one after it for the fitting at its end (a bend, or the tee at a junction: a tee's run must be entered
 * straight), the run between at its design fall. An offset too short for its two 45s with a pipe between is not made:
 * the run falls steeper instead. A plumb drop where the run is too short for all the excess.
 */
function roomyOffsetDive(a: Point3, b: Point3, slope: number, run: number, ideal: number, room: OffsetRoom): Point3[] {
  let diagonal = Math.min(ideal, Math.max(0, run - room.marginMm - room.endMarginMm));
  let plumb = Math.max(0, (a.z - b.z) - slope * (run - diagonal) - diagonal);
  // (A plumb drop is none, or long enough for its bends: a short one takes more of the diagonal; too little diagonal
  // left, the whole of it plumb; too little for that, no offset.)
  if (plumb > 0.5 && plumb < room.leastPlumbMm) {
    diagonal -= (room.leastPlumbMm - plumb) / Math.max(1e-6, 1 - slope);
    plumb = room.leastPlumbMm;
  }
  if (diagonal < room.leastDiagonalMm) {
    const excess = (a.z - b.z) - slope * run;
    if (excess < room.leastDropMm || run < room.marginMm + room.endMarginMm) return [a, b];
    diagonal = 0;
    plumb = excess;
  }
  const at = (station: number) => ({ x: a.x + (b.x - a.x) * (station / run), y: a.y + (b.y - a.y) * (station / run) });
  const topStation = run - diagonal - room.endMarginMm;
  const top: Point3 = { ...at(topStation), z: a.z - slope * topStation };
  const bottom: Point3 = { ...at(topStation + diagonal), z: top.z - plumb - diagonal };
  const points: Point3[] = [a, top];
  if (plumb > 0.5) points.push({ ...top, z: top.z - plumb });
  points.push(bottom, b);
  return dedupe3(points);
}

/** The shortest leg two 90 degree bends (a short and a long, the larger) can stand on with a pipe between (mm). */
function shortJogMm(pipeSystem: CondensateDesignSettings['pipeSystem'], size: string): number {
  const short = catalogPart(pipeSystem, 'bend-90-short', size);
  const long = catalogPart(pipeSystem, 'bend-90-long', size) ?? short;
  if (!short || !long) return 0;
  return leastFittingSpacingMm({ zMm: short.zRunMm, socketDepthMm: short.socketDepthMm }, { zMm: long.zRunMm, socketDepthMm: long.socketDepthMm });
}

const planLength3 = (a: Point3, b: Point3) => Math.hypot(b.x - a.x, b.y - a.y);
/** Plan directions at right angles, or along each other (unit vectors; the first legs' lengths not zero). */
const across = (u: Point3, v: Point3) => Math.abs(u.x * v.x + u.y * v.y) < 0.02;
const along = (u: Point3, v: Point3) => Math.abs(u.x * v.y - u.y * v.x) < 0.02;
function planUnit(a: Point3, b: Point3): Point3 {
  const length = planLength3(a, b) || 1;
  return { x: (b.x - a.x) / length, y: (b.y - a.y) / length, z: 0 };
}

/**
 * Where a corner whose run moves by `move` meets the leg from it to `far` again: on the moved run's line (`runDirection`),
 * on the leg's old line, so the leg keeps its angle (a 90 degree leg stretches or shrinks; a 45 degree one slides along
 * the run). Null for any other angle: there is no standard bend for it.
 */
function cornerMeetingLeg(corner: Point3, move: { x: number; y: number }, runDirection: Point3, far: Point3): Point3 | null {
  const leg = planUnit(corner, far);
  const turn = runDirection.x * leg.y - runDirection.y * leg.x;
  if (Math.abs(turn) < 0.69) return null;
  const slide = -(move.x * leg.y - move.y * leg.x) / turn;
  return { ...corner, x: corner.x + move.x + slide * runDirection.x, y: corner.y + move.y + slide * runDirection.y };
}

/** Whether a repair's new legs (each [from, to]) keep clear of the other drains, the services and solid bodies. */
export type JogClearanceCheck = (legs: ReadonlyArray<readonly [Point3, Point3]>) => boolean;

export interface RelieveShortJogsOptions {
  /** A pumped unit's chain: its riser may move back along the hose's stub, the stub kept at least this long (mm). */
  leastStubMm?: number;
  /** The shortest a 45 degree leg can be between a 90 and a 45 (mm): a short leg's corner may be cut at 45 degrees. */
  leastDiagonalMm?: number;
  /** Absent: not judged. */
  clear?: JogClearanceCheck;
}

/**
 * `after` (a repair of `before`) with the stretch the repair changed graded again: from the last point it left as it
 * was to the first one after, each part between a riser, a drop or a leg steeper than 45 degrees (whose ends keep their
 * levels) falling evenly by plan length. A corner moved, or a jog lengthened, keeps no level of its own: kept, a jog's
 * fall of a millimetre on a leg lengthened to the least spacing is under the least fall (a 54 mm jog lengthened to
 * 105 mm with its 1 mm: 0.95 %), and a run's last legs share what is left unevenly (the user's insulated building,
 * 9 December 2026: 0.77 % then 1.33 % on a 1.10 % branch).
 */
function regradeRepair(before: readonly Point3[], after: readonly Point3[]): Point3[] {
  const same = (p: Point3, q: Point3) => Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.y - q.y) < 1e-6 && Math.abs(p.z - q.z) < 1e-6;
  let head = 0;
  while (head < before.length && head < after.length && same(before[head]!, after[head]!)) head += 1;
  let tail = 0;
  while (tail < before.length - head && tail < after.length - head && same(before[before.length - 1 - tail]!, after[after.length - 1 - tail]!)) tail += 1;
  const out = after.map((point) => ({ ...point }));
  const from = Math.max(0, head - 1);
  const to = Math.min(out.length - 1, out.length - tail);
  // (A riser, a drop or a steep leg: its two ends are where the levels were set, not a stretch to grade.)
  const fixed = (p: Point3, q: Point3) => planLength3(p, q) < 0.5 || Math.abs(p.z - q.z) > planLength3(p, q);
  const grade = (start: number, end: number) => {
    if (end - start < 2) return;
    let total = 0;
    for (let k = start + 1; k <= end; k += 1) total += planLength3(out[k - 1]!, out[k]!);
    if (!(total > 1e-6)) return;
    const fall = out[start]!.z - out[end]!.z;
    let run = 0;
    for (let k = start + 1; k < end; k += 1) {
      run += planLength3(out[k - 1]!, out[k]!);
      out[k] = { ...out[k]!, z: out[start]!.z - fall * (run / total) };
    }
  };
  let start = from;
  for (let index = from + 1; index <= to; index += 1) {
    if (fixed(out[index - 1]!, out[index]!)) {
      grade(start, index - 1);
      start = index;
    } else if (index === to) {
      grade(start, index);
    }
  }
  return out;
}

/** A point `distance` along the leg from `from` towards `to`, its level between theirs. */
function alongLeg(from: Point3, to: Point3, distanceMm: number): Point3 {
  const t = distanceMm / (planLength3(from, to) || 1);
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, z: from.z + (to.z - from.z) * t };
}

/**
 * From standard fittings: a level leg between two turns too short for their two fittings with a pipe between (`least`)
 * is taken out.
 * - At a pumped unit's riser top, a leg running back over the hose's stub: the riser moves back along the stub to its
 *   end (the hose shortens; the stub not below `leastStubMm`, the nearest riser foot the planner itself uses).
 * - Otherwise the long leg on one side of it moves across by its length, and the leg beyond that one meets it again
 *   (cornerMeetingLeg). After a plumb riser (its position fixed at the unit) the leg after moves; before a plumb drop
 *   (into a tee on the main) the leg before.
 * - Or the corner between the short leg and the long one is cut at 45 degrees, the long leg giving up the short leg's
 *   length, where the diagonal is long enough for its two bends (`leastDiagonalMm`).
 * - Or, last, the long leg moves away instead, the short leg lengthened to `least`.
 * - A short last leg after a drop (into the run of a tee at a junction): the drop slides back along the run before it.
 * A repair is made only where its new legs are clear (`clear`) and no leg ends shorter than `least`. The stretch it
 * changes falls evenly again between the levels either side of it (regradeRepair): no leg of it under the stretch's fall.
 */
export function relieveShortJogs(input: Point3[], least: number, options: RelieveShortJogsOptions = {}): Point3[] {
  if (!(least > 0)) return input;
  let points = input.map((point) => ({ ...point }));
  const vertical = (p: Point3 | undefined, q: Point3 | undefined) => Boolean(p && q && planLength3(p, q) < 0.5 && Math.abs(p.z - q.z) > 1);
  const level = (p: Point3, q: Point3) => planLength3(p, q) >= 0.5 && Math.abs(p.z - q.z) <= planLength3(p, q);
  const forward = (from: Point3, to: Point3, direction: Point3) => (to.x - from.x) * direction.x + (to.y - from.y) * direction.y;
  /** Takes `next` where its new legs (`legs`: unless named, those not lying along a leg of `points`) are clear. */
  const accept = (repaired: Point3[], legs?: ReadonlyArray<readonly [Point3, Point3]>): boolean => {
    // (The stretch it changed falls evenly again: regradeRepair.)
    const next = regradeRepair(points, repaired);
    if (options.clear) {
      const old = points.slice(1).map((point, index) => [points[index]!, point] as const);
      // (A leg that was there, or a piece of one the repair shortened, comes no nearer anything than it did.)
      const fresh = legs ?? next.slice(1).map((point, index) => [next[index]!, point] as const)
        .filter(([p, q]) => !old.some(([u, w]) => condensateSegmentDistance(p, p, u, w) < 0.5 && condensateSegmentDistance(q, q, u, w) < 0.5));
      if (!options.clear(fresh)) return false;
    }
    points = next;
    return true;
  };
  const diagonalFits = (length: number) => options.leastDiagonalMm !== undefined && length * Math.SQRT2 >= options.leastDiagonalMm - 1e-6;
  /** The far end of the straight run that starts at `from` going towards `from + step` (collinear legs, one way). */
  const runEnd = (from: number, step: 1 | -1): number => {
    let at = from + step;
    if (at < 0 || at >= points.length || !level(points[from]!, points[at]!)) return from;
    const direction = planUnit(points[from]!, points[at]!);
    while (at + step >= 0 && at + step < points.length && level(points[at]!, points[at + step]!)) {
      const next = planUnit(points[at]!, points[at + step]!);
      if (next.x * direction.x + next.y * direction.y < 0.999) break;
      at += step;
    }
    return at;
  };
  for (let pass = 0; pass < 8; pass += 1) {
    let changed = false;
    for (let i = 1; i + 1 < points.length && !changed; i += 1) {
      const a = points[i]!; const b = points[i + 1]!;
      const length = planLength3(a, b);
      if (length < 0.5 || length >= least - 1e-6 || !level(a, b)) continue;
      const shift = { x: b.x - a.x, y: b.y - a.y };
      const short = planUnit(a, b);
      // At a pumped unit's riser top, back over the stub: the riser moves back to the jog's end. (The stub stays on the
      // line the planner cleared from the outlet: only the moved riser is judged.)
      if (i === 2 && options.leastStubMm !== undefined && vertical(points[1], a) && level(points[0]!, points[1]!)) {
        const stub = planUnit(points[0]!, points[1]!);
        const foot = { ...points[1]!, x: points[1]!.x + shift.x, y: points[1]!.y + shift.y };
        if (short.x * stub.x + short.y * stub.y < -0.999 && forward(points[0]!, foot, stub) >= options.leastStubMm - 1e-6
          && accept([points[0]!, foot, ...points.slice(i + 1)], [[foot, b]])) {
          changed = true;
          continue;
        }
      }
      // (Lengthened instead, the jog moves the long leg away by the rest of `least`.)
      const away = { x: short.x * (least - length), y: short.y * (least - length) };
      // After a riser: the run after the jog moves back by it, the leg beyond it meeting it again; or the corner after
      // the jog is cut at 45 degrees; or the run moves away, the jog lengthened to `least`.
      if (vertical(points[i - 1], a)) {
        const runLast = runEnd(i + 1, 1);
        const beyondLast = runLast > i + 1 ? runEnd(runLast, 1) : runLast;
        const run = runLast > i + 1 ? planUnit(b, points[i + 2]!) : null;
        /** The points with the run after the jog moved by `move`; the jog kept (lengthened) or taken out. */
        const runMoved = (move: { x: number; y: number }, keepJog: boolean): Point3[] | null => {
          if (!run || beyondLast <= runLast || !across(short, run)) return null;
          const corner = cornerMeetingLeg(points[runLast]!, move, run, points[beyondLast]!);
          const start = keepJog ? { ...b, x: b.x + move.x, y: b.y + move.y } : a;
          const onward = planUnit(points[runLast]!, points[beyondLast]!);
          if (!corner || forward(start, corner, run) < least || planLength3(corner, points[beyondLast]!) < least
            || forward(corner, points[beyondLast]!, onward) <= 0) return null;
          // (Points of the run beyond that the corner passes are dropped: it begins at the corner.)
          const beyond = points.slice(runLast + 1, beyondLast).filter((point) => forward(corner, point, onward) > 1);
          const moved = points.slice(i + 2, runLast).map((point) => ({ ...point, x: point.x + move.x, y: point.y + move.y }))
            .filter((point) => forward(point, corner, run) > 1);
          return [...points.slice(0, i + 1), ...(keepJog ? [start] : []), ...moved, corner, ...beyond, ...points.slice(beyondLast)];
        };
        const cut = run && across(short, run) && diagonalFits(length) && planLength3(b, points[i + 2]!) > length + 1
          && forward(b, points[runLast]!, run) - length >= least
          ? [...points.slice(0, i + 1), alongLeg(b, points[i + 2]!, length), ...points.slice(i + 2)] : null;
        const tries = [runMoved({ x: -shift.x, y: -shift.y }, false), cut, runMoved(away, true)];
        if (tries.some((next) => next !== null && accept(next))) {
          changed = true;
          continue;
        }
        // The last leg, after a drop into the run of a tee: the drop slides back along the run before it.
        const before = i >= 2 ? runEnd(i - 1, -1) : i - 1;
        if (i + 1 === points.length - 1 && before < i - 1 && forward(points[before]!, points[i - 1]!, short) > 0
          && along(short, planUnit(points[before]!, points[i - 1]!))) {
          const back = least - length;
          const top = { ...points[i - 1]!, x: points[i - 1]!.x - short.x * back, y: points[i - 1]!.y - short.y * back };
          if (forward(points[before]!, top, short) >= least) {
            const kept = points.slice(before + 1, i - 1).filter((point) => forward(point, top, short) > 1);
            if (accept([...points.slice(0, before + 1), ...kept, top, { ...a, x: top.x, y: top.y }, b])) {
              changed = true;
              continue;
            }
          }
        }
      }
      // Before a drop (into a tee on the main): the run before the jog moves on by it, the leg behind it meeting it
      // again; or the corner before the jog is cut at 45 degrees; or the run moves away, the jog lengthened to `least`.
      if (vertical(b, points[i + 2])) {
        const runFirst = runEnd(i, -1);
        const behindFirst = runFirst < i ? runEnd(runFirst, -1) : runFirst;
        const run = runFirst < i ? planUnit(points[i - 1]!, a) : null;
        /** The points with the run before the jog moved by `move`; the jog kept (lengthened) or taken out. */
        const runMoved = (move: { x: number; y: number }, keepJog: boolean): Point3[] | null => {
          if (!run || behindFirst >= runFirst || !across(short, run)) return null;
          const corner = cornerMeetingLeg(points[runFirst]!, move, run, points[behindFirst]!);
          const end = keepJog ? { ...a, x: a.x + move.x, y: a.y + move.y } : b;
          const backward = planUnit(points[runFirst]!, points[behindFirst]!);
          if (!corner || forward(corner, end, run) < least || planLength3(points[behindFirst]!, corner) < least
            || forward(corner, points[behindFirst]!, backward) <= 0) return null;
          const behind = points.slice(behindFirst + 1, runFirst).filter((point) => forward(corner, point, backward) > 1);
          const moved = points.slice(runFirst + 1, i).map((point) => ({ ...point, x: point.x + move.x, y: point.y + move.y }))
            .filter((point) => forward(corner, point, run) > 1);
          return [...points.slice(0, behindFirst + 1), ...behind, corner, ...moved, ...(keepJog ? [end] : []), ...points.slice(i + 1)];
        };
        const cut = run && across(short, run) && diagonalFits(length) && planLength3(points[i - 1]!, a) > length + 1
          && forward(points[runFirst]!, a, run) - length >= least
          ? [...points.slice(0, i), alongLeg(a, points[i - 1]!, length), ...points.slice(i + 1)] : null;
        const tries = [runMoved(shift, false), cut, runMoved({ x: -away.x, y: -away.y }, true)];
        if (tries.some((next) => next !== null && accept(next))) {
          changed = true;
          continue;
        }
      }
    }
    if (!changed) break;
  }
  return points;
}

/**
 * Level changes shaped as 45° offsets. `slopes[i]` is the design fall
 * (fraction) of segment i → i+1. A chain that ends in a plumb step into the
 * crown of a main enters it at 45° from above instead (a wye rolled up).
 */
function shapeLevelChanges(points: Point3[], slopes: number[], endsInCrown: boolean, room?: OffsetRoom): Point3[] {
  let working = points;
  let workingSlopes = slopes;
  if (endsInCrown && working.length >= 3) {
    const crown = working[working.length - 1]!;
    const branchEnd = working[working.length - 2]!;
    const before = working[working.length - 3]!;
    if (planDistance3(branchEnd, crown) < 0.5 && planDistance3(before, branchEnd) >= 1) {
      // Treat before → crown as one diving segment along the branch's last leg.
      working = [...working.slice(0, -2), crown];
      workingSlopes = [...slopes.slice(0, working.length - 2), slopes[slopes.length - 2] ?? slopes[slopes.length - 1] ?? 0.01];
    }
  }
  const result: Point3[] = [working[0]!];
  for (let index = 1; index < working.length; index += 1) {
    const shaped = offsetDive(working[index - 1]!, working[index]!, workingSlopes[index - 1] ?? 0.01, room);
    result.push(...shaped.slice(1));
  }
  return result;
}

function drainHoseLength(points: Point3[], pumped: boolean): number {
  if (!pumped || points.length < 3) return 0;
  const [port, foot, riserTop] = points as [Point3, Point3, Point3];
  const rise = riserTop.z - foot.z;
  if (planDistance3(foot, riserTop) > 0.5 || rise <= 0) return 0;
  return Math.hypot(foot.x - port.x, foot.y - port.y, foot.z - port.z) + Math.min(DRAIN_HOSE_RISE_MM, rise / 2);
}

function pointAtStation(points: Point3[], station: number): Point3 {
  const stations = planStations(points);
  for (let index = 1; index < points.length; index += 1) {
    if (station <= stations[index]! + 1e-9) {
      const span = stations[index]! - stations[index - 1]!;
      const t = span > 1e-9 ? (station - stations[index - 1]!) / span : 0;
      const a = points[index - 1]!;
      const b = points[index]!;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
    }
  }
  return points[points.length - 1]!;
}

export interface BuildCondensateElementsOptions {
  settings: CondensateDesignSettings;
  idFactory: (prefix: string) => string;
  /** Design soffit the hanger rods are fixed to. */
  soffitMm?: number;
}

/** A chain's centreline before its fittings, and what its short legs may be relieved by (relieveDrainJogs). */
interface ShapedChain {
  points: Point3[];
  radiusMm: number;
  jogMm: number;
  leastStubMm?: number;
  leastDiagonalMm?: number;
  /** A unit's branch: the unit, and its outlet (its own services within the connection zone need only their radii). */
  unitId?: string;
  port?: Point3;
}

interface PreparedNetwork { chains: Chain[]; shaped: ShapedChain[] }

function chainSize(network: SolvedCondensateNetwork, chain: Chain, system: ReturnType<typeof getCondensatePipeSystem>) {
  return network.sizes.get(chain.nodes[0]!.id) ?? network.sizes.get(chain.nodes[1]?.id ?? '') ?? system.sizes[1] ?? system.sizes[0]!;
}

/** The shortest a 45 degree leg can be between a short 90 and a 45 with a pipe between (mm). */
function diagonalJogMm(pipeSystem: CondensateDesignSettings['pipeSystem'], size: string): number | undefined {
  const short = catalogPart(pipeSystem, 'bend-90-short', size);
  const half = catalogPart(pipeSystem, 'bend-45', size);
  if (!short || !half) return undefined;
  return leastFittingSpacingMm({ zMm: short.zRunMm, socketDepthMm: short.socketDepthMm }, { zMm: half.zRunMm, socketDepthMm: half.socketDepthMm });
}

/** Each chain of a network with its level changes shaped (45 degree offsets), before any short leg is relieved. */
function prepareNetworkChains(network: SolvedCondensateNetwork, settings: CondensateDesignSettings): PreparedNetwork {
  const system = getCondensatePipeSystem(settings.pipeSystem);
  const standard = settings.fittingSet === 'standard' ? system.id : undefined;
  const pumpedIds = new Set(network.units.filter((unit) => unit.pumped).map((unit) => unit.source.unitId));
  const hoseInModelIds = new Set(network.units.filter((unit) => unit.source.hoseInModel).map((unit) => unit.source.unitId));
  const chains = buildChains(network);
  const shaped = chains.map((chain): ShapedChain => {
    const first = chain.nodes[0]!;
    const size = chainSize(network, chain, system);
    const rawNodes = [...chain.nodes.map(vec3), ...(chain.crown ? [chain.crown] : [])];
    // Design fall of each segment (the upstream node's slope), crown step included.
    const segmentSlopes = rawNodes.slice(1).map((_, index) => {
      const node = chain.nodes[Math.min(index, chain.nodes.length - 1)]!;
      return (network.slopes.get(node.id) ?? network.mainSlopePercent) / 100;
    });
    // From standard fittings: the branch keeps its plumb drop into the tee's top, and offsets have room for their parts.
    const room = standard ? offsetRoom(standard, size.nominalSize) : undefined;
    const points = dedupe3(chain.role === 'drop' || chain.role === 'terminal'
      ? rawNodes
      : shapeLevelChanges(rawNodes, segmentSlopes, Boolean(chain.crown) && !standard, room));
    const jogMm = standard ? shortJogMm(standard, size.nominalSize) : 0;
    const unitId = first.kind === 'port' ? first.unitId : undefined;
    // (A riser moved back along its stub: the hose takes the shorter stub; a maker's hose ends at the outlet, so the
    // rigid stub after it keeps room for its own bend.)
    const leastStubMm = unitId && pumpedIds.has(unitId)
      ? (hoseInModelIds.has(unitId) ? Math.max(LEAST_RISER_FOOT_ALONG_MM, jogMm) : LEAST_RISER_FOOT_ALONG_MM) : undefined;
    const leastDiagonalMm = standard ? diagonalJogMm(standard, size.nominalSize) : undefined;
    return {
      points, radiusMm: size.outerDiameterMm / 2 + settings.insulationThicknessMm, jogMm,
      ...(leastStubMm !== undefined ? { leastStubMm } : {}), ...(leastDiagonalMm !== undefined ? { leastDiagonalMm } : {}),
      ...(unitId ? { unitId, port: points[0] } : {}),
    };
  });
  return { chains, shaped };
}

/** What a short leg's repair keeps clear of, as the drain router does: the scene's services and solid bodies. */
export interface DrainJogSurroundings {
  services: ReadonlyArray<ServiceSegment>;
  solids: ReadonlyArray<DuctBox>;
  /** The gap kept to another service or drain (CondensateDesignSettings.refrigerantClearanceMm, mm). */
  gapMm: number;
}

/**
 * From standard fittings: every chain's short legs relieved (relieveShortJogs), chain by chain, each repair kept only
 * where its new legs stay clear as the router keeps a route clear: of the other drains (every network's, as relieved so
 * far; two that meet at a junction touch there, so not within the gap of it), the scene's services (a unit's own within
 * its connection zone need only their radii) and solid bodies.
 */
function relieveDrainJogs(networks: readonly PreparedNetwork[], surroundings: DrainJogSurroundings): void {
  const all = networks.flatMap((network) => network.shaped);
  for (const chain of all) {
    if (!(chain.jogMm > 0)) continue;
    chain.points = relieveShortJogs(chain.points, chain.jogMm, {
      ...(chain.leastStubMm !== undefined ? { leastStubMm: chain.leastStubMm } : {}),
      ...(chain.leastDiagonalMm !== undefined ? { leastDiagonalMm: chain.leastDiagonalMm } : {}),
      clear: (legs) => legs.every(([a, b]) => drainLegIsClear(a, b, chain, all, surroundings)),
    });
  }
}

function drainLegIsClear(a: Point3, b: Point3, chain: ShapedChain, all: readonly ShapedChain[], surroundings: DrainJogSurroundings): boolean {
  for (const other of all) {
    if (other === chain || other.points.length < 2) continue;
    const required = chain.radiusMm + other.radiusMm + surroundings.gapMm;
    const meetings = meetingPoints(chain.points, other.points);
    for (let index = 1; index < other.points.length; index += 1) {
      const { distance: apart, s } = condensateSegmentClosest(a, b, other.points[index - 1]!, other.points[index]!);
      if (apart >= required - 1e-6) continue;
      const at = { x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s };
      if (meetings.some((point) => Math.hypot(point.x - at.x, point.y - at.y) <= required + 1)) continue;
      return false;
    }
  }
  for (const service of surroundings.services) {
    const own = chain.unitId !== undefined && chain.port !== undefined && service.service !== 'drain'
      && service.connectedUnitIds.includes(chain.unitId) && Math.hypot(a.x - chain.port.x, a.y - chain.port.y) <= UNIT_CONNECTION_ZONE_MM;
    if (condensateSegmentDistance(a, b, service.a, service.b) < chain.radiusMm + service.radiusMm + (own ? 0 : surroundings.gapMm) - 1e-6) return false;
  }
  return surroundings.solids.every((solid) => segmentBoxDistance(a, b, solid).distance >= chain.radiusMm - 1e-6);
}

/** Where two drains meet: an end of either lying on the other, in plan. */
function meetingPoints(p: readonly Point3[], q: readonly Point3[]): Point3[] {
  const onLine = (point: Point3, line: readonly Point3[]) => line.slice(1).some((next, index) => pointToSegmentDistance(point, line[index]!, next) <= 1);
  return [p[0]!, p.at(-1)!].filter((point) => onLine(point, q)).concat([q[0]!, q.at(-1)!].filter((point) => onLine(point, p)));
}

export function buildCondensateNetworkElements(
  network: SolvedCondensateNetwork,
  options: BuildCondensateElementsOptions,
  prepared?: PreparedNetwork,
): HvacElement[] {
  const { settings } = options;
  const system = getCondensatePipeSystem(settings.pipeSystem);
  // (Built alone, its short legs are relieved clear of its own drains only: buildCondensatePlanElements knows the rest.)
  const ready = prepared ?? prepareNetworkChains(network, settings);
  if (!prepared && settings.fittingSet === 'standard') relieveDrainJogs([ready], { services: [], solids: [], gapMm: settings.refrigerantClearanceMm });
  const { chains } = ready;
  const unitById = new Map(network.units.map((unit) => [unit.source.unitId, unit]));
  const sourceSignature = condensateNetworkSourceSignature(network);
  const allUnitIds = network.units.map((unit) => unit.source.unitId).sort();
  const elements: HvacElement[] = [];
  const pumpedIds = new Set(network.units.filter((unit) => unit.pumped).map((unit) => unit.source.unitId));
  // A unit whose maker model shows its supplied drain hose drains from the hose's end: no second hose is drawn.
  const hoseInModelIds = new Set(network.units.filter((unit) => unit.source.hoseInModel).map((unit) => unit.source.unitId));

  // Heads of collective mains: junctions fed only by unit branches.
  const inflow = new Map<string, NetNode[]>();
  for (const node of network.nodes.values()) {
    if (!node.down) continue;
    const list = inflow.get(node.down) ?? [];
    list.push(node);
    inflow.set(node.down, list);
  }
  const headJunctions = new Set<string>();
  for (const node of network.nodes.values()) {
    if (node.kind !== 'junction') continue;
    const feedsFromMain = (inflow.get(node.id) ?? []).some((upstream) => (network.upstreamUnits.get(upstream.id) ?? []).length > 1);
    if (!feedsFromMain) headJunctions.add(node.id);
  }

  chains.forEach((chain, chainIndex) => {
    const first = chain.nodes[0]!;
    const size = chainSize(network, chain, system);
    const upstreamUnitIds = network.upstreamUnits.get(first.id) ?? [];
    const capacity = upstreamUnitIds.reduce((sum, id) => sum + (unitById.get(id)?.source.capacityKw ?? 0), 0);
    const chainPumped = first.kind === 'port' && first.unitId ? pumpedIds.has(first.unitId) : false;
    const standard: StandardFittings | undefined = settings.fittingSet === 'standard' ? { pipeSystem: system.id } : undefined;
    const hoseInModel = first.kind === 'port' && Boolean(first.unitId && hoseInModelIds.has(first.unitId));
    // (Its level changes shaped, and from standard fittings its short legs relieved: prepareNetworkChains, relieveDrainJogs.)
    const points = ready.shaped[chainIndex]!.points;
    if (points.length < 2) return;
    const prefix = `f${chainIndex}`;
    // (From standard fittings a turn inside a pumped unit's hose is the hose's own: no bend is bought there.)
    const hoseMm = standard && !hoseInModel ? drainHoseLength(points, chainPumped) : 0;
    const vertexStations = points.map((_, index) => points.slice(1, index + 1).reduce((sum, point, at) => sum + Math.hypot(point.x - points[at]!.x, point.y - points[at]!.y, point.z - points[at]!.z), 0));
    const fittings: CondensateFitting[] = bendFittings(points, size.nominalSize, size.outerDiameterMm, prefix, standard)
      .filter((fitting) => !(hoseMm > 0 && vertexStations[points.indexOf(fitting.point)]! <= hoseMm + 0.5));
    const cap = standard ? catalogPart(standard.pipeSystem, 'cap', size.nominalSize) : null;
    const add = (fitting: Omit<CondensateFitting, 'id' | 'nominalSize' | 'outerDiameterMm'>, id: string) => {
      fittings.push({ id: `${prefix}-${id}`, nominalSize: size.nominalSize, outerDiameterMm: size.outerDiameterMm, ...fitting,
        // (A rodding eye from standard fittings is closed with the range's cap.)
        ...(fitting.kind === 'cleanout' && cap ? { part: cap } : {}) });
    };

    // Wye where a branch drops into the crown of a main.
    if (chain.crown && chain.joinTarget) {
      const main = chain.joinTarget;
      const mainDown = main.down ? network.nodes.get(main.down) : null;
      const flow = mainDown ? normalize({ x: mainDown.point.x - main.point.x, y: mainDown.point.y - main.point.y }) : { x: 1, y: 0 };
      const mainSize = network.sizes.get(main.id) ?? size;
      const approach = points.length >= 2 ? direction3(points[points.length - 1]!, points[points.length - 2]!) : { x: 0, y: 0, z: 1 };
      const tee = standard ? teePart(standard.pipeSystem, mainSize.nominalSize, size.nominalSize) : null;
      fittings.push({
        id: `${prefix}-wye`,
        kind: standard ? 'tee' : 'wye',
        point: { x: main.point.x, y: main.point.y, z: main.z },
        nominalSize: mainSize.nominalSize,
        outerDiameterMm: mainSize.outerDiameterMm,
        axis: { x: flow.x, y: flow.y, z: 0 },
        // (A tee's branch is up: the branch drops into it.)
        branchAxis: standard ? { x: 0, y: 0, z: 1 } : approach,
        note: `branch ${size.nominalSize} from the top`,
        ...(tee ? { part: tee } : {}),
      });
    }
    // From standard fittings: a main that grows where it joins the next one, a reducer at its end.
    const lastNode = chain.nodes[chain.nodes.length - 1]!;
    const nextSize = standard && !chain.crown && lastNode.kind === 'junction' ? network.sizes.get(lastNode.id) : undefined;
    if (standard && nextSize && nextSize.outerDiameterMm > size.outerDiameterMm + 0.5) {
      const reducer = catalogPart(standard.pipeSystem, 'reducer', nextSize.nominalSize, size.nominalSize);
      fittings.push({ id: `${prefix}-reducer`, kind: 'reducer', point: vec3(lastNode), nominalSize: nextSize.nominalSize,
        outerDiameterMm: nextSize.outerDiameterMm, axis: points.length >= 2 ? direction3(points[points.length - 2]!, points[points.length - 1]!) : { x: 1, y: 0, z: 0 },
        note: `${nextSize.nominalSize} x ${size.nominalSize}`, ...(reducer ? { part: reducer } : {}) });
    }

    // Unit outlet: trap for a negative-pressure gravity unit.
    if (first.kind === 'port' && first.unitId) {
      const unit = unitById.get(first.unitId);
      const stub = first.down ? network.nodes.get(first.down) : null;
      if (unit?.trap && stub) {
        const esp = unit.source.externalStaticPressurePa ?? 100;
        const depth = Math.ceil(esp * 0.102 + settings.trapSealMarginMm);
        add({ kind: 'p-trap', point: vec3(stub), axis: { ...unit.source.direction, z: 0 }, note: `${depth}` }, 'trap');
      }
    }

    // Head of a collective main: rodding eye, plus an air vent when pumped units feed it.
    if (first.kind === 'junction' && headJunctions.has(first.id) && chain.role === 'main') {
      const next = chain.nodes[1];
      const back = next ? normalize({ x: first.point.x - next.point.x, y: first.point.y - next.point.y }) : { x: -1, y: 0 };
      add({ kind: 'cleanout', point: vec3(first), axis: { x: back.x, y: back.y, z: 0 }, note: 'rodding eye at head of main' }, 'head-co');
      if (settings.airVentForPumpedMains && upstreamUnitIds.some((id) => pumpedIds.has(id))) {
        add({ kind: 'air-vent', point: { x: first.point.x, y: first.point.y, z: first.z + size.outerDiameterMm / 2 }, axis: { x: 0, y: 0, z: 1 }, note: 'air vent at the head of the collective main' }, 'vent');
      }
    }

    // Intermediate rodding eyes on long mains.
    if (chain.role === 'main') {
      const stations = planStations(points);
      const total = stations[stations.length - 1]!;
      for (let station = settings.cleanoutMaxSpacingMm; station < total - 500; station += settings.cleanoutMaxSpacingMm) {
        add({ kind: 'cleanout', point: pointAtStation(points, station), note: 'intermediate rodding eye' }, `co-${Math.round(station)}`);
      }
    }

    // Termination.
    if (first.kind === 'drop-top') {
      const root = chain.nodes[chain.nodes.length - 1]!;
      add({ kind: 'cleanout', point: vec3(first), axis: { x: 0, y: 0, z: 1 }, note: 'access at top of drop' }, 'drop-co');
      if (network.sink.kind === 'floor-gully') {
        add({ kind: 'tundish', point: vec3(root), axis: { x: 0, y: 0, z: -1 }, note: 'air break into tundish' }, 'tundish');
      } else if (network.sink.kind === 'roof-drain') {
        add({ kind: 'terminal-outlet', point: vec3(root), axis: { x: 0, y: 0, z: -1 }, note: 'air break over the roof drain' }, 'roof-outlet');
      } else if (network.sink.kind === 'stack-connection') {
        if (network.sink.trap === 'hepvo') add({ kind: 'hepvo', point: { ...vec3(root), z: root.z + network.sink.minimumDropMm / 2 }, axis: { x: 0, y: 0, z: -1 } }, 'hepvo');
        else if (network.sink.trap === 'p-trap') add({ kind: 'p-trap', point: vec3(first), note: '75' }, 'stack-trap');
        add({ kind: 'stack-wye', point: vec3(root), axis: { x: 0, y: 0, z: -1 }, note: 'branch into stack from above' }, 'stack-wye');
      } else {
        const normal = network.sink.wallNormal ?? { x: 1, y: 0 };
        add({ kind: 'wall-sleeve', point: vec3(root), axis: { x: normal.x, y: normal.y, z: 0 } }, 'ext-sleeve');
        add({ kind: 'terminal-outlet', point: { x: root.point.x + normal.x * 150, y: root.point.y + normal.y * 150, z: root.z }, axis: { x: normal.x, y: normal.y, z: 0 } }, 'ext-outlet');
      }
    }

    // Wall penetrations along this pipe.
    network.wallCrossings.forEach((crossing, index) => {
      for (let segment = 1; segment < points.length; segment += 1) {
        const a = points[segment - 1]!;
        const b = points[segment]!;
        if (pointToSegmentDistance(crossing.point, a, b) > 1) continue;
        const span = distance(a, b);
        const t = span > 1e-6 ? distance(a, crossing.point) / span : 0;
        add({ kind: 'wall-sleeve', point: { x: crossing.point.x, y: crossing.point.y, z: a.z + (b.z - a.z) * t }, axis: direction3(a, b), note: crossing.wallId }, `sleeve-${index}`);
        break;
      }
    });

    if (standard) fittings.push(...couplersOnStraights(points, { pipeSystem: standard.pipeSystem, size: size.nominalSize,
      outerDiameterMm: size.outerDiameterMm, stockLengthMm: settings.pipeStockLengthMm, prefix }));

    const planPoints: Point2D[] = [];
    for (const point of points) {
      const last = planPoints[planPoints.length - 1];
      if (!last || !samePoint(last, point, 0.01)) planPoints.push({ x: point.x, y: point.y });
    }
    if (planPoints.length === 1) planPoints.push({ ...planPoints[0]! });

    const last = chain.nodes[chain.nodes.length - 1]!;
    const connection = (node: NetNode): CondensateConnection => {
      if (node.kind === 'port') return { kind: 'unit-drain', unitId: node.unitId, point: node.point, z: node.z };
      if (node.kind === 'root') return { kind: 'gully', gullyId: network.sink.gullyId, point: node.point, z: node.z };
      return { kind: 'junction', nodeId: node.id, point: node.point, z: node.z };
    };
    const drainEnd = chain.crown && chain.joinTarget
      ? { kind: 'junction' as const, nodeId: chain.joinTarget.id, point: chain.joinTarget.point, z: chain.crown.z }
      : connection(last);
    const slopes = chain.nodes.map((node) => network.slopes.get(node.id)).filter((value): value is number => value !== undefined);
    const designSlope = slopes.length ? Math.min(...slopes) : network.mainSlopePercent;
    const pumped = first.kind === 'port' && first.unitId ? pumpedIds.has(first.unitId) : false;
    const radius = size.outerDiameterMm / 2 + settings.insulationThicknessMm;
    const ownership: CondensateNetworkOwnership = {
      version: 1,
      networkId: network.networkId,
      gullyId: network.sink.gullyId,
      unitIds: allUnitIds,
      signature: '',
      sourceSignature,
    };
    const element: HvacElement = {
      id: options.idFactory('cdp'),
      type: CONDENSATE_PIPE_TYPE,
      category: 'accessory',
      subtype: chain.role,
      modelLabel: `Condensate ${system.label} ${size.nominalSize}`,
      label: `CD ${size.nominalSize}`,
      rotation: 0,
      mountType: 'ceiling',
      supplyZoneRatio: 0.5,
      ...condensatePipeBounds(points, radius),
      properties: {
        routePoints: planPoints,
        routeNodes3d: points,
        pipeSystem: system.id,
        nominalSize: size.nominalSize,
        outerDiameterMm: size.outerDiameterMm,
        innerDiameterMm: size.innerDiameterMm,
        insulationThicknessMm: settings.insulationThicknessMm,
        designSlopePercent: Math.round(designSlope * 1000) / 1000,
        segmentRole: chain.role,
        drainStart: connection(first),
        drainEnd,
        upstreamUnitIds,
        upstreamCapacityKw: Math.round(capacity * 100) / 100,
        fittings,
        pumped,
        drainHoseLengthMm: hoseInModel ? 0 : Math.round(drainHoseLength(points, pumped) * 10) / 10,
        ...(options.soffitMm !== undefined ? {
          hangers: {
            topZ: options.soffitMm,
            supportSpacingHorizontalMm: settings.supportSpacingHorizontalMm,
            supportSpacingVerticalMm: settings.supportSpacingVerticalMm,
            supportNearFittingMm: settings.supportNearFittingMm,
          },
        } : {}),
        condensateNetwork: ownership,
      },
    };
    ownership.signature = ownedElementSignature(element, 'condensateNetwork');
    elements.push(element);
  });
  return elements;
}

export function buildCondensatePlanElements(plan: CondensateNetworkPlan, options: BuildCondensateElementsOptions): HvacElement[] {
  const prepared = plan.networks.map((network) => prepareNetworkChains(network, options.settings));
  // From standard fittings a short jog between two turns (a pump riser's top, then a little leg before the run turns; a
  // little leg before a branch's drop into its tee) is taken out where that stays clear of everything around it.
  if (options.settings.fittingSet === 'standard') {
    relieveDrainJogs(prepared, { services: plan.environment.services, solids: plan.environment.solids, gapMm: options.settings.refrigerantClearanceMm });
  }
  // (A drain on a roof, the ground or a floor stands on its stands or the floor: no hangers from the soffit.)
  return plan.networks.flatMap((network, index) => {
    const { soffitMm: _soffit, ...rest } = options;
    const own = isSurfaceDrainNetworkId(network.networkId) ? rest : { soffitMm: plan.envelope.soffitMm, ...options };
    return buildCondensateNetworkElements(network, own, prepared[index]);
  });
}

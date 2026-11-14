/**
 * Drains built from standard fittings (condensateSettings `fittingSet: 'standard'`): the catalogue part each fitting
 * is (pvcFittingCatalog.ts), chosen as a fitter would, and the pipe cut between fittings.
 *
 *  - A junction: a tee whose branch is up, the branch dropping into it from the top (a reducing tee where the branch is
 *    smaller), so water in the main cannot back up into an idle branch.
 *  - A turn: a 45 or 90 degree bend, as near as the turn is. A 90 where the water turns from falling to running along,
 *    or turns along the level, is a long bend (it sweeps: the flow is not thrown against the wall); one where it turns
 *    down into a drop, or on a pumped riser (up into it, over at its top), a short bend (DWV practice, IPC 706.3).
 *    Past a pumped riser's top the water runs by gravity, as on any other drain.
 *  - A change of size: a reducer. A joint between two stock lengths: a socket (coupler). An end: a cap.
 *
 * A fitting the range does not make is made of parts (composePvcFitting): a long bend of two 45s, a reducing tee of
 * the equal tee and a reducer. Pure: no element, store or renderer imports.
 */
import type { CondensateFitting, CondensateFittingPart, CondensatePipeSystemId, Point3 } from './condensateTypes';
import { composePvcFitting, PVC_FITTING_RANGES, pvcCutLength, type PvcFittingKind } from './pvcFittingCatalog';

/** A turn of at least this much is a 90 degree bend; less, a 45 (degrees). */
const NINETY_FROM_DEG = 67.5;
/** A leg steeper than this (its unit direction's z) runs up or down, not along. */
const VERTICAL_Z = 0.7;

/** The catalogue part of a kind and size in a pipe system's range, or null when the range cannot make it. */
export function catalogPart(pipeSystem: CondensatePipeSystemId, kind: PvcFittingKind, size: string, branchSize?: string): CondensateFittingPart | null {
  const assembly = composePvcFitting(pipeSystem, kind, size, branchSize);
  if (!assembly) return null;
  const first = assembly.parts[0]!;
  const range = PVC_FITTING_RANGES[pipeSystem];
  const last = assembly.parts.at(-1)!;
  return {
    catalogueKind: kind,
    size,
    ...(branchSize ? { branchSize } : {}),
    ...(first.model ? { model: first.model } : {}),
    maker: range.maker,
    standard: range.standard,
    zRunMm: assembly.zRunMm,
    zBranchMm: assembly.zBranchMm,
    socketDepthMm: first.socketDepthMm,
    ...(last.branchSocketDepthMm !== undefined || first.branchSocketDepthMm !== undefined
      ? { branchSocketDepthMm: last.branchSocketDepthMm ?? first.branchSocketDepthMm! } : {}),
    ...(assembly.parts.length === 1 && first.radiusMm !== undefined ? { radiusMm: first.radiusMm } : {}),
    basis: assembly.parts.some((part) => part.basis === 'planning') ? 'planning' : 'published',
    count: assembly.parts.length,
    bought: assembly.parts.map((part) => ({ catalogueKind: part.kind, size: part.size, ...(part.branchSize ? { branchSize: part.branchSize } : {}),
      ...(part.model ? { model: part.model } : {}) })),
    ...(assembly.note ? { note: assembly.note } : {}),
  };
}

/**
 * The bend a turn takes, by the directions the water has into and out of it (unit vectors, downstream): its kind as
 * drawn (elbow-45 / elbow-90) and its catalogue part. (A pumped line's turns are told by their legs: up its riser and
 * over at the top short, under pressure; past the top it runs by gravity.)
 */
export function bendFitting(pipeSystem: CondensatePipeSystemId, size: string, before: Point3, after: Point3, angleDeg: number):
  { kind: 'elbow-90' | 'elbow-45'; part: CondensateFittingPart | null } {
  if (angleDeg < NINETY_FROM_DEG) return { kind: 'elbow-45', part: catalogPart(pipeSystem, 'bend-45', size) };
  const intoDrop = before.z > -VERTICAL_Z && after.z < -VERTICAL_Z;
  const short = intoDrop || before.z > VERTICAL_Z || after.z > VERTICAL_Z;
  return { kind: 'elbow-90', part: catalogPart(pipeSystem, short ? 'bend-90-short' : 'bend-90-long', size) };
}

/** The tee a branch drops into from the top: equal, or reducing where the branch is smaller (its part). */
export function teePart(pipeSystem: CondensatePipeSystemId, runSize: string, branchSize: string): CondensateFittingPart | null {
  if (branchSize === runSize) return catalogPart(pipeSystem, 'tee', runSize);
  return catalogPart(pipeSystem, 'reducing-tee', runSize, branchSize) ?? catalogPart(pipeSystem, 'tee', runSize);
}

/**
 * The least centre-to-centre distance two fittings can stand at with a pipe between them that enters both sockets
 * home (mm): their laying lengths and their sockets' depths (pvcCutLength).
 */
export function leastFittingSpacingMm(a: { zMm: number; socketDepthMm: number }, b: { zMm: number; socketDepthMm: number }): number {
  return a.zMm + b.zMm + a.socketDepthMm + b.socketDepthMm;
}

/** The pipe between two fittings `centreToCentreMm` apart, as pvcCutLength (cut, visible, fits). */
export function pipeBetween(centreToCentreMm: number, a: { zMm: number; socketDepthMm: number }, b: { zMm: number; socketDepthMm: number }) {
  return pvcCutLength(centreToCentreMm, a, b);
}

/** A point at a 3D station along a polyline. */
function pointAt(points: readonly Point3[], station: number): Point3 {
  let walked = 0;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!; const b = points[index]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    if (station <= walked + length + 1e-9) {
      const t = length > 1e-9 ? (station - walked) / length : 0;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
    }
    walked += length;
  }
  return { ...points[points.length - 1]! };
}

/**
 * The couplers on a drain's straights: wherever a straight between two turns is longer than the stock length the pipe
 * is bought in, a socket at each stock length from the straight's start (the first piece cut whole from its bar).
 */
export function couplersOnStraights(points: readonly Point3[], options: { pipeSystem: CondensatePipeSystemId; size: string; outerDiameterMm: number;
  stockLengthMm: number; prefix: string }): CondensateFitting[] {
  const socket = catalogPart(options.pipeSystem, 'socket', options.size);
  if (!socket || !(options.stockLengthMm > 0)) return [];
  const fittings: CondensateFitting[] = [];
  let walked = 0;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!; const b = points[index]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    const axis = length > 1e-9 ? { x: (b.x - a.x) / length, y: (b.y - a.y) / length, z: (b.z - a.z) / length } : { x: 1, y: 0, z: 0 };
    // (The last piece no shorter than what a fitter can push home into a socket at each end and still see: the last
    // coupler moved back where the straight's remainder would be less.)
    const leastPiece = 2 * socket.socketDepthMm + 2 * socket.zRunMm + 100;
    const stations: number[] = [];
    for (let at = options.stockLengthMm; at < length - 1e-6; at += options.stockLengthMm) stations.push(at);
    if (stations.length && length - stations.at(-1)! < leastPiece) stations[stations.length - 1] = Math.max(leastPiece, length - leastPiece);
    for (const at of stations) {
      if (at < leastPiece - 1e-6 || length - at < leastPiece - 1e-6) continue;
      fittings.push({ id: `${options.prefix}-socket-${index}-${Math.round(at)}`, kind: 'socket', point: pointAt(points, walked + at),
        nominalSize: options.size, outerDiameterMm: options.outerDiameterMm, axis, part: socket });
    }
    walked += length;
  }
  return fittings;
}

/** Where a pipe ends in a fitting: the fitting's laying length to the pipe's end and the socket it goes into (mm). */
export interface DrainJoint { zMm: number; socketDepthMm: number }

/** One piece of pipe cut between two fittings (pvcCutLength): its cut and what shows; `fits` false where none fits. */
export interface DrainCutPiece { size: string; cutMm: number; visibleMm: number; fits: boolean }

/**
 * The pieces a drain from standard fittings is cut into: between its bends and couplers, from where its rigid pipe
 * starts (after a unit's hose) to where it ends (`ends`: the tee or reducer a main or branch goes into at a junction,
 * found by the caller on the element that carries it; else a free end, as into a tundish). Empty for a drain with no
 * catalogue parts (wyes and long bends).
 */
export function drainCutPieces(spec: { routeNodes3d: readonly Point3[]; fittings: readonly CondensateFitting[]; nominalSize: string; drainHoseLengthMm: number },
  ends: { start?: DrainJoint; end?: DrainJoint } = {}): DrainCutPiece[] {
  const nodes = spec.routeNodes3d;
  if (nodes.length < 2 || !spec.fittings.some((fitting) => fitting.part)) return [];
  const stations = [0];
  for (let index = 1; index < nodes.length; index += 1) {
    const a = nodes[index - 1]!; const b = nodes[index]!;
    stations.push(stations[index - 1]! + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z));
  }
  const total = stations.at(-1)!;
  /** A fitting's station along the pipe: the nearest point of its centreline. */
  const stationOf = (point: Point3): number => {
    let best = { distance: Infinity, at: 0 };
    for (let index = 1; index < nodes.length; index += 1) {
      const a = nodes[index - 1]!; const b = nodes[index]!;
      const d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
      const lengthSq = d.x * d.x + d.y * d.y + d.z * d.z;
      const t = lengthSq < 1e-9 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * d.x + (point.y - a.y) * d.y + (point.z - a.z) * d.z) / lengthSq));
      const distance = Math.hypot(a.x + d.x * t - point.x, a.y + d.y * t - point.y, a.z + d.z * t - point.z);
      if (distance < best.distance - 1e-9) best = { distance, at: stations[index - 1]! + (stations[index]! - stations[index - 1]!) * t };
    }
    return best.at;
  };
  // (Bends and couplers along the pipe split it; a tee or reducer at its end is the end joint, given by the caller.)
  const inline = spec.fittings.filter((fitting) => fitting.part && (fitting.kind === 'elbow-90' || fitting.kind === 'elbow-45' || fitting.kind === 'socket'))
    .map((fitting) => ({ at: stationOf(fitting.point), zMm: fitting.part!.zRunMm, socketDepthMm: fitting.part!.socketDepthMm }))
    .filter((joint) => joint.at > Math.min(spec.drainHoseLengthMm, total) + 1e-6 && joint.at < total - 1e-6)
    .sort((a, b) => a.at - b.at);
  const joints = [{ at: Math.min(spec.drainHoseLengthMm, total), zMm: ends.start?.zMm ?? 0, socketDepthMm: ends.start?.socketDepthMm ?? 0 },
    ...inline, { at: total, zMm: ends.end?.zMm ?? 0, socketDepthMm: ends.end?.socketDepthMm ?? 0 }];
  const pieces: DrainCutPiece[] = [];
  for (let index = 1; index < joints.length; index += 1) {
    const a = joints[index - 1]!; const b = joints[index]!;
    const piece = pvcCutLength(b.at - a.at, a, b);
    pieces.push({ size: spec.nominalSize, cutMm: Math.round(piece.cutMm), visibleMm: Math.round(piece.visibleMm), fits: piece.fits });
  }
  return pieces;
}

/** How many stock lengths a size's cut pieces take, packed largest first into the first bar with room (mm). */
export function stockLengthsFor(pieces: readonly number[], stockLengthMm: number): number {
  const bars: number[] = [];
  for (const piece of [...pieces].filter((value) => value > 0).sort((a, b) => b - a)) {
    const room = bars.findIndex((left) => left >= piece - 1e-6);
    if (room >= 0) bars[room] = bars[room]! - piece;
    else bars.push(Math.max(0, stockLengthMm - piece));
  }
  return bars.length;
}

/** A drain as the cut list reads it (readCondensatePipeSpec). */
export interface DrainCutSpec {
  routeNodes3d: readonly Point3[];
  fittings: readonly CondensateFitting[];
  nominalSize: string;
  drainHoseLengthMm: number;
  drainStart: { kind: string; nodeId?: string } | null;
  drainEnd: { kind: string; nodeId?: string } | null;
}

/**
 * Every drain's cut pieces (drainCutPieces), its ends found in the fittings at its junctions: a branch's in its own
 * tee's branch socket, a main's in the tee it runs through (carried by the branch that drops into it), through a
 * reducer where it grows there.
 */
export function drainCutPiecesByPipe(pipes: ReadonlyArray<{ id: string; spec: DrainCutSpec }>): Map<string, DrainCutPiece[]> {
  const tees = new Map<string, NonNullable<CondensateFitting['part']>>();
  for (const { spec } of pipes) {
    const tee = spec.fittings.find((fitting) => fitting.kind === 'tee' && fitting.part);
    if (tee?.part && spec.drainEnd?.kind === 'junction' && spec.drainEnd.nodeId) tees.set(spec.drainEnd.nodeId, tee.part);
  }
  const atJunction = (connection: DrainCutSpec['drainStart']): DrainJoint | undefined => {
    const tee = connection?.kind === 'junction' && connection.nodeId ? tees.get(connection.nodeId) : undefined;
    return tee ? { zMm: tee.zRunMm, socketDepthMm: tee.socketDepthMm } : undefined;
  };
  const result = new Map<string, DrainCutPiece[]>();
  for (const { id, spec } of pipes) {
    const teeFitting = spec.fittings.find((fitting) => fitting.kind === 'tee' && fitting.part);
    const ownTee = teeFitting?.part;
    const reducer = spec.fittings.find((fitting) => fitting.kind === 'reducer' && fitting.part)?.part;
    const endTee = atJunction(spec.drainEnd);
    // (A branch's pipe is drawn to the main's crown; its tee's laying length is from the tee's centre, that far below.)
    const lastZ = spec.routeNodes3d.at(-1)?.z ?? 0;
    const crownAbove = teeFitting ? Math.max(0, lastZ - teeFitting.point.z) : 0;
    const end: DrainJoint | undefined = ownTee ? { zMm: (ownTee.zBranchMm ?? ownTee.zRunMm) - crownAbove, socketDepthMm: ownTee.branchSocketDepthMm ?? ownTee.socketDepthMm }
      : reducer && endTee ? { zMm: endTee.zMm + (reducer.zBranchMm ?? 0), socketDepthMm: reducer.branchSocketDepthMm ?? reducer.socketDepthMm }
      : endTee;
    const start = atJunction(spec.drainStart);
    result.set(id, drainCutPieces(spec, { ...(start ? { start } : {}), ...(end ? { end } : {}) }));
  }
  return result;
}

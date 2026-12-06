/**
 * The highlight of selected rooms: the walls along their sides as ONE body, solved and unioned
 * exactly as the plan draws walls (computeWallUnionRenderData), so the band has true corners, takes
 * in junction cores and has no seams or doubled tint where sides meet.
 *
 * Each side becomes a band wall on its host's line, with the host's thickness and justification,
 * running from junction to junction: at a room corner, where the two sides' walls' lines cross (the
 * real junction); where a side passes from one wall to the next along a straight run, at the
 * hand-over point. Sides of several rooms along one wall become one band wall.
 *
 * Band walls carry their OWN graph identity, never their host's. A side is usually only part of its
 * host, and the solve places each node where the first wall naming it says: copies holding the host's
 * node ids put corners at the wrong ends (the band drawn corner to corner across the room,
 * 2026-12-05). Node ids are keyed by position, so every side meeting at a junction shares its node,
 * across rooms too.
 */
import type { Point2D, Wall } from '../../../types';

import type { RoomBoundarySelectionSegment, RoomBoundarySide } from './RoomBoundarySelection';
import { refreshOffsetLines } from './WallGeometry';
import { computeWallUnionRenderData } from './WallUnionGeometry';

type Justification = NonNullable<Wall['graph']>['justification'];

/** Below this |sin| between two sides' wall lines their crossing is too far out to be the corner (about 3°). */
const MIN_CORNER_SINE = 0.05;
/** A corner whose wall lines cross further from the room's corner than this many thicknesses is left square. */
const MAX_CORNER_REACH_IN_THICKNESSES = 10;
/** Band ends closer than this along one wall are one junction (mm). */
const RUN_JOIN_TOLERANCE_MM = 1;
/** Node ids match to 0.01 mm. */
const NODE_KEY_SCALE = 100;

interface BandLine {
  host: Wall;
  origin: Point2D;
  /** Unit vector along the host. */
  dir: Point2D;
  justification: Justification;
}

interface RunEnd {
  /** Along the line from its origin, mm. */
  t: number;
  point: Point2D;
}

interface Run {
  line: BandLine;
  from: RunEnd;
  to: RunEnd;
}

/** The line a host's body is drawn about, and how the body sits on it (what the plan draws). */
function bandLine(host: Wall): BandLine | null {
  const dx = host.endPoint.x - host.startPoint.x;
  const dy = host.endPoint.y - host.startPoint.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-6) return null;
  const dir = { x: dx / length, y: dy / length };
  if (host.graph) {
    return { host, origin: { ...host.startPoint }, dir, justification: host.graph.justification };
  }
  // A wall outside the graph is drawn about its centre line moved by its offset (computeOffsetLines).
  const offset = host.centerlineOffset ?? 0;
  return {
    host,
    origin: { x: host.startPoint.x - dir.y * offset, y: host.startPoint.y + dir.x * offset },
    dir,
    justification: 'center',
  };
}

const along = (line: BandLine, point: Point2D): number =>
  (point.x - line.origin.x) * line.dir.x + (point.y - line.origin.y) * line.dir.y;

const pointAt = (line: BandLine, t: number): Point2D => ({
  x: line.origin.x + line.dir.x * t,
  y: line.origin.y + line.dir.y * t,
});

function crossing(a: BandLine, b: BandLine): Point2D | null {
  const denominator = a.dir.x * b.dir.y - a.dir.y * b.dir.x;
  if (Math.abs(denominator) < MIN_CORNER_SINE) return null;
  const wx = b.origin.x - a.origin.x;
  const wy = b.origin.y - a.origin.y;
  return pointAt(a, (wx * b.dir.y - wy * b.dir.x) / denominator);
}

const nodeKey = (point: Point2D): string =>
  `room-band:${Math.round(point.x * NODE_KEY_SCALE)}:${Math.round(point.y * NODE_KEY_SCALE)}`;

/** The band's walls: one per stretch of wall along the selected rooms' sides. */
export function roomBoundaryBandWalls(
  segments: readonly RoomBoundarySelectionSegment[],
  wallsById: ReadonlyMap<string, Wall>
): Wall[] {
  // Every room's side, on the line of the wall it runs along (a wall between two selected rooms is
  // one segment holding both rooms' sides).
  const sides: Array<{ side: RoomBoundarySide; line: BandLine }> = [];
  for (const segment of segments) {
    const host = wallsById.get(segment.hostWallId);
    const line = host ? bandLine(host) : null;
    if (line) segment.sides.forEach((side) => sides.push({ side, line }));
  }

  // One junction per room corner, worked out once, so every side meeting there gets the very same point.
  const corners = new Map<string, Point2D | null>();
  const cornerOf = (own: (typeof sides)[number], end: 'start' | 'end'): Point2D | null => {
    const index = end === 'start' ? own.side.startCornerIndex : own.side.endCornerIndex;
    if (index === null) return null;
    const id = `${own.side.roomId}:${index}`;
    const known = corners.get(id);
    if (known !== undefined) return known;
    const neighbour = sides.find((other) =>
      other !== own &&
      other.side.roomId === own.side.roomId &&
      (end === 'start' ? other.side.endCornerIndex : other.side.startCornerIndex) === index);
    let point = neighbour ? crossing(own.line, neighbour.line) : null;
    if (point && neighbour) {
      const roomCorner = end === 'start' ? own.side.faceStartPoint : own.side.faceEndPoint;
      const limit = MAX_CORNER_REACH_IN_THICKNESSES * Math.max(own.line.host.thickness, neighbour.line.host.thickness);
      if (Math.hypot(point.x - roomCorner.x, point.y - roomCorner.y) > limit) point = null;
    }
    corners.set(id, point);
    return point;
  };

  const runsByHost = new Map<string, Run[]>();
  for (const entry of sides) {
    const { side, line } = entry;
    const startPoint = cornerOf(entry, 'start') ?? pointAt(line, along(line, side.faceStartPoint));
    const endPoint = cornerOf(entry, 'end') ?? pointAt(line, along(line, side.faceEndPoint));
    let from: RunEnd = { t: along(line, startPoint), point: startPoint };
    let to: RunEnd = { t: along(line, endPoint), point: endPoint };
    if (from.t > to.t) [from, to] = [to, from];
    if (to.t - from.t < RUN_JOIN_TOLERANCE_MM) continue;
    const runs = runsByHost.get(line.host.id);
    if (runs) runs.push({ line, from, to });
    else runsByHost.set(line.host.id, [{ line, from, to }]);
  }

  const bandWalls: Wall[] = [];
  const addBandWall = (run: Run): void => {
    const a = nodeKey(run.from.point);
    const b = nodeKey(run.to.point);
    if (a === b) return;
    const wall: Wall = {
      ...run.line.host,
      id: `room-band:${run.line.host.id}:${run.from.t.toFixed(1)}:${run.to.t.toFixed(1)}`,
      startPoint: { ...run.from.point },
      endPoint: { ...run.to.point },
      centerlineOffset: 0,
      graph: { a, b, justification: run.line.justification },
      connectedWalls: [],
      openings: [],
    };
    refreshOffsetLines(wall);
    bandWalls.push(wall);
  };
  // Sides along one wall (both faces of a wall between two selected rooms, say) become one band wall.
  for (const runs of runsByHost.values()) {
    runs.sort((x, y) => x.from.t - y.from.t);
    let current = runs[0]!;
    for (const run of runs.slice(1)) {
      if (run.from.t <= current.to.t + RUN_JOIN_TOLERANCE_MM) {
        if (run.to.t > current.to.t) current = { ...current, to: run.to };
      } else {
        addBandWall(current);
        current = run;
      }
    }
    addBandWall(current);
  }
  return bandWalls;
}

/** The band as polygons (outer ring, then holes), one per connected stretch of the selected rooms' walls. */
export function roomBoundaryBand(
  segments: readonly RoomBoundarySelectionSegment[],
  wallsById: ReadonlyMap<string, Wall>
): Point2D[][][] {
  const bandWalls = roomBoundaryBandWalls(segments, wallsById);
  if (bandWalls.length === 0) return [];
  return computeWallUnionRenderData(bandWalls).components.flatMap((component) => component.polygons);
}

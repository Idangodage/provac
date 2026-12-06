/**
 * A selected room's sides: which wall each stretch of the room's outline runs along.
 *
 * A room's outline lies on its walls' faces. Each side of it is covered by the walls whose face lies
 * on that side's line: their centre-line extents, projected on the side, split it where one wall hands
 * over to the next (a straight wall split into pieces by a junction on its far face), and the first
 * and last reach the side's ends (at an inside corner the face runs on past the junction by the other
 * wall's thickness). Every stretch becomes one segment: grips and edits act on its host wall over the
 * stretch, and the selection band is drawn from the segments (roomBoundaryBand).
 */
import type { Point2D, Room, Wall } from '../../../types';
import { MIN_WALL_LENGTH } from '../../../types/wall';
import { halfWidths } from '../../../wallcore/wallSolver';

import { projectPointToSegment, refreshOffsetLines } from './WallGeometry';

const ROOM_BOUNDARY_SELECTION_TOLERANCE_MM = 2;
/** |sin| of the largest angle between a wall and a room side still taken as parallel (about 1.1 degrees). */
const PARALLEL_SINE_TOLERANCE = 0.02;
/**
 * How far a side may run past the end of its wall's line, in thicknesses of the widest wall: at an
 * inside corner the face goes on past the junction by the other wall's thickness, more at sharp angles.
 */
const CORNER_REACH_IN_THICKNESSES = 3;

/** One room's side along a segment's stretch of wall, in that room's own terms. */
export interface RoomBoundarySide {
  roomId: string;
  faceStartPoint: Point2D;
  faceEndPoint: Point2D;
  /** The room's corner at the face start / end, by index into its vertices, or null mid-side. */
  startCornerIndex: number | null;
  endCornerIndex: number | null;
}

export interface RoomBoundarySelectionSegment {
  key: string;
  roomId: string;
  hostWallId: string;
  faceStartPoint: Point2D;
  faceEndPoint: Point2D;
  startPoint: Point2D;
  endPoint: Point2D;
  startDistance: number;
  endDistance: number;
  startCornerIndex: number | null;
  endCornerIndex: number | null;
  /**
   * Every selected room's side this stretch of wall is (the first is the one above): a wall between
   * two selected rooms is one segment, so its grips are not doubled, yet each room keeps its corners.
   */
  sides: RoomBoundarySide[];
  /**
   * The host's look over this stretch, for laying out grips. It never carries the host's graph
   * identity: it is only part of the host, and a solve places a node where the first wall naming it
   * says, so a copy of the host's identity puts corners at the wrong ends.
   */
  virtualWall: Wall;
}

/** A wall's two faces as signed offsets from its line along its left normal (−dy, dx), as the plan draws them. */
export function wallFaceOffsets(wall: Wall): [number, number] {
  if (wall.graph) {
    const { hl, hr } = halfWidths({ thickness: wall.thickness, justification: wall.graph.justification });
    return [hl, -hr];
  }
  // A wall outside the graph is drawn about its centre line moved by its offset (computeOffsetLines).
  const offset = wall.centerlineOffset ?? 0;
  return [offset + wall.thickness / 2, offset - wall.thickness / 2];
}

function clampValue(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function wallLengthMm(start: Point2D, end: Point2D): number {
  return Math.hypot(end.x - start.x, end.y - start.y);
}

interface SidePiece {
  wall: Wall;
  /** Along the side from its start, mm. */
  from: number;
  to: number;
}

interface SideCandidate extends SidePiece {
  /** The length of side the wall's centre line runs beside. */
  overlap: number;
  preferred: boolean;
}

/**
 * The walls along one side of a room, in order: which wall owns which stretch of it. A stretch no
 * wall's face lies on (the face of a junction cut, say) is left out.
 */
function coverRoomSide(
  start: Point2D,
  direction: Point2D,
  length: number,
  walls: readonly Wall[],
  preferredWallIds: ReadonlySet<string>,
  reach: number
): SidePiece[] {
  const tolerance = ROOM_BOUNDARY_SELECTION_TOLERANCE_MM;
  const candidates: SideCandidate[] = [];
  for (const wall of walls) {
    const wallLength = wallLengthMm(wall.startPoint, wall.endPoint);
    if (wallLength < 1e-6) continue;
    const along = {
      x: (wall.endPoint.x - wall.startPoint.x) / wallLength,
      y: (wall.endPoint.y - wall.startPoint.y) / wallLength,
    };
    if (Math.abs(along.x * direction.y - along.y * direction.x) > PARALLEL_SINE_TOLERANCE) continue;

    // The wall's centre-line extent, measured along the side.
    const a = (wall.startPoint.x - start.x) * direction.x + (wall.startPoint.y - start.y) * direction.y;
    const b = (wall.endPoint.x - start.x) * direction.x + (wall.endPoint.y - start.y) * direction.y;
    const from = Math.min(a, b);
    const to = Math.max(a, b);
    const near = Math.max(from, 0);
    const far = Math.min(to, length);
    if (far - near <= tolerance) continue;

    // The side must lie on one of the wall's faces all along the stretch they share.
    const normal = { x: -along.y, y: along.x };
    const offsetAt = (t: number) =>
      (start.x + direction.x * t - wall.startPoint.x) * normal.x +
      (start.y + direction.y * t - wall.startPoint.y) * normal.y;
    const onFace = wallFaceOffsets(wall).some((face) =>
      Math.abs(offsetAt(near) - face) <= tolerance && Math.abs(offsetAt(far) - face) <= tolerance);
    if (!onFace) continue;

    candidates.push({ wall, from, to, overlap: far - near, preferred: preferredWallIds.has(wall.id) });
  }

  // Two walls on the same stretch of face (one drawn over the other): the room's own wall, else the longer.
  candidates.sort((x, y) =>
    Number(y.preferred) - Number(x.preferred) ||
    y.overlap - x.overlap ||
    (x.wall.id < y.wall.id ? -1 : x.wall.id > y.wall.id ? 1 : 0));
  const clipped = (candidate: SidePiece): [number, number] => [Math.max(candidate.from, 0), Math.min(candidate.to, length)];
  const accepted: SideCandidate[] = [];
  for (const candidate of candidates) {
    const [lo, hi] = clipped(candidate);
    const shared = accepted.reduce((sum, other) => {
      const [otherLo, otherHi] = clipped(other);
      return sum + Math.max(0, Math.min(hi, otherHi) - Math.max(lo, otherLo));
    }, 0);
    if (shared < (hi - lo) / 2) accepted.push(candidate);
  }
  accepted.sort((x, y) => x.from - y.from || x.to - y.to);

  // Neighbours hand over halfway between their ends; the first and last reach the side's ends.
  const pieces: SidePiece[] = [];
  accepted.forEach((candidate, index) => {
    const previous = accepted[index - 1];
    const next = accepted[index + 1];
    const from = Math.max(0, candidate.from - reach, previous ? (previous.to + candidate.from) / 2 : -Infinity);
    const to = Math.min(length, candidate.to + reach, next ? (candidate.to + next.from) / 2 : Infinity);
    if (to - from > tolerance) pieces.push({ wall: candidate.wall, from, to });
  });

  // A stretch too short to be a side of its own (a stub of wall between a junction and a corner)
  // joins the neighbour it touches.
  for (let index = 0; index < pieces.length;) {
    const piece = pieces[index]!;
    if (piece.to - piece.from >= MIN_WALL_LENGTH) {
      index += 1;
      continue;
    }
    const previous = pieces[index - 1];
    const next = pieces[index + 1];
    const touchesPrevious = previous && Math.abs(previous.to - piece.from) <= tolerance;
    const touchesNext = next && Math.abs(piece.to - next.from) <= tolerance;
    const into = touchesPrevious && touchesNext
      ? (previous!.to - previous!.from >= next!.to - next!.from ? previous : next)
      : touchesPrevious ? previous : touchesNext ? next : undefined;
    if (into) {
      into.from = Math.min(into.from, piece.from);
      into.to = Math.max(into.to, piece.to);
    }
    pieces.splice(index, 1);
    index = Math.max(0, index - 1);
  }
  return pieces;
}

function buildRoomBoundaryVirtualWall(
  roomId: string,
  hostWall: Wall,
  faceStartPoint: Point2D,
  faceEndPoint: Point2D,
  startCornerIndex: number | null,
  endCornerIndex: number | null
): RoomBoundarySelectionSegment | null {
  // On the host, never past its ends: an edit of this side acts on the host over this stretch.
  const projectedStart = projectPointToSegment(faceStartPoint, hostWall.startPoint, hostWall.endPoint);
  const projectedEnd = projectPointToSegment(faceEndPoint, hostWall.startPoint, hostWall.endPoint);
  const wallLength = wallLengthMm(hostWall.startPoint, hostWall.endPoint);
  const startDistance = clampValue(wallLength * projectedStart.t, 0, wallLength);
  const endDistance = clampValue(wallLength * projectedEnd.t, 0, wallLength);
  const intervalStart = Math.min(startDistance, endDistance);
  const intervalEnd = Math.max(startDistance, endDistance);
  if (intervalEnd - intervalStart < MIN_WALL_LENGTH) {
    return null;
  }

  const key = [
    hostWall.id,
    intervalStart.toFixed(3),
    intervalEnd.toFixed(3),
  ].join(':');

  const virtualWall: Wall = {
    ...hostWall,
    id: key,
    startPoint: { ...projectedStart.closest },
    endPoint: { ...projectedEnd.closest },
    graph: undefined,
    connectedWalls: [],
    openings: [],
  };
  refreshOffsetLines(virtualWall);

  return {
    key,
    roomId,
    hostWallId: hostWall.id,
    faceStartPoint: { ...faceStartPoint },
    faceEndPoint: { ...faceEndPoint },
    startPoint: { ...projectedStart.closest },
    endPoint: { ...projectedEnd.closest },
    startDistance: intervalStart,
    endDistance: intervalEnd,
    startCornerIndex,
    endCornerIndex,
    sides: [{
      roomId,
      faceStartPoint: { ...faceStartPoint },
      faceEndPoint: { ...faceEndPoint },
      startCornerIndex,
      endCornerIndex,
    }],
    virtualWall,
  };
}

export function resolveRoomBoundarySelectionSegments(
  roomIds: string[],
  rooms: Room[],
  walls: Wall[]
): RoomBoundarySelectionSegment[] {
  const roomsById = new Map(rooms.map((room) => [room.id, room]));
  const segments = new Map<string, RoomBoundarySelectionSegment>();
  const reach = CORNER_REACH_IN_THICKNESSES * walls.reduce((widest, wall) => Math.max(widest, wall.thickness), 0);
  const tolerance = ROOM_BOUNDARY_SELECTION_TOLERANCE_MM;

  roomIds.forEach((roomId) => {
    const room = roomsById.get(roomId);
    if (!room || room.vertices.length < 3) {
      return;
    }

    const preferredWallIds = new Set(room.wallIds);
    const count = room.vertices.length;
    for (let index = 0; index < count; index += 1) {
      const edgeStart = room.vertices[index];
      const nextIndex = (index + 1) % count;
      const edgeEnd = room.vertices[nextIndex];
      if (!edgeStart || !edgeEnd) {
        continue;
      }
      const length = wallLengthMm(edgeStart, edgeEnd);
      if (length < MIN_WALL_LENGTH) {
        continue;
      }
      const direction = { x: (edgeEnd.x - edgeStart.x) / length, y: (edgeEnd.y - edgeStart.y) / length };
      const pointAt = (t: number): Point2D => ({ x: edgeStart.x + direction.x * t, y: edgeStart.y + direction.y * t });

      for (const piece of coverRoomSide(edgeStart, direction, length, walls, preferredWallIds, reach)) {
        const atStart = piece.from <= tolerance;
        const atEnd = piece.to >= length - tolerance;
        const segment = buildRoomBoundaryVirtualWall(
          room.id,
          piece.wall,
          atStart ? edgeStart : pointAt(piece.from),
          atEnd ? edgeEnd : pointAt(piece.to),
          atStart ? index : null,
          atEnd ? nextIndex : null
        );
        if (!segment) {
          continue;
        }
        const existing = segments.get(segment.key);
        if (existing) {
          existing.sides.push(...segment.sides);
        } else {
          segments.set(segment.key, segment);
        }
      }
    }
  });

  return Array.from(segments.values());
}

import type { Point2D, Room, Wall } from '../../../types';
import { resolveRoomBoundarySelectionSegments } from '../wall/RoomBoundarySelection';
import { lineIntersection, projectPointToSegment } from '../wall/WallGeometry';

type WallEnd = 'startPoint' | 'endPoint';
interface EditableWallEnds {
  id: string;
  ends: Partial<Record<WallEnd, Point2D>>;
}

const wallEnds = ['startPoint', 'endPoint'] as const;
const junctionToleranceMm = 2;

/** Snapshot just the ends attached to the picked junction, including both adjoining sides. */
export function roomCornerEnds(junction: Point2D, walls: Wall[]): EditableWallEnds[] {
  return editableWallEnds(walls, (point) =>
    Math.hypot(point.x - junction.x, point.y - junction.y) <= junctionToleranceMm);
}

function editableWallEnds(walls: Wall[], matches: (point: Point2D) => boolean): EditableWallEnds[] {
  const result: EditableWallEnds[] = [];
  for (const wall of walls) {
    const ends: EditableWallEnds['ends'] = {};
    for (const end of wallEnds) {
      if (matches(wall[end])) ends[end] = wall[end];
    }
    if (ends.startPoint || ends.endPoint) result.push({ id: wall.id, ends });
  }
  return result;
}

/** Detected room vertices are on wall faces. Recover the junctions on the wall axes for editing. */
function centerlineRing(room: Room, walls: Wall[]): Point2D[] {
  const segments = resolveRoomBoundarySelectionSegments([room.id], [room], walls);
  return room.vertices.map((vertex, index) => {
    const incoming = segments.find((segment) => segment.endCornerIndex === index);
    const outgoing = segments.find((segment) => segment.startCornerIndex === index);
    if (!incoming || !outgoing) return outgoing?.startPoint ?? incoming?.endPoint ?? vertex;
    return lineIntersection(incoming.startPoint, incoming.endPoint, outgoing.startPoint, outgoing.endPoint)
      ?? outgoing.startPoint;
  });
}

export function roomScaleGeometry(room: Room, walls: Wall[]) {
  const outer = centerlineRing(room, walls);
  const rings = [outer, ...(room.holes ?? []).map((vertices) => centerlineRing({ ...room, vertices }, walls))];
  const bounds = {
    minX: Math.min(...outer.map((point) => point.x)),
    maxX: Math.max(...outer.map((point) => point.x)),
    minY: Math.min(...outer.map((point) => point.y)),
    maxY: Math.max(...outer.map((point) => point.y)),
  };
  // A shared host wall can extend well beyond this room. Keep those remote ends fixed.
  const ends = editableWallEnds(walls, (point) => rings.some((ring) => ring.some((start, index) =>
    projectPointToSegment(point, start, ring[(index + 1) % ring.length]).distance <= junctionToleranceMm)));
  return { bounds, ends };
}

export function transformRoomEnds(
  entries: EditableWallEnds[],
  transform: (point: Point2D) => Point2D,
): Array<{ id: string; updates: Partial<Wall> }> {
  return entries.map(({ id, ends }) => {
    const updates: Partial<Wall> = {};
    for (const end of wallEnds) {
      const point = ends[end];
      if (point) updates[end] = transform(point);
    }
    return { id, updates };
  });
}

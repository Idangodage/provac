/**
 * Where a building part's plan outline comes from, made into polygons: the
 * walls' outer outline, rooms, or a drawn polygon. Parts made from the walls or
 * rooms follow them: the outline is worked out again whenever they change.
 * Pure.
 */
import type { BuildingOutlineSource, BuildingRoomRef, Point2D, Room, Wall } from '../types';
import { solveWallList } from '../wallcore/solvedWalls';

import {
  cleanRing,
  interiorPoint,
  intersectPolygons,
  offsetPolygons,
  pointInPolygon,
  polygonsArea,
  positiveRing,
  unionPolygons,
  type Polygon,
  type Ring,
} from './polygon2d';

/** Holes smaller than this in the building's outline are gaps between walls and rooms, not courtyards (mm²). */
const MIN_COURTYARD_MM2 = 1_000_000;

type RoomLike = Pick<Room, 'id' | 'vertices'> & Partial<Pick<Room, 'holes' | 'centroid'>>;
type WallLike = Parameters<typeof solveWallList>[0][number];

const buildingCache = new WeakMap<object, WeakMap<object, Polygon[]>>();

/**
 * The building's outer outline: the walls' bodies and the rooms they enclose,
 * as one or more polygons (a courtyard stays a hole). Gaps under 5 mm close.
 */
export function buildingOutline(walls: readonly Wall[] | readonly WallLike[], rooms: readonly RoomLike[]): Polygon[] {
  let byRooms = buildingCache.get(walls);
  const cached = byRooms?.get(rooms);
  if (cached) return cached;
  const rings: Polygon[] = [];
  if (walls.length) {
    const { solve } = solveWallList(walls as readonly WallLike[]);
    for (const footprint of solve.footprints) rings.push([footprint.outline.map(([x, y]) => ({ x, y }))]);
    for (const wedge of solve.wedges) rings.push([wedge.polygon.map(([x, y]) => ({ x, y }))]);
  }
  for (const room of rooms) if (room.vertices.length >= 3) rings.push([room.vertices.map((point) => ({ x: point.x, y: point.y }))]);
  const valid = rings.filter((polygon) => (polygon[0]?.length ?? 0) >= 3).map((polygon) => [positiveRing(polygon[0]!)]);
  // Close the hairline gaps between walls and the room outlines (a morphological close of 5 mm).
  const closed = offsetPolygons(offsetPolygons(unionPolygons(valid), 5), -5);
  const out = closed
    .map((polygon) => polygon.map((ring) => cleanRing(ring, 1)).filter((ring) => ring.length >= 3))
    .filter((polygon) => polygon.length > 0)
    .map((polygon) => [polygon[0]!, ...polygon.slice(1).filter((hole) => polygonsArea([[positiveRing(hole)]]) >= MIN_COURTYARD_MM2)]);
  if (!byRooms) {
    byRooms = new WeakMap();
    buildingCache.set(walls, byRooms);
  }
  byRooms.set(rooms, out);
  return out;
}

/** A room as a polygon (outline and holes). */
export function roomPolygon(room: RoomLike): Polygon {
  return [positiveRing(room.vertices), ...(room.holes ?? []).filter((hole) => hole.length >= 3).map((hole) => positiveRing(hole).reverse())];
}

/** The room a reference means: by id, else the one its anchor stands in (room detection can renew ids). */
export function resolveRoomRef(ref: BuildingRoomRef, rooms: readonly RoomLike[]): RoomLike | null {
  return rooms.find((room) => room.id === ref.id)
    ?? rooms.find((room) => room.vertices.length >= 3 && pointInPolygon(ref.anchor, roomPolygon(room)))
    ?? null;
}

/** A reference to a room that survives its id changing. */
export function roomRef(room: RoomLike): BuildingRoomRef {
  return { id: room.id, anchor: interiorPoint(roomPolygon(room)) };
}

export interface ResolvedOutline {
  polygons: Polygon[];
  /** The rooms it covers (rooms sources). */
  roomIds: string[];
}

/** A part's outline as polygons. Ceiling zones drawn across walls are trimmed to the rooms (`clipToRooms`). */
export function resolveOutline(
  source: BuildingOutlineSource,
  walls: readonly Wall[],
  rooms: readonly RoomLike[],
  options: { clipToRooms?: boolean } = {},
): ResolvedOutline {
  if (source.kind === 'building') return { polygons: buildingOutline(walls, rooms), roomIds: [] };
  if (source.kind === 'rooms') {
    const chosen = source.rooms === 'all'
      ? rooms.filter((room) => room.vertices.length >= 3)
      : source.rooms.map((ref) => resolveRoomRef(ref, rooms)).filter((room): room is RoomLike => room !== null);
    const unique = [...new Map(chosen.map((room) => [room.id, room])).values()];
    return { polygons: unique.map(roomPolygon), roomIds: unique.map((room) => room.id) };
  }
  const ring: Ring = cleanRing(source.points, 1);
  if (ring.length < 3) return { polygons: [], roomIds: [] };
  const drawn: Polygon[] = [[positiveRing(ring)]];
  if (!options.clipToRooms) return { polygons: drawn, roomIds: [] };
  const roomPolygons = rooms.filter((room) => room.vertices.length >= 3).map(roomPolygon);
  if (!roomPolygons.length) return { polygons: drawn, roomIds: [] };
  const clipped = intersectPolygons(drawn, roomPolygons);
  return {
    polygons: clipped,
    roomIds: rooms.filter((room) => room.vertices.length >= 3 && clipped.some((polygon) => pointInPolygon(interiorPoint(roomPolygon(room)), polygon))).map((room) => room.id),
  };
}

/** The outer rings of polygons (a roof sits on a building's outer outline). */
export function outerRings(polygons: readonly Polygon[]): Ring[] {
  return polygons.map((polygon) => polygon[0]).filter((ring): ring is Ring => Boolean(ring && ring.length >= 3));
}

/** The middle of the largest polygon (where a part's label goes). */
export function labelPoint(polygons: readonly Polygon[]): Point2D | null {
  let best: { polygon: Polygon; area: number } | null = null;
  for (const polygon of polygons) {
    const area = polygonsArea([polygon]);
    if (!best || area > best.area) best = { polygon, area };
  }
  return best ? interiorPoint(best.polygon) : null;
}

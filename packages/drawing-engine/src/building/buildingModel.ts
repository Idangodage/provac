/**
 * The building's parts made concrete for the drawing as it is: each slab, roof
 * and ceiling with its outline, levels and shape, and the void between them at
 * any plan point. Everything that draws the parts or reads the void (the plan,
 * the 3D, the void map, later the routing) reads this one answer.
 * Pure; resolved once per change of the parts, walls or rooms.
 */
import type { BuildingPart, CeilingPart, Point2D, RoofPart, Room, SlabPart, Wall } from '../types';

import { ceilingSystem, type CeilingSystemInfo } from './buildingCatalog';
import { outerRings, resolveOutline, roomPolygon } from './buildingOutline';
import {
  interiorPoint,
  lineIntervals,
  offsetPolygons,
  pointInPolygon,
  polygonsArea,
  ringBounds,
  subtractPolygons,
  type Polygon,
} from './polygon2d';
import { roofGeometry, roofUndersideAt, type RoofGeometry } from './roofGeometry';

type RoomLike = Pick<Room, 'id' | 'vertices'> & Partial<Pick<Room, 'holes' | 'name'>>;

export interface SlabBeam {
  a: Point2D;
  b: Point2D;
  widthMm: number;
  bottomMm: number;
  topMm: number;
  wallId: string;
}

export interface ResolvedSlab {
  part: SlabPart;
  /** The outline the slab covers (the wall line). */
  outline: Polygon[];
  /** With its edge projection. */
  polygons: Polygon[];
  soffitMm: number;
  topMm: number;
  beams: SlabBeam[];
  areaM2: number;
}

export interface ResolvedRoof {
  part: RoofPart;
  geometry: RoofGeometry;
}

export interface ResolvedCeiling {
  part: CeilingPart;
  system: CeilingSystemInfo;
  /** Where this ceiling is (after the parts drawn over it took their share). */
  zones: Polygon[];
  roomIds: string[];
  faceMm: number;
  /** The top of the ceiling system: services stay above it. */
  topMm: number;
  areaM2: number;
}

export interface ResolvedBuilding {
  slabs: ResolvedSlab[];
  roofs: ResolvedRoof[];
  ceilings: ResolvedCeiling[];
  /** Nothing to draw or read. */
  empty: boolean;
}

export const EMPTY_RESOLVED_BUILDING: ResolvedBuilding = { slabs: [], roofs: [], ceilings: [], empty: true };

const isSlab = (part: BuildingPart): part is SlabPart => part.kind === 'slab';
const isRoof = (part: BuildingPart): part is RoofPart => part.kind === 'roof';
const isCeiling = (part: BuildingPart): part is CeilingPart => part.kind === 'ceiling';

/** The beams under a slab: along the masonry walls under it (light partitions carry none). */
function slabBeams(part: SlabPart, outline: readonly Polygon[], walls: readonly Wall[]): SlabBeam[] {
  if (!part.beams || part.beams.downstandMm <= 0) return [];
  const soffit = part.topMm - part.thicknessMm;
  const beams: SlabBeam[] = [];
  for (const wall of walls) {
    if (wall.material === 'partition' || wall.partitionMode === 'half' || wall.partitionMode === 'top') continue;
    const dx = wall.endPoint.x - wall.startPoint.x;
    const dy = wall.endPoint.y - wall.startPoint.y;
    if (Math.hypot(dx, dy) < 100) continue;
    for (const polygon of offsetPolygons(outline, 1)) {
      for (const [t0, t1] of lineIntervals(wall.startPoint, { x: dx, y: dy }, polygon)) {
        const lo = Math.max(0, t0);
        const hi = Math.min(1, t1);
        if (hi - lo <= 1e-3) continue;
        beams.push({
          a: { x: wall.startPoint.x + dx * lo, y: wall.startPoint.y + dy * lo },
          b: { x: wall.startPoint.x + dx * hi, y: wall.startPoint.y + dy * hi },
          widthMm: Math.max(part.beams.widthMm, wall.thickness),
          bottomMm: soffit - part.beams.downstandMm,
          topMm: soffit,
          wallId: wall.id,
        });
      }
    }
  }
  return beams;
}

/**
 * Ceilings share the rooms: a ceiling drawn for chosen rooms or a zone wins over
 * one for every room, and among those the later wins.
 */
function resolveCeilings(parts: readonly CeilingPart[], walls: readonly Wall[], rooms: readonly RoomLike[]): ResolvedCeiling[] {
  const raw = parts.map((part) => ({ part, ...resolveOutline(part.source, walls, rooms, { clipToRooms: true }) }));
  const general = (part: CeilingPart) => part.source.kind === 'rooms' && part.source.rooms === 'all';
  return raw.map(({ part, polygons, roomIds }, index) => {
    const winners = raw.filter((other, j) => j !== index && (general(part)
      ? !general(other.part) || j > index
      : !general(other.part) && j > index));
    const zones = winners.length ? subtractPolygons(polygons, winners.flatMap((other) => other.polygons)) : polygons;
    const system = ceilingSystem(part.system);
    // The rooms it still covers once the others took their share (a room with a ceiling of its own is that one's).
    const covered = winners.length ? roomIds.filter((id) => {
      const room = rooms.find((candidate) => candidate.id === id);
      if (!room || room.vertices.length < 3) return false;
      const at = interiorPoint(roomPolygon(room));
      return zones.some((zone) => pointInPolygon(at, zone));
    }) : roomIds;
    return {
      part,
      system,
      zones,
      roomIds: covered,
      faceMm: part.levelMm,
      topMm: part.levelMm + system.depthMm,
      areaM2: polygonsArea(zones) / 1e6,
    };
  }).filter((ceiling) => ceiling.zones.length > 0);
}

const resolvedCache = new WeakMap<readonly BuildingPart[], { walls: readonly Wall[]; rooms: readonly RoomLike[]; resolved: ResolvedBuilding }>();

/** The parts made concrete for these walls and rooms (cached by identity). */
export function resolveBuilding(parts: readonly BuildingPart[], walls: readonly Wall[], rooms: readonly RoomLike[]): ResolvedBuilding {
  if (!parts.length) return EMPTY_RESOLVED_BUILDING;
  const cached = resolvedCache.get(parts);
  if (cached && cached.walls === walls && cached.rooms === rooms) return cached.resolved;
  const slabs: ResolvedSlab[] = parts.filter(isSlab).map((part) => {
    const outline = resolveOutline(part.source, walls, rooms).polygons;
    const polygons = part.edgeMm > 0 ? offsetPolygons(outline, part.edgeMm) : outline;
    return {
      part,
      outline,
      polygons,
      soffitMm: part.topMm - part.thicknessMm,
      topMm: part.topMm,
      beams: slabBeams(part, outline, walls),
      areaM2: polygonsArea(polygons) / 1e6,
    };
  }).filter((slab) => slab.polygons.length > 0);
  const roofs: ResolvedRoof[] = parts.filter(isRoof).map((part) => ({
    part,
    geometry: roofGeometry(part, outerRings(resolveOutline(part.source, walls, rooms).polygons)),
  })).filter((roof) => roof.geometry.faces.length > 0);
  const ceilings = resolveCeilings(parts.filter(isCeiling), walls, rooms);
  const resolved: ResolvedBuilding = { slabs, roofs, ceilings, empty: !slabs.length && !roofs.length && !ceilings.length };
  resolvedCache.set(parts, { walls, rooms, resolved });
  return resolved;
}

/** What is above and below a plan point. */
export interface EnvelopePoint {
  /** The ceiling's face and the top of its system (null: no ceiling here, or an open one). */
  ceilingFaceMm: number | null;
  ceilingTopMm: number | null;
  ceilingId: string | null;
  /** The structure's underside services must stay under: slab soffit (beam bottom where it has beams) or roof underside. */
  structureMm: number | null;
  structureId: string | null;
  structureKind: 'slab' | 'roof' | null;
}

/** The ceiling and structure at a point. A slab over the ceiling caps the void even under a roof. */
export function envelopeAt(building: ResolvedBuilding, point: Point2D): EnvelopePoint {
  let ceiling: ResolvedCeiling | null = null;
  for (const candidate of building.ceilings) {
    if (candidate.zones.some((zone) => pointInPolygon(point, zone))) {
      ceiling = candidate;
      break;
    }
  }
  const face = ceiling && ceiling.part.system !== 'open' ? ceiling.faceMm : null;
  const top = ceiling && ceiling.part.system !== 'open' ? ceiling.topMm : null;
  let slab: { mm: number; id: string } | null = null;
  for (const candidate of building.slabs) {
    if (!candidate.polygons.some((polygon) => pointInPolygon(point, polygon))) continue;
    const underside = candidate.soffitMm - (candidate.part.beams ? candidate.part.beams.downstandMm : 0);
    if (top !== null && candidate.soffitMm <= top) continue;
    if (!slab || underside < slab.mm) slab = { mm: underside, id: candidate.part.id };
  }
  if (slab) return { ceilingFaceMm: face, ceilingTopMm: top, ceilingId: ceiling?.part.id ?? null, structureMm: slab.mm, structureId: slab.id, structureKind: 'slab' };
  let roof: { mm: number; id: string } | null = null;
  for (const candidate of building.roofs) {
    const z = roofUndersideAt(candidate.geometry, point);
    if (z !== null && (!roof || z > roof.mm)) roof = { mm: z, id: candidate.part.id };
  }
  return {
    ceilingFaceMm: face,
    ceilingTopMm: top,
    ceilingId: ceiling?.part.id ?? null,
    structureMm: roof?.mm ?? null,
    structureId: roof?.id ?? null,
    structureKind: roof ? 'roof' : null,
  };
}

/**
 * The lowest structure over a point as it is: a slab's soffit (beam bottom where it has beams) or a roof's
 * underside, whatever the ceilings (envelopeAt passes over a slab a ceiling has gone above). Null: none over it.
 */
export function lowestStructureAt(building: ResolvedBuilding, point: Point2D): number | null {
  let lowest: number | null = null;
  for (const slab of building.slabs) {
    if (!slab.polygons.some((polygon) => pointInPolygon(point, polygon))) continue;
    const underside = slab.soffitMm - (slab.part.beams ? slab.part.beams.downstandMm : 0);
    lowest = lowest === null ? underside : Math.min(lowest, underside);
  }
  for (const roof of building.roofs) {
    const z = roofUndersideAt(roof.geometry, point);
    if (z !== null) lowest = lowest === null ? z : Math.min(lowest, z);
  }
  return lowest;
}

/** The usable void at a point: from the ceiling's top to the structure (null where either is missing). */
export function voidDepthAt(building: ResolvedBuilding, point: Point2D): number | null {
  const at = envelopeAt(building, point);
  if (at.ceilingTopMm === null || at.structureMm === null) return null;
  return at.structureMm - at.ceilingTopMm;
}

export interface VoidGrid {
  originX: number;
  originY: number;
  cellMm: number;
  columns: number;
  rows: number;
  /** Row-major; NaN where there is no ceiling or structure. */
  depths: Float64Array;
  min: number;
  max: number;
}

/** The void depth sampled on a grid over the ceilings (cell centres), for the void map. */
export function voidGrid(building: ResolvedBuilding, cellMm = 250, maxCells = 40_000): VoidGrid | null {
  const zones = building.ceilings.filter((ceiling) => ceiling.part.system !== 'open').flatMap((ceiling) => ceiling.zones);
  if (!zones.length || (!building.slabs.length && !building.roofs.length)) return null;
  const bounds = zones.reduce((acc, zone) => {
    const b = ringBounds(zone[0] ?? []);
    return { minX: Math.min(acc.minX, b.minX), minY: Math.min(acc.minY, b.minY), maxX: Math.max(acc.maxX, b.maxX), maxY: Math.max(acc.maxY, b.maxY) };
  }, { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
  let cell = cellMm;
  while (((bounds.maxX - bounds.minX) / cell) * ((bounds.maxY - bounds.minY) / cell) > maxCells) cell *= 1.5;
  const columns = Math.max(1, Math.ceil((bounds.maxX - bounds.minX) / cell));
  const rows = Math.max(1, Math.ceil((bounds.maxY - bounds.minY) / cell));
  const depths = new Float64Array(columns * rows);
  let min = Infinity;
  let max = -Infinity;
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const point = { x: bounds.minX + (column + 0.5) * cell, y: bounds.minY + (row + 0.5) * cell };
      const depth = voidDepthAt(building, point);
      depths[row * columns + column] = depth ?? Number.NaN;
      if (depth !== null) {
        min = Math.min(min, depth);
        max = Math.max(max, depth);
      }
    }
  }
  return { originX: bounds.minX, originY: bounds.minY, cellMm: cell, columns, rows, depths, min, max };
}

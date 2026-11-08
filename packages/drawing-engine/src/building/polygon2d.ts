/**
 * The plan geometry the building parts need: rings (closed, open-ended point
 * lists) and polygons (an outer ring and its holes), all in millimetres.
 * Booleans and offsets go through Clipper (wallcore/wallUnion.ts), which cannot
 * fail on nearly collinear edges; the rest is plain arithmetic.
 */
import type { Point2D } from '../types';
import type { Vec2 } from '../wallcore/vec2';
import {
  intersectWallPolygons,
  offsetWallPolygons,
  subtractWallPolygons,
  unionWallRings,
  type WallPolygon,
} from '../wallcore/wallUnion';

export type Ring = Point2D[];
/** Outer ring first (positive area), then holes. */
export type Polygon = Ring[];

const EPS = 1e-9;

export function signedArea(ring: readonly Point2D[]): number {
  let doubled = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    doubled += a.x * b.y - b.x * a.y;
  }
  return doubled / 2;
}

/** The ring wound so its signed area is positive: its inside is to the left of every edge. */
export function positiveRing(ring: readonly Point2D[]): Ring {
  return signedArea(ring) < 0 ? [...ring].reverse() : [...ring];
}

/** Without repeated points and with points on a straight line between their neighbours dropped. */
export function cleanRing(ring: readonly Point2D[], toleranceMm = 0.5): Ring {
  const points: Ring = [];
  for (const point of ring) {
    const last = points[points.length - 1];
    if (!last || Math.hypot(point.x - last.x, point.y - last.y) > toleranceMm) points.push({ x: point.x, y: point.y });
  }
  if (points.length > 1) {
    const first = points[0]!;
    const last = points[points.length - 1]!;
    if (Math.hypot(first.x - last.x, first.y - last.y) <= toleranceMm) points.pop();
  }
  let changed = true;
  while (changed && points.length > 3) {
    changed = false;
    for (let i = 0; i < points.length; i += 1) {
      const a = points[(i - 1 + points.length) % points.length]!;
      const b = points[i]!;
      const c = points[(i + 1) % points.length]!;
      const length = Math.hypot(c.x - a.x, c.y - a.y);
      if (length < EPS) continue;
      const off = Math.abs((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / length;
      if (off <= toleranceMm * 0.2) {
        points.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return points;
}

export function ringBounds(ring: readonly Point2D[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of ring) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }
  return { minX, minY, maxX, maxY };
}

export function pointInRing(point: Point2D, ring: readonly Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i]!;
    const b = ring[j]!;
    if ((a.y > point.y) !== (b.y > point.y) && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function pointInPolygon(point: Point2D, polygon: Polygon): boolean {
  const [outer, ...holes] = polygon;
  if (!outer || !pointInRing(point, outer)) return false;
  return !holes.some((hole) => pointInRing(point, hole));
}

/** Area of a polygon set (outers minus holes), mm². */
export function polygonsArea(polygons: readonly Polygon[]): number {
  let total = 0;
  for (const polygon of polygons) {
    polygon.forEach((ring, index) => { total += (index === 0 ? 1 : -1) * Math.abs(signedArea(ring)); });
  }
  return total;
}

export function ringCentroid(ring: readonly Point2D[]): Point2D {
  const area = signedArea(ring);
  if (Math.abs(area) < EPS) {
    const sum = ring.reduce((acc, point) => ({ x: acc.x + point.x, y: acc.y + point.y }), { x: 0, y: 0 });
    return { x: sum.x / Math.max(1, ring.length), y: sum.y / Math.max(1, ring.length) };
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const cross = a.x * b.y - b.x * a.y;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  return { x: cx / (6 * area), y: cy / (6 * area) };
}

/** A point well inside the polygon (the centroid when inside, else the middle of the widest horizontal chord). */
export function interiorPoint(polygon: Polygon): Point2D {
  const outer = polygon[0] ?? [];
  const centroid = ringCentroid(outer);
  if (pointInPolygon(centroid, polygon)) return centroid;
  const bounds = ringBounds(outer);
  let best: { point: Point2D; width: number } | null = null;
  for (let k = 1; k < 12; k += 1) {
    const y = bounds.minY + ((bounds.maxY - bounds.minY) * k) / 12;
    for (const [t0, t1] of lineIntervals({ x: bounds.minX - 1, y }, { x: 1, y: 0 }, polygon)) {
      if (!best || t1 - t0 > best.width) best = { point: { x: bounds.minX - 1 + (t0 + t1) / 2, y }, width: t1 - t0 };
    }
  }
  return best?.point ?? centroid;
}

/** The parts of a line (origin + t·dir) inside the polygon, as [t0, t1] (dir need not be unit). */
export function lineIntervals(origin: Point2D, dir: Point2D, polygon: Polygon): Array<[number, number]> {
  const hits: number[] = [];
  for (const ring of polygon) {
    for (let i = 0; i < ring.length; i += 1) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const ex = b.x - a.x;
      const ey = b.y - a.y;
      const denom = dir.x * ey - dir.y * ex;
      if (Math.abs(denom) < EPS) continue;
      const wx = a.x - origin.x;
      const wy = a.y - origin.y;
      const t = (wx * ey - wy * ex) / denom;
      const u = (wx * dir.y - wy * dir.x) / denom;
      // Half-open on the edge, so a line through a vertex counts it once.
      if (u >= 0 && u < 1) hits.push(t);
    }
  }
  hits.sort((p, q) => p - q);
  const out: Array<[number, number]> = [];
  for (let i = 0; i + 1 < hits.length; i += 2) {
    if (hits[i + 1]! - hits[i]! > 1e-6) out.push([hits[i]!, hits[i + 1]!]);
  }
  return out;
}

export function isConvex(ring: readonly Point2D[]): boolean {
  let sign = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const c = ring[(i + 2) % ring.length]!;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-6) continue;
    const s = Math.sign(cross);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/**
 * The angle (radians, in [0, π/2)) all of a ring's edges are parallel or square
 * to, or null when some edge is neither (within `toleranceDeg`).
 */
export function rectilinearAngle(ring: readonly Point2D[], toleranceDeg = 0.5): number | null {
  let longest = -1;
  let angle = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length > longest) {
      longest = length;
      angle = Math.atan2(b.y - a.y, b.x - a.x);
    }
  }
  const quarter = Math.PI / 2;
  const base = ((angle % quarter) + quarter) % quarter;
  const tolerance = (toleranceDeg * Math.PI) / 180;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    if (Math.hypot(b.x - a.x, b.y - a.y) < 1) continue;
    const edge = ((Math.atan2(b.y - a.y, b.x - a.x) - base) % quarter + quarter) % quarter;
    if (Math.min(edge, quarter - edge) > tolerance) return null;
  }
  return base;
}

/** The part of a convex ring where a·x + b·y + c ≤ 0 (Sutherland–Hodgman). */
export function clipRingByHalfPlane(ring: readonly Point2D[], a: number, b: number, c: number): Ring {
  const out: Ring = [];
  const value = (point: Point2D) => a * point.x + b * point.y + c;
  for (let i = 0; i < ring.length; i += 1) {
    const p = ring[i]!;
    const q = ring[(i + 1) % ring.length]!;
    const vp = value(p);
    const vq = value(q);
    if (vp <= 0) out.push(p);
    if ((vp < 0 && vq > 0) || (vp > 0 && vq < 0)) {
      const t = vp / (vp - vq);
      out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    }
  }
  return out.length >= 3 && Math.abs(signedArea(out)) > 1e-3 ? out : [];
}

const toVec = (ring: readonly Point2D[]): Vec2[] => ring.map((point): Vec2 => [point.x, point.y]);
const fromVec = (ring: readonly Vec2[]): Ring => ring.map(([x, y]) => ({ x, y }));
const toWall = (polygons: readonly Polygon[]): WallPolygon[] => polygons.map((polygon) => polygon.map(toVec));
const fromWall = (polygons: readonly WallPolygon[]): Polygon[] => polygons
  .map((polygon) => polygon.map(fromVec))
  .map((polygon) => polygon.map((ring, index) => (index === 0 ? positiveRing(ring) : positiveRing(ring).reverse())));

export function unionPolygons(polygons: readonly Polygon[]): Polygon[] {
  // Holes are kept by subtracting them after the outer rings' union.
  const outers = polygons.map((polygon) => polygon[0]).filter((ring): ring is Ring => Boolean(ring && ring.length >= 3));
  const holes = polygons.flatMap((polygon) => polygon.slice(1)).filter((ring) => ring.length >= 3);
  const union = fromWall(unionWallRings(outers.map(toVec)).polygons);
  return holes.length ? subtractPolygons(union, holes.map((ring) => [positiveRing(ring)])) : union;
}

export function subtractPolygons(subject: readonly Polygon[], clip: readonly Polygon[]): Polygon[] {
  if (!subject.length) return [];
  if (!clip.length) return subject.map((polygon) => polygon.map((ring) => [...ring]));
  return fromWall(subtractWallPolygons(toWall(subject), toWall(clip)).polygons);
}

export function intersectPolygons(subject: readonly Polygon[], clip: readonly Polygon[]): Polygon[] {
  if (!subject.length || !clip.length) return [];
  return fromWall(intersectWallPolygons(toWall(subject), toWall(clip)).polygons);
}

/** Grown (positive) or shrunk (negative) by `deltaMm`, mitred corners. */
export function offsetPolygons(polygons: readonly Polygon[], deltaMm: number): Polygon[] {
  if (Math.abs(deltaMm) < 1e-6) return polygons.map((polygon) => polygon.map((ring) => [...ring]));
  return fromWall(offsetWallPolygons(toWall(polygons), deltaMm).polygons);
}

/** Signed distance from the line through a→b, positive on its left (inside, for a positive ring's edge). */
export function leftDistance(point: Point2D, a: Point2D, b: Point2D): number {
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return ((b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x)) / length;
}

export function distanceToSegment(point: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq > EPS ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq)) : 0;
  return Math.hypot(point.x - (a.x + dx * t), point.y - (a.y + dy * t));
}

/** Rotates a point by `angle` radians about the origin. */
export function rotate(point: Point2D, angle: number): Point2D {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: point.x * cos - point.y * sin, y: point.x * sin + point.y * cos };
}

/**
 * The largest axis-aligned rectangles inside a rectilinear ring (in the frame
 * turned by `angle`): every point of the ring lies in one of them. A hip roof on
 * an L, T or U outline is the union of the rectangles' hip roofs.
 */
export function maximalRectangles(ring: readonly Point2D[], angle: number, limit = 40): Ring[] | null {
  const local = ring.map((point) => rotate(point, -angle));
  const snap = (value: number) => Math.round(value * 10) / 10;
  const xs = [...new Set(local.map((point) => snap(point.x)))].sort((p, q) => p - q);
  const ys = [...new Set(local.map((point) => snap(point.y)))].sort((p, q) => p - q);
  const nx = xs.length - 1;
  const ny = ys.length - 1;
  if (nx < 1 || ny < 1 || nx > 60 || ny > 60) return null;
  const inside: boolean[][] = [];
  for (let i = 0; i < nx; i += 1) {
    inside.push([]);
    for (let j = 0; j < ny; j += 1) inside[i]!.push(pointInRing({ x: (xs[i]! + xs[i + 1]!) / 2, y: (ys[j]! + ys[j + 1]!) / 2 }, local));
  }
  // Prefix sums of inside cells for O(1) rectangle checks.
  const sum: number[][] = Array.from({ length: nx + 1 }, () => new Array<number>(ny + 1).fill(0));
  for (let i = 0; i < nx; i += 1) {
    for (let j = 0; j < ny; j += 1) sum[i + 1]![j + 1] = (inside[i]![j] ? 1 : 0) + sum[i]![j + 1]! + sum[i + 1]![j]! - sum[i]![j]!;
  }
  const full = (i0: number, j0: number, i1: number, j1: number) => i0 >= 0 && j0 >= 0 && i1 <= nx && j1 <= ny
    && sum[i1]![j1]! - sum[i0]![j1]! - sum[i1]![j0]! + sum[i0]![j0]! === (i1 - i0) * (j1 - j0);
  const found: Array<[number, number, number, number]> = [];
  for (let i0 = 0; i0 < nx; i0 += 1) {
    for (let j0 = 0; j0 < ny; j0 += 1) {
      if (!inside[i0]![j0]) continue;
      for (let i1 = i0 + 1; i1 <= nx; i1 += 1) {
        if (!full(i0, j0, i1, j0 + 1)) break;
        for (let j1 = j0 + 1; j1 <= ny; j1 += 1) {
          if (!full(i0, j0, i1, j1)) break;
          const maximal = !full(i0 - 1, j0, i1, j1) && !full(i0, j0 - 1, i1, j1) && !full(i0, j0, i1 + 1, j1) && !full(i0, j0, i1, j1 + 1);
          if (maximal) found.push([i0, j0, i1, j1]);
        }
      }
    }
  }
  if (!found.length || found.length > limit) return null;
  return found.map(([i0, j0, i1, j1]) => [
    { x: xs[i0]!, y: ys[j0]! }, { x: xs[i1]!, y: ys[j0]! }, { x: xs[i1]!, y: ys[j1]! }, { x: xs[i0]!, y: ys[j1]! },
  ].map((point) => rotate(point, angle)));
}

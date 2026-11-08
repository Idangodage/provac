/**
 * A roof part as geometry: its underside at any plan point, its faces (planar
 * polygons), the lines a roof plan draws (ridges, hips, valleys, eaves, verges)
 * and the gable-end walls that fill up to it.
 *
 * Model. The roof over a piece of the outline is the lowest of a few planes,
 * each rising at the pitch from a line at the wall-plate level (the underside
 * at the outline): one plane for flat and mono-pitch roofs, two for a gable,
 * one per edge for a hip (exact on a convex outline: the straight skeleton).
 * A right-angled outline (L, T, U…) is covered by its largest rectangles, each
 * with its own roof; the roof is the highest of them where they overlap, so
 * wings meet in valleys as they are built. In a gable on such an outline each
 * rectangle's ridge runs along its long side; an end another rectangle covers
 * is hipped, so it dies into the roof it meets instead of poking out.
 * The overhang continues every plane past the outline.
 * Pure.
 */
import type { Point2D, RoofPart } from '../types';

import {
  clipRingByHalfPlane,
  intersectPolygons,
  isConvex,
  leftDistance,
  maximalRectangles,
  offsetPolygons,
  pointInPolygon,
  pointInRing,
  polygonsArea,
  positiveRing,
  rectilinearAngle,
  ringBounds,
  subtractPolygons,
  type Polygon,
  type Ring,
} from './polygon2d';

/** z = a·x + b·y + c (mm). */
export interface RoofPlane {
  a: number;
  b: number;
  c: number;
}

export interface RoofFace {
  /** On the plan: outer ring (positive) and holes. */
  polygon: Polygon;
  /** The roof's underside over it. */
  plane: RoofPlane;
  /** Down the slope on the plan (unit), null on a flat face. */
  downhill: Point2D | null;
}

export type RoofLineKind = 'ridge' | 'hip' | 'valley' | 'eave' | 'verge';

export interface RoofLine {
  a: Point2D;
  b: Point2D;
  kind: RoofLineKind;
  /** The faces it bounds (indices into the roof's faces): two for a ridge, hip or valley, one for an eave or verge. */
  faces: number[];
}

/** A gable-end wall: along the outline edge a→b, from the wall plate up to the roof's underside. */
export interface GableWall {
  a: Point2D;
  b: Point2D;
  /** The underside along a→b at its breaks (t from 0 to 1). */
  profile: Array<{ t: number; z: number }>;
  /** Into the building (unit). */
  inward: Point2D;
}

export interface RoofPiece {
  ring: Ring;
  /** The ring grown by the overhang. */
  domain: Polygon;
  convex: boolean;
  planes: RoofPlane[];
}

export interface RoofGeometry {
  /** The wall-line outlines the roof sits on. */
  outlines: Ring[];
  /** With the overhang. */
  eaveOutlines: Polygon[];
  pieces: RoofPiece[];
  faces: RoofFace[];
  lines: RoofLine[];
  gableWalls: GableWall[];
  /** The covering's zone measured upright: what lies between the underside and the top (mm). */
  verticalDepthMm: number;
  /** The highest underside (mm). */
  ridgeMm: number;
  /** The roof's surface area along the slope (m²). */
  slopeAreaM2: number;
  /** What the outline made the form give up (an irregular outline under a hip). */
  notes: string[];
}

const MAX_PITCH_DEG = 75;

export const plane = (a: number, b: number, c: number): RoofPlane => ({ a, b, c });
export const planeZ = (p: RoofPlane, point: Point2D): number => p.a * point.x + p.b * point.y + p.c;

/** The plane rising at slope t (rise/run) from the edge a→b of a positive ring, at level z0 there. */
function risingFrom(a: Point2D, b: Point2D, z0: number, t: number): RoofPlane {
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const ax = -(b.y - a.y) / length;
  const by = (b.x - a.x) / length;
  // leftDistance(p) = ax·px + by·py − (ax·a.x + by·a.y)
  return plane(t * ax, t * by, z0 - t * (ax * a.x + by * a.y));
}

/** z of the lowest plane at a point. */
function lowest(planes: readonly RoofPlane[], point: Point2D): number {
  let z = Infinity;
  for (const p of planes) z = Math.min(z, planeZ(p, point));
  return z;
}

function slopeOf(part: Pick<RoofPart, 'form' | 'pitchDeg'>): number {
  if (part.form === 'flat') return 0;
  const pitch = Math.max(0, Math.min(MAX_PITCH_DEG, part.pitchDeg));
  return Math.tan((pitch * Math.PI) / 180);
}

const unitFromDeg = (deg: number): Point2D => ({ x: Math.cos((deg * Math.PI) / 180), y: Math.sin((deg * Math.PI) / 180) });

/** The two planes of a gable over a ring, its ridge along `ridge` (unit). */
function gablePlanes(ring: Ring, ridge: Point2D, z0: number, t: number): RoofPlane[] {
  const n = { x: -ridge.y, y: ridge.x };
  const across = ring.map((point) => n.x * point.x + n.y * point.y);
  const vMin = Math.min(...across);
  const vMax = Math.max(...across);
  return [plane(t * n.x, t * n.y, z0 - t * vMin), plane(-t * n.x, -t * n.y, z0 + t * vMax)];
}

/** The single plane of a mono-pitch roof sloping down to `down` (unit). */
function monoPlane(ring: Ring, down: Point2D, z0: number, t: number): RoofPlane {
  const along = ring.map((point) => down.x * point.x + down.y * point.y);
  const sMax = Math.max(...along);
  return plane(-t * down.x, -t * down.y, z0 + t * sMax);
}

function hipPlanes(ring: Ring, z0: number, t: number): RoofPlane[] {
  return ring.map((a, index) => risingFrom(a, ring[(index + 1) % ring.length]!, z0, t));
}

/** The pieces a part's roof is the highest of, over one positive wall-line ring. */
export function roofPieces(part: RoofPart, ringIn: Ring): { pieces: RoofPiece[]; notes: string[] } {
  const ring = positiveRing(ringIn);
  const t = slopeOf(part);
  const z0 = part.wallPlateMm;
  const notes: string[] = [];
  const grow = (r: Ring): Polygon => offsetPolygons([[r]], Math.max(0, part.overhangMm))[0] ?? [r];
  const whole = (planes: RoofPlane[]): RoofPiece[] => [{ ring, domain: grow(ring), convex: isConvex(ring), planes }];
  if (part.form === 'flat' || t === 0) return { pieces: whole([plane(0, 0, z0)]), notes };
  if (part.form === 'mono') return { pieces: whole([monoPlane(ring, unitFromDeg(part.directionDeg), z0, t)]), notes };
  const convex = isConvex(ring);
  if (convex) {
    return { pieces: whole(part.form === 'hip' ? hipPlanes(ring, z0, t) : gablePlanes(ring, unitFromDeg(part.directionDeg), z0, t)), notes };
  }
  const angle = rectilinearAngle(ring);
  const rectangles = angle === null ? null : maximalRectangles(ring, angle);
  if (!rectangles) {
    if (part.form === 'hip') notes.push('A hip roof needs a convex or right-angled outline: this one is shown as a gable. Split it into parts for hips.');
    return { pieces: whole(gablePlanes(ring, unitFromDeg(part.directionDeg), z0, t)), notes };
  }
  const pieces = rectangles.map((rectangle, index): RoofPiece => {
    const r = positiveRing(rectangle);
    if (part.form === 'hip') return { ring: r, domain: grow(r), convex: true, planes: hipPlanes(r, z0, t) };
    // Ridge along the long side; an end another rectangle covers is hipped.
    const side = (k: number) => Math.hypot(r[(k + 1) % 4]!.x - r[k]!.x, r[(k + 1) % 4]!.y - r[k]!.y);
    const longFirst = side(0) >= side(1);
    const planes: RoofPlane[] = [];
    for (let k = 0; k < 4; k += 1) {
      const a = r[k]!;
      const b = r[(k + 1) % 4]!;
      const isLong = (k % 2 === 0) === longFirst;
      if (isLong) {
        planes.push(risingFrom(a, b, z0, t));
        continue;
      }
      const inward = { x: -(b.y - a.y) / side(k), y: (b.x - a.x) / side(k) };
      const covered = [0.15, 0.5, 0.85].every((f) => {
        const probe = { x: a.x + (b.x - a.x) * f + inward.x * 2, y: a.y + (b.y - a.y) * f + inward.y * 2 };
        return rectangles.some((other, j) => j !== index && pointInRing(probe, other));
      });
      if (covered) planes.push(risingFrom(a, b, z0, t));
    }
    return { ring: r, domain: grow(r), convex: true, planes };
  });
  return { pieces, notes };
}

/** The roof's underside at a point over the pieces (null outside every piece's domain). */
export function undersideOverPieces(pieces: readonly RoofPiece[], point: Point2D): number | null {
  let best: number | null = null;
  for (const piece of pieces) {
    if (!pointInPolygon(point, piece.domain)) continue;
    const z = lowest(piece.planes, point);
    if (best === null || z > best) best = z;
  }
  return best;
}

/** The half-plane box (a·x + b·y + c ≤ 0) as a polygon covering `bounds`. */
function halfPlanePolygon(a: number, b: number, c: number, bounds: ReturnType<typeof ringBounds>): Polygon {
  const pad = 1000;
  const box: Ring = [
    { x: bounds.minX - pad, y: bounds.minY - pad }, { x: bounds.maxX + pad, y: bounds.minY - pad },
    { x: bounds.maxX + pad, y: bounds.maxY + pad }, { x: bounds.minX - pad, y: bounds.maxY + pad },
  ];
  const clipped = clipRingByHalfPlane(box, a, b, c);
  return clipped.length ? [clipped] : [];
}

function sameSlope(p: RoofPlane, q: RoofPlane): boolean {
  return Math.abs(p.a - q.a) < 1e-9 && Math.abs(p.b - q.b) < 1e-9;
}

function samePlane(p: RoofPlane, q: RoofPlane): boolean {
  return sameSlope(p, q) && Math.abs(p.c - q.c) < 0.5;
}

/** The faces of one piece: where each of its planes is the lowest. */
function pieceFaces(piece: RoofPiece): Array<{ polygon: Polygon; plane: RoofPlane }> {
  const out: Array<{ polygon: Polygon; plane: RoofPlane }> = [];
  const bounds = ringBounds(piece.domain[0] ?? piece.ring);
  piece.planes.forEach((p, j) => {
    const others = piece.planes.filter((q, i) => i !== j && !samePlane(p, q));
    if (piece.planes.some((q, i) => i < j && samePlane(p, q))) return;
    if (piece.convex && piece.domain.length === 1) {
      let ring: Ring = piece.domain[0]!;
      for (const q of others) {
        ring = clipRingByHalfPlane(ring, p.a - q.a, p.b - q.b, p.c - q.c);
        if (!ring.length) return;
      }
      out.push({ polygon: [ring], plane: p });
      return;
    }
    let polygons: Polygon[] = [piece.domain];
    for (const q of others) {
      const half = halfPlanePolygon(p.a - q.a, p.b - q.b, p.c - q.c, bounds);
      polygons = half.length ? intersectPolygons(polygons, [half]) : [];
      if (!polygons.length) return;
    }
    for (const polygon of polygons) out.push({ polygon, plane: p });
  });
  return out;
}

/** Where piece `m` stands above the face plane `p` (k loses ties to earlier pieces). */
function coveredBy(p: RoofPlane, m: RoofPiece, earlier: boolean): Polygon | null {
  const tie = earlier ? 0.5 : -0.5;
  let ring: Ring = m.domain[0] ?? [];
  for (const q of m.planes) {
    ring = clipRingByHalfPlane(ring, p.a - q.a, p.b - q.b, p.c - q.c - tie);
    if (!ring.length) return null;
  }
  return [ring];
}

function downhillOf(p: RoofPlane): Point2D | null {
  const g = Math.hypot(p.a, p.b);
  return g < 1e-9 ? null : { x: -p.a / g, y: -p.b / g };
}

interface Edge {
  a: Point2D;
  b: Point2D;
  face: number;
}

function faceEdges(faces: readonly RoofFace[]): Edge[] {
  const edges: Edge[] = [];
  faces.forEach((face, index) => {
    for (const ring of face.polygon) {
      for (let i = 0; i < ring.length; i += 1) edges.push({ a: ring[i]!, b: ring[(i + 1) % ring.length]!, face: index });
    }
  });
  return edges;
}

/** The roof plan's lines from the faces: shared edges between differently sloped faces, and the free edges. */
function roofLines(faces: readonly RoofFace[]): RoofLine[] {
  const edges = faceEdges(faces);
  const lines: RoofLine[] = [];
  const tolerance = 1;
  const z = (face: number, point: Point2D) => planeZ(faces[face]!.plane, point);
  for (let i = 0; i < edges.length; i += 1) {
    const e = edges[i]!;
    const length = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y);
    if (length < tolerance) continue;
    const dir = { x: (e.b.x - e.a.x) / length, y: (e.b.y - e.a.y) / length };
    const shared: Array<[number, number, number]> = [];
    for (let j = 0; j < edges.length; j += 1) {
      const f = edges[j]!;
      if (f.face === e.face) continue;
      if (Math.abs(leftDistance(f.a, e.a, e.b)) > tolerance || Math.abs(leftDistance(f.b, e.a, e.b)) > tolerance) continue;
      const s0 = (f.a.x - e.a.x) * dir.x + (f.a.y - e.a.y) * dir.y;
      const s1 = (f.b.x - e.a.x) * dir.x + (f.b.y - e.a.y) * dir.y;
      const lo = Math.max(0, Math.min(s0, s1));
      const hi = Math.min(length, Math.max(s0, s1));
      if (hi - lo > tolerance) shared.push([lo, hi, f.face]);
    }
    shared.sort((p, q) => p[0] - q[0]);
    // Shared stretches: classify once (from the lower face index).
    for (const [lo, hi, other] of shared) {
      if (other < e.face) continue;
      const pa = { x: e.a.x + dir.x * lo, y: e.a.y + dir.y * lo };
      const pb = { x: e.a.x + dir.x * hi, y: e.a.y + dir.y * hi };
      if (samePlane(faces[e.face]!.plane, faces[other]!.plane)) continue;
      const mid = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 };
      // Into this face: its rings are positive, so its inside is left of the edge.
      const into = { x: mid.x - dir.y * 50, y: mid.y + dir.x * 50 };
      const rise = z(e.face, into) - z(e.face, mid);
      const level = Math.abs(z(e.face, pa) - z(e.face, pb)) < 1;
      lines.push({ a: pa, b: pb, kind: rise < -1e-6 ? (level ? 'ridge' : 'hip') : 'valley', faces: [e.face, other] });
    }
    // Free stretches: eaves (level) or verges (sloping).
    let cursor = 0;
    const free: Array<[number, number]> = [];
    for (const [lo, hi] of shared) {
      if (lo > cursor + tolerance) free.push([cursor, lo]);
      cursor = Math.max(cursor, hi);
    }
    if (length > cursor + tolerance) free.push([cursor, length]);
    for (const [lo, hi] of free) {
      const pa = { x: e.a.x + dir.x * lo, y: e.a.y + dir.y * lo };
      const pb = { x: e.a.x + dir.x * hi, y: e.a.y + dir.y * hi };
      lines.push({ a: pa, b: pb, kind: Math.abs(z(e.face, pa) - z(e.face, pb)) < 1 ? 'eave' : 'verge', faces: [e.face] });
    }
  }
  return mergeLines(lines);
}

/**
 * Joins collinear touching eaves and ridges (a face split by a seam leaves its eave in pieces). Hips, valleys and
 * verges stay apart: a pyramid's opposite hips are collinear but two lines, a gable's verges rise and fall.
 */
function mergeLines(lines: RoofLine[]): RoofLine[] {
  const out: RoofLine[] = [];
  const used = new Set<number>();
  for (let i = 0; i < lines.length; i += 1) {
    if (used.has(i)) continue;
    let { a, b } = lines[i]!;
    const kind = lines[i]!.kind;
    const faces = new Set(lines[i]!.faces);
    let grown = kind === 'eave' || kind === 'ridge';
    while (grown) {
      grown = false;
      for (let j = 0; j < lines.length; j += 1) {
        if (used.has(j) || j === i || lines[j]!.kind !== kind) continue;
        const l = lines[j]!;
        if (Math.abs(leftDistance(l.a, a, b)) > 0.5 || Math.abs(leftDistance(l.b, a, b)) > 0.5) continue;
        const near = (p: Point2D, q: Point2D) => Math.hypot(p.x - q.x, p.y - q.y) < 0.5;
        if (near(l.a, b)) b = l.b;
        else if (near(l.b, b)) b = l.a;
        else if (near(l.b, a)) a = l.a;
        else if (near(l.a, a)) a = l.b;
        else continue;
        used.add(j);
        l.faces.forEach((face) => faces.add(face));
        grown = true;
      }
    }
    used.add(i);
    out.push({ a, b, kind, faces: [...faces] });
  }
  return out;
}

function segmentCrossing(a: Point2D, b: Point2D, c: Point2D, d: Point2D): number | null {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-9) return null;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / denom;
  const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / denom;
  return t > 1e-6 && t < 1 - 1e-6 && u >= -1e-6 && u <= 1 + 1e-6 ? t : null;
}

/** The gable-end walls along the outline: where the underside rises above the wall plate along an edge. */
function gableWalls(ring: Ring, faces: readonly RoofFace[], pieces: readonly RoofPiece[], wallPlateMm: number): GableWall[] {
  const walls: GableWall[] = [];
  const edges = faceEdges(faces);
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 10) continue;
    const inward = { x: -(b.y - a.y) / length, y: (b.x - a.x) / length };
    const ts = new Set<number>([0, 1]);
    for (const edge of edges) {
      const t = segmentCrossing(a, b, edge.a, edge.b);
      if (t !== null) ts.add(Math.round(t * 1e6) / 1e6);
    }
    const profile = [...ts].sort((p, q) => p - q).map((t) => {
      const point = { x: a.x + (b.x - a.x) * t + inward.x * 1, y: a.y + (b.y - a.y) * t + inward.y * 1 };
      return { t, z: undersideOverPieces(pieces, point) ?? wallPlateMm };
    });
    if (profile.some((entry) => entry.z > wallPlateMm + 5)) walls.push({ a, b, profile, inward });
  }
  return walls;
}

/** The roof of a part over its wall-line outlines. */
export function roofGeometry(part: RoofPart, outlines: readonly Ring[]): RoofGeometry {
  const t = slopeOf(part);
  const cos = 1 / Math.sqrt(1 + t * t);
  const allPieces: RoofPiece[] = [];
  const faces: RoofFace[] = [];
  const gables: GableWall[] = [];
  const notes: string[] = [];
  const rings = outlines.map((ring) => positiveRing(ring)).filter((ring) => ring.length >= 3);
  for (const ring of rings) {
    const { pieces, notes: pieceNotes } = roofPieces(part, ring);
    notes.push(...pieceNotes);
    const ringFaces: RoofFace[] = [];
    pieces.forEach((piece, k) => {
      for (const { polygon, plane: p } of pieceFaces(piece)) {
        let visible: Polygon[] = [polygon];
        if (pieces.length > 1) {
          const covers = pieces.flatMap((m, index) => {
            if (index === k) return [];
            const cover = coveredBy(p, m, index < k);
            return cover ? [cover] : [];
          });
          if (covers.length) visible = subtractPolygons(visible, covers);
        }
        for (const shape of visible) {
          if (polygonsArea([shape]) > 100) ringFaces.push({ polygon: shape, plane: p, downhill: downhillOf(p) });
        }
      }
    });
    faces.push(...ringFaces);
    allPieces.push(...pieces);
    gables.push(...gableWalls(ring, ringFaces, pieces, part.wallPlateMm));
  }
  const eaveOutlines = rings.length
    ? offsetPolygons(rings.map((ring) => [ring]), Math.max(0, part.overhangMm))
    : [];
  let ridge = part.wallPlateMm;
  for (const face of faces) for (const point of face.polygon[0] ?? []) ridge = Math.max(ridge, planeZ(face.plane, point));
  return {
    outlines: rings,
    eaveOutlines,
    pieces: allPieces,
    faces,
    lines: roofLines(faces),
    gableWalls: gables,
    verticalDepthMm: Math.max(1, part.depthMm) / cos,
    ridgeMm: ridge,
    slopeAreaM2: polygonsArea(faces.map((face) => face.polygon)) / cos / 1e6,
    notes: [...new Set(notes)],
  };
}

/** The roof's underside at a point (null where the roof does not reach). */
export function roofUndersideAt(geometry: Pick<RoofGeometry, 'pieces'>, point: Point2D): number | null {
  return undersideOverPieces(geometry.pieces, point);
}

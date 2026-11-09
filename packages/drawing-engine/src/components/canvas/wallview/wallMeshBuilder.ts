/**
 * Wall mesh builder — port of the reference `engine/scene/builders/wallMesh.ts`:
 * solver footprints + node wedges → prisms → ONE merged BufferGeometry with a
 * per-vertex `entityIndex` attribute for picking. Earcut-style triangulated
 * caps (THREE.ShapeUtils, no extra dependency) + side quads, flat normals.
 *
 * Geometry is in canonical MODEL space (mm, y down, z = elevation up); the
 * hybrid scene renders it through the permanent mirror view basis exactly like
 * every other model mesh — never mutate it for view reasons.
 */
import * as THREE from "three";

import type { Wall } from "../../../types";
import type { Vec2 } from "../../../wallcore/vec2";
import type { WallEntityId } from "../../../wallcore/wallModel";
import { halfWidths, polygonArea, type WallSolveResult } from "../../../wallcore/wallSolver";
import { subtractWallPolygons, unionWallRings, type WallPolygon } from "../../../wallcore/wallUnion";
import { wallSideTextureU } from '../wall/wallThreeVisual';

export interface WallChunkData {
  geometry: THREE.BufferGeometry;
  /** entityIndex attribute value → entity id */
  entityIds: WallEntityId[];
  /**
   * Physical silhouette/crease edges. Joining footprint end faces are excluded
   * so the model has the same continuous perimeter as the plan.
   */
  edgesGeometry: THREE.BufferGeometry;
}

export interface WallChunkBuildOptions {
  /** Hosted openings, measured along the original wall reference line. */
  walls?: readonly Wall[];
  /** Entity id -> Three.js material slot; preserves one merged/pickable chunk. */
  materialIndexByEntityId?: ReadonlyMap<WallEntityId, number>;
  /** Optional plan-matched top-cap material; side and bottom retain the body slot. */
  topMaterialIndexByEntityId?: ReadonlyMap<WallEntityId, number>;
}

interface Prism {
  entityId: WallEntityId;
  ownerId?: WallEntityId;
  polygon: Vec2[]; // CCW
  z0: number;
  z1: number;
  materialIndex: number;
  topMaterialIndex: number;
  topFaces?: WallPolygon[];
  bottomFaces?: WallPolygon[];
}

export function buildWallChunkGeometry(
  solve: WallSolveResult,
  levelElevation = 0,
  options: WallChunkBuildOptions = {},
): WallChunkData {
  let prisms: Prism[] = [];
  for (const f of solve.footprints) {
    const poly = normalizeCcw(f.corners as unknown as Vec2[]);
    if (poly.length < 3) continue;
    prisms.push({
      entityId: f.edgeId,
      ownerId: f.edgeId,
      polygon: poly,
      z0: levelElevation + f.baseOffset,
      z1: levelElevation + f.baseOffset + f.height,
      materialIndex: options.materialIndexByEntityId?.get(f.edgeId) ?? 0,
      topMaterialIndex: options.topMaterialIndexByEntityId?.get(f.edgeId)
        ?? options.materialIndexByEntityId?.get(f.edgeId) ?? 0,
    });
  }
  for (const w of solve.wedges) {
    const poly = normalizeCcw(w.polygon);
    if (poly.length < 3) continue;
    const materialOwner = w.edgeId ?? w.nodeId;
    prisms.push({
      entityId: w.nodeId,
      ownerId: w.edgeId,
      polygon: poly,
      z0: levelElevation + w.baseOffset,
      z1: levelElevation + w.baseOffset + w.height,
      materialIndex: options.materialIndexByEntityId?.get(materialOwner) ?? 0,
      topMaterialIndex: options.topMaterialIndexByEntityId?.get(materialOwner)
        ?? options.materialIndexByEntityId?.get(materialOwner) ?? 0,
    });
  }

  const cut = cutHostedOpenings(prisms, options.walls ?? [], levelElevation);
  prisms = cut.prisms;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const entityIndex: number[] = [];
  const indices: number[] = [];
  const entityIds: WallEntityId[] = [];
  const entityIdxOf = new Map<WallEntityId, number>();
  const groups: Array<{ start: number; count: number; materialIndex: number }> = [];

  const vertex = (
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    ei: number,
    u: number,
    v: number,
  ): number => {
    positions.push(x, y, z);
    normals.push(nx, ny, nz);
    uvs.push(u, v);
    entityIndex.push(ei);
    return positions.length / 3 - 1;
  };

  for (const prism of prisms) {
    let ei = entityIdxOf.get(prism.entityId);
    if (ei === undefined) {
      ei = entityIds.length;
      entityIds.push(prism.entityId);
      entityIdxOf.set(prism.entityId, ei);
    }
    const poly = prism.polygon;
    const groupStart = indices.length;
    const addCap = (polygons: WallPolygon[], z: number, up: boolean): void => {
      for (const rings of polygons) {
        const contour = rings[0]!.map((p) => new THREE.Vector2(p[0], p[1]));
        const holes = rings.slice(1).map((ring) => ring.map((p) => new THREE.Vector2(p[0], p[1])));
        const tris = THREE.ShapeUtils.triangulateShape(contour, holes);
        const base = positions.length / 3;
        for (const p of rings.flat()) vertex(p[0], p[1], z, 0, 0, up ? 1 : -1, ei!, p[0], p[1]);
        for (const t of tris) indices.push(base + t[up ? 0 : 2]!, base + t[1]!, base + t[up ? 2 : 0]!);
      }
    };
    // Only exposed caps survive at a sill/lintel: band divisions are not floors.
    addCap(prism.topFaces ?? [[poly]], prism.z1, true);
    const topEnd = indices.length;
    addCap(prism.bottomFaces ?? [[poly]], prism.z0, false);

    // side quads
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      const ex = b[0] - a[0];
      const ey = b[1] - a[1];
      const len = Math.hypot(ex, ey);
      if (len < 1e-9) continue;
      // CCW polygon → outward normal = (edge dir) rotated -90° = (ey, -ex)
      const nx = ey / len;
      const ny = -ex / len;
      const u0 = wallSideTextureU(a[0], a[1], nx, ny);
      const u1 = wallSideTextureU(b[0], b[1], nx, ny);
      const v0 = vertex(a[0], a[1], prism.z0, nx, ny, 0, ei, u0, prism.z0);
      const v1 = vertex(b[0], b[1], prism.z0, nx, ny, 0, ei, u1, prism.z0);
      const v2 = vertex(b[0], b[1], prism.z1, nx, ny, 0, ei, u1, prism.z1);
      const v3 = vertex(a[0], a[1], prism.z1, nx, ny, 0, ei, u0, prism.z1);
      indices.push(v0, v1, v2, v0, v2, v3);
    }
    if (prism.topMaterialIndex !== prism.materialIndex) {
      groups.push({ start: groupStart, count: topEnd - groupStart, materialIndex: prism.topMaterialIndex });
      groups.push({ start: topEnd, count: indices.length - topEnd, materialIndex: prism.materialIndex });
    } else {
      groups.push({ start: groupStart, count: indices.length - groupStart, materialIndex: prism.materialIndex });
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(normals), 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uvs), 2));
  geometry.setAttribute(
    "entityIndex",
    new THREE.BufferAttribute(new Float32Array(entityIndex), 1),
  );
  geometry.setIndex(indices);
  groups.forEach((group) => geometry.addGroup(group.start, group.count, group.materialIndex));
  return { geometry, entityIds, edgesGeometry: cut.bands ? buildBandBoundaryEdges(cut.bands) : buildPrismBoundaryEdges(prisms) };
}

interface OpeningCut {
  ownerId: string;
  origin: Vec2;
  direction: Vec2;
  start: number;
  end: number;
  left: number;
  right: number;
  z0: number;
  z1: number;
}

interface WallBand {
  z0: number;
  z1: number;
  prisms: Prism[];
  polygons: WallPolygon[];
}

/** Clip a convex solver footprint at an opening jamb, without moving its mitered ends. */
function clipAtJamb(poly: Vec2[], cut: OpeningCut, distance: number, keepBefore: boolean): Vec2[] {
  const value = (point: Vec2) => ((point[0] - cut.origin[0]) * cut.direction[0]
    + (point[1] - cut.origin[1]) * cut.direction[1] - distance) * (keepBefore ? 1 : -1);
  const clipped: Vec2[] = [];
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const va = value(a);
    const vb = value(b);
    if (va <= 0) clipped.push(a);
    if ((va < 0 && vb > 0) || (va > 0 && vb < 0)) {
      const t = va / (va - vb);
      clipped.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return normalizeCcw(clipped);
}

/** A shared junction core is cut only inside the hosted wall's thickness. */
function subtractOpening(poly: Vec2[], cut: OpeningCut): Vec2[][] {
  const middle = clipAtJamb(clipAtJamb(poly, cut, cut.start, false), cut, cut.end, true);
  const across = { ...cut, direction: [-cut.direction[1], cut.direction[0]] as Vec2 };
  return [
    clipAtJamb(poly, cut, cut.start, true), clipAtJamb(poly, cut, cut.end, false),
    clipAtJamb(middle, across, cut.right, true), clipAtJamb(middle, across, cut.left, false),
  ].filter((ring) => ring.length >= 3 && Math.abs(polygonArea(ring)) > 1e-6);
}

function cutHostedOpenings(prisms: Prism[], walls: readonly Wall[], levelElevation: number): { prisms: Prism[]; bands?: WallBand[] } {
  const cuts: OpeningCut[] = [];
  for (const wall of walls) {
    const dx = wall.endPoint.x - wall.startPoint.x;
    const dy = wall.endPoint.y - wall.startPoint.y;
    const length = Math.hypot(dx, dy);
    if (!Number.isFinite(length) || length < 1e-6) continue;
    if (!Number.isFinite(wall.thickness) || wall.thickness <= 0) continue;
    const { hl, hr } = halfWidths({ thickness: wall.thickness, justification: wall.graph?.justification ?? 'center' });
    const base = levelElevation + (wall.properties3D.baseElevation ?? 0);
    for (const opening of wall.openings) {
      if (!Number.isFinite(opening.position) || !Number.isFinite(opening.width) || opening.width <= 0) continue;
      const height = Number.isFinite(opening.height) && opening.height > 0 ? opening.height : opening.type === 'door' ? 2100 : 1200;
      const sill = opening.type === 'window' ? Math.max(0, Number.isFinite(opening.sillHeight) ? opening.sillHeight! : 900) : 0;
      cuts.push({ ownerId: wall.id, origin: [wall.startPoint.x, wall.startPoint.y], direction: [dx / length, dy / length],
        start: opening.position - opening.width / 2, end: opening.position + opening.width / 2,
        left: hl + 0.01, right: -hr - 0.01, z0: base + sill, z1: base + sill + height });
    }
  }
  if (cuts.length === 0) return { prisms };
  const levels = [...new Set(prisms.flatMap((prism) => [prism.z0, prism.z1,
    ...cuts.filter((cut) => prism.ownerId === undefined || cut.ownerId === prism.ownerId).flatMap((cut) => [
      Math.max(prism.z0, Math.min(prism.z1, cut.z0)), Math.max(prism.z0, Math.min(prism.z1, cut.z1)),
    ]),
  ]))].sort((a, b) => a - b);
  const bands: WallBand[] = [];
  for (let i = 0; i < levels.length - 1; i += 1) {
    const z0 = levels[i]!;
    const z1 = levels[i + 1]!;
    if (z1 - z0 < 1e-6) continue;
    const middle = (z0 + z1) / 2;
    const pieces: Prism[] = [];
    for (const prism of prisms) {
      if (middle < prism.z0 || middle > prism.z1) continue;
      let polygons = [prism.polygon];
      for (const cut of cuts) {
        if ((prism.ownerId !== undefined && cut.ownerId !== prism.ownerId) || middle <= cut.z0 || middle >= cut.z1) continue;
        polygons = polygons.flatMap((poly) => subtractOpening(poly, cut));
      }
      pieces.push(...polygons.map((polygon) => ({ ...prism, polygon, z0, z1,
        topMaterialIndex: z1 === prism.z1 ? prism.topMaterialIndex : prism.materialIndex })));
    }
    bands.push({ z0, z1, prisms: pieces, polygons: unionWallRings(pieces.map((prism) => prism.polygon)).polygons });
  }
  bands.forEach((band, index) => {
    const below = bands[index - 1]?.polygons ?? [];
    const above = bands[index + 1]?.polygons ?? [];
    for (const prism of band.prisms) {
      prism.bottomFaces = subtractWallPolygons([[prism.polygon]], below).polygons;
      prism.topFaces = subtractWallPolygons([[prism.polygon]], above).polygons;
    }
  });
  return { prisms: bands.flatMap((band) => band.prisms), bands };
}

/** Horizontal band seams are omitted; only true exterior corners, sills and lintels are outlined. */
function buildBandBoundaryEdges(bands: WallBand[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const vertical = new Map<string, { point: Vec2; spans: Array<[number, number]> }>();
  const horizontal = (polygons: WallPolygon[], z: number): void => {
    for (const ring of polygons.flat()) {
      ring.forEach((a, index) => {
        const b = ring[(index + 1) % ring.length]!;
        positions.push(a[0], a[1], z, b[0], b[1], z);
      });
    }
  };
  bands.forEach((band, index) => {
    horizontal(subtractWallPolygons(band.polygons, bands[index - 1]?.polygons ?? []).polygons, band.z0);
    horizontal(subtractWallPolygons(band.polygons, bands[index + 1]?.polygons ?? []).polygons, band.z1);
    for (const ring of band.polygons.flat()) {
      for (const point of ring) {
        const key = `${point[0]}|${point[1]}`;
        const entry = vertical.get(key) ?? { point, spans: [] };
        entry.spans.push([band.z0, band.z1]);
        vertical.set(key, entry);
      }
    }
  });
  for (const { point, spans } of vertical.values()) {
    const merged: Array<[number, number]> = [];
    for (const span of spans) {
      const last = merged[merged.length - 1];
      if (last && Math.abs(last[1] - span[0]) < 1e-6) last[1] = span[1];
      else merged.push([...span]);
    }
    for (const [z0, z1] of merged) positions.push(point[0], point[1], z0, point[0], point[1], z1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

/** Union only the outline source; editable/pickable wall triangles stay intact. */
function buildPrismBoundaryEdges(prisms: Prism[]): THREE.BufferGeometry {
  const bands = new Map<string, Prism[]>();
  for (const prism of prisms) {
    const key = `${prism.z0}|${prism.z1}`;
    const band = bands.get(key);
    if (band) band.push(prism);
    else bands.set(key, [prism]);
  }
  const edgePositions: number[] = [];
  for (const band of bands.values()) {
    const first = band[0]!;
    for (const rings of unionWallRings(band.map((prism) => prism.polygon)).polygons) {
      const shape = new THREE.Shape(rings[0]!.map((point) => new THREE.Vector2(point[0], point[1])));
      for (const ring of rings.slice(1)) {
        shape.holes.push(new THREE.Path(ring.map((point) => new THREE.Vector2(point[0], point[1]))));
      }
      const boundary = new THREE.ExtrudeGeometry(shape, { depth: first.z1 - first.z0, bevelEnabled: false, steps: 1, curveSegments: 1 });
      boundary.translate(0, 0, first.z0);
      const edges = new THREE.EdgesGeometry(boundary, 32);
      const positions = edges.getAttribute('position');
      for (let index = 0; index < positions.count; index += 1) {
        edgePositions.push(positions.getX(index), positions.getY(index), positions.getZ(index));
      }
      boundary.dispose();
      edges.dispose();
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(edgePositions, 3));
  return geometry;
}

/**
 * Feature-edge extraction for crisp CAD silhouettes. Geometry positions are
 * hashed so separately-owned cap/side vertices still resolve as one physical
 * edge; coplanar triangulation edges are suppressed by the crease threshold.
 */
export function buildBoundaryEdgesGeometry(
  positions: readonly number[],
  indices: readonly number[],
): THREE.BufferGeometry {
  const source = new THREE.BufferGeometry();
  source.setAttribute("position", new THREE.BufferAttribute(new Float32Array(positions), 3));
  source.setIndex([...indices]);
  // Position-hashed crease extraction suppresses coincident cap/side borders
  // and coplanar tessellation seams while retaining silhouettes and openings.
  const edges = new THREE.EdgesGeometry(source, 32);
  source.dispose();
  return edges;
}

function normalizeCcw(poly: Vec2[]): Vec2[] {
  const cleaned = poly.filter(
    (p, i) =>
      Math.hypot(
        p[0] - poly[(i + 1) % poly.length]![0],
        p[1] - poly[(i + 1) % poly.length]![1],
      ) > 1e-9,
  );
  if (cleaned.length < 3) return [];
  return polygonArea(cleaned) < 0 ? [...cleaned].reverse() : cleaned;
}

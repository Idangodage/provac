import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import type { Opening, Wall } from '../../../types';
import type { WallJustification } from '../../../wallcore/wallModel';
import { sequentialWallIds, createEmptyWallGraph, DEFAULT_WALL_PARAMS } from '../../../wallcore/wallModel';
import { addWallChain } from '../../../wallcore/wallOps';
import { solveWallGraphDoc, solveWalls, type SolverNode } from '../../../wallcore/wallSolver';

import { buildWallChunkGeometry } from './wallMeshBuilder';

describe('wall chunk geometry (reference wallMesh port)', () => {
  it('builds one merged prism chunk with per-vertex entityIndex picking data', () => {
    const doc = createEmptyWallGraph();
    addWallChain(
      doc,
      [[0, 0], [5000, 0], [5000, 3000], [0, 3000], [0, 0]],
      DEFAULT_WALL_PARAMS,
      sequentialWallIds('m'),
    );
    const solve = solveWallGraphDoc(doc);
    const chunk = buildWallChunkGeometry(solve, 0);

    // 4 footprints; rectangle corners are valence-2 miters → no wedges
    expect(solve.footprints).toHaveLength(4);
    expect(solve.wedges).toHaveLength(0);
    expect(chunk.entityIds).toHaveLength(4);

    const pos = chunk.geometry.getAttribute('position');
    const ent = chunk.geometry.getAttribute('entityIndex');
    const uv = chunk.geometry.getAttribute('uv');
    expect(pos.count).toBeGreaterThan(0);
    expect(ent.count).toBe(pos.count);
    expect(uv.count).toBe(pos.count);
    expect(chunk.geometry.groups).toHaveLength(chunk.entityIds.length);
    expect(chunk.geometry.getIndex()!.count % 3).toBe(0);

    // every z is either the base (0) or the top (wall height)
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i);
      expect(z === 0 || z === DEFAULT_WALL_PARAMS.height).toBe(true);
    }

    // entityIndex values map into entityIds
    for (let i = 0; i < ent.count; i++) {
      const idx = ent.getX(i);
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(idx).toBeLessThan(chunk.entityIds.length);
    }
  });

  it('emits every physical box edge once (single wall box = 12 segments)', () => {
    const doc = createEmptyWallGraph();
    addWallChain(doc, [[0, 0], [4000, 0]], DEFAULT_WALL_PARAMS, sequentialWallIds('e'));
    const chunk = buildWallChunkGeometry(solveWallGraphDoc(doc), 0);
    // One prism: top cap 4 border edges + bottom 4 + four side quads × 4 —
    // triangle diagonals (shared indices within a face) cancel out.
    const positions = chunk.edgesGeometry.getAttribute('position');
    expect(positions.count).toBe(12 * 2);
  });

  it('T-junction wedge becomes a prism too (junction core is solid)', () => {
    const doc = createEmptyWallGraph();
    const ids = sequentialWallIds('t');
    addWallChain(doc, [[-3000, 0], [3000, 0]], DEFAULT_WALL_PARAMS, ids);
    addWallChain(doc, [[0, 0], [0, 3000]], DEFAULT_WALL_PARAMS, ids);
    const solve = solveWallGraphDoc(doc);
    expect(solve.wedges).toHaveLength(1);
    const chunk = buildWallChunkGeometry(solve, 0);
    // 3 edges (host split in two + stem) + 1 wedge
    expect(chunk.entityIds).toHaveLength(4);
  });

  it('assigns deterministic material groups without splitting the pick chunk', () => {
    const doc = createEmptyWallGraph();
    addWallChain(doc, [[0, 0], [4000, 0]], DEFAULT_WALL_PARAMS, sequentialWallIds('g'));
    const solve = solveWallGraphDoc(doc);
    const edgeId = solve.footprints[0]!.edgeId;
    const chunk = buildWallChunkGeometry(solve, 0, {
      materialIndexByEntityId: new Map([[edgeId, 3]]),
    });

    expect(chunk.geometry.groups).toHaveLength(1);
    expect(chunk.geometry.groups[0]!.materialIndex).toBe(3);
    expect(chunk.entityIds).toEqual([edgeId]);
  });

  it('assigns only upward faces to the plan-matched material without altering picking', () => {
    const doc = createEmptyWallGraph();
    addWallChain(doc, [[0, 0], [4000, 0]], DEFAULT_WALL_PARAMS, sequentialWallIds('cap'));
    const solve = solveWallGraphDoc(doc);
    const edgeId = solve.footprints[0]!.edgeId;
    const chunk = buildWallChunkGeometry(solve, 300, {
      materialIndexByEntityId: new Map([[edgeId, 2]]),
      topMaterialIndexByEntityId: new Map([[edgeId, 5]]),
    });
    const normal = chunk.geometry.getAttribute('normal');
    const position = chunk.geometry.getAttribute('position');
    const uv = chunk.geometry.getAttribute('uv');
    const index = chunk.geometry.getIndex()!;
    expect(chunk.geometry.groups.map((group) => group.materialIndex)).toEqual([5, 2]);
    for (const group of chunk.geometry.groups) {
      for (let offset = group.start; offset < group.start + group.count; offset += 1) {
        const vertex = index.getX(offset);
        expect(normal.getZ(vertex) === 1).toBe(group.materialIndex === 5);
        if (group.materialIndex === 5) {
          expect(uv.getX(vertex)).toBe(position.getX(vertex));
          expect(uv.getY(vertex)).toBe(position.getY(vertex));
        }
      }
    }
    expect(chunk.entityIds).toEqual([edgeId]);
  });

  it('outlines joined room walls continuously without diagonal miter seams', () => {
    const doc = createEmptyWallGraph();
    addWallChain(doc, [[0, 0], [5000, 0], [5000, 3000], [0, 3000], [0, 0]], DEFAULT_WALL_PARAMS, sequentialWallIds('room'));
    const chunk = buildWallChunkGeometry(solveWallGraphDoc(doc));
    const positions = chunk.edgesGeometry.getAttribute('position');
    // Inner and outer rectangular perimeters, each with 12 physical edges.
    expect(positions.count).toBe(48);
    for (let index = 0; index < positions.count; index += 2) {
      const delta = [
        positions.getX(index + 1) - positions.getX(index),
        positions.getY(index + 1) - positions.getY(index),
        positions.getZ(index + 1) - positions.getZ(index),
      ];
      expect(delta.filter((value) => Math.abs(value) > 0.001)).toHaveLength(1);
    }
  });

  it('builds every random junction: one bad corner must never take down the 3D scene', () => {
    let seed = 12345;
    const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const thicknesses = [100, 150, 200, 230, 300];
    for (let run = 0; run < 600; run += 1) {
      const nodes: SolverNode[] = [{ id: 'P', p: [0, 0] }];
      const edges = Array.from({ length: 2 + Math.floor(random() * 5) }, (_, k) => {
        const angle = random() * Math.PI * 2;
        nodes.push({ id: `n${k}`, p: [3000 * Math.cos(angle), 3000 * Math.sin(angle)] });
        return {
          id: `e${k}`,
          a: 'P',
          b: `n${k}`,
          thickness: thicknesses[Math.floor(random() * thicknesses.length)]!,
          justification: 'center' as const,
          height: 2700,
          baseOffset: 0,
        };
      });
      expect(() => buildWallChunkGeometry(solveWalls({ nodes, edges }), 0)).not.toThrow();
    }
  });

  it('removes internal end-cap lines at a T junction', () => {
    const doc = createEmptyWallGraph();
    const ids = sequentialWallIds('junction');
    addWallChain(doc, [[-3000, 0], [3000, 0]], DEFAULT_WALL_PARAMS, ids);
    addWallChain(doc, [[0, 0], [0, 3000]], DEFAULT_WALL_PARAMS, ids);
    const chunk = buildWallChunkGeometry(solveWallGraphDoc(doc));
    const positions = chunk.edgesGeometry.getAttribute('position');
    // A T silhouette has 8 corners, no independent prism outlines inside it.
    expect(positions.count).toBe(8 * 3 * 2);
    for (let index = 0; index < positions.count; index += 2) {
      const middleX = (positions.getX(index) + positions.getX(index + 1)) / 2;
      const middleY = (positions.getY(index) + positions.getY(index + 1)) / 2;
      expect(Math.abs(middleX) < 99 && Math.abs(middleY) < 99).toBe(false);
    }
  });
});

function openingWall(openings: Opening[], angle = 0, justification: WallJustification = 'center', baseElevation = 0) {
  const direction = new THREE.Vector3(Math.cos(angle), Math.sin(angle), 0);
  const perpendicular = new THREE.Vector3(-direction.y, direction.x, 0);
  const start = new THREE.Vector3(700, 1100, 0);
  const end = start.clone().addScaledVector(direction, 6000);
  const wall = {
    id: 'host', startPoint: { x: start.x, y: start.y }, endPoint: { x: end.x, y: end.y }, thickness: 200,
    openings, properties3D: { baseElevation, height: 3000 }, graph: { a: 'a', b: 'b', justification },
  } as Wall;
  const solve = solveWalls({ nodes: [{ id: 'a', p: [start.x, start.y] }, { id: 'b', p: [end.x, end.y] }],
    edges: [{ id: wall.id, a: 'a', b: 'b', thickness: 200, height: 3000, baseOffset: baseElevation, justification }] });
  const chunk = buildWallChunkGeometry(solve, 0, { walls: [wall], materialIndexByEntityId: new Map([['host', 2]]), topMaterialIndexByEntityId: new Map([['host', 5]]) });
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(chunk.geometry, material);
  mesh.updateMatrixWorld();
  const centreOffset = justification === 'left' ? -100 : justification === 'right' ? 100 : 0;
  const point = (along: number, z: number, across = centreOffset) => start.clone().addScaledVector(direction, along).addScaledVector(perpendicular, across).setZ(baseElevation + z);
  const ray = (origin: THREE.Vector3, rayDirection: THREE.Vector3) => new THREE.Raycaster(origin, rayDirection).intersectObject(mesh);
  const through = (along: number, z: number, side = 1) => ray(point(along, z, centreOffset + side * 1000), perpendicular.clone().multiplyScalar(-side));
  return { chunk, mesh, point, ray, through, direction, perpendicular };
}

const windowOpening: Opening = { id: 'window', type: 'window', position: 3500, width: 1200, height: 1200, sillHeight: 900 };
const doorOpening: Opening = { id: 'door', type: 'door', position: 1300, width: 900, height: 2100 };

describe('hosted openings in the solid wall chunk', () => {
  it('cuts the whole wall thickness from both sides, including a door down to the floor', () => {
    const { through } = openingWall([doorOpening, windowOpening]);
    for (const side of [-1, 1]) {
      expect(through(1300, 1, side)).toHaveLength(0);
      expect(through(1300, 1200, side)).toHaveLength(0);
      expect(through(3500, 1500, side)).toHaveLength(0);
      expect(through(3500, 500, side).length).toBeGreaterThan(0);
      expect(through(3500, 2600, side).length).toBeGreaterThan(0);
      expect(through(2500, 1500, side).length).toBeGreaterThan(0);
    }
  });

  it.each(['center', 'left', 'right'] as const)('keeps rotated %s-justified walls and raised openings aligned', (justification) => {
    const { through } = openingWall([windowOpening, doorOpening], Math.PI * 0.37, justification, 650);
    expect(through(3500, 1500)).toHaveLength(0);
    expect(through(1300, 500, -1)).toHaveLength(0);
    expect(through(3500, 500).length).toBeGreaterThan(0);
    expect(through(3500, 2600).length).toBeGreaterThan(0);
  });

  it('builds real sill, lintel and jamb reveals without invisible band caps across the aperture', () => {
    const { point, ray, direction } = openingWall([windowOpening]);
    const centre = point(3500, 1500);
    expect(ray(centre, new THREE.Vector3(0, 0, -1))[0]!.point.z).toBeCloseTo(900);
    expect(ray(centre, new THREE.Vector3(0, 0, 1))[0]!.point.z).toBeCloseTo(2100);
    expect(ray(centre, direction)[0]!.distance).toBeCloseTo(600);
    expect(ray(centre, direction.clone().negate())[0]!.distance).toBeCloseTo(600);
  });

  it('outlines the opening without full-width horizontal seams at the sill or lintel', () => {
    const { chunk } = openingWall([windowOpening]);
    const positions = chunk.edgesGeometry.getAttribute('position');
    const openings: number[] = [];
    for (let i = 0; i < positions.count; i += 2) {
      const z0 = positions.getZ(i);
      const z1 = positions.getZ(i + 1);
      if (z0 === z1 && (z0 === 900 || z0 === 2100)) {
        openings.push(i);
        expect(positions.getX(i)).toBeGreaterThanOrEqual(700 + 2900);
        expect(positions.getX(i)).toBeLessThanOrEqual(700 + 4100);
        expect(positions.getX(i + 1)).toBeGreaterThanOrEqual(700 + 2900);
        expect(positions.getX(i + 1)).toBeLessThanOrEqual(700 + 4100);
      }
    }
    expect(openings).toHaveLength(8);
    // Eight window corners + the twelve original box edges.
    expect(positions.count).toBe(24 * 2);
  });

  it('retains entity picking, world UVs and top-only plan material after cutting', () => {
    const { chunk } = openingWall([doorOpening, windowOpening]);
    expect(chunk.entityIds).toEqual(['host']);
    const normal = chunk.geometry.getAttribute('normal');
    const position = chunk.geometry.getAttribute('position');
    const uv = chunk.geometry.getAttribute('uv');
    const entity = chunk.geometry.getAttribute('entityIndex');
    const indices = chunk.geometry.getIndex()!;
    for (const group of chunk.geometry.groups) {
      for (let i = group.start; i < group.start + group.count; i += 1) {
        const index = indices.getX(i);
        expect(entity.getX(index)).toBe(0);
        expect(Number.isFinite(uv.getX(index)) && Number.isFinite(uv.getY(index))).toBe(true);
        if (group.materialIndex === 5) {
          expect(normal.getZ(index)).toBe(1);
          expect(position.getZ(index)).toBe(3000);
        }
      }
    }
  });

  it('unions overlapping apertures and clips tall windows at the wall top', () => {
    const { through } = openingWall([
      { ...windowOpening, position: 3000, height: 4000 },
      { ...windowOpening, id: 'overlap', position: 3800 },
    ]);
    expect(through(3400, 1500)).toHaveLength(0);
    expect(through(3000, 2900)).toHaveLength(0);
    expect(through(3800, 2500).length).toBeGreaterThan(0);
  });

  it('preserves joined room corners and continuous silhouettes with openings in one wall', () => {
    const doc = createEmptyWallGraph();
    addWallChain(doc, [[0, 0], [5000, 0], [5000, 3000], [0, 3000], [0, 0]],
      { ...DEFAULT_WALL_PARAMS, height: 3000, thickness: 200 }, sequentialWallIds('joined'));
    const walls = Object.values(doc.edges).map((edge, index) => {
      const a = doc.nodes[edge.a]!.p;
      const b = doc.nodes[edge.b]!.p;
      return { id: edge.id, startPoint: { x: a[0], y: a[1] }, endPoint: { x: b[0], y: b[1] },
        thickness: edge.thickness, properties3D: { height: edge.height, baseElevation: edge.baseOffset },
        graph: { a: edge.a, b: edge.b, justification: edge.justification },
        openings: index === 0 ? [{ ...windowOpening, position: 2500, width: 1000 }]
          : index === 1 ? [{ ...doorOpening, position: 1500 }] : [] } as Wall;
    });
    const chunk = buildWallChunkGeometry(solveWallGraphDoc(doc), 0, { walls });
    const mesh = new THREE.Mesh(chunk.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    mesh.updateMatrixWorld();
    for (const [x, y] of [[50, 50], [4950, 50], [4950, 2950], [50, 2950]]) {
      const hit = new THREE.Raycaster(new THREE.Vector3(x, y, 4000), new THREE.Vector3(0, 0, -1)).intersectObject(mesh)[0];
      expect(hit?.point.z).toBe(3000);
    }
    const edges = chunk.edgesGeometry.getAttribute('position');
    expect(new THREE.Raycaster(new THREE.Vector3(2500, -1000, 1500), new THREE.Vector3(0, 1, 0), 0, 2000).intersectObject(mesh)).toHaveLength(0);
    expect(new THREE.Raycaster(new THREE.Vector3(6000, 1500, 500), new THREE.Vector3(-1, 0, 0), 0, 2000).intersectObject(mesh)).toHaveLength(0);
    expect(edges.count).toBe(48 * 2);
    for (let i = 0; i < edges.count; i += 2) {
      const delta = [edges.getX(i + 1) - edges.getX(i), edges.getY(i + 1) - edges.getY(i), edges.getZ(i + 1) - edges.getZ(i)];
      expect(delta.filter((value) => Math.abs(value) > 0.001)).toHaveLength(1);
      if (edges.getZ(i) === edges.getZ(i + 1) && [900, 2100].includes(edges.getZ(i))
        && Math.abs(edges.getY(i)) <= 100 && Math.abs(edges.getY(i + 1)) <= 100) {
        expect(Math.min(edges.getX(i), edges.getX(i + 1))).toBeGreaterThanOrEqual(2000);
        expect(Math.max(edges.getX(i), edges.getX(i + 1))).toBeLessThanOrEqual(3000);
      }
    }
  });

  it('cuts a hosted door through its share of a T-junction core and preserves the adjoining walls', () => {
    const nodes: SolverNode[] = [
      { id: 'a', p: [-3000, 0] }, { id: 'junction', p: [0, 0] },
      { id: 'b', p: [3000, 0] }, { id: 'c', p: [0, 3000] },
    ];
    const edges = [['left', 'a', 'junction'], ['right', 'junction', 'b'], ['stem', 'junction', 'c']].map(([id, a, b]) => ({
      id: id!, a: a!, b: b!, thickness: 200, height: 3000, baseOffset: 0, justification: 'center' as const,
    }));
    const solve = solveWalls({ nodes, edges });
    expect(solve.wedges).toHaveLength(1);
    const walls = edges.map((edge) => {
      const a = nodes.find((node) => node.id === edge.a)!.p;
      const b = nodes.find((node) => node.id === edge.b)!.p;
      return { id: edge.id, startPoint: { x: a[0], y: a[1] }, endPoint: { x: b[0], y: b[1] }, thickness: 200,
        properties3D: { height: 3000, baseElevation: 0 },
        openings: edge.id === 'left' ? [{ ...doorOpening, position: 2550 }] : [] } as Wall;
    });
    const chunk = buildWallChunkGeometry(solve, 0, { walls });
    const mesh = new THREE.Mesh(chunk.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    mesh.updateMatrixWorld();
    const facade = (x: number, z: number) => new THREE.Raycaster(new THREE.Vector3(x, -200, z), new THREE.Vector3(0, 1, 0), 0, 250).intersectObject(mesh);
    expect(facade(-50, 1500)).toHaveLength(0);
    expect(facade(50, 1500).length).toBeGreaterThan(0);
    expect(facade(-50, 2300).length).toBeGreaterThan(0);
    expect(facade(-1200, 1500).length).toBeGreaterThan(0);
    const jamb = new THREE.Raycaster(new THREE.Vector3(-50, -50, 1500), new THREE.Vector3(1, 0, 0)).intersectObject(mesh)[0];
    expect(jamb?.point.x).toBeCloseTo(0);
    const wire = chunk.edgesGeometry.getAttribute('position');
    for (let i = 0; i < wire.count; i += 2) {
      // The solver's original shared-core boundary must not become a seam.
      expect(wire.getX(i) === -100 && wire.getX(i + 1) === -100
        && wire.getY(i) === -100 && wire.getY(i + 1) === -100).toBe(false);
    }
  });

  it('rebuilds apertures from changed dimensions and positions without retaining the old cutout', () => {
    const before = openingWall([windowOpening]);
    const after = openingWall([{ ...windowOpening, position: 1800, width: 800, sillHeight: 1500, height: 600 }]);
    expect(before.through(3500, 1500)).toHaveLength(0);
    expect(after.through(3500, 1500).length).toBeGreaterThan(0);
    expect(before.through(1800, 1800).length).toBeGreaterThan(0);
    expect(after.through(1800, 1800)).toHaveLength(0);
    expect(after.through(1800, 1200).length).toBeGreaterThan(0);
    expect(after.through(2300, 1800).length).toBeGreaterThan(0);
  });
});

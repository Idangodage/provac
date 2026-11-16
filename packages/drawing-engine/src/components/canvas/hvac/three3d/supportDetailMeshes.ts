/**
 * A packaged unit's support drawn as built (packaged/supportDetails.ts): each primitive made as its geometry, then
 * merged into one mesh per material, so a unit with dozens of studs, nuts and springs costs a handful of draws.
 *
 * Materials as the site sees them: cast concrete (rough, warm grey), non-shrink grout, the roofing membrane, galvanised
 * sheet and hot-dip galvanised steel (a soft sheen), zinc-plated fixings, black neoprene, powder-coated springs and
 * housings, aluminium rails. They are shared and cached (never disposed); each mesh's geometry is its own.
 *
 * Local frame z up (the unit's group, buildHvacElementMesh.ts).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import type { SupportDetailMaterial, SupportPrimitive } from '../packaged/supportDetails';

const LOOKS: Readonly<Record<SupportDetailMaterial, { color: string; roughness: number; metalness: number }>> = {
  concrete: { color: '#bfbab1', roughness: 0.95, metalness: 0 },
  grout: { color: '#a19c94', roughness: 1, metalness: 0 },
  membrane: { color: '#33353a', roughness: 0.82, metalness: 0 },
  sheet: { color: '#c2c8ce', roughness: 0.4, metalness: 0.45 },
  galvanised: { color: '#aeb6bf', roughness: 0.42, metalness: 0.55 },
  zinc: { color: '#d3d7db', roughness: 0.3, metalness: 0.75 },
  neoprene: { color: '#1c1d20', roughness: 0.92, metalness: 0 },
  spring: { color: '#2d6a8a', roughness: 0.45, metalness: 0.3 },
  powder: { color: '#3d4753', roughness: 0.5, metalness: 0.25 },
  aluminium: { color: '#c9cdd1', roughness: 0.35, metalness: 0.6 },
  // A split unit's own (split/splitUnitDetails.ts): the makers' light warm-grey paint, its darker base rails, the
  // aluminium fins behind the louvres, black guards, copper, black elastomeric insulation, the openings, filter media.
  casing: { color: '#d6d4cc', roughness: 0.55, metalness: 0.12 },
  'casing-trim': { color: '#868b90', roughness: 0.5, metalness: 0.35 },
  coil: { color: '#8f989e', roughness: 0.62, metalness: 0.45 },
  grille: { color: '#1f2226', roughness: 0.6, metalness: 0.3 },
  copper: { color: '#b8733a', roughness: 0.32, metalness: 0.85 },
  insulation: { color: '#151619', roughness: 0.95, metalness: 0 },
  'supply-mouth': { color: '#1e3a5f', roughness: 0.9, metalness: 0 },
  'return-mouth': { color: '#3a3b40', roughness: 0.9, metalness: 0 },
  filter: { color: '#d7d1c0', roughness: 1, metalness: 0 },
};

const MATERIALS = new Map<SupportDetailMaterial, THREE.MeshStandardMaterial>();

function materialOf(kind: SupportDetailMaterial): THREE.MeshStandardMaterial {
  let material = MATERIALS.get(kind);
  if (!material) {
    const look = LOOKS[kind];
    material = new THREE.MeshStandardMaterial({ color: look.color, roughness: look.roughness, metalness: look.metalness });
    MATERIALS.set(kind, material);
  }
  return material;
}

/** A helix standing on the origin: `turns` turns of radius `radius` up to `height`. */
class Helix extends THREE.Curve<THREE.Vector3> {
  constructor(private readonly radius: number, private readonly height: number, private readonly turns: number) {
    super();
  }

  override getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    const angle = 2 * Math.PI * this.turns * t;
    return target.set(this.radius * Math.cos(angle), this.radius * Math.sin(angle), this.height * t);
  }
}

/** A box whose top edges are chamfered by `c` (cast concrete): its 8 side faces, the top and the bottom. */
function chamferedBox(size: { x: number; y: number; z: number }, c: number): THREE.BufferGeometry {
  const x = size.x / 2;
  const y = size.y / 2;
  const z0 = -size.z / 2;
  const z1 = size.z / 2 - c;
  const z2 = size.z / 2;
  // Rings, counter-clockwise from (-x,-y): bottom, under the chamfer, the inset top.
  const ring = (rx: number, ry: number, z: number) => [new THREE.Vector3(-rx, -ry, z), new THREE.Vector3(rx, -ry, z), new THREE.Vector3(rx, ry, z), new THREE.Vector3(-rx, ry, z)];
  const bottom = ring(x, y, z0);
  const middle = ring(x, y, z1);
  const top = ring(x - c, y - c, z2);
  const triangles: THREE.Vector3[] = [];
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c2: THREE.Vector3, d: THREE.Vector3) => triangles.push(a, b, c2, a, c2, d);
  for (let i = 0; i < 4; i += 1) {
    const j = (i + 1) % 4;
    quad(bottom[i]!, bottom[j]!, middle[j]!, middle[i]!);
    quad(middle[i]!, middle[j]!, top[j]!, top[i]!);
  }
  quad(top[0]!, top[1]!, top[2]!, top[3]!);
  quad(bottom[3]!, bottom[2]!, bottom[1]!, bottom[0]!);
  const geometry = new THREE.BufferGeometry().setFromPoints(triangles);
  geometry.computeVertexNormals();
  return geometry;
}

/** A parallel flange channel's profile across it (u) and up (v), centred, its flanges toward +u (or -u). */
function channelShape(depth: number, flange: number, web: number, flangeThickness: number, opensTo: 1 | -1): THREE.Shape {
  const u = (value: number) => opensTo * (value - flange / 2);
  const v = (value: number) => value - depth / 2;
  const points: Array<[number, number]> = [
    [0, 0], [flange, 0], [flange, flangeThickness], [web, flangeThickness], [web, depth - flangeThickness], [flange, depth - flangeThickness], [flange, depth], [0, depth],
  ];
  return new THREE.Shape(points.map(([a, b]) => new THREE.Vector2(u(a), v(b))));
}

/** A geometry made upright (along z) turned to lie along `axis`. */
function alongAxis(geometry: THREE.BufferGeometry, axis: 'x' | 'y' | 'z' | undefined): THREE.BufferGeometry {
  if (axis === 'x') return geometry.rotateY(Math.PI / 2);
  if (axis === 'y') return geometry.rotateX(-Math.PI / 2);
  return geometry;
}

const DEG = Math.PI / 180;

function geometryOf(primitive: SupportPrimitive): THREE.BufferGeometry {
  switch (primitive.shape) {
    case 'box': {
      const { x, y, z } = primitive.size;
      const geometry = new THREE.BoxGeometry(x, y, z);
      if (primitive.turnDeg?.x) geometry.rotateX(primitive.turnDeg.x * DEG);
      if (primitive.turnDeg?.z) geometry.rotateZ(primitive.turnDeg.z * DEG);
      return geometry.translate(primitive.centre.x, primitive.centre.y, primitive.centre.z);
    }
    case 'ring':
      return alongAxis(new THREE.TorusGeometry(primitive.radiusMm, primitive.tubeMm, 6, Math.max(24, Math.min(72, Math.round(primitive.radiusMm / 8)))), primitive.axis)
        .translate(primitive.centre.x, primitive.centre.y, primitive.centre.z);
    case 'chamfered-box':
      return chamferedBox(primitive.size, primitive.chamferMm).translate(primitive.centre.x, primitive.centre.y, primitive.centre.z);
    case 'cylinder':
      return alongAxis(new THREE.CylinderGeometry(primitive.radiusTopMm ?? primitive.radiusMm, primitive.radiusMm, primitive.heightMm, primitive.sides).rotateX(Math.PI / 2), primitive.axis)
        .translate(primitive.centre.x, primitive.centre.y, primitive.centre.z);
    case 'coil': {
      const helix = new Helix(primitive.coilRadiusMm, primitive.heightMm, primitive.turns);
      return new THREE.TubeGeometry(helix, Math.max(24, Math.round(primitive.turns * 24)), primitive.wireRadiusMm, 6, false)
        .translate(primitive.base.x, primitive.base.y, primitive.base.z);
    }
    case 'channel': {
      const shape = channelShape(primitive.depthMm, primitive.flangeMm, primitive.webMm, primitive.flangeThicknessMm, primitive.opensTo);
      // Extruded along its own z, centred, then turned so its length runs along x or y and its profile stands up.
      const geometry = new THREE.ExtrudeGeometry(shape, { depth: primitive.lengthMm, bevelEnabled: false, steps: 1 }).translate(0, 0, -primitive.lengthMm / 2);
      geometry.rotateX(Math.PI / 2);
      if (primitive.alongX) geometry.rotateZ(Math.PI / 2);
      return geometry.translate(primitive.centre.x, primitive.centre.y, primitive.centre.z);
    }
    case 'hollow-square': {
      const half = primitive.sizeMm / 2;
      const inner = half - primitive.wallMm;
      const shape = new THREE.Shape([new THREE.Vector2(-half, -half), new THREE.Vector2(half, -half), new THREE.Vector2(half, half), new THREE.Vector2(-half, half)]);
      shape.holes.push(new THREE.Path([new THREE.Vector2(-inner, -inner), new THREE.Vector2(-inner, inner), new THREE.Vector2(inner, inner), new THREE.Vector2(inner, -inner)]));
      return new THREE.ExtrudeGeometry(shape, { depth: primitive.heightMm, bevelEnabled: false, steps: 1 })
        .translate(primitive.centre.x, primitive.centre.y, primitive.centre.z - primitive.heightMm / 2);
    }
  }
}

/**
 * One mesh per material: the primitives' geometries merged (positions and normals only; nothing here is textured),
 * named `<name>-<material>`.
 */
export function buildSupportDetailMeshes(primitives: readonly SupportPrimitive[], name = 'packaged-support'): THREE.Mesh[] {
  const buckets = new Map<SupportDetailMaterial, THREE.BufferGeometry[]>();
  for (const primitive of primitives) {
    const made = geometryOf(primitive);
    const flat = made.index ? made.toNonIndexed() : made;
    if (flat !== made) made.dispose();
    for (const name of Object.keys(flat.attributes)) if (name !== 'position' && name !== 'normal') flat.deleteAttribute(name);
    if (!flat.getAttribute('normal')) flat.computeVertexNormals();
    const bucket = buckets.get(primitive.material);
    if (bucket) bucket.push(flat);
    else buckets.set(primitive.material, [flat]);
  }
  const meshes: THREE.Mesh[] = [];
  for (const [kind, parts] of buckets) {
    const merged = parts.length === 1 ? parts[0]! : mergeGeometries(parts, false);
    if (parts.length > 1) parts.forEach((part) => part.dispose());
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, materialOf(kind));
    mesh.name = `${name}-${kind}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.renderOrder = 18;
    meshes.push(mesh);
  }
  return meshes;
}

/**
 * The building's top in 3D: concrete slabs and their beams; roofs with their
 * covering, underside, fascia, ridge caps and gable-end walls; ceilings with
 * their tile grid, strips or board joints, the openings the cassettes and air
 * terminals sit in, and access panels. Built in model millimetres (plan x, y;
 * z up) under the hybrid view's model basis, like the walls.
 *
 * Roofs and slabs are solid by default; see-through keeps the services in the
 * void in view, wire draws only their lines (the X-ray and Wire view styles).
 * Every roof and slab mesh carries both its solid and its see-through
 * material, so a change of look (the Roof button, the view style, a service
 * being dragged under it) switches at once, with nothing rebuilt. A ceiling is
 * solid (the services lie on it, as in a real void).
 */
import * as THREE from 'three';

import { BUILDING_DEFAULTS, roofCovering, SLAB_COLORS } from '../../../building/buildingCatalog';
import type { ResolvedBuilding, ResolvedCeiling, ResolvedRoof, ResolvedSlab } from '../../../building/buildingModel';
import { accessPanels, ceilingLines, ceilingOpenings, type ControlSide } from '../../../building/ceilingLayout';
import { intersectPolygons, unionPolygons, type Polygon } from '../../../building/polygon2d';
import { planeZ, type RoofFace } from '../../../building/roofGeometry';
import type { HvacElement, Point2D } from '../../../types';

import { coveringTexture } from './buildingTextures';

export type RoofLook = 'see-through' | 'solid' | 'wire';

export interface BuildingSceneOptions {
  /** Roofs and slabs. */
  showRoof: boolean;
  roofLook: RoofLook;
  showCeiling: boolean;
  hvacElements: readonly HvacElement[];
  selectedIds: ReadonlySet<string>;
  controlSide?: ControlSide;
}

/** A ceiling's plate as drawn (its real system depth is in the section, not in the picture). */
const CEILING_PLATE_MM = 15;
const SEE_THROUGH_OPACITY = 0.22;
const SELECTED_COLOR = 0x0284c7;
const GABLE_WALL_COLOR = '#a0705f';
const UNDERSIDE_COLORS: Record<string, string> = { 'timber-rafters': '#8a6a4a', trusses: '#8a6a4a', 'steel-purlins': '#8d9399' };

const materials = new Map<string, THREE.Material>();

function standard(key: string, make: () => THREE.MeshStandardMaterialParameters): THREE.Material {
  let material = materials.get(key);
  if (!material) {
    material = new THREE.MeshStandardMaterial(make());
    material.name = `building-${key}`;
    materials.set(key, material);
  }
  return material;
}

/** Unlit, exact colour: a ceiling reads white from every side (the model basis mirrors, lighting would grey it). */
function flat(key: string, color: THREE.ColorRepresentation): THREE.Material {
  let material = materials.get(key);
  if (!material) {
    material = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, toneMapped: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    material.name = `building-${key}`;
    materials.set(key, material);
  }
  return material;
}

function lineMaterial(color: THREE.ColorRepresentation, opacity = 1): THREE.LineBasicMaterial {
  const key = `line|${String(color)}|${opacity}`;
  let material = materials.get(key);
  if (!material) {
    material = new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity >= 1 });
    materials.set(key, material);
  }
  return material as THREE.LineBasicMaterial;
}

const look = (seeThrough: boolean, opacity = SEE_THROUGH_OPACITY) => (seeThrough
  ? { transparent: true, opacity, depthWrite: false }
  : { transparent: false, opacity: 1, depthWrite: true });

interface LookMaterials {
  solid: THREE.Material;
  'see-through': THREE.Material;
}

/** A material in both looks (cached), the see-through one at `opacity`. */
function lookMaterials(key: string, opacity: number, make: () => THREE.MeshStandardMaterialParameters): LookMaterials {
  return {
    solid: standard(`${key}|solid`, () => ({ ...make(), ...look(false) })),
    'see-through': standard(`${key}|see-through`, () => ({ ...make(), ...look(true, opacity) })),
  };
}

/** A roof or slab mesh that can switch looks (its materials kept on it). */
function lookMesh(geometry: THREE.BufferGeometry, materials: LookMaterials, lookNow: RoofLook, name: string): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, lookNow === 'see-through' ? materials['see-through'] : materials.solid);
  mesh.userData.lookMaterials = materials;
  mesh.visible = lookNow !== 'wire';
  mesh.name = name;
  return mesh;
}

/**
 * Switches a built roof/slab group to a look: solid or see-through materials, or (wire) only its lines. A roof's own
 * lines show when it is see-through, wire or selected.
 */
export function applyBuildingLook(root: THREE.Object3D, lookNow: RoofLook): void {
  root.traverse((node) => {
    const materials = node.userData.lookMaterials as LookMaterials | undefined;
    if (materials && node instanceof THREE.Mesh) {
      node.visible = lookNow !== 'wire';
      const next = lookNow === 'see-through' ? materials['see-through'] : materials.solid;
      if (node.material !== next) node.material = next;
    } else if (node.userData.lookLines) {
      node.visible = lookNow !== 'solid' || Boolean(node.userData.selected);
    }
  });
}

/** Positions, UVs and triangles collected for one mesh. */
class MeshBuilder {
  positions: number[] = [];
  uvs: number[] = [];
  indices: number[] = [];

  /** A planar polygon with holes, its points lifted by `z` and mapped by `uv`. */
  polygon(polygon: Polygon, z: (point: Point2D) => number, uv: (point: Point2D) => [number, number]): void {
    const outer = (polygon[0] ?? []).map((point) => new THREE.Vector2(point.x, point.y));
    const holes = polygon.slice(1).map((ring) => ring.map((point) => new THREE.Vector2(point.x, point.y)));
    if (outer.length < 3) return;
    const triangles = THREE.ShapeUtils.triangulateShape(outer, holes);
    const base = this.positions.length / 3;
    for (const v of [...outer, ...holes.flat()]) {
      const point = { x: v.x, y: v.y };
      this.positions.push(v.x, v.y, z(point));
      const [u, w] = uv(point);
      this.uvs.push(u, w);
    }
    for (const [a, b, c] of triangles) this.indices.push(base + a!, base + b!, base + c!);
  }

  /** A quad a→b at its two heights, from z0 to z1 at each end. */
  wall(a: Point2D, b: Point2D, a0: number, a1: number, b0: number, b1: number): void {
    const base = this.positions.length / 3;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    this.positions.push(a.x, a.y, a0, b.x, b.y, b0, b.x, b.y, b1, a.x, a.y, a1);
    this.uvs.push(0, a0, length, b0, length, b1, 0, a1);
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  build(): THREE.BufferGeometry | null {
    if (!this.indices.length) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setIndex(this.indices);
    geometry.computeVertexNormals();
    return geometry;
  }
}

function shapeOf(polygon: Polygon): THREE.Shape | null {
  const outer = polygon[0];
  if (!outer || outer.length < 3) return null;
  const shape = new THREE.Shape(outer.map((point) => new THREE.Vector2(point.x, point.y)));
  for (const hole of polygon.slice(1)) if (hole.length >= 3) shape.holes.push(new THREE.Path(hole.map((point) => new THREE.Vector2(point.x, point.y))));
  return shape;
}

function tag(object: THREE.Object3D, partId: string): THREE.Object3D {
  object.userData.buildingPartId = partId;
  object.traverse((child) => { child.userData.buildingPartId = partId; });
  return object;
}

function outlineOf(polygons: readonly Polygon[], z: number, color: THREE.ColorRepresentation): THREE.LineSegments | null {
  const points: number[] = [];
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (let i = 0; i < ring.length; i += 1) {
        const a = ring[i]!;
        const b = ring[(i + 1) % ring.length]!;
        points.push(a.x, a.y, z, b.x, b.y, z);
      }
    }
  }
  if (!points.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  return new THREE.LineSegments(geometry, lineMaterial(color));
}

function slabGroup(slab: ResolvedSlab, lookNow: RoofLook, selected: boolean): THREE.Group {
  const group = new THREE.Group();
  group.name = `building-slab-${slab.part.id}`;
  const face = lookMaterials('slab', 0.4, () => ({ color: SLAB_COLORS.face, roughness: 0.92, metalness: 0, side: THREE.DoubleSide }));
  for (const polygon of slab.polygons) {
    const shape = shapeOf(polygon);
    if (!shape) continue;
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: slab.part.thicknessMm, bevelEnabled: false });
    const mesh = lookMesh(geometry, face, lookNow, 'building-slab-body');
    mesh.position.z = slab.soffitMm;
    group.add(mesh);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 25), lineMaterial(selected ? SELECTED_COLOR : '#6b6a64'));
    edges.position.z = slab.soffitMm;
    group.add(edges);
  }
  const beam = lookMaterials('beam', 0.5, () => ({ color: SLAB_COLORS.beam, roughness: 0.9, side: THREE.DoubleSide }));
  for (const entry of slab.beams) {
    const length = Math.hypot(entry.b.x - entry.a.x, entry.b.y - entry.a.y);
    const height = entry.topMm - entry.bottomMm;
    if (length < 1 || height < 1) continue;
    const mesh = lookMesh(new THREE.BoxGeometry(length, entry.widthMm, height), beam, lookNow, 'building-beam');
    mesh.position.set((entry.a.x + entry.b.x) / 2, (entry.a.y + entry.b.y) / 2, entry.bottomMm + height / 2);
    mesh.rotation.z = Math.atan2(entry.b.y - entry.a.y, entry.b.x - entry.a.x);
    group.add(mesh);
  }
  return tag(group, slab.part.id) as THREE.Group;
}

/** u across the slope, v up it (true length), in mm. */
function slopeUv(face: RoofFace): (point: Point2D) => [number, number] {
  const d = face.downhill;
  if (!d) return (point) => [point.x, point.y];
  const t = Math.hypot(face.plane.a, face.plane.b);
  const stretch = Math.sqrt(1 + t * t);
  const along = { x: -d.y, y: d.x };
  return (point) => [point.x * along.x + point.y * along.y, -(point.x * d.x + point.y * d.y) * stretch];
}

function roofGroup(roof: ResolvedRoof, lookNow: RoofLook, selected: boolean): THREE.Group {
  const group = new THREE.Group();
  group.name = `building-roof-${roof.part.id}`;
  const { geometry } = roof;
  const depth = geometry.verticalDepthMm;
  const info = roofCovering(roof.part.covering);
  const top = new MeshBuilder();
  const under = new MeshBuilder();
  for (const face of geometry.faces) {
    top.polygon(face.polygon, (point) => planeZ(face.plane, point) + depth, slopeUv(face));
    under.polygon(face.polygon, (point) => planeZ(face.plane, point), slopeUv(face));
  }
  const fascia = new MeshBuilder();
  for (const line of geometry.lines) {
    if (line.kind !== 'eave' && line.kind !== 'verge') continue;
    const face = geometry.faces[line.faces[0] ?? -1];
    if (!face) continue;
    const za = planeZ(face.plane, line.a);
    const zb = planeZ(face.plane, line.b);
    fascia.wall(line.a, line.b, za, za + depth, zb, zb + depth);
  }
  const map = coveringTexture(roof.part.covering);
  const covering = lookMaterials(`roof|${roof.part.covering}|${map ? 'map' : 'plain'}`, SEE_THROUGH_OPACITY, () => ({
    color: map ? '#ffffff' : info.color, map, roughness: roof.part.covering === 'metal-sheet' ? 0.45 : 0.85,
    metalness: roof.part.covering === 'metal-sheet' ? 0.35 : 0, side: THREE.DoubleSide,
  }));
  const underside = lookMaterials(`roof-under|${roof.part.structure}`, SEE_THROUGH_OPACITY * 0.5, () => ({
    color: UNDERSIDE_COLORS[roof.part.structure] ?? '#8d9399', roughness: 0.9, side: THREE.DoubleSide,
  }));
  const edge = lookMaterials(`roof-edge|${roof.part.covering}`, 0.55, () => ({ color: info.edgeColor, roughness: 0.8, side: THREE.DoubleSide }));
  const parts: Array<[MeshBuilder, LookMaterials, string]> = [[top, covering, 'building-roof-covering'], [under, underside, 'building-roof-underside'], [fascia, edge, 'building-roof-fascia']];
  for (const [builder, materials, name] of parts) {
    const built = builder.build();
    if (built) group.add(lookMesh(built, materials, lookNow, name));
  }
  // Ridge and hip caps along the top.
  const cap = edge;
  for (const line of geometry.lines) {
    if (line.kind !== 'ridge' && line.kind !== 'hip') continue;
    const face = geometry.faces[line.faces[0] ?? -1];
    if (!face) continue;
    const a = new THREE.Vector3(line.a.x, line.a.y, planeZ(face.plane, line.a) + depth);
    const b = new THREE.Vector3(line.b.x, line.b.y, planeZ(face.plane, line.b) + depth);
    const length = a.distanceTo(b);
    if (length < 50) continue;
    const radius = roof.part.covering === 'metal-sheet' || roof.part.covering === 'fibre-cement-sheet' ? 70 : 110;
    const mesh = lookMesh(new THREE.CylinderGeometry(radius, radius, length, 10, 1, false, 0, Math.PI), cap, lookNow, 'building-roof-cap');
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    // Open side down, so the half-round sits on the ridge.
    mesh.rotateY(-Math.PI / 2);
    mesh.position.copy(a.clone().add(b).multiplyScalar(0.5));
    group.add(mesh);
  }
  // The roof's lines on its top (eaves, verges, ridges, hips, valleys): shown when the roof is see-through, wire or
  // selected (applyBuildingLook).
  {
    const points: number[] = [];
    for (const line of geometry.lines) {
      const face = geometry.faces[line.faces[0] ?? -1];
      if (!face) continue;
      points.push(line.a.x, line.a.y, planeZ(face.plane, line.a) + depth + 2, line.b.x, line.b.y, planeZ(face.plane, line.b) + depth + 2);
    }
    if (points.length) {
      const lines = new THREE.BufferGeometry();
      lines.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
      const drawn = new THREE.LineSegments(lines, lineMaterial(selected ? SELECTED_COLOR : info.edgeColor, selected ? 1 : 0.85));
      drawn.name = 'building-roof-lines';
      drawn.userData.lookLines = true;
      drawn.userData.selected = selected;
      drawn.visible = lookNow !== 'solid' || selected;
      group.add(drawn);
    }
  }
  // Gable-end walls from the wall plate up to the underside.
  const gable = lookMaterials('gable', 0.55, () => ({ color: GABLE_WALL_COLOR, roughness: 0.9, side: THREE.DoubleSide }));
  for (const wall of geometry.gableWalls) {
    const dx = wall.b.x - wall.a.x;
    const dy = wall.b.y - wall.a.y;
    const length = Math.hypot(dx, dy);
    if (length < 10) continue;
    const shape = new THREE.Shape();
    shape.moveTo(0, roof.part.wallPlateMm);
    for (const entry of wall.profile) shape.lineTo(entry.t * length, Math.max(roof.part.wallPlateMm, entry.z));
    shape.lineTo(length, roof.part.wallPlateMm);
    shape.closePath();
    const thickness = BUILDING_DEFAULTS.gableWallMm;
    const prism = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
    // Local x along the edge, y up, z out of the building; the prism runs from the outline inwards.
    const xAxis = new THREE.Vector3(dx / length, dy / length, 0);
    const yAxis = new THREE.Vector3(0, 0, 1);
    const zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis);
    const basis = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
    const inwardSign = zAxis.x * wall.inward.x + zAxis.y * wall.inward.y > 0 ? 0 : -thickness;
    prism.translate(0, 0, inwardSign);
    prism.applyMatrix4(basis);
    prism.translate(wall.a.x, wall.a.y, 0);
    group.add(lookMesh(prism, gable, lookNow, 'building-gable-wall'));
  }
  const outline = outlineOf(geometry.eaveOutlines, roof.part.wallPlateMm - roof.part.overhangMm * Math.tan((roof.part.pitchDeg * Math.PI) / 180), selected ? SELECTED_COLOR : info.edgeColor);
  if (outline && selected) group.add(outline);
  return tag(group, roof.part.id) as THREE.Group;
}

function ceilingGroup(ceiling: ResolvedCeiling, options: BuildingSceneOptions, selected: boolean): THREE.Group {
  const group = new THREE.Group();
  group.name = `building-ceiling-${ceiling.part.id}`;
  if (ceiling.part.system === 'open') return group;
  const face = ceiling.faceMm;
  const plate = flat(`ceiling|${ceiling.part.system}`, ceiling.system.color);
  const grid: number[] = [];
  const panels: number[] = [];
  const panelPlates: Polygon[] = [];
  for (const zone of ceiling.zones) {
    const openings = ceilingOpenings(zone, options.hvacElements);
    const holes = openings.length ? intersectPolygons(unionPolygons(openings.map((opening) => [opening.ring])), [zone]) : [];
    const pierced: Polygon = [zone[0]!, ...zone.slice(1), ...holes.map((hole) => [...hole[0]!].reverse())];
    const shape = shapeOf(pierced);
    if (shape) {
      const geometry = new THREE.ExtrudeGeometry(shape, { depth: CEILING_PLATE_MM, bevelEnabled: false });
      const mesh = new THREE.Mesh(geometry, plate);
      mesh.position.z = face;
      mesh.name = 'building-ceiling-plate';
      group.add(mesh);
    }
    for (const line of ceilingLines(ceiling, zone, 500)) {
      grid.push(line.a.x, line.a.y, face - 0.6, line.b.x, line.b.y, face - 0.6);
      grid.push(line.a.x, line.a.y, face + CEILING_PLATE_MM + 0.6, line.b.x, line.b.y, face + CEILING_PLATE_MM + 0.6);
    }
    for (const panel of accessPanels(ceiling, zone, options.hvacElements, options.controlSide)) {
      panelPlates.push([panel.ring]);
      for (const z of [face - 0.8, face + CEILING_PLATE_MM + 0.8]) {
        for (let i = 0; i < panel.ring.length; i += 1) {
          const a = panel.ring[i]!;
          const b = panel.ring[(i + 1) % panel.ring.length]!;
          panels.push(a.x, a.y, z, b.x, b.y, z);
        }
      }
    }
  }
  if (grid.length) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(grid, 3));
    const opacity = ceiling.part.system === 'board' ? 0.4 : ceiling.part.system === 'strip' ? 0.55 : 0.9;
    const lines = new THREE.LineSegments(geometry, lineMaterial(ceiling.system.lineColor, opacity));
    lines.name = 'building-ceiling-grid';
    group.add(lines);
  }
  if (panelPlates.length) {
    const builder = new MeshBuilder();
    for (const polygon of panelPlates) builder.polygon(polygon, () => face + CEILING_PLATE_MM + 0.4, (point) => [point.x, point.y]);
    const built = builder.build();
    if (built) {
      const mesh = new THREE.Mesh(built, flat('access-panel', '#dbe2ea'));
      mesh.name = 'building-access-panels';
      group.add(mesh);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(panels, 3));
    const lines = new THREE.LineSegments(geometry, lineMaterial('#475569'));
    lines.name = 'building-access-panel-frames';
    group.add(lines);
  }
  if (selected) {
    const outline = outlineOf(ceiling.zones, face + CEILING_PLATE_MM + 1.2, SELECTED_COLOR);
    if (outline) group.add(outline);
  }
  return tag(group, ceiling.part.id) as THREE.Group;
}

/** Slabs and roofs as one group (they do not follow the HVAC, so units moving do not rebuild them). */
export function buildBuildingCover(building: ResolvedBuilding, options: BuildingSceneOptions): THREE.Group {
  const root = new THREE.Group();
  root.name = 'building-cover';
  if (building.empty || !options.showRoof) return root;
  for (const slab of building.slabs) root.add(slabGroup(slab, options.roofLook, options.selectedIds.has(slab.part.id)));
  for (const roof of building.roofs) root.add(roofGroup(roof, options.roofLook, options.selectedIds.has(roof.part.id)));
  return root;
}

/** The ceilings as one group (they open for the cassettes and terminals and give units their access panels). */
export function buildBuildingCeilings(building: ResolvedBuilding, options: BuildingSceneOptions): THREE.Group {
  const root = new THREE.Group();
  root.name = 'building-ceilings';
  if (building.empty || !options.showCeiling) return root;
  for (const ceiling of building.ceilings) root.add(ceilingGroup(ceiling, options, options.selectedIds.has(ceiling.part.id)));
  return root;
}

/** The building's top as one group (empty when there is nothing to show). */
export function buildBuildingScene(building: ResolvedBuilding, options: BuildingSceneOptions): THREE.Group {
  const root = new THREE.Group();
  root.name = 'building-parts';
  root.add(buildBuildingCover(building, options), buildBuildingCeilings(building, options));
  return root;
}

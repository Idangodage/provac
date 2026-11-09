/** Door/window assemblies in model coordinates: X along the wall, Y through it, Z up. */
import * as THREE from 'three';

import type { ArchitecturalObjectDefinition, DoorType, WindowType } from '../../../data/architectural-object-library';
import type { Opening, Wall } from '../../../types';
import { halfWidths } from '../../../wallcore/wallSolver';
import { markObjectMaterialsOwned } from '../threeResourceLifecycle';

export type OpeningRenderOptions = {
  swingDirection?: 'left' | 'right';
  openSide?: 'positive' | 'negative';
  doorType?: DoorType;
  windowType?: WindowType;
  material?: ArchitecturalObjectDefinition['material'];
  hardware?: ArchitecturalObjectDefinition['hardware'];
  frameMaterial?: ArchitecturalObjectDefinition['frameMaterial'];
};

/** A justified wall's reference line lies on one face, rather than its centre. */
export function openingWorldCenter(wall: Wall, opening: Opening): THREE.Vector3 {
  const dx = wall.endPoint.x - wall.startPoint.x;
  const dy = wall.endPoint.y - wall.startPoint.y;
  const length = Math.hypot(dx, dy) || 1;
  const { hl, hr } = halfWidths({ thickness: wall.thickness, justification: wall.graph?.justification ?? 'center' });
  const offset = (hl - hr) / 2;
  return new THREE.Vector3(
    wall.startPoint.x + (dx * opening.position - dy * offset) / length,
    wall.startPoint.y + (dy * opening.position + dx * offset) / length,
    0,
  );
}

function finitePositive(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) && value! > 0 ? value! : fallback;
}

function openingSize(wall: Wall, opening: Opening): { width: number; height: number; bottom: number } | null {
  const length = Math.hypot(wall.endPoint.x - wall.startPoint.x, wall.endPoint.y - wall.startPoint.y);
  if (!Number.isFinite(opening.position) || !Number.isFinite(length) || length <= 0
    || !Number.isFinite(opening.width) || opening.width <= 0
    || !Number.isFinite(wall.thickness) || wall.thickness <= 0) return null;
  const bottom = opening.type === 'window'
    ? Math.max(0, Number.isFinite(opening.sillHeight) ? opening.sillHeight! : 900)
    : 0;
  const height = Math.min(
    finitePositive(opening.height, opening.type === 'door' ? 2100 : 1200),
    finitePositive(wall.properties3D.height, 2700) - bottom,
  );
  return height > 0 ? { width: opening.width, height, bottom } : null;
}

/** The texture contains its wood colour; a second brown tint would darken it twice. */
function woodTexture(panel: boolean): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = panel ? 256 : 128;
  canvas.height = panel ? 512 : 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const { width, height } = canvas;
  ctx.fillStyle = panel ? '#aa815a' : '#705039';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#4b3020';
  ctx.globalAlpha = 0.15;
  // Vertical, deterministic grain remains stable when the scene rebuilds.
  for (let x = 0; x < width; x += 3) {
    ctx.beginPath();
    ctx.lineWidth = 0.5 + (x % 5) * 0.12;
    ctx.moveTo(x, 0);
    for (let y = 0; y <= height; y += 12) ctx.lineTo(x + Math.sin(y * 0.025 + x) * 1.5, y);
    ctx.stroke();
  }
  if (panel) {
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 3;
    const margin = width * 0.13;
    const panelHeight = (height - 3 * margin) / 2;
    ctx.strokeRect(margin, margin, width - 2 * margin, panelHeight);
    ctx.strokeRect(margin, 2 * margin + panelHeight, width - 2 * margin, panelHeight);
  }
  ctx.globalAlpha = 1;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function woodMaterial(panel: boolean): THREE.MeshStandardMaterial {
  const map = woodTexture(panel);
  return new THREE.MeshStandardMaterial({
    map, color: map ? '#ffffff' : panel ? '#aa815a' : '#705039', roughness: 0.68, metalness: 0,
  });
}

function frameMaterial(material: OpeningRenderOptions['frameMaterial']): THREE.MeshStandardMaterial {
  if (material === 'wood') return woodMaterial(false);
  return new THREE.MeshStandardMaterial({
    color: material === 'steel' ? '#8b969f' : '#e1e6e9',
    roughness: material === 'uPVC' ? 0.48 : 0.32,
    metalness: material === 'uPVC' ? 0 : 0.28,
  });
}

function box(
  parent: THREE.Object3D, name: string, width: number, depth: number, height: number,
  x: number, y: number, z: number, material: THREE.Material | THREE.Material[],
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, depth, height), material);
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function glazing(parent: THREE.Object3D, width: number, height: number, y: number, z: number): void {
  // One surface avoids double blending a glass box. Alpha glass also includes
  // transparent Xray walls; transmission samples an opaque-only scene instead.
  const glass = new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    new THREE.MeshStandardMaterial({
      color: '#a8cede', transparent: true, opacity: 0.32, roughness: 0.18,
      metalness: 0.05, side: THREE.DoubleSide, depthWrite: false,
    }),
  );
  glass.name = 'opening-glass';
  glass.rotation.x = Math.PI / 2;
  glass.position.set(0, y, z);
  parent.add(glass);
}

function addFrame(
  group: THREE.Group, width: number, height: number, depth: number, profile: number,
  bottom: number, material: THREE.Material, closedBottom: boolean,
): void {
  box(group, 'frame-left', profile, depth, height, -width / 2 + profile / 2, 0, bottom + height / 2, material);
  box(group, 'frame-right', profile, depth, height, width / 2 - profile / 2, 0, bottom + height / 2, material);
  box(group, 'frame-top', width - 2 * profile, depth, profile, 0, 0, bottom + height - profile / 2, material);
  if (closedBottom) box(group, 'frame-bottom', width - 2 * profile, depth, profile, 0, 0, bottom + profile / 2, material);
}

function addHardware(
  leaf: THREE.Group, width: number, height: number, thickness: number, hinge: number,
  hardware: NonNullable<OpeningRenderOptions['hardware']>,
): void {
  if (hardware === 'none') return;
  const metal = new THREE.MeshStandardMaterial({ color: '#b9c3ca', metalness: 0.8, roughness: 0.28 });
  const handleX = -hinge * (width / 2 - Math.min(80, width * 0.18));
  const handleZ = height * 0.46;
  const radius = Math.min(6, width * 0.025, height * 0.015);
  for (const side of [-1, 1]) {
    box(leaf, 'door-handle-plate', Math.min(32, width * 0.12), 3, Math.min(100, height * 0.15),
      handleX, side * (thickness / 2 + 1.5), handleZ, metal);
    if (hardware === 'knob') {
      const knob = new THREE.Mesh(new THREE.SphereGeometry(radius * 3, 12, 8), metal);
      knob.name = 'door-knob';
      knob.position.set(handleX, side * (thickness / 2 + radius * 3), handleZ);
      leaf.add(knob);
      continue;
    }
    const projection = Math.min(28, width * 0.06);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, projection, 8), metal);
    neck.name = 'door-handle-neck';
    neck.position.set(handleX, side * (thickness / 2 + projection / 2), handleZ);
    leaf.add(neck);
    const length = Math.min(hardware === 'slider' ? 180 : 85, width * 0.25, height * 0.25);
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 8), metal);
    grip.name = hardware === 'slider' ? 'door-pull' : 'door-lever';
    // Cylinders point along Y. A lever lies horizontally along X, not vertically Z.
    if (hardware === 'slider') grip.rotation.x = Math.PI / 2;
    else grip.rotation.z = Math.PI / 2;
    grip.position.set(handleX + (hardware === 'slider' ? 0 : hinge * length / 2), side * (thickness / 2 + projection), handleZ);
    leaf.add(grip);
  }
}

function doorLeaf(width: number, height: number, thickness: number, hinge: number, options: OpeningRenderOptions): THREE.Group {
  const leaf = new THREE.Group();
  leaf.name = 'door-leaf';
  if (options.material === 'glass') {
    const profile = Math.min(45, width * 0.12, height * 0.1);
    addFrame(leaf, width, height, thickness, profile, 0, frameMaterial(options.frameMaterial), true);
    glazing(leaf, width - profile * 2, height - profile * 2, 0, height / 2);
  } else {
    const wood = options.material !== 'metal' && options.material !== 'composite';
    const edge = new THREE.MeshStandardMaterial({ color: wood ? '#87613f' : '#a7b1ba', roughness: 0.6, metalness: wood ? 0 : 0.28 });
    const face = wood ? woodMaterial(true) : edge;
    // BoxGeometry groups: +X,-X,+Y,-Y,+Z,-Z. The visible leaf faces are ±Y.
    box(leaf, 'door-panel', width, thickness, height, 0, 0, height / 2, [edge, edge, face, face, edge, edge]);
  }
  addHardware(leaf, width, height, thickness, hinge, options.hardware ?? 'lever');
  return leaf;
}

function createDoor3D(wall: Wall, opening: Opening, options: OpeningRenderOptions): THREE.Group {
  const group = new THREE.Group();
  const size = openingSize(wall, opening);
  if (!size) return group;
  const { width, height } = size;
  const profile = Math.min(Math.max(45, wall.thickness * 0.18), 70, width * 0.15, height * 0.1);
  const frame = !options.material || options.material === 'wood' ? woodMaterial(false) : frameMaterial(options.frameMaterial);
  addFrame(group, width, height, wall.thickness, profile, 0, frame, false);
  const thresholdHeight = Math.min(10, height * 0.01);
  box(group, 'door-threshold', width, wall.thickness + 12, thresholdHeight, 0, 0, thresholdHeight / 2,
    new THREE.MeshStandardMaterial({ color: '#7c8286', roughness: 0.6, metalness: 0.2 }));
  const clearance = Math.min(6, width * 0.01, height * 0.005);
  const innerWidth = width - 2 * profile;
  const leafHeight = height - profile - thresholdHeight - 2 * clearance;
  const leafBottom = thresholdHeight + clearance;
  const thickness = Math.min(44, wall.thickness * 0.45, innerWidth * 0.12);
  const hinge = options.swingDirection === 'right' ? 1 : -1;
  const openSide = options.openSide === 'negative' ? -1 : 1;
  const type = options.doorType ?? 'single-swing';
  const angle = THREE.MathUtils.degToRad(15);
  const hingedLeaf = (leafWidth: number, hingeSide: number): void => {
    const pivot = new THREE.Group();
    pivot.name = 'door-hinge';
    // Seat the hinge at the opening face so the leaf clears the deep jamb.
    pivot.position.set(hingeSide * (innerWidth / 2 - clearance), openSide * (wall.thickness / 2 - thickness / 2 - clearance), leafBottom);
    pivot.rotation.z = -hingeSide * openSide * angle;
    const leaf = doorLeaf(leafWidth, leafHeight, thickness, hingeSide, options);
    leaf.position.x = -hingeSide * leafWidth / 2;
    pivot.add(leaf);
    group.add(pivot);
  };
  if (type === 'single-swing') {
    hingedLeaf(innerWidth - 2 * clearance, hinge);
  } else if (type === 'double-swing') {
    const leafWidth = (innerWidth - 3 * clearance) / 2;
    hingedLeaf(leafWidth, -1);
    hingedLeaf(leafWidth, 1);
  } else if (type === 'sliding') {
    const overlap = Math.min(35, innerWidth * 0.08);
    const leafWidth = (innerWidth - 2 * clearance + overlap) / 2;
    const trackDepth = Math.min(thickness * 0.6, wall.thickness * 0.23);
    for (const side of [-1, 1]) {
      const leaf = doorLeaf(leafWidth, leafHeight, thickness, side, { ...options, hardware: options.hardware ?? 'slider' });
      leaf.position.set(side * (innerWidth - 2 * clearance - leafWidth) / 2, side * trackDepth, leafBottom);
      group.add(leaf);
    }
    box(group, 'door-track', innerWidth, wall.thickness, Math.min(12, profile / 3), 0, 0, height - profile + 4, frame);
  } else if (type === 'bi-fold') {
    const leafWidth = (innerWidth - 3 * clearance) / 2;
    const pivot = new THREE.Group();
    pivot.name = 'door-hinge';
    pivot.position.set(hinge * (innerWidth / 2 - clearance), openSide * (wall.thickness / 2 - thickness / 2 - clearance), leafBottom);
    pivot.rotation.z = -hinge * openSide * angle;
    const first = doorLeaf(leafWidth, leafHeight, thickness, hinge, { ...options, hardware: 'none' });
    first.position.x = -hinge * leafWidth / 2;
    pivot.add(first);
    const fold = new THREE.Group();
    fold.name = 'door-fold';
    fold.position.x = -hinge * (leafWidth + clearance);
    fold.rotation.z = hinge * openSide * angle * 2;
    const second = doorLeaf(leafWidth, leafHeight, thickness, hinge, options);
    second.position.x = -hinge * leafWidth / 2;
    fold.add(second);
    pivot.add(fold);
    group.add(pivot);
  } else {
    const leafWidth = innerWidth - 2 * clearance;
    const leaf = doorLeaf(leafWidth, leafHeight, thickness, hinge, { ...options, material: options.material ?? 'metal', hardware: 'none' });
    leaf.position.z = leafBottom;
    const seams = Math.max(2, Math.ceil(leafHeight / 450));
    const seamMaterial = new THREE.MeshStandardMaterial({ color: '#65717b', roughness: 0.6 });
    for (let index = 1; index < seams; index += 1) {
      for (const side of [-1, 1]) box(leaf, 'overhead-panel-joint', leafWidth, 2, Math.min(5, leafHeight * 0.01), 0, side * (thickness / 2 + 1), leafHeight * index / seams, seamMaterial);
    }
    group.add(leaf);
  }
  placeOnWall(group, wall, opening);
  return group;
}

function createWindow3D(wall: Wall, opening: Opening, options: OpeningRenderOptions): THREE.Group {
  const group = new THREE.Group();
  const size = openingSize(wall, opening);
  if (!size) return group;
  const { width, height, bottom } = size;
  const profile = Math.min(50, wall.thickness * 0.22, width * 0.15, height * 0.15);
  const material = frameMaterial(options.frameMaterial);
  addFrame(group, width, height, wall.thickness, profile, bottom, material, true);
  const sillThickness = Math.min(30, height * 0.05);
  box(group, 'window-sill', width + 60, wall.thickness + 60, sillThickness, 0, 0, bottom - sillThickness / 2,
    new THREE.MeshStandardMaterial({ color: '#cdd3d6', roughness: 0.65 }));
  const innerWidth = width - 2 * profile;
  const innerHeight = height - 2 * profile;
  const type = options.windowType ?? 'casement';
  if (type === 'fixed') {
    glazing(group, innerWidth, innerHeight, 0, bottom + height / 2);
  } else {
    const count = type === 'sliding' || (type === 'casement' && width >= 1000) ? 2 : 1;
    const gap = Math.min(4, innerWidth * 0.01, innerHeight * 0.01);
    const overlap = type === 'sliding' ? Math.min(30, innerWidth * 0.06) : -gap;
    const sashWidth = count === 1 ? innerWidth - 2 * gap : (innerWidth - 2 * gap + overlap) / 2;
    const sashHeight = innerHeight - 2 * gap;
    const sashDepth = Math.min(45, wall.thickness * (type === 'sliding' ? 0.35 : 0.6));
    const sashProfile = Math.min(30, sashWidth * 0.12, sashHeight * 0.12);
    for (let index = 0; index < count; index += 1) {
      const sash = new THREE.Group();
      sash.name = `window-${type}-sash`;
      sash.position.set(count === 1 ? 0 : (index === 0 ? -1 : 1) * (innerWidth - 2 * gap - sashWidth) / 2,
        type === 'sliding' ? (index === 0 ? -1 : 1) * sashDepth * 0.6 : 0, bottom + profile + gap);
      addFrame(sash, sashWidth, sashHeight, sashDepth, sashProfile, 0, material, true);
      glazing(sash, sashWidth - 2 * sashProfile, sashHeight - 2 * sashProfile, 0, sashHeight / 2);
      // Closed sashes retain their operation: top hinges for awnings, side
      // hinges for casements, and overlapping tracks for sliding windows.
      if (type !== 'sliding') {
        const latchWidth = Math.min(55, sashWidth * 0.2);
        const latchX = type === 'awning' ? 0 : (index === 0 ? 1 : -1) * (sashWidth / 2 - sashProfile / 2);
        const latchZ = type === 'awning' ? sashProfile / 2 : sashHeight / 2;
        box(sash, 'window-latch', type === 'awning' ? latchWidth : 8, 12, type === 'awning' ? 8 : Math.min(75, sashHeight * 0.2), latchX, sashDepth / 2 + 6, latchZ, material);
        const hingeWidth = Math.min(60, sashWidth * 0.2);
        if (type === 'awning') {
          for (const side of [-1, 1]) box(sash, 'window-top-hinge', hingeWidth, 6, 8, side * sashWidth * 0.3, sashDepth / 2 + 3, sashHeight - sashProfile / 2, material);
        } else {
          for (const fraction of [0.2, 0.8]) box(sash, 'window-side-hinge', 8, 6, Math.min(50, sashHeight * 0.15), -latchX, sashDepth / 2 + 3, sashHeight * fraction, material);
        }
      }
      group.add(sash);
    }
  }
  placeOnWall(group, wall, opening);
  return group;
}

function placeOnWall(group: THREE.Group, wall: Wall, opening: Opening): void {
  group.rotation.z = Math.atan2(wall.endPoint.y - wall.startPoint.y, wall.endPoint.x - wall.startPoint.x);
  group.position.copy(openingWorldCenter(wall, opening));
  group.position.z = Number.isFinite(wall.properties3D.baseElevation) ? wall.properties3D.baseElevation : 0;
  group.name = `opening-${opening.id}`;
  group.userData.openingId = opening.id;
}

/** Scene disposal releases the assembly's owned materials and textures. */
export function createOpening3D(wall: Wall, opening: Opening, options: OpeningRenderOptions = {}): THREE.Group {
  const group = opening.type === 'door' ? createDoor3D(wall, opening, options) : createWindow3D(wall, opening, options);
  markObjectMaterialsOwned(group, { textures: true });
  return group;
}

export function createWallOpenings3D(
  wall: Wall, optionsByOpeningId?: Record<string, OpeningRenderOptions>, openingsOverride?: Opening[],
): THREE.Group {
  const group = new THREE.Group();
  for (const opening of openingsOverride ?? wall.openings) {
    const assembly = createOpening3D(wall, opening, optionsByOpeningId?.[opening.id]);
    if (assembly.children.length) group.add(assembly);
  }
  return group;
}

/** Elevation span for a cut through a wall, in absolute model Z. */
export function createOpeningHolePath(
  wall: Wall, opening: Opening,
): { position: number; width: number; bottomZ: number; topZ: number } {
  const baseZ = wall.properties3D.baseElevation ?? 0;
  const size = openingSize(wall, opening);
  const bottomZ = baseZ + (size?.bottom ?? 0);
  return { position: opening.position, width: size?.width ?? 0, bottomZ, topZ: bottomZ + (size?.height ?? 0) };
}

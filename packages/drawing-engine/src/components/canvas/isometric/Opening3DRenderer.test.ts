import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Opening, Wall } from '../../../types';
import { disposeObject3DResources } from '../threeResourceLifecycle';

import { createOpening3D, createOpeningHolePath, createWallOpenings3D, type OpeningRenderOptions } from './Opening3DRenderer';

const door: Opening = { id: 'door', type: 'door', position: 2000, width: 900, height: 2100 };
const windowOpening: Opening = { id: 'window', type: 'window', position: 4000, width: 1200, height: 1200, sillHeight: 900 };
const host = (patch: Partial<Wall> = {}): Wall => ({
  id: 'wall', startPoint: { x: 100, y: 200 }, endPoint: { x: 6100, y: 200 }, thickness: 200,
  properties3D: { baseElevation: 350, height: 3000 }, openings: [door, windowOpening], ...patch,
} as Wall);
const roots: THREE.Object3D[] = [];
const render = (opening: Opening, options: OpeningRenderOptions = {}, wall = host()): THREE.Group => {
  const root = createOpening3D(wall, opening, options);
  root.updateMatrixWorld(true);
  roots.push(root);
  return root;
};
const named = (root: THREE.Object3D, name: string): THREE.Object3D[] => {
  const result: THREE.Object3D[] = [];
  root.traverse((object) => { if (object.name === name) result.push(object); });
  return result;
};
const mesh = (root: THREE.Object3D, name: string): THREE.Mesh => named(root, name)[0] as THREE.Mesh;

afterEach(() => {
  roots.splice(0).forEach(disposeObject3DResources);
  vi.unstubAllGlobals();
});

describe('door and window assemblies', () => {
  it('puts the wood panels on both vertical faces, in sRGB, without multiplying their colour twice', () => {
    const context = { fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, strokeRect() {} };
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => context }) });
    const root = render(door);
    const panel = mesh(root, 'door-panel');
    const materials = panel.material as THREE.MeshStandardMaterial[];
    for (const side of [-1, 1]) {
      const origin = panel.localToWorld(new THREE.Vector3(0, side * 200, 0));
      const direction = new THREE.Vector3(0, -side, 0).transformDirection(panel.matrixWorld);
      const hit = new THREE.Raycaster(origin, direction).intersectObject(panel)[0]!;
      expect(hit, 'each broad face must be visible from its side').toBeDefined();
      const material = materials[hit.face!.materialIndex]!;
      expect(material.map).toBeInstanceOf(THREE.CanvasTexture);
      expect(material.map!.colorSpace).toBe(THREE.SRGBColorSpace);
      expect(material.color.getHexString()).toBe('ffffff');
    }
    expect(materials[4]!.map, 'the top edge should not carry the panel artwork').toBeNull();
    expect(materials[5]!.map).toBeNull();
    expect((mesh(root, 'frame-left').material as THREE.MeshStandardMaterial).color.getHexString()).toBe('ffffff');
  });

  it.each([
    ['left', 'positive', -1, 1], ['left', 'negative', -1, -1],
    ['right', 'positive', 1, 1], ['right', 'negative', 1, -1],
  ] as const)('uses the saved %s hinge and %s opening side', (swingDirection, openSide, hingeSign, sideSign) => {
    const root = render(door, { swingDirection, openSide });
    const pivot = named(root, 'door-hinge')[0]!;
    const leaf = named(root, 'door-leaf')[0]!;
    expect(Math.sign(pivot.position.x)).toBe(hingeSign);
    const centre = root.worldToLocal(leaf.getWorldPosition(new THREE.Vector3()));
    expect(Math.sign(centre.y - pivot.position.y)).toBe(sideSign);
    // Finite leaf thickness must clear the jamb; swinging around its centreline
    // used to bury the hinge edge inside thick walls.
    const panel = mesh(root, 'door-panel');
    const vertices = panel.geometry.getAttribute('position');
    const jamb = mesh(root, hingeSign < 0 ? 'frame-left' : 'frame-right');
    const jambBounds = new THREE.Box3().setFromObject(jamb);
    for (let index = 0; index < vertices.count; index += 1) {
      const point = new THREE.Vector3().fromBufferAttribute(vertices, index).applyMatrix4(panel.matrixWorld);
      expect(jambBounds.containsPoint(point)).toBe(false);
    }
  });

  it('mounts horizontal levers and their stems on both door faces, above the threshold', () => {
    const root = render(door);
    const levers = named(root, 'door-lever');
    expect(levers).toHaveLength(2);
    for (const lever of levers) {
      const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(lever.quaternion);
      expect(Math.abs(axis.x)).toBeCloseTo(1);
      expect(axis.z).toBeCloseTo(0);
    }
    expect(levers[0]!.position.y * levers[1]!.position.y).toBeLessThan(0);
    const panelBounds = new THREE.Box3().setFromObject(mesh(root, 'door-panel'));
    const thresholdBounds = new THREE.Box3().setFromObject(mesh(root, 'door-threshold'));
    expect(panelBounds.min.z).toBeGreaterThan(thresholdBounds.max.z);
    expect(panelBounds.max.z).toBeLessThan(new THREE.Box3().setFromObject(mesh(root, 'frame-top')).min.z);
  });

  it.each(['left', 'center', 'right'] as const)('fits a rotated %s-justified wall at its base elevation', (justification) => {
    const angle = Math.PI * 0.37;
    const wall = host({ endPoint: { x: 100 + 6000 * Math.cos(angle), y: 200 + 6000 * Math.sin(angle) }, graph: { a: 'a', b: 'b', justification } });
    const root = render(windowOpening, {}, wall);
    const across = justification === 'left' ? -100 : justification === 'right' ? 100 : 0;
    expect(root.position.x).toBeCloseTo(100 + 4000 * Math.cos(angle) - across * Math.sin(angle));
    expect(root.position.y).toBeCloseTo(200 + 4000 * Math.sin(angle) + across * Math.cos(angle));
    expect(root.rotation.z).toBeCloseTo(angle);
    const frame = new THREE.Box3().setFromObject(mesh(root, 'frame-left'));
    expect(frame.min.z).toBeCloseTo(350 + 900);
    expect(frame.max.z).toBeCloseTo(350 + 900 + 1200);
  });

  it('builds paired, sliding, folding and sectional doors with their actual leaf arrangement', () => {
    const wideDoor = { ...door, width: 1600 };
    const double = render(wideDoor, { doorType: 'double-swing' });
    expect(named(double, 'door-leaf')).toHaveLength(2);
    const hinges = named(double, 'door-hinge');
    expect(hinges[0]!.rotation.z * hinges[1]!.rotation.z).toBeLessThan(0);
    const sliding = render(wideDoor, { doorType: 'sliding', material: 'glass' });
    expect(named(sliding, 'door-hinge')).toHaveLength(0);
    const slidingLeaves = named(sliding, 'door-leaf');
    expect(slidingLeaves).toHaveLength(2);
    expect(slidingLeaves[0]!.position.y * slidingLeaves[1]!.position.y).toBeLessThan(0);
    const slidingBounds = slidingLeaves.map((leaf) => new THREE.Box3().setFromObject(leaf));
    expect(slidingBounds[0]!.max.x).toBeGreaterThan(slidingBounds[1]!.min.x);
    expect(named(sliding, 'opening-glass')).toHaveLength(2);
    const folding = render(door, { doorType: 'bi-fold' });
    expect(named(folding, 'door-leaf')).toHaveLength(2);
    expect(named(folding, 'door-fold')).toHaveLength(1);
    const overhead = render({ ...wideDoor, height: 2400 }, { doorType: 'overhead', material: 'metal' });
    expect(named(overhead, 'door-hinge')).toHaveLength(0);
    expect(named(overhead, 'door-lever')).toHaveLength(0);
    expect(named(overhead, 'overhead-panel-joint').length).toBeGreaterThan(2);
  });

  it('preserves an undivided fixed window and distinguishes side-hung, sliding and top-hung sashes', () => {
    const fixed = render(windowOpening, { windowType: 'fixed' });
    expect(named(fixed, 'opening-glass')).toHaveLength(1);
    expect(named(fixed, 'window-latch')).toHaveLength(0);
    const centre = fixed.localToWorld(new THREE.Vector3(0, -500, 1500));
    const hit = new THREE.Raycaster(centre, new THREE.Vector3(0, 1, 0)).intersectObject(fixed)[0]!;
    expect(hit.object.name, 'there must be no arbitrary mullion through a fixed pane').toBe('opening-glass');
    const casement = render(windowOpening, { windowType: 'casement' });
    expect(named(casement, 'window-casement-sash')).toHaveLength(2);
    expect(named(casement, 'window-side-hinge')).toHaveLength(4);
    const sliding = render(windowOpening, { windowType: 'sliding' });
    const sashes = named(sliding, 'window-sliding-sash');
    expect(sashes).toHaveLength(2);
    expect(sashes[0]!.position.y * sashes[1]!.position.y).toBeLessThan(0);
    const awning = render(windowOpening, { windowType: 'awning' });
    expect(named(awning, 'window-awning-sash')).toHaveLength(1);
    expect(named(awning, 'window-top-hinge')).toHaveLength(2);
  });

  it('shows glass from both sides without writing an opaque rectangle into the depth buffer', () => {
    const root = render(windowOpening, { windowType: 'fixed' });
    const glass = mesh(root, 'opening-glass');
    const material = glass.material as THREE.MeshStandardMaterial;
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect(material.opacity).toBeGreaterThan(0);
    expect(material.opacity).toBeLessThan(1);
    expect(glass.geometry.getAttribute('position').count).toBe(4);
    const centre = glass.getWorldPosition(new THREE.Vector3());
    for (const side of [-1, 1]) {
      const hit = new THREE.Raycaster(centre.clone().add(new THREE.Vector3(0, side * 500, 0)), new THREE.Vector3(0, -side, 0)).intersectObject(glass);
      expect(hit.length).toBeGreaterThan(0);
    }
  });

  it('bounds narrow frames and tall apertures without inverted or nonfinite geometry', () => {
    const wall = host();
    const tall = render({ ...windowOpening, height: 9000 }, {}, wall);
    expect(new THREE.Box3().setFromObject(tall).max.z).toBeCloseTo(3350);
    expect(createOpeningHolePath(wall, { ...windowOpening, height: 9000 }).topZ).toBe(3350);
    for (const opening of [{ ...windowOpening, width: 60, height: 80 }, { ...door, width: 80, height: 120 }]) {
      const root = render(opening);
      root.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        const geometry = object.geometry;
        geometry.computeBoundingBox();
        const size = geometry.boundingBox!.getSize(new THREE.Vector3());
        expect(size.x).toBeGreaterThan(0);
        expect(size.y + size.z).toBeGreaterThan(0);
        const position = geometry.getAttribute('position');
        for (let index = 0; index < position.count; index += 1) {
          expect([position.getX(index), position.getY(index), position.getZ(index)].every(Number.isFinite)).toBe(true);
        }
      });
    }
    expect(render({ ...windowOpening, sillHeight: 3100 }).children).toHaveLength(0);
    expect(render({ ...door, width: -1 }).children).toHaveLength(0);
    expect(render({ ...door, position: Number.NaN }).children).toHaveLength(0);
  });

  it('applies options to hosted windows as well as doors and releases shared assembly resources once', () => {
    const root = createWallOpenings3D(host(), { door: { doorType: 'double-swing' }, window: { windowType: 'fixed' } });
    roots.push(root);
    expect(named(root, 'door-leaf')).toHaveLength(2);
    expect(named(root, 'opening-glass')).toHaveLength(1);
    const material = mesh(root, 'frame-left').material as THREE.Material;
    const dispose = vi.spyOn(material, 'dispose');
    disposeObject3DResources(root);
    disposeObject3DResources(root);
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});

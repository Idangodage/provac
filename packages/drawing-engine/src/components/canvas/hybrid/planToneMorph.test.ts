import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

import type { PlanToneResolution } from './planTone';
import { PlanToneMorph, planLightWeights } from './planToneMorph';

/**
 * The 3D model wears the plan's colours while the sheet fades over it and eases into its own as it rises. Nothing
 * of the scene's own may change: the originals come back exactly, and a shared material stays shared.
 */

const PLAN_BLUE = '#3366cc';
const PLAN_TINT = '#ddeeff';

function snapshot(material: THREE.Material): unknown {
  const standard = material as THREE.MeshStandardMaterial;
  return {
    uuid: material.uuid, color: standard.color?.getHex(), metalness: standard.metalness, roughness: standard.roughness,
    opacity: material.opacity, transparent: material.transparent, depthWrite: material.depthWrite, side: material.side,
  };
}

function scene() {
  const root = new THREE.Group();
  const shared = new THREE.MeshStandardMaterial({ color: '#888888', metalness: 0.65, roughness: 0.4 });
  const opaque = new THREE.MeshStandardMaterial({ color: '#c0c0c0' });
  const plain = new THREE.MeshStandardMaterial({ color: '#445566', metalness: 0.05 });
  const wall = new THREE.MeshBasicMaterial({ color: '#aa9988' });
  const geometry = new THREE.BufferGeometry();
  const mesh = (name: string, material: THREE.Material) => {
    const object = new THREE.Mesh(geometry, material);
    object.name = name;
    root.add(object);
    return object;
  };
  const parts = {
    painted: mesh('painted', shared),
    tinted: mesh('tinted', shared),
    unseen: mesh('unseen', opaque),
    plain: mesh('plain', plain),
    metal: mesh('metal', shared),
    wall: mesh('wall', wall),
  };
  const tones: Record<string, PlanToneResolution> = {
    painted: { kind: 'paint', color: PLAN_BLUE },
    tinted: { kind: 'tint', color: PLAN_TINT },
    unseen: { kind: 'absent' },
    plain: null,
    metal: null,
    wall: 'leave',
  };
  const morph = new PlanToneMorph((part) => tones[part.name] ?? null);
  const before = new Map(Object.values(parts).map((object) => [object, snapshot(object.material as THREE.Material)]));
  return { root, parts, morph, before, materials: { shared, opaque, plain, wall } };
}

const colorOf = (object: THREE.Mesh) => (object.material as THREE.MeshStandardMaterial).color;
const close = (a: THREE.Color, b: THREE.Color) => Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b));

describe('the handover\'s light', () => {
  it('draws every lit material at its own colour while the model is flat, the rig once it stands', () => {
    expect(planLightWeights(0)).toEqual({ flat: Math.PI, rig: 0 });
    expect(planLightWeights(1)).toEqual({ flat: 0, rig: 1 });
    const mid = planLightWeights(0.25);
    expect(mid.flat).toBeCloseTo(Math.PI * 0.75, 12);
    expect(mid.rig).toBeCloseTo(0.25, 12);
    expect(planLightWeights(-1)).toEqual(planLightWeights(0));
    expect(planLightWeights(2)).toEqual(planLightWeights(1));
  });
});

describe('the model in the plan\'s colours', () => {
  it('wears the plan colour, drawn flat, while the sheet fades over the flat model', () => {
    const { root, parts, morph, materials } = scene();
    morph.update([root], { sheet: 1, rise: 0 }, 1);
    expect(close(colorOf(parts.painted), new THREE.Color(PLAN_BLUE))).toBeLessThan(1e-6);
    expect((parts.painted.material as THREE.MeshStandardMaterial).metalness).toBe(0);
    // A tint is the paper's white while the sheet's own tint is still over it, and the tint once the sheet has gone.
    expect(close(colorOf(parts.tinted), new THREE.Color('#ffffff'))).toBeLessThan(1e-6);
    morph.update([root], { sheet: 0, rise: 0 }, 1);
    expect(close(colorOf(parts.tinted), new THREE.Color(PLAN_TINT))).toBeLessThan(1e-6);
    // Unseen until the model rises.
    expect(parts.unseen.material).not.toBe(materials.opaque);
    expect((parts.unseen.material as THREE.Material).transparent).toBe(true);
    expect((parts.unseen.material as THREE.Material).opacity).toBe(0);
    // Metal with no plan colour of its own is drawn flat: its colour, no metal.
    expect(close(colorOf(parts.metal), materials.shared.color)).toBeLessThan(1e-6);
    expect((parts.metal.material as THREE.MeshStandardMaterial).metalness).toBe(0);
    // Left alone: the walls (their caps are the plan's colours) and a matt part with no plan colour.
    expect(parts.wall.material).toBe(materials.wall);
    expect(parts.plain.material).toBe(materials.plain);
  });

  it('eases into its own materials as the model rises and gives them back untouched once it stands', () => {
    const { root, parts, morph, before, materials } = scene();
    morph.update([root], { sheet: 0, rise: 0.5 }, 1);
    const halfway = new THREE.Color(PLAN_BLUE).lerp(materials.shared.color, 0.5);
    expect(close(colorOf(parts.painted), halfway)).toBeLessThan(1e-6);
    expect((parts.painted.material as THREE.MeshStandardMaterial).metalness).toBeCloseTo(0.65 * 0.5, 12);
    expect((parts.unseen.material as THREE.Material).opacity).toBeCloseTo(0.5, 12);
    morph.update([root], { sheet: 0, rise: 1 }, 1);
    expect(morph.isDressed).toBe(false);
    for (const [object, snap] of before) expect(snapshot(object.material as THREE.Material), object.name).toEqual(snap);
    expect(parts.painted.material).toBe(materials.shared);
    // Flat again (the content hidden): its own materials too.
    morph.update([root], { sheet: 1, rise: 0 }, 2);
    expect(morph.isDressed).toBe(true);
    morph.update([root], null, 2);
    for (const [object, snap] of before) expect(snapshot(object.material as THREE.Material), object.name).toEqual(snap);
  });

  it('keeps a material shared: one copy per material and plan colour, the same shader', () => {
    const { root, parts, morph, materials } = scene();
    morph.update([root], { sheet: 1, rise: 0 }, 1);
    const painted = parts.painted.material as THREE.MeshStandardMaterial;
    const tinted = parts.tinted.material as THREE.MeshStandardMaterial;
    const metal = parts.metal.material as THREE.MeshStandardMaterial;
    expect(new Set([painted, tinted, metal]).size).toBe(3);
    for (const copy of [painted, tinted, metal]) {
      expect(copy).toBeInstanceOf(THREE.MeshStandardMaterial);
      expect(copy).not.toBe(materials.shared);
      // Only uniforms differ: the copy compiles to the original's shader.
      expect(copy.transparent).toBe(materials.shared.transparent);
      expect(copy.side).toBe(materials.shared.side);
      expect(copy.map).toBe(materials.shared.map);
    }
    // A second part of the same material and tone draws with the same copy.
    const twin = new THREE.Mesh(parts.painted.geometry, materials.shared);
    twin.name = 'painted';
    root.add(twin);
    morph.update([root], { sheet: 1, rise: 0 }, 2);
    expect(twin.material).toBe(painted);
  });

  it('dresses parts rebuilt mid-tilt and gives back the material a restyle gave a part', () => {
    const { root, parts, morph, materials } = scene();
    morph.update([root], { sheet: 1, rise: 0 }, 1);
    // A rebuild: the scene's own code puts the originals back first (undress), swaps, and bumps the version.
    morph.undress();
    const restyled = new THREE.MeshStandardMaterial({ color: '#00ff00', metalness: 0.7 });
    parts.metal.material = restyled;
    const added = new THREE.Mesh(new THREE.BufferGeometry(), materials.shared);
    added.name = 'painted';
    root.add(added);
    morph.update([root], { sheet: 1, rise: 0 }, 2);
    expect(added.material).not.toBe(materials.shared);
    expect(close(colorOf(added), new THREE.Color(PLAN_BLUE))).toBeLessThan(1e-6);
    expect(parts.metal.material).not.toBe(restyled);
    morph.update([root], null, 2);
    expect(parts.metal.material).toBe(restyled);
    expect(added.material).toBe(materials.shared);
  });

  it('compiles ahead only the copies that draw unlike their originals, and drops the copies of a disposed material', () => {
    const { root, morph, materials } = scene();
    const compile = vi.fn();
    morph.prepare([root], compile);
    expect(compile).toHaveBeenCalledTimes(1);
    const compiled = compile.mock.calls[0]![0] as THREE.Material[];
    expect(compiled).toHaveLength(1);
    expect(compiled[0]!.transparent).toBe(true);
    morph.prepare([root], compile);
    expect(compile).toHaveBeenCalledTimes(1);
    // The copies of a disposed original go with it.
    const disposed = vi.fn();
    compiled[0]!.addEventListener('dispose', disposed);
    materials.opaque.dispose();
    expect(disposed).toHaveBeenCalledTimes(1);
  });

  it('never dresses a part it is told to leave', () => {
    const root = new THREE.Group();
    const material = new THREE.MeshStandardMaterial({ metalness: 0.9 });
    const left = new THREE.Mesh(new THREE.BufferGeometry(), material);
    root.add(left);
    const morph = new PlanToneMorph(() => 'leave');
    morph.update([root], { sheet: 1, rise: 0 }, 1);
    expect(left.material).toBe(material);
  });
});

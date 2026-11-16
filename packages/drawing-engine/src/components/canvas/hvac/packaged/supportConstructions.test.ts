// Supports in concrete, steel or both, with their isolators (16 November 2026): each construction a packaged or rooftop
// unit can stand on there, the isolation between it and the unit, each isolator's load and rating, and the support
// drawn as built (studs, nuts, washers, neoprene, springs, housings, base plates, flashing boots).
import type * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { PACKAGED_UNIT_SPECIFICATIONS } from '../../../../data/packagedUnitSpecifications';
import type { HvacElement } from '../../../../types';
import { buildSupportDetailMeshes } from '../three3d/supportDetailMeshes';

import { packagedSupportChange, upgradePackagedSupport } from './packagedPlacement';
import { packagedIsolationKinds, packagedSupportBill, packagedSupportConstruction, type PackagedSupport } from './packagedSupport';
import { packagedUnitModel } from './packagedUnitModel';
import { supportDetailPrimitives, type SupportPrimitive } from './supportDetails';

const unit = (modelCode: string, properties: Record<string, unknown> = {}, elevation = 3200): HvacElement => {
  const spec = PACKAGED_UNIT_SPECIFICATIONS[modelCode]!;
  return {
    id: 'pk', type: 'packaged-ac', category: 'packaged-unit', position: { x: 0, y: 0 }, rotation: 0,
    width: spec.casingMm.width, depth: spec.casingMm.depth, height: spec.casingMm.height, elevation, mountType: 'floor',
    label: 'RTU-1', supplyZoneRatio: 0.5, properties: { modelCode, packagedStand: 'roof', ...properties },
  } as HvacElement;
};
const supportOf = (modelCode: string, properties: Record<string, unknown> = {}) => packagedUnitModel(unit(modelCode, properties)).support;
const parts = (support: PackagedSupport, kind: string) => support.parts.filter((piece) => piece.part === kind);
const span = (support: PackagedSupport) => ({
  top: Math.max(...support.parts.map((piece) => piece.centre.z + piece.size.z / 2)),
  bottom: Math.min(...support.parts.map((piece) => piece.centre.z - piece.size.z / 2)),
});

describe('all concrete, all steel, or both', () => {
  it('a side-discharge unit on a roof: concrete plinths alone, a steel frame on posts, or both (the default)', () => {
    const both = supportOf('50TJM-18');
    expect([both.kind, both.construction]).toEqual(['plinths-frame', 'concrete-steel']);
    expect(both.basePlates.map((plate) => plate.seat)).toEqual(['plinth', 'plinth', 'plinth', 'plinth']);

    // Concrete: a reinforced strip under each base rail, 300 mm by default, the isolators on it; lower than the
    // clearance the rule asks for, and it says so.
    const concrete = supportOf('50TJM-18', { packagedSupport: 'concrete-plinths' });
    expect(concrete.construction).toBe('concrete');
    expect(parts(concrete, 'plinth')).toHaveLength(2);
    expect(parts(concrete, 'rail').length + parts(concrete, 'leg').length).toBe(0);
    expect(concrete.heightMm).toBe(300 + 180);
    expect(span(concrete)).toEqual({ top: 0, bottom: -480 });
    expect(concrete.isolators.every((isolator) => isolator.seat === 'concrete')).toBe(true);
    expect(concrete.note).toMatch(/cannot be maintained between the plinths: 1219 mm clear/);
    expect(supportOf('50TJM-18', { packagedSupport: 'concrete-plinths', packagedSupportHeightMm: 1300 }).note).toBeNull();

    // Steel: the frame on four posts to the slab, each on a base plate on grout, anchored and flashed; no concrete.
    const steel = supportOf('50TJM-18', { packagedSupport: 'steel-frame' });
    expect(steel.construction).toBe('steel');
    expect(parts(steel, 'plinth')).toEqual([]);
    expect(parts(steel, 'leg')).toHaveLength(4);
    expect(steel.basePlates).toHaveLength(4);
    expect(steel.basePlates.every((plate) => plate.seat === 'slab' && plate.sizeMm === 250)).toBe(true);
    expect(span(steel)).toEqual({ top: 0, bottom: -1219 + 25 });
    expect(steel.isolators.every((isolator) => isolator.seat === 'steel')).toBe(true);
    const bill = packagedSupportBill(steel);
    expect(bill.find((row) => row.short === 'chemical anchors')).toMatchObject({ quantity: 16, unit: 'no.' });
    expect(bill.find((row) => row.short === 'flashing boots')).toMatchObject({ quantity: 4, unit: 'no.' });
    expect(bill.some((row) => row.short === 'concrete')).toBe(false);
  });

  it('a down-flow unit: the maker\'s steel curb (the default), a concrete kerb on its line, or the curb on a concrete upstand', () => {
    const steel = supportOf('IntelliPak-30');
    expect([steel.kind, steel.construction, steel.heightMm]).toEqual(['maker-curb', 'steel', 357]);
    // A curb's four walls (its ducts drop inside), the neoprene strip on top within its height.
    expect(parts(steel, 'curb')).toHaveLength(4);
    expect(parts(steel, 'strip')).toHaveLength(4);
    expect(span(steel)).toEqual({ top: 0, bottom: -357 });

    const concrete = supportOf('IntelliPak-30', { packagedSupport: 'concrete-kerb' });
    expect([concrete.construction, concrete.heightMm]).toEqual(['concrete', 357]);
    expect(parts(concrete, 'kerb').every((wall) => wall.material === 'concrete')).toBe(true);
    expect(parts(concrete, 'curb')).toEqual([]);

    const both = supportOf('IntelliPak-30', { packagedSupport: 'curb-upstand' });
    expect([both.construction, both.heightMm]).toEqual(['concrete-steel', 357 + 150]);
    expect(parts(both, 'upstand')).toHaveLength(4);
    expect(span(both)).toEqual({ top: 0, bottom: -507 });
  });

  it('on the ground: a concrete pad (the default), or a steel skid on concrete footings', () => {
    const pad = supportOf('50TJM-18', { packagedStand: 'ground' });
    expect([pad.kind, pad.construction, pad.heightMm, pad.isolation.kind]).toEqual(['pad', 'concrete', 182, 'neoprene-pad']);
    const skid = supportOf('50TJM-18', { packagedStand: 'ground', packagedSupport: 'skid-footings' });
    expect([skid.construction, skid.heightMm]).toEqual(['concrete-steel', 150 + 150 + 32]);
    expect(parts(skid, 'footing').length).toBeGreaterThanOrEqual(4);
    expect(parts(skid, 'skid')).toHaveLength(2);
    expect(packagedSupportConstruction('skid-footings')).toBe('concrete-steel');
  });
});

describe('the isolation', () => {
  it('on a roof restrained springs by default (held against wind); on the ground neoprene pads; on a curb its strip', () => {
    expect(packagedIsolationKinds('plinths-frame', 'roof')).toEqual(['restrained-spring', 'open-spring', 'neoprene-mount', 'neoprene-pad']);
    expect(packagedIsolationKinds('pad', 'ground')[0]).toBe('neoprene-pad');
    expect(packagedIsolationKinds('maker-curb', 'roof')).toEqual(['neoprene-strip', 'spring-rail']);
    expect(supportOf('50TJM-18').isolation).toMatchObject({ kind: 'restrained-spring', deflectionMm: 25, heightMm: 180, deflections: [25, 50] });
  });

  it('springs at 50 mm stand taller; a frame keeps its height, the rail drops; a spring rail lifts a curbed unit', () => {
    const tall = supportOf('50TJM-18', { packagedIsolation: 'open-spring', packagedIsolationDeflectionMm: 50 });
    expect(tall.isolation).toMatchObject({ kind: 'open-spring', deflectionMm: 50, heightMm: 200 });
    expect(tall.heightMm).toBe(1219);
    expect(Math.max(...parts(tall, 'rail').map((rail) => rail.centre.z + rail.size.z / 2))).toBe(-200);
    // An isolation the support cannot have falls back to its default.
    expect(supportOf('IntelliPak-30', { packagedIsolation: 'open-spring' }).isolation.kind).toBe('neoprene-strip');
    const rail = supportOf('IntelliPak-30', { packagedIsolation: 'spring-rail' });
    expect([rail.heightMm, parts(rail, 'spring-rail').length]).toEqual([357 + 120, 4]);
  });

  it('each isolator carries its share of the unit\'s weight and is rated for it with a quarter more', () => {
    // A 50TJM-18 (860 kg, published) on six mounts: 143 kg each, 179 kg with the margin: the 180 kg rating.
    const support = supportOf('50TJM-18');
    expect(support.weight).toEqual({ kg: 860, basis: 'published' });
    expect(support.isolators).toHaveLength(6);
    expect(support.isolators.every((isolator) => isolator.loadKg === 143 && isolator.ratedKg === 180)).toBe(true);
    expect(packagedSupportBill(support).find((row) => row.short === 'restrained springs')!.item).toMatch(/25 mm deflection, rated 180 kg/);
    // A unit with no published weight: 20 kg per kW (planning).
    expect(supportOf('IntelliPak-20').weight).toMatchObject({ basis: 'planning' });
  });

  it('nothing under the discharge: every isolator inside the casing\'s edge', () => {
    for (const construction of ['plinths-frame', 'concrete-plinths', 'steel-frame']) {
      const support = supportOf('50TJM-18', { packagedSupport: construction });
      const { depth } = PACKAGED_UNIT_SPECIFICATIONS['50TJM-18']!.casingMm;
      for (const isolator of support.isolators) expect(Math.abs(isolator.at.y) + isolator.baseMm.across / 2, construction).toBeLessThanOrEqual(depth / 2 + 0.5);
    }
  });
});

describe('changing it on a placed unit', () => {
  it('another construction starts at its own height; another isolation keeps the top it stands on', () => {
    const placed = unit('50TJM-18', { packagedBaseTopMm: 3200, packagedSupport: 'plinths-frame', packagedSupportHeightMm: 900, packagedIsolation: 'restrained-spring' }, 4100);
    const concrete = packagedSupportChange(placed, { kind: 'concrete-plinths' });
    expect(concrete.properties.packagedSupportHeightMm).toBeUndefined();
    expect(concrete.elevation).toBe(3200 + 480);
    // Within one construction the height stays (a frame on posts keeps the frame's 900).
    expect(packagedSupportChange(placed, { kind: 'steel-frame' }).elevation).toBe(3200 + 1219);
    const pads = packagedSupportChange(placed, { isolation: 'neoprene-pad' });
    expect(pads).toMatchObject({ elevation: 4100, properties: { packagedIsolation: 'neoprene-pad', packagedIsolationDeflectionMm: 4 } });
  });

  it('a unit placed before the isolators were chosen gets its default recorded, its base on it', () => {
    const ground = unit('50TJM-18', { packagedStand: 'ground', packagedBaseTopMm: 0, packagedSupport: 'pad' }, 150);
    expect(upgradePackagedSupport(ground)).toMatchObject({ elevation: 182, properties: { packagedIsolation: 'neoprene-pad' } });
    const frame = unit('50TJM-18', { packagedBaseTopMm: 3200, packagedSupport: 'plinths-frame' }, 4419);
    expect(upgradePackagedSupport(frame)).toMatchObject({ elevation: 4419, properties: { packagedIsolation: 'restrained-spring' } });
    const done = upgradePackagedSupport(frame);
    expect(upgradePackagedSupport(done)).toBe(done);
  });
});

describe('drawn as built', () => {
  const count = (primitives: SupportPrimitive[], test: (primitive: SupportPrimitive) => boolean) => primitives.filter(test).length;
  const hexNuts = (primitive: SupportPrimitive) => primitive.shape === 'cylinder' && primitive.sides === 6;

  it('a frame on plinths with restrained springs: chamfered concrete, the roofing turned up, channels, posts, the hardware', () => {
    const support = supportOf('50TJM-18');
    const primitives = supportDetailPrimitives(support);
    expect(count(primitives, (p) => p.shape === 'chamfered-box' && p.material === 'concrete')).toBe(4);
    expect(count(primitives, (p) => p.material === 'membrane')).toBe(4);
    expect(count(primitives, (p) => p.shape === 'channel')).toBe(4);
    expect(count(primitives, (p) => p.shape === 'hollow-square')).toBe(4);
    expect(count(primitives, (p) => p.shape === 'coil')).toBe(6);
    // Each restrained mount: 4 anchors, 2 limit-stop bolts and the levelling bolt, each with its nut; each post's
    // base plate 4 cast-in studs with theirs.
    expect(count(primitives, hexNuts)).toBe(6 * (4 + 2 + 1) + 4 * 4);
    // Neoprene: each mount's pad and its four sleeves, two limit-stop bushings.
    expect(count(primitives, (p) => p.material === 'neoprene')).toBe(6 * (1 + 4 + 2));
    // Everything between the roof and the unit's base.
    for (const primitive of primitives) {
      const z = primitive.shape === 'coil' ? primitive.base.z : primitive.centre.z;
      expect(z, primitive.shape).toBeGreaterThanOrEqual(-1219 - 1);
      expect(z, primitive.shape).toBeLessThanOrEqual(1);
    }
  });

  it('a steel frame on the roof slab: base plates on grout, four anchors each, a flashing boot round each post', () => {
    const primitives = supportDetailPrimitives(supportOf('50TJM-18', { packagedSupport: 'steel-frame' }));
    expect(count(primitives, (p) => p.material === 'grout')).toBe(4);
    expect(count(primitives, (p) => p.shape === 'cylinder' && p.material === 'membrane' && p.radiusTopMm !== undefined)).toBe(4);
    expect(count(primitives, (p) => p.material === 'concrete')).toBe(0);
  });

  it('pads, mounts and open springs each as they are made; on the ground no roofing upstand', () => {
    const pads = supportDetailPrimitives(supportOf('50TJM-18', { packagedStand: 'ground' }));
    // Two ribbed layers (a base and seven ribs each) per pad, six pads.
    expect(count(pads, (p) => p.material === 'neoprene')).toBe(6 * 2 * 8);
    expect(count(pads, (p) => p.material === 'membrane')).toBe(0);
    const mounts = supportDetailPrimitives(supportOf('50TJM-18', { packagedIsolation: 'neoprene-mount' }));
    expect(count(mounts, (p) => p.shape === 'cylinder' && p.material === 'neoprene' && p.radiusTopMm !== undefined)).toBe(6);
    const springs = supportDetailPrimitives(supportOf('50TJM-18', { packagedIsolation: 'open-spring' }));
    const coils = springs.filter((p): p is Extract<SupportPrimitive, { shape: 'coil' }> => p.shape === 'coil');
    expect(coils).toHaveLength(6);
    // Loaded springs never closed up: their coils at least two wire diameters apart.
    for (const coil of coils) expect(coil.heightMm / coil.turns).toBeGreaterThanOrEqual(2 * 2 * coil.wireRadiusMm);
  });

  it('merged into one mesh a material, positions and normals only, nothing undefined', () => {
    const meshes = buildSupportDetailMeshes(supportDetailPrimitives(supportOf('50TJM-18')));
    const names = meshes.map((mesh) => mesh.name).sort();
    expect(names).toEqual(['concrete', 'galvanised', 'grout', 'membrane', 'neoprene', 'powder', 'spring', 'zinc'].map((name) => `packaged-support-${name}`));
    for (const mesh of meshes) {
      expect(Object.keys(mesh.geometry.attributes).sort()).toEqual(['normal', 'position']);
      const positions = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      expect(Array.from(positions.array).every(Number.isFinite), mesh.name).toBe(true);
      mesh.geometry.computeBoundingBox();
      expect(mesh.geometry.boundingBox!.min.z, mesh.name).toBeGreaterThanOrEqual(-1219 - 1);
    }
    meshes.forEach((mesh) => mesh.geometry.dispose());
  });
});

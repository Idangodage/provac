// Before Phase 2 Part 4 (15 November 2026): what a packaged or rooftop unit stands on, as built on site. A down-flow
// unit on the maker's curb; a side-discharge unit on a roof on concrete plinths and a steel frame (its base clear of
// the roof by its width, AHRI Guideline B table 1), or on a full roof curb with a horizontal-to-down adapter; a unit
// on the ground on a concrete pad. Its base rides on it; units placed before it had one are raised onto it.
import type * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { PACKAGED_UNIT_SPECIFICATIONS } from '../../../../data/packagedUnitSpecifications';
import type { HvacElement } from '../../../../types';
import { resolveUnitAirPorts } from '../duct/ductAirPorts';
import { buildHvacElementMesh } from '../three3d/buildHvacElementMesh';

import { packagedBaseTopMm, packagedSupportChange, upgradePackagedSupport } from './packagedPlacement';
import {
  FRAME_MIN_HEIGHT_MM, packagedSupportBill, packagedSupportKinds, RAIL_OVERHANG_MM, roofClearanceMm, ROOF_CURB_HEIGHT_MM,
} from './packagedSupport';
import { packagedUnitModel } from './packagedUnitModel';

const unit = (modelCode: string, properties: Record<string, unknown> = {}, elevation = 3200): HvacElement => {
  const spec = PACKAGED_UNIT_SPECIFICATIONS[modelCode]!;
  return {
    id: 'pk', type: 'packaged-ac', category: 'packaged-unit', position: { x: 0, y: 0 }, rotation: 0,
    width: spec.casingMm.width, depth: spec.casingMm.depth, height: spec.casingMm.height, elevation, mountType: 'floor',
    label: 'RTU-1', supplyZoneRatio: 0.5, properties: { modelCode, packagedStand: 'roof', ...properties },
  } as HvacElement;
};

describe('the clear height under rooftop equipment (AHRI Guideline B, table 1)', () => {
  it('by its width: 14, 18, 24, 30 and 48 in.', () => {
    expect([600, 900, 1200, 1500, 2182].map(roofClearanceMm)).toEqual([356, 457, 610, 762, 1219]);
    expect(roofClearanceMm(610)).toBe(356);
    expect(roofClearanceMm(611)).toBe(457);
  });
});

describe('the supports', () => {
  it('the choices: a down-flow unit its curb; a side-discharge unit plinths and frame (first) or a curb with adapter; the ground a pad', () => {
    // (16 November: all concrete, all steel, or both, for each; the defaults first, as before.)
    expect(packagedSupportKinds('downflow', 'roof')).toEqual(['maker-curb', 'concrete-kerb', 'curb-upstand']);
    expect(packagedSupportKinds('horizontal', 'roof')).toEqual(['plinths-frame', 'concrete-plinths', 'steel-frame', 'curb-adapter']);
    expect(packagedSupportKinds('horizontal', 'ground')).toEqual(['pad', 'skid-footings']);
    // A support not offered there falls back to the default.
    expect(packagedUnitModel(unit('IntelliPak-20', { packagedSupport: 'plinths-frame' })).support.kind).toBe('maker-curb');
  });

  it('plinths and a frame under a side-discharge unit: rails along its collars\' face, past each end, nothing in front of the discharge', () => {
    const model = packagedUnitModel(unit('50TJM-18'));
    const { support, casing } = model;
    expect(support).toMatchObject({ kind: 'plinths-frame', heightMm: 1219, ruleHeightMm: 1219, adjustable: true, minHeightMm: FRAME_MIN_HEIGHT_MM });
    const of = (part: string) => support.parts.filter((piece) => piece.part === part);
    // Two rails along x (the front face), 300 mm past the casing at each end; cross members there; four legs on four plinths.
    expect(of('rail').map((rail) => Math.round(rail.size.x))).toEqual([casing.width + 2 * RAIL_OVERHANG_MM, casing.width + 2 * RAIL_OVERHANG_MM]);
    expect(of('cross-member')).toHaveLength(2);
    expect(of('plinth')).toHaveLength(4);
    expect(of('leg')).toHaveLength(4);
    expect(of('mount')).toHaveLength(6);
    // Its top under the base (the mounts' tops at 0), its foot on the roof (the plinths' feet at -1219).
    expect(Math.max(...support.parts.map((piece) => piece.centre.z + piece.size.z / 2))).toBeCloseTo(0, 6);
    expect(Math.min(...support.parts.map((piece) => piece.centre.z - piece.size.z / 2))).toBeCloseTo(-1219, 6);
    // In front of the collars' face (y > depth/2) only plinths beside the casing, never under the discharge.
    for (const piece of support.parts.filter((part) => part.centre.y + part.size.y / 2 > casing.depth / 2 + 0.5)) {
      expect(Math.abs(piece.centre.x) - piece.size.x / 2, piece.part).toBeGreaterThanOrEqual(casing.width / 2);
    }
  });

  it('the frame\'s height can be changed, down to a plinth, a rail and a mount', () => {
    // (The least: a 150 mm plinth, the rail and a restrained spring mount, 180 mm.)
    const low = packagedUnitModel(unit('50TJM-18', { packagedSupportHeightMm: 500 })).support;
    expect(low.heightMm).toBe(500);
    expect(low.parts.filter((piece) => piece.part === 'leg')).toEqual([]);
    expect(packagedUnitModel(unit('50TJM-18', { packagedSupportHeightMm: 100 })).support.heightMm).toBe(FRAME_MIN_HEIGHT_MM);
  });

  it('a full roof curb with its adapter: the curb grown on the collars\' face, a plenum per collar turning its air down', () => {
    const model = packagedUnitModel(unit('50TJM-18', { packagedSupport: 'curb-adapter' }));
    const { support, casing } = model;
    expect(support).toMatchObject({ kind: 'curb-adapter', heightMm: ROOF_CURB_HEIGHT_MM, adjustable: false });
    // The deeper collar is 1000 high: the plenums 1100 deep (their walls 50).
    const ys = support.footprint.map((corner) => corner.y);
    expect(Math.max(...ys)).toBeCloseTo(casing.depth / 2 + 1100, 6);
    expect(support.adapterOpenings.map((opening) => [opening.kind, Math.round(opening.centre.x), Math.round(opening.centre.y), opening.widthMm, opening.heightMm]))
      .toEqual([['supply', -586, Math.round(casing.depth / 2 + 550), 638, 898], ['return', 423, Math.round(casing.depth / 2 + 550), 850, 1000]]);
    expect(support.adapterOpenings.every((opening) => opening.normal.y === 1)).toBe(true);
    // The ducts start there: openings in the curb's top, turning out from the face in the void.
    const ports = resolveUnitAirPorts({ ...unit('50TJM-18', { packagedSupport: 'curb-adapter' }), elevation: 3556 });
    expect(ports.map((port) => [port.kind, port.base, port.lip.z, port.normal.y])).toEqual([['supply', true, 3556, 1], ['return', true, 3556, 1]]);
  });

  it('the maker\'s curb under a down-flow unit; a pad on the ground', () => {
    expect(packagedUnitModel(unit('IntelliPak-30')).support).toMatchObject({ kind: 'maker-curb', heightMm: 357 });
    // (The pad and the neoprene pads on it.)
    const pad = packagedUnitModel(unit('50TJM-18', { packagedStand: 'ground' })).support;
    expect(pad).toMatchObject({ kind: 'pad', heightMm: 150 + 32 });
    const xs = pad.footprint.map((corner) => corner.x);
    expect(Math.max(...xs)).toBeCloseTo(2182 / 2 + 150, 6);
  });

  it('what it is built from (for the bill of materials)', () => {
    const frame = packagedSupportBill(packagedUnitModel(unit('50TJM-18')).support);
    expect(frame.find((row) => row.short === 'plinths')).toMatchObject({ quantity: 4, unit: 'no.' });
    expect(frame.find((row) => row.short === 'restrained springs')).toMatchObject({ quantity: 6, unit: 'no.' });
    // Rails 2 x 2.782 m, cross members 2 x (2338 - 180) mm: 9.88 m of channel; legs 4 x 0.694 m.
    expect(frame.find((row) => row.short === 'channel')!.quantity).toBeCloseTo(2 * 2.782 + 2 * 2.158, 2);
    // (Each post from its base plate on the plinth, 32 mm of plate and grout, to the rail under the 180 mm mounts.)
    expect(frame.find((row) => row.short === 'posts')!.quantity).toBeCloseTo(4 * 0.557, 2);
    expect(packagedSupportBill(packagedUnitModel(unit('50TJM-18', { packagedSupport: 'curb-adapter' })).support).map((row) => row.short)).toEqual(['curb', 'adapter plenums', 'curb strip']);
  });
});

describe('its base rides on its support', () => {
  it('switched or raised: the top it stands on kept, its base that and the support\'s height', () => {
    const placed = unit('50TJM-18', { packagedBaseTopMm: 3200, packagedSupport: 'plinths-frame' }, 3200 + 1219);
    expect(packagedBaseTopMm(placed)).toBe(3200);
    expect(packagedSupportChange(placed, { kind: 'curb-adapter' })).toMatchObject({ elevation: 3556, properties: { packagedSupport: 'curb-adapter', packagedBaseTopMm: 3200 } });
    expect(packagedSupportChange(placed, { heightMm: 800 })).toMatchObject({ elevation: 4000, properties: { packagedSupportHeightMm: 800 } });
  });

  it('a unit placed before it had a support is raised onto its default one, once', () => {
    // A side-discharge unit straight on the roof (3200): onto its frame.
    const side = upgradePackagedSupport(unit('50TJM-18', {}, 3200));
    expect(side).toMatchObject({ elevation: 3200 + 1219, properties: { packagedBaseTopMm: 3200, packagedSupport: 'plinths-frame' } });
    expect(upgradePackagedSupport(side)).toBe(side);
    // A down-flow unit was on its curb already: where it was.
    expect(upgradePackagedSupport(unit('IntelliPak-20', {}, 3557))).toMatchObject({ elevation: 3557, properties: { packagedBaseTopMm: 3200 } });
    // On the ground: onto its pad.
    expect(upgradePackagedSupport(unit('50TJM-18', { packagedStand: 'ground' }, 0))).toMatchObject({ elevation: 182, properties: { packagedBaseTopMm: 0, packagedSupport: 'pad', packagedIsolation: 'neoprene-pad' } });
    // Never placed (no stand recorded), or another element: as it is.
    const loose = { ...unit('50TJM-18'), properties: { modelCode: '50TJM-18' } } as HvacElement;
    expect(upgradePackagedSupport(loose)).toBe(loose);
  });
});

describe('the drawing', () => {
  it('a frame has a body below the base, the casing above it', () => {
    const element = unit('50TJM-18', { packagedBaseTopMm: 3200 }, 4419);
    const group = buildHvacElementMesh(element, { allElements: [element] });
    // Drawn as built, one mesh a material: concrete, grout, the roofing turned up, galvanised steel, zinc fixings,
    // neoprene, the springs and their housings; the lowest at the roof.
    const support: Array<{ name: string; lowest: number }> = [];
    group?.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh || !mesh.name.startsWith('packaged-support-')) return;
      mesh.geometry.computeBoundingBox();
      support.push({ name: mesh.name.replace('packaged-support-', ''), lowest: mesh.position.z + mesh.geometry.boundingBox!.min.z });
    });
    expect(support.map((entry) => entry.name).sort()).toEqual(['concrete', 'galvanised', 'grout', 'membrane', 'neoprene', 'powder', 'spring', 'zinc']);
    expect(Math.min(...support.map((entry) => entry.lowest))).toBeCloseTo(-1219, 0);
  });
});

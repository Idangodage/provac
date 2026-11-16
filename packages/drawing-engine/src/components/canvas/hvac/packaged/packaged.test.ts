// Phase 2 part 2 (15 November 2026): packaged and rooftop units in the drawing: where they stand (a flat roof, the
// ground), their geometry (openings, curb, fans) from the makers' data, the library entries and the 3D body.
import type * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { resolveBuilding } from '../../../../building/buildingModel';
import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import { PACKAGED_UNIT_SPECIFICATIONS } from '../../../../data/packagedUnitSpecifications';
import type { BuildingPart, HvacElement, Point2D, Room, Wall } from '../../../../types';
import { buildHvacElementMesh } from '../three3d/buildHvacElementMesh';

import { packagedStandAt } from './packagedPlacement';
import { packagedUnitModel } from './packagedUnitModel';

const square = (x0: number, y0: number, x1: number, y1: number): Point2D[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const roofSlab = (points: Point2D[], topMm = 3200): BuildingPart => ({
  id: 'roof-slab', kind: 'slab', name: 'Roof slab', source: { kind: 'drawn', points }, topMm, thicknessMm: 200, beams: null, edgeMm: 0, role: 'roof',
} as BuildingPart);
const pitchedRoof = (points: Point2D[]): BuildingPart => ({
  id: 'roof', kind: 'roof', name: 'Roof', source: { kind: 'drawn', points }, form: 'gable', pitchDeg: 25, directionDeg: 0,
  wallPlateMm: 3000, overhangMm: 0, covering: 'metal-sheet', structure: 'steel-purlins', depthMm: 250,
} as BuildingPart);
const building = (parts: BuildingPart[]) => resolveBuilding(parts, [] as Wall[], [] as Room[]);
const at = (centre: Point2D, insideRoom: boolean) => ({ centre, rotationDeg: 0, insideRoom });

describe('where a packaged unit stands', () => {
  const roof = building([roofSlab(square(0, 0, 20000, 12000))]);
  const generic = () => packagedUnitModel(element(null, { width: 2200, depth: 2400, properties: { capacityKw: 60 } }));

  it('on a flat roof on its support: a side-discharge unit on plinths and a frame, a down-flow unit on its curb', () => {
    // 2200 mm wide: 1219 mm (48 in.) clear under it (AHRI Guideline B, table 1).
    // (On restrained spring mounts, 25 mm: outdoors, held against wind; the frame's height takes them in.)
    expect(packagedStandAt(roof, generic(), at({ x: 6000, y: 6000 }, true))).toEqual({
      kind: 'roof', elevationMm: 3200 + 1219, baseTopMm: 3200, roofTopMm: 3200, partId: 'roof-slab',
      support: 'plinths-frame', supportHeightMm: 1219, isolation: 'restrained-spring', deflectionMm: 25, invalidReason: null,
    });
    expect(packagedStandAt(roof, packagedUnitModel(element('IntelliPak-20')), at({ x: 10000, y: 6000 }, true))).toMatchObject({ elevationMm: 3557, support: 'maker-curb' });
    // On its full roof curb with the adapter: 356 mm.
    expect(packagedStandAt(roof, generic(), { ...at({ x: 6000, y: 6000 }, true), support: 'curb-adapter' })).toMatchObject({ elevationMm: 3556, support: 'curb-adapter' });
  });

  it('not partly off the roof, its frame\'s plinths with it; not on a pitched roof', () => {
    expect(packagedStandAt(roof, generic(), at({ x: 19500, y: 6000 }, false)).invalidReason).toMatch(/Partly off the roof/);
    // The casing is on the roof; the plinths, 455 mm past its side, are not.
    expect(packagedStandAt(roof, generic(), at({ x: 20000 - 1100 - 200, y: 6000 }, true)).invalidReason).toMatch(/support \(concrete plinths and steel frame\) reaches off the roof/);
    const pitched = building([pitchedRoof(square(0, 0, 10000, 8000))]);
    expect(packagedStandAt(pitched, generic(), at({ x: 5000, y: 4000 }, true)).invalidReason).toMatch(/flat roof/);
  });

  it('on the ground outside the building, on its pad; not in a room; a down-flow unit only on a roof', () => {
    const none = building([]);
    // (The 150 mm pad and the unit on neoprene pads on it, 32 mm: on grade, type 1.)
    expect(packagedStandAt(none, generic(), at({ x: 0, y: 0 }, false)))
      .toMatchObject({ kind: 'ground', elevationMm: 182, baseTopMm: 0, support: 'pad', isolation: 'neoprene-pad', invalidReason: null });
    expect(packagedStandAt(none, generic(), at({ x: 0, y: 0 }, true)).invalidReason).toMatch(/outside the building/);
    expect(packagedStandAt(none, packagedUnitModel(element('IntelliPak-20')), at({ x: 0, y: 0 }, false)).invalidReason).toMatch(/roof curb/);
  });
});

const element = (modelCode: string | null, overrides: Partial<HvacElement> = {}): HvacElement => {
  const spec = modelCode ? PACKAGED_UNIT_SPECIFICATIONS[modelCode]! : null;
  return {
    id: 'pk-1', type: 'packaged-ac', category: 'packaged-unit', position: { x: 0, y: 0 }, rotation: 0,
    width: spec?.casingMm.width ?? 2000, depth: spec?.casingMm.depth ?? 2200, height: spec?.casingMm.height ?? 1500,
    elevation: 3200, mountType: 'floor', label: 'PK-1', supplyZoneRatio: 0.5,
    properties: modelCode ? { modelCode, capacityKw: spec!.coolingKw } : { capacityKw: 60 },
    ...overrides,
  } as HvacElement;
};

describe('a packaged unit\'s geometry', () => {
  it('a side-discharge unit: the maker\'s front openings, two fans over the coil at the back, no curb', () => {
    const model = packagedUnitModel(element('50TJM-18'));
    expect(model.basis).toBe('maker');
    expect(model.configuration).toBe('horizontal');
    expect(model.curb).toBeNull();
    expect(model.openings.map((opening) => [opening.kind, opening.face, Math.round(opening.centre.x), opening.widthMm, opening.heightMm]))
      .toEqual([['supply', 'front', -586, 638, 898], ['return', 'front', 423, 850, 1000]]);
    expect(model.fans).toHaveLength(2);
    expect(model.fans.every((fan) => fan.y < 0 && fan.diameterMm === 762)).toBe(true);
  });

  it('a down-flow rooftop unit: its curb and openings in the base, its condenser fans at the far end', () => {
    const model = packagedUnitModel(element('IntelliPak-40'));
    expect(model.configuration).toBe('downflow');
    expect(model.curb).toMatchObject({ heightMm: 357 });
    expect(model.openings.every((opening) => opening.face === 'base')).toBe(true);
    expect(model.fans).toHaveLength(4);
    expect(model.fans.every((fan) => fan.y > 0)).toBe(true);
  });

  it('a unit with no maker data: a generic one of its size, its openings planning', () => {
    const model = packagedUnitModel(element(null));
    expect(model.basis).toBe('generic');
    expect(model.openings.every((opening) => opening.basis === 'planning' && opening.face === 'front')).toBe(true);
  });
});

describe('the library and the 3D body', () => {
  it('a library entry per model: placed on a roof or the ground, read by duct design as a ducted unit is', () => {
    const entries = DEFAULT_AC_EQUIPMENT_LIBRARY.filter((definition) => definition.type === 'packaged-ac');
    expect(entries).toHaveLength(Object.keys(PACKAGED_UNIT_SPECIFICATIONS).length);
    const tjm = entries.find((definition) => definition.defaultProperties?.modelCode === '50TJM-34')!;
    expect(tjm).toMatchObject({ category: 'packaged-units', equipmentCategory: 'packaged-unit', placementMode: 'packaged', widthMm: 2432, depthMm: 3098 });
    // 9,000 cfm = 4,248 L/s = 254.9 m³/min; 0.2–1.2 in. wg at 9,000 cfm with the standard drive.
    expect(tjm.defaultProperties).toMatchObject({ airflowM3min: { hi: 254.9 }, maxEspPa: 299 });
  });

  it('draws the casing, its condenser fans on top and, under it, its support', () => {
    const rooftop = element('IntelliPak-30');
    const mesh = buildHvacElementMesh(rooftop, { allElements: [rooftop] }) as THREE.Group;
    expect(mesh).toBeTruthy();
    const meshes: THREE.Mesh[] = [];
    mesh.traverse((child) => { if ((child as THREE.Mesh).isMesh) meshes.push(child as THREE.Mesh); });
    expect(meshes.length).toBeGreaterThan(8);
    // Something below the base (the curb, drawn as built: one merged mesh a material) and something over the top (the fans).
    const lowest = (child: THREE.Mesh) => {
      child.geometry.computeBoundingBox();
      return child.position.z + child.geometry.boundingBox!.min.z;
    };
    expect(meshes.some((child) => lowest(child) < -100)).toBe(true);
    expect(meshes.some((child) => child.name === 'packaged-support-sheet')).toBe(true);
    expect(meshes.some((child) => child.position.z > rooftop.height)).toBe(true);
  });
});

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
const footprint = (centre: Point2D, width: number, depth: number) => square(centre.x - width / 2, centre.y - depth / 2, centre.x + width / 2, centre.y + depth / 2);

describe('where a packaged unit stands', () => {
  const roof = building([roofSlab(square(0, 0, 20000, 12000))]);

  it('on a flat roof: its base at the roof\'s top, a down-flow unit\'s on its curb', () => {
    expect(packagedStandAt(roof, footprint({ x: 6000, y: 6000 }, 2200, 2400), { downflow: false, curbHeightMm: 0, insideRoom: true }))
      .toEqual({ kind: 'roof', elevationMm: 3200, roofTopMm: 3200, partId: 'roof-slab', invalidReason: null });
    expect(packagedStandAt(roof, footprint({ x: 10000, y: 6000 }, 2300, 7350), { downflow: true, curbHeightMm: 357, insideRoom: true }).elevationMm).toBe(3557);
  });

  it('not partly off the roof, not on a pitched roof', () => {
    expect(packagedStandAt(roof, footprint({ x: 19500, y: 6000 }, 2200, 2400), { downflow: false, curbHeightMm: 0, insideRoom: false }).invalidReason).toMatch(/Partly off the roof/);
    const pitched = building([pitchedRoof(square(0, 0, 10000, 8000))]);
    expect(packagedStandAt(pitched, footprint({ x: 5000, y: 4000 }, 2200, 2400), { downflow: false, curbHeightMm: 0, insideRoom: true }).invalidReason).toMatch(/flat roof/);
  });

  it('on the ground outside the building; not in a room; a down-flow unit only on a roof', () => {
    const none = building([]);
    expect(packagedStandAt(none, footprint({ x: 0, y: 0 }, 2200, 2400), { downflow: false, curbHeightMm: 0, insideRoom: false }))
      .toMatchObject({ kind: 'ground', elevationMm: 0, invalidReason: null });
    expect(packagedStandAt(none, footprint({ x: 0, y: 0 }, 2200, 2400), { downflow: false, curbHeightMm: 0, insideRoom: true }).invalidReason).toMatch(/outside the building/);
    expect(packagedStandAt(none, footprint({ x: 0, y: 0 }, 2300, 7350), { downflow: true, curbHeightMm: 357, insideRoom: false }).invalidReason).toMatch(/roof curb/);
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

  it('draws the casing, its condenser fans on top and, under a down-flow unit, its curb', () => {
    const rooftop = element('IntelliPak-30');
    const mesh = buildHvacElementMesh(rooftop, { allElements: [rooftop] }) as THREE.Group;
    expect(mesh).toBeTruthy();
    const meshes: THREE.Mesh[] = [];
    mesh.traverse((child) => { if ((child as THREE.Mesh).isMesh) meshes.push(child as THREE.Mesh); });
    expect(meshes.length).toBeGreaterThan(8);
    // Something below the base (the curb) and something over the top (the fans).
    expect(meshes.some((child) => child.position.z < 0)).toBe(true);
    expect(meshes.some((child) => child.position.z > rooftop.height)).toBe(true);
  });
});

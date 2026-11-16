// Split systems in the drawing (16 November 2026): the library's air handlers and condensing units, the air handler
// upright or on its side (its outlets, return, connections, drain, pad or trapeze turned with it), its duct collars,
// the condensing unit's compartment, coil, fans and valves, where each stands, their parts as built, the pairing and the
// arrangement switch, and the 3D bodies.
import type * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { resolveBuilding } from '../../../../building/buildingModel';
import { DEFAULT_AC_EQUIPMENT_LIBRARY, groupAcEquipmentByCategory } from '../../../../data/ac-equipment-library';
import { SPLIT_AIR_HANDLERS, SPLIT_CONDENSING_UNITS, SPLIT_SYSTEM_PAIRS } from '../../../../data/splitSystemSpecifications';
import type { BuildingPart, HvacElement, Point2D, Room, Wall } from '../../../../types';
import { isAirSystemUnit } from '../duct/airSystemUnits';
import { resolveLocalAirPorts } from '../duct/ductAirPorts';
import { packagedStandAt, packagedSupportChange, placedUnitSupport } from '../packaged/packagedPlacement';
import { roofClearanceMm } from '../packaged/packagedSupport';
import type { SupportPrimitive } from '../packaged/supportDetails';
import { buildHvacElementMesh } from '../three3d/buildHvacElementMesh';

import { airHandlerArrangementChange, HUNG_TOP_UNDER_SOFFIT_MM } from './splitArrangement';
import { nextSplitSystemTag, splitCounterpart, splitRepairUpdates, splitSystemTagForNew } from './splitPairing';
import { airHandlerDetailPrimitives, condensingUnitDetailPrimitives } from './splitUnitDetails';
import { airHandlerModel, condensingUnitModel, condensingUnitSupportUnit } from './splitUnitModel';

const definition = (id: string) => DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.id === id)!;

/** A unit placed from its library entry, at `position`, with `properties` over its defaults. */
const placed = (id: string, entryId: string, position: Point2D = { x: 0, y: 0 }, properties: Record<string, unknown> = {}): HvacElement => {
  const entry = definition(entryId);
  return {
    id, type: entry.type, category: entry.equipmentCategory, position, rotation: 0,
    width: entry.widthMm, depth: entry.depthMm, height: entry.heightMm, elevation: entry.elevationMm,
    mountType: entry.mountType, label: id, supplyZoneRatio: 0.5, properties: { ...entry.defaultProperties, ...properties },
  } as HvacElement;
};

const finitePrimitive = (primitive: SupportPrimitive): boolean => {
  const values: number[] = [];
  const walk = (value: unknown) => {
    if (typeof value === 'number') values.push(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(primitive);
  return values.every(Number.isFinite);
};
const materials = (primitives: readonly SupportPrimitive[]) => new Set(primitives.map((primitive) => primitive.material));

describe('the split systems in the library', () => {
  it('each pair\'s air handler and condensing unit, in their own toolbox group', () => {
    const group = groupAcEquipmentByCategory(DEFAULT_AC_EQUIPMENT_LIBRARY)['split-systems'];
    expect(group).toHaveLength(SPLIT_SYSTEM_PAIRS.length * 2);
    for (const pair of SPLIT_SYSTEM_PAIRS) {
      const indoor = definition(`split-ahu-${pair.indoor.toLowerCase()}`);
      const outdoor = definition(`split-cu-${pair.outdoor.toLowerCase()}`);
      expect(indoor).toMatchObject({ type: 'air-handler', equipmentCategory: 'split-system', placementMode: 'room', elevationMm: 182 });
      expect(outdoor).toMatchObject({ type: 'condensing-unit', equipmentCategory: 'split-system', placementMode: 'packaged', elevationMm: 0 });
      expect(indoor.defaultProperties).toMatchObject({ splitPairId: pair.id, splitArrangement: 'vertical', maxEspPa: SPLIT_AIR_HANDLERS[pair.indoor]!.maxEspPa.value });
      expect(outdoor.defaultProperties).toMatchObject({ splitPairId: pair.id, modelCode: pair.outdoor });
      expect([outdoor.widthMm, outdoor.depthMm, outdoor.heightMm]).toEqual(Object.values(SPLIT_CONDENSING_UNITS[pair.outdoor]!.casingMm));
    }
    // The air handler heads an air system (its ducts start from its collars); the condensing unit does not.
    expect(isAirSystemUnit({ type: 'air-handler' })).toBe(true);
    expect(isAirSystemUnit({ type: 'condensing-unit' })).toBe(false);
  });
});

describe('the air handler, upright and on its side', () => {
  // 40RUM07: 1254 wide, 719 deep, 1424 high; its fan outlet 466 x 407 at 541 from its left end; its return 1086 x 438
  // from 187 above its base.
  const upright = placed('ahu', 'split-ahu-40rum07');
  const hung = { ...upright, width: 1424, depth: 719, height: 1254, properties: { ...upright.properties, splitArrangement: 'horizontal' } };

  it('upright: the outlet on top, the return low in its front, the stubs on its right, the drain on its left, on its pad', () => {
    const model = airHandlerModel(upright);
    expect(model.casing).toEqual({ width: 1254, depth: 719, height: 1424 });
    expect(model.supplyOutlets).toEqual([{ kind: 'supply', centre: { x: -86, y: -115, z: 1424 }, normal: { x: 0, y: 0, z: 1 }, widthMm: 466, heightMm: 407 }]);
    expect(model.returnOpening).toMatchObject({ centre: { x: 0, y: 359.5, z: 406 }, widthMm: 1086, heightMm: 438 });
    expect(model.connections).toHaveLength(1);
    expect(model.connections[0]).toMatchObject({ liquid: { x: 627, z: 195 }, suction: { x: 627, z: 357 }, normal: { x: 1, y: 0, z: 0 } });
    expect(model.drain.centre.x).toBe(-627);
    // On a 150 mm pad with neoprene pads (32 mm): its base 182 mm above the floor, as the library places it.
    expect(model.support).toMatchObject({ kind: 'pad', heightMm: 182, isolation: { kind: 'neoprene-pad' } });
    expect(model.hangers).toEqual([]);
  });

  it('on its left side: its height along x, the outlet at its -x end, the stubs on top, hung on a trapeze beside it', () => {
    const model = airHandlerModel(hung);
    expect(model.casing).toEqual({ width: 1424, depth: 719, height: 1254 });
    expect(model.supplyOutlets[0]).toMatchObject({ centre: { x: -712, y: -115, z: 541 }, normal: { x: -1, y: 0, z: 0 }, widthMm: 407, heightMm: 466 });
    expect(model.returnOpening).toMatchObject({ centre: { x: 306, y: 359.5, z: 627 }, widthMm: 438, heightMm: 1086 });
    expect(model.connections[0]).toMatchObject({ liquid: { x: 517, z: 1254 }, normal: { z: 1 } });
    expect(model.support).toBeNull();
    // Two channels 150 in from its ends; the rods 70 beyond its sides.
    expect(model.trapeze.map((channel) => channel.x)).toEqual([-562, 562]);
    expect(model.hangers).toHaveLength(4);
    for (const rod of model.hangers) expect(Math.abs(rod.y)).toBeCloseTo(429.5, 6);
  });

  it('its duct collars: on top (the duct rises), at its end when hung; the return out of its front', () => {
    const top = resolveLocalAirPorts(upright);
    expect(top.source).toBe('measured');
    expect(top.ports.find((port) => port.kind === 'supply')).toMatchObject({ lip: { x: -86, y: -115, z: 1459 }, vertical: true, widthMm: 466, heightMm: 407 });
    expect(top.ports.find((port) => port.kind === 'return')).toMatchObject({ lip: { x: 0, y: 379.5, z: 406 }, normal: { x: 0, y: 1 }, widthMm: 1086, heightMm: 438 });
    const end = resolveLocalAirPorts(hung).ports.find((port) => port.kind === 'supply')!;
    expect(end).toMatchObject({ lip: { x: -747, y: -115, z: 541 }, normal: { x: -1, y: 0 }, widthMm: 407, heightMm: 466 });
    expect(end.vertical).toBeUndefined();
    // Two fan outlets (40RUM16) leave as one duct, from the plenum over both.
    const twin = resolveLocalAirPorts(placed('ahu-16', 'split-ahu-40rum16')).ports.filter((port) => port.kind === 'supply');
    expect(twin).toHaveLength(1);
    expect(twin[0]!.widthMm).toBeCloseTo((1521 + 233) - (666 - 233), 6);
  });

  it('set the other way about its centre: hung under the soffit, set upright again on its floor', () => {
    const at = { ...upright, position: { x: 1000, y: 1000 } };
    const change = airHandlerArrangementChange(at, 'horizontal', 3500)!;
    expect(change).toMatchObject({ width: 1424, depth: 719, height: 1254, position: { x: 915, y: 1000 }, elevation: 3500 - 1254 - HUNG_TOP_UNDER_SOFFIT_MM });
    expect(change.properties).toMatchObject({ splitArrangement: 'horizontal', packagedBaseTopMm: 0, splitHangSoffitMm: 3500 });
    expect(airHandlerArrangementChange(at, 'vertical', 3500)).toBeNull();
    const back = airHandlerArrangementChange({ ...at, ...change }, 'vertical', 3500)!;
    expect(back).toMatchObject({ width: 1254, depth: 719, height: 1424, position: { x: 1000, y: 1000 }, elevation: 182 });
    // Its pad changed for a skid: its base rides on the new support, on the same floor.
    const skid = packagedSupportChange(at, { kind: 'skid-footings' });
    expect(skid.elevation).toBe(placedUnitSupport({ ...at, properties: skid.properties })!.support.heightMm);
    expect(placedUnitSupport(hung)).toBeNull();
  });

  it('drawn as built: casing, collars, filters, copper and insulation; upright its pad, hung its rods to the structure', () => {
    const standing = airHandlerDetailPrimitives(upright);
    expect(standing.every(finitePrimitive)).toBe(true);
    for (const material of ['casing', 'casing-trim', 'supply-mouth', 'return-mouth', 'filter', 'copper', 'insulation', 'neoprene', 'concrete'] as const) {
      expect(materials(standing).has(material), material).toBe(true);
    }
    const hanging = airHandlerDetailPrimitives(hung, { rodTopMm: 2000 });
    expect(hanging.every(finitePrimitive)).toBe(true);
    expect(materials(hanging).has('concrete')).toBe(false);
    for (const material of ['galvanised', 'spring', 'powder', 'zinc'] as const) expect(materials(hanging).has(material), material).toBe(true);
    const rodTops = hanging.filter((primitive): primitive is Extract<SupportPrimitive, { shape: 'cylinder' }> => primitive.shape === 'cylinder' && primitive.radiusMm === 6)
      .map((rod) => rod.centre.z + rod.heightMm / 2);
    expect(rodTops).toHaveLength(4);
    for (const top of rodTops) expect(top).toBeCloseTo(2000, 6);
    // Its body lies where it lies: nothing of it past its casing by more than its stubs and collars.
    // (The hangers stand beside it, 429.5 out; the trapeze under it is galvanised.)
    const centreOf = (primitive: SupportPrimitive) => ('centre' in primitive ? primitive.centre : primitive.base);
    const body = hanging.filter((primitive) => primitive.material !== 'galvanised' && Math.abs(centreOf(primitive).y) < 400);
    for (const primitive of body) {
      const centre = centreOf(primitive);
      expect(Math.abs(centre.x), JSON.stringify(primitive)).toBeLessThanOrEqual(712 + 120);
      // (Its drain nipple comes out of its underside, lying on its left side.)
      expect(centre.z, JSON.stringify(primitive)).toBeGreaterThanOrEqual(-70);
      expect(centre.z, JSON.stringify(primitive)).toBeLessThanOrEqual(1254 + 150);
    }
  });
});

describe('the condensing unit', () => {
  it('its compartment at the valves\' end, the coil round the rest, its fans along its longer side', () => {
    // 38AUMZ07: 1161 x 1504; deeper than wide, so the compartment is at its front, the valves on its right in it.
    const deep = condensingUnitModel(placed('cu', 'split-cu-38aumz07'));
    expect(deep.compartment).toEqual({ axis: 'y', from: 331, to: 752 });
    expect(deep.coilFaces).toEqual(['left', 'right', 'back']);
    expect(deep.fans.map((fan) => [fan.x, fan.y])).toEqual([[0, -376], [0, 376]]);
    for (const valve of deep.valves) {
      expect(valve.suction.x).toBeCloseTo(580.5, 6);
      expect(valve.liquid.y).toBeGreaterThan(deep.compartment.from);
    }
    // 38AUMD16: 2157 x 1143, its valves on its left end: the compartment there (600 mm), the coil front, back and right.
    const wide = condensingUnitModel(placed('cu-16', 'split-cu-38aumd16'));
    expect(wide.compartment).toEqual({ axis: 'x', from: -1078.5, to: -478.5 });
    expect(wide.coilFaces).toEqual(['front', 'back', 'right']);
    expect(wide.valves).toHaveLength(2);
    // 38AUD25: four fans, two by two.
    expect(condensingUnitModel(placed('cu-25', 'split-cu-38aud25')).fans).toHaveLength(4);
  });

  it('stands as a packaged unit does: on a flat roof on plinths and a frame, restrained springs; on the ground on a pad', () => {
    const square = (x0: number, y0: number, x1: number, y1: number): Point2D[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
    const roofSlab = { id: 'roof-slab', kind: 'slab', name: 'Roof slab', source: { kind: 'drawn', points: square(0, 0, 20000, 12000) }, topMm: 3200, thicknessMm: 200, beams: null, edgeMm: 0, role: 'roof' } as BuildingPart;
    const roof = resolveBuilding([roofSlab], [] as Wall[], [] as Room[]);
    const unit = condensingUnitSupportUnit(placed('cu', 'split-cu-38aumz07'));
    expect(unit).toMatchObject({ configuration: 'free-standing', weight: { kg: 176, basis: 'published' } });
    const rule = roofClearanceMm(1161);
    expect(packagedStandAt(roof, unit, { centre: { x: 6000, y: 6000 }, rotationDeg: 0, insideRoom: true })).toMatchObject({
      kind: 'roof', support: 'plinths-frame', isolation: 'restrained-spring', supportHeightMm: rule, elevationMm: 3200 + rule, invalidReason: null,
    });
    const ground = resolveBuilding([], [] as Wall[], [] as Room[]);
    expect(packagedStandAt(ground, unit, { centre: { x: 0, y: 0 }, rotationDeg: 0, insideRoom: false })).toMatchObject({ kind: 'ground', support: 'pad', isolation: 'neoprene-pad' });
    expect(packagedStandAt(ground, unit, { centre: { x: 0, y: 0 }, rotationDeg: 0, insideRoom: true }).invalidReason).toMatch(/outside the building/);
    // Placed on the roof: its card's support is the roof's, its isolators loaded with its weight.
    const onRoof = placed('cu', 'split-cu-38aumz07', { x: 0, y: 0 }, { packagedStand: 'roof', packagedBaseTopMm: 3200 });
    const support = placedUnitSupport(onRoof)!;
    expect(support).toMatchObject({ configuration: 'free-standing', stand: 'roof' });
    expect(support.support.isolators.every((isolator) => isolator.loadKg !== null && isolator.ratedKg !== null && isolator.ratedKg >= isolator.loadKg)).toBe(true);
  });

  it('drawn as built: base rail, posts, coil behind louvres, fans with blades and guards, valves, its support', () => {
    const parts = condensingUnitDetailPrimitives(placed('cu', 'split-cu-38aumz07'));
    expect(parts.every(finitePrimitive)).toBe(true);
    for (const material of ['casing', 'casing-trim', 'coil', 'grille', 'copper', 'zinc', 'concrete', 'galvanised'] as const) {
      expect(materials(parts).has(material), material).toBe(true);
    }
    // Each fan's guard: five rings; the venturi a sixth.
    expect(parts.filter((primitive) => primitive.shape === 'ring')).toHaveLength(2 * 6);
  });
});

describe('the pairing', () => {
  const ahu = placed('ahu-1', 'split-ahu-40rum07', { x: 0, y: 0 }, { splitSystemTag: 'SS-1' });
  const far = placed('cu-far', 'split-cu-38aumz07', { x: 30000, y: 0 }, { splitSystemTag: 'SS-2' });

  it('a unit placed joins the nearest unpartnered match, else starts a system', () => {
    const cu = definition('split-cu-38aumz07');
    expect(splitSystemTagForNew([ahu], { type: cu.type, properties: cu.defaultProperties!, centre: { x: 8000, y: 0 } })).toBe('SS-1');
    // Not the maker's match (a 10 TR condensing unit for a 6 TR air handler): a system of its own.
    const other = definition('split-cu-38aumd12');
    expect(splitSystemTagForNew([ahu], { type: other.type, properties: other.defaultProperties!, centre: { x: 8000, y: 0 } })).toBe('SS-2');
    const partnered = [ahu, placed('cu-1', 'split-cu-38aumz07', { x: 9000, y: 0 }, { splitSystemTag: 'SS-1' })];
    expect(splitSystemTagForNew(partnered, { type: cu.type, properties: cu.defaultProperties!, centre: { x: 8000, y: 0 } })).toBe('SS-2');
    expect(nextSplitSystemTag(partnered)).toBe('SS-2');
    expect(splitCounterpart(ahu, partnered)?.id).toBe('cu-1');
  });

  it('re-paired: the unit takes its new partner\'s tag, the partner\'s old partner a system of its own', () => {
    const near = placed('cu-near', 'split-cu-38aumz07', { x: 9000, y: 0 }, { splitSystemTag: 'SS-1' });
    const other = placed('ahu-2', 'split-ahu-40rum07', { x: 29000, y: 0 }, { splitSystemTag: 'SS-2' });
    const scene = [ahu, near, far, other];
    // The far air handler paired with the near condensing unit: it takes SS-1, the first air handler gets SS-3.
    expect(splitRepairUpdates(scene, 'ahu-2', 'cu-near')).toEqual([
      { id: 'ahu-1', properties: { splitSystemTag: 'SS-3' } },
      { id: 'ahu-2', properties: { splitSystemTag: 'SS-1' } },
    ]);
    expect(splitRepairUpdates(scene, 'ahu-1', 'ahu-2')).toEqual([]);
  });
});

describe('the 3D bodies', () => {
  const meshesOf = (element: HvacElement) => {
    const group = buildHvacElementMesh(element, { allElements: [element] }) as THREE.Group;
    const meshes: THREE.Mesh[] = [];
    group.traverse((child) => { if ((child as THREE.Mesh).isMesh) meshes.push(child as THREE.Mesh); });
    return meshes;
  };

  it('a few merged meshes a unit, one a material', () => {
    const ahu = meshesOf(placed('ahu', 'split-ahu-40rum07'));
    expect(ahu.length).toBeGreaterThan(6);
    expect(ahu.every((mesh) => mesh.name.startsWith('split-air-handler-'))).toBe(true);
    const cu = meshesOf(placed('cu', 'split-cu-38aud25', { x: 0, y: 0 }, { packagedStand: 'roof' }));
    expect(cu.length).toBeGreaterThan(8);
    expect(new Set(cu.map((mesh) => mesh.name)).size).toBe(cu.length);
  });
});

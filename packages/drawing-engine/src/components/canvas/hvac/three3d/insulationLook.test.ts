/**
 * Insulation as it looks (docs/hvac-duct-insulation.md, part 4): in 3D a rubber box over every flange, a load-bearing
 * insert at every hanger, the rubber over a split, the part outdoors clad with its laps; no door drawn on a fire damper
 * (its door is a piece of its own beside it); on the plan the part outdoors at its own thickness, and its tag.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';
import { ductRunMeshes } from '../../hybrid/hybridDuctSegments';
import { resolveUnitAirPorts } from '../duct/ductAirPorts';
import { splitOrigin } from '../duct/ductBranchTargets';
import { ductWallsFromInputs, withActiveDuctBuilding, type DuctWall } from '../duct/ductBuilding';
import { buildDuctRunDraftElement, buildDuctRunSpecFromOrigin } from '../duct/ductDraft';
import { getDuctRunPlan, type DuctFabricationPlan } from '../duct/ductFabricationPlanner';
import { ductRunElementWithSpec } from '../duct/ductFollow';
import { flangeProjectionMm } from '../duct/ductInsulation';
import { buildDuctPlanPresentation, ductTagText } from '../duct/ductPlanPresentation';
import { resolveDuctSettings, type DuctDesignSettings } from '../duct/ductSettings';
import { getDuctSupportPlan } from '../duct/ductSupports';
import { buildDuctRunElement, readDuctRunSpec, type DuctRunSpec } from '../duct/ductTypes';
import { packagedDuctConnection } from '../duct/packagedDuctConnection';
import { upgradePackagedSupport } from '../packaged/packagedPlacement';

import { buildHvacElementMesh } from './buildHvacElementMesh';

const settings = resolveDuctSettings({ soffitMm: 3600 });
const BOX_VERTICES = 36;

function meshOf(run: HvacElement, scene: HvacElement[], with_: DuctDesignSettings = settings): THREE.Group {
  const group = buildHvacElementMesh(run, { allElements: scene, ductSettings: with_ })!;
  group.updateMatrixWorld(true);
  return group;
}
const box = (group: THREE.Object3D, name: string) => new THREE.Box3().setFromObject(group.getObjectByName(name)!);
const vertices = (group: THREE.Object3D, name: string) => (group.getObjectByName(name) as THREE.Mesh | undefined)?.geometry.getAttribute('position').count ?? 0;

/** A 6 m straight run, 600 × 300 at 2700, insulated or bare. */
function straight(construction: DuctRunSpec['construction']): HvacElement {
  return buildDuctRunElement({
    version: 1, service: 'supply', construction, path: [{ x: 0, y: 0, z: 2700 }, { x: 6000, y: 0, z: 2700 }], legs: [{ widthMm: 600, heightMm: 300 }],
    insulationThicknessMm: construction === 'gi-nbr' ? 25 : 0, pressureClassPa: null, jointSystem: null, start: { kind: 'open' }, end: { kind: 'end-cap' },
    nodeOverrides: {}, locked: false,
  }, { id: `run-${construction}`, label: 'Run' }) as HvacElement;
}

/** A packaged unit of the library's on its stand, centred at `centre`. */
function packaged(centre: Point2D, elevation: number, stand: 'roof' | 'ground'): HvacElement {
  const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === '50TJM-24')!;
  return upgradePackagedSupport({
    id: 'pk', type: 'packaged-ac', category: 'packaged-unit', position: { x: centre.x - definition.widthMm / 2, y: centre.y - definition.depthMm / 2 },
    rotation: 0, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation, mountType: 'floor',
    label: 'RTU-1', supplyZoneRatio: 0.5, properties: { ...definition.defaultProperties, packagedStand: stand },
  } as HvacElement);
}
const ROOM = { id: 'r', vertices: [{ x: 0, y: 0 }, { x: 12000, y: 0 }, { x: 12000, y: 8000 }, { x: 0, y: 8000 }] };

/** Its supply duct, out of the collar into the building and 3 m on, insulated: the connection as Auto route makes it. */
function packagedRun(unit: HvacElement, walls: DuctWall[]): HvacElement {
  const ports = resolveUnitAirPorts(unit);
  const port = ports.find((candidate) => candidate.kind === 'supply')!;
  const made = packagedDuctConnection({ unit, port, others: ports.filter((candidate) => candidate !== port), towards: null, soffitZ: 3600, floorZ: 3000,
    insulationMm: 25, settings, walls, rooms: [ROOM] });
  if (!made.ok) throw new Error(made.message);
  const end = made.connection.entry.lead!.path.at(-1)!;
  // (Straight on from where the connection ends, level with it.)
  const ahead = made.connection.entry.lead!.path.at(-2)!;
  const run = Math.hypot(end.x - ahead.x, end.y - ahead.y) > 1 ? { x: (end.x - ahead.x) / Math.hypot(end.x - ahead.x, end.y - ahead.y), y: (end.y - ahead.y) / Math.hypot(end.x - ahead.x, end.y - ahead.y) } : { x: 0, y: 1 };
  const spec = buildDuctRunSpecFromOrigin({ port: made.connection.entry, points: [{ x: end.x + run.x * 3000, y: end.y + run.y * 3000, z: end.z }], legSizes: [made.connection.section],
    end: 'end-cap', construction: 'gi-nbr', insulationThicknessMm: 25 });
  return buildDuctRunElement(spec, { id: 'supply', label: 'Supply' }) as HvacElement;
}

describe('in 3D', () => {
  it('a rubber box over every flange, the flange standing proud of the duct by its projection; none on a bare duct', () => {
    const run = straight('gi-nbr');
    const plan = getDuctRunPlan(run, [run], settings)!;
    const flanges = plan.joints.filter((joint) => joint.kind === 'flange' && flangeProjectionMm(joint.hardware) > 0);
    expect(flanges.length).toBeGreaterThan(1);
    const group = meshOf(run, [run]);
    expect(vertices(group, 'duct-flange-boxes')).toBe(flanges.length * 4 * BOX_VERTICES);
    const [joint] = flanges;
    const proud = flangeProjectionMm(joint!.hardware) + 25;
    expect(box(group, 'duct-flange-boxes').max.z).toBeCloseTo(joint!.centreZ + joint!.outerHeightMm / 2 + proud, 3);
    // (The duct's own rubber under it.)
    expect(box(group, 'duct-insulation').max.z).toBeCloseTo(joint!.centreZ + joint!.outerHeightMm / 2 + 25, 0);
    const bare = straight('gi-bare');
    expect(meshOf(bare, [bare]).getObjectByName('duct-flange-boxes')).toBeUndefined();
  });

  it('a load-bearing insert at every hanger of an insulated duct, a millimetre proud of its rubber; not in its outline', () => {
    const run = straight('gi-nbr');
    const plan = getDuctRunPlan(run, [run], settings)!;
    const hangers = getDuctSupportPlan(plan, [run], settings).hangers.filter((hanger) => hanger.insert && hanger.bar);
    expect(hangers.length).toBeGreaterThan(1);
    const group = meshOf(run, [run]);
    expect(vertices(group, 'duct-supports-inserts')).toBe(hangers.length * BOX_VERTICES);
    const inserts = box(group, 'duct-supports-inserts');
    expect(inserts.min.z).toBeCloseTo(hangers[0]!.supportZ - 1, 3);
    expect(inserts.max.z).toBeCloseTo(hangers[0]!.supportZ + 25 + 1, 3);
    const root = new THREE.Group();
    root.add(group);
    expect(ductRunMeshes(root, run.id).map((mesh) => mesh.name)).not.toContain('duct-supports-inserts');
    const bare = straight('gi-bare');
    expect(meshOf(bare, [bare]).getObjectByName('duct-supports-inserts')).toBeUndefined();
  });

  it('the rubber over a split too', () => {
    const unit: HvacElement = {
      id: 'fdum', type: 'ducted-ac', position: { x: 1000, y: 2000 }, rotation: 0, width: 1084, depth: 697, height: 300,
      elevation: 2600, mountType: 'ceiling', label: 'FDUM22', supplyZoneRatio: 0.5, properties: { modelCode: 'FDUM22KXE6F-W' },
    };
    const supply = resolveUnitAirPorts(unit).find((port) => port.kind === 'supply')!;
    const plain = buildDuctRunDraftElement({ port: supply, points: [{ x: supply.lip.x, y: supply.lip.y - 3000 }] }, 'trunk');
    const trunk = { ...plain, properties: buildDuctRunElement({ ...readDuctRunSpec(plain)!, construction: 'gi-nbr', insulationThicknessMm: 25, end: { kind: 'split', style: 'y' } }).properties! };
    const origin = splitOrigin(trunk, settings, { side: 1, style: 'y', vcd: false }, { widthMm: 300, heightMm: 164 })!;
    const start = (origin as { point: Point2D }).point;
    const branch = buildDuctRunDraftElement({ origin, points: [{ x: start.x + 1500, y: start.y }], legSizes: [{ widthMm: 300, heightMm: 164 }] }, 'b1');
    const group = meshOf(trunk, [unit, trunk, branch]);
    const metal = box(group, 'duct-metal');
    const skin = box(group, 'duct-insulation');
    // To the split's outlet, where the branch begins.
    expect(metal.max.x).toBeCloseTo(start.x, 3);
    expect(skin.max.x).toBeGreaterThan(start.x - 2);
  });

  it("outdoors: cladding at 40 mm with its laps, split where the duct goes into the building; inside, the black rubber at 25", () => {
    // A ground unit beside the building: out of its collar, up beside the wall and in through it.
    const unit = packaged({ x: 6000, y: -4000 }, 0, 'ground');
    const wall = (id: string, from: Point2D, to: Point2D) => ({ id, startPoint: from, endPoint: to, thickness: 200, baseZ: 0, topZ: 3600 });
    const walls = ductWallsFromInputs([wall('w-n', { x: 0, y: 0 }, { x: 12000, y: 0 }), wall('w-e', { x: 12000, y: 0 }, { x: 12000, y: 8000 }),
      wall('w-s', { x: 12000, y: 8000 }, { x: 0, y: 8000 }), wall('w-w', { x: 0, y: 8000 }, { x: 0, y: 0 })]);
    const run = packagedRun(unit, walls);
    const { plan, group } = withActiveDuctBuilding(walls, [ROOM], () => ({ plan: getDuctRunPlan(run, [unit, run], settings)!, group: meshOf(run, [unit, run]) }));
    expect(plan.outdoor).toMatchObject({ thicknessMm: 40 });
    const entry = plan.penetrations.find((penetration) => penetration.unitEntry)!;
    const clad = box(group, 'duct-cladding');
    const skin = box(group, 'duct-insulation');
    // The wall's outer face is at y = -100 (200 thick on y = 0): cladding outside it, the black rubber inside.
    expect(clad.max.y).toBeCloseTo(-100, 0);
    expect(skin.min.y).toBeGreaterThan(-100 - 1);
    // A clad box over each flange outdoors (one just outside the wall reaches half its 2 × 30 + 100 mm into it, hidden).
    const outdoorFlanges = plan.joints.filter((joint) => joint.kind === 'flange' && joint.stationMm < plan.outdoor!.toStationMm && flangeProjectionMm(joint.hardware) > 0);
    expect(vertices(group, 'duct-cladding-boxes')).toBe(outdoorFlanges.length * 4 * BOX_VERTICES);
    expect(entry.fromStationMm).toBeCloseTo(plan.outdoor!.toStationMm, 6);
    // The riser beside the wall: 40 mm of rubber and the cladding on its sheet.
    const riser = plan.pieces.find((piece) => piece.vertical && piece.kind === 'straight')!;
    const sheet = riser.sheetThicknessMm ?? 1;
    expect(clad.max.z).toBeGreaterThan(riser.endCentreZ);
    expect(clad.min.x).toBeCloseTo(riser.start.x - riser.widthMm / 2 - sheet - 40 - 1, 0);
    // Its laps a little proud of it, every 500 mm up the riser and along the duct to it.
    expect(box(group, 'duct-cladding-laps').min.x).toBeCloseTo(riser.start.x - riser.widthMm / 2 - sheet - 40 - 1 - 1.5, 0);
    // The boxes over its flanges: the flange's projection proud of the cladding.
    expect(box(group, 'duct-cladding-boxes').min.x).toBeCloseTo(riser.start.x - riser.widthMm / 2 - sheet - 30 - 40 - 1, 0);
  });

  it('a fire damper: its casing band, no door drawn on it (its door is a piece of its own, beside it)', () => {
    const unit: HvacElement = {
      id: 'fdum', type: 'ducted-ac', position: { x: 0, y: 0 }, rotation: 0, width: 1084, depth: 697, height: 300,
      elevation: 2600, mountType: 'ceiling', label: 'FDUM22', supplyZoneRatio: 0.5, properties: { modelCode: 'FDUM22KXE6F-W' },
    };
    const lip = resolveUnitAirPorts(unit).find((port) => port.kind === 'supply')!.lip;
    const element = buildDuctRunDraftElement({ port: resolveUnitAirPorts(unit).find((port) => port.kind === 'supply')!, points: [{ x: lip.x, y: lip.y - 5000 }] }, 'run');
    const run = ductRunElementWithSpec(element, { ...readDuctRunSpec(element)! });
    const policy = resolveDuctSettings({ fireDamperPolicy: 'all' });
    const centre = { x: lip.x, y: lip.y - 2500 };
    const walls: DuctWall[] = [{ id: 'w1', a: { x: centre.x - 2000, y: centre.y }, b: { x: centre.x + 2000, y: centre.y }, thicknessMm: 200, baseZ: 0, topZ: 3000,
      structural: true, material: 'brick' }];
    const { plan, group } = withActiveDuctBuilding(walls, [], () => ({ plan: getDuctRunPlan(run, [unit, run], policy)!, group: meshOf(run, [unit, run], policy) }));
    expect(plan.pieces.filter((piece) => piece.kind === 'fire-damper')).toHaveLength(1);
    const accessories = box(group, 'duct-accessories');
    // The band: 60 mm along the duct at the wall.
    expect(accessories.max.y - accessories.min.y).toBeCloseTo(60, 0);
  });
});

describe('on the plan', () => {
  it('the part outdoors drawn at its own thickness; its drop and a tag on it say so, the tags indoors do not', () => {
    const unit = packaged({ x: 6000, y: 3000 }, 3800, 'roof');
    const run = packagedRun(unit, []);
    const plan: DuctFabricationPlan = getDuctRunPlan(run, [unit, run], settings)!;
    expect(plan.outdoor).toMatchObject({ thicknessMm: 40 });
    expect(ductTagText(plan)).toMatch(/ · NBR 25 · /);
    expect(ductTagText(plan, plan.spec.legs[0], undefined, true)).toMatch(/ · NBR 40 clad · /);
    const presentation = buildDuctPlanPresentation(plan);
    expect(presentation.tags.filter((tag) => / clad/.test(tag.text))).toEqual([]);
    // The drop over the roof, outdoors: clad; the one through the roof into the building: clad above it.
    const drops = presentation.risers.map((riser) => riser.label);
    expect(drops.filter((label) => / · NBR 40 clad$/.test(label))).toHaveLength(1);
    expect(drops.filter((label) => / · NBR 40 clad above the roof$/.test(label))).toHaveLength(1);
    const outlines = presentation.insulationOutlines;
    const pieces = plan.pieces.filter((piece) => piece.kind !== 'connector' && piece.kind !== 'fire-damper');
    const across = (index: number) => {
      const piece = pieces[index]!;
      const n = { x: -piece.direction.y, y: piece.direction.x };
      const reach = outlines[index]!.map((point) => (point.x - piece.start.x) * n.x + (point.y - piece.start.y) * n.y);
      return Math.max(...reach) - Math.min(...reach) - Math.max(piece.widthMm, piece.endWidthMm) - 2 * (piece.sheetThicknessMm ?? 1);
    };
    const outside = pieces.findIndex((piece) => !piece.vertical && piece.stationEndMm <= plan.outdoor!.toStationMm && piece.kind !== 'flex');
    const inside = pieces.findIndex((piece) => !piece.vertical && piece.kind === 'straight' && piece.stationStartMm >= plan.outdoor!.toStationMm);
    expect(across(outside)).toBeCloseTo(80, 0);
    expect(across(inside)).toBeCloseTo(50, 0);
  });
});

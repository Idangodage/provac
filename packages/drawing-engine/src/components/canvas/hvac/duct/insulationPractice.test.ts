/**
 * Insulation as it is put on (docs/hvac-duct-insulation.md, part 3): the thickness from the air round the duct, the
 * part outdoors and its cladding, pins, glued ends, the check of a sheet too thin, the parts list and its cost, the
 * cutting list and the work sheet.
 */
import { describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';
import { upgradePackagedSupport } from '../packaged/packagedPlacement';

import { insulationLines } from './ductAccessories';
import { resolveUnitAirPorts } from './ductAirPorts';
import { buildDuctBom } from './ductBom';
import { ductWallsFromInputs } from './ductBuilding';
import { buildDuctRunSpecFromOrigin } from './ductDraft';
import { priceDuctPlans } from './ductEconomics';
import { planDuctRunSpec, type DuctFabricationPlan, type DuctPiece } from './ductFabricationPlanner';
import { ductLegs } from './ductGeometry';
import { insulationTakeoff, pieceOutside } from './ductInsulation';
import { resolveDuctSettings, type DuctDesignSettings } from './ductSettings';
import { getDuctSupportPlan } from './ductSupports';
import type { DuctLeg, DuctPoint3, DuctRunSpec } from './ductTypes';
import { ductBoxesOf } from './ductVolumes';
import { dryStockMm, insulationAirText, insulationThicknessFor } from './insulationDesign';
import { insulationCuttingList, insulationCuttingListToCsv, insulationQuantities, insulationWorkSheet } from './insulationSheet';
import { packagedDuctConnection } from './packagedDuctConnection';

const settings = resolveDuctSettings({ soffitMm: 3600 });
const straightRun = (section: DuctLeg, extra: Partial<DuctRunSpec> = {}, path: DuctPoint3[] = [{ x: 0, y: 0, z: 2700 }, { x: 6000, y: 0, z: 2700 }]): DuctRunSpec => ({
  version: 1, service: 'supply', construction: 'gi-nbr', path, legs: path.slice(1).map(() => ({ ...section })), insulationThicknessMm: 25,
  pressureClassPa: null, jointSystem: null, start: { kind: 'open' }, end: { kind: 'end-cap' }, nodeOverrides: {}, locked: false, ...extra,
});
const plan = (spec: DuctRunSpec, with_: Partial<DuctDesignSettings> = {}, scene: HvacElement[] = []): DuctFabricationPlan =>
  planDuctRunSpec('run', spec, { settings: { ...settings, ...with_ }, scene });

describe('the thickness', () => {
  it("the project's for its service, never less than keeps it dry; outdoors, never under 40 mm", () => {
    expect([insulationThicknessFor('supply', settings), insulationThicknessFor('return', settings)]).toEqual([25, 19]);
    expect([insulationThicknessFor('supply', settings, 'outdoors'), insulationThicknessFor('return', settings, 'outdoors')]).toEqual([40, 40]);
    // A damper ceiling space (90 %): the supply needs 40 mm to stay dry, and takes it.
    const damp = resolveDuctSettings({ insulationVoidRhPercent: 90 });
    expect([dryStockMm('supply', damp), insulationThicknessFor('supply', damp)]).toEqual([40, 40]);
    // Colder supply air wants more; a cooler space, less.
    expect(dryStockMm('supply', resolveDuctSettings({ insulationSupplyAirC: 8 }))).toBe(25);
    expect(dryStockMm('supply', resolveDuctSettings({ insulationVoidTempC: 24, insulationVoidRhPercent: 60 }))).toBe(13);
    expect(insulationAirText('supply', settings)).toBe('28 °C, 80 % round a 13 °C supply duct');
    // A run with no thickness of its own takes the same; a bare one would, on the unit's list of what its ducts may want.
    expect(plan(straightRun({ widthMm: 600, heightMm: 300 }, { insulationThicknessMm: 0 }), { insulationVoidRhPercent: 90 }).insulationMm).toBe(40);
    const bare = plan(straightRun({ widthMm: 600, heightMm: 300 }, { construction: 'gi-bare', insulationThicknessMm: 0 }));
    expect(insulationLines('supply', [bare], damp).map((line) => [line.carried, line.thicknessMm])).toEqual([[false, 40]]);
  });

  it('a sheet too thin to keep the duct dry is said, a warning', () => {
    const thin = (with_: Partial<DuctDesignSettings>) => plan(straightRun({ widthMm: 600, heightMm: 300 }), with_).issues.filter((issue) => issue.code === 'DU_INSULATION_THIN');
    expect(thin({})).toEqual([]);
    const said = thin({ insulationVoidRhPercent: 90 });
    expect(said.map((issue) => [issue.severity, issue.message])).toEqual([['warning', '25 mm of insulation sweats here (28 °C, 90 % round a 13 °C supply duct): 40 mm keeps it dry.']]);
    expect(thin({ insulationVoidRhPercent: 98 })[0]!.message).toMatch(/^No sheet keeps this duct dry/);
    // Bare is a choice, not a fault of the rubber's.
    expect(plan(straightRun({ widthMm: 600, heightMm: 300 }, { construction: 'gi-bare', insulationThicknessMm: 0 }), { insulationVoidRhPercent: 90 }).issues
      .filter((issue) => issue.code === 'DU_INSULATION_THIN')).toEqual([]);
  });
});

describe('the takeoff', () => {
  it('pins under a duct bottom wider than 600 mm, at most 600 mm apart', () => {
    // ASHRAE's "bottom duct panels more than 24 in. wide": the duct's own width, not its rubber's (a 600 duct takes none).
    expect([500, 600].map((widthMm) => plan(straightRun({ widthMm, heightMm: 300 })).insulation!.pins)).toEqual([0, 0]);
    // 1200 wide: a row down its middle (600 mm from each side), every 600 mm along the 6 m; 1250: two rows.
    const along = plan(straightRun({ widthMm: 1200, heightMm: 400 })).pieces.filter((piece) => piece.kind === 'straight')
      .reduce((sum, piece) => sum + Math.max(1, Math.ceil(piece.lengthMm / 600)), 0);
    expect(plan(straightRun({ widthMm: 1200, heightMm: 400 })).insulation!.pins).toBe(along);
    expect(plan(straightRun({ widthMm: 1250, heightMm: 400 })).insulation!.pins).toBe(2 * along);
    // A round duct has no flat underside.
    expect(plan(straightRun({ widthMm: 800, heightMm: 800, diameterMm: 800 })).insulation!.pins).toBe(0);
  });

  it('ends glued down where the rubber stops: an open end, and beside a fitting that stays bare', () => {
    expect(plan(straightRun({ widthMm: 600, heightMm: 300 })).insulation!).toMatchObject({ ends: 0, endsM: 0 });
    const open = plan(straightRun({ widthMm: 600, heightMm: 300 }, { end: { kind: 'open' } })).insulation!;
    expect(open.ends).toBe(1);
    // Round the rubber's outside: 2 (W + H + 4 sheets) + 8 t.
    expect(open.endsM).toBeGreaterThan((2 * (600 + 300) + 8 * 25) / 1000);
    expect(open.endsM).toBeLessThan((2 * (600 + 300) + 8 * 25 + 20) / 1000);
  });

  it('listed: the pins and the ends glued down; a bare duct, none of it', () => {
    const wide = plan(straightRun({ widthMm: 1200, heightMm: 400 }, { end: { kind: 'open' } }));
    const bom = buildDuctBom([wide], [getDuctSupportPlan(wide, [], settings)]);
    expect(wide.insulation!.pins).toBeGreaterThan(0);
    expect(bom.find((row) => row.description.startsWith('Insulation pin'))!.quantity).toBe(wide.insulation!.pins);
    expect(bom.find((row) => row.description.startsWith('Insulation end'))!.quantity).toBeCloseTo(Math.round(wide.insulation!.endsM * 100) / 100, 6);
    expect(bom.some((row) => row.description.startsWith('Aluminium cladding'))).toBe(false);
    const bare = plan(straightRun({ widthMm: 1200, heightMm: 400 }, { construction: 'gi-bare', insulationThicknessMm: 0, end: { kind: 'open' } }));
    expect(buildDuctBom([bare], [getDuctSupportPlan(bare, [], settings)]).filter((row) => row.category === 'Insulation')).toEqual([]);
  });

  it('the part outdoors at its own thickness, clad, with its laps', () => {
    const run = plan(straightRun({ widthMm: 600, heightMm: 300 }));
    const indoors = insulationTakeoff(run, 25, settings);
    const half = insulationTakeoff(run, 25, settings, { toStationMm: 3000, thicknessMm: 40 });
    expect(indoors.outdoor).toBeNull();
    expect(half.byThickness.map((row) => row.thicknessMm)).toEqual([25, 40]);
    expect(half.areaM2).toBeGreaterThan(indoors.areaM2);
    expect(half.outdoor!.thicknessMm).toBe(40);
    // 3 m of the duct under 40 mm: round the rubber's outside, 2 (W + H) + 8 × 40 on the sheet's outside, and 10 % laps
    // (its two flanges' boxes on top); more than the sheet, which is measured at its mid-plane.
    const outside = pieceOutside(run.pieces.find((piece) => piece.kind === 'straight')!);
    const girth = 2 * (outside.w + outside.h) + 8 * 40;
    expect(half.outdoor!.claddingM2).toBeGreaterThan(girth * 3000 * 1.1 / 1e6);
    expect(half.outdoor!.claddingM2).toBeLessThan(girth * 3400 * 1.1 / 1e6);
    expect(half.outdoor!.claddingM2 / half.outdoor!.areaM2).toBeGreaterThan(1.15);
  });
});

/** A rooftop unit on its frame (packagedDucts.test.ts): out of its side collar over the roof, then down through a curb of its own. */
function rooftopRun(construction: DuctRunSpec['construction']): { run: DuctFabricationPlan; unit: HvacElement } {
  const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === '50TJM-24')!;
  const centre: Point2D = { x: 6000, y: 3000 };
  const unit = upgradePackagedSupport({
    id: 'pk', type: 'packaged-ac', category: 'packaged-unit', position: { x: centre.x - definition.widthMm / 2, y: centre.y - definition.depthMm / 2 },
    rotation: 0, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation: 3800, mountType: 'floor',
    label: 'RTU-1', supplyZoneRatio: 0.5, properties: { ...definition.defaultProperties, packagedStand: 'roof' },
  } as HvacElement);
  const ports = resolveUnitAirPorts(unit);
  const port = ports.find((candidate) => candidate.kind === 'supply')!;
  const made = packagedDuctConnection({ unit, port, others: ports.filter((candidate) => candidate !== port), towards: null, soffitZ: 3600, floorZ: 3000,
    insulationMm: 25, settings, walls: [], rooms: [{ id: 'r', vertices: [{ x: 0, y: 0 }, { x: 12000, y: 0 }, { x: 12000, y: 8000 }, { x: 0, y: 8000 }] }] });
  if (!made.ok) throw new Error(made.message);
  const lead = made.connection.entry.lead!;
  // (Level with the drop's foot, as packagedDucts.test.ts: a 50 mm step there would be a leg too short for its fittings.)
  const spec = buildDuctRunSpecFromOrigin({ port: made.connection.entry, points: [{ x: lead.path[3]!.x, y: lead.path[3]!.y + 3000, z: 3000 }],
    legSizes: [made.connection.section], end: 'end-cap', construction, insulationThicknessMm: construction === 'gi-nbr' ? 25 : 0 });
  return { run: planDuctRunSpec('run', spec, { settings, scene: [unit] }), unit };
}

describe("a rooftop unit's duct", () => {
  it('outdoors to its curb: 40 mm and clad; through its curb, an opening for the thicker rubber', () => {
    const { run } = rooftopRun('gi-nbr');
    const bare = rooftopRun('gi-bare').run;
    expect(bare.outdoor).toBeNull();
    expect(run.outdoor).not.toBeNull();
    const roof = run.roofPenetrations![0]!;
    expect(roof.within).toBe('own-curb');
    // Out of the collar, along the roof and down to the roof's top: the part outdoors.
    const pieceUnder = run.pieces.find((piece) => piece.stationStartMm > run.outdoor!.toStationMm + 1)!;
    expect(pieceUnder).toBeTruthy();
    expect(run.outdoor!.thicknessMm).toBe(40);
    expect(run.insulation!.outdoor!.claddingM2).toBeGreaterThan(1);
    expect(run.insulation!.byThickness.map((row) => row.thicknessMm)).toEqual([25, 40]);
    // The opening for its rubber: 40 mm a side, not 25.
    const sheet = run.pieces.find((piece) => piece.legIndex === roof.legIndex)!.sheetThicknessMm ?? 1;
    expect(roof.outerWidthMm).toBeCloseTo(roof.widthMm + 2 * (sheet + 40), 6);
    // Priced with its cladding; listed.
    const supports = [getDuctSupportPlan(run, [], settings)];
    const bom = buildDuctBom([run], supports);
    expect(bom.find((row) => row.description.startsWith('Aluminium cladding'))!.quantity).toBeCloseTo(Math.round(run.insulation!.outdoor!.claddingM2 * 100) / 100, 6);
    expect(bom.filter((row) => row.description === 'NBR (elastomeric) sheet, incl. waste').map((row) => row.size)).toEqual(['25 mm', '40 mm']);
    const cost = priceDuctPlans([run], settings);
    const priced = run.insulation!.areaWithWasteM2 * settings.econInsulationPerM2 + run.insulation!.outdoor!.claddingM2 * settings.econCladdingPerM2;
    expect(cost.insulation).toBeCloseTo(priced, 6);
    // The same on the unit's list of what its ducts carry.
    expect(insulationLines('supply', [run], settings)).toEqual([expect.objectContaining({ carried: true, thicknessMm: 25, cost: expect.closeTo(priced, 6) })]);
    // Outdoors to where the drop meets the roof's top.
    const legs = ductLegs(run.spec);
    const before = legs.slice(0, roof.legIndex).reduce((sum, leg) => sum + leg.lengthMm, 0);
    expect(run.outdoor!.toStationMm).toBeCloseTo(before + legs[roof.legIndex]!.startCentreZ - roof.roofTopZ, 6);
    // Cut at 40 outdoors, 25 inside; the work sheet's outdoor step with its cladding.
    const cuts = insulationCuttingList([run]);
    expect(new Set(cuts.filter((row) => row.outdoors).map((row) => row.thicknessMm))).toEqual(new Set([40]));
    expect(new Set(cuts.filter((row) => !row.outdoors).map((row) => row.thicknessMm))).toEqual(new Set([25]));
    const quantities = insulationQuantities([run], supports);
    expect(quantities.outdoor).toEqual({ thicknessMm: 40, claddingM2: run.insulation!.outdoor!.claddingM2 });
    expect(insulationWorkSheet(quantities, settings)).toContain('10. Outdoors: 40 mm, then aluminium cladding');
    // As the clash check sees it: 40 mm round the duct outdoors, 25 inside.
    const boxes = ductBoxesOf(run);
    const skinOf = (piece: DuctPiece) => {
      const box = boxes.find((entry) => entry.mark === piece.mark)!;
      return (box.halfWidth + box.halfHeight - (Math.max(piece.widthMm, piece.endWidthMm) + Math.max(piece.heightMm, piece.endHeightMm)) / 2) / 2 - (piece.sheetThicknessMm ?? 1);
    };
    const straights = run.pieces.filter((piece) => piece.kind === 'straight');
    expect(skinOf(straights.find((piece) => piece.stationEndMm <= run.outdoor!.toStationMm)!)).toBeCloseTo(40, 6);
    expect(skinOf(straights.find((piece) => piece.stationStartMm >= run.outdoor!.toStationMm)!)).toBeCloseTo(25, 6);
  });

  it('a ground unit beside the building: outdoors up to the wall, and the opening in it for 40 mm', () => {
    const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === '50TJM-24')!;
    const unit = upgradePackagedSupport({
      id: 'pk', type: 'packaged-ac', category: 'packaged-unit', position: { x: 6000 - definition.widthMm / 2, y: -4000 - definition.depthMm / 2 },
      rotation: 0, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation: 0, mountType: 'floor',
      label: 'RTU-1', supplyZoneRatio: 0.5, properties: { ...definition.defaultProperties, packagedStand: 'ground' },
    } as HvacElement);
    const wall = (id: string, from: Point2D, to: Point2D) => ({ id, startPoint: from, endPoint: to, thickness: 200, baseZ: 0, topZ: 3600 });
    const walls = ductWallsFromInputs([wall('w-n', { x: 0, y: 0 }, { x: 12000, y: 0 }), wall('w-e', { x: 12000, y: 0 }, { x: 12000, y: 8000 }),
      wall('w-s', { x: 12000, y: 8000 }, { x: 0, y: 8000 }), wall('w-w', { x: 0, y: 8000 }, { x: 0, y: 0 })]);
    const rooms = [{ id: 'r', vertices: [{ x: 0, y: 0 }, { x: 12000, y: 0 }, { x: 12000, y: 8000 }, { x: 0, y: 8000 }] }];
    const ports = resolveUnitAirPorts(unit);
    const port = ports.find((candidate) => candidate.kind === 'supply')!;
    const made = packagedDuctConnection({ unit, port, others: ports.filter((candidate) => candidate !== port), towards: null, soffitZ: 3600, floorZ: 3000,
      insulationMm: 25, settings, walls, rooms });
    if (!made.ok) throw new Error(made.message);
    const end = made.connection.entry.lead!.path.at(-1)!;
    const spec = buildDuctRunSpecFromOrigin({ port: made.connection.entry, points: [{ x: end.x, y: end.y + 3000, z: end.z }], legSizes: [made.connection.section],
      end: 'end-cap', construction: 'gi-nbr', insulationThicknessMm: 25 });
    const run = planDuctRunSpec('run', spec, { settings, scene: [unit], building: { walls, rooms } });
    expect(run.status).toBe('ok');
    const entry = run.penetrations.find((penetration) => penetration.unitEntry)!;
    expect(run.outdoor).toEqual({ toStationMm: entry.fromStationMm, thicknessMm: 40 });
    const sheet = run.pieces.find((piece) => piece.legIndex === entry.legIndex)!.sheetThicknessMm ?? 1;
    expect(entry.outerWidthMm).toBeCloseTo(entry.widthMm + 2 * (sheet + 40), 6);
    expect(run.insulation!.outdoor!.claddingM2).toBeGreaterThan(1);
    // Side by side at the collars, outdoors: 100 mm between the two ducts' rubber at 40 mm (the return's too, 19 inside).
    const other = ports.find((candidate) => candidate.kind === 'return')!;
    const back = packagedDuctConnection({ unit, port: other, others: ports.filter((candidate) => candidate !== other), towards: null, soffitZ: 3600, floorZ: 3000,
      insulationMm: 19, settings, walls, rooms });
    if (!back.ok) throw new Error(back.message);
    const apart = Math.abs((other.lip.x - port.lip.x) * -port.normal.y + (other.lip.y - port.lip.y) * port.normal.x);
    expect(apart - (made.connection.section.widthMm + back.connection.section.widthMm) / 2 - 2 * 40).toBeGreaterThanOrEqual(100);
  });
});

describe('the cutting list and the work sheet', () => {
  const run = plan(straightRun({ widthMm: 600, heightMm: 300 }, { end: { kind: 'open' } }));
  const rows = insulationCuttingList([run], () => 'Supply duct');

  it('every straight cut as Armacell gives it: bottom W + 5, sides H + 5 + t, top W + 5 + 2t', () => {
    const straights = rows.filter((row) => row.piece === 'Straight');
    expect(straights.length).toBe(run.pieces.filter((piece) => piece.kind === 'straight').length);
    const [first] = straights;
    const sheet = run.pieces.find((piece) => piece.kind === 'straight')!.sheetThicknessMm!;
    const w = Math.round(600 + 2 * sheet);
    const h = Math.round(300 + 2 * sheet);
    expect(first!.sheets.map((cut) => [cut.name, cut.count, cut.acrossMm])).toEqual([['bottom', 1, w + 5], ['sides', 2, h + 5 + 25], ['top', 1, w + 5 + 50]]);
    expect(first!.sheets.every((cut) => cut.alongMm === first!.lengthMm)).toBe(true);
    // A round straight: one wrap.
    const round = insulationCuttingList([plan(straightRun({ widthMm: 400, heightMm: 400, diameterMm: 400 }))])[0]!;
    expect(round.sheets.map((cut) => cut.name)).toEqual(['wrap']);
    const csv = insulationCuttingListToCsv(rows);
    expect(csv.split('\n')[0]).toBe('Run,Mark,Piece,Outside size (mm),Length (mm),Thickness (mm),Bottom (mm),Sides (mm),Top (mm),Wrap (mm),Area (m2),Where');
    expect(csv.split('\n')).toHaveLength(rows.length + 1);
  });

  it('the work sheet: the steps in order, with the drawing’s own quantities', () => {
    const supports = getDuctSupportPlan(run, [], settings);
    const quantities = insulationQuantities([run], [supports]);
    expect(quantities.runs).toBe(1);
    expect(quantities.ends).toBe(1);
    expect(quantities.flangeBoxes).toBe(run.insulation!.flangeBands);
    expect(quantities.inserts).toBe(supports.hangers.filter((hanger) => hanger.insert).length);
    expect(quantities.inserts).toBeGreaterThan(0);
    const text = insulationWorkSheet(quantities, settings, 'Hall');
    const steps = text.split('\n').filter((line) => /^\d+\. /.test(line)).map((line) => line.split(':')[0]);
    expect(steps).toEqual(['1. Before', '2. Cut from the cutting list', '3. Glue', '4. Lay', '5. Pins', '6. Flanges', '7. Hangers', '8. Ends', '9. Left free', '10. Outdoors', '11. Before start-up']);
    expect(text).toContain(`${quantities.flangeBoxes} flanges`);
    expect(text).toContain(`${quantities.inserts} load-bearing inserts`);
    expect(text).toContain('5. Pins: none needed');
    expect(text).toContain('10. Outdoors: no duct runs outdoors.');
    expect(text).toContain('cured 36 hours');
    expect(text.split('\n')[0]).toBe('Hall: work sheet');
    expect(insulationWorkSheet(insulationQuantities([], []), settings)).toBe('Duct insulation: no duct in the drawing carries insulation.');
  });
});

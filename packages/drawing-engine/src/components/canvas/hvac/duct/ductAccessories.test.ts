/**
 * A unit's accessories in the review (step 3 B of docs/hvac-route-quality.md): the insulation its ducts carry, the access
 * door beside each fire damper Auto route places (drawn, listed and priced once), and the silencer advised, never placed,
 * where the rooms are quiet. The two rooms are ductCrossRoom.test.ts's: a ducted unit serving its own room and one beyond
 * a partition.
 */
import { describe, expect, it } from 'vitest';

import type { HvacElement, Point2D } from '../../../../types';

import { ductUnitAccessories, quietRoom, type DuctUnitAccessories } from './ductAccessories';
import { accessoryLines, placeholderRates } from './ductAccessoryText';
import { resolveUnitAirPorts } from './ductAirPorts';
import { planAutoRouteDucts, type AutoRouteDuctResult } from './ductAutoRoute';
import { buildDuctBom } from './ductBom';
import { tapOrigin } from './ductBranchTargets';
import { ductRoomsFromRooms, ductWallsFromInputs, withActiveDuctBuilding, type DuctWallInput } from './ductBuilding';
import { designCriteriaSettings } from './ductDesignCriteria';
import { buildDuctRunDraftElement } from './ductDraft';
import { priceDuctPlans } from './ductEconomics';
import { planDuctRun, type DuctFabricationPlan } from './ductFabricationPlanner';
import { insulationTakeoff } from './ductInsulation';
import { FITTING_LOSS_COEFFICIENTS } from './ductPressure';
import { DEFAULT_DUCT_SETTINGS, resolveDuctSettings, type DuctDesignSettings } from './ductSettings';
import { velocityMs, velocityPressurePa } from './ductSizing';
import { getDuctSupportPlan } from './ductSupports';
import { terminalEnvelope, typicalTerminalSpec } from './ductTerminals';
import { readDuctRunSpec, roundLeg, type DuctLeg } from './ductTypes';
import { doorsBesideDampers } from './fireDamperDoors';

const unit: HvacElement = {
  id: 'unit', type: 'ducted-ac', position: { x: 0, y: 0 }, rotation: 0, width: 1084, depth: 697, height: 300, elevation: 2400, mountType: 'ceiling',
  label: 'FDUM22', supplyZoneRatio: 0.5, properties: { modelCode: 'FDUM22KXE6F-W' },
};
const port = resolveUnitAirPorts(unit).find((entry) => entry.kind === 'supply')!;
const { lip } = port;
const ahead = (distance: number, across = 0): Point2D => ({ x: lip.x + across, y: lip.y - distance });
const partitionY = lip.y - 2500;
const [xMin, xMax, yTop, yBottom] = [lip.x - 3500, lip.x + 3500, lip.y + 2000, lip.y - 7000];
const wall = (id: string, a: Point2D, b: Point2D, thickness: number, extra: Partial<DuctWallInput> = {}): DuctWallInput => ({
  id, startPoint: a, endPoint: b, thickness, baseZ: 0, topZ: 3000, structural: thickness >= 200, ...extra,
});
const walls: DuctWallInput[] = [
  wall('north', { x: xMin, y: yTop }, { x: xMax, y: yTop }, 200), wall('south', { x: xMin, y: yBottom }, { x: xMax, y: yBottom }, 200),
  wall('west', { x: xMin, y: yBottom }, { x: xMin, y: yTop }, 200), wall('east', { x: xMax, y: yBottom }, { x: xMax, y: yTop }, 200),
  wall('partition', { x: xMin, y: partitionY }, { x: xMax, y: partitionY }, 100, { material: 'partition' }),
];
const rooms = [
  { id: 'A', name: 'A', vertices: [{ x: xMin + 100, y: partitionY + 50 }, { x: xMax - 100, y: partitionY + 50 }, { x: xMax - 100, y: yTop - 100 }, { x: xMin + 100, y: yTop - 100 }] },
  { id: 'B', name: 'B', vertices: [{ x: xMin + 100, y: yBottom + 100 }, { x: xMax - 100, y: yBottom + 100 }, { x: xMax - 100, y: partitionY - 50 }, { x: xMin + 100, y: partitionY - 50 }] },
];
function diffuser(id: string, at: Point2D, owned = false): HvacElement {
  const spec = typicalTerminalSpec('square-4way', 200);
  const envelope = terminalEnvelope(spec);
  return {
    id, type: 'diffuser', rotation: 180, position: { x: at.x - envelope.widthMm / 2, y: at.y - envelope.depthMm / 2 },
    width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: 2400, mountType: 'ceiling',
    label: id.toUpperCase(), supplyZoneRatio: 0.5, properties: { terminal: spec, ...(owned ? { airSystem: { unitId: unit.id } } : {}) },
  };
}
const inA = diffuser('sd-a', ahead(1400, 1600));
const inB = diffuser('sd-b', ahead(4500), true);
const scene = [unit, inA, inB];

const route = (settings: DuctDesignSettings): AutoRouteDuctResult => planAutoRouteDucts(scene, { supply: true, return: false }, {
  settings, shape: 'optimal', fanSpeed: 'hi', rebuildExisting: false, scope: 'drawing', walls, rooms,
});
const unitOf = (result: AutoRouteDuctResult) => result.units.find((entry) => entry.unitId === unit.id)!;
/** The proposal's runs as planned in the building, and the drawing they are in. */
function plansOf(result: AutoRouteDuctResult, settings: DuctDesignSettings): { plans: DuctFabricationPlan[]; drawing: HvacElement[] } {
  const updated = new Map(result.terminalUpdates.map((element) => [element.id, element]));
  const drawing = [...scene.map((element) => updated.get(element.id) ?? element), ...result.elementsToAdd];
  const building = { walls: ductWallsFromInputs(walls), rooms: ductRoomsFromRooms(rooms as never) };
  return { drawing, plans: result.elementsToAdd.map((run) => planDuctRun(run, { settings, scene: drawing, building })!) };
}

describe('the access door beside each fire damper Auto route places', () => {
  it('is drawn and listed, priced once, and said', { timeout: 240_000 }, () => {
    const settings = resolveDuctSettings({ soffitMm: 3000, fireDamperPolicy: 'all' });
    const result = route(settings);
    const own = unitOf(result);
    expect(own.status).toBe('designed');
    const { plans, drawing } = plansOf(result, settings);
    expect(plans.flatMap((plan) => plan.pieces).filter((piece) => piece.kind === 'fire-damper')).toHaveLength(1);
    expect(plans.flatMap((plan) => [...doorsBesideDampers(plan).keys()])).toEqual(['partition:0']);
    expect(result.elementsToAdd.flatMap((run) => readDuctRunSpec(run)!.inline ?? []).map((item) => item.kind)).toEqual(['access-door']);
    expect(plans.flatMap((plan) => plan.issues).filter((issue) => issue.severity === 'error')).toEqual([]);
    const rows = buildDuctBom(plans).filter((row) => row.description.startsWith('Access door'));
    expect(rows.map((row) => [row.category, row.quantity])).toEqual([['Accessories', 1]]);
    expect(own.accessories!.doors).toEqual({ drawn: 1, byHand: 0, cost: settings.econAccessDoorEach });
    expect(own.notes.some((note) => note.startsWith('The supply duct passes through a wall: a sleeve, a fire damper with its access door (see'))).toBe(true);
    // The unit's installed cost is that of the ducts as they are proposed, the door among them.
    const hangers = plans.flatMap((plan) => getDuctSupportPlan(plan, drawing, settings).hangers);
    const straps = hangers.filter((hanger) => hanger.kind === 'strap').length;
    expect(own.firstCost).toBeCloseTo(withActiveDuctBuilding([], [], () => priceDuctPlans(plans, settings, hangers.length - straps, straps).total), 0);
  });

  it('none where the policy puts no damper', { timeout: 240_000 }, () => {
    const own = unitOf(route(resolveDuctSettings({ soffitMm: 3000 })));
    expect(own.accessories!.doors).toBeNull();
    expect(own.notes.some((note) => note.startsWith('The supply duct passes through a wall: a sleeve, no fire dampers'))).toBe(true);
  });
});

describe('the insulation the ducts carry', () => {
  it('by service: its thickness, its area and what it costs', { timeout: 240_000 }, () => {
    const settings = resolveDuctSettings({ soffitMm: 3000, defaultConstruction: 'gi-nbr' });
    const result = route(settings);
    const [line, ...rest] = unitOf(result).accessories!.insulation;
    expect(rest).toEqual([]);
    expect(line).toMatchObject({ service: 'supply', carried: true, thicknessMm: settings.nbrSupplyThicknessMm });
    const { plans } = plansOf(result, settings);
    expect(line!.areaM2).toBeCloseTo(plans.reduce((sum, plan) => sum + (plan.insulation?.areaWithWasteM2 ?? 0), 0), 6);
    expect(line!.cost).toBeCloseTo(priceDuctPlans(plans, settings).insulation, 6);
  });

  it('bare duct (the default of new runs): said, with what insulating it would take, which is not in the unit’s cost', { timeout: 240_000 }, () => {
    const settings = resolveDuctSettings({ soffitMm: 3000 });
    const result = route(settings);
    const [line, ...rest] = unitOf(result).accessories!.insulation;
    expect(rest).toEqual([]);
    expect(line).toMatchObject({ service: 'supply', carried: false, thicknessMm: 25 });
    const { plans } = plansOf(result, settings);
    expect(plans.every((plan) => plan.insulation === null)).toBe(true);
    expect(line!.areaM2).toBeCloseTo(plans.reduce((sum, plan) => sum + insulationTakeoff(plan, 25, settings).areaWithWasteM2, 0), 6);
    expect(priceDuctPlans(plans, settings).insulation).toBe(0);
  });
});

describe('a silencer, advised where the rooms are quiet', () => {
  it('which rooms: RC 35 or quieter for any unit, RC 40 under a large one; none where no target is set', () => {
    const ducted = { type: 'ducted-ac' } as const;
    const rooftop = { type: 'packaged-ac' } as const;
    const at = (room: string) => ({ room, location: 'suspended' }) as Parameters<typeof quietRoom>[0];
    expect(quietRoom(at('conference'), ducted)).toEqual({ room: 'Conference room', rc: 30 });
    expect(quietRoom(at('ward'), ducted)).toMatchObject({ rc: 35 });
    expect(quietRoom(at('open-office'), ducted)).toBeNull();
    expect(quietRoom(at('open-office'), rooftop)).toMatchObject({ rc: 40 });
    expect(quietRoom(at('open-office'), { type: 'air-handler' })).toMatchObject({ rc: 40 });
    expect(quietRoom(at('laboratory'), rooftop)).toBeNull();
    expect(quietRoom(null, rooftop)).toBeNull();
  });

  it('for a conference room: said with its reason, and nothing of it placed', { timeout: 240_000 }, () => {
    const result = route(resolveDuctSettings({ soffitMm: 3000, ...designCriteriaSettings({ room: 'conference', location: 'suspended' }) }));
    const own = unitOf(result);
    expect(own.accessories!.silencers).toEqual([expect.objectContaining({ service: 'supply', room: 'Conference room', rc: 30 })]);
    expect(result.elementsToAdd.flatMap((run) => readDuctRunSpec(run)!.inline ?? [])).toEqual([]);
    expect(unitOf(route(resolveDuctSettings({ soffitMm: 3000, ...designCriteriaSettings({ room: 'open-office', location: 'suspended' }) }))).accessories!.silencers).toEqual([]);
  });

  const settings = resolveDuctSettings({});
  const S = (along: number, across = 0): Point2D => ({ x: lip.x + across, y: lip.y - along });
  const main = (lengthMm: number, section: DuctLeg = { widthMm: 600, heightMm: 300 }, across = 0) => buildDuctRunDraftElement(
    { port, points: across ? [S(lengthMm), S(lengthMm, across)] : [S(lengthMm)], legSizes: across ? [section, section] : [section] }, 'm');
  const adviceOf = (runs: HvacElement[], mainPlan = planDuctRun(runs[0]!, { settings, scene: [unit, ...runs] })!): DuctUnitAccessories['silencers'][number] =>
    ductUnitAccessories(unit, [{ service: 'supply', runs, plans: [mainPlan] }], {
      criteria: { room: 'conference', location: 'suspended' }, airflowM3h: 1800, scene: [unit, ...runs], settings,
    }).silencers[0]!;

  it('the usual length in the main after the collar, at its rate and its pressure', () => {
    const fits = adviceOf([main(6000)]).fits!;
    expect(fits).toMatchObject({ runId: 'm', lengthMm: 900, section: { widthMm: 600, heightMm: 300 } });
    expect(fits.cost).toBeCloseTo(settings.econAttenuatorEach * ((2 * 900) / (Math.PI * 200)), 6);
    expect(fits.pressurePa).toBeCloseTo(FITTING_LOSS_COEFFICIENTS.attenuatorSplitter * velocityPressurePa(velocityMs({ widthMm: 600, heightMm: 300 }, 1800)), 6);
    // On the main, ahead of the collar, as far along as it says.
    expect(fits.point.x).toBeCloseTo(lip.x, 0);
    expect(lip.y - fits.point.y).toBeCloseTo(fits.fromCollarMm + 450, 0);
    expect(adviceOf([main(6000, roundLeg(400))]).fits!.pressurePa).toBeCloseTo(FITTING_LOSS_COEFFICIENTS.attenuatorPodded * velocityPressurePa(velocityMs(roundLeg(400), 1800)), 6);
  });

  it('before the first branch: shorter where that leaves less room, none where it leaves none', () => {
    const withBranch = (stationMm: number, across = 0) => {
      const run = main(6000, undefined, across);
      const origin = tapOrigin(run, settings, { legIndex: 0, stationMm, side: 1, style: 'spin-in', vcd: true }, roundLeg(200))!;
      if (origin.kind !== 'tap') throw new Error('expected a take-off');
      const branch = buildDuctRunDraftElement({ origin, points: [{ x: origin.point.x + origin.direction.x * 900, y: origin.point.y + origin.direction.y * 900 }], legSizes: [roundLeg(200)] }, 'b');
      return adviceOf([run, branch], planDuctRun(run, { settings, scene: [unit, run, branch] })!);
    };
    const first = adviceOf([main(6000)]).fits!.fromCollarMm;
    expect(withBranch(4000).fits!.lengthMm).toBe(900);
    const shorter = withBranch(Math.round(first) + 850).fits;
    expect(shorter?.lengthMm).toBe(600);
    expect(shorter!.fromCollarMm + 600).toBeLessThan(first + 850);
    expect(withBranch(Math.round(first) + 350).fits).toBeNull();
    // (Nor in the straights past it, where a second leg has room.)
    expect(withBranch(4000, 5000).fits).not.toBeNull();
    expect(withBranch(Math.round(first) + 350, 5000).fits).toBeNull();
  });
});

describe('their words in the review', () => {
  const figures = { maxEspPa: 120, requiredEspPa: 80 };
  const fits = { runId: 'm', lengthMm: 900, section: { widthMm: 600, heightMm: 300 }, fromCollarMm: 1180, point: { x: 0, y: 0 }, pressurePa: 22.4, cost: 1031 };
  const accessories: DuctUnitAccessories = {
    insulation: [{ service: 'supply', carried: true, thicknessMm: 25, areaM2: 1180.4, cost: 2120 }],
    doors: { drawn: 2, byHand: 0, cost: 90 },
    silencers: [{ service: 'supply', room: 'Conference room', rc: 30, fits }],
  };

  it('a line each: what, why and what it costs; only advice for the silencer', () => {
    const lines = accessoryLines(accessories, figures);
    expect(lines.map((line) => [line.kind, line.title, line.cost, line.advice])).toEqual([
      ['insulation', 'Insulation, supply', 2120, false], ['access-door', '2 access doors', 90, false], ['silencer', 'Silencer, supply: may be needed', 1031, true],
    ]);
    expect(lines[0]!.detail).toBe('25 mm on its ducts, 1,180 m² with waste.');
    expect(lines[1]!.detail).toBe('Beside each fire damper, to inspect and reset it.');
    expect(lines[2]!.detail).toBe('Conference room (RC 30) is a quiet room, and the unit has no sound data. '
      + 'A 900 mm one fits its 600×300 main, 1.2 m from the collar: about 22 Pa of the 40 Pa its fan has left. Not placed: ask the maker for the sound data first.');
  });

  it('bare ducts: why they may want insulation, and what it would take', () => {
    const bare = (service: 'supply' | 'return') => accessoryLines({ insulation: [{ service, carried: false, thicknessMm: 25, areaM2: 118.2, cost: 2120 }], doors: null, silencers: [] }, figures)[0]!;
    expect(bare('supply')).toMatchObject({ title: 'Insulation, supply: none', cost: 2120, advice: true });
    expect(bare('supply').detail).toBe('Bare: cool ducts sweat in a ceiling void, and their air warms on the way. 25 mm NBR would take 118 m², not in the cost above. '
      + 'Set it in Properties, Systems, Ducts, "New runs", and route again.');
    expect(bare('return').detail).toContain('in a void that is not cooled they pick up heat');
  });

  it('a door to set by hand, a silencer that fits nowhere, a fan with too little left', () => {
    const one = (doors: DuctUnitAccessories['doors']) => accessoryLines({ insulation: [], doors, silencers: [] }, figures)[0]!;
    expect(one({ drawn: 0, byHand: 1, cost: 45 })).toMatchObject({ title: 'Access door', detail: 'Beside the fire damper, to inspect and reset it. To set by hand: no clear straight beside the damper.' });
    expect(one({ drawn: 1, byHand: 2, cost: 135 }).detail).toBe('Beside each fire damper, to inspect and reset it. 2 to set by hand: no clear straight beside the dampers.');
    const silencer = (entry: Partial<DuctUnitAccessories['silencers'][number]>, unitFigures = figures) =>
      accessoryLines({ insulation: [], doors: null, silencers: [{ ...accessories.silencers[0]!, ...entry }] }, unitFigures)[0]!;
    expect(silencer({ fits: null })).toMatchObject({ cost: null, advice: true });
    expect(silencer({ fits: null }).detail).toContain('None fits: no straight of 600 mm is free in its main before the first branch.');
    expect(silencer({}, { maxEspPa: 100, requiredEspPa: 90 }).detail).toContain('about 22 Pa, more than the 10 Pa its fan has left.');
    expect(silencer({}, { maxEspPa: null as never, requiredEspPa: 90 }).detail).toContain('from the collar: about 22 Pa. Not placed');
    expect(silencer({ room: 'Open-plan office', rc: 40 }).detail).toMatch(/^Open-plan office \(RC 40\) under a large unit, which has no sound data/);
    expect(silencer({ fits: { ...fits, section: roundLeg(400) } }).detail).toContain('its Ø400 main');
  });

  it('placeholder rates said until the project’s are in', () => {
    const lines = accessoryLines(accessories, figures);
    expect(placeholderRates(lines, DEFAULT_DUCT_SETTINGS, DEFAULT_DUCT_SETTINGS)).toBe(true);
    expect(placeholderRates(lines, { ...DEFAULT_DUCT_SETTINGS, econInsulationPerM2: 20, econAccessDoorEach: 60, econAttenuatorEach: 250 }, DEFAULT_DUCT_SETTINGS)).toBe(false);
    expect(placeholderRates([], DEFAULT_DUCT_SETTINGS, DEFAULT_DUCT_SETTINGS)).toBe(false);
  });
});

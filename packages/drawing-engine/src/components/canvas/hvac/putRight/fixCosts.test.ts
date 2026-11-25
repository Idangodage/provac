/**
 * What the assistant's two ways out of a void too shallow cost to build, and which it offers first (step 3 A of
 * docs/hvac-route-quality.md), on the user's open space of 19 November (a 1,282 m² room under one roof slab, its
 * diffusers flush in a 300 mm void). The routing that follows each way is otherOption.test.ts's; here runs stand in as
 * plain results.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { applyScenarioCommand } from '../../../../building/buildingCommands';
import { resolveBuilding } from '../../../../building/buildingModel';
import { planCeilingMove } from '../../../../building/ceilingMove';
import { polygonsArea } from '../../../../building/polygon2d';
import { useSmartDrawingStore } from '../../../../store';
import type { BuildingPart, HvacElement, Room, Wall } from '../../../../types';
import rooftopRoom from '../__fixtures__/users-rooftop-room.json';
import { about } from '../duct/ductEconomics';
import { DEFAULT_DUCT_SETTINGS, ductDesignSettingsKey, resolveDuctSettings, savedDuctSettings } from '../duct/ductSettings';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import { firstCeilingWay, LOWEST_ROOM_MM, recommendedFirst } from './ceilingWays';
import { copyWorkspace } from './drawingWorkspace';
import { fixCost, fixCostDetail, fixCostText, lowerWork, raiseWork, workCost } from './fixCosts';
import type { TestedFixes } from './putRightController';
import { applyPutRightFixes, type PutRightChange } from './putRightFixes';

const SETTINGS = useSmartDrawingStore.getState().ductSettings;
afterEach(() => useSmartDrawingStore.setState({ hvacElements: [], rooms: [], walls: [], buildingParts: [], ductSettings: SETTINGS } as never));

const UNIT = '1795037570516-vnoac57yt';
const base = rooftopRoom as unknown as { hvacElements: HvacElement[]; buildingParts: BuildingPart[]; walls: Wall[]; rooms: Room[] } & Record<string, unknown>;

/** The room, its diffusers flush with the ceiling; `up`: the slab, the ceiling and what hangs from them that much higher (mm). */
function drawTheRoom({ up = 0, settings = {} as Record<string, unknown>, more = [] as HvacElement[] } = {}): void {
  const hvacElements = base.hvacElements.map((element) => (element.type === 'diffuser' ? { ...element, elevation: 2600 + up } : element.id === UNIT ? { ...element, elevation: element.elevation + up } : element));
  useSmartDrawingStore.setState({
    ...base, selectedIds: [], hvacElements: [...hvacElements, ...more], ductSettings: { ...SETTINGS, ...settings },
    buildingParts: base.buildingParts.map((part) => (part.kind === 'slab' ? { ...part, topMm: part.topMm + up } : part.kind === 'ceiling' ? { ...part, levelMm: part.levelMm + up } : part)),
    walls: base.walls.map((wall) => ({ ...wall, properties3D: { ...wall.properties3D, height: (wall.properties3D?.height ?? 2900) + up } })),
  } as never);
}
const diffuserIds = () => useSmartDrawingStore.getState().hvacElements.filter((element) => element.type === 'diffuser').map((element) => element.id);
const short = (unitId: string, tag: string, terminalIds: readonly string[], soffitMm: number, neededSoffitMm: number) => ({
  unitId, unitLabel: tag, tag, status: 'kept', services: [], runIds: [], notes: [], diagnostics: [], terminalIds,
  ceiling: { floorAtTerminals: true, terminalIds: [] },
  advice: [{ kind: 'raise-soffit', soffitMm, neededSoffitMm, message: `The void over ${tag} is too shallow.` }],
});
const runOf = (units: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) => ({
  services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: false }, refrigerant: null, condensate: null, clashes: [], issues: [],
  ducts: { elementsToAdd: [], removeElementIds: [], terminalUpdates: [], issues: [], units }, ...extra,
}) as unknown as UnifiedAutoRouteResult;
const oneShort = (up = 0, by = 460) => runOf([short(UNIT, 'DU-1', diffuserIds(), 2900 + up, 2900 + up + by)]);
const drawing = () => { const { hvacElements, buildingParts, walls, rooms } = useSmartDrawingStore.getState(); return { hvacElements, buildingParts, walls, rooms }; };
const rates = () => useSmartDrawingStore.getState().ductSettings;
const fixes = (result: UnifiedAutoRouteResult, ceiling: 'raise' | 'lower', ws = copyWorkspace()) =>
  applyPutRightFixes(result, new Set(), () => undefined, { workspace: ws, ceiling, kinds: new Set(['raise', 'lower-ceiling']) });

describe('the rates', () => {
  it('are in the settings, default where a drawing has none, kept in range, and change no duct design', () => {
    expect(resolveDuctSettings().econSlabRaisePerM2).toBe(DEFAULT_DUCT_SETTINGS.econSlabRaisePerM2);
    expect(savedDuctSettings({ sectionLengthMm: 1200 }).econCeilingPerM2).toBe(DEFAULT_DUCT_SETTINGS.econCeilingPerM2);
    expect(resolveDuctSettings({ econSlabRaisePerM2: 12.5, econCeilingPerM2: -4 })).toMatchObject({ econSlabRaisePerM2: 12.5, econCeilingPerM2: 0 });
    const one = resolveDuctSettings();
    expect(ductDesignSettingsKey({ ...one, econSlabRaisePerM2: 99, econCeilingPerM2: 99 })).toBe(ductDesignSettingsKey(one));
  });
});

describe('what a change builds, and its price', () => {
  it('a slab raised: the floor under it, every 100 mm it goes up', () => {
    drawTheRoom();
    const state = useSmartDrawingStore.getState();
    const slab = resolveBuilding(state.buildingParts, state.walls, state.rooms).slabs[0]!;
    const work = raiseWork(state, { partId: slab.part.id, what: 'roof slab', topMm: 3050 + 460 })!;
    expect(work.areaM2).toBeGreaterThan(1282);
    expect(work.areaM2).toBeLessThan(1320);
    expect(work).toMatchObject({ what: 'roof slab', riseMm: 460, toMm: 3510 });
    expect(workCost(work, SETTINGS)).toMatchObject({ rate: 8, placeholder: true });
    expect(workCost(work, SETTINGS).cost).toBeCloseTo(8 * work.areaM2 * 4.6, 6);
  });

  it('without its projection past the walls (no room is under that), and by a rate of the project’s own', () => {
    drawTheRoom();
    const state = useSmartDrawingStore.getState();
    const plain = resolveBuilding(state.buildingParts, state.walls, state.rooms).slabs[0]!;
    const projecting = state.buildingParts.map((part) => (part.kind === 'slab' ? { ...part, edgeMm: 900 } : part));
    const work = raiseWork({ ...state, buildingParts: projecting }, { partId: plain.part.id, what: 'roof slab', topMm: 3150 })!;
    expect(work.areaM2).toBeCloseTo(plain.areaM2, 3);
    const own = workCost(work, { ...SETTINGS, econSlabRaisePerM2: 11 });
    expect(own).toMatchObject({ rate: 11, placeholder: false });
    expect(own.cost).toBeCloseTo(11 * plain.areaM2, 6);
  });

  it('a roof: its outline on the plan, not its slope', () => {
    drawTheRoom();
    const state = useSmartDrawingStore.getState();
    const parts = applyScenarioCommand('clay-roof-board', [], state.walls, state.rooms, { wallTopMm: 2900, ceilingMm: 2600 }).add!;
    const roof = resolveBuilding(parts, state.walls, state.rooms).roofs[0]!;
    const work = raiseWork({ ...state, buildingParts: parts }, { partId: roof.part.id, what: 'roof', topMm: roof.part.wallPlateMm + 250 })!;
    const plan = polygonsArea(roof.geometry.outlines.map((ring) => [ring])) / 1e6;
    expect(work.areaM2).toBeCloseTo(plan, 6);
    expect(work.areaM2).toBeLessThan(roof.geometry.slopeAreaM2);
    expect(work.riseMm).toBeCloseTo(250, 6);
    expect(workCost(work, SETTINGS).cost).toBeCloseTo(8 * plan * 2.5, 4);
  });

  it('a ceiling hung again: its own area', () => {
    drawTheRoom();
    const state = useSmartDrawingStore.getState();
    const ceiling = resolveBuilding(state.buildingParts, state.walls, state.rooms).ceilings[0]!;
    const work = lowerWork(state, { partId: ceiling.part.id, toMm: 2140 })!;
    expect(work).toMatchObject({ what: 'ceiling', riseMm: null, toMm: 2140 });
    expect(work.areaM2).toBeCloseTo(1282.5, 1);
    expect(workCost(work, SETTINGS)).toMatchObject({ rate: 20, placeholder: true });
    expect(workCost(work, SETTINGS).cost).toBeCloseTo(20 * work.areaM2, 6);
  });

  it('settings saved before the rates were there: the defaults, never a cost that is no number; a part not there: none', () => {
    drawTheRoom();
    const state = useSmartDrawingStore.getState();
    const ceiling = resolveBuilding(state.buildingParts, state.walls, state.rooms).ceilings[0]!;
    const work = lowerWork(state, { partId: ceiling.part.id, toMm: 2140 })!;
    expect(workCost(work, {})).toMatchObject({ rate: 20, placeholder: true });
    expect(workCost(work, { econCeilingPerM2: Number.NaN }).cost).toBeCloseTo(20 * work.areaM2, 6);
    expect(lowerWork(state, { partId: 'gone', toMm: 2140 })).toBeNull();
    expect(raiseWork(state, { partId: ceiling.part.id, what: 'slab', topMm: 4000 })).toBeNull();
  });

  it('each fix carries its own: the slab raised, or the ceiling lowered', () => {
    drawTheRoom();
    const [raise] = fixes(oneShort(), 'raise');
    expect(raise!.kind).toBe('raise');
    expect(raise!.work).toMatchObject({ what: 'roof slab', riseMm: 460, toMm: 3510 });
    const [lower] = fixes(oneShort(), 'lower');
    expect(lower!.kind).toBe('lower-ceiling');
    expect(lower!.work).toMatchObject({ what: 'ceiling', toMm: 2140 });
  });
});

describe('two units short under one slab, or over one ceiling', () => {
  const pair = () => {
    const unit = base.hvacElements.find((element) => element.id === UNIT)!;
    drawTheRoom({ more: [{ ...unit, id: 'unit-2', position: { x: unit.position.x + 12000, y: unit.position.y } }] });
    const ids = diffuserIds();
    const half = Math.floor(ids.length / 2);
    return runOf([short(UNIT, 'DU-1', ids.slice(0, half), 2900, 3300), short('unit-2', 'DU-2', ids.slice(half), 2900, 3250)]);
  };
  const levels = (ws: ReturnType<typeof copyWorkspace>) => ws.drawing().buildingParts.map((part) => (part.kind === 'slab' ? part.topMm : part.kind === 'ceiling' ? part.levelMm : 0));

  it('the slab goes up once, by what the shortest of void needs, for both', () => {
    const result = pair();
    const ws = copyWorkspace();
    const changes = fixes(result, 'raise', ws);
    expect(changes).toHaveLength(1);
    expect(levels(ws)).toEqual([3450, 2600]);
    expect(changes[0]!.unitIds).toEqual([UNIT, 'unit-2']);
    expect(changes[0]!.elementIds).toEqual([UNIT, 'unit-2']);
    expect(changes[0]!.why).toContain('The void over DU-1 is too shallow.');
    expect(changes[0]!.why).toContain('The void over DU-2 is too shallow.');
    expect(changes[0]!.work).toMatchObject({ riseMm: 400 });
  });

  it('the ceiling comes down once, by what the shortest of void needs, for both', () => {
    const result = pair();
    const ws = copyWorkspace();
    const changes = fixes(result, 'lower', ws);
    expect(changes).toHaveLength(1);
    expect(levels(ws)).toEqual([3050, 2200]);
    expect(changes[0]!.unitIds).toEqual([UNIT, 'unit-2']);
    expect(changes[0]!.title).toContain('for DU-1 and DU-2');
  });
});

/** A fix as its test left it: what it changed, and a run that routed everything (or not) with so many faults. */
function tested(change: Partial<PutRightChange> | null, { ducts = 10_000, faults = 0, errors = 0, open = false } = {}): TestedFixes {
  const units = [{ unitId: 'u', unitLabel: 'DU-1', status: open ? 'kept' : 'designed', firstCost: open ? null : ducts, currency: 'USD', services: [], runIds: [], notes: [], diagnostics: [] }];
  const fault = (level: 'error' | 'warning') => ({ code: 'DU_FLEX_LENGTH', level, message: '', unitId: null, entityId: null, point: null });
  const routeFaults = [...Array.from({ length: errors }, () => fault('error')), ...Array.from({ length: faults }, () => fault('warning'))];
  return { kept: change ? [change as PutRightChange] : [], best: runOf(units, { routeFaults }) } as unknown as TestedFixes;
}
/** A slab raised, or a ceiling lowered, that costs so much at the app's own rates. */
const raised = (cost: number) => ({ kind: 'raise', work: { what: 'roof slab', areaM2: cost / (8 * 4), riseMm: 400, toMm: 3450 } }) as Partial<PutRightChange>;
const lowered = (cost: number, toMm = 2700) => ({ kind: 'lower-ceiling', work: { what: 'ceiling', areaM2: cost / 20, riseMm: null, toMm } }) as Partial<PutRightChange>;

describe('a fix’s cost, as the card says it', () => {
  it('what is built and the ducts laid, "about" and never to the last unit, its placeholder rates said', () => {
    const cost = fixCost(tested(raised(47_214), { ducts: 10_167 }), SETTINGS)!;
    expect(cost).toMatchObject({ ducts: 10_167, placeholder: true });
    expect(cost.total).toBeCloseTo(57_381, 6);
    expect(fixCostText(cost)).toBe('About USD 57,400 in all: roof slab 47,200 (structure not priced), ducts 10,200');
    expect(fixCostText(fixCost(tested(lowered(25_650), { ducts: 9_994 }), SETTINGS)!)).toBe('About USD 35,600 in all: ceiling 25,700, ducts 9,990');
    expect([0, 7, 45.4, 412.6, 5_941, 37_214, 1_234_567].map(about)).toEqual([0, 7, 45, 413, 5_940, 37_200, 1_230_000]);
  });

  it('a project with prices of its own: no word of placeholders; another currency', () => {
    const own = Object.fromEntries(Object.entries(SETTINGS).map(([key, value]) => [key, key.startsWith('econ') && typeof value === 'number' ? value * 1.25 : value]));
    const cost = fixCost(tested(raised(800)), { ...SETTINGS, ...own, econCurrency: 'EUR' } as typeof SETTINGS)!;
    expect(cost.placeholder).toBe(false);
    // (The rate 8 is 10 here: 800 is 1,000.)
    expect(fixCostText(cost)).toMatch(/^About EUR 11,000 in all/);
    expect(fixCostDetail(cost)).toBe('The roof slab: 25 m² under it × 400 mm up at EUR 10 per m² and 100 mm (what it does to the structure is not priced). '
      + 'The ducts: their installed cost as the test laid them. Rates: Properties, Systems, Ducts (Economics).');
  });

  it('nothing to build: no cost of its own to say', () => {
    expect(fixCost(tested({ kind: 'turn' }), SETTINGS)).toBeNull();
    expect(fixCost(tested(null), SETTINGS)).toBeNull();
  });
});

describe('which way is recommended, both tried', () => {
  const first = (a: TestedFixes, b: TestedFixes, rates: Partial<typeof SETTINGS> = SETTINGS) => (recommendedFirst(a, b, rates) <= 0 ? a : b);

  it('the cheapest of those that route everything, the ducts it lays counted', () => {
    const cheapCeiling = tested(lowered(5_000));
    const dearSlab = tested(raised(40_000));
    expect(first(dearSlab, cheapCeiling)).toBe(cheapCeiling);
    expect(first(cheapCeiling, dearSlab)).toBe(cheapCeiling);
    const slab = tested(raised(5_100), { ducts: 9_000 });
    expect(first(cheapCeiling, slab)).toBe(slab);
    // (The same cost: as they were tried.)
    expect(recommendedFirst(tested(raised(0)), tested(lowered(0)), SETTINGS)).toBe(0);
    // (By the rates as they are now: a dearer ceiling, and the slab is the cheaper.)
    expect(first(cheapCeiling, dearSlab, { ...SETTINGS, econCeilingPerM2: 200 })).toBe(dearSlab);
  });

  it('never one that leaves something open, nor one with more errors, nor one with faults before one without', () => {
    const open = tested(lowered(1), { open: true });
    const slab = tested(raised(40_000));
    expect(first(open, slab)).toBe(slab);
    const clashes = tested(lowered(1), { errors: 2 });
    const warned = tested(raised(40_000), { faults: 9 });
    expect(first(clashes, warned)).toBe(warned);
    expect(first(tested(lowered(1), { faults: 1 }), slab)).toBe(slab);
    // (Both with faults, no error: the cost, not one fault more or fewer.)
    const cheap = tested(lowered(1), { faults: 10 });
    expect(first(warned, cheap)).toBe(cheap);
  });

  it(`never a room under ${LOWEST_ROOM_MM} mm where the slab can go up, whatever it saves`, () => {
    const low = tested(lowered(1, 2140));
    const slab = tested(raised(40_000));
    expect(first(low, slab)).toBe(slab);
    expect(first(slab, low)).toBe(slab);
  });
});

describe('which way is tried first', () => {
  it('the slab, where the ceiling would come down too low for a room (2,140 mm), though it costs less', () => {
    drawTheRoom();
    expect(firstCeilingWay(oneShort(), drawing(), rates())).toBe('raise');
  });

  it('the ceiling, where there is height to spare and it costs less', () => {
    drawTheRoom({ up: 1000 });
    expect(firstCeilingWay(oneShort(1000), drawing(), rates())).toBe('lower');
  });

  it('the slab, where that costs less: a little height, or a dearer ceiling', () => {
    drawTheRoom({ up: 1000 });
    expect(firstCeilingWay(oneShort(1000, 150), drawing(), rates())).toBe('raise');
    drawTheRoom({ up: 1000, settings: { econCeilingPerM2: 100 } });
    expect(firstCeilingWay(oneShort(1000), drawing(), rates())).toBe('raise');
  });

  it('the one that can be: the ceiling where no slab or roof gives that soffit, the slab where the ceiling cannot come down', () => {
    drawTheRoom({ up: 1000 });
    const open = { ...drawing(), buildingParts: drawing().buildingParts.filter((part) => part.kind !== 'slab'), hvacElements: drawing().hvacElements.filter((element) => element.id !== UNIT) };
    expect(firstCeilingWay(oneShort(1000), open, rates())).toBe('lower');
    drawTheRoom({ up: 1000 });
    const none = { ...drawing(), buildingParts: drawing().buildingParts.filter((part) => part.kind !== 'ceiling') };
    expect(firstCeilingWay(oneShort(1000), none, rates())).toBe('raise');
  });

  it('the slab as ever where no void is short, and the drawing is left as it is', () => {
    drawTheRoom();
    const before = useSmartDrawingStore.getState();
    expect(firstCeilingWay(runOf([{ ...short(UNIT, 'DU-1', diffuserIds(), 2900, 3360), advice: [] }]), drawing(), rates())).toBe('raise');
    firstCeilingWay(oneShort(), drawing(), rates());
    const after = useSmartDrawingStore.getState();
    for (const part of ['hvacElements', 'buildingParts', 'walls', 'rooms', 'ductSettings'] as const) expect(after[part], part).toBe(before[part]);
  });
});

describe('the room drawn higher', () => {
  it('is what these tests take it for: its diffusers flush, the ceiling free to come down', () => {
    drawTheRoom({ up: 1000 });
    const state = useSmartDrawingStore.getState();
    const ceiling = resolveBuilding(state.buildingParts, state.walls, state.rooms).ceilings[0]!;
    expect(ceiling.faceMm).toBe(3600);
    const plan = planCeilingMove(state.buildingParts, state.walls, state.rooms, state.hvacElements, { partId: ceiling.part.id, levelMm: 3140 })!;
    expect(plan.levelMm).toBe(3140);
    expect(plan.moves).toHaveLength(diffuserIds().length);
  });
});

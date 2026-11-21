/**
 * A ceiling void too shallow, end to end, on the user's open space of 19 November (__fixtures__/users-rooftop-room.json:
 * a Daikin UATQ180 on the roof slab, 36 diffusers, the slab's underside at 2900 mm and the ceiling at 2600 mm), its
 * diffusers seated flush with the ceiling as in the user's hall of 21 November: 300 mm over the ceiling's face, the
 * diffusers' boxes 410 mm with their hangers. Auto route said "no duct route found... move the unit nearer its
 * diffusers" and Put it right had nothing to do. Now:
 *  - the run says the void is too shallow, in its numbers, and names what it is for (the main and the boxes);
 *  - the card offers both ways out, the slab raised or the ceiling lowered (or why it cannot be: the door heads, the
 *    lowest a ceiling goes, a unit hanging above the ceiling);
 *  - lowering the ceiling, as Put it right makes it, gets the room laid;
 *  - units and terminals the void cannot take where the ducts were laid are one problem; other failures keep theirs.
 */
import { describe, expect, it } from 'vitest';

import type { UnitFit } from '../../../../building/unitFit';
import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement, Wall } from '../../../../types';
import scene from '../__fixtures__/users-rooftop-room.json';
import { discardAutoRoutePreview, runAutoRoute } from '../autoRouteController';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import { DEFAULT_AUTO_DUCT_SHAPE } from '../duct/ductAutoLayout';
import type { AutoRouteDuctUnit } from '../duct/ductAutoRoute';
import { inlineTaskRunner, withTaskRunner } from '../parallel/taskRunner';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import { ceilingOptions, lowerOption, type CeilingShortage } from './ceilingOptions';
import { plainProblems } from './plainReasons';
import { CEILING_KINDS, putItRight } from './putRightController';
import { putRightProblems } from './putRightProblems';
import { usePutRightStore } from './putRightStore';

const UNIT = '1795037570516-vnoac57yt';
const CEILING_MM = 2600;

/** The user's room, its diffusers flush with the ceiling (the user's hall). */
function drawTheRoom(change: (state: Record<string, unknown>) => Record<string, unknown> = (state) => state): void {
  discardAutoRoutePreview();
  usePutRightStore.getState().clear();
  const base = scene as unknown as { hvacElements: HvacElement[] } & Record<string, unknown>;
  const hvacElements = base.hvacElements.map((element) => (element.type === 'diffuser' ? { ...element, elevation: CEILING_MM } : element));
  useSmartDrawingStore.setState({ ...change({ ...base, hvacElements }), selectedIds: [] } as never);
  useSmartDrawingStore.getState().saveToHistory('Load the room');
}

async function supplyOnly(): Promise<{ result: UnifiedAutoRouteResult; unit: AutoRouteDuctUnit; seconds: number }> {
  const started = Date.now();
  runAutoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: false }, scope: 'drawing', profile: undefined,
    duct: { shape: DEFAULT_AUTO_DUCT_SHAPE, fanSpeed: 'hi', rebuildExisting: false } });
  for (;;) {
    const preview = useCondensatePreviewStore.getState();
    if (preview.unified && !preview.running) {
      return { result: preview.unified, unit: preview.unified.ducts!.units.find((entry) => entry.unitId === UNIT)!, seconds: (Date.now() - started) / 1000 };
    }
    if (preview.message) throw new Error(preview.message);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const diffuserIds = () => useSmartDrawingStore.getState().hvacElements.filter((element) => element.type === 'diffuser').map((element) => element.id);
const shortageOf = (neededSoffitMm: number): CeilingShortage => ({ unitId: UNIT, terminalIds: diffuserIds(), soffitMm: 2900, neededSoffitMm, floorAtTerminals: true });
const withDoor = (heightMm: number) => (state: Record<string, unknown>) => {
  const walls = state.walls as Wall[];
  return { ...state, walls: walls.map((wall, index) => (index === 0 ? { ...wall, openings: [{ id: 'door-1', type: 'door', position: 1500, width: 900, height: heightMm }] } : wall)) };
};

describe("the user's hall: diffusers flush in a 300 mm void under a rooftop unit", () => {
  it('says the void is too shallow in its numbers, offers both ways out, and lowering the ceiling gets it laid', { timeout: 1_200_000 }, async () => {
    drawTheRoom();
    await withTaskRunner(inlineTaskRunner, async () => {
      const { result, unit, seconds } = await supplyOnly();
      // At once, and never as a missing collar or a route not found.
      expect(seconds).toBeLessThan(20);
      expect(unit.status).toBe('kept');
      expect((unit.diagnostics ?? []).some((issue) => issue.code === 'DU_AUTO_NO_PORT')).toBe(false);
      const reason = (unit.diagnostics ?? []).find((issue) => issue.code === 'DU_AUTO_NO_LAYOUT')!.message;
      expect(reason).toMatch(/^The ceiling void is too shallow for the supply ducts: 0 mm of duct height between the terminals' spigots/);
      expect(reason).toMatch(/36 of its terminals' boxes do not fit under the soffit either\.$/);
      const ceiling = unit.ceiling!;
      expect(ceiling).toMatchObject({ service: 'supply', soffitMm: 2900, ceilingFaceMm: CEILING_MM, floorAtTerminals: true, binding: 'main' });
      expect(ceiling.terminalIds).toHaveLength(36);
      expect(ceiling.neededSoffitMm!).toBeGreaterThan(2900);
      expect(unit.advice?.[0]).toMatchObject({ kind: 'raise-soffit', soffitMm: 2900, neededSoffitMm: ceiling.neededSoffitMm });

      // The card: one row, its numbers, what they are for; the plan rings the unit and its 36 diffusers.
      const problems = plainProblems(result, useSmartDrawingStore.getState().hvacElements);
      expect(problems).toHaveLength(1);
      const [row] = problems;
      const needed = ceiling.neededSoffitMm!;
      expect(row!.reason).toBe('ceiling space too shallow');
      expect(row!.facts).toBe(`Has 300 mm · needs ${(needed - CEILING_MM).toLocaleString('en-GB')} mm · ${(needed - 2900).toLocaleString('en-GB')} mm short`);
      expect(row!.affected).toMatch(/^Its \d+×\d+ supply main and 36 diffusers \(410 mm each\)$/);
      expect(row!.markIds).toHaveLength(37);
      expect(row!.ceiling).toMatchObject({ unitId: UNIT, soffitMm: 2900, neededSoffitMm: needed, floorAtTerminals: true });
      // (The 36 "needs 410 mm above the ceiling face" lines are that row, not another.)
      expect(result.ceilingFits?.length).toBe(36);
      expect(putRightProblems(result).map((problem) => problem.kind)).toEqual(['ducts', 'blocked']);

      // Both ways out.
      const options = ceilingOptions(useSmartDrawingStore.getState(), row!.ceiling!);
      expect(options.raise).toMatchObject({ name: 'roof slab' });
      expect(options.raise!.soffitMm).toBeGreaterThanOrEqual(needed);
      expect(options.lower).toMatchObject({ fromMm: CEILING_MM, toMm: CEILING_MM - (needed - 2900) });

      // Lowering it, as the card's button runs Put it right: the ceiling, its diffusers and the room's ducts.
      const outcome = await putItRight({ ceiling: 'lower', kinds: CEILING_KINDS, timeAllowedMs: 1_000_000 });
      expect(outcome).not.toBeNull();
      expect(outcome!.changes.map((change) => change.kind)).toEqual(['lower-ceiling']);
      expect(outcome!.stillOpen).toEqual([]);
      const laid = outcome!.result.ducts!.units.find((entry) => entry.unitId === UNIT)!;
      expect(laid.status).toBe('designed');
      const state = useSmartDrawingStore.getState();
      const ceilingPart = state.buildingParts.find((part) => part.kind === 'ceiling') as { levelMm: number };
      expect(ceilingPart.levelMm).toBe(CEILING_MM - (needed - 2900));
      expect(state.hvacElements.filter((element) => element.type === 'diffuser').every((element) => element.elevation === ceilingPart.levelMm)).toBe(true);
    });
    discardAutoRoutePreview();
  });
});

describe('the card says when the ceiling cannot come down instead', () => {
  it('under the heads of the doors in its rooms', () => {
    drawTheRoom(withDoor(2400));
    const lower = lowerOption(useSmartDrawingStore.getState(), shortageOf(3450));
    expect(lower.option).toBeNull();
    expect(lower.whyNot).toBe('lowered 550 mm it would be at 2,050 mm, under the door heads at 2,400 mm');
  });

  it('under the lowest a ceiling goes', () => {
    drawTheRoom();
    const lower = lowerOption(useSmartDrawingStore.getState(), shortageOf(3900));
    expect(lower.option).toBeNull();
    expect(lower.whyNot).toBe('lowered 1,000 mm it would be at 1,600 mm, under the lowest a ceiling goes (1,800 mm)');
  });

  it("where the ducts' unit hangs above the ceiling: lowering it would give them no more room", () => {
    const hung: HvacElement = {
      id: 'fdum', type: 'ducted-ac', position: { x: 20000, y: 10000 }, rotation: 0, width: 1084, depth: 697, height: 300, elevation: 2850,
      mountType: 'ceiling', label: 'FDUM22', supplyZoneRatio: 0.5, properties: { modelCode: 'FDUM22KXE6F-W' },
    };
    drawTheRoom((state) => ({ ...state, hvacElements: [...(state.hvacElements as HvacElement[]), hung] }));
    const lower = lowerOption(useSmartDrawingStore.getState(), { unitId: 'fdum', terminalIds: [], soffitMm: 2900, neededSoffitMm: 3200, floorAtTerminals: false });
    expect(lower.option).toBeNull();
    expect(lower.whyNot).toBe('the unit hangs above the ceiling, so lowering it gives the ducts no more room');
  });

  it('and offers it where nothing stops it', () => {
    drawTheRoom(withDoor(2000));
    const lower = lowerOption(useSmartDrawingStore.getState(), shortageOf(3450));
    expect(lower.whyNot).toBeNull();
    expect(lower.option).toMatchObject({ fromMm: 2600, toMm: 2050 });
  });
});

describe('units and terminals the void cannot take where the ducts were laid, and other failures', () => {
  const base = (extra: Partial<UnifiedAutoRouteResult>): UnifiedAutoRouteResult => ({
    services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: false }, ducts: null, refrigerant: null, condensate: null,
    clashes: [], issues: [], ...extra,
  } as UnifiedAutoRouteResult);
  const fit = (unitId: string, label: string, neededMm: number, availableMm: number): UnitFit => ({
    unitId, label, kind: 'flush', status: 'cannot', seatElevationMm: null, elevationMm: 2600, ceilingFaceMm: 2600, voidBottomMm: 2640, structureMm: 2600 + availableMm,
    message: `${label} needs ${neededMm} mm above the ceiling face; the void has ${availableMm} mm here.`, neededMm, availableMm,
  });

  it('are one problem, in numbers (laid, so Apply stays open; Put it right raises or lowers for them)', () => {
    drawTheRoom();
    const [a, b] = diffuserIds();
    const result = base({ ceilingFits: [fit(a!, 'SAD-1', 410, 400), fit(b!, 'SAD-2', 410, 395)] });
    const problems = plainProblems(result, useSmartDrawingStore.getState().hvacElements);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ label: 'Ceiling space', reason: "2 diffusers don't fit", facts: 'Need up to 410 mm · has 395 mm · 15 mm short', markIds: [a, b] });
    expect(problems[0]!.ceiling).toMatchObject({ unitId: null, soffitMm: 2995, neededSoffitMm: 3010, floorAtTerminals: true });
    expect(putRightProblems(result)).toEqual([{ kind: 'fit', elementIds: [a, b] }]);
  });

  it('a unit that failed for another reason keeps its own reason', () => {
    const unit = (diagnostics: AutoRouteDuctUnit['diagnostics']) => ({ unitId: 'fdum', unitLabel: 'FDUM22', tag: 'DU-1', status: 'kept', services: [], requiredEspPa: null, maxEspPa: null,
      firstCost: null, lifeCycleCost: null, currency: 'EUR', runIds: [], exact: null, notes: [], terminalIds: ['t1'], diagnostics } as unknown as AutoRouteDuctUnit);
    const said = (diagnostics: AutoRouteDuctUnit['diagnostics']) => plainProblems(base({
      ducts: { elementsToAdd: [], removeElementIds: [], terminalUpdates: [], issues: [], units: [unit(diagnostics)] } as never,
    }), []).map((problem) => problem.reason);
    expect(said([{ code: 'DU_AUTO_WALL', severity: 'error', message: 'Its ducts would cross a wall.' }])).toEqual(['its ducts would have to cross a wall']);
    expect(said([{ code: 'DU_AUTO_NO_PORT', severity: 'error', message: 'FDUM22 has no supply collar.' }])).toEqual(['no duct route found for its 1 diffuser']);
    expect(said([{ code: 'DU_AUTO_NO_LAYOUT', severity: 'error', message: 'No buildable layout for these terminals: too much air through each terminal for their necks.' }]))
      .not.toContain('ceiling space too shallow');
  });
});

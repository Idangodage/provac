/**
 * A unit no insulated layout takes (docs/hvac-duct-insulation.md, part 2): Auto route never leaves it without ducts
 * for its insulation. It is designed bare, then its ducts are insulated wherever there is room, the rest said. Here
 * the optimiser is made to find no clean insulated design, to see what follows from it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useSmartDrawingStore } from '../../../../store';
import { drawSyntheticBuilding } from '../__fixtures__/autoRouteCorpus';

import type * as AutoLayout from './ductAutoLayout';
import { planAutoRouteDucts } from './ductAutoRoute';
import { ductWallInputs } from './ductBuilding';
import { resolveDuctSettings, type DuctDesignSettings } from './ductSettings';
import { readDuctRunSpec } from './ductTypes';
import { newDuctUnitClock, type DuctUnitClock } from './ductUnitClock';

/** While set, an insulated design has an error the bare one has not (as where the rubber has no room). */
const optimiser = vi.hoisted(() => ({ insulatedFails: false, designed: [] as string[], deadlines: [] as Array<number | undefined> }));
vi.mock('./ductAutoLayout', async (importOriginal) => {
  const real = await importOriginal<typeof AutoLayout>();
  return {
    ...real,
    generateAutoDuctInShape: (...args: Parameters<typeof real.generateAutoDuctInShape>) => {
      const result = real.generateAutoDuctInShape(...args);
      const insulated = args[2].defaultConstruction === 'gi-nbr';
      optimiser.designed.push(insulated ? 'insulated' : 'bare');
      optimiser.deadlines.push(args[3]);
      if (!insulated || !optimiser.insulatedFails) return result;
      return { ...result, designs: result.designs.map((design) => ({ ...design, errors: design.errors + 1 })) };
    },
  };
});

function route(settings: Partial<DuctDesignSettings>, clock?: DuctUnitClock) {
  useSmartDrawingStore.setState(useSmartDrawingStore.getInitialState(), true);
  drawSyntheticBuilding({ ducted: 1, terminals: 3, cassettes: 0 });
  const state = useSmartDrawingStore.getState();
  optimiser.designed = [];
  optimiser.deadlines = [];
  return planAutoRouteDucts(state.hvacElements, { supply: true, return: true }, {
    settings: resolveDuctSettings({ ...state.ductSettings, transitionTaperDeg: 14, minMakeUpPieceMm: 200, ...settings }),
    shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false, scope: 'drawing', walls: ductWallInputs(state.walls),
    rooms: state.rooms.map((room) => ({ id: room.id, vertices: room.vertices })),
  }, undefined, clock);
}
const made = (result: ReturnType<typeof route>) => new Set(result.elementsToAdd.map((run) => {
  const spec = readDuctRunSpec(run)!;
  return `${spec.service} ${spec.construction} ${spec.insulationThicknessMm}`;
}));

describe('a unit no insulated layout takes', () => {
  afterEach(() => { optimiser.insulatedFails = false; });

  it('is laid bare, then its ducts insulated wherever there is room, and said', { timeout: 240_000 }, () => {
    const insulated = route({ defaultConstruction: 'gi-nbr' });
    const bare = route({ defaultConstruction: 'gi-bare' });
    optimiser.insulatedFails = true;
    const before = Date.now();
    const fallen = route({ defaultConstruction: 'gi-nbr' });
    expect(optimiser.designed).toEqual(['insulated', 'bare']);
    // The bare design is the unit's second try within the same time, never a fresh allowance of its own.
    expect(optimiser.deadlines[1]).toBe(optimiser.deadlines[0]);
    expect(optimiser.deadlines[0]!).toBeLessThanOrEqual(Date.now() + resolveDuctSettings({}).autoTimeBudgetMs);
    expect(optimiser.deadlines[0]!).toBeGreaterThanOrEqual(before);
    const [unit] = fallen.units;
    expect(unit!.status).toBe('designed');
    expect(unit!.insulation).toEqual({ to: 'nbr', laidBare: true, short: [] });
    expect(made(fallen)).toEqual(new Set(['supply gi-nbr 25', 'return gi-nbr 19']));
    // The bare design's ducts, where it laid them: the rubber on its cost.
    expect(fallen.elementsToAdd.map((run) => readDuctRunSpec(run)!.path)).toEqual(bare.elementsToAdd.map((run) => readDuctRunSpec(run)!.path));
    const rubber = unit!.accessories!.insulation.filter((line) => line.carried).reduce((sum, line) => sum + line.cost, 0);
    expect(rubber).toBeGreaterThan(100);
    expect(unit!.firstCost! - bare.units[0]!.firstCost!).toBeCloseTo(rubber, 0);
    expect(unit!.notes[0]).toMatch(/^No layout takes the insulation of all its ducts here: laid bare, then insulated where there is room \(\d+ of \d+ ducts\)\.$/);
    // (Where the insulated design is clean, it is the one: designed once.)
    expect(insulated.units[0]!.insulation).toBeUndefined();
  });

  it('is designed once where it is bare by its own choice, or has nothing to fall back on', { timeout: 240_000 }, () => {
    optimiser.insulatedFails = true;
    route({ defaultConstruction: 'gi-bare' });
    expect(optimiser.designed).toEqual(['bare']);
  });

  it('is not designed again bare once its time has run out (an insulated search the clock stopped says nothing of the insulation)', { timeout: 240_000 }, () => {
    optimiser.insulatedFails = true;
    // Its whole time spent already, as by passes before this one.
    const clock = newDuctUnitClock();
    useSmartDrawingStore.setState(useSmartDrawingStore.getInitialState(), true);
    drawSyntheticBuilding({ ducted: 1, terminals: 3, cassettes: 0 });
    const unitId = useSmartDrawingStore.getState().hvacElements.find((element) => element.type === 'ducted-ac')!.id;
    clock.spentMs.set(unitId, resolveDuctSettings({}).autoTimeBudgetMs);
    const result = route({ defaultConstruction: 'gi-nbr' }, clock);
    expect(optimiser.designed).toEqual(['insulated']);
    expect(clock.outOfTime.has(unitId)).toBe(true);
    expect(result.units[0]!.insulation).toBeUndefined();
  });
});

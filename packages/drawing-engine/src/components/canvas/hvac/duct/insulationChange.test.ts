/**
 * Ducts insulated, or made bare (docs/hvac-duct-insulation.md, part 2): what changes, what it comes to, and what a duct
 * takes where there is no room for the thickness asked for.
 */
import { describe, expect, it } from 'vitest';

import type { HvacElement } from '../../../../types';

import { planDuctRun } from './ductFabricationPlanner';
import { resolveDuctSettings } from './ductSettings';
import { buildDuctRunElement, readDuctRunSpec, type DuctPoint3, type DuctRunSpec } from './ductTypes';
import { validateDuctRuns } from './ductValidation';
import { insulationChange, insulationOf, runInsulation } from './insulationChange';

const settings = resolveDuctSettings({ soffitMm: 4000 });
const run = (id: string, path: DuctPoint3[], section: { widthMm: number; heightMm: number }, extra: Partial<DuctRunSpec> = {}): HvacElement => ({
  ...buildDuctRunElement({
    version: 1, service: 'supply', construction: 'gi-bare', path, legs: path.slice(1).map(() => ({ ...section })), insulationThicknessMm: 0,
    pressureClassPa: null, jointSystem: null, start: { kind: 'open' }, end: { kind: 'end-cap' }, nodeOverrides: {}, locked: false, ...extra,
  }, { id, label: id }), id,
} as HvacElement);
const specOf = (element: HvacElement | undefined) => readDuctRunSpec(element!)!;
const by = (runs: readonly HvacElement[], id: string) => runs.find((element) => element.id === id);
const withRuns = (scene: readonly HvacElement[], runs: readonly HvacElement[]) => scene.map((element) => by(runs, element.id) ?? element);
/** A main along x at 2700, and a smaller duct across under it, `gap` mm of air between their clear sections (their sheets in it). */
const main = (extra: Partial<DuctRunSpec> = {}) => run('main', [{ x: 0, y: 0, z: 2700 }, { x: 6000, y: 0, z: 2700 }], { widthMm: 600, heightMm: 300 }, extra);
const under = (gap: number, extra: Partial<DuctRunSpec> = {}) => run('under', [{ x: 3000, y: -2000, z: 2700 - gap - 200 }, { x: 3000, y: 2000, z: 2700 - gap - 200 }], { widthMm: 300, heightMm: 200 }, extra);
const insulated = (mm: number): Partial<DuctRunSpec> => ({ construction: 'gi-nbr', insulationThicknessMm: mm });

describe('ducts with room for it', () => {
  const scene = [main(), run('return', [{ x: 0, y: 3000, z: 2700 }, { x: 4000, y: 3000, z: 2700 }], { widthMm: 500, heightMm: 250 }, { service: 'return' })];
  const change = insulationChange(scene, ['main', 'return'], 'nbr', { settings });

  it("take their service's thickness, and what they carry is what their plans count", () => {
    expect(change.runs.map((element) => [element.id, specOf(element).construction, specOf(element).insulationThicknessMm, specOf(element).insulationWantedMm]))
      .toEqual([['main', 'gi-nbr', 25, undefined], ['return', 'gi-nbr', 19, undefined]]);
    expect([change.insulated, change.short, change.locked]).toEqual([2, [], 0]);
    const after = withRuns(scene, change.runs);
    const area = after.reduce((sum, element) => sum + planDuctRun(element, { settings, scene: after })!.insulation!.areaWithWasteM2, 0);
    expect(change.areaM2).toBeCloseTo(area, 9);
    expect(change.areaM2).toBeGreaterThan(15);
    expect(change.cost).toBeCloseTo(area * settings.econInsulationPerM2, 6);
    // (The element is as wide and as high as the rubber makes it.)
    expect(by(change.runs, 'main')!.height).toBe(scene[0]!.height + 50);
  });

  it('one thickness for them all where it is asked', () => {
    const thick = insulationChange(scene, ['main', 'return'], 'nbr', { settings, thicknessMm: 32 });
    expect(thick.runs.map((element) => specOf(element).insulationThicknessMm)).toEqual([32, 32]);
  });

  it('in a damper ceiling space (90 %), what keeps them dry (part 3): 40 mm on the supply', () => {
    const damp = insulationChange(scene, ['main', 'return'], 'nbr', { settings: resolveDuctSettings({ soffitMm: 4000, insulationVoidRhPercent: 90 }) });
    expect(damp.runs.map((element) => specOf(element).insulationThicknessMm)).toEqual([40, 19]);
  });

  it('are made bare again as they were, the rubber off the cost', () => {
    const after = withRuns(scene, change.runs);
    const back = insulationChange(after, ['main', 'return'], 'bare', { settings });
    expect(back.runs).toEqual(scene);
    expect(back.areaM2).toBeCloseTo(-change.areaM2, 9);
    expect(back.cost).toBeCloseTo(-change.cost, 6);
    expect([back.insulated, back.short]).toEqual([0, []]);
  });

  it('only the ones asked for; one already so is no change', () => {
    expect(insulationChange(scene, ['main'], 'nbr', { settings }).runs.map((element) => element.id)).toEqual(['main']);
    expect(insulationChange(withRuns(scene, change.runs), ['main', 'return'], 'nbr', { settings })).toMatchObject({ runs: [], areaM2: 0, cost: 0 });
    expect(insulationChange(scene, ['main'], 'bare', { settings })).toMatchObject({ runs: [], areaM2: 0 });
  });

  it('a locked run and a pre-insulated one stay as they are', () => {
    const others = [main({ locked: true }), run('pid', [{ x: 0, y: 3000, z: 2700 }, { x: 4000, y: 3000, z: 2700 }], { widthMm: 400, heightMm: 250 }, { construction: 'pid' })];
    const none = insulationChange(others, ['main', 'pid'], 'nbr', { settings });
    expect([none.runs, none.locked]).toEqual([[], 1]);
    expect(runInsulation(others[1]!)).toBeNull();
  });
});

describe('two ducts that cross', () => {
  it('with room for both, both', () => {
    const scene = [main(), under(60)];
    expect(insulationChange(scene, ['main', 'under'], 'nbr', { settings }).short).toEqual([]);
  });

  it('with room for less than both: the smaller gives way, to the next sheet that keeps it dry', () => {
    const scene = [main(), under(50)];
    const change = insulationChange(scene, ['main', 'under'], 'nbr', { settings });
    expect(change.short).toEqual([{ runId: 'under', wantedMm: 25, thicknessMm: 19 }]);
    expect([specOf(by(change.runs, 'main')).insulationThicknessMm, specOf(by(change.runs, 'under')).insulationThicknessMm]).toEqual([25, 19]);
    expect(specOf(by(change.runs, 'under')).insulationWantedMm).toBe(25);
  });

  it('where no sheet that keeps it dry fits: it stays bare, and its check says so until it is changed', () => {
    const scene = [main(), under(30)];
    const change = insulationChange(scene, ['main', 'under'], 'nbr', { settings });
    expect(change.short).toEqual([{ runId: 'under', wantedMm: 25, thicknessMm: 0 }]);
    expect(specOf(by(change.runs, 'under'))).toMatchObject({ construction: 'gi-bare', insulationThicknessMm: 0, insulationWantedMm: 25 });
    expect(change.insulated).toBe(1);
    const after = withRuns(scene, change.runs);
    const said = validateDuctRuns(after, settings).issues.filter((issue) => issue.code === 'DU_INSULATION_ROOM');
    expect(said.map((issue) => [issue.entityId, issue.level, issue.message])).toEqual([['under', 'warning', 'under: No room for 25 mm of insulation: it is left bare.']]);
    expect(validateDuctRuns(after, settings).issues.filter((issue) => issue.code === 'DU_CLASH')).toEqual([]);
    // Left bare for want of room is no choice to be bare: the ducts read insulated, one of them short.
    expect(insulationOf(after)).toEqual({ state: 'nbr', insulated: 1, bare: 1, short: 1 });
    // Asked again, the same; made bare, the mark goes with the rubber.
    expect(insulationChange(after, ['main', 'under'], 'nbr', { settings })).toMatchObject({ runs: [], short: [{ runId: 'under', thicknessMm: 0 }] });
    const bare = insulationChange(after, ['main', 'under'], 'bare', { settings });
    expect(bare.runs).toEqual(scene);
  });

  it('a sheet thinner than keeps it dry is no sheet: bare', () => {
    // 25 and 13 would take 38 of the 40, but 13 mm sweats on a supply duct (19 is the thinnest that keeps it dry).
    const change = insulationChange([main(), under(40)], ['main', 'under'], 'nbr', { settings });
    expect(change.short).toEqual([{ runId: 'under', wantedMm: 25, thicknessMm: 0 }]);
  });

  it('the return gives way before the supply, though it is the larger', () => {
    const scene = [main({ service: 'return' }), under(50)];
    const change = insulationChange(scene, ['main', 'under'], 'nbr', { settings });
    // Return 19 and supply 25 take 44 of the 50: both as they are.
    expect(change.short).toEqual([]);
    const tight = insulationChange([main({ service: 'return' }), under(42)], ['main', 'under'], 'nbr', { settings });
    expect(tight.short).toEqual([{ runId: 'main', wantedMm: 19, thicknessMm: 13 }]);
  });

  it('a thicker sheet asked for: never thinner than what it has room for now', () => {
    const scene = [main(insulated(25)), under(60, insulated(25))];
    const change = insulationChange(scene, ['main', 'under'], 'nbr', { settings, thicknessMm: 50 });
    // The smaller down to its 25, then the main to what is left of the 60 (25 + 32).
    expect(change.short).toEqual([{ runId: 'main', wantedMm: 50, thicknessMm: 32 }, { runId: 'under', wantedMm: 50, thicknessMm: 25 }]);
  });

  it('what is wrong already is not the insulation’s', () => {
    // Through each other as they are: both insulated whole.
    const scene = [main(), run('through', [{ x: 3000, y: -2000, z: 2700 }, { x: 3000, y: 2000, z: 2700 }], { widthMm: 300, heightMm: 300 })];
    expect(insulationChange(scene, ['main', 'through'], 'nbr', { settings }).short).toEqual([]);
  });
});

/**
 * What the review's card says when an Auto route leaves something undone: each problem once, the unit named, why in a
 * few plain words, and what the user can do where Put it right cannot.
 */
import { describe, expect, it } from 'vitest';

import type { HvacElement } from '../../../../types';
import type { AutoRouteDuctUnit } from '../duct/ductAutoRoute';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import { plainProblems, squeezedMains } from './plainReasons';

const element = (id: string, type: string, label: string) => ({ id, type, label, position: { x: 0, y: 0 }, width: 600, depth: 600, rotation: 0, properties: {} }) as unknown as HvacElement;
const SCENE = [element('u1', 'ducted-ac', 'FDU224'), element('u2', 'ceiling-cassette-ac', 'FDT28'), element('t1', 'diffuser', 'SAD-1'),
  element('t2', 'diffuser', 'SAD-2'), element('o1', 'outdoor-unit', 'FDC280'), element('g1', 'condensate-gully', 'G-1')];

function ductUnit(extra: Partial<AutoRouteDuctUnit>): AutoRouteDuctUnit {
  return {
    unitId: 'u1', unitLabel: 'FDU224', tag: 'DU-1', status: 'kept', services: [], requiredEspPa: null, maxEspPa: null, firstCost: null,
    lifeCycleCost: null, currency: 'EUR', runIds: [], exact: null, notes: [], terminalIds: ['t1', 't2'], ...extra,
  } as AutoRouteDuctUnit;
}
function result(extra: Partial<UnifiedAutoRouteResult>): UnifiedAutoRouteResult {
  return { services: { gas: true, liquid: true, condensate: true, supplyDuct: true, returnDuct: true }, ducts: null, refrigerant: null, condensate: null,
    clashes: [], issues: [], ...extra } as UnifiedAutoRouteResult;
}
const ducts = (unit: AutoRouteDuctUnit) => ({ elementsToAdd: [], removeElementIds: [], terminalUpdates: [], issues: [], units: [unit] });
const said = (unit: AutoRouteDuctUnit, scene = SCENE) => {
  const [problem] = plainProblems(result({ ducts: ducts(unit) as never }), scene);
  return `${problem!.label} · ${problem!.reason} → ${problem!.todo}`;
};

describe('plain reasons for a unit without ducts', () => {
  it('the most actionable cause, in a few words, with what to do', () => {
    expect(said(ductUnit({ advice: [{ kind: 'raise-soffit', soffitMm: 2900, neededSoffitMm: 3200, message: '' }] })))
      .toBe('DU-1 · the ceiling space is too shallow for its ducts → Raise the roof or slab in the Building panel.');
    expect(said(ductUnit({ advice: [{ kind: 'turn-unit', angleDeg: 180, ahead: 2, aheadNow: 0, total: 2, message: '' }] })))
      .toBe('DU-1 · its diffusers are behind it → Turn the unit to face its diffusers.');
    expect(said(ductUnit({ advice: [{ kind: 'add-terminals', service: 'supply', neckMm: 300, total: 6, current: 2, airflowM3h: 4320, message: '' }] })))
      .toBe('DU-1 · too few diffusers for its air → Add diffusers, or use larger ones.');
    expect(said(ductUnit({ diagnosis: [{ service: 'supply', why: 'under-main', terminalIds: ['t2'] }] })))
      .toBe('DU-1 · SAD-2 sits under its main duct → Move SAD-2 to one side.');
    expect(said(ductUnit({ diagnosis: [{ service: 'supply', why: 'stranded', terminalIds: ['t1', 't2'] }] })))
      .toBe('DU-1 · no duct can reach SAD-1 and SAD-2 → Move SAD-1 and SAD-2 nearer the unit, clear of walls and other bodies.');
    expect(said(ductUnit({ diagnostics: [{ code: 'DU_AUTO_ESP', severity: 'error', message: 'The index path needs 210 Pa; the fan gives 150 Pa.' }] })))
      .toBe("DU-1 · its fan can't push the air that far → Move the unit nearer the middle of its diffusers, or split them between two units.");
    // Where no plain reason is known: the run's own words, never a guess ("move the unit nearer").
    expect(said(ductUnit({ diagnostics: [{ code: 'DU_AUTO_NO_LAYOUT', severity: 'error', message: 'No buildable layout for these terminals.' }] })))
      .toBe('DU-1 · no duct layout found for its 2 diffusers → Route again; if it repeats, open Details.');
    const runout = said(ductUnit({ diagnostics: [{ code: 'DU_AUTO_NO_LAYOUT', severity: 'error', message: "No buildable layout for these terminals: SAD-7: its flexible runout cannot reach the spigot within the bend-radius and length limits from anywhere a duct can pass. Move it, or allow its spigot to turn (duct settings)." }] }));
    expect(runout).toMatch(/^DU-1 · SAD-7 · its flexible runout cannot reach the spigot within the bend-radius .*… → Move it, or allow its spigot to turn \(duct settings\)\.$/);
    expect(runout.split(' → ')[0]!.length).toBeLessThanOrEqual('DU-1 · '.length + 110);
    expect(said(ductUnit({ diagnostics: [{ code: 'DU_AUTO_OCCUPIED', severity: 'error', message: 'The supply collar already has a duct; tick Rebuild existing to replace it.' }] })))
      .toBe('DU-1 · its collar already has a duct → Tick Rebuild existing (Route defaults), or delete that duct, then route again.');
  });

  it('rings the unit and the diffusers its run names', () => {
    const [problem] = plainProblems(result({ ducts: ducts(ductUnit({ diagnosis: [{ service: 'supply', why: 'stranded', terminalIds: ['t2'] }] })) as never }), SCENE);
    expect(problem!.markIds).toEqual(['u1', 't2']);
  });
});

describe('plain reasons for pipes, drains, terminals and clashes', () => {
  it('a unit off the refrigerant, by why its kit positions failed; none at all where there is no outdoor unit', () => {
    const refrigerant = { unconnectedIndoorIds: ['u2'], connectedIndoorIds: [], issues: [], diagnosis: { u2: 'approach' } } as never;
    expect(plainProblems(result({ refrigerant }), SCENE).map((problem) => `${problem.label} · ${problem.reason}`)).toEqual(['FDT28 · no room for its pipe bends']);
    const without = SCENE.filter((entry) => entry.type !== 'outdoor-unit');
    expect(plainProblems(result({ refrigerant }), without).map((problem) => `${problem.label} · ${problem.reason} → ${problem.todo}`))
      .toEqual(['Refrigerant · no outdoor unit in the drawing → Add an outdoor unit, then route again.']);
  });

  it('a drain short of fall, and the drawing with no gully', () => {
    const condensate = { perUnit: [{ unitId: 'u2', label: 'FDT28', status: 'infeasible', reason: 'Not enough fall', pumpWouldHelp: true }], metrics: { unitsConnected: 0, unitsTotal: 1 } } as never;
    expect(plainProblems(result({ condensate }), SCENE).map((problem) => `${problem.label} · ${problem.reason}`)).toEqual(["FDT28 · its drain can't fall far enough"]);
    expect(plainProblems(result({ condensate }), SCENE.filter((entry) => entry.type !== 'condensate-gully')).map((problem) => problem.reason))
      .toEqual(['no floor gully or drain point in the drawing']);
  });

  it('terminals with no unit, and each clash once', () => {
    const problems = plainProblems(result({
      ducts: { elementsToAdd: [], removeElementIds: [], terminalUpdates: [], issues: [], units: [], unservedTerminalIds: ['t1', 't2'] } as never,
      blockingDetails: [{ code: 'solid-clash', message: 'A duct crosses a pipe.', elementIds: ['t1', 'u1'] }],
      clashes: [{ elementIds: ['u1', 't1'], services: ['supply-duct', 'gas'], distanceMm: 0, requiredMm: 50, message: 'A duct crosses a pipe.', resolvedByHop: false }] as never,
    }), SCENE);
    expect(problems.map((problem) => `${problem.label} · ${problem.reason}`)).toEqual(['Diffusers · 2 have no unit to serve them', 'Clash · two services would run into each other']);
  });
});

describe('a main squeezed by the ceiling void (laid: a check, not a problem)', () => {
  it('names the unit, what its run says, and the straights it capped', () => {
    const laid = ductUnit({ status: 'designed', diagnostics: [
      { code: 'DU_AUTO_TRUNK_VELOCITY', severity: 'warning', message: 'No duct the 221 mm void takes carries 4320 m³/h within 5 m/s: the main off the collar runs at up to 7.5 m/s (800×200) until its first take-offs.' },
      { code: 'DU_SIZE_CAPPED', severity: 'warning', runId: 'run-7', message: 'Main: even 800×200, the largest within the aspect limit and the ceiling void, is over 0.80 Pa/m.' },
    ] });
    const result = { services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: false }, ducts: ducts(laid), refrigerant: null, condensate: null, clashes: [], issues: [] } as never;
    expect(plainProblems(result, SCENE)).toEqual([]);
    expect(squeezedMains(result, SCENE)).toEqual([{ unitId: 'u1', label: 'DU-1', message: expect.stringMatching(/runs at up to 7\.5 m\/s/), runIds: ['run-7'] }]);
    expect(squeezedMains({ ...(result as object), ducts: ducts(ductUnit({ status: 'designed', diagnostics: [] })) } as never, SCENE)).toEqual([]);
  });
});

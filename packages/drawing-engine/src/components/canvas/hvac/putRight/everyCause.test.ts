/**
 * No catch-all on the route assistant's card: every cause the engines give for something not laid is said in words of
 * its own, with what to do about it. The duct search's causes come from the engine (NO_LAYOUT_CAUSES), so one added
 * there is tested here; the sentences written where they are raised are given as they are written.
 */
import { describe, expect, it } from 'vitest';

import type { HvacElement } from '../../../../types';
import type { UnitRejection } from '../autoRouteNetwork';
import { noLayoutMessage } from '../duct/ductAutoLayout';
import type { AutoRouteDuctUnit } from '../duct/ductAutoRoute';
import { NO_LAYOUT_CAUSES, sentence } from '../duct/optimizer/failureMessages';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import { plainProblems } from './plainReasons';

const CATCH_ALL = /no duct layout found/i;
const NOTHING_TO_DO = /^Route again; if it repeats/;
const element = (id: string, type: string, label: string) => ({
  id, type, label, position: { x: 0, y: 0 }, width: 600, depth: 600, height: 300, rotation: 0, properties: {},
}) as unknown as HvacElement;
const SCENE = [element('u1', 'ducted-ac', 'FDU224'), element('t1', 'diffuser', 'SAD-1'), element('o1', 'outdoor-unit', 'FDC280'), element('g1', 'condensate-gully', 'G-1')];

type Diagnostics = NonNullable<AutoRouteDuctUnit['diagnostics']>;
const error = (code: string, message: string) => ({ code, severity: 'error', message }) as Diagnostics[number];
const why = (message: string) => ({ code: 'DU_AUTO_WHY', severity: 'warning', message }) as Diagnostics[number];
const noLayout = (reason: string | null, zoned: readonly string[] = [], crossing: string | null = null) =>
  error('DU_AUTO_NO_LAYOUT', noLayoutMessage('rectangular', reason, zoned, crossing));

function problemsOf(extra: Record<string, unknown>) {
  return plainProblems({
    services: { gas: true, liquid: true, condensate: true, supplyDuct: true, returnDuct: true },
    ducts: null, refrigerant: null, condensate: null, clashes: [], issues: [], ...extra,
  } as unknown as UnifiedAutoRouteResult, SCENE);
}
function ductRow(diagnostics: Diagnostics) {
  const unit = { unitId: 'u1', unitLabel: 'FDU224', tag: 'DU-1', status: 'kept', services: [], notes: [], terminalIds: ['t1'], diagnostics };
  return problemsOf({ ducts: { elementsToAdd: [], removeElementIds: [], terminalUpdates: [], issues: [], units: [unit] } })[0]!;
}

const NAME = "RTU-1's supply";
const DUCT_CAUSES: ReadonlyArray<[string, Diagnostics]> = [
  ...NO_LAYOUT_CAUSES.map((cause): [string, Diagnostics] => [`the search: ${cause}`, [why(sentence(cause, 'SAD-7')), noLayout(null)]]),
  ['equipment in front of the collar', [why("SAD-7 stands 300 mm in front of the collar: the duct cannot turn before it (the connector and the collar's elbow need about 1150 mm). Move it further from the unit, or to one side."), noLayout(null)]],
  ['the time allowed', [why('The time allowed ran out (300 s a unit) before the search found a layout. Allow it more time (Route defaults, Time per unit).'), noLayout(null)]],
  ['the time allowed, zoned', [noLayout(null, ['One main along the collar\'s axis: the time allowed ran out'])]],
  ['a zone with no branch', [noLayout(null, ['One main along the collar\'s axis: no branch from the main reaches SAD-7 clear of what is round it'])]],
  ['a zone with no runout', [noLayout(null, ['One main along the collar\'s axis: SAD-7 has no runout position a branch off the main can reach'])]],
  ['no crossover', [noLayout(null, [], 'no crossover fits past the duct in the way: the void is 450 mm at the crossing, the two ducts need 620')]],
  ['round', [error('DU_AUTO_NO_LAYOUT', noLayoutMessage('round', null, [], null))]],
  ['plenum', [error('DU_AUTO_NO_LAYOUT', 'No plenum layout fits these terminals (at most four, two per face, within about 4 m); try Trunk.')]],
  ['designed whole', [error('DU_AUTO_NO_LAYOUT', 'Not designed: the return ducts cannot be run in this void, and the unit is designed whole.')]],
  ['no collar', [error('DU_AUTO_NO_PORT', 'FDUM22 has no return collar.')]],
  ['not in the drawing', [error('DU_AUTO_NO_PORT', 'The unit is not in the drawing.')]],
  ['collar off the roof', [error('DU_AUTO_NO_PORT', `${NAME} collar faces off the roof: turn the unit so its collars face over the building, where its ducts can drop into the void.`)]],
  ['collar away from the building', [error('DU_AUTO_NO_PORT', `${NAME} collar does not face the building: turn the unit so its collars face the outside wall its ducts go through (within 3 m).`)]],
  ['too close to the wall', [error('DU_AUTO_NO_PORT', 'RTU-1 is too close to the wall: its supply duct needs 240 mm more between its collar and the wall to turn up beside it. Move the unit away from the wall.')]],
  ['through the wall into no room', [error('DU_AUTO_NO_PORT', `${NAME} duct would come through the wall into no room: move the unit in front of the room it serves.`)]],
  ['drop from the curb', [error('DU_AUTO_NO_PORT', `${NAME} drop from the curb to its elbow in the void is 300 mm: its flexible connector, the transition and the elbow need 700 mm. A deeper void, or terminals that stand lower in it, give it room.`)]],
  ['collar above the void', [error('DU_AUTO_NO_PORT', `${NAME} collar is above the void's duct level: lower the unit, or raise the soffit.`)]],
  ['collar under the void', [error('DU_AUTO_NO_PORT', `${NAME} collar is 200 mm under the void's duct level: two elbows need 450 mm. Hang it higher or lower, so its collar is in the void or clear below it.`)]],
  ['riser too short', [error('DU_AUTO_NO_PORT', `${NAME} rises 120 mm from its collar to its elbow in the void: its flexible connector, the transition and the elbow need 400 mm. Hang it on its side, or give it a higher soffit.`)]],
  ['no fan data', [error('DU_AUTO_NO_DATA', 'FDU224 has no airflow data: enter its airflow to size the ducts.')]],
  ['occupied', [error('DU_AUTO_OCCUPIED', 'The supply collar already has a duct; tick Rebuild existing to replace it.')]],
  ['a wall', [error('DU_AUTO_WALL', 'The duct passes through an exterior wall.')]],
  ['a clash', [error('DU_CLASH', 'The duct crosses the equipment beside it.')]],
  ['doubling back', [error('DU_AUTO_DOUBLE_BACK', 'The duct to SAD-7 runs back along itself.')]],
];

describe('every cause the engines give is said, never the catch-all', () => {
  it.each(DUCT_CAUSES)('ducts, %s', (_name, diagnostics) => {
    const row = ductRow(diagnostics);
    expect(row.reason).not.toBe('');
    expect(row.reason).not.toMatch(CATCH_ALL);
    expect(row.reason.length).toBeLessThanOrEqual(110);
    expect(row.todo).not.toMatch(NOTHING_TO_DO);
    expect(row.todo).not.toBe('');
  });

  it('the search\'s causes each keep their own words', () => {
    const reasons = NO_LAYOUT_CAUSES.map((cause) => ductRow([why(sentence(cause, 'SAD-7')), noLayout(null)]).reason);
    expect(new Set(reasons).size).toBe(NO_LAYOUT_CAUSES.length);
  });

  it('time run out is said as that', () => {
    expect(ductRow([why('The time allowed ran out (20 s a unit) before the search found a layout.'), noLayout(null)]).reason).toBe('the search ran out of time');
  });

  const REJECTIONS: Record<UnitRejection, true> = { approach: true, clash: true, 'clearance-zone': true, 'kit-spacing': true, 'no-route': true, equipment: true, other: true };
  it.each(Object.keys(REJECTIONS))('refrigerant, %s', (cause) => {
    const row = problemsOf({ refrigerant: { unconnectedIndoorIds: ['u1'], connectedIndoorIds: [], issues: [], diagnosis: { u1: cause } } })[0]!;
    expect(row.reason).not.toBe('');
    expect(row.todo).not.toBe('');
  });

  it.each([
    ['about 24 m of drain to G-1 needs about 240 mm of fall; the void gives about 100 mm (no drain pump) — 140 mm short', "its drain can't fall far enough"],
    ['lacks 80 mm of fall (network level)', "its drain can't fall far enough"],
    ['termination capacity limit reached', 'its drain point takes no more drains'],
    ['no plan route to any termination', 'no drain route reaches a gully'],
    ['a service crossing has no feasible clearance', 'a service crossing has no feasible clearance'],
    ['No outlet can be reached clear of the units round it: place a roof drain or gully near it.', 'no outlet can be reached clear of the units round it'],
  ])('drains, %s', (reason, said) => {
    const row = problemsOf({ condensate: { perUnit: [{ unitId: 'u1', label: 'FDU224', status: 'infeasible', reason }], metrics: { unitsConnected: 0, unitsTotal: 1 } } })[0]!;
    expect(row.reason).toBe(said);
    expect(row.todo).not.toBe('');
  });

  it('a collar that already has a duct: a row of its own, with how many wait for it', () => {
    const rows = problemsOf({ ducts: {
      elementsToAdd: [], removeElementIds: [], terminalUpdates: [], issues: [], units: [], unservedTerminalIds: ['t1'],
      busyCollars: [{ unitId: 'u1', service: 'supply', portId: 'supply', terminalIds: ['t1'] }],
    } });
    expect(rows.map((row) => `${row.reason} · ${row.facts}`)).toEqual(['its supply collar already has a duct · 1 diffuser not connected']);
  });
});

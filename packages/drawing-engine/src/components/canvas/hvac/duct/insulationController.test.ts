/**
 * The Ducts button on the drawing (docs/hvac-duct-insulation.md, part 2): which ducts a click acts on, one undo step, what
 * it remembers on the units, and what it says.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement } from '../../../../types';

import { resolveUnitAirPorts } from './ductAirPorts';
import { buildDuctRunDraftElement } from './ductDraft';
import { applyDuctSegmentEdit } from './ductSegmentEdits';
import { ductSegmentOptions } from './ductSegmentOptions';
import { readDuctRunSpec, type DuctRunSpec } from './ductTypes';
import {
  insulationScopes, nextInsulation, scopeState, shortRuns, shortText, switchInsulation, unitRunIds, useInsulationNoticeStore,
} from './insulationController';
import { readUnitInsulation } from './unitInsulation';

const unit = (id: string, x: number): HvacElement => ({
  id, type: 'ducted-ac', position: { x, y: 0 }, rotation: 0, width: 1084, depth: 697, height: 300, elevation: 2600, mountType: 'ceiling', label: id, supplyZoneRatio: 0.5,
  properties: { modelCode: 'FDUM22KXE6F-W' },
});
const units = [unit('u1', 0), unit('u2', 8000)];
const main = (owner: HvacElement, id: string, service: 'supply' | 'return' = 'supply') => {
  const port = resolveUnitAirPorts(owner).find((entry) => entry.kind === service)!;
  return buildDuctRunDraftElement({ port, points: [{ x: port.lip.x + 3000 * port.normal.x, y: port.lip.y + 3000 * port.normal.y }] }, id);
};
/** A branch off `parent`'s side. */
const branch = (parent: HvacElement, id: string): HvacElement => {
  const spec = readDuctRunSpec(parent)!;
  const at = spec.path[0]!;
  const element = buildDuctRunDraftElement({
    origin: { kind: 'free', point: { x: at.x + 600, y: at.y - 1500 }, bottomZ: at.z, service: 'supply' }, points: [{ x: at.x + 2500, y: at.y - 1500 }],
    legSizes: [{ widthMm: 250, heightMm: 150 }],
  }, id);
  const own = readDuctRunSpec(element)!;
  return { ...element, properties: { ...element.properties, ductRun: { ...own, start: { kind: 'tap', parentRunId: parent.id, legIndex: 0, stationMm: 1500, side: 1, style: 'shoe-45', vcd: false } } } };
};
const m1 = main(units[0]!, 'm1');
const scene = [...units, m1, branch(m1, 'b1'), main(units[0]!, 'r1', 'return'), main(units[1]!, 'm2')];
const state = () => useSmartDrawingStore.getState();
const spec = (id: string) => readDuctRunSpec(state().hvacElements.find((element) => element.id === id)!)!;
const choiceOf = (id: string) => readUnitInsulation(state().hvacElements.find((element) => element.id === id));
const scopesNow = (selected: string[] = []) => insulationScopes(state().hvacElements, selected);

beforeEach(() => {
  useSmartDrawingStore.setState(useSmartDrawingStore.getInitialState(), true);
  useSmartDrawingStore.setState({ hvacElements: scene });
  state().saveToHistory('Load');
  useInsulationNoticeStore.getState().setNotice(null);
});

describe('which ducts a click acts on', () => {
  it('all of them with nothing selected, and the units with them', () => {
    const [scope, ...more] = scopesNow();
    expect(more).toEqual([]);
    expect(scope).toMatchObject({ kind: 'drawing', label: 'Ducts', words: 'all ducts', runIds: ['m1', 'b1', 'r1', 'm2'], unitIds: ['u1', 'u2'] });
    // (A wall, a pipe or a terminal selected is nothing selected.)
    expect(scopesNow(['elsewhere'])[0]!.kind).toBe('drawing');
  });

  it("the selected unit's: its collars' ducts and their branches", () => {
    expect(unitRunIds(scene, 'u1').sort()).toEqual(['b1', 'm1', 'r1']);
    const scopes = scopesNow(['u1']);
    expect(scopes.map((scope) => scope.kind)).toEqual(['unit', 'drawing']);
    expect(scopes[0]).toMatchObject({ label: 'DU-1', words: "DU-1's ducts", unitIds: ['u1'] });
    expect([...scopes[0]!.runIds].sort()).toEqual(['b1', 'm1', 'r1']);
  });

  it('the selected duct, then its unit, then all', () => {
    const scopes = scopesNow(['b1']);
    expect(scopes.map((scope) => [scope.kind, scope.label])).toEqual([['ducts', 'This duct'], ['unit', 'DU-1'], ['drawing', 'Ducts']]);
    expect([scopes[0]!.runIds, scopes[0]!.unitIds]).toEqual([['b1'], []]);
    expect(scopesNow(['b1', 'm2'])[0]).toMatchObject({ label: '2 ducts', runIds: ['b1', 'm2'] });
  });
});

describe('what it says they are, and what a click makes them', () => {
  it('insulated, bare, or some of each', () => {
    const [all] = scopesNow();
    expect(scopeState(state().hvacElements, all!, state().ductSettings)).toEqual({ state: 'bare', insulated: 0, bare: 4, short: 0 });
    switchInsulation(scopesNow(['m1'])[0]!, 'nbr');
    const some = scopeState(state().hvacElements, all!, state().ductSettings);
    expect(some).toEqual({ state: 'mixed', insulated: 1, bare: 3, short: 0 });
    // Most are bare: the next click insulates the rest; most insulated: it makes them bare.
    expect(nextInsulation(some)).toBe('nbr');
    expect(nextInsulation({ state: 'mixed', insulated: 3, bare: 1 })).toBe('bare');
    expect([nextInsulation({ state: 'nbr', insulated: 4, bare: 0 }), nextInsulation({ state: 'bare', insulated: 0, bare: 4 })]).toEqual(['bare', 'nbr']);
  });

  it("with no ducts yet: what the units' new ducts would be", () => {
    useSmartDrawingStore.setState({ hvacElements: units });
    state().setDuctSettings({ defaultConstruction: 'gi-nbr' });
    const [all] = scopesNow();
    expect(scopeState(state().hvacElements, all!, state().ductSettings).state).toBe('nbr');
    switchInsulation(all!, 'bare');
    expect([choiceOf('u1'), choiceOf('u2')]).toEqual(['bare', 'bare']);
    expect(scopeState(state().hvacElements, all!, state().ductSettings).state).toBe('bare');
    expect(useInsulationNoticeStore.getState().notice).toMatchObject({ title: 'New ducts will be bare', detail: '2 units' });
  });
});

describe('a click', () => {
  it('changes the ducts and what their units remember, as one undo step', () => {
    const before = state().hvacElements;
    const [all] = scopesNow();
    const change = switchInsulation(all!, 'nbr');
    expect(change.runs).toHaveLength(4);
    expect(['m1', 'b1', 'r1', 'm2'].map((id) => [spec(id).construction, spec(id).insulationThicknessMm]))
      .toEqual([['gi-nbr', 25], ['gi-nbr', 25], ['gi-nbr', 19], ['gi-nbr', 25]]);
    expect([choiceOf('u1'), choiceOf('u2')]).toEqual(['nbr', 'nbr']);
    expect(state().history[state().historyIndex]!.action).toBe('Insulate ducts');
    const steps = state().history.length;
    switchInsulation(scopesNow()[0]!, 'bare');
    expect(state().history).toHaveLength(steps + 1);
    expect(['m1', 'b1', 'r1', 'm2'].every((id) => spec(id).construction === 'gi-bare' && spec(id).insulationThicknessMm === 0)).toBe(true);
    expect([choiceOf('u1'), choiceOf('u2')]).toEqual(['bare', 'bare']);
    state().undo();
    expect([spec('m1').construction, choiceOf('u1')]).toEqual(['gi-nbr', 'nbr']);
    state().undo();
    expect(state().hvacElements.map((element) => [element.id, element.properties])).toEqual(before.map((element) => [element.id, element.properties]));
  });

  it("one unit's alone leaves the rest, and one duct's its unit's choice", () => {
    switchInsulation(scopesNow(['u1'])[0]!, 'nbr');
    expect([spec('m1').construction, spec('m2').construction, choiceOf('u1'), choiceOf('u2')]).toEqual(['gi-nbr', 'gi-bare', 'nbr', null]);
    switchInsulation(scopesNow(['m1'])[0]!, 'bare');
    expect([spec('m1').construction, spec('b1').construction, choiceOf('u1')]).toEqual(['gi-bare', 'gi-nbr', 'nbr']);
  });

  it('says how much rubber, and what it costs', () => {
    switchInsulation(scopesNow()[0]!, 'nbr');
    const { notice } = useInsulationNoticeStore.getState();
    expect(notice!.title).toBe('4 ducts insulated');
    expect(notice!.detail).toMatch(/^\d+(\.\d)? m² of rubber, about USD [\d,]+ more$/);
    expect(notice!.short).toBeNull();
    switchInsulation(scopesNow()[0]!, 'nbr', { thicknessMm: 32 });
    expect(useInsulationNoticeStore.getState().notice!.title).toBe('4 ducts now 32 mm');
    switchInsulation(scopesNow()[0]!, 'bare');
    expect(useInsulationNoticeStore.getState().notice!.title).toBe('Insulation removed from 4 ducts');
    expect(useInsulationNoticeStore.getState().notice!.detail).toMatch(/ less$/);
  });

  it('changes nothing where there is nothing to change', () => {
    const steps = state().history.length;
    // (The first says so on the units; the second has nothing left to say.)
    switchInsulation(scopesNow(['m1'])[0]!, 'bare');
    expect(state().history).toHaveLength(steps);
    expect(useInsulationNoticeStore.getState().notice).toBeNull();
  });

  it('keeps what had no room for it, and its words', () => {
    const marked = { ...scene[2]!, properties: { ...scene[2]!.properties, ductRun: { ...(scene[2]!.properties.ductRun as DuctRunSpec), insulationWantedMm: 25 } } };
    useSmartDrawingStore.setState({ hvacElements: [...scene.slice(0, 2), marked, ...scene.slice(3)] });
    expect(shortRuns(state().hvacElements, ['m1', 'b1'])).toEqual([{ runId: 'm1', wantedMm: 25, thicknessMm: 0 }]);
    expect(shortText([])).toBeNull();
    expect(shortText([{ runId: 'a', wantedMm: 25, thicknessMm: 0 }])).toBe('1 duct has no room for 25 mm: 1 stays bare.');
    expect(shortText([{ runId: 'a', wantedMm: 25, thicknessMm: 19 }, { runId: 'b', wantedMm: 25, thicknessMm: 19 }, { runId: 'c', wantedMm: 25, thicknessMm: 0 }]))
      .toBe('3 ducts have no room for 25 mm: 2 take 19 mm, 1 stays bare.');
  });
});

describe("a duct's card", () => {
  it('offers its run bare or in each stock sheet, what it has marked', () => {
    const options = ductSegmentOptions(state().hvacElements, state().ductSettings, 'm1', 'leg:0').filter((option) => option.id.startsWith('insulation:'));
    expect(options.map((option) => [option.title, Boolean(option.current)])).toEqual([
      ['Bare', true], ['13 mm', false], ['19 mm', false], ['25 mm', false], ['32 mm', false], ['40 mm', false], ['50 mm', false],
    ]);
    expect(options.every((option) => option.group === 'tune')).toBe(true);
  });

  it('shows the whole run as it would be, its branches where they were', () => {
    const result = applyDuctSegmentEdit(state().hvacElements, state().ductSettings, { kind: 'insulation', runId: 'm1', thicknessMm: 25 });
    expect(result.action).toBe('Insulate duct');
    const run = result.updates.find((element) => element.id === 'm1')!;
    expect([readDuctRunSpec(run)!.construction, readDuctRunSpec(run)!.insulationThicknessMm]).toEqual(['gi-nbr', 25]);
    expect(applyDuctSegmentEdit(state().hvacElements, state().ductSettings, { kind: 'insulation', runId: 'm1', thicknessMm: 0 }).action).toBe('Remove duct insulation');
  });
});

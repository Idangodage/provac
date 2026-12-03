/**
 * Nearby diffusers share a branch (the user, 2 December 2026: "if there are diffusers somewhat near and if common duct
 * can served for atleast two maintianing possible flexible duct for each diffuer or minimum duct part from those branch
 * duct is managable"). Their room of 1 December (__fixtures__/users-room-1201.json: one MHI FDUM140, 9 supply diffusers
 * in staggered rows standing in four columns, 31.2 x 21.3 m, insulated) was laid as a straight trunk with a take-off for
 * every diffuser: 9 branches, 86 m of rigid duct, 7,435 (rectangular throughout, the app's rates). Its tree router runs
 * grouped there (9 terminals, its exact search takes 8) and finds no tree; the whole-layout search ran only above 16.
 * Now every service of two or more has its whole layout searched: the diffusers hang on a few branches, each by its own
 * flexible runout, a short rigid stub, or the branch's end; here, rectangular throughout with this project's
 * square-to-round branch ends, by a short rigid stub or the branch's end (no round side collar, as the tree router).
 */
import { afterEach, describe, expect, it } from 'vitest';

import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement } from '../../../../types';
import scene from '../__fixtures__/users-room-1201.json';

import { inspectAutoDuctRouting } from './ductAutoLayout';
import { planAutoRouteDucts } from './ductAutoRoute';
import { ductWallInputs } from './ductBuilding';
import { savedDuctSettings } from './ductSettings';
import { readDuctRunSpec, type DuctRunSpec } from './ductTypes';

/** The unit's time: its tree router (a grouped search on this room) stops early, the whole-layout search follows it. */
const BUDGET_MS = 60_000;
const TODAY_COST = 7435;
const TODAY_RIGID_MM = 86_100;

const lengthMm = (spec: DuctRunSpec, from = 0, to = spec.path.length - 1) => {
  let total = 0;
  for (let index = from; index < to; index += 1) {
    const a = spec.path[index]!;
    const b = spec.path[index + 1]!;
    total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return total;
};

describe("the user's room of 1 December 2026: nearby diffusers share a branch", () => {
  afterEach(() => inspectAutoDuctRouting(null));

  it('hangs its 9 diffusers on a few shared branches, each on its own runout, for far less duct', { timeout: 600_000 }, () => {
    useSmartDrawingStore.setState(useSmartDrawingStore.getInitialState(), true);
    useSmartDrawingStore.setState({ ...scene, buildingParts: [], selectedIds: [] } as never);
    const state = useSmartDrawingStore.getState();
    const settings = { ...savedDuctSettings(scene.ductSettings as never), autoTimeBudgetMs: BUDGET_MS };
    const result = planAutoRouteDucts(state.hvacElements, { supply: true, return: false }, {
      settings, shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: true, scope: 'drawing', walls: ductWallInputs(state.walls),
      rooms: state.rooms.map((room) => ({ id: room.id, vertices: room.vertices })),
    });
    const [unit] = result.units;
    expect(unit!.status).toBe('designed');
    const [supply] = unit!.services;
    expect(supply!.layout).toMatch(/^Whole layout: /);
    expect(supply!.terminals).toBe(9);

    const runs = result.elementsToAdd.flatMap((element: HvacElement) => {
      const spec = readDuctRunSpec(element);
      return spec?.service === 'supply' ? [{ id: element.id, spec }] : [];
    });
    const byId = new Map(runs.map((run) => [run.id, run]));
    const parentOf = (spec: DuctRunSpec) => (spec.start.kind === 'tap' || spec.start.kind === 'split-branch' ? spec.start.parentRunId : null);
    const toTerminals = runs.filter((run) => run.spec.end.kind === 'terminal');
    expect(toTerminals).toHaveLength(9);
    // Each diffuser on its own flexible runout.
    for (const run of toTerminals) expect(run.spec.end.kind === 'terminal' && run.spec.end.flex).toBe(true);
    // Shared: diffusers hang off branches, not each off the main from the collar (today every one of the 9 did).
    const root = runs.find((run) => run.spec.start.kind === 'unit-port')!;
    const offTheRoot = toTerminals.filter((run) => parentOf(run.spec) === root.id);
    expect(offTheRoot.length).toBeLessThan(4);
    // Ducts past the collar's own that serve two or more diffusers: a branch taken off the main, or an outlet of a split
    // that runs down a column (today: none, every branch served one).
    const downstream = (id: string): number => {
      const run = byId.get(id)!;
      return (run.spec.end.kind === 'terminal' ? 1 : 0)
        + runs.filter((child) => parentOf(child.spec) === id).reduce((sum, child) => sum + downstream(child.id), 0);
    };
    const shared = runs.filter((run) => run.id !== root.id && downstream(run.id) >= 2);
    expect(shared.length).toBeGreaterThanOrEqual(2);
    // Far less rigid duct and first cost than one branch a diffuser.
    const rigidMm = runs.reduce((sum, run) => {
      const flexLast = run.spec.end.kind === 'terminal' && run.spec.end.flex;
      return sum + lengthMm(run.spec, 0, run.spec.path.length - (flexLast ? 2 : 1));
    }, 0);
    expect(rigidMm).toBeLessThan(0.75 * TODAY_RIGID_MM);
    expect(unit!.firstCost!).toBeLessThan(0.75 * TODAY_COST);
  });
});

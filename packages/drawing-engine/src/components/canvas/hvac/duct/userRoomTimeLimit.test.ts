/**
 * The user's room of 1 December 2026 (__fixtures__/users-room-1201.json, rebuilt from their screenshot: one MHI FDUM140,
 * 9 supply diffusers and 6 return grilles spread over 31.2 × 21.3 m, insulated), which ran in Auto route for over half
 * an hour: each of its designs had five fresh minutes of its own. Its unit's time is now its own, shared by every design
 * (ductUnitClock.ts): with a short time per unit, no tree-router call starts once that time is spent, in either of its
 * two designs; the unit is laid all the same, and says its search was cut short.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { useSmartDrawingStore } from '../../../../store';
import scene from '../__fixtures__/users-room-1201.json';

import { inspectAutoDuctRouting } from './ductAutoLayout';
import { planAutoRouteDucts } from './ductAutoRoute';
import { ductWallInputs } from './ductBuilding';
import { savedDuctSettings } from './ductSettings';

const BUDGET_MS = 30_000;

describe("the user's room of 1 December 2026: one time for its unit", () => {
  afterEach(() => inspectAutoDuctRouting(null));

  it('starts no router search past the unit\'s time in either design, and lays the unit, said as cut short', { timeout: 600_000 }, () => {
    useSmartDrawingStore.setState(useSmartDrawingStore.getInitialState(), true);
    useSmartDrawingStore.setState({ ...scene, buildingParts: [], selectedIds: [] } as never);
    const state = useSmartDrawingStore.getState();
    // As the app opens the saved drawing: insulated new ducts (it did not choose bare), the time per unit set short.
    const settings = { ...savedDuctSettings(scene.ductSettings as never), autoTimeBudgetMs: BUDGET_MS };
    expect(settings.defaultConstruction).toBe('gi-nbr');
    // Each tree-router call as it starts (its end less its own time: the inspector hears it when it ends).
    const starts: number[] = [];
    inspectAutoDuctRouting((entry) => { starts.push(Date.now() - Math.max(0, entry.ms)); });
    const began = Date.now();
    const result = planAutoRouteDucts(state.hvacElements, { supply: true, return: true }, {
      settings, shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: true, scope: 'drawing', walls: ductWallInputs(state.walls),
      rooms: state.rooms.map((room) => ({ id: room.id, vertices: room.vertices })),
    });
    const took = Date.now() - began;
    // (Each design's own fresh time, before: its second design's calls began up to a whole time after the first's ran
    // out, and the first call of every router started however late it was. The unit's clock starts a moment after the
    // plan, once its terminals are assigned: 2 s allowed for that.)
    for (const start of starts) expect(start - began).toBeLessThanOrEqual(BUDGET_MS + 2_000);
    const [unit] = result.units;
    // Its search was cut short, and says so.
    expect(unit!.exact).toBe(false);
    // Laid all the same where its routers had their time (its supply from a starting layout, its return from the router;
    // on a machine slow enough to spend the whole time on the starting layouts, no router started, as it must not).
    if (starts.length) expect(unit!.status).toBe('designed');
    // Its time, then only what follows a stopped search (sizing and checking what it has, the tidy pass's own allowance).
    expect(took).toBeLessThan(BUDGET_MS + 120_000);
  });
});

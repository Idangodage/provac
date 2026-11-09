// Drains follow a unit moved up or down on the user's building (its routed scene, where it exists): a drain that
// passes under a duct is not "through" it (the re-fit judges ducts by height, as the router does). And its ceiling
// moved: what is on it rides, the drains follow.
import fs from 'node:fs';

import { describe, expect, it } from 'vitest';

import { applyScenarioCommand } from '../../../../building/buildingCommands';
import { planCeilingMove } from '../../../../building/ceilingMove';
import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement } from '../../../../types';
import { condensateEditContext } from '../condensate/condensateEditController';
import { setActiveDuctSettings } from '../duct/ductSettings';
import { setActivePipeRoutingSettings } from '../pipeRoutingSettings';

import { ceilingMoveCondensate, ceilingMoveServices, ceilingMoveStructureMm } from './ceilingMoveCommand';
import { planHvacMove } from './hvacMoveModel';

const SCENE = 'D:/claude-perf/scenes/building-routed.json';

describe.skipIf(!fs.existsSync(SCENE))('drains follow a unit raised on the user\'s building', () => {
  it('each ducted unit raised 50 mm: its drains re-fit, none left stale', () => {
    const { scene } = JSON.parse(fs.readFileSync(SCENE, 'utf8'));
    useSmartDrawingStore.setState({ ...scene, buildingParts: [] } as never);
    setActivePipeRoutingSettings(scene.pipeRoutingSettings);
    if (scene.ductSettings) setActiveDuctSettings(scene.ductSettings);
    const elements: HvacElement[] = useSmartDrawingStore.getState().hvacElements;
    const ducted = elements.filter((element) => element.type === 'ducted-ac');
    expect(ducted.length).toBeGreaterThan(0);
    for (const unit of ducted) {
      const plan = planHvacMove(elements, { ids: [unit.id], delta: { x: 0, y: 0, z: 50 } },
        { ductSettings: useSmartDrawingStore.getState().ductSettings, condensate: condensateEditContext() });
      expect(plan.messages.filter((message) => message.includes('could not follow')), unit.id).toEqual([]);
      const drainsChanged = [...plan.updated, ...plan.add].filter((element) => element.type === 'condensate-pipe').length;
      expect(drainsChanged, `${unit.id}: its drains re-fit`).toBeGreaterThan(0);
    }
  }, 120_000);

  it('its board ceiling raised 60 and 200 mm, and lowered 100: everything on it rides, every drain follows', () => {
    const { scene } = JSON.parse(fs.readFileSync(SCENE, 'utf8'));
    useSmartDrawingStore.setState({ ...scene, buildingParts: [] } as never);
    setActivePipeRoutingSettings(scene.pipeRoutingSettings);
    if (scene.ductSettings) setActiveDuctSettings(scene.ductSettings);
    let state = useSmartDrawingStore.getState();
    // The building as the Building panel makes it: a clay roof over a board ceiling at the units' 2400.
    state.commitBuildingCommand('Building', applyScenarioCommand('clay-roof-board', [], state.walls, state.rooms, { wallTopMm: 2700, ceilingMm: 2400 }));
    state = useSmartDrawingStore.getState();
    const ceiling = state.buildingParts.find((part) => part.kind === 'ceiling')!;
    const drains = state.hvacElements.filter((element) => element.type === 'condensate-pipe').length;
    for (const levelMm of [2460, 2600, 2300]) {
      const plan = planCeilingMove(state.buildingParts, state.walls, state.rooms, state.hvacElements, { partId: ceiling.id, levelMm })!;
      expect(plan.levelMm).toBe(levelMm);
      // The ducted units sit at the ceiling's face, in its clear space: they ride as they were, not lifted out of it.
      expect(plan.moves.filter((move) => move.why === 'lifted')).toEqual([]);
      const condensate = ceilingMoveCondensate(condensateEditContext(), plan, ceilingMoveStructureMm(state, plan));
      const services = ceilingMoveServices(state.hvacElements, plan, { ductSettings: state.ductSettings, rooms: state.rooms, condensate });
      expect(services.messages, `ceiling to ${levelMm}`).toEqual([]);
      const moved = new Map([...(services.plan?.updated ?? []), ...(services.plan?.add ?? [])].map((element) => [element.id, element]));
      for (const move of plan.moves) expect(moved.get(move.unitId)?.elevation, move.unitId).toBe(state.hvacElements.find((element) => element.id === move.unitId)!.elevation + move.dz);
      expect([...moved.values()].filter((element) => element.type === 'condensate-pipe').length, `ceiling to ${levelMm}: its drains re-fit`).toBe(drains);
    }
  }, 180_000);
});

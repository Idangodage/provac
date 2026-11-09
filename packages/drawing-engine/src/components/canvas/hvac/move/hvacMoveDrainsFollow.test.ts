// Drains follow a unit moved up or down on the user's building (its routed scene, where it exists): a drain that
// passes under a duct is not "through" it (the re-fit judges ducts by height, as the router does).
import fs from 'node:fs';

import { describe, expect, it } from 'vitest';

import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement } from '../../../../types';
import { condensateEditContext } from '../condensate/condensateEditController';
import { setActiveDuctSettings } from '../duct/ductSettings';
import { setActivePipeRoutingSettings } from '../pipeRoutingSettings';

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
});

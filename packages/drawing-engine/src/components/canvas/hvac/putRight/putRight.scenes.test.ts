/**
 * Put it right on the user's own drawings, through the app's own Auto route (minutes of routing, so only on request:
 * `PUT_RIGHT_SCENES=1 npx vitest run src/components/canvas/hvac/putRight/putRight.scenes.test.ts`).
 *
 * - Their open space of 19 November (__fixtures__/users-rooftop-room.json): the void 150 mm deep for a UATQ180's
 *   ducts. One click raises the roof slab as far as the ducts need over the diffusers seated flush in the ceiling,
 *   seats them, and lays the room.
 * - Their building of 23 October as drawn (__fixtures__/usersBuilding.ts): the FDU224 turned away from its terminals,
 *   too few terminals everywhere. One click turns it, adds the terminals the advice asks for, and every service is
 *   laid, as the building they put right by hand.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { useSmartDrawingStore } from '../../../../store';
import type { BuildingPart, SlabPart } from '../../../../types';
import scene from '../__fixtures__/users-rooftop-room.json';
import { drawUsersBuilding, USERS_BUILDING_IDS } from '../__fixtures__/usersBuilding';
import { applyAutoRoutePreview, discardAutoRoutePreview, runAutoRoute, type AutoRouteRunOptions } from '../autoRouteController';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import { DEFAULT_AUTO_DUCT_SHAPE } from '../duct/ductAutoLayout';
import { isDuctTerminalElement } from '../duct/ductTerminals';
import { readDuctRunSpec } from '../duct/ductTypes';
import { inlineTaskRunner, withTaskRunner } from '../parallel/taskRunner';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import { PUT_IT_RIGHT_STEP, putItRight } from './putRightController';
import { usePutRightStore } from './putRightStore';

const ENABLED = Boolean((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.PUT_RIGHT_SCENES);

async function autoRoute(options: AutoRouteRunOptions): Promise<UnifiedAutoRouteResult> {
  runAutoRoute(options);
  const started = Date.now();
  for (;;) {
    const preview = useCondensatePreviewStore.getState();
    if (preview.unified && !preview.running) return preview.unified;
    if (preview.message) throw new Error(preview.message);
    if (Date.now() - started > 1_500_000) throw new Error('Auto route took too long');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

const reachedTerminals = (result: UnifiedAutoRouteResult) => result.ducts!.elementsToAdd.flatMap((run) => {
  const end = readDuctRunSpec(run)?.end;
  return end?.kind === 'terminal' ? [end.terminalId] : [];
});

describe.runIf(ENABLED)("Put it right on the user's drawings", () => {
  // Each drawing from an empty store: drawUsersBuilding sets only equipment, walls and rooms, so without this the
  // building is routed under room 3's roof slab and ceiling, with that room's duct settings.
  beforeEach(() => {
    discardAutoRoutePreview();
    usePutRightStore.getState().clear();
    useSmartDrawingStore.setState(useSmartDrawingStore.getInitialState(), true);
  });

  it('their open space over a 150 mm void: the roof slab raised, the diffusers seated, the room laid', { timeout: 1_800_000 }, async () => {
    useSmartDrawingStore.setState({ ...(scene as unknown as Record<string, unknown>), selectedIds: [] } as never);
    useSmartDrawingStore.getState().saveToHistory('Load the room');
    const drawn = useSmartDrawingStore.getState();
    await withTaskRunner(inlineTaskRunner, async () => {
      const asDrawn = await autoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: false }, scope: 'drawing',
        profile: undefined, duct: { shape: DEFAULT_AUTO_DUCT_SHAPE, fanSpeed: 'hi', rebuildExisting: false } });
      expect(asDrawn.ducts!.units[0]!.status).toBe('kept');
      const outcome = await putItRight();
      expect(outcome, 'Put it right did not run').not.toBeNull();
      // eslint-disable-next-line no-console
      console.log(`room 3: ${outcome!.rounds} round(s), ${outcome!.seconds} s: ${outcome!.changes.map((change) => change.title).join(' | ')}`);
      expect(outcome!.changes.map((change) => change.kind)).toEqual(['raise', 'seat']);
      expect(outcome!.stillOpen).toEqual([]);
      const state = useSmartDrawingStore.getState();
      expect((state.buildingParts.find((part: BuildingPart) => part.kind === 'slab') as SlabPart).topMm).toBe(3550);
      const result = useCondensatePreviewStore.getState().unified!;
      expect(result.ducts!.units[0]!.status).toBe('designed');
      const diffusers = state.hvacElements.filter(isDuctTerminalElement).map((element) => element.id).sort();
      expect([...new Set(reachedTerminals(result))].sort()).toEqual(diffusers);
      expect(applyAutoRoutePreview()).toMatch(/applied/i);
      const applied = useSmartDrawingStore.getState();
      expect(applied.history[applied.historyIndex]!.action).toBe(PUT_IT_RIGHT_STEP);
      // One undo: the room as loaded (the slab, the walls and every unit where they were).
      applied.undo();
      const back = useSmartDrawingStore.getState();
      expect(JSON.stringify(back.buildingParts)).toBe(JSON.stringify(drawn.buildingParts));
      expect(JSON.stringify(back.hvacElements)).toBe(JSON.stringify(drawn.hvacElements));
    });
  });

  it('their building as drawn: the FDU224 turned, the terminals added, every service laid', { timeout: 3_600_000 }, async () => {
    drawUsersBuilding('as-drawn');
    useSmartDrawingStore.getState().saveToHistory('Draw the building');
    await withTaskRunner(inlineTaskRunner, async () => {
      const asDrawn = await autoRoute({ services: { gas: true, liquid: true, condensate: true, supplyDuct: true, returnDuct: true }, scope: 'drawing',
        profile: undefined, duct: { shape: 'optimal', fanSpeed: 'hi', rebuildExisting: false } });
      expect(asDrawn.ducts!.units.find((unit) => unit.unitId === USERS_BUILDING_IDS.fdu224)!.status).toBe('kept');
      const outcome = await putItRight({ timeAllowedMs: 3_000_000 });
      expect(outcome, 'Put it right did not run').not.toBeNull();
      // eslint-disable-next-line no-console
      console.log(`building: ${outcome!.rounds} round(s), ${outcome!.seconds} s: ${outcome!.changes.map((change) => change.title).join(' | ')}`);
      expect(outcome!.changes.map((change) => change.kind)).toContain('turn');
      expect(outcome!.stillOpen).toEqual([]);
      const result = useCondensatePreviewStore.getState().unified!;
      expect(result.ducts!.units.map((unit) => unit.status)).toEqual(['designed', 'designed', 'designed']);
      expect(result.refrigerant?.unconnectedIndoorIds).toEqual([]);
      expect(result.condensate?.perUnit.every((unit) => unit.status === 'pumped' || unit.status === 'gravity')).toBe(true);
      expect(applyAutoRoutePreview()).toMatch(/applied/i);
    });
  });
});

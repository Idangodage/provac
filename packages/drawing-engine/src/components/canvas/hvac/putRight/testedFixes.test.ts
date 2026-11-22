/**
 * A fix tried on a copy of the drawing before it is offered (tryFixesOnCopy), then accepted (acceptTestedFixes), on the
 * user's open space of 19 November with its diffusers flush in a 300 mm void (the user's hall of 21 November):
 *  - while it is tried, nobody sees the drawing change: its elements and building are the same objects;
 *  - the fix it finds lays everything on the copy;
 *  - accepted, the same commands change the drawing as ONE undo step, and the routes laid on the copy are the preview
 *    at once (no second run: the drawing is now what the copy was).
 */
import { describe, expect, it } from 'vitest';

import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement } from '../../../../types';
import scene from '../__fixtures__/users-rooftop-room.json';
import { discardAutoRoutePreview, runAutoRoute } from '../autoRouteController';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import { DEFAULT_AUTO_DUCT_SHAPE } from '../duct/ductAutoLayout';
import { inlineTaskRunner, withTaskRunner } from '../parallel/taskRunner';

import { acceptTestedFixes, PUT_IT_RIGHT_STEP, tryFixesOnCopy } from './putRightController';
import { putRightProblems } from './putRightProblems';
import { usePutRightStore } from './putRightStore';

function drawTheRoom(): void {
  discardAutoRoutePreview();
  usePutRightStore.getState().clear();
  const base = scene as unknown as { hvacElements: HvacElement[] } & Record<string, unknown>;
  const hvacElements = base.hvacElements.map((element) => (element.type === 'diffuser' ? { ...element, elevation: 2600 } : element));
  useSmartDrawingStore.setState({ ...base, hvacElements, selectedIds: [] } as never);
  useSmartDrawingStore.getState().saveToHistory('Load the room');
}

async function supplyOnly(): Promise<void> {
  runAutoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: false }, scope: 'drawing', profile: undefined,
    duct: { shape: DEFAULT_AUTO_DUCT_SHAPE, fanSpeed: 'hi', rebuildExisting: false } });
  for (;;) {
    const preview = useCondensatePreviewStore.getState();
    if (preview.unified && !preview.running) return;
    if (preview.message) throw new Error(preview.message);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe('a fix tried on a copy, then accepted', () => {
  it('the drawing untouched while it is tried; accepted, one undo step and the tested routes at once', { timeout: 1_200_000 }, async () => {
    drawTheRoom();
    await withTaskRunner(inlineTaskRunner, async () => {
      await supplyOnly();
      const { unified: failed, signatures } = useCondensatePreviewStore.getState();
      expect(putRightProblems(failed!).length).toBeGreaterThan(0);
      const before = useSmartDrawingStore.getState();
      const readings: number[] = [];
      const tested = await tryFixesOnCopy(failed!, signatures!, { progress: (reading) => readings.push(reading.fraction), stale: () => false });
      expect(tested).not.toBeNull();
      // Nobody saw the drawing change, nor the preview.
      const during = useSmartDrawingStore.getState();
      expect(during.hvacElements).toBe(before.hvacElements);
      expect(during.buildingParts).toBe(before.buildingParts);
      expect(during.walls).toBe(before.walls);
      expect(useCondensatePreviewStore.getState().unified).toBe(failed);
      expect(readings.length).toBeGreaterThan(0);
      // What it found lays everything on the copy: the roof slab raised (Put it right's own way).
      expect(tested!.cancelled).toBe(false);
      expect(tested!.kept.map((change) => change.kind)).toEqual(['raise']);
      expect(putRightProblems(tested!.best)).toEqual([]);
      expect(tested!.commands.map((entry) => entry.kind)).toEqual(['building']);

      // Accepted: the drawing becomes the copy, one undo step, the copy's routes the preview without a second run.
      const steps = useSmartDrawingStore.getState().history.length;
      expect(await acceptTestedFixes(tested!)).toBe(true);
      const after = useSmartDrawingStore.getState();
      const slab = after.buildingParts.find((part) => part.kind === 'slab') as { topMm: number };
      const was = before.buildingParts.find((part) => part.kind === 'slab') as { topMm: number };
      expect(slab.topMm).toBeGreaterThan(was.topMm);
      expect(after.history.length).toBe(steps + 1);
      expect(after.history[after.historyIndex]!.action).toBe(PUT_IT_RIGHT_STEP);
      expect(useCondensatePreviewStore.getState().unified).toBe(tested!.best);
      expect(usePutRightStore.getState().outcome?.changes.map((change) => change.kind)).toEqual(['raise']);
    });
    discardAutoRoutePreview();
  });
});

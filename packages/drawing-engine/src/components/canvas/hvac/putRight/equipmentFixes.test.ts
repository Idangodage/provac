/**
 * Equipment the drawing lacks, as the review's tested fix: the boxed cassette (__fixtures__/boxed-cassette-scene) in the
 * user's open space of 19 November (its walls and room, as the app draws them), with its outdoor unit and its floor
 * gully, then without the one or the other. Auto route leaves the refrigerant (or the drain) undone; the fix tried on
 * a copy adds the outdoor unit outside the room's nearest outside wall (or a floor drain point against the nearest
 * wall), lays everything to it, and accepted, the drawing has it and the routes appear.
 */
import { describe, expect, it } from 'vitest';

import { pointInRing } from '../../../../building/polygon2d';
import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement, Room } from '../../../../types';
import scene from '../__fixtures__/boxed-cassette-scene.json';
import room from '../__fixtures__/users-rooftop-room.json';
import { discardAutoRoutePreview, runAutoRoute, type AutoRouteRunOptions } from '../autoRouteController';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import { inlineTaskRunner, withTaskRunner } from '../parallel/taskRunner';

import { suggestDrainPoint, suggestOutdoorUnit } from './equipmentSuggestions';
import { acceptTestedFixes, tryFixesOnCopy } from './putRightController';
import { putRightProblems } from './putRightProblems';
import { usePutRightStore } from './putRightStore';

const base = scene as unknown as { hvacElements: HvacElement[] };
const space = room as unknown as { rooms: Room[] } & Record<string, unknown>;
/** The cassette, its outdoor unit and its gully, moved into the open space (12 m in from its north-west corner). */
const equipment = base.hvacElements.filter((element) => element.type !== 'refrigerant-pipe').map((element) => ({
  ...element, position: { x: element.position.x + 12_000, y: element.position.y + 10_000 },
}));

function drawWithout(drop: (element: HvacElement) => boolean): void {
  discardAutoRoutePreview();
  usePutRightStore.getState().clear();
  useSmartDrawingStore.setState({ ...space, buildingParts: [], hvacElements: equipment.filter((element) => !drop(element)), selectedIds: [] } as never);
  useSmartDrawingStore.getState().saveToHistory('Load the room');
}

async function route(services: AutoRouteRunOptions['services']): Promise<void> {
  runAutoRoute({ services, scope: 'drawing', profile: undefined });
  for (;;) {
    const preview = useCondensatePreviewStore.getState();
    if (preview.unified && !preview.running) return;
    if (preview.message) throw new Error(preview.message);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const NONE = { gas: false, liquid: false, condensate: false, supplyDuct: false, returnDuct: false };

describe('where an outdoor unit or a drain point would go', () => {
  it('the outdoor unit: the smallest that takes the indoor units, outside the nearest outside wall, its back to it', () => {
    drawWithout((element) => element.type === 'outdoor-unit');
    const state = useSmartDrawingStore.getState();
    const cassette = state.hvacElements.find((element) => element.type === 'ceiling-cassette-ac')!;
    const suggestion = suggestOutdoorUnit(state, [cassette.id], 'new-outdoor')!;
    expect(suggestion.element).toMatchObject({ id: 'new-outdoor', type: 'outdoor-unit', elevation: 0 });
    expect(suggestion.element.properties.capacityKw).toBe(14);
    expect(suggestion.where).toMatch(/^outside the (north|south|east|west) wall$/);
    const centre = { x: suggestion.element.position.x + suggestion.element.width / 2, y: suggestion.element.position.y + suggestion.element.depth / 2 };
    expect(state.rooms.some((room) => pointInRing(centre, room.vertices))).toBe(false);
  });

  it('the drain point: inside the room, against the wall nearest the unit', () => {
    drawWithout((element) => element.type === 'condensate-gully');
    const state = useSmartDrawingStore.getState();
    const cassette = state.hvacElements.find((element) => element.type === 'ceiling-cassette-ac')!;
    const suggestion = suggestDrainPoint(state, [cassette.id], 'new-gully')!;
    expect(suggestion.element).toMatchObject({ id: 'new-gully', type: 'condensate-gully' });
    const centre = { x: suggestion.element.position.x + suggestion.element.width / 2, y: suggestion.element.position.y + suggestion.element.depth / 2 };
    expect(state.rooms.some((room) => pointInRing(centre, room.vertices))).toBe(true);
  });
});

describe('equipment the drawing lacks, as a tested fix', () => {
  it('no outdoor unit: added on the copy, the refrigerant laid to it; accepted, the drawing has it', { timeout: 900_000 }, async () => {
    drawWithout((element) => element.type === 'outdoor-unit');
    await withTaskRunner(inlineTaskRunner, async () => {
      await route({ ...NONE, gas: true, liquid: true });
      const { unified, signatures } = useCondensatePreviewStore.getState();
      expect(putRightProblems(unified!).some((problem) => problem.kind === 'refrigerant')).toBe(true);
      const tested = await tryFixesOnCopy(unified!, signatures!, { progress: () => undefined, stale: () => false });
      expect(tested!.kept.map((change) => change.kind)).toEqual(['add-outdoor']);
      expect(putRightProblems(tested!.best)).toEqual([]);
      expect(useSmartDrawingStore.getState().hvacElements.some((element) => element.type === 'outdoor-unit')).toBe(false);
      expect(await acceptTestedFixes(tested!)).toBe(true);
      expect(useSmartDrawingStore.getState().hvacElements.filter((element) => element.type === 'outdoor-unit')).toHaveLength(1);
      expect(useCondensatePreviewStore.getState().unified).toBe(tested!.best);
    });
    discardAutoRoutePreview();
  });

  it('no drain point: added on the copy, the drain laid to it', { timeout: 900_000 }, async () => {
    drawWithout((element) => element.type === 'condensate-gully');
    await withTaskRunner(inlineTaskRunner, async () => {
      await route({ ...NONE, condensate: true });
      const { unified, signatures } = useCondensatePreviewStore.getState();
      expect(putRightProblems(unified!).length).toBeGreaterThan(0);
      const tested = await tryFixesOnCopy(unified!, signatures!, { progress: () => undefined, stale: () => false });
      expect(tested!.kept.map((change) => change.kind)).toContain('add-drain');
      expect(putRightProblems(tested!.best)).toEqual([]);
      expect(await acceptTestedFixes(tested!)).toBe(true);
      expect(useCondensatePreviewStore.getState().unified).toBe(tested!.best);
    });
    discardAutoRoutePreview();
  });
});

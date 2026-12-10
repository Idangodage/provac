/**
 * A large service's whole layout searched at once (docs/hvac-route-quality.md, step 2), through Auto route itself on
 * the user's hall of 22 November: 30 diffusers it routed for 14,476 with 31 faults (14,428 with 30 since that route is
 * tidied and its steps beside take-offs angled: docs/hvac-duct-shape.md). The search must leave none, at no more than
 * 2 % over the Python prototype's 10,547 (placeholder rates; the prototype judged by the app's own prices). Where its
 * time runs out, searching or building, that faulty route stands exactly as it is without the search.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useSmartDrawingStore } from '../../../../../store';
import { drawUsersHall } from '../../__fixtures__/usersHall';
import { applyAutoRoutePreview, discardAutoRoutePreview, runAutoRoute } from '../../autoRouteController';
import { buildAutoRouteReview } from '../../autoRouteReviewModel';
import { useCondensatePreviewStore } from '../../condensate/condensatePreviewStore';
import { inlineTaskRunner, withTaskRunner } from '../../parallel/taskRunner';
import { readDuctRunSpec } from '../ductTypes';

import type * as LayoutSearch from './layoutSearch';

const PROTOTYPE_COST = 10_547;
// (Since splits are smooth Ys, 6–7 December 2026: the route without the search takes off its zones' branches where it
// split them with bullhead tees; 14,428 with 30 faults before. Its seeds' splits now read on their outlets' line, its
// smooth Ys' outlets measured with their transitions: 14,121 with 30, the faults routeFaults.test.ts names.)
const TODAY_COST = 14_121;
const TODAY_FAULTS = 30;

/** When the time allowed runs out: never, as the search starts, or as it hands its layouts on to be built. */
const clock = vi.hoisted(() => ({ runsOut: 'never' as 'never' | 'searching' | 'building' }));
vi.mock('./layoutSearch', async (importOriginal) => {
  const real = await importOriginal<typeof LayoutSearch>();
  return {
    ...real,
    searchLayouts: (...[ctx, options]: Parameters<typeof real.searchLayouts>) => {
      const found = real.searchLayouts(ctx, clock.runsOut === 'searching' ? { ...options, deadline: -Infinity } : options);
      if (clock.runsOut === 'searching' && !found.timeLimited) throw new Error('the search went on past its deadline');
      if (clock.runsOut === 'building') vi.spyOn(Date, 'now').mockReturnValueOnce(Number.MAX_SAFE_INTEGER);
      return found;
    },
  };
});

async function routeTheHall() {
  drawUsersHall();
  runAutoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: false }, scope: 'drawing', profile: undefined,
    duct: { shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false } });
  for (;;) {
    const preview = useCondensatePreviewStore.getState();
    if (preview.unified && !preview.running) return preview.unified;
    if (preview.message && !preview.running) throw new Error(preview.message);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe("a large service's whole layout, searched at once", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clock.runsOut = 'never';
    discardAutoRoutePreview();
    useSmartDrawingStore.setState(useSmartDrawingStore.getInitialState(), true);
  });

  it("the user's hall: every diffuser reached, no fault, Ready, and no dearer than the prototype", { timeout: 240_000 }, async () => {
    await withTaskRunner(inlineTaskRunner, async () => {
      const result = await routeTheHall();
      const unit = result.ducts!.units[0]!;
      expect(unit.status).toBe('designed');
      // Named for what it is (it was shown as "Optimised tree + branches", the name of the tree router's layouts).
      expect(unit.services[0]!.layout).toMatch(/^Whole layout: straight main, \d+ branches/);
      expect(unit.firstCost).toBeLessThanOrEqual(PROTOTYPE_COST * 1.02);
      expect((result.routeFaults ?? []).map((fault) => `${fault.code}: ${fault.message}`)).toEqual([]);
      const reached = result.ducts!.elementsToAdd.flatMap((run) => {
        const end = readDuctRunSpec(run)?.end;
        return end?.kind === 'terminal' ? [end.terminalId] : [];
      });
      expect(reached.sort()).toEqual(Array.from({ length: 30 }, (_, index) => `SAD-${index + 1}`).sort());
      expect(buildAutoRouteReview(result, []).state).toBe('ready');
      expect(applyAutoRoutePreview()).toMatch(/^Auto route applied:/);
    });
  });

  it.each(['searching', 'building'] as const)('where the time runs out %s, the route without it stands exactly', { timeout: 240_000 }, async (runsOut) => {
    clock.runsOut = runsOut;
    await withTaskRunner(inlineTaskRunner, async () => {
      const result = await routeTheHall();
      const unit = result.ducts!.units[0]!;
      expect(unit.status).toBe('designed');
      expect(Math.round(unit.firstCost!)).toBe(TODAY_COST);
      expect(unit.services[0]!.layout).not.toMatch(/^Whole layout/);
      expect(result.routeFaults).toHaveLength(TODAY_FAULTS);
      expect(buildAutoRouteReview(result, []).state).toBe('faults');
    });
  });
});

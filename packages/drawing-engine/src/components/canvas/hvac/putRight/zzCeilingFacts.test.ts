/** PROBE (not committed): the card's numbers on the rooftop-room fixture with its diffusers flush in the 300 mm void. */
import { it } from 'vitest';

import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement } from '../../../../types';
import scene from '../__fixtures__/users-rooftop-room.json';
import { discardAutoRoutePreview, runAutoRoute } from '../autoRouteController';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import { DEFAULT_AUTO_DUCT_SHAPE } from '../duct/ductAutoLayout';
import { inlineTaskRunner, withTaskRunner } from '../parallel/taskRunner';

import { ceilingOptions } from './ceilingOptions';
import { plainProblems } from './plainReasons';

const node = (globalThis as unknown as { process: { getBuiltinModule: (name: string) => { writeFileSync: (path: string, text: string) => void } } }).process;

it('prints the card', { timeout: 600_000 }, async () => {
  discardAutoRoutePreview();
  const base = scene as unknown as { hvacElements: HvacElement[] } & Record<string, unknown>;
  useSmartDrawingStore.setState({ ...base, hvacElements: base.hvacElements.map((element) => (element.type === 'diffuser' ? { ...element, elevation: 2600 } : element)), selectedIds: [] } as never);
  const result = await withTaskRunner(inlineTaskRunner, async () => {
    runAutoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: false }, scope: 'drawing', profile: undefined,
      duct: { shape: DEFAULT_AUTO_DUCT_SHAPE, fanSpeed: 'hi', rebuildExisting: false } });
    for (;;) {
      const preview = useCondensatePreviewStore.getState();
      if (preview.unified && !preview.running) return preview.unified;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  });
  const [row] = plainProblems(result, useSmartDrawingStore.getState().hvacElements);
  const options = ceilingOptions(useSmartDrawingStore.getState(), row!.ceiling!);
  node.getBuiltinModule('fs').writeFileSync('D:/claude-perf/ceiling-facts.txt', JSON.stringify({
    label: row!.label, reason: row!.reason, facts: row!.facts, affected: row!.affected,
    raise: options.raise && { name: options.raise.name, topMm: options.raise.topMm, soffitMm: options.raise.soffitMm, riseMm: options.raise.riseMm },
    lower: options.lower && { fromMm: options.lower.fromMm, toMm: options.lower.toMm, readout: options.lower.plan.readout }, lowerWhyNot: options.lowerWhyNot,
    message: result.ducts!.units[0]!.diagnostics!.find((issue) => issue.code === 'DU_AUTO_NO_LAYOUT')!.message,
  }, null, 1));
  discardAutoRoutePreview();
});

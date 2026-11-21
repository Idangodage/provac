/**
 * Put it right on each of the user's own drawings (their saved scenes on D:), through the app's own Auto route: every
 * service, the toolbar's default shape. Where the run leaves something undone, Put it right runs, and what it changed,
 * what is still open and how long it took go to D:/claude-perf/put-right-drawings.txt. One drawing a run, by name:
 * `PUT_RIGHT_DRAWING=tjm-room-1118 npx vitest run src/components/canvas/hvac/putRight/putRight.drawings.test.ts`.
 */
import { describe, expect, it } from 'vitest';

import { useSmartDrawingStore } from '../../../../store';
import { discardAutoRoutePreview, runAutoRoute } from '../autoRouteController';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import { DEFAULT_AUTO_DUCT_SHAPE } from '../duct/ductAutoLayout';
import { inlineTaskRunner, withTaskRunner } from '../parallel/taskRunner';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import { putItRight } from './putRightController';
import { problemText, putRightProblems } from './putRightProblems';
import { usePutRightStore } from './putRightStore';

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const DRAWING = env.PUT_RIGHT_DRAWING;
const node = (globalThis as unknown as { process: { getBuiltinModule: (name: string) => {
  readFileSync: (path: string, encoding: string) => string; appendFileSync: (path: string, text: string) => void;
} } }).process;

async function autoRoute(): Promise<UnifiedAutoRouteResult> {
  runAutoRoute({ services: { gas: true, liquid: true, condensate: true, supplyDuct: true, returnDuct: true }, scope: 'drawing', profile: undefined,
    duct: { shape: DEFAULT_AUTO_DUCT_SHAPE, fanSpeed: 'hi', rebuildExisting: false } });
  const started = Date.now();
  for (;;) {
    const preview = useCondensatePreviewStore.getState();
    if (preview.unified && !preview.running) return preview.unified;
    if (preview.message) throw new Error(preview.message);
    if (Date.now() - started > 3_000_000) throw new Error('Auto route took too long');
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

describe.runIf(Boolean(DRAWING))("Put it right on the user's drawings", () => {
  it(`${DRAWING}`, { timeout: 7_200_000 }, async () => {
    const fs = node.getBuiltinModule('fs');
    const out = (line: string) => fs.appendFileSync('D:/claude-perf/put-right-drawings.txt', `${line}\n`);
    const raw = JSON.parse(fs.readFileSync(`D:/claude-perf/scenes/${DRAWING}.json`, 'utf8')) as Record<string, unknown>;
    const scene = (raw.scene ?? raw) as Record<string, unknown>;
    discardAutoRoutePreview();
    usePutRightStore.getState().clear();
    useSmartDrawingStore.setState({ buildingParts: [], ...scene, selectedIds: [] } as never);
    useSmartDrawingStore.getState().saveToHistory('Load the drawing');
    const labelOf = (id: string) => useSmartDrawingStore.getState().hvacElements.find((element) => element.id === id)?.label || id;
    await withTaskRunner(inlineTaskRunner, async () => {
      const started = Date.now();
      const asDrawn = await autoRoute();
      const undone = putRightProblems(asDrawn);
      out(`== ${DRAWING} (${new Date().toISOString()}): as drawn ${Math.round((Date.now() - started) / 1000)} s, ${undone.length} left undone`
        + (undone.length ? `: ${undone.map((problem) => problemText(problem, labelOf)).join(' | ').slice(0, 900)}` : ''));
      if (!undone.length) return;
      const outcome = await putItRight({ timeAllowedMs: 3_600_000 });
      expect(outcome).not.toBeNull();
      out(`   Put it right: ${outcome!.rounds} round(s), ${outcome!.seconds} s; ${outcome!.changes.length} change(s): ${outcome!.changes.map((change) => change.title).join(' | ').slice(0, 1200)}`);
      out(`   log: ${outcome!.log.join(' || ').slice(0, 1200)}`);
      out(`   still open: ${outcome!.stillOpen.length ? outcome!.stillOpen.map((problem) => problemText(problem, labelOf)).join(' | ').slice(0, 900) : 'nothing'}${outcome!.stoppedBecause ? ` (${outcome!.stoppedBecause})` : ''}`);
    });
  });
});

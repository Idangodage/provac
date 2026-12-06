/**
 * PROBE (not committed): the user's hall of 21 November rebuilt from the IntelliPak hall: a 300 mm void (soffit 2900,
 * ceiling face 2600), diffusers 435 mm tall flush with the ceiling, supply only. What the duct engine says.
 * HALL_UNIT=ducted swaps the rooftop unit for a ducted FDU unit in the void.
 */
import { describe, it } from 'vitest';

import { useSmartDrawingStore } from '../../../../store';
import { discardAutoRoutePreview, runAutoRoute } from '../autoRouteController';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import { DEFAULT_AUTO_DUCT_SHAPE } from '../duct/ductAutoLayout';
import { inlineTaskRunner, withTaskRunner } from '../parallel/taskRunner';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import { plainProblems } from './plainReasons';

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const node = (globalThis as unknown as { process: { getBuiltinModule: (name: string) => { readFileSync: (path: string, encoding: string) => string; appendFileSync: (path: string, text: string) => void } } }).process;
const OUT = env.HALL_OUT ?? 'D:/claude-perf/hall-void-probe.txt';
const say = (...parts: unknown[]) => node.getBuiltinModule('fs').appendFileSync(OUT, `${parts.map((part) => (typeof part === 'string' ? part : String(part))).join(' ')}
`);
const SOFFIT = Number(env.HALL_SOFFIT ?? 2900);
const CEILING = Number(env.HALL_CEILING ?? 2600);

async function autoRoute(): Promise<UnifiedAutoRouteResult> {
  runAutoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: env.HALL_RETURN === '1' }, scope: 'drawing', profile: undefined,
    duct: { shape: DEFAULT_AUTO_DUCT_SHAPE, fanSpeed: 'hi', rebuildExisting: false } });
  const started = Date.now();
  for (;;) {
    const preview = useCondensatePreviewStore.getState();
    if (preview.unified && !preview.running) return preview.unified;
    if (preview.message) throw new Error(preview.message);
    if (Date.now() - started > 1_800_000) throw new Error('Auto route took too long');
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

describe('probe: hall with a shallow void', () => {
  it('what the engine says', { timeout: 2_000_000 }, async () => {
    const raw = JSON.parse(node.getBuiltinModule('fs').readFileSync(`D:/claude-perf/scenes/${env.HALL_SCENE ?? 'hall-intellipak50'}.json`, 'utf8')) as { scene?: Record<string, unknown> };
    const scene = (raw.scene ?? raw) as { hvacElements: Array<Record<string, any>>; buildingParts: Array<Record<string, any>> };
    const slabTop = SOFFIT + 200;
    const hvacElements = scene.hvacElements
      .filter((element) => env.HALL_RETURN === '1' || element.type !== 'return-grille')
      .map((element) => {
        if (element.type === 'diffuser') return { ...element, elevation: CEILING };
        if (element.type === 'packaged-ac') return { ...element, elevation: element.elevation - 4000 + slabTop };
        if (element.type === 'ducted-ac') return { ...element, elevation: Number(env.HALL_UNIT_Z ?? CEILING + 50) };
        return element;
      });
    const buildingParts = [
      { id: 'probe-slab', kind: 'slab', name: 'Roof slab', source: { kind: 'rooms', rooms: 'all' }, thicknessMm: 200, beams: null, edgeMm: 0, role: 'roof', topMm: slabTop },
      { id: 'probe-ceiling', kind: 'ceiling', name: 'Ceiling', source: { kind: 'rooms', rooms: 'all' }, system: 'tile-600', levelMm: CEILING,
        grid: { layout: 'balanced', angleDeg: 0, offset: { x: 0, y: 0 } }, access: { unitPanel: 600, branchKits: true } },
    ];
    discardAutoRoutePreview();
    useSmartDrawingStore.setState({ ...scene, hvacElements, buildingParts, selectedIds: [] } as never);
    useSmartDrawingStore.getState().saveToHistory('Load the drawing');
    await withTaskRunner(inlineTaskRunner, async () => {
      const started = Date.now();
      const result = await autoRoute();
      say('SECONDS', Math.round((Date.now() - started) / 1000));
      for (const unit of result.ducts?.units ?? []) {
        say('UNIT', unit.unitId, unit.tag, unit.status, 'terminals', unit.terminalIds?.length);
        say('  diagnostics', JSON.stringify(unit.diagnostics ?? []).slice(0, 2500));
        say('  advice', JSON.stringify(unit.advice ?? []).slice(0, 1500));
        say('  diagnosis', JSON.stringify(unit.diagnosis ?? []).slice(0, 800));
        say('  notes', JSON.stringify(unit.notes ?? []).slice(0, 1500));
      }
      say('ISSUES', JSON.stringify(result.ducts?.issues ?? []).slice(0, 2500));
      say('BLOCKING', JSON.stringify(result.blockingIssues ?? []).slice(0, 1500));
      say('PLAIN', JSON.stringify(plainProblems(result, useSmartDrawingStore.getState().hvacElements).map((problem) => `${problem.label} · ${problem.reason} → ${problem.todo}`)));
    });
  });
});

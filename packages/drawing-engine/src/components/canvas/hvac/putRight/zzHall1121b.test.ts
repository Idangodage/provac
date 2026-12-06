/**
 * PROBE (not committed): the user's second hall of 21 November rebuilt from its screenshot: 66.7 x 34.9 m, DU-1 (an
 * IntelliPak-50, long side north-south) between two groups of diffusers, 43 diffusers in four rows. Supply only.
 * HALL_B: 'deep' (slab underside 3800, no ceiling, diffusers at 2400: the IntelliPak hall of 18 November),
 * 'shallow' (ceiling 2600, slab underside 2900), 'ceiling' (ceiling 2600, slab underside 3800).
 */
import { it } from 'vitest';

import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement } from '../../../../types';
import { discardAutoRoutePreview, runAutoRoute } from '../autoRouteController';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import { DEFAULT_AUTO_DUCT_SHAPE } from '../duct/ductAutoLayout';
import { inlineTaskRunner, withTaskRunner } from '../parallel/taskRunner';

import { plainProblems } from './plainReasons';

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const node = (globalThis as unknown as { process: { getBuiltinModule: (name: string) => { readFileSync: (path: string, encoding: string) => string; appendFileSync: (path: string, text: string) => void } } }).process;
const OUT = 'D:/claude-perf/hall-1121b-probe.txt';
const say = (...parts: unknown[]) => node.getBuiltinModule('fs').appendFileSync(OUT, `${parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' ')}\n`);
const VARIANT = env.HALL_B ?? 'deep';

// Screenshot pixels (146 px = 10 m; x 32 px = 0; the room's north wall at y 183 px).
const PX = [
  [97, 480], [170, 475], [252, 475], [327, 476], [393, 472], [466, 464], [664, 467], [756, 465], [827, 459], [904, 460], [1009, 490],
  [97, 532], [168, 539], [248, 537], [320, 528], [391, 532], [470, 521], [664, 528], [763, 530], [826, 540], [908, 543], [1020, 534],
  [101, 599], [166, 605], [254, 608], [324, 602], [396, 608], [465, 589], [663, 598], [752, 601], [829, 611], [903, 614], [1015, 608],
  [100, 662], [172, 664], [253, 659], [328, 661], [394, 661], [470, 661], [664, 662], [753, 669], [829, 669], [900, 664],
];
const mmX = (px: number) => Math.round(((px - 32) / 146) * 10000);
const mmY = (py: number) => Math.round(((py - 183) / 146) * 10000);
const HALL = [{ x: 1700, y: 0 }, { x: 68400, y: 0 }, { x: 68400, y: 34900 }, { x: 1700, y: 34900 }];

it(`probe: the user's second hall (${VARIANT})`, { timeout: 2_000_000 }, async () => {
  const raw = JSON.parse(node.getBuiltinModule('fs').readFileSync('D:/claude-perf/scenes/hall-intellipak50.json', 'utf8')) as { scene?: Record<string, unknown> };
  const scene = (raw.scene ?? raw) as { hvacElements: HvacElement[] } & Record<string, unknown>;
  const unitBase = scene.hvacElements.find((element) => element.type === 'packaged-ac')!;
  const template = scene.hvacElements.find((element) => element.type === 'diffuser')!;
  const soffit = env.HALL_SOFFIT ? Number(env.HALL_SOFFIT) : VARIANT === 'shallow' ? 2900 : 3800;
  const ceiling = env.HALL_CEILING ? Number(env.HALL_CEILING) : VARIANT === 'deep' ? null : 2600;
  const terminalZ = ceiling ?? 2400;
  const unit: HvacElement = { ...unitBase, position: { x: 35150 - unitBase.width / 2, y: 11950 - unitBase.depth / 2 }, elevation: unitBase.elevation - 4000 + soffit + 200 };
  const diffusers: HvacElement[] = PX.map(([px, py], index) => ({
    ...template, id: `sad-${index + 1}`, label: `SAD-${index + 1}`, elevation: terminalZ,
    position: { x: mmX(px!) - template.width / 2, y: mmY(py!) - template.depth / 2 },
  }));
  const drawn = { kind: 'drawn', points: HALL };
  const buildingParts = [
    { id: 'slab', kind: 'slab', name: 'Roof slab', source: drawn, topMm: soffit + 200, thicknessMm: 200, beams: null, edgeMm: 0, role: 'roof' },
    ...(ceiling ? [{ id: 'ceiling', kind: 'ceiling', name: 'Ceiling', source: drawn, system: 'tile-600', levelMm: ceiling,
      grid: { layout: 'balanced', angleDeg: 0, offset: { x: 0, y: 0 } }, access: { unitPanel: 600, branchKits: true } }] : []),
  ];
  discardAutoRoutePreview();
  useSmartDrawingStore.setState({ ...scene, hvacElements: [unit, ...diffusers], walls: [], rooms: [], buildingParts, selectedIds: [] } as never);
  useSmartDrawingStore.getState().saveToHistory('Load the hall');
  await withTaskRunner(inlineTaskRunner, async () => {
    const started = Date.now();
    runAutoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: false }, scope: 'drawing', profile: undefined,
      duct: { shape: DEFAULT_AUTO_DUCT_SHAPE, fanSpeed: 'hi', rebuildExisting: false } });
    for (;;) {
      const preview = useCondensatePreviewStore.getState();
      if (preview.unified && !preview.running) break;
      if (preview.message) { say('MESSAGE', preview.message); return; }
      if (Date.now() - started > 1_800_000) { say('TIMEOUT'); return; }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const result = useCondensatePreviewStore.getState().unified!;
    say(`=== ${VARIANT}: ${Math.round((Date.now() - started) / 1000)} s`);
    for (const entry of result.ducts?.units ?? []) {
      say('UNIT', entry.tag, entry.status, 'terminals', entry.terminalIds?.length);
      say('  errors', (entry.diagnostics ?? []).filter((issue) => issue.severity === 'error').map((issue) => `${issue.code}: ${issue.message}`));
      say('  warnings', (entry.diagnostics ?? []).filter((issue) => issue.severity === 'warning').map((issue) => `${issue.code}: ${issue.message.slice(0, 200)}`).slice(0, 8));
      say('  advice', entry.advice ?? []);
      say('  diagnosis', entry.diagnosis ?? []);
      say('  notes', entry.notes.slice(0, 6));
    }
    say('BLOCKING', result.blockingIssues ?? []);
    say('PLAIN', plainProblems(result, useSmartDrawingStore.getState().hvacElements).map((problem) => `${problem.label} · ${problem.reason} | ${problem.facts ?? ''} | ${problem.todo}`));
  });
  discardAutoRoutePreview();
});

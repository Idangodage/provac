// SCRATCH (never commit): the app's drawing (packaged-supports.mjs dump) through Auto route as the toolbar runs it.
import fs from 'node:fs';

import { it } from 'vitest';

import { useSmartDrawingStore } from '../../../store';

import { runAutoRoute } from './autoRouteController';
import { useCondensatePreviewStore } from './condensate/condensatePreviewStore';
import { readDuctRunSpec } from './duct/ductTypes';
import { inlineTaskRunner, withTaskRunner } from './parallel/taskRunner';
import { resolvePipeRoutingSettings, setActivePipeRoutingSettings } from './pipeRoutingSettings';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

it('replay', { timeout: 900_000 }, async () => {
  const { scene } = JSON.parse(fs.readFileSync(env.REPLAY_SCENE ?? 'D:/claude-perf/scenes/frame-hall.json', 'utf8')) as { scene: Record<string, unknown> };
  useSmartDrawingStore.setState(scene as never);
  // (The worker never sets them for the duct step: REPLAY_DEFAULTS=1 leaves the module's defaults, as there.)
  if (!env.REPLAY_DEFAULTS) setActivePipeRoutingSettings(resolvePipeRoutingSettings(scene.pipeRoutingSettings as never));
  useCondensatePreviewStore.getState().clear();
  const result = await withTaskRunner(inlineTaskRunner, async () => {
    runAutoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: true }, scope: 'drawing', profile: undefined, duct: { shape: 'optimal', fanSpeed: 'hi', rebuildExisting: false } });
    for (;;) {
      const preview = useCondensatePreviewStore.getState();
      if (preview.unified) return preview.unified;
      if (preview.message) throw new Error(preview.message);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  });
  const out: string[] = [];
  const line = (...parts: unknown[]) => out.push(parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' '));
  const ducts = result.ducts;
  for (const entry of ducts?.units ?? []) {
    line('UNIT', entry.status, 'runs', ducts?.elementsToAdd.length);
    for (const issue of (entry.diagnostics ?? []).filter((candidate) => candidate.severity !== 'info')) line('  DIAG', issue.severity, issue.code, issue.message.slice(0, 260));
  }
  for (const element of ducts?.elementsToAdd ?? []) {
    const spec = readDuctRunSpec(element);
    if (spec?.start.kind !== 'unit-port') continue;
    line('ROOT', spec.service, 'leadLegs', spec.leadLegs ?? null, 'legs', spec.legs.slice(0, 6), 'path', spec.path.slice(0, 7).map((p) => [Math.round(p.x), Math.round(p.y), Math.round(p.z)]));
  }
  fs.writeFileSync(`D:/claude-perf/audit-probes/frame-replay-${env.PROBE_TAG ?? 'new'}.txt`, out.join('\n'));
});

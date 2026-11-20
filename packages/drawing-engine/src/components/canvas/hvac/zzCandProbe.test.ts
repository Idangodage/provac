// Scratch (never committed): the pipes-first drains of a corpus building, stopped there (memory is short): which
// drains clash and their shapes.
import { appendFileSync, writeFileSync } from 'node:fs';

import { it, vi } from 'vitest';

import { runCorpusCase, selectCorpusCases } from './__fixtures__/autoRouteCorpus';
import type { UnifiedAutoRouteResult } from './unifiedAutoRoute';

const OUT = 'D:/claude-perf/cand-probe.txt';
const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const say = (...parts: unknown[]) => appendFileSync(OUT, `${parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' ')}\n`);

const captured = vi.hoisted(() => ({ withDrains: null as unknown }));
vi.mock('./unifiedAutoRoute', async (importOriginal) => {
  const original = await importOriginal<typeof import('./unifiedAutoRoute')>();
  return {
    ...original,
    planUnifiedAutoRoute: (scene: Parameters<typeof original.planUnifiedAutoRoute>[0], options: Parameters<typeof original.planUnifiedAutoRoute>[1]) =>
      original.planUnifiedAutoRoute(scene, { ...options, onPartial: (partial) => {
        if (!partial.condensate) return;
        captured.withDrains = partial;
        throw new Error('probe: stopped at the pipes-first drains');
      } }),
  };
});

it.runIf(env.PROBE_CAND)('pipes-first drains', async () => {
  writeFileSync(OUT, '');
  const [entry] = selectCorpusCases(env.PROBE_CASE ?? 'cassettes-6');
  await runCorpusCase(entry!).catch((error: unknown) => say('STOPPED', error instanceof Error ? error.message : String(error)));
  const partial = captured.withDrains as UnifiedAutoRouteResult | null;
  if (!partial) return say('no partial with drains');
  say('BLOCKING', partial.blockingDetails ?? []);
  const ids = new Set((partial.blockingDetails ?? []).flatMap((issue) => issue.elementIds));
  for (const pipe of (partial.condensate?.elementsToAdd ?? []).filter((element) => element.type === 'condensate-pipe')) {
    const nodes = (pipe.properties.routeNodes3d as Array<{ x: number; y: number; z: number }> | undefined) ?? [];
    say(ids.has(pipe.id) ? 'CLASH' : 'PIPE', pipe.id, pipe.properties.segmentRole, pipe.properties.nominalSize,
      JSON.stringify(nodes.map((node) => [Math.round(node.x), Math.round(node.y), Math.round(node.z)])));
  }
}, 1_200_000);

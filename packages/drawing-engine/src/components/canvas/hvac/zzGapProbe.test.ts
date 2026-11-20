// Scratch (never committed): the fitting gaps the drain checks name on a corpus building after Apply.
import { appendFileSync, writeFileSync } from 'node:fs';

import { it } from 'vitest';

import { useSmartDrawingStore } from '../../../store';

import { runCorpusCase, selectCorpusCases } from './__fixtures__/autoRouteCorpus';
import { applyAutoRoutePreview } from './autoRouteController';
import { useCondensatePreviewStore } from './condensate/condensatePreviewStore';
import { resolveCondensateSettings } from './condensate/condensateSettings';
import { drainCutPiecesByPipe } from './condensate/condensateStandardFittings';
import { isCondensatePipe, readCondensatePipeSpec } from './condensate/condensateTypes';
import { validateCondensateNetwork } from './condensate/condensateValidation';
import { DEFAULT_PIPE_ROUTING_SETTINGS } from './pipeRoutingSettings';

const OUT = 'D:/claude-perf/gap-probe.txt';
const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const say = (...parts: unknown[]) => appendFileSync(OUT, `${parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' ')}\n`);

it.runIf(env.PROBE_GAP)('gaps', async () => {
  writeFileSync(OUT, '');
  const [entry] = selectCorpusCases(env.PROBE_CASE ?? 'cassettes-6');
  const first = await runCorpusCase(entry!);
  const report0 = (elements: ReturnType<typeof useSmartDrawingStore.getState>['hvacElements']) => {
    const pipes = elements.filter(isCondensatePipe);
    const cuts = drainCutPiecesByPipe(pipes.map((pipe) => ({ id: pipe.id, spec: readCondensatePipeSpec(pipe) })));
    for (const pipe of pipes) {
      const pieces = cuts.get(pipe.id) ?? [];
      if (!pieces.some((piece) => !piece.fits)) continue;
      const spec = readCondensatePipeSpec(pipe);
      say('TIGHT', pipe.id, spec.segmentRole, spec.nominalSize, 'hose', spec.drainHoseLengthMm, 'start', spec.drainStart?.kind, 'end', spec.drainEnd?.kind, JSON.stringify(pieces));
      say('   nodes', JSON.stringify(spec.routeNodes3d.map((n) => [Math.round(n.x), Math.round(n.y), Math.round(n.z)])));
      say('   fittings', JSON.stringify(spec.fittings.filter((f) => f.part).map((f) => [f.kind, f.part!.catalogueKind, Math.round(f.point.x), Math.round(f.point.y), Math.round(f.point.z), f.part!.zRunMm, f.part!.socketDepthMm])));
    }
  };
  say('PREVIEW');
  report0([...useSmartDrawingStore.getState().hvacElements, ...(first.condensate?.elementsToAdd ?? [])]);
  const preview = useCondensatePreviewStore.getState();
  for (const hop of first.condensate?.hopProposals ?? []) if (!preview.approvedHopKeys.includes(hop.key)) preview.toggleHop(hop.key);
  say('APPLY', applyAutoRoutePreview());
  const elements = useSmartDrawingStore.getState().hvacElements;
  report0(elements);
  const report = validateCondensateNetwork(elements, { settings: resolveCondensateSettings(useSmartDrawingStore.getState().condensateSettings), routingSettings: DEFAULT_PIPE_ROUTING_SETTINGS });
  say('CHECKS', report.issues.filter((issue) => issue.code === 'CD_FITTING_GAP').map((issue) => `${issue.entityId}: ${issue.message}`));
}, 1_200_000);

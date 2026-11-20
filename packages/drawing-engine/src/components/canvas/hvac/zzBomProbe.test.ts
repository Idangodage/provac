// Scratch (never committed): the project bill of materials' copper and drain rows on a corpus building after Apply.
import { writeFileSync } from 'node:fs';

import { it } from 'vitest';

import { useSmartDrawingStore } from '../../../store';

import { runCorpusCase, selectCorpusCases } from './__fixtures__/autoRouteCorpus';
import { applyAutoRoutePreview } from './autoRouteController';
import { buildCondensateBom, condensateBomAsProjectRows } from './condensate/condensateBom';
import { useCondensatePreviewStore } from './condensate/condensatePreviewStore';
import { resolveCondensateSettings } from './condensate/condensateSettings';
import { isCondensateElement } from './condensate/condensateTypes';
import { copperTakeoff, refrigerantCopperBomRows } from './refrigerant/refrigerantCopperBom';

const OUT = 'D:/claude-perf/bom-probe.txt';
const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

it.runIf(env.PROBE_BOM)('bom', async () => {
  const [entry] = selectCorpusCases(env.PROBE_CASE ?? 'cassettes-4');
  const first = await runCorpusCase(entry!);
  const preview = useCondensatePreviewStore.getState();
  for (const hop of first.condensate?.hopProposals ?? []) if (!preview.approvedHopKeys.includes(hop.key)) preview.toggleHop(hop.key);
  const applied = applyAutoRoutePreview();
  const elements = useSmartDrawingStore.getState().hvacElements;
  const takes = copperTakeoff(elements);
  const rows = refrigerantCopperBomRows(elements);
  const drains = condensateBomAsProjectRows(buildCondensateBom(elements.filter(isCondensateElement), resolveCondensateSettings(useSmartDrawingStore.getState().condensateSettings), []));
  writeFileSync(OUT, [
    `APPLY ${applied}`,
    ...takes.map((take) => `TAKE ${take.line} ${take.tubeOdMm} soft=${take.soft} len=${Math.round(take.lengthMm)} pieces=${JSON.stringify(take.piecesMm.map(Math.round))} e90=${take.elbows90} e45=${take.elbows45} formed=${take.formedBends} flare=${take.flareEnds} brazed=${take.brazedEnds} shared=${take.sharedEnds}`),
    ...[...rows, ...drains].map((row) => `ROW ${row.category} | ${row.description} | ${row.size} | ${row.quantity} ${row.unit} | ${row.basis}`),
  ].join('\n'));
}, 1_200_000);

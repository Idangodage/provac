// SCRATCH (never commit): the user's second room of 18 November (D:/claude-perf/scenes/room2-1118.json), both duct
// services, in SHAPE (default optimal), as the toolbar runs it; each service's status, notes and errors printed to
// D:/claude-perf/audit-probes/room2-optimal.txt.
import fs from 'node:fs';

import { it } from 'vitest';

import { useSmartDrawingStore } from '../../../store';

import { discardAutoRoutePreview, runAutoRoute } from './autoRouteController';
import { useCondensatePreviewStore } from './condensate/condensatePreviewStore';
import { inlineTaskRunner, withTaskRunner } from './parallel/taskRunner';

it('the second room, optimal', { timeout: 1_800_000 }, async () => {
  discardAutoRoutePreview();
  const raw = JSON.parse(fs.readFileSync('D:/claude-perf/scenes/room2-1118.json', 'utf8')) as { scene?: Record<string, unknown> } & Record<string, unknown>;
  useSmartDrawingStore.setState({ ...(raw.scene ?? raw), selectedIds: [] } as never);
  const started = Date.now();
  const result = await withTaskRunner(inlineTaskRunner, async () => {
    runAutoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: true }, scope: 'drawing', profile: undefined,
      duct: { shape: (process.env.SHAPE ?? 'optimal') as 'optimal', fanSpeed: 'hi', rebuildExisting: false } });
    for (;;) {
      const preview = useCondensatePreviewStore.getState();
      if (preview.unified) return preview.unified;
      if (preview.message) throw new Error(preview.message);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  });
  const lines = [`${process.env.LABEL ?? 'now'}: ${Math.round((Date.now() - started) / 1000)} s`];
  for (const unit of result.ducts?.units ?? []) {
    lines.push(`unit ${unit.tag ?? unit.unitLabel}: ${unit.status}, ${unit.runIds.length} runs, ${JSON.stringify(unit.services?.map((service) => `${service.service} ${service.layout}`))}`);
    for (const note of (unit.notes ?? []).slice(0, 12)) lines.push(`  N ${note.slice(0, 220)}`);
    for (const issue of (unit.diagnostics ?? []).filter((entry) => entry.severity === 'error').slice(0, 12)) lines.push(`  E ${issue.code} ${issue.message.slice(0, 220)}`);
  }
  fs.appendFileSync('D:/claude-perf/audit-probes/room2-optimal.txt', `${lines.join('\n')}\n\n`);
});

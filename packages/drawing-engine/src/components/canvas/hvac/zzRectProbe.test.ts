// SCRATCH (never commit): the user's room 3, slab raised 300 mm, rectangular throughout: the best option's runs that
// have a DU_TAP_CLASH or DU_LEG_TOO_SHORT, with their legs, pieces and take-off windows, to see what overlaps what.
import fs from 'node:fs';

import { it } from 'vitest';

import { raiseSoffitCommand } from '../../../building/buildingCommands';
import { useSmartDrawingStore } from '../../../store';

import scene from './__fixtures__/users-rooftop-room.json';
import { discardAutoRoutePreview, runAutoRoute } from './autoRouteController';
import { useCondensatePreviewStore } from './condensate/condensatePreviewStore';
import { inspectAutoDuctOptions } from './duct/ductAutoLayout';
import type { ServiceOption } from './duct/optimizer/ductOptimizer';
import { inlineTaskRunner, withTaskRunner } from './parallel/taskRunner';

const OUT = 'D:/claude-perf/audit-probes/rect-probe';
const SLAB_TOP = Number(process.env.SLAB_TOP ?? 3350);

it('rectangular faults', { timeout: 1_800_000 }, async () => {
  fs.mkdirSync(OUT, { recursive: true });
  discardAutoRoutePreview();
  useSmartDrawingStore.setState({ ...(scene as unknown as Record<string, unknown>), selectedIds: [] } as never);
  // METHOD=life-cycle: the same room without the constant friction sizing.
  if (process.env.METHOD) {
    const now = useSmartDrawingStore.getState() as unknown as { ductSettings: Record<string, unknown> };
    useSmartDrawingStore.setState({ ductSettings: { ...now.ductSettings, autoSizingMethod: process.env.METHOD } } as never);
  }
  const state = useSmartDrawingStore.getState();
  const unit = state.hvacElements.find((element) => element.type === 'packaged-ac')!;
  const made = raiseSoffitCommand(2900, SLAB_TOP - 150, state.buildingParts, state.walls, state.rooms, state.hvacElements, unit.properties.packagedRoofPartId as string)!;
  state.commitBuildingCommand('Raise the slab', made.command);
  let last: ServiceOption[] = [];
  inspectAutoDuctOptions((_ctx, options) => { last = options; });
  try {
    await withTaskRunner(inlineTaskRunner, async () => {
      runAutoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: false }, scope: 'drawing', profile: undefined,
        duct: { shape: (process.env.SHAPE as 'rectangular') ?? 'rectangular', fanSpeed: 'hi', rebuildExisting: false } });
      for (;;) {
        const preview = useCondensatePreviewStore.getState();
        if (preview.unified) return preview.unified;
        if (preview.message) throw new Error(preview.message);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    });
  } finally {
    inspectAutoDuctOptions(null);
  }
  const best = [...last].sort((a, b) => a.errors - b.errors || a.cost.total - b.cost.total)[0]!;
  const lines: string[] = [`options ${last.length}; best "${best.label}" ${best.shape} errors ${best.errors}`];
  for (const plan of best.plans) {
    const bad = plan.issues.filter((issue) => issue.code === 'DU_TAP_CLASH' || issue.code === 'DU_LEG_TOO_SHORT');
    if (!bad.length) continue;
    const key = best.runKeys?.get(plan.elementId) ?? '?';
    lines.push('', `RUN ${plan.elementId} key ${key}: ${bad.map((issue) => `${issue.code} leg ${(issue as { legIndex?: number }).legIndex} "${issue.message}"`).join(' | ')}`);
    lines.push(`  path ${plan.spec.path.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(' -> ')}`);
    lines.push(`  taps ${JSON.stringify((plan.spec as { taps?: unknown }).taps ?? null).slice(0, 400)}`);
    for (const piece of plan.pieces) {
      lines.push(`  piece ${piece.mark} ${piece.kind} leg ${piece.legIndex} ${Math.round(piece.stationStartMm)}..${Math.round(piece.stationEndMm)} (${Math.round(piece.lengthMm)}) ${piece.widthMm}x${piece.heightMm}${piece.endWidthMm ? ` -> ${piece.endWidthMm}x${piece.endHeightMm}` : ''}`);
    }
  }
  // The mains: their pieces (widths along them), to compare with what the zones were planned against.
  for (const plan of best.plans) {
    const key = best.runKeys?.get(plan.elementId) ?? '?';
    if (!/^z(m\d+|r)$/.test(key)) continue;
    lines.push('', `MAIN ${key} path ${plan.spec.path.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(' -> ')}`);
    for (const piece of plan.pieces) {
      if (piece.kind === 'straight') continue;
      lines.push(`  ${piece.mark} ${piece.kind} leg ${piece.legIndex} ${Math.round(piece.stationStartMm)}..${Math.round(piece.stationEndMm)} ${piece.widthMm}x${piece.heightMm}${piece.endWidthMm ? ` -> ${piece.endWidthMm}x${piece.endHeightMm}` : ''}`);
    }
  }
  // Their children: the take-off runs off the run with the clash (their tap stations).
  for (const plan of best.plans) {
    if (!plan.tap) continue;
    lines.push(`CHILD ${plan.elementId} key ${best.runKeys?.get(plan.elementId) ?? '?'} tap ${JSON.stringify(plan.tap).slice(0, 300)}`);
  }
  fs.writeFileSync(`${OUT}/faults-${SLAB_TOP}-${process.env.SHAPE ?? 'rectangular'}${process.env.METHOD ? `-${process.env.METHOD}` : ''}.txt`, lines.join(String.fromCharCode(10)));
});

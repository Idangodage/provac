// SCRATCH (never commit): rooftopVoid.test.ts's flow (the user's room, the raise-soffit advice applied as its button
// does: slab, walls and unit), then Auto route in SHAPE (default the toolbar's), the laid runs and terminals dumped for a
// picture to D:/claude-perf/audit-probes/room3-raised.
import fs from 'node:fs';

import { it } from 'vitest';

import { raiseSoffitCommand } from '../../../building/buildingCommands';
import { useSmartDrawingStore } from '../../../store';

import scene from './__fixtures__/users-rooftop-room.json';
import { discardAutoRoutePreview, runAutoRoute } from './autoRouteController';
import { useCondensatePreviewStore } from './condensate/condensatePreviewStore';
import type { ServiceCtx } from './duct/ductAutoContext';
import { DEFAULT_AUTO_DUCT_SHAPE, inspectAutoDuctContexts } from './duct/ductAutoLayout';
import { readDuctRunSpec } from './duct/ductTypes';
import { inlineTaskRunner, withTaskRunner } from './parallel/taskRunner';

const OUT = 'D:/claude-perf/audit-probes/room3-raised';
const UNIT = '1795037570516-vnoac57yt';

it('the user room raised as its button does, then routed', { timeout: 1_800_000 }, async () => {
  fs.mkdirSync(OUT, { recursive: true });
  discardAutoRoutePreview();
  useSmartDrawingStore.setState({ ...(scene as unknown as Record<string, unknown>), selectedIds: [] } as never);
  const state = useSmartDrawingStore.getState();
  const unit = state.hvacElements.find((element) => element.id === UNIT)!;
  const made = raiseSoffitCommand(2900, 3200, state.buildingParts, state.walls, state.rooms, state.hvacElements, unit.properties.packagedRoofPartId as string)!;
  state.commitBuildingCommand('Raise the slab', made.command);
  let supplyCtx: ServiceCtx | null = null;
  inspectAutoDuctContexts((ctx: ServiceCtx) => { if (ctx.service === 'supply' && !supplyCtx) supplyCtx = ctx; });
  const started = Date.now();
  try {
    const result = await withTaskRunner(inlineTaskRunner, async () => {
      runAutoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: false }, scope: 'drawing', profile: undefined,
        duct: { shape: (process.env.SHAPE as typeof DEFAULT_AUTO_DUCT_SHAPE) ?? DEFAULT_AUTO_DUCT_SHAPE, fanSpeed: 'hi', rebuildExisting: false } });
      for (;;) {
        const preview = useCondensatePreviewStore.getState();
        if (preview.unified) return preview.unified;
        if (preview.message) throw new Error(preview.message);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    });
    const ducts = result.ducts!;
    const entry = ducts.units.find((candidate) => candidate.unitId === UNIT)!;
    const labelOf = new Map(useSmartDrawingStore.getState().hvacElements.map((element) => [element.id, element.label ?? element.id]));
    const ctx = supplyCtx as ServiceCtx | null;
    fs.writeFileSync(`${OUT}/runs.json`, JSON.stringify({
      runs: ducts.elementsToAdd.flatMap((run) => {
        const spec = readDuctRunSpec(run);
        if (!spec) return [];
        const endOf = (end: typeof spec.end) => end.kind === 'terminal' ? `T:${labelOf.get(end.terminalId) ?? end.terminalId}` : end.kind;
        return [{ id: run.id, start: endOf(spec.start), end: endOf(spec.end), lead: spec.leadLegs ?? 0,
          path: spec.path.map((p) => [Math.round(p.x), Math.round(p.y), Math.round(p.z)]),
          legs: spec.legs.map((leg) => leg.diameterMm ? `r${Math.round(leg.diameterMm)}` : `${Math.round(leg.widthMm)}x${Math.round(leg.heightMm)}`) }];
      }),
      terminals: ctx ? ctx.terminals.map((terminal) => ({ label: terminal.element.label, x: Math.round(terminal.element.position.x), y: Math.round(terminal.element.position.y),
        lip: [Math.round(terminal.port.lip.x), Math.round(terminal.port.lip.y), Math.round(terminal.port.lip.z)], normal: [terminal.port.normal.x, terminal.port.normal.y],
        side: terminal.spec.spigotSide, sides: [] })) : [],
      port: ctx ? { lip: [ctx.port.lip.x, ctx.port.lip.y, ctx.port.lip.z].map(Math.round), normal: ctx.port.normal, w: ctx.port.widthMm, h: ctx.port.heightMm, lead: ctx.port.lead } : null,
    }));
    fs.writeFileSync(`${OUT}/result.json`, JSON.stringify({
      s: Math.round((Date.now() - started) / 1000), status: entry.status, runs: entry.runIds.length, layout: entry.services?.map((service) => service.layout),
      winding: entry.notes.filter((note) => /winds round/.test(note)),
      maxHeightMm: ctx?.maxHeightMm, bottomZ: ctx?.bottomZ, soffit: ctx?.settings.soffitMm,
      diffusers: useSmartDrawingStore.getState().hvacElements.filter((element) => element.type === 'diffuser').slice(0, 3).map((element) => `${element.label} el ${element.elevation}`),
      parts: (useSmartDrawingStore.getState().buildingParts as Array<{ kind: string; topMm?: number; levelMm?: number; thicknessMm?: number }>).map((part) => `${part.kind} top ${part.topMm ?? '-'} level ${part.levelMm ?? '-'} thick ${part.thicknessMm ?? '-'}`),
      errors: (entry.diagnostics ?? []).filter((issue) => issue.severity === 'error').map((issue) => `${issue.code} ${issue.message}`),
    }, null, 1));
  } finally {
    inspectAutoDuctContexts(null);
  }
});

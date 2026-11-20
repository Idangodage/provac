// SCRATCH (never commit): the user's exported drawing (19 November 2026: 47.5 x 27.0 m Open Space 1, a Daikin UATQ180
// on the roof, 36 square diffusers in three rows, roof slab underside 2900, tile ceiling 2600), run through Auto route
// as the toolbar does (supply ducts only), on the real clock. Writes the result, the service's facts and the progress
// bar's timeline to D:/claude-perf/audit-probes/room3-user.
import fs from 'node:fs';

import { it } from 'vitest';

import { useSmartDrawingStore } from '../../../store';

import { runAutoRoute } from './autoRouteController';
import { useCondensatePreviewStore } from './condensate/condensatePreviewStore';
import type { ServiceCtx } from './duct/ductAutoContext';
import { inspectAutoDuctContexts } from './duct/ductAutoLayout';
import { zonedDesigns } from './duct/optimizer/zonedDesign';
import { readDuctRunSpec } from './duct/ductTypes';
import { inlineTaskRunner, withTaskRunner } from './parallel/taskRunner';

const OUT = 'D:/claude-perf/audit-probes/room3-user';
const SCENE = process.env.SCENE ?? 'D:/claude-perf/scenes/room3-user-1119.json';

it('the user room 3, as the toolbar runs it', { timeout: 1_800_000 }, async () => {
  fs.mkdirSync(OUT, { recursive: true });
  let raw: unknown = JSON.parse(fs.readFileSync(SCENE, 'utf8'));
  if (typeof raw === 'string') raw = JSON.parse(raw);
  const scene = raw as Record<string, unknown>;
  // Variants: CEILING=<level> moves the tile ceiling, SLAB_TOP=<top> the roof slab.
  const parts = (scene.buildingParts as Array<Record<string, unknown>>).map((part) => (
    part.kind === 'ceiling' && process.env.CEILING ? { ...part, levelMm: Number(process.env.CEILING) }
      : part.kind === 'slab' && process.env.SLAB_TOP ? { ...part, topMm: Number(process.env.SLAB_TOP) } : part));
  scene.buildingParts = parts;
  // MOVE=SAD-35:0,1000;SAD-36:0,1000 shifts those terminals (mm).
  if (process.env.MOVE) {
    const shifts = new Map(process.env.MOVE.split(';').map((entry) => {
      const [label, delta] = entry.split(':');
      const [dx, dy] = delta!.split(',').map(Number);
      return [label!, { dx: dx!, dy: dy! }] as const;
    }));
    scene.hvacElements = (scene.hvacElements as Array<{ label?: string; position: { x: number; y: number } }>).map((element) => {
      const shift = element.label ? shifts.get(element.label) : undefined;
      return shift ? { ...element, position: { x: element.position.x + shift.dx, y: element.position.y + shift.dy } } : element;
    });
  }
  useSmartDrawingStore.setState(scene as never);
  useCondensatePreviewStore.getState().clear();
  // TRACE=<regex of labels>: each zone with one of them, its trees and checks round by round.
  if (process.env.TRACE) {
    const wanted = new RegExp(process.env.TRACE);
    fs.writeFileSync(`${OUT}/zone-trace.jsonl`, '');
    (globalThis as { __ZONE_TRACE__?: (record: unknown) => void }).__ZONE_TRACE__ = (record) => {
      if (wanted.test((record as { zone: string }).zone)) fs.appendFileSync(`${OUT}/zone-trace.jsonl`, `${JSON.stringify(record)}\n`);
    };
  }
  const facts: unknown[] = [];
  let supplyCtx: ServiceCtx | null = null;
  inspectAutoDuctContexts((ctx: ServiceCtx) => {
    if (ctx.service === 'supply' && !supplyCtx) supplyCtx = ctx;
    if (facts.length < 4) {
      facts.push({
        service: ctx.service, airflow: Math.round(ctx.airflowM3h), port: { w: ctx.port.widthMm, h: ctx.port.heightMm, lead: Boolean(ctx.port.lead) },
        maxHeightMm: ctx.maxHeightMm, settings: { soffit: ctx.settings.soffitMm, budget: ctx.settings.autoTimeBudgetMs },
        terminals: ctx.terminals.length, first: ctx.terminals.slice(0, 3).map((terminal) => `${terminal.element.label} ${Math.round(terminal.lip.x)},${Math.round(terminal.lip.y)} z${Math.round(terminal.element.elevation ?? 0)}`),
      });
      fs.writeFileSync(`${OUT}/facts.json`, JSON.stringify(facts, null, 1));
    }
  });
  const timeline: Array<{ s: number; stage: string; fraction?: number; leftS?: number | null }> = [];
  const started = Date.now();
  let last = '';
  const unsubscribe = useCondensatePreviewStore.subscribe((state) => {
    const progress = state.progress;
    if (!progress) return;
    const key = `${progress.stage}|${Math.round((progress.fraction ?? 0) * 100)}`;
    if (key === last) return;
    last = key;
    timeline.push({ s: Math.round((Date.now() - started) / 100) / 10, stage: progress.stage, fraction: progress.fraction, leftS: progress.timeLeftMs == null ? null : Math.round(progress.timeLeftMs / 1000) });
  });
  try {
    const result = await withTaskRunner(inlineTaskRunner, async () => {
      runAutoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: false }, scope: 'drawing', profile: undefined,
        duct: { shape: (process.env.SHAPE as 'optimal') ?? 'optimal', fanSpeed: 'hi', rebuildExisting: false } });
      for (;;) {
        const preview = useCondensatePreviewStore.getState();
        if (preview.unified) return preview.unified;
        if (preview.message) throw new Error(preview.message);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    });
    const ducts = result.ducts;
    // The laid runs and the terminals, for a picture.
    const labelOf = new Map((scene.hvacElements as Array<{ id: string; label?: string }>).map((element) => [element.id, element.label ?? element.id]));
    fs.writeFileSync(`${OUT}/runs.json`, JSON.stringify({
      runs: (ducts?.elementsToAdd ?? []).flatMap((run) => {
        const spec = readDuctRunSpec(run);
        if (!spec) return [];
        const endOf = (end: typeof spec.end) => end.kind === 'terminal' ? `T:${labelOf.get(end.terminalId) ?? end.terminalId}` : end.kind;
        return [{ id: run.id, start: endOf(spec.start), end: endOf(spec.end), lead: spec.leadLegs ?? 0,
          path: spec.path.map((p) => [Math.round(p.x), Math.round(p.y), Math.round(p.z)]),
          legs: spec.legs.map((leg) => leg.diameterMm ? `r${Math.round(leg.diameterMm)}` : `${Math.round(leg.widthMm)}x${Math.round(leg.heightMm)}`) }];
      }),
      terminals: supplyCtx ? (supplyCtx as ServiceCtx).terminals.map((terminal) => ({ label: terminal.element.label, x: Math.round(terminal.element.position.x), y: Math.round(terminal.element.position.y),
        lip: [Math.round(terminal.port.lip.x), Math.round(terminal.port.lip.y), Math.round(terminal.port.lip.z)], normal: [Number(terminal.port.normal.x.toFixed(2)), Number(terminal.port.normal.y.toFixed(2))],
        side: terminal.spec.spigotSide, sides: (terminal.variants ?? []).map((variant) => variant.turnedTo ?? variant.spec.spigotSide) })) : [],
      port: supplyCtx ? { lip: [(supplyCtx as ServiceCtx).port.lip.x, (supplyCtx as ServiceCtx).port.lip.y, (supplyCtx as ServiceCtx).port.lip.z].map(Math.round), normal: (supplyCtx as ServiceCtx).port.normal,
        w: (supplyCtx as ServiceCtx).port.widthMm, h: (supplyCtx as ServiceCtx).port.heightMm, lead: (supplyCtx as ServiceCtx).port.lead } : null,
    }, null, 0));
    fs.writeFileSync(`${OUT}/result.json`, JSON.stringify({
      s: Math.round((Date.now() - started) / 1000),
      units: ducts?.units.map((unit) => ({
        status: unit.status, runs: unit.runIds.length, layout: unit.services?.map((service) => service.layout),
        notes: unit.notes?.filter((note) => !/ neck at /.test(note)).slice(0, 12),
        errors: (unit.diagnostics ?? []).filter((issue) => issue.severity === 'error').map((issue) => `${issue.code} ${issue.message}`).slice(0, 12),
        points: (unit.diagnostics ?? []).filter((issue) => issue.severity === 'error' && !/DOUBLE_BACK|TERMINAL_APPROACH/.test(issue.code)).map((issue) => {
          const at = (issue as { point?: { x: number; y: number } }).point;
          return `${issue.code} run ${(issue as { runId?: string }).runId ?? '-'} at ${at ? `${Math.round(at.x)},${Math.round(at.y)}` : '-'}`;
        }),
      })),
    }, null, 1));
  } finally {
    unsubscribe();
    inspectAutoDuctContexts(null);
    fs.writeFileSync(`${OUT}/timeline.json`, JSON.stringify(timeline, null, 1));
  }
  // ZONES=1: each layout's zones, routed again on the run's own context, timed one by one.
  if (process.env.ZONES && supplyCtx) {
    const ctx = supplyCtx as ServiceCtx;
    const report: Record<string, unknown> = {};
    for (const layout of ['split', 'axis'] as const) {
      const zones: unknown[] = [];
      const begun = Date.now();
      const result = zonedDesigns(ctx, {
        shapes: ['rect'], unitAirflowM3h: ctx.airflowM3h, zoneSize: ctx.settings.autoExactTerminals, fanOutletMm: 1000, shortOutletPenaltyPa: 5,
        espBudgetPa: 150, deadline: Date.now() + 200_000, layouts: [layout],
        onZone: (zone: { terminals: number; labels: string[]; nodes: number; ms: number; ok: boolean; solved: string }) => {
          zones.push({ t: Math.round((Date.now() - begun) / 100) / 10, n: zone.terminals, labels: zone.labels.join(' '), nodes: zone.nodes, ms: zone.ms, ok: zone.ok, solved: zone.solved });
          fs.writeFileSync(`${OUT}/zones-${layout}.json`, JSON.stringify(zones, null, 1));
        },
      } as Parameters<typeof zonedDesigns>[1]);
      report[layout] = { ms: Date.now() - begun, designs: result.designs.length, reasons: result.reasons, zones: zones.length };
      fs.writeFileSync(`${OUT}/zones-report.json`, JSON.stringify(report, null, 1));
    }
  }
});

// Scratch (not committed): the facts of the user's hall (IntelliPak-50, 88 proposed terminals) as the duct engine sees
// them: the service frames, the collar, the terminals in the local frame, the trunk catalogue at full and half flow.
import { describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';
import { upgradePackagedSupport } from '../packaged/packagedPlacement';

import { toLocal, type ServiceCtx } from './ductAutoContext';
import { findDuctClashes } from './ductVolumes';
import { listNetworkPipeLanes } from '../networkPipeClearance';
import { generateAutoDuct, inspectAutoDuctContexts, type AutoDuctRequest } from './ductAutoLayout';
import { resolveDuctSettings } from './ductSettings';
import { terminalEnvelope, typicalTerminalSpec, type DuctTerminalKind } from './ductTerminals';
import { proposeTerminals } from './ductUnitAdvice';
import { optimiseService } from './optimizer/ductOptimizer';
import { learnZonedDesigns, zonedDesigns } from './optimizer/zonedDesign';

function terminal(id: string, centre: Point2D, kind: DuctTerminalKind, neck: number): HvacElement {
  const spec = typicalTerminalSpec(kind, neck);
  const envelope = terminalEnvelope(spec);
  return {
    id, type: spec.service === 'return' ? 'return-grille' : 'diffuser', position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 },
    rotation: 0, width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: 2400, mountType: 'ceiling',
    label: id.toUpperCase(), supplyZoneRatio: 0.5, roomId: 'hall', properties: { terminal: spec },
  } as HvacElement;
}


describe('probe', () => {
  it('facts', { timeout: 600_000 }, () => {
    const settings = resolveDuctSettings({ soffitMm: 3800 });
    const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === 'IntelliPak-50')!;
    const big = process.env.HALL === 'big';
    const W = big ? 62000 : 31600;
    const H = big ? 44000 : 21900;
    const k = big ? 2 : 1;
    const unit = upgradePackagedSupport({
      id: 'pk', type: 'packaged-ac', category: 'packaged-unit', position: { x: W / 2 - definition.widthMm / 2, y: H / 2 - definition.depthMm / 2 },
      rotation: 0, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation: 4357, mountType: 'floor',
      label: 'DU-1', supplyZoneRatio: 0.5, properties: { ...definition.defaultProperties, packagedStand: 'roof' },
    } as HvacElement);
    const hall = { id: 'hall', name: 'Hall', vertices: [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }] };
    const diffusers = [[3500, 3000], [9500, 3200], [21000, 2800], [28000, 3000], [5500, 15000], [12000, 17000], [20000, 18000], [26000, 16000], [3500, 20000], [28500, 20500]]
      .map(([x, y], index) => terminal(`sd${index + 1}`, { x: x! * k, y: y! * k }, 'square-4way', 200));
    const returns = [[3000, 8000], [9000, 8500], [22000, 9000], [28000, 10000], [27500, 13000], [18000, 15000]]
      .map(([x, y], index) => terminal(`rg${index + 1}`, { x: x! * k, y: y! * k }, 'return-egg-crate', 250));
    let scene: HvacElement[] = [unit, ...diffusers, ...returns];
    let counter = 0;
    for (const service of ['supply', 'return'] as const) {
      const ids = scene.filter((element) => element.type === 'diffuser' || element.type === 'return-grille').map((element) => element.id);
      const proposal = proposeTerminals(scene, [hall as never], 'pk', ids, service, 33978, settings, () => `new-${(counter += 1)}`);
      if (!proposal) continue;
      const updates = new Map(proposal.updates.map((update) => [update.id, update]));
      scene = [...scene.map((element) => updates.get(element.id) ?? element), ...proposal.add];
    }
    const contexts: ServiceCtx[] = [];
    inspectAutoDuctContexts((ctx) => { contexts.push(ctx); });
    for (const service of ['supply', 'return'] as const) {
      generateAutoDuct(scene, { unitId: 'pk', terminalIds: scene.filter((element) => element.type === 'diffuser' || element.type === 'return-grille').map((element) => element.id),
        fanSpeed: 'hi', layout: 'plenum', shape: 'rectangular', services: { supply: service === 'supply', return: service === 'return' }, rebuildExisting: false,
        rooms: [{ ...hall, designCriteria: null }] } as AutoDuctRequest, settings);
    }
    inspectAutoDuctContexts(null);
    const mem = () => Math.round(process.memoryUsage().rss / 1e6);
    (globalThis as { ZONE_DEBUG?: boolean }).ZONE_DEBUG = true;
    for (const ctx of contexts.filter((entry) => !process.env.ONLY || entry.service === process.env.ONLY)) {
      const started = Date.now();
      const result = zonedDesigns(ctx, {
        shapes: ['rectangular'], unitAirflowM3h: 33978, zoneSize: Number(process.env.ZSIZE ?? 4), fanOutletMm: 2000, shortOutletPenaltyPa: 10, espBudgetPa: 996,
        deadline: Date.now() + 600_000, onZone: (entry) => { if (!entry.ok || process.env.ZONES_ALL) console.log('ZONE', ctx.service, JSON.stringify(entry).slice(0, 400), 'rss', mem()); },
      });
      console.log('ZONED', ctx.service, 'designs', result.designs.length, 'reasons', JSON.stringify(result.reasons), 's', (Date.now() - started) / 1000, 'rss', mem());
      if (process.env.SIZE) {
        let current = result.designs;
        for (let pass = 0; pass <= 4 && current.length; pass += 1) {
          const sizedAt = Date.now();
          const optimised = optimiseService(ctx, current, 'rectangular', 33978, 996);
          console.log('PASS', pass, ctx.service, 'designs', current.length, 'options', optimised.options.length, 'failures', optimised.failures.length, 's', (Date.now() - sizedAt) / 1000, 'rss', mem());
          for (const failure of optimised.failures.slice(0, 4)) {
            console.log('  FAIL', failure.design.label.slice(0, 30), failure.stage, JSON.stringify(failure.failure).slice(0, 260));
            const stack = [failure.design.root];
            while (stack.length) {
              const run = stack.pop()!;
              if (run.key === failure.failure.runKey) console.log('    RUN', run.key, run.start.kind, run.allFlex, JSON.stringify(run.vertices.map((v) => [Math.round(v.x), Math.round(v.y)])), run.end.kind === 'terminal' ? JSON.stringify([run.end.terminal.element.label, Math.round(run.end.terminal.lip.x), Math.round(run.end.terminal.lip.y), run.end.terminal.normal]) : run.end.kind, JSON.stringify(run.corridors ?? []));
              stack.push(...run.taps.map((tap) => tap.child), ...(run.end.kind === 'split' ? run.end.children : []));
            }
          }
          for (const option of optimised.options.slice(0, 1)) {
            const tally = new Map<string, number>();
            for (const issue of option.issues) if (issue.severity !== 'info') tally.set(`${issue.severity} ${issue.code}${issue.behindCollar ? ' (behind)' : ''}`, (tally.get(`${issue.severity} ${issue.code}${issue.behindCollar ? ' (behind)' : ''}`) ?? 0) + 1);
            console.log('  OPT', option.label.slice(0, 40), 'errors', option.errors, 'cost', Math.round(option.cost.total), 'esp', Math.round(option.espPa), JSON.stringify([...tally]));
            for (const issue of option.issues.filter((entry) => entry.severity === 'error' && (entry.code === 'DU_CLASH' || entry.code === 'DU_TERMINAL_APPROACH')).slice(0, 12)) console.log('    ERR', option.runKeys?.get(issue.runId ?? ''), issue.code, issue.message.slice(0, 200));
          }
          if (process.env.CLASHES && optimised.options[0]) {
            const option = optimised.options[0];
            const turned = new Map(option.terminalUpdates.map((element) => [element.id, element]));
            const scene = [...ctx.baseScene.map((element) => turned.get(element.id) ?? element), ...option.runs];
            for (const clash of findDuctClashes(scene, ctx.settings, listNetworkPipeLanes(scene))) {
              const key = (id: string) => option.runKeys?.get(id) ?? id;
              if (!option.runKeys?.has(clash.ductId) && !option.runKeys?.has(clash.otherId)) continue;
              const at = toLocal(ctx.frame, clash.point);
              console.log('PAIR', clash.kind, key(clash.ductId), clash.mark, '<>', key(clash.otherId), clash.otherMark ?? '', 'at', Math.round(at.x), Math.round(at.y), Math.round(clash.point.z));
            }
          }
          if (process.env.DUMP && optimised.options[0]) {
            const option = optimised.options[0];
            const design = option.design!;
            const runs = new Map<string, unknown>();
            const visit = (run: { key: string; vertices: Array<{ x: number; y: number }>; taps: Array<{ station: number; side: number; child: unknown }>; end: { kind: string } }) => {
              runs.set(run.key, run);
              for (const tap of run.taps) visit(tap.child as never);
              if ((run.end as { kind: string; children?: unknown[] }).kind === 'split') for (const child of (run.end as { children: unknown[] }).children) visit(child as never);
            };
            visit(design.root as never);
            for (const key of process.env.DUMP.split(',')) {
              const run = runs.get(key) as { vertices: Array<{ x: number; y: number }>; taps: Array<{ station: number; side: number }> } | undefined;
              console.log('DESIGN', key, run ? JSON.stringify({ v: run.vertices.map((p) => [Math.round(p.x), Math.round(p.y)]), taps: run.taps.map((t) => [Math.round(t.station), t.side]) }) : 'missing');
              for (const [elementId, runKey] of option.runKeys ?? []) {
                if (runKey !== key) continue;
                const element = option.runs.find((entry) => entry.id === elementId)!;
                const spec = (element.properties as { ductRun?: { path: Array<{ x: number; y: number }> } }).ductRun;
                console.log('BUILT', key, JSON.stringify((spec?.path ?? []).map((p) => { const l = toLocal(ctx.frame, p); return [Math.round(l.x), Math.round(l.y)]; })));
              }
            }
          }
          if (optimised.options.some((option) => option.issues.every((issue) => issue.severity !== 'error' || issue.code === 'DU_AUTO_DOUBLE_BACK' || issue.code === 'DU_TERMINAL_APPROACH'))) { console.log('SETTLED', ctx.service, pass); break; }
          for (const option of optimised.options.slice(0, 1)) for (const issue of option.issues.filter((entry) => entry.severity === 'error' && entry.code !== 'DU_AUTO_DOUBLE_BACK' && entry.code !== 'DU_TERMINAL_APPROACH')) console.log('    REAL', option.runKeys?.get(issue.runId ?? ''), issue.code, issue.message.slice(0, 200));
          current = learnZonedDesigns(current, optimised.failures, optimised.options);
        }
      }
    }
    expect(contexts.length).toBeGreaterThan(0);
  });
});

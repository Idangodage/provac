// SCRATCH (never commit): the user's third room (19 November 2026): 47.5 x 27.0 m, a Daikin UATQ rooftop unit on the
// roof (openings on its front, facing the rows), 36 square diffusers in three rows of 12 in front of it. Auto route ran
// out of time (300 s) on both layouts. Read off the screenshot: 44.09 mm a pixel, the drawing's origin at px (65, 69.6).
import fs from 'node:fs';

import { describe, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';
import { upgradePackagedSupport } from '../packaged/packagedPlacement';

import type { ServiceCtx } from './ductAutoContext';
import { generateAutoDuct, inspectAutoDuctContexts, type AutoDuctRequest } from './ductAutoLayout';
import { planAutoRouteDucts } from './ductAutoRoute';
import { designCriteriaSettings, RECOMMENDED_DESIGN_CRITERIA } from './ductDesignCriteria';
import { resolveDuctSettings, type DuctDesignSettings } from './ductSettings';
import { terminalEnvelope, typicalTerminalSpec } from './ductTerminals';
import { zonedDesigns } from './optimizer/zonedDesign';

const OUT = 'D:/claude-perf/audit-probes/room3';
const settings = resolveDuctSettings({ soffitMm: 3800, ...designCriteriaSettings(RECOMMENDED_DESIGN_CRITERIA) });
export const at = ([px, py]: [number, number]): Point2D => ({ x: Math.round((px - 65) * 44.09), y: Math.round((py - 69.6) * 44.09) });
export const ROOM = { id: 'room', name: 'Room', vertices: [{ x: 1300, y: 1200 }, { x: 48800, y: 1200 }, { x: 48800, y: 28200 }, { x: 1300, y: 28200 }] };
const DIFFUSERS: Array<[number, number]> = [
  [146, 460], [236, 455], [343, 452], [436, 449], [522, 453], [593, 453], [717, 472], [801, 462], [866, 458], [943, 471], [1023, 468], [1113, 468],
  [139, 550], [262, 559], [395, 560], [504, 556], [582, 557], [647, 545], [723, 548], [777, 549], [869, 555], [956, 556], [1056, 557], [1128, 557],
  [145, 638], [241, 648], [345, 648], [436, 646], [531, 643], [616, 649], [703, 641], [782, 638], [853, 648], [939, 650], [1021, 657], [1124, 657],
];

export function theRoom(model = process.env.UNIT ?? 'UATQ240CGXY1U', neck = Number(process.env.NECK ?? 250)): HvacElement[] {
  const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === model)!;
  const centre = at([661.5, 378.5]);
  const unit = upgradePackagedSupport({
    id: 'pk', type: 'packaged-ac', category: 'packaged-unit', position: { x: centre.x - definition.widthMm / 2, y: centre.y - definition.depthMm / 2 },
    rotation: 0, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation: 4000, mountType: 'floor',
    label: 'DU-1', supplyZoneRatio: 0.5, properties: { ...definition.defaultProperties, packagedStand: 'roof', airSystemTag: 'DU-1' },
  } as HvacElement);
  const diffusers = DIFFUSERS.map((px, index): HvacElement => {
    const spec = typicalTerminalSpec('square-4way', neck);
    const envelope = terminalEnvelope(spec);
    const c = at(px);
    return {
      id: `sd${index + 1}`, type: 'diffuser', position: { x: c.x - envelope.widthMm / 2, y: c.y - envelope.depthMm / 2 },
      rotation: 0, width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: 2400, mountType: 'ceiling',
      label: `SAD-${index + 1}`, supplyZoneRatio: 0.5, roomId: 'room', properties: { terminal: spec, airSystem: { unitId: 'pk' } },
    } as HvacElement;
  });
  return [unit, ...diffusers];
}

function contextOf(scene: HvacElement[], ids: string[], s: DuctDesignSettings): ServiceCtx {
  let ctx: ServiceCtx | null = null;
  inspectAutoDuctContexts((found) => { if (found.service === 'supply') ctx ??= found; });
  const request: AutoDuctRequest = { unitId: 'pk', terminalIds: ids, fanSpeed: 'hi', layout: 'plenum', shape: 'rectangular', services: { supply: true, return: false }, rebuildExisting: false };
  try { generateAutoDuct(scene, request, s); } finally { inspectAutoDuctContexts(null); }
  return ctx!;
}

describe('room3', () => {
  it.skipIf(!process.env.ROOM3_ZONES)('zones', { timeout: 1_800_000 }, () => {
    fs.mkdirSync(OUT, { recursive: true });
    const scene = theRoom();
    const ids = scene.filter((element) => element.type === 'diffuser').map((element) => element.id);
    const ctx = contextOf(scene, ids, settings);
    const facts = {
      airflow: ctx.airflowM3h, port: { w: ctx.port.widthMm, h: ctx.port.heightMm, lead: Boolean(ctx.port.lead) }, maxHeight: ctx.maxHeightMm,
      terminals: ctx.terminals.map((terminal) => `${terminal.element.label} ${Math.round(terminal.lip.x)},${Math.round(terminal.lip.y)} ${Math.round(terminal.airflowM3h)}`),
    };
    fs.writeFileSync(`${OUT}/facts.json`, JSON.stringify(facts, null, 1));
    const layouts = (process.env.LAYOUTS ?? 'split,axis').split(',') as Array<'split' | 'axis'>;
    const budget = Number(process.env.BUDGET ?? 150_000);
    const report: Record<string, unknown> = {};
    for (const layout of layouts) {
      const zones: unknown[] = [];
      const started = Date.now();
      const result = zonedDesigns(ctx, {
        shapes: ['rectangular'], unitAirflowM3h: ctx.airflowM3h, zoneSize: ctx.settings.autoExactTerminals, fanOutletMm: 1000, shortOutletPenaltyPa: 5,
        espBudgetPa: 150, deadline: Date.now() + budget, layouts: [layout],
        onZone: (zone: { terminals: number; labels: string[]; nodes: number; roots: number; ms: number; ok: boolean; solved: string; stranded: string[] }) => {
          zones.push({ t: Math.round((Date.now() - started) / 1000), n: zone.terminals, labels: zone.labels.join(' '), nodes: zone.nodes, roots: zone.roots, ms: zone.ms, ok: zone.ok, solved: zone.solved, stranded: zone.stranded });
          fs.writeFileSync(`${OUT}/zones-${layout}.json`, JSON.stringify(zones, null, 1));
        },
      } as Parameters<typeof zonedDesigns>[1]);
      report[layout] = { ms: Date.now() - started, designs: result.designs.length, reasons: result.reasons, zoneCount: zones.length };
      fs.writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1));
    }
  });

  it.skipIf(!process.env.FULL)('full', { timeout: 1_800_000 }, () => {
    fs.mkdirSync(OUT, { recursive: true });
    const scene = theRoom();
    const started = Date.now();
    const result = planAutoRouteDucts(scene, { supply: true, return: false }, {
      settings, shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false, scope: 'drawing', walls: [], rooms: [{ ...ROOM, designCriteria: null }],
    } as Parameters<typeof planAutoRouteDucts>[2]);
    const entry = result.units[0]!;
    fs.writeFileSync(`${OUT}/full.json`, JSON.stringify({
      s: Math.round((Date.now() - started) / 1000), status: entry.status, runs: result.elementsToAdd.length,
      layout: entry.services.map((service) => service.layout), notes: entry.notes.filter((note) => !/ neck at /.test(note)).slice(0, 8),
      errors: (entry.diagnostics ?? []).filter((issue) => issue.severity === 'error').map((issue) => `${issue.code} ${issue.message}`).slice(0, 10),
    }, null, 1));
  });
});

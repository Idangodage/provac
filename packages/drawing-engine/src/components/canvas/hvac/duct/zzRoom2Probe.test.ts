// SCRATCH (never commit): the user's second screenshot (18 Nov): the same 29.8 x 20.4 m room, a Daikin UATQ180
// (11,892 m³/h) on the roof in the middle, 20 square diffusers in rows across the upper half and 18 egg-crate return
// grilles in the lower half, all for it; the project's criteria (open-plan office, RC 40: necks 2.8 / 3.4 m/s).
// Read off the screenshot at 43.16 mm a pixel across, 43.5 down, the room's corner at pixel (125, 231).
import fs from 'node:fs';

import { it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';
import { upgradePackagedSupport } from '../packaged/packagedPlacement';

import type { ServiceCtx } from './ductAutoContext';
import { inspectAutoDuctContexts, inspectAutoDuctOptions } from './ductAutoLayout';
import { zonedDesigns } from './optimizer/zonedDesign';
import { planAutoRouteDucts } from './ductAutoRoute';
import { designCriteriaSettings, RECOMMENDED_DESIGN_CRITERIA } from './ductDesignCriteria';
import { resolveDuctSettings } from './ductSettings';
import { terminalEnvelope, typicalTerminalSpec, type DuctTerminalKind } from './ductTerminals';
import { readDuctRunSpec } from './ductTypes';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const W = 29800;
const H = 20400;
const room = { id: 'room', name: 'Room', vertices: [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }] };
const at = ([px, py]: [number, number]): Point2D => ({ x: Math.round((px - 125) * 43.16), y: Math.round((py - 231) * 43.5) });

const SUPPLY: Array<[number, number]> = [
  [185, 277], [310, 277], [420, 279], [563, 283], [688, 287], [777, 288],
  [172, 347], [252, 343], [377, 348], [488, 342], [569, 344], [633, 344], [743, 353],
  [241, 406], [369, 408], [606, 413], [724, 422],
  [194, 457], [307, 476], [779, 438],
];
const RETURN: Array<[number, number]> = [
  [759, 530], [194, 585], [260, 594], [345, 596], [407, 591], [570, 596], [669, 596], [775, 589], [486, 623], [490, 674],
  [171, 657], [254, 653], [344, 651], [408, 651], [572, 653], [638, 653], [691, 653], [773, 655],
];

function terminal(id: string, label: string, centre: Point2D, kind: DuctTerminalKind, neck: number): HvacElement {
  const spec = typicalTerminalSpec(kind, neck);
  const envelope = terminalEnvelope(spec);
  return {
    id, type: spec.service === 'return' ? 'return-grille' : 'diffuser', position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 },
    rotation: 0, width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: 2400, mountType: 'ceiling',
    label, supplyZoneRatio: 0.5, roomId: 'room', properties: { terminal: spec, airSystem: { unitId: 'pk' } },
  } as HvacElement;
}

export function theRoom(): HvacElement[] {
  const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === (env.PROBE_MODEL ?? 'UATQ180CGXY1U'))!;
  const centre = at([498, 476]);
  const unit = upgradePackagedSupport({
    id: 'pk', type: 'packaged-ac', category: 'packaged-unit', position: { x: centre.x - definition.widthMm / 2, y: centre.y - definition.depthMm / 2 },
    rotation: 0, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation: 4000, mountType: 'floor',
    label: 'DU-1', supplyZoneRatio: 0.5, properties: { ...definition.defaultProperties, packagedStand: 'roof', airSystemTag: 'DU-1' },
  } as HvacElement);
  return [
    unit,
    ...SUPPLY.map((px, index) => terminal(`sd${index + 1}`, `SAD-${index + 1}`, at(px), 'square-4way', 250)),
    ...RETURN.map((px, index) => terminal(`rg${index + 1}`, `RAG-${index + 1}`, at(px), 'return-egg-crate', 250)),
  ];
}

it('probe', { timeout: 1_200_000 }, () => {
  const settings = resolveDuctSettings({ soffitMm: Number(env.PROBE_SOFFIT ?? 3800), ...(env.PROBE_NO_CRITERIA ? {} : designCriteriaSettings(RECOMMENDED_DESIGN_CRITERIA)) });
  const scene = theRoom();
  let supplyCtx: ServiceCtx | null = null;
  inspectAutoDuctContexts((found) => { if (found.service === 'supply') supplyCtx ??= found; });
  const optionLines: string[] = [];
  inspectAutoDuctOptions((ctx, found) => {
    for (const option of found.slice(0, 3)) {
      optionLines.push(`OPTION ${ctx.service} ${option.label} errors ${option.errors} warnings ${option.warnings}`);
      for (const issue of option.issues.filter((candidate) => candidate.severity === 'error' && candidate.code !== 'DU_AUTO_DOUBLE_BACK')) {
        optionLines.push(`   ${issue.code} @${option.runKeys?.get(issue.runId ?? '') ?? '?'}: ${issue.message.slice(0, 200)}`);
      }
      const doubles = option.issues.filter((candidate) => candidate.code === 'DU_AUTO_DOUBLE_BACK');
      if (doubles.length) optionLines.push(`   DOUBLE_BACK x${doubles.length} at ${[...new Set(doubles.map((issue) => option.runKeys?.get(issue.runId ?? '') ?? '?'))].join(',')}`);
    }
  });
  const started = Date.now();
  const result = planAutoRouteDucts(scene, { supply: env.PROBE_RETURN_ONLY ? false : true, return: env.PROBE_SUPPLY_ONLY ? false : true }, {
    settings, shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false, scope: 'drawing', walls: [], rooms: [{ ...room, designCriteria: null }],
  } as Parameters<typeof planAutoRouteDucts>[2]);
  const out: string[] = [];
  const line = (...parts: unknown[]) => out.push(parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' '));
  line('SETTINGS trunk', settings.autoMaxVelocityTrunkMs, 'branch', settings.autoMaxVelocityBranchMs, 'neck', settings.autoMaxNeckVelocitySupplyMs, settings.autoMaxNeckVelocityReturnMs);
  line('TIME', ((Date.now() - started) / 1000).toFixed(1), 's runs', result.elementsToAdd.length);
  for (const entry of result.units) {
    line('UNIT', entry.status, entry.services.map((service) => `${service.service}: ${service.layout} (${service.terminals})`));
    for (const note of entry.notes ?? []) if (!/ neck at /.test(note)) line('  NOTE', note.slice(0, 700));
    for (const issue of (entry.diagnostics ?? []).filter((candidate) => candidate.severity === 'error')) line('  ERROR', issue.code, issue.message.slice(0, 700));
    for (const advice of entry.advice ?? []) line('  ADVICE', advice.kind, JSON.stringify(advice).slice(0, 200));
  }
  const ends = result.elementsToAdd.flatMap((run) => { const end = readDuctRunSpec(run)?.end; return end?.kind === 'terminal' ? [end.terminalId] : []; });
  line('SERVED', new Set(ends).size, 'of', scene.length - 1);
  inspectAutoDuctOptions(null);
  out.push(...optionLines);
  if (env.PROBE_SPLIT && supplyCtx) {
    const ctx = supplyCtx as ServiceCtx;
    for (const layouts of [['split'], ['axis']] as const) {
      const zoned = zonedDesigns(ctx, {
        shapes: ['rectangular'], unitAirflowM3h: ctx.airflowM3h, zoneSize: ctx.settings.autoExactTerminals, fanOutletMm: 1000, shortOutletPenaltyPa: 5,
        espBudgetPa: 300, deadline: Date.now() + 300_000, layouts: [...layouts],
      });
      line('ZONED', layouts.join(), 'designs', zoned.designs.map((design) => design.label), 'reasons', zoned.reasons);
      for (const design of zoned.designs) {
        const mains = design.root.end.kind === 'split' ? [design.root, ...design.root.end.children] : [design.root];
        for (const main of mains) line('  RUN', main.key, JSON.stringify(main.vertices.map((v) => [Math.round(v.x), Math.round(v.y)])), 'taps', main.taps.length);
      }
    }
  }
  fs.writeFileSync(`D:/claude-perf/audit-probes/room2-${env.PROBE_TAG ?? ''}.txt`, out.join(String.fromCharCode(10)));
});

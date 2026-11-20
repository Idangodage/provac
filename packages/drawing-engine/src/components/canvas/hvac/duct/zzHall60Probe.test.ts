// SCRATCH (never commit): the user's screenshot of 18 Nov night: "Open Space 1", 62.3 x 39.8 m (2481.5 m²), a
// down-flow rooftop unit (its SA and RA openings 4.9 m apart along y, the unit hidden with the roof: an IntelliPak-50),
// 60 square diffusers placed in front of it, no return grilles. Read off the screenshot at 55.8 mm a pixel, world
// origin at pixel (9.6, 118).
import fs from 'node:fs';

import { it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';
import { upgradePackagedSupport } from '../packaged/packagedPlacement';

import type { ServiceCtx } from './ductAutoContext';
import { inspectAutoDuctContexts, inspectAutoDuctOptions } from './ductAutoLayout';
import { planAutoRouteDucts } from './ductAutoRoute';
import { designCriteriaSettings, RECOMMENDED_DESIGN_CRITERIA } from './ductDesignCriteria';
import { resolveDuctSettings } from './ductSettings';
import { terminalEnvelope, typicalTerminalSpec } from './ductTerminals';
import { readDuctRunSpec } from './ductTypes';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const at = ([px, py]: [number, number]): Point2D => ({ x: Math.round((px - 9.6) * 55.8), y: Math.round((py - 118) * 55.8) });
const room = { id: 'room', name: 'Open Space 1', vertices: [{ x: 1700, y: 2600 }, { x: 64000, y: 2600 }, { x: 64000, y: 42500 }, { x: 1700, y: 42500 }] };
const DIFFUSERS: Array<[number, number]> = [
  [246, 425], [153, 477], [299, 484], [406, 468], [520, 463], [720, 464], [807, 464], [915, 484], [1000, 504], [1091, 511],
  [108, 563], [197, 555], [324, 550], [408, 540], [535, 541], [807, 547], [882, 559], [1011, 579], [1105, 573],
  [120, 618], [175, 622], [262, 630], [318, 630], [391, 630], [506, 639], [594, 653], [675, 661], [738, 669], [824, 674], [889, 661], [965, 661], [1029, 668], [1105, 658],
  [86, 713], [181, 700], [260, 714], [372, 714], [475, 723], [553, 713], [640, 718], [726, 726], [800, 744], [868, 738], [947, 749], [1035, 746], [1096, 733],
  [91, 805], [180, 799], [267, 792], [347, 779], [412, 781], [485, 783], [563, 793], [630, 790], [701, 803], [817, 807], [880, 814], [958, 812], [1019, 818], [1101, 810],
];

export function theHall(): HvacElement[] {
  const roofTop = Number(env.PROBE_ROOF ?? 4000);
  const neck = Number(env.PROBE_NECK ?? 300);
  const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === (env.PROBE_MODEL ?? 'IntelliPak-50'))!;
  // Its supply opening (local y +298 on the 32 ft 10.5 in casing) at the screenshot's SA mark.
  const sa = at([594, 493]);
  const centre = { x: sa.x, y: sa.y - 298 };
  const unit = upgradePackagedSupport({
    id: 'rtu', type: 'packaged-ac', category: 'packaged-unit', position: { x: centre.x - definition.widthMm / 2, y: centre.y - definition.depthMm / 2 },
    rotation: 0, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation: roofTop + 357, mountType: 'floor',
    label: 'DU-1', supplyZoneRatio: 0.5, properties: { ...definition.defaultProperties, packagedStand: 'roof', airSystemTag: 'DU-1' },
  } as HvacElement);
  const diffusers = DIFFUSERS.map((px, index): HvacElement => {
    const spec = typicalTerminalSpec('square-4way', neck);
    const envelope = terminalEnvelope(spec);
    const c = at(px);
    return {
      id: `sd${index + 1}`, type: 'diffuser', position: { x: c.x - envelope.widthMm / 2, y: c.y - envelope.depthMm / 2 },
      rotation: 0, width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: Number(env.PROBE_CEILING ?? 2400), mountType: 'ceiling',
      label: `SAD-${index + 1}`, supplyZoneRatio: 0.5, roomId: 'room', properties: { terminal: spec, airSystem: { unitId: 'rtu' } },
    } as HvacElement;
  });
  return [unit, ...diffusers];
}

it('probe', { timeout: 1_500_000 }, () => {
  const settings = resolveDuctSettings({ soffitMm: Number(env.PROBE_ROOF ?? 4000) - 200, ...(env.PROBE_NO_CRITERIA ? {} : designCriteriaSettings(RECOMMENDED_DESIGN_CRITERIA)) });
  const scene = theHall();
  const out: string[] = [];
  const line = (...parts: unknown[]) => out.push(parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' '));
  let supplyCtx: ServiceCtx | null = null;
  inspectAutoDuctContexts((found) => { if (found.service === 'supply') supplyCtx ??= found; });
  inspectAutoDuctOptions((ctx, found) => {
    for (const option of found.slice(0, 2)) {
      line(`OPTION ${ctx.service} ${option.label} errors ${option.errors} warnings ${option.warnings}`);
      for (const issue of option.issues.filter((candidate) => candidate.severity === 'error' && candidate.code !== 'DU_AUTO_DOUBLE_BACK' && candidate.code !== 'DU_TERMINAL_APPROACH')) {
        line(`   ${issue.code} @${option.runKeys?.get(issue.runId ?? '') ?? '?'} at ${JSON.stringify(issue.point ? { x: Math.round(issue.point.x), y: Math.round(issue.point.y) } : null)}: ${issue.message.slice(0, 200)}`);
        if (issue.code === 'DU_TAP_CLASH' && env.PROBE_PIECES) {
          const plan = option.plans.find((candidate) => candidate.elementId === issue.runId);
          const spec = readDuctRunSpec(option.runs.find((run) => run.id === issue.runId)!);
          line(`      path ${JSON.stringify(spec?.path.slice(0, 6).map((p) => [Math.round(p.x), Math.round(p.y)]))} legs ${JSON.stringify(spec?.legs.slice(0, 5))}`);
          for (const piece of (plan?.pieces ?? []).slice(0, 14)) {
            const record = piece as unknown as Record<string, unknown>;
            line(`      piece ${record.kind} leg ${record.legIndex} ${JSON.stringify(Object.fromEntries(Object.entries(record).filter(([key, value]) => typeof value === 'number' && /mm|Mm|station|along|length|start|end/i.test(key))))}`);
          }
        }
      }
    }
  });
  const started = Date.now();
  const result = planAutoRouteDucts(scene, { supply: true, return: true }, {
    settings, shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false, scope: 'drawing', walls: [], rooms: [{ ...room, designCriteria: null }],
  } as Parameters<typeof planAutoRouteDucts>[2]);
  inspectAutoDuctContexts(null);
  inspectAutoDuctOptions(null);
  const entry = result.units[0]!;
  const ends = result.elementsToAdd.flatMap((run) => { const end = readDuctRunSpec(run)?.end; return end?.kind === 'terminal' ? [end.terminalId] : []; });
  out.unshift(`ROUTE ${((Date.now() - started) / 1000).toFixed(0)} s ${entry.status} runs ${result.elementsToAdd.length} served ${new Set(ends).size}/60 ${JSON.stringify(entry.services.map((service) => service.layout))}`,
    ...(entry.notes ?? []).filter((note) => !/ neck at /.test(note)).slice(0, 8).map((note) => `  NOTE ${note.slice(0, 300)}`),
    ...(entry.diagnostics ?? []).filter((issue) => issue.severity === 'error' && issue.code !== 'DU_AUTO_DOUBLE_BACK' && issue.code !== 'DU_TERMINAL_APPROACH').map((issue) => `  ERROR ${issue.code} ${issue.message.slice(0, 300)}`),
    supplyCtx ? `CTX bottomZ ${(supplyCtx as ServiceCtx).bottomZ} maxH ${(supplyCtx as ServiceCtx).maxHeightMm} port ${JSON.stringify((supplyCtx as ServiceCtx).port.lip)}` : 'no ctx');
  fs.writeFileSync(`D:/claude-perf/audit-probes/hall60-${env.PROBE_TAG ?? ''}.txt`, out.join(String.fromCharCode(10)));
});

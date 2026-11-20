// SCRATCH (never commit): the user's 18 Nov screenshot. A 29.8 x 20.4 m room, a Carrier 50TJM (large casing, side by
// side supply and return on its front) on the roof in the middle, its front to +y, and 24 square diffusers placed for
// it along the left, bottom and right walls (none along the top). Auto route said "No valid layout found for 24
// terminals". Read off the screenshot at 43.67 mm per pixel.
import fs from 'node:fs';

import { it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';
import { upgradePackagedSupport } from '../packaged/packagedPlacement';

import { planAutoRouteDucts } from './ductAutoRoute';
import { resolveDuctSettings } from './ductSettings';
import { terminalEnvelope, typicalTerminalSpec, type DuctTerminalKind } from './ductTerminals';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const W = 29800;
const H = 20400;
const room = { id: 'room', name: 'Room', vertices: [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }] };
const PX = 43.67;
const at = ([px, py]: [number, number]): Point2D => ({ x: Math.round((px - 203) * PX), y: Math.round((py - 229) * PX) });

function terminal(id: string, centre: Point2D, kind: DuctTerminalKind, neck: number): HvacElement {
  const spec = typicalTerminalSpec(kind, neck);
  const envelope = terminalEnvelope(spec);
  return {
    id, type: spec.service === 'return' ? 'return-grille' : 'diffuser', position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 },
    rotation: 0, width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: Number(env.PROBE_CEILING ?? 2400), mountType: 'ceiling',
    label: `SAD-${id.slice(2)}`, supplyZoneRatio: 0.5, roomId: 'room', properties: { terminal: spec, airSystem: { unitId: 'pk' } },
  } as HvacElement;
}

const DIFFUSERS: Array<[number, number]> = [
  [258, 286], [250, 320], [245, 361], [245, 408], [246, 457], [245, 521], [245, 573],
  [238, 642], [297, 644], [354, 646], [418, 644], [480, 644], [552, 639], [601, 643], [669, 642], [730, 646], [800, 647], [856, 650],
  [847, 290], [848, 349], [845, 406], [845, 461], [843, 525], [855, 584],
];

it('probe', { timeout: 900_000 }, () => {
  const model = env.PROBE_MODEL ?? '50TJM-34';
  const neck = Number(env.PROBE_NECK ?? 250);
  const roofTop = Number(env.PROBE_ROOF ?? 4000);
  const settings = resolveDuctSettings({ soffitMm: Number(env.PROBE_SOFFIT ?? roofTop - 200) });
  const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === model)!;
  const centre = at([542, 477]);
  const unit = upgradePackagedSupport({
    id: 'pk', type: 'packaged-ac', category: 'packaged-unit', position: { x: centre.x - definition.widthMm / 2, y: centre.y - definition.depthMm / 2 },
    rotation: Number(env.PROBE_ROT ?? 0), width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation: roofTop, mountType: 'floor',
    label: 'DU-1', supplyZoneRatio: 0.5, properties: { ...definition.defaultProperties, packagedStand: 'roof', airSystemTag: 'DU-1' },
  } as HvacElement);
  const diffusers = DIFFUSERS.map((px, index) => terminal(`sd${index + 1}`, at(px), 'square-4way', neck));
  const scene = [unit, ...diffusers];
  const zlog: string[] = [];
  const t0 = Date.now();
  (globalThis as { __ZONED_DEBUG__?: (line: string) => void }).__ZONED_DEBUG__ = (text: string) => {
    zlog.push(`${((Date.now() - t0) / 1000).toFixed(1)}s ${text}`);
    fs.writeFileSync(`D:/claude-perf/audit-probes/tjm-zoned-log-${env.PROBE_TAG ?? ''}.txt`, zlog.join('\n'));
  };
  const started = Date.now();
  const result = planAutoRouteDucts(scene, { supply: true, return: true }, {
    settings, shape: (env.PROBE_SHAPE ?? 'rectangular') as 'rectangular', fanSpeed: 'hi', rebuildExisting: false, scope: 'drawing', walls: [],
    rooms: [{ ...room, designCriteria: null }],
  } as Parameters<typeof planAutoRouteDucts>[2]);
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const out: string[] = [];
  const line = (...parts: unknown[]) => out.push(parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' '));
  line('MODEL', model, 'neck', neck, 'roof', roofTop, 'soffit', settings.soffitMm, 'unit', { el: unit.elevation, support: unit.properties.packagedSupport, centre });
  line('TIME', seconds, 's', 'runs', result.elementsToAdd.length, 'issues', result.issues);
  for (const entry of result.units) {
    line('UNIT', entry.status, entry.services.map((service) => `${service.service}: ${service.layout} (${service.terminals})`));
    for (const note of entry.notes ?? []) line('  NOTE', note.slice(0, 600));
    for (const issue of (entry.diagnostics ?? []).filter((candidate) => candidate.severity === 'error')) line('  ERROR', issue.code, issue.message.slice(0, 400));
    for (const advice of entry.advice ?? []) line('  ADVICE', advice.kind, JSON.stringify(advice).slice(0, 300));
  }
  const file = `D:/claude-perf/audit-probes/tjm-room-${model}-n${neck}-r${roofTop}-${env.PROBE_TAG ?? ''}.txt`;
  fs.writeFileSync(file, out.join('\n'));
  console.log(out.join('\n').slice(0, 6000));
});

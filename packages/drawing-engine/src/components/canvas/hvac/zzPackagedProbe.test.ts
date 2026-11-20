// SCRATCH (never commit): the app's rooftop case (packaged-ducts.mjs) through planAutoRouteDucts, as Auto route runs it.
import fs from 'node:fs';

import { it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../data/ac-equipment-library';
import type { HvacElement, Point2D, Room, Wall } from '../../../types';

import { planAutoRouteDucts } from './duct/ductAutoRoute';
import { ductWallInputs } from './duct/ductBuilding';
import { resolveDuctSettings } from './duct/ductSettings';
import { terminalEnvelope, typicalTerminalSpec, type DuctTerminalKind } from './duct/ductTerminals';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
function packaged(modelCode: string, centre: Point2D, elevation: number, rotation = 0): HvacElement {
  const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === modelCode)!;
  return {
    id: 'pk', type: 'packaged-ac', category: 'packaged-unit', position: { x: centre.x - definition.widthMm / 2, y: centre.y - definition.depthMm / 2 },
    rotation, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation, mountType: 'floor',
    label: 'RTU-1', supplyZoneRatio: 0.5, properties: { ...definition.defaultProperties, packagedStand: 'roof', airflowLps: Number(env.PROBE_TYPED ?? 900) },
  } as HvacElement;
}
function terminal(id: string, centre: Point2D, kind: DuctTerminalKind, neck: number): HvacElement {
  const spec = typicalTerminalSpec(kind, neck);
  const envelope = terminalEnvelope(spec);
  return {
    id, type: spec.service === 'return' ? 'return-grille' : 'diffuser', position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 },
    rotation: 0, width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: 2700, mountType: 'ceiling',
    label: id.toUpperCase(), supplyZoneRatio: 0.5, properties: { terminal: spec },
  };
}

it('probe', { timeout: 600_000 }, () => {
  const { scene } = JSON.parse(fs.readFileSync('D:/claude-perf/scenes/building-as-drawn.json', 'utf8')) as { scene: { walls: Wall[]; rooms: Room[]; ductSettings?: Record<string, unknown> } };
  const overrides = env.PROBE_DEFAULTS ? { transitionTaperDeg: 22, autoTimeBudgetMs: 300000, minMakeUpPieceMm: 300 }
    : { ...(env.PROBE_TAPER ? { transitionTaperDeg: Number(env.PROBE_TAPER) } : {}), ...(env.PROBE_BUDGET ? { autoTimeBudgetMs: Number(env.PROBE_BUDGET) } : {}) };
  const settings = resolveDuctSettings({ ...(scene.ductSettings ?? {}), ...overrides, soffitMm: 3800 });
  const unit = packaged('IntelliPak-20', { x: 8800, y: 4498 }, 4357, 90);
  const rows = [2390, 6606];
  const diffusers = [1590, 3290, 4990].flatMap((x) => rows.map((y) => ({ x, y }))).map((at, index) => terminal(`sd${index + 1}`, at, 'square-4way', 300));
  const returns = [14800, 16600].flatMap((x) => rows.map((y) => ({ x, y }))).map((at, index) => terminal(`rg${index + 1}`, at, 'return-egg-crate', 300));
  const shape = (env.PROBE_SHAPE ?? 'rectangular') as 'rectangular' | 'optimal';
  const result = planAutoRouteDucts([unit, ...diffusers, ...returns], { supply: true, return: true }, {
    settings, shape, fanSpeed: 'hi', rebuildExisting: false, scope: 'drawing',
    walls: ductWallInputs(scene.walls), rooms: scene.rooms.map((room) => ({ id: room.id, vertices: room.vertices, designCriteria: null })),
  } as Parameters<typeof planAutoRouteDucts>[2]);
  const out: string[] = [];
  const line = (...parts: unknown[]) => out.push(parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' '));
  line('ISSUES', result.issues);
  for (const entry of result.units) {
    line('UNIT', entry.status, 'runs', result.elementsToAdd.length);
    for (const note of entry.notes ?? []) line('  NOTE', note.slice(0, 220));
    for (const issue of (entry.diagnostics ?? []).filter((candidate) => candidate.severity === 'error')) line('  ERROR', issue.code, issue.message.slice(0, 200));
  }
  fs.writeFileSync(`D:/claude-perf/audit-probes/packaged-probe-route-${shape}${env.PROBE_DEFAULTS ? '-defaults' : '-project'}-t${env.PROBE_TAPER ?? ''}-b${env.PROBE_BUDGET ?? ''}.txt`, out.join('\n'));
});

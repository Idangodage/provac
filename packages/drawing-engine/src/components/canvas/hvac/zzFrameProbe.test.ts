// SCRATCH (never commit): the app's frame-mounted side-discharge case (packaged-supports.mjs) through
// planAutoRouteDucts, as Auto route runs it.
import fs from 'node:fs';

import { it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../data/ac-equipment-library';
import type { HvacElement, Point2D, Room, Wall } from '../../../types';

import { planAutoRouteDucts } from './duct/ductAutoRoute';
import { ductWallInputs } from './duct/ductBuilding';
import { readDuctRunSpec } from './duct/ductTypes';
import { resolveDuctSettings } from './duct/ductSettings';
import { terminalEnvelope, typicalTerminalSpec, type DuctTerminalKind } from './duct/ductTerminals';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
function packaged(modelCode: string, centre: Point2D, rotation = 0): HvacElement {
  const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === modelCode)!;
  const legacy = env.PROBE_LEGACY === '1';
  return {
    id: 'pk', type: 'packaged-ac', category: 'packaged-unit', position: { x: centre.x - definition.widthMm / 2, y: centre.y - definition.depthMm / 2 },
    rotation, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation: legacy ? 4000 : 4000 + Number(env.PROBE_FRAME ?? 1219), mountType: 'floor',
    label: 'RTU-1', supplyZoneRatio: 0.5,
    properties: { ...definition.defaultProperties, packagedStand: 'roof', airflowLps: 900,
      ...(legacy ? {} : { packagedBaseTopMm: 4000, packagedSupport: env.PROBE_SUPPORT ?? 'plinths-frame', packagedSupportHeightMm: Number(env.PROBE_FRAME ?? 1219) }) },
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

it('probe', { timeout: 900_000 }, () => {
  const { scene } = JSON.parse(fs.readFileSync('D:/claude-perf/scenes/building-as-drawn.json', 'utf8')) as { scene: { walls: Wall[]; rooms: Room[]; ductSettings?: Record<string, unknown> } };
  const settings = resolveDuctSettings({ ...(scene.ductSettings ?? {}), transitionTaperDeg: 22, autoTimeBudgetMs: 300000, minMakeUpPieceMm: 300, soffitMm: 3800 });
  const unit = packaged('50TJM-24', { x: Number(env.PROBE_X ?? 8800), y: Number(env.PROBE_Y ?? 2690) }, Number(env.PROBE_ROT ?? 0));
  const rows = [2390, 6606];
  const diffusers = [1590, 3290, 4990].flatMap((x) => rows.map((y) => ({ x, y }))).map((at, index) => terminal(`sd${index + 1}`, at, 'square-4way', 300));
  const returns = [14800, 16600].flatMap((x) => rows.map((y) => ({ x, y }))).map((at, index) => terminal(`rg${index + 1}`, at, 'return-egg-crate', 300));
  const result = planAutoRouteDucts([unit, ...diffusers, ...returns], { supply: true, return: true }, {
    settings, shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false, scope: 'drawing',
    walls: ductWallInputs(scene.walls), rooms: scene.rooms.map((room) => ({ id: room.id, vertices: room.vertices, designCriteria: null })),
  } as Parameters<typeof planAutoRouteDucts>[2]);
  const out: string[] = [];
  const line = (...parts: unknown[]) => out.push(parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' '));
  line('ISSUES', result.issues);
  for (const entry of result.units) {
    line('UNIT', entry.status, 'runs', result.elementsToAdd.length);
    for (const note of entry.notes ?? []) line('  NOTE', note.slice(0, 260));
    for (const issue of (entry.diagnostics ?? []).filter((candidate) => candidate.severity !== 'info')) line('  DIAG', issue.severity, issue.code, issue.message.slice(0, 300));
  }
  for (const element of result.elementsToAdd) {
    const spec = readDuctRunSpec(element);
    if (spec?.start.kind !== 'unit-port') continue;
    line('ROOT', spec.service, 'leadLegs', spec.leadLegs ?? null, 'legs', spec.legs.slice(0, 6), 'path', spec.path.slice(0, 7).map((p) => [Math.round(p.x), Math.round(p.y), Math.round(p.z)]));
  }
  fs.writeFileSync(`D:/claude-perf/audit-probes/frame-probe-${env.PROBE_TAG ?? 'new'}.txt`, out.join('\n'));
});

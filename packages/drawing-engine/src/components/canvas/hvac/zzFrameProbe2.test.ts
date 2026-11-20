// SCRATCH (never commit): the frame case through generateAutoDuctInShape, its chosen design's root runs piece by piece.
import fs from 'node:fs';

import { it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../data/ac-equipment-library';
import type { HvacElement, Point2D, Room, Wall } from '../../../types';

import { generateAutoDuctInShape } from './duct/ductAutoLayout';
import { ductWallInputs } from './duct/ductBuilding';

import { resolveDuctSettings } from './duct/ductSettings';
import { basisAirflowM3h, initialSizingBasis } from './duct/ductSystemSizing';
import { terminalEnvelope, typicalTerminalSpec, type DuctTerminalKind } from './duct/ductTerminals';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
function packaged(modelCode: string, centre: Point2D): HvacElement {
  const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === modelCode)!;
  const legacy = env.PROBE_LEGACY === '1';
  return {
    id: 'pk', type: 'packaged-ac', category: 'packaged-unit', position: { x: centre.x - definition.widthMm / 2, y: centre.y - definition.depthMm / 2 },
    rotation: 0, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation: legacy ? 4000 : 5219, mountType: 'floor',
    label: 'RTU-1', supplyZoneRatio: 0.5,
    properties: { ...definition.defaultProperties, packagedStand: 'roof', airflowLps: 900, ...(legacy ? {} : { packagedBaseTopMm: 4000, packagedSupport: 'plinths-frame' }) },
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

it('probe2', { timeout: 900_000 }, () => {
  const { scene } = JSON.parse(fs.readFileSync('D:/claude-perf/scenes/building-as-drawn.json', 'utf8')) as { scene: { walls: Wall[]; rooms: Room[]; ductSettings?: Record<string, unknown> } };
  const settings = resolveDuctSettings({ ...(scene.ductSettings ?? {}), transitionTaperDeg: 22, autoTimeBudgetMs: 300000, minMakeUpPieceMm: 300, soffitMm: 3800 });
  const unit = packaged('50TJM-24', { x: 8800, y: 2690 });
  const rows = [2390, 6606];
  const diffusers = [1590, 3290, 4990].flatMap((x) => rows.map((y) => ({ x, y }))).map((at, index) => terminal(`sd${index + 1}`, at, 'square-4way', 300));
  const returns = [14800, 16600].flatMap((x) => rows.map((y) => ({ x, y }))).map((at, index) => terminal(`rg${index + 1}`, at, 'return-egg-crate', 300));
  const working = [unit, ...diffusers, ...returns];
  const airflow = basisAirflowM3h(unit, { airflowM3h: null, fanSpeed: 'hi' }).airflowM3h ?? 0;
  const constantFriction = settings.autoSizingMethod === 'constant-friction';
  const auto = generateAutoDuctInShape(working, {
    unitId: 'pk', terminalIds: [...diffusers, ...returns].map((element) => element.id), fanSpeed: 'hi', layout: 'auto',
    services: { supply: true, return: true }, rebuildExisting: false, shape: 'rectangular',
    walls: ductWallInputs(scene.walls), rooms: scene.rooms.map((room) => ({ id: room.id, vertices: room.vertices, designCriteria: null })),
    ...(constantFriction ? { sizing: { supply: initialSizingBasis(settings, 'supply', airflow, 'hi'), return: initialSizingBasis(settings, 'return', airflow, 'hi') } } : {}),
  } as Parameters<typeof generateAutoDuctInShape>[1], settings);
  const out: string[] = [];
  const line = (...parts: unknown[]) => out.push(parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' '));
  line('SIZING', constantFriction, 'designs', auto.designs.length, 'selected', auto.selected, 'errors', auto.designs.map((design) => design.errors));
  const design = auto.designs[auto.selected];
  for (const service of design?.services ?? []) {
    for (const plan of service.plans) {
      if (plan.spec.start.kind !== 'unit-port') continue;
      line('ROOT', service.service, 'leadLegs', plan.spec.leadLegs ?? null);
      line('  LEGS', plan.spec.legs.slice(0, 8));
      line('  PATH', plan.spec.path.slice(0, 9).map((p) => [Math.round(p.x), Math.round(p.y), Math.round(p.z)]));
      for (const piece of plan.pieces.slice(0, 16)) line('  PIECE', piece.mark, piece.kind, 'leg', piece.legIndex, `${piece.widthMm}x${piece.heightMm}->${piece.endWidthMm}x${piece.endHeightMm}`, 'len', Math.round(piece.lengthMm), 'z', Math.round(piece.centreZ), Math.round(piece.endCentreZ));
      for (const issue of plan.issues.filter((candidate) => candidate.severity !== 'info')) line('  ISSUE', issue.severity, issue.code, 'leg', issue.legIndex ?? null, issue.message.slice(0, 200));
    }
  }
  fs.writeFileSync(`D:/claude-perf/audit-probes/frame-probe2-${env.PROBE_TAG ?? 'new'}.txt`, out.join('\n'));
});

// SCRATCH (never commit): the captured hall request's one unit through generateAutoDuctInShape (as designPass calls it),
// every design's errors, and the selected design's runs (service, marks, path) with its clashes.
import fs from 'node:fs';

import { it } from 'vitest';

import type { HvacElement } from '../../../types';

import { setActiveRoutingBuilding } from './buildingRoutingState';
import { generateAutoDuctInShape } from './duct/ductAutoLayout';
import { getDuctRunPlan } from './duct/ductFabricationPlanner';
import { resolveDuctSettings, setActiveDuctSettings } from './duct/ductSettings';
import { basisAirflowM3h, initialSizingBasis } from './duct/ductSystemSizing';
import { readDuctRunSpec } from './duct/ductTypes';
import { findDuctClashes } from './duct/ductVolumes';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

it('hall clash probe', { timeout: 900_000 }, () => {
  const request = JSON.parse(fs.readFileSync(env.PROBE_REQUEST ?? 'D:/claude-perf/audit-probes/frame-route-request.json', 'utf8'));
  const scene = request.scene as HvacElement[];
  const options = request.options.duct;
  const settings = resolveDuctSettings({ ...options.settings, ...(env.PROBE_CROSS === '0' ? { autoDuctCrossovers: false } : {}) });
  setActiveDuctSettings(settings);
  setActiveRoutingBuilding(request.options.building ?? null);
  const unit = scene.find((element) => element.type === 'packaged-ac' || element.type === 'ducted-ac')!;
  const terminals = scene.filter((element) => element.type === 'diffuser' || element.type === 'return-grille');
  const airflow = basisAirflowM3h(unit, { airflowM3h: null, fanSpeed: options.fanSpeed }).airflowM3h ?? 0;
  const constantFriction = settings.autoSizingMethod === 'constant-friction';
  const shape = env.PROBE_SHAPE ?? options.shape;
  const started = Date.now();
  const auto = generateAutoDuctInShape(scene, {
    unitId: unit.id, terminalIds: terminals.map((element) => element.id), fanSpeed: options.fanSpeed, layout: 'auto',
    services: { supply: true, return: true }, rebuildExisting: false, shape,
    walls: options.walls, rooms: options.rooms,
    ...(constantFriction ? { sizing: {
      supply: initialSizingBasis(settings, 'supply', airflow, options.fanSpeed),
      return: initialSizingBasis(settings, 'return', airflow, options.fanSpeed),
    } } : {}),
  }, settings);
  const out: string[] = [];
  const line = (...parts: unknown[]) => out.push(parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' '));
  line('SHAPE', shape, 'ms', Date.now() - started, 'designs', auto.designs.length, 'selected', auto.selected, 'errors', auto.designs.map((design) => design.errors), 'runs', auto.runs.length);
  for (const [index, design] of auto.designs.entries()) {
    line('DESIGN', index, 'errors', design.errors, 'layouts', design.services.map((service) => `${service.service}:${service.layout}`));
    for (const service of design.services) {
      for (const issue of service.issues.filter((candidate) => candidate.severity === 'error')) line('   ', service.service, issue.code, issue.message.slice(0, 160));
    }
  }
  const design = auto.designs[auto.selected] ?? auto.designs[0];
  const runs: HvacElement[] = [];
  for (const service of design?.services ?? []) {
    for (const plan of service.plans) {
      const marks = plan.pieces.map((piece) => `${piece.mark}:${piece.kind}`).join(' ');
      line('RUN', service.service, plan.elementId, plan.spec.start.kind, '->', plan.spec.end.kind, plan.spec.end.kind === 'terminal' ? plan.spec.end.terminalId : '');
      line('   PATH', plan.spec.path.map((point) => [Math.round(point.x), Math.round(point.y), Math.round(point.z)]));
      line('   LEGS', plan.spec.legs.map((leg) => (leg.diameterMm ? `d${leg.diameterMm}` : `${leg.widthMm}x${leg.heightMm}`)));
      line('   OVR', Object.entries(plan.spec.nodeOverrides).filter(([, value]) => (value as { crossing?: unknown }).crossing).map(([key, value]) => [key, (value as { crossing?: unknown }).crossing]));
      line('   PIECES', marks);
    }
    for (const run of service.runs) runs.push(run);
  }
  // The clashes of the design as applied, with the pieces' boxes.
  const all = [...scene, ...runs];
  const clashes = findDuctClashes(all, settings, []);
  for (const clash of clashes) line('CLASH', clash.kind, JSON.stringify(clash).slice(0, 600));
  for (const run of runs) {
    const spec = readDuctRunSpec(run);
    const plan = getDuctRunPlan(run, all, settings);
    if (!spec || !plan) continue;
    for (const piece of plan.pieces) {
      if (!['E-02', 'S-003', 'S-004', 'F-01', 'R-01'].includes(piece.mark)) continue;
      line('PIECE', run.id, piece.mark, piece.kind, 'leg', piece.legIndex, `${piece.widthMm}x${piece.heightMm}`, 'z', Math.round(piece.centreZ), Math.round(piece.endCentreZ));
    }
  }
  fs.writeFileSync(`D:/claude-perf/audit-probes/hall-clash-${env.PROBE_TAG ?? shape}.txt`, out.join('\n'));
});

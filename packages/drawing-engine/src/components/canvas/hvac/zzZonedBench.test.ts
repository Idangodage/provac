// SCRATCH (never commit): times the zoned designs on the user's room 3 (slab raised 300 mm, as its advice does) and on
// my screenshot rebuild (deep void), with every zone routed, the winding notes and the duct length. BENCH=a,b picks.
// Writes D:/claude-perf/audit-probes/zoned-bench/<case>-<TAG>.json.
import fs from 'node:fs';
import inspector from 'node:inspector';

import { it } from 'vitest';

import { raiseSoffitCommand } from '../../../building/buildingCommands';
import { useSmartDrawingStore } from '../../../store';
import type { HvacElement } from '../../../types';

import scene from './__fixtures__/users-rooftop-room.json';
import { discardAutoRoutePreview, runAutoRoute } from './autoRouteController';
import { withWorkLog, type WorkEvent } from './autoRouteWork';
import { useCondensatePreviewStore } from './condensate/condensatePreviewStore';
import { planAutoRouteDucts } from './duct/ductAutoRoute';
import { designCriteriaSettings, RECOMMENDED_DESIGN_CRITERIA } from './duct/ductDesignCriteria';
import { resolveDuctSettings } from './duct/ductSettings';
import { readDuctRunSpec } from './duct/ductTypes';
import { inspectZones, type ZoneEntry } from './duct/optimizer/zonedDesign';
import { ROOM, theRoom } from './duct/zzRoom3Probe.test';
import { inlineTaskRunner, withTaskRunner } from './parallel/taskRunner';

const OUT = 'D:/claude-perf/audit-probes/zoned-bench';
const TAG = process.env.TAG ?? 'now';
const WANT = (process.env.BENCH ?? 'a,b').split(',');

/** PROF=1: the run under the V8 profiler (in this process: a worker's own --cpu-prof is never written). */
async function profiled<T>(name: string, run: () => Promise<T>): Promise<T> {
  if (!process.env.PROF) return run();
  const session = new inspector.Session();
  session.connect();
  const post = (method: string, params: Record<string, unknown> = {}) => new Promise<unknown>((resolve, reject) => session.post(method, params, (error, result) => (error ? reject(error) : resolve(result))));
  await post('Profiler.enable');
  await post('Profiler.setSamplingInterval', { interval: 2000 });
  await post('Profiler.start');
  try {
    return await run();
  } finally {
    const { profile } = await post('Profiler.stop') as { profile: unknown };
    fs.mkdirSync(`${OUT}/../prof`, { recursive: true });
    fs.writeFileSync(`${OUT}/../prof/${name}-${TAG}.cpuprofile`, JSON.stringify(profile));
    session.disconnect();
  }
}

function lengthOf(runs: readonly HvacElement[]): number {
  let total = 0;
  for (const run of runs) {
    const path = readDuctRunSpec(run)?.path ?? [];
    for (let k = 1; k < path.length; k += 1) total += Math.hypot(path[k]!.x - path[k - 1]!.x, path[k]!.y - path[k - 1]!.y, (path[k]!.z ?? 0) - (path[k - 1]!.z ?? 0));
  }
  return Math.round(total / 100) / 10;
}

function summary(name: string, seconds: number, zones: ZoneEntry[], unit: { status: string; notes: string[]; runIds?: string[]; diagnostics?: Array<{ severity: string; code: string; message: string }> }, runs: HvacElement[]) {
  const winding = unit.notes.filter((note) => / times the /.test(note)).map((note) => note.replace(/\. Moving it.*$/, ''));
  const byLayout: Record<string, { zones: number; s: number; failed: number; failedS: number }> = {};
  for (const zone of zones) {
    const entry = (byLayout[zone.layout] ??= { zones: 0, s: 0, failed: 0, failedS: 0 });
    entry.zones += 1;
    entry.s += zone.ms / 1000;
    if (!zone.ok) { entry.failed += 1; entry.failedS += zone.ms / 1000; }
  }
  const out = {
    name, tag: TAG, seconds: Math.round(seconds * 10) / 10, status: unit.status, runs: runs.length, ductM: lengthOf(runs),
    errors: (unit.diagnostics ?? []).filter((issue) => issue.severity === 'error').map((issue) => issue.code),
    errorMessages: (unit.diagnostics ?? []).filter((issue) => issue.severity === 'error').map((issue) => `${issue.code}: ${issue.message}`.slice(0, 260)),
    winding, byLayout: Object.fromEntries(Object.entries(byLayout).map(([k, v]) => [k, { ...v, s: Math.round(v.s * 10) / 10, failedS: Math.round(v.failedS * 10) / 10 }])),
    zones: zones.map((zone) => `${zone.layout} n${zone.terminals} ${(zone.ms / 1000).toFixed(1)}s r${zone.rounds ?? '-'} ${zone.ok ? 'ok' : 'FAIL'} ${zone.labels.join(' ')}`),
  };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(`${OUT}/${name}-${TAG}.json`, JSON.stringify(out, null, 1));
  // Every run: its id, where it starts and ends, its path (to trace a terminal's duct back to the main).
  fs.writeFileSync(`${OUT}/${name}-${TAG}.runs.json`, JSON.stringify(runs.map((run) => {
    const spec = readDuctRunSpec(run)!;
    return { id: run.id, start: spec.start, end: spec.end, path: spec.path.map((p) => [Math.round(p.x), Math.round(p.y), Math.round(p.z ?? 0)]), leadLegs: spec.leadLegs ?? 0 };
  })));
}

it.skipIf(!WANT.includes('a'))('a: the user room 3, slab raised', { timeout: 1_800_000 }, async () => {
  discardAutoRoutePreview();
  useSmartDrawingStore.setState({ ...(scene as unknown as Record<string, unknown>), selectedIds: [] } as never);
  const state = useSmartDrawingStore.getState();
  const unit = state.hvacElements.find((element) => element.type === 'packaged-ac')!;
  const made = raiseSoffitCommand(2900, 3200, state.buildingParts, state.walls, state.rooms, state.hvacElements, unit.properties.packagedRoofPartId as string)!;
  state.commitBuildingCommand('Raise the slab', made.command);
  const zones: ZoneEntry[] = [];
  inspectZones((entry) => zones.push(entry));
  const started = Date.now();
  const heard: Array<{ at: number; events: WorkEvent[] }> = [];
  try {
    const result = await profiled('a-room3', () => withWorkLog((events) => heard.push({ at: Date.now() - started, events }), () => withTaskRunner(inlineTaskRunner, async () => {
      runAutoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: false }, scope: 'drawing', profile: undefined,
        duct: { shape: 'optimal', fanSpeed: 'hi', rebuildExisting: false } });
      for (;;) {
        const preview = useCondensatePreviewStore.getState();
        if (preview.unified) return preview.unified;
        if (preview.message) throw new Error(preview.message);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    })));
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(`${OUT}/a-room3-${TAG}.work.json`, JSON.stringify(heard));
    summary('a-room3', (Date.now() - started) / 1000, zones, result.ducts!.units[0]!, result.ducts!.elementsToAdd);
  } finally {
    inspectZones(null);
  }
});

it.skipIf(!WANT.includes('b'))('b: my rebuild, deep void', { timeout: 1_800_000 }, () => {
  const settings = resolveDuctSettings({ soffitMm: 3800, ...designCriteriaSettings(RECOMMENDED_DESIGN_CRITERIA) });
  const zones: ZoneEntry[] = [];
  inspectZones((entry) => zones.push(entry));
  const started = Date.now();
  try {
    const result = planAutoRouteDucts(theRoom(), { supply: true, return: false }, {
      settings, shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false, scope: 'drawing', walls: [], rooms: [{ ...ROOM, designCriteria: null }],
    } as Parameters<typeof planAutoRouteDucts>[2]);
    summary('b-rebuild', (Date.now() - started) / 1000, zones, result.units[0]!, result.elementsToAdd);
  } finally {
    inspectZones(null);
  }
});

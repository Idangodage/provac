// SCRATCH (never commit): records Auto route runs as the progress bar hears them (every work message, stamped), in
// the replay fixture's format, and replays each through the bar: its worst and mean distance from the true share of
// time (points). CASES=ducted-1x5,room3,open-space,tjm,room2,hall; TAG names the output.
// Writes D:/claude-perf/audit-probes/progress/<case>-<TAG>.json (the run) and a summary line per case.
import fs from 'node:fs';

import { it } from 'vitest';

import { raiseSoffitCommand, soffitWithSeatedTerminals } from '../../../building/buildingCommands';
import { resolveBuilding } from '../../../building/buildingModel';
import { unitFits } from '../../../building/unitFit';
import { useSmartDrawingStore } from '../../../store';

import scene3 from './__fixtures__/users-rooftop-room.json';
import { selectCorpusCases } from './__fixtures__/autoRouteCorpus';
import { discardAutoRoutePreview, runAutoRoute } from './autoRouteController';
import { createAutoRouteProgress } from './autoRouteProgress';
import { withWorkLog, type WorkEvent } from './autoRouteWork';
import { useCondensatePreviewStore } from './condensate/condensatePreviewStore';
import { inspectZones } from './duct/optimizer/zonedDesign';
import { inlineTaskRunner, withTaskRunner } from './parallel/taskRunner';
import type { AutoRouteServices, RunWorkStep } from './unifiedAutoRoute';

const OUT = 'D:/claude-perf/audit-probes/progress';
const TAG = process.env.TAG ?? 'now';
// SHAPE: the toolbar's duct shape for the runs (default optimal, as the fixture's runs were recorded).
const SHAPE = (process.env.SHAPE ?? 'optimal') as 'optimal';
const WANT = (process.env.CASES ?? 'ducted-1x5,room3,open-space,tjm,room2,hall').split(',');
const DUCTS: AutoRouteServices = { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: true };
const SUPPLY: AutoRouteServices = { ...DUCTS, returnDuct: false };

interface Recorded { name: string; seconds: number; late: boolean; endMs: number; messages: Array<{ at: number; events: WorkEvent[] }> }

/** The bar on a recorded run, as autoRouteProgress.replay.test.ts measures it. */
function replay(run: Recorded) {
  const outline: RunWorkStep[] = [];
  for (const message of run.messages) {
    const begun = message.events.findIndex((event) => event.e === 'begin');
    for (const event of begun >= 0 ? message.events.slice(0, begun) : message.events) {
      if (event.e === 'piece' && !event.parent) outline.push({ id: event.id as RunWorkStep['id'], kind: event.kind, f: event.f ?? {}, ...(event.maybe ? { maybe: true as const } : {}) });
    }
    if (begun >= 0) break;
  }
  let clock = 0;
  const estimator = createAutoRouteProgress({ outline, now: () => clock });
  let next = 0;
  let worst = 0;
  let sum = 0;
  let samples = 0;
  const trace: string[] = [];
  for (let t = 0; t <= run.endMs; t += 50) {
    while (next < run.messages.length && run.messages[next]!.at <= t) {
      clock = run.messages[next]!.at;
      estimator.hearWork(run.messages[next]!.events);
      next += 1;
    }
    clock = t;
    const { fraction } = estimator.at(t);
    const error = Math.abs(fraction - t / run.endMs);
    worst = Math.max(worst, error);
    sum += error;
    samples += 1;
    if (t % 1000 === 0) trace.push(`${(t / 1000).toFixed(0)}s ${(fraction * 100).toFixed(0)}% (true ${((100 * t) / run.endMs).toFixed(0)}%)`);
  }
  return { worst: Math.round(worst * 1000) / 10, mean: Math.round((sum / samples) * 1000) / 10, trace };
}

async function record(name: string, setUp: () => void, services: AutoRouteServices): Promise<void> {
  discardAutoRoutePreview();
  setUp();
  const messages: Recorded['messages'] = [];
  // Every zone routed (the router's; direct stubs say nothing), stamped from the start.
  const begun = Date.now();
  const zones: string[] = [];
  inspectZones((entry) => zones.push(`${((Date.now() - begun) / 1000).toFixed(2)}s ${entry.layout} ${entry.shape} n${entry.terminals} ${entry.labels.join(' ')} ${entry.ms}ms ${entry.ok ? 'ok' : 'NONE'} r${entry.rounds ?? '-'} ${entry.solved}`));
  let origin = 0;
  const result = await withWorkLog((events) => {
    // (The log's own clock starts with the run: every event carries its time from there.)
    if (!origin) origin = 1;
    messages.push({ at: Math.max(0, ...events.map((event) => event.at)), events });
  }, () => withTaskRunner(inlineTaskRunner, async () => {
    runAutoRoute({ services, scope: 'drawing', profile: undefined, duct: { shape: SHAPE, fanSpeed: 'hi', rebuildExisting: false } });
    for (;;) {
      const preview = useCondensatePreviewStore.getState();
      if (preview.unified) return preview.unified;
      if (preview.message) throw new Error(preview.message);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }));
  inspectZones(null);
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(`${OUT}/${name}-${TAG}.zones.txt`, zones.join(String.fromCharCode(10)));
  const endMs = Math.max(...messages.map((message) => message.at));
  const run: Recorded = { name: `${name}.${TAG}`, seconds: Math.round(endMs / 100) / 10, late: false, endMs, messages };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(`${OUT}/${name}-${TAG}.json`, JSON.stringify(run));
  const units = result.ducts?.units.map((unit) => `${unit.tag ?? unit.unitLabel}:${unit.status}`).join(' ');
  const measured = replay(run);
  fs.appendFileSync(`${OUT}/summary-${TAG}.txt`, `${name.padEnd(12)} ${String(run.seconds).padStart(6)} s  worst ${String(measured.worst).padStart(5)}  mean ${String(measured.mean).padStart(5)}  ${units}\n`);
  fs.writeFileSync(`${OUT}/${name}-${TAG}.trace.txt`, measured.trace.join('\n'));
}

const loadScene = (file: string) => () => {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { scene?: Record<string, unknown> } & Record<string, unknown>;
  useSmartDrawingStore.setState({ ...(raw.scene ?? raw), selectedIds: [] } as never);
};

it.skipIf(!WANT.includes('ducted-1x5'))('ducted-1x5', { timeout: 1_800_000 }, async () => {
  const entry = selectCorpusCases('ducted-1x5')[0]!;
  await record('ducted-1x5', () => entry.draw(), entry.services);
});

it.skipIf(!WANT.includes('room3'))('room3 (slab raised)', { timeout: 1_800_000 }, async () => {
  await record('room3', () => {
    useSmartDrawingStore.setState({ ...(scene3 as unknown as Record<string, unknown>), selectedIds: [] } as never);
    const state = useSmartDrawingStore.getState();
    const unit = state.hvacElements.find((element) => element.type === 'packaged-ac')!;
    const made = raiseSoffitCommand(2900, 3200, state.buildingParts, state.walls, state.rooms, state.hvacElements, unit.properties.packagedRoofPartId as string)!;
    state.commitBuildingCommand('Raise the slab', made.command);
  }, SUPPLY);
});

it.skipIf(!WANT.includes('room3app'))('room3 as the app runs it (raised for its seated diffusers, then seated)', { timeout: 1_800_000 }, async () => {
  await record('room3app', () => {
    useSmartDrawingStore.setState({ ...(scene3 as unknown as Record<string, unknown>), selectedIds: [] } as never);
    const state = useSmartDrawingStore.getState();
    const unit = state.hvacElements.find((element) => element.type === 'packaged-ac')!;
    const roofId = unit.properties.packagedRoofPartId as string;
    const terminals = state.hvacElements.filter((element) => element.type === 'diffuser');
    const raise = soffitWithSeatedTerminals(2900, 3200, state.buildingParts, state.walls, state.rooms, terminals, roofId);
    state.commitBuildingCommand('Raise the slab', raiseSoffitCommand(2900, raise.soffitMm, state.buildingParts, state.walls, state.rooms, state.hvacElements, roofId)!.command);
    const after = useSmartDrawingStore.getState();
    const off = unitFits(after.hvacElements, resolveBuilding(after.buildingParts, after.walls, after.rooms)).filter((fit) => fit.status === 'off');
    after.commitHvacElementCommand('Seat units in the ceiling', { updates: off.map((fit) => ({ id: fit.unitId, updates: { elevation: fit.seatElevationMm! } })) });
  }, SUPPLY);
});

it.skipIf(!WANT.includes('open-space'))('open space 60', { timeout: 1_800_000 }, async () => {
  await record('open-space', loadScene('D:/claude-perf/scenes/open-space-1118.json'), SUPPLY);
});

it.skipIf(!WANT.includes('tjm'))('tjm room', { timeout: 1_800_000 }, async () => {
  await record('tjm', loadScene('D:/claude-perf/scenes/tjm-room-1118.json'), SUPPLY);
});

it.skipIf(!WANT.includes('room2'))('room2', { timeout: 1_800_000 }, async () => {
  await record('room2', loadScene('D:/claude-perf/scenes/room2-1118.json'), DUCTS);
});

it.skipIf(!WANT.includes('hall'))('rtu50 hall', { timeout: 1_800_000 }, async () => {
  await record('hall', loadScene('D:/claude-perf/scenes/rtu50-1118.json'), DUCTS);
});

// REPLAY=<file>[,<file>]: replays recorded runs ([{at, events}] or the fixture's shape) through the bar as it is now.
it.skipIf(!process.env.REPLAY)('replay', () => {
  for (const file of process.env.REPLAY!.split(',')) {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Recorded | Array<{ at: number; events: WorkEvent[] }>;
    const messages = Array.isArray(raw) ? raw : raw.messages;
    const endMs = Math.max(...messages.map((message) => Math.max(message.at, ...message.events.map((event) => event.at))));
    const run: Recorded = { name: file, seconds: endMs / 1000, late: false, endMs, messages };
    const measured = replay(run);
    fs.mkdirSync(OUT, { recursive: true });
    const line = `${file.split('/').pop()!.padEnd(28)} ${(endMs / 1000).toFixed(1).padStart(6)} s  worst ${String(measured.worst).padStart(5)}  mean ${String(measured.mean).padStart(5)}`;
    fs.appendFileSync(`${OUT}/replay-${TAG}.txt`, `${line}${String.fromCharCode(10)}`);
    fs.writeFileSync(`${OUT}/${file.split('/').pop()}-${TAG}.trace.txt`, measured.trace.join(String.fromCharCode(10)));
  }
});

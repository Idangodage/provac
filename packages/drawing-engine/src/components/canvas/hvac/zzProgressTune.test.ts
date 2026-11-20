// SCRATCH (never commit): tunes the progress model's zoned duct units on recorded runs (zzProgressRecord, TAG=r1):
// each combination of the zoned unit's time (base, per terminal), its tick curve and how far its ticks are trusted,
// replayed through the bar on every recording; the worst and mean distance from the truth (points), averaged.
import fs from 'node:fs';

import { it } from 'vitest';

import { createAutoRouteProgress } from './autoRouteProgress';
import type { WorkEvent } from './autoRouteWork';
import { WORK_MODEL } from './autoRouteWorkModel';
import type { RunWorkStep } from './unifiedAutoRoute';

const DIR = 'D:/claude-perf/audit-probes/progress';
const TAG = process.env.TAG ?? 'r1';
const NAMES = ['room3', 'open-space', 'tjm', 'room2', 'hall', 'ducted-1x5'];

interface Recorded { name: string; endMs: number; messages: Array<{ at: number; events: WorkEvent[] }> }

function replay(run: Recorded): { worst: number; mean: number } {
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
  for (let t = 0; t <= run.endMs; t += 100) {
    while (next < run.messages.length && run.messages[next]!.at <= t) {
      clock = run.messages[next]!.at;
      estimator.hearWork(run.messages[next]!.events);
      next += 1;
    }
    clock = t;
    const error = Math.abs(estimator.at(t).fraction - t / run.endMs);
    worst = Math.max(worst, error);
    sum += error;
    samples += 1;
  }
  return { worst: worst * 100, mean: (sum / samples) * 100 };
}

const FITTED: Array<[number, number]> = [[0, 0], [0.05, 0.037], [0.15, 0.112], [0.25, 0.197], [0.35, 0.304], [0.45, 0.409], [0.55, 0.655], [0.65, 0.765], [0.75, 0.862], [0.8, 0.9], [0.85, 0.962], [0.9, 0.981], [0.95, 1], [1, 1]];
const IDENTITY: Array<[number, number]> = [[0, 0], [1, 1]];

it('tune', { timeout: 3_600_000 }, () => {
  const runs = NAMES.map((name) => JSON.parse(fs.readFileSync(`${DIR}/${name}-${TAG}.json`, 'utf8')) as Recorded);
  // ORACLE=1: every duct unit's true time given to the bar beforehand (its own floor on these runs).
  if (process.env.ORACLE) {
    for (const run of runs) {
      const events = run.messages.flatMap((message) => message.events);
      const begun = new Map<string, number>();
      const took = new Map<string, number>();
      for (const event of events) {
        if (event.e === 'begin') begun.set(event.id, event.at);
        if (event.e === 'end' && begun.has(event.id)) took.set(event.id, event.at - begun.get(event.id)!);
      }
      for (const event of events) {
        if (event.e === 'piece' && event.kind === 'duct-unit' && took.has(event.id)) event.f = { ...(event.f ?? {}), knownMs: took.get(event.id)! };
      }
    }
  }
  // SIM=1: each zoned unit's ticks as the engine would say them if each service's share followed its time (the fitted
  // curve applied per service, before the parts are joined): then read on a straight curve.
  if (process.env.SIM) {
    const fitted = JSON.parse(process.env.SIM_CURVE ?? JSON.stringify(FITTED)) as Array<[number, number]>;
    const curveAt = (said: number) => {
      for (let index = 1; index < fitted.length; index += 1) {
        const [x1, y1] = fitted[index]!;
        if (said > x1) continue;
        const [x0, y0] = fitted[index - 1]!;
        return x1 > x0 ? y0 + ((said - x0) * (y1 - y0)) / (x1 - x0) : y1;
      }
      return 1;
    };
    const g = (f: number) => curveAt(0.95 * f);
    for (const run of runs) {
      const events = run.messages.flatMap((message) => message.events);
      const zonedPieces = new Map<string, { parts: Array<[number, number]> }>();
      for (const event of events) {
        if (event.e !== 'piece' || event.kind !== 'duct-unit') continue;
        const supply = event.f?.supply ?? 0;
        const ret = event.f?.return ?? 0;
        if (supply <= 16 && ret <= 16) continue;
        const total = supply + ret;
        const supplyPart = 0.95 * supply / total;
        const parts: Array<[number, number]> = [];
        if (supply) parts.push([0, supplyPart]);
        if (ret) parts.push([supplyPart, 0.95 * ret / total]);
        zonedPieces.set(event.id, { parts });
      }
      for (const event of events) {
        if (event.e !== 'tick') continue;
        const piece = zonedPieces.get(event.id);
        if (!piece || event.done >= 0.95) continue;
        const [offset, part] = piece.parts.find(([o, p]) => event.done >= o - 1e-9 && event.done <= o + p + 1e-9) ?? piece.parts[piece.parts.length - 1]!;
        const f = Math.min(1, Math.max(0, (event.done - offset) / part));
        (event as { done: number }).done = offset + part * g(f);
      }
    }
  }
  const results: Array<{ key: string; worst: number; mean: number; per: string }> = [];
  const extra = process.env.CURVE ? JSON.parse(process.env.CURVE) as Array<[number, number]> : null;
  const curves: Record<string, Array<[number, number]>> = { identity: IDENTITY, fitted: FITTED, ...(extra ? { refit: extra } : {}) };
  for (const [curveName, curve] of Object.entries(curves)) {
    for (const base of [0, 2000, 5000, 8000]) {
      for (const per of [150, 250, 325, 450, 600]) {
        for (const trust of [1, 2, 4, 8]) {
          WORK_MODEL.tickCurves['duct-unit-zoned'] = curve;
          WORK_MODEL.ductUnitZoned.base = base;
          WORK_MODEL.ductUnitZoned.perTerminal = per;
          WORK_MODEL.trust['duct-unit-zoned'] = trust;
          const each = runs.map(replay);
          const big = each.slice(0, 5);
          results.push({
            key: `${curveName} base ${base} per ${per} trust ${trust}`,
            worst: big.reduce((sum, entry) => sum + entry.worst, 0) / big.length,
            mean: big.reduce((sum, entry) => sum + entry.mean, 0) / big.length,
            per: each.map((entry, index) => `${NAMES[index]} ${entry.worst.toFixed(1)}/${entry.mean.toFixed(1)}`).join(', '),
          });
        }
      }
    }
  }
  results.sort((a, b) => (a.worst + 2 * a.mean) - (b.worst + 2 * b.mean));
  fs.writeFileSync(`${DIR}/tune-${TAG}${process.env.ORACLE ? '-oracle' : ''}${process.env.SIM ? '-sim' : ''}.txt`, results.slice(0, 25).map((entry) => `${entry.key.padEnd(40)} worst ${entry.worst.toFixed(1).padStart(5)} mean ${entry.mean.toFixed(1).padStart(5)} | ${entry.per}`).join(String.fromCharCode(10)));
});

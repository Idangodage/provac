// SCRATCH (never commit): tunes the progress model's zoned duct units on recorded runs of both shapes
// (zzProgressRecord, TAG=<tag>-rectangular and <tag>-optimal): each combination of the zoned unit's time (base, per
// terminal), its rectangular factor, its tick curve and how far its ticks are trusted, replayed through the bar on every
// recording; the worst and mean distance from the truth (points), averaged over the big rooms of both shapes.
// TAG (default t3); CURVE: a curve to try beside the current one (JSON).
import fs from 'node:fs';

import { it } from 'vitest';

import { createAutoRouteProgress } from './autoRouteProgress';
import type { WorkEvent } from './autoRouteWork';
import { WORK_MODEL } from './autoRouteWorkModel';
import type { RunWorkStep } from './unifiedAutoRoute';

const DIR = 'D:/claude-perf/audit-probes/progress';
const TAG = process.env.TAG ?? 't3';
const ROOMS = ['room3app', 'open-space', 'tjm', 'room2', 'hall'];
const SHAPES = ['rectangular', 'optimal'];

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

it('tune both shapes', { timeout: 3_600_000 }, () => {
  const runs = SHAPES.flatMap((shape) => ROOMS.map((room) => ({ key: `${room}.${shape.slice(0, 4)}`,
    run: JSON.parse(fs.readFileSync(`${DIR}/${room}-${TAG}-${shape}.json`, 'utf8')) as Recorded })));
  const zoned = WORK_MODEL.ductUnitZoned as { base: number; perTerminal: number; shape?: Record<number, number> };
  const current = WORK_MODEL.tickCurves['duct-unit-zoned']!;
  const curves: Record<string, Array<[number, number]>> = { current, identity: [[0, 0], [1, 1]],
    ...(process.env.CURVE ? { refit: JSON.parse(process.env.CURVE) as Array<[number, number]> } : {}) };
  const results: Array<{ key: string; worst: number; mean: number; per: string }> = [];
  for (const [curveName, curve] of Object.entries(curves)) {
    for (const base of [0, 2000, 5000, 8000]) {
      for (const per of [150, 250, 350, 450]) {
        for (const rect of [1, 1.3, 1.6, 2]) {
          for (const trust of [2, 4, 8]) {
            WORK_MODEL.tickCurves['duct-unit-zoned'] = curve;
            zoned.base = base;
            zoned.perTerminal = per;
            zoned.shape = { 1: rect, 2: 1, 3: 1, 4: 1 };
            WORK_MODEL.trust['duct-unit-zoned'] = trust;
            const each = runs.map(({ run }) => replay(run));
            results.push({
              key: `${curveName} base ${base} per ${per} rect ${rect} trust ${trust}`,
              worst: each.reduce((sum, entry) => sum + entry.worst, 0) / each.length,
              mean: each.reduce((sum, entry) => sum + entry.mean, 0) / each.length,
              per: each.map((entry, index) => `${runs[index]!.key} ${entry.worst.toFixed(0)}/${entry.mean.toFixed(0)}`).join(' '),
            });
          }
        }
      }
    }
  }
  results.sort((a, b) => (a.worst + 2 * a.mean) - (b.worst + 2 * b.mean));
  fs.writeFileSync(`${DIR}/tune2-${TAG}.txt`, results.slice(0, 30).map((entry) => `${entry.key.padEnd(48)} worst ${entry.worst.toFixed(1).padStart(5)} mean ${entry.mean.toFixed(1).padStart(5)} | ${entry.per}`).join(String.fromCharCode(10)));
});

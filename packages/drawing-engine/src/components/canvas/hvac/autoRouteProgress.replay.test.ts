import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { createAutoRouteProgress } from './autoRouteProgress';
import type { WorkEvent } from './autoRouteWork';
import type { RunWorkStep } from './unifiedAutoRoute';

/**
 * Real Auto route runs, as the progress bar heard them (recorded in Chrome on the benchmark laptop:
 * docs/hvac-auto-route-progress.md), replayed through the bar: at each moment its position against the share of the
 * run's time really gone. The limits are what it does now, a little over: a change that makes it worse fails here.
 */
interface RecordedRun {
  name: string;
  seconds: number;
  late: boolean;
  endMs: number;
  messages: Array<{ at: number; events: WorkEvent[] }>;
}

const RUNS = (JSON.parse(readFileSync(fileURLToPath(new URL('./__fixtures__/auto-route-progress-runs.json', import.meta.url)), 'utf8')) as { runs: RecordedRun[] }).runs;

/** Worst and mean distance from the truth (points), now: the bar may not do worse than these. */
const LIMITS: Record<string, { worst: number; mean: number }> = {
  // The user's building, put right: rectangular ducts (the app's default), then optimal.
  'building-put-right.rectangular': { worst: 10, mean: 3 },
  'building-put-right.base': { worst: 12, mean: 4.5 },
  'mixed-2x3-c4.base': { worst: 15, mean: 6.5 },
  // The drainage-first comparison decided once the drains are routed (it ran).
  'cassettes-6.base': { worst: 35, mean: 17.5 },
  // One ducted unit, the whole run.
  'ducted-1x5.base': { worst: 23, mean: 13 },
  // Ducts, then a refrigerant search that fails at once: nothing foretells it.
  'real-user-repro.base': { worst: 52, mean: 28 },
  // Zoned units, rectangular throughout as the app runs them (19 November): the user's rooftop unit and 36 diffusers,
  // raised by its card's button and its diffusers seated, and Open Space 1 (60 diffusers). Each was 44 and 43 points
  // off at its worst (23 and 17 on average) before its zones told their work in parts and its rectangular design's two
  // passes were weighed as they take.
  'users-rooftop-room.rectangular': { worst: 24, mean: 14 },
  'open-space-1.rectangular': { worst: 22, mean: 12.5 },
};

function replay(run: RecordedRun) {
  // The page works out the run's steps before the worker's first word: the worker's first top-level pieces.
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
  let last = 0;
  let backwards = 0;
  for (let t = 0; t <= run.endMs; t += 50) {
    while (next < run.messages.length && run.messages[next]!.at <= t) {
      clock = run.messages[next]!.at;
      estimator.hearWork(run.messages[next]!.events);
      next += 1;
    }
    clock = t;
    const { fraction } = estimator.at(t);
    if (fraction < last - 1e-12) backwards += 1;
    last = fraction;
    const error = Math.abs(fraction - t / run.endMs);
    worst = Math.max(worst, error);
    sum += error;
    samples += 1;
  }
  const before = last;
  estimator.finish(run.endMs);
  return { worst: worst * 100, mean: (sum / samples) * 100, backwards, before, after: estimator.at(run.endMs + 10).fraction };
}

describe('The Auto route progress bar on recorded runs', () => {
  it('has the runs it is held to', () => {
    expect(RUNS.map((run) => run.name).sort()).toEqual(Object.keys(LIMITS).sort());
  });

  for (const run of RUNS) {
    it(`${run.name} (${run.seconds} s): within its limits, never back, full only when the answer is there`, () => {
      const result = replay(run);
      expect(result.worst).toBeLessThanOrEqual(LIMITS[run.name]!.worst);
      expect(result.mean).toBeLessThanOrEqual(LIMITS[run.name]!.mean);
      expect(result.backwards).toBe(0);
      expect(result.before).toBeLessThan(1);
      expect(result.after).toBe(1);
    });
  }
});

// Scratch (never committed): where the drains' and the pipes' time goes inside Auto route on a corpus building.
import { writeFileSync } from 'node:fs';

import { it, vi } from 'vitest';

import { runCorpusCase, selectCorpusCases } from './__fixtures__/autoRouteCorpus';

const OUT = 'D:/claude-perf/drain-profile.txt';
const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

const clock = vi.hoisted(() => {
  const totals = new Map<string, { ms: number; calls: number }>();
  const log: string[] = [];
  const timed = <A extends unknown[], R>(name: string, fn: (...args: A) => R) => (...args: A): R => {
    const started = performance.now();
    const add = () => {
      const entry = totals.get(name) ?? { ms: 0, calls: 0 };
      entry.ms += performance.now() - started; entry.calls += 1;
      totals.set(name, entry);
    };
    const out = fn(...args);
    if (out instanceof Promise) return out.finally(add) as R;
    add();
    return out;
  };
  return { totals, log, timed };
});

vi.mock('./condensate/condensateRouter', async (importOriginal) => {
  const original = await importOriginal<typeof import('./condensate/condensateRouter')>();
  return { ...original, routeCondensateBranch: clock.timed('drain router (routeCondensateBranch)', original.routeCondensateBranch) };
});
vi.mock('./condensate/condensateProfileSolver', async (importOriginal) => {
  const original = await importOriginal<typeof import('./condensate/condensateProfileSolver')>();
  return { ...original, solveProfile: clock.timed('drain profile (solveProfile)', original.solveProfile), maxFeasibleSlope: clock.timed('drain maxFeasibleSlope', original.maxFeasibleSlope) };
});
vi.mock('./condensate/condensateEnvironment', async (importOriginal) => {
  const original = await importOriginal<typeof import('./condensate/condensateEnvironment')>();
  return { ...original, buildCondensateEnvironment: clock.timed('drain environment (buildCondensateEnvironment)', original.buildCondensateEnvironment) };
});
vi.mock('./condensate/condensateNetworkPlanner', async (importOriginal) => {
  const original = await importOriginal<typeof import('./condensate/condensateNetworkPlanner')>();
  return { ...original, planCondensateNetwork: clock.timed('drain plan (planCondensateNetwork)', original.planCondensateNetwork) };
});
vi.mock('./condensate/condensateGenerator', async (importOriginal) => {
  const original = await importOriginal<typeof import('./condensate/condensateGenerator')>();
  return { ...original, generateCondensateNetwork: clock.timed('drains (generateCondensateNetwork)', original.generateCondensateNetwork) };
});
vi.mock('./autoRouteNetwork', async (importOriginal) => {
  const original = await importOriginal<typeof import('./autoRouteNetwork')>();
  return { ...original, planAutoRouteNetwork: clock.timed('pipes (planAutoRouteNetwork)', original.planAutoRouteNetwork) };
});

it.runIf(env.PROBE_DRAIN_PROFILE)('profile', async () => {
  const [entry] = selectCorpusCases(env.PROBE_CASE ?? 'building-put-right');
  const result = await runCorpusCase(entry!);
  writeFileSync(OUT, [
    `CASE ${entry!.name} total ${Math.round((result.timings?.totalMs ?? 0) / 1000)} s`,
    ...(result.timings?.steps ?? []).map((step) => `STEP ${step.step} ${Math.round(step.ms / 100) / 10} s`),
    ...[...clock.totals].sort((a, b) => b[1].ms - a[1].ms).map(([name, entry]) => `FN ${name}: ${Math.round(entry.ms / 100) / 10} s in ${entry.calls} calls`),
  ].join('\n'));
}, 1_800_000);

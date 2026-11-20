// Scratch (never committed): where Auto route's time goes on a corpus building (real clock, not the golden's frozen one).
import { writeFileSync } from 'node:fs';

import { it } from 'vitest';

import { runCorpusCase, selectCorpusCases } from './__fixtures__/autoRouteCorpus';

const OUT = 'D:/claude-perf/time-probe.txt';
const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

it.runIf(env.PROBE_TIME)('time', async () => {
  const [entry] = selectCorpusCases(env.PROBE_CASE ?? 'building-put-right');
  // (PROBE_PROFILE: a CPU profile of the run, from inside the test process.)
  const { Session } = await import('node:inspector/promises');
  const session = env.PROBE_PROFILE ? new Session() : null;
  if (session) {
    session.connect();
    await session.post('Profiler.enable');
    await session.post('Profiler.setSamplingInterval', { interval: 2000 });
    await session.post('Profiler.start');
  }
  const started = Date.now();
  const result = await runCorpusCase(entry!);
  const wall = Date.now() - started;
  if (session) {
    const { profile } = await session.post('Profiler.stop');
    writeFileSync(env.PROBE_PROFILE!, JSON.stringify(profile));
    session.disconnect();
  }
  writeFileSync(OUT, [
    `CASE ${entry!.name} wall ${Math.round(wall / 1000)} s; reported ${Math.round((result.timings?.totalMs ?? 0) / 1000)} s`,
    `STRATEGY ${result.coordination?.strategy} candidates ${result.coordination?.candidatesEvaluated}`,
    ...(result.timings?.steps ?? []).map((step) => `STEP ${step.step} ${Math.round(step.ms / 100) / 10} s`),
    `HOPS ${result.condensate?.hopProposals.length ?? 0} below ${Math.round((result.refrigerantBelowCeilingMm ?? 0) / 100) / 10} m`,
  ].join('\n'));
}, 1_800_000);

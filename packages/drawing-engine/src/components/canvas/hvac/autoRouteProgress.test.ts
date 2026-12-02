import { describe, expect, it } from 'vitest';

import { createAutoRouteProgress, formatAutoRouteTimeLeft } from './autoRouteProgress';
import { WORK_CUT_MARK, type WorkEvent } from './autoRouteWork';
import { expectedOwnMs, modelKindOf, tickTime, WORK_MODEL, ZONED_ABOVE_TERMINALS, type ModelContext } from './autoRouteWorkModel';
import { GROUPED_MAX_TERMINALS } from './duct/optimizer/steinerArborescence';
import type { RunWorkStep } from './unifiedAutoRoute';

/** A work event as a script says it: its time is the moment it is said, unless given. */
type Said = { [K in WorkEvent['e']]: Omit<Extract<WorkEvent, { e: K }>, 'at'> & { at?: number } }[WorkEvent['e']];

/**
 * A run told by script: events said at given times (ms after the click), heard in time order as the bar is read, on
 * a clock the test moves. The worker's clock starts with its run, 200 ms after the click here.
 */
function scripted(outline: RunWorkStep[] = [], pace: { speed?: number; speedWeightMs?: number } = {}) {
  let time = 0;
  // (The page works out the run's steps before the worker's first word, as the app does.)
  const estimator = createAutoRouteProgress({ now: () => time, outline, ...pace });
  const schedule: Array<{ at: number; events: Said[] }> = [];
  const deliver = (until: number) => {
    schedule.sort((a, b) => a.at - b.at);
    while (schedule.length && schedule[0]!.at <= until) {
      const { at, events } = schedule.shift()!;
      time = at;
      estimator.hearWork(events.map((event) => ({ ...event, at: (event.at ?? at) - 200 })) as WorkEvent[]);
    }
  };
  const say = (at: number, events: Said[]) => { schedule.push({ at, events }); };
  const read = (t: number) => {
    deliver(t);
    time = t;
    return estimator.at(t);
  };
  const sample = (from: number, to: number, step = 100) => {
    const out: Array<{ t: number; fraction: number; left: number | null }> = [];
    for (let t = from; t <= to; t += step) {
      const reading = read(t);
      out.push({ t, fraction: reading.fraction, left: reading.timeLeftMs });
    }
    return out;
  };
  return { estimator, say, sample, read };
}

/** Two duct units of 3 + 3 terminals, the audit, the hand-over: as planned, each piece as long as the model expects. */
function ductRunAsExpected(slowdown = 1, pace: { speed?: number; speedWeightMs?: number } = {}) {
  const run = scripted([
    { id: 'ducts', kind: 'ducts', f: { ducted: 2, supply: 6, return: 6, shape: 2 } },
    { id: 'audit', kind: 'audit', f: { elements: 20 } },
    { id: 'finish', kind: 'finish', f: { elements: 20 } },
  ], pace);
  const unitMs = (index: number) => {
    const service = WORK_MODEL.ductUnit.base + WORK_MODEL.ductUnit.perTerminal * 3 ** WORK_MODEL.ductUnit.power;
    return 2 * service * (WORK_MODEL.ductUnit.shape[2] ?? 1) * (1 + WORK_MODEL.ductUnit.laterUnit * index) * slowdown;
  };
  run.say(200, [
    { e: 'piece', id: 'ducts', kind: 'ducts', f: { ducted: 2, supply: 6, return: 6, shape: 2 } },
    { e: 'piece', id: 'audit', kind: 'audit', f: { elements: 20 } },
    { e: 'piece', id: 'finish', kind: 'finish', f: { elements: 20 } },
    { e: 'begin', id: 'ducts' },
    { e: 'piece', id: 'ducts/as-placed', kind: 'duct-pass', parent: 'ducts' },
    { e: 'begin', id: 'ducts/as-placed' },
    { e: 'piece', id: 'ducts/as-placed/u:a', kind: 'duct-unit', parent: 'ducts/as-placed', f: { supply: 3, return: 3, shape: 2, index: 0 } },
    { e: 'piece', id: 'ducts/as-placed/u:b', kind: 'duct-unit', parent: 'ducts/as-placed', f: { supply: 3, return: 3, shape: 2, index: 1 } },
    { e: 'begin', id: 'ducts/as-placed/u:a' },
  ]);
  let t = 200;
  const a = unitMs(0);
  run.say(t + a / 2, [{ e: 'tick', id: 'ducts/as-placed/u:a', done: 0.5 }]);
  t += a;
  run.say(t, [{ e: 'end', id: 'ducts/as-placed/u:a' }, { e: 'begin', id: 'ducts/as-placed/u:b' }]);
  const b = unitMs(1);
  run.say(t + b / 2, [{ e: 'tick', id: 'ducts/as-placed/u:b', done: 0.5 }]);
  t += b;
  run.say(t, [{ e: 'end', id: 'ducts/as-placed/u:b' }, { e: 'end', id: 'ducts/as-placed' }, { e: 'end', id: 'ducts' }, { e: 'begin', id: 'audit' }]);
  t += (WORK_MODEL.audit.base + WORK_MODEL.audit.perElement * 20) * slowdown;
  run.say(t, [{ e: 'end', id: 'audit' }, { e: 'fact', name: 'answer-elements', value: 10 }, { e: 'begin', id: 'finish' }]);
  t += (WORK_MODEL.finish.base + WORK_MODEL.finish.perElement * 10) * slowdown;
  return { run, end: t };
}

describe('The Auto route progress bar', () => {
  it('moves from the click, never back, never standing still, and is full only when the answer is there', () => {
    const { run, end } = ductRunAsExpected();
    const readings = run.sample(0, end - 1, 50);
    for (let index = 1; index < readings.length; index += 1) {
      expect(readings[index]!.fraction).toBeGreaterThan(readings[index - 1]!.fraction);
    }
    expect(readings.at(-1)!.fraction).toBeLessThan(1);
    run.estimator.finish(end);
    expect(run.estimator.at(end + 10).fraction).toBe(1);
  });

  it('on a run that goes as expected, shows the share of its time gone', () => {
    const { run, end } = ductRunAsExpected();
    const worst = Math.max(...run.sample(0, end, 50).map((reading) => Math.abs(reading.fraction - reading.t / end)));
    expect(worst).toBeLessThan(0.05);
  });

  it('on a computer twice as slow, its pace remembered from earlier runs, keeps true from the start', () => {
    const { run, end } = ductRunAsExpected(2, { speed: 2, speedWeightMs: 4000 });
    const worst = Math.max(...run.sample(0, end, 50).map((reading) => Math.abs(reading.fraction - reading.t / end)));
    expect(worst).toBeLessThan(0.06);
  });

  it('on a computer twice as slow it has not seen, has its pace by the second unit', () => {
    // (Nothing says the computer is slow until the first unit says how far it has got: the first seconds run ahead.)
    const { run, end } = ductRunAsExpected(2);
    const readings = run.sample(0, end, 50);
    const late = readings.filter((reading) => reading.t > end * 0.6 && reading.left !== null);
    expect(late.length).toBeGreaterThan(0);
    for (const reading of late) expect(Math.abs(reading.left! - (end - reading.t))).toBeLessThan(end * 0.2);
    expect(Math.abs(readings.at(-1)!.fraction - 1)).toBeLessThan(0.1);
  });

  it('slows when more work turns up, and does not go back', () => {
    const run = scripted();
    run.say(200, [
      { e: 'piece', id: 'refrigerant', kind: 'refrigerant', f: { indoor: 4, workers: 4 } },
      { e: 'piece', id: 'audit', kind: 'audit', f: { elements: 20 } },
      { e: 'piece', id: 'drainage-first', kind: 'drainage-first', f: {}, maybe: true },
      { e: 'piece', id: 'finish', kind: 'finish', f: { elements: 20 } },
      { e: 'begin', id: 'refrigerant' },
    ]);
    // The refrigerant ends about when expected (some 3 s for 4 units); then the comparison, doing it again, turns up.
    const refrigerantMs = 3000;
    const before = run.sample(250, refrigerantMs, 50);
    run.say(refrigerantMs + 100, [{ e: 'end', id: 'refrigerant' }, { e: 'fact', name: 'drainage-first', value: 1 }, { e: 'begin', id: 'drainage-first' }]);
    const after = run.sample(refrigerantMs + 150, refrigerantMs + 1500, 50);
    const rate = (list: typeof before) => (list.at(-1)!.fraction - list[0]!.fraction) / (list.at(-1)!.t - list[0]!.t);
    expect(after[0]!.fraction).toBeGreaterThanOrEqual(before.at(-1)!.fraction);
    expect(rate(after)).toBeLessThan(rate(before));
  });

  it('takes a step the last run already had off the work left at once', () => {
    const run = scripted();
    run.say(200, [
      { e: 'piece', id: 'ducts', kind: 'ducts', f: { ducted: 3, supply: 15, return: 15, shape: 1 } },
      { e: 'piece', id: 'audit', kind: 'audit', f: { elements: 20 } },
      { e: 'piece', id: 'finish', kind: 'finish', f: { elements: 20 } },
    ]);
    run.say(260, [{ e: 'begin', id: 'ducts' }, { e: 'tick', id: 'ducts', done: 0.01 }]);
    // Three units of ducts ahead: seconds of work.
    const planned = run.read(1250).timeLeftMs;
    run.say(1260, [{ e: 'skip', id: 'ducts', why: 'reused' }, { e: 'end', id: 'ducts' }, { e: 'begin', id: 'audit' }]);
    const reading = run.read(1500);
    expect(planned).not.toBeNull();
    expect(planned!).toBeGreaterThan(4000);
    expect(reading.timeLeftMs).not.toBeNull();
    expect(reading.timeLeftMs!).toBeLessThan(1000);
  });

  it('keeps the pace it found for the next run, once it has seen enough', () => {
    const { run, end } = ductRunAsExpected(1.5);
    run.sample(0, end, 100);
    run.estimator.finish(end);
    const pace = run.estimator.pace();
    expect(pace).not.toBeNull();
    expect(pace!.speed).toBeGreaterThan(1.2);
    expect(pace!.speed).toBeLessThan(1.6);
  });

  it('learns no pace from a unit that stopped short of its work (a ceiling void too shallow for its ducts)', () => {
    const f = { ducted: 1, supply: 36, return: 0, shape: 1 };
    const runOf = (cut: boolean) => {
      const run = scripted([{ id: 'ducts', kind: 'ducts', f }]);
      run.say(200, [
        { e: 'piece', id: 'ducts', kind: 'ducts', f },
        { e: 'begin', id: 'ducts' },
        { e: 'piece', id: 'ducts/as-placed', kind: 'duct-pass', parent: 'ducts' },
        { e: 'begin', id: 'ducts/as-placed' },
        { e: 'piece', id: 'ducts/as-placed/u:1', kind: 'duct-unit', parent: 'ducts/as-placed', f: { supply: 36, return: 0, shape: 1, index: 0 } },
        { e: 'begin', id: 'ducts/as-placed/u:1' },
      ]);
      run.say(1500, [{ e: 'tick', id: 'ducts/as-placed/u:1', done: 0.01, ...(cut ? { mark: WORK_CUT_MARK } : {}) }]);
      run.say(1700, [
        { e: 'tick', id: 'ducts/as-placed/u:1', done: 0.95 },
        { e: 'end', id: 'ducts/as-placed/u:1' }, { e: 'end', id: 'ducts/as-placed' }, { e: 'end', id: 'ducts' },
      ]);
      run.sample(0, 1800, 100);
      run.estimator.finish(1800);
      return run.estimator.pace();
    };
    // Taken at its word, its 1.5 s against a design's 20 s would make this computer several times the reference's speed
    // (the next run raced ahead: the user's room of 19 November)...
    expect(runOf(false)!.speed).toBeLessThan(0.5);
    // ...cut, it teaches nothing: the next run starts from the pace there was.
    expect(runOf(true)).toBeNull();
  });

  it('expects a zoned unit from its terminals, and reads its ticks on its own curve', () => {
    // (The duct design lays a service of more terminals than its tree router takes by zoned designs.)
    expect(ZONED_ABOVE_TERMINALS).toBe(GROUPED_MAX_TERMINALS);
    expect(modelKindOf('duct-unit', { supply: 17, return: 0 })).toBe('duct-unit-zoned');
    expect(modelKindOf('duct-unit', { supply: 16, return: 16 })).toBe('duct-unit');
    // 36 diffusers: about 21 s on the reference laptop, not the small units' curve's three minutes and more; its shape
    // factor its own (rectangular throughout is not the small units' 1.58 times as long).
    const unit = (supply: number, shape = 4) => expectedOwnMs({ id: 'ducts/as-placed/u:1', kind: 'duct-unit', f: { supply, return: 0, shape, index: 0 }, maybe: false, parent: null, children: [] }, {} as ModelContext);
    const zoned = WORK_MODEL.ductUnitZoned;
    expect(unit(36)).toBeCloseTo((zoned.base + zoned.perTerminal * 36) * zoned.shape[4]!, 6);
    expect(unit(36, 1)).toBeCloseTo((zoned.base + zoned.perTerminal * 36) * zoned.shape[1]!, 6);
    expect(unit(36)).toBeLessThan(30_000);
    expect(unit(8)).toBeCloseTo((WORK_MODEL.ductUnit.base + WORK_MODEL.ductUnit.perTerminal * 8 ** WORK_MODEL.ductUnit.power) * WORK_MODEL.ductUnit.shape[4]!, 6);
    // Its ticks on its own curve (its zones say each as it is laid), a small unit's on theirs.
    expect(tickTime('duct-unit', 0.55, { supply: 36 })).toBeCloseTo(0.642, 6);
    expect(tickTime('duct-unit', 0.55, { supply: 8 })).toBeCloseTo(0.557, 6);
  });

  it('says the time left plainly', () => {
    expect(formatAutoRouteTimeLeft(3000)).toBe('a few seconds left');
    expect(formatAutoRouteTimeLeft(11_000)).toBe('about 15 s left');
    expect(formatAutoRouteTimeLeft(59_000)).toBe('about 60 s left');
    expect(formatAutoRouteTimeLeft(150_000)).toBe('about 3 min left');
  });

  it('a duct unit running far past its expected time: never more left than its limit (and its last checks), counting down to it', () => {
    // The user's room of 1 December 2026: 9 + 6 terminals, expected about 35 s, its search running to its five minutes.
    const f = { supply: 9, return: 6, shape: 1, index: 0, units: 1 };
    const run = (limit: number | null) => {
      const script = scripted([{ id: 'ducts', kind: 'ducts', f: { ducted: 1, supply: 9, return: 6, shape: 1 } }]);
      const unit = { ...f, ...(limit === null ? {} : { limit }) };
      script.say(200, [
        { e: 'piece', id: 'ducts', kind: 'ducts', f: { ducted: 1, supply: 9, return: 6, shape: 1 } },
        { e: 'begin', id: 'ducts' },
        { e: 'piece', id: 'ducts/as-placed', kind: 'duct-pass', parent: 'ducts' },
        { e: 'begin', id: 'ducts/as-placed' },
        { e: 'piece', id: 'ducts/as-placed/u:fdum', kind: 'duct-unit', parent: 'ducts/as-placed', f: unit },
        { e: 'begin', id: 'ducts/as-placed/u:fdum' },
      ]);
      // Its first ticks come slowly, then nothing for minutes (the tree router's rounds say nothing until they end).
      script.say(15_000, [{ e: 'tick', id: 'ducts/as-placed/u:fdum', done: 0.03, mark: 'supply candidates' }]);
      script.say(150_000, [{ e: 'tick', id: 'ducts/as-placed/u:fdum', done: 0.2, mark: 'supply rect router' }]);
      return script;
    };
    const limited = run(300_000);
    for (const t of [60_000, 150_000, 250_000, 300_000, 330_000]) {
      const left = limited.read(t).timeLeftMs!;
      // Begun at 0.2 s after the click (the worker's clock): its five minutes and its last checks' 30 s, from there (and
      // the duct step's own short overheads round it).
      expect(left).toBeLessThanOrEqual(300_200 + 30_000 - t + 1_000);
    }
    // Near its end it says so (well under a minute), where without its limit the estimate keeps far more.
    expect(limited.read(320_000).timeLeftMs!).toBeLessThan(15_000);
    // (A recorded run from before the limit was said: estimated as it always was.)
    const unlimited = run(null);
    expect(unlimited.read(60_000).timeLeftMs!).toBeGreaterThan(0);
  });

  it('a duct unit planned with less time left than the model expects of it is expected to take no more than that', () => {
    // (The duct step and its pass said with little of their own, so the unit's estimate is what the bar reads.)
    const planned = (limit: number | null) => {
      const script = scripted([{ id: 'ducts', kind: 'ducts', f: { ducted: 1, supply: 1, return: 0, shape: 2 } }]);
      const unit = { supply: 14, return: 14, shape: 1, index: 0, units: 1, ...(limit === null ? {} : { limit }) };
      script.say(200, [
        { e: 'piece', id: 'ducts', kind: 'ducts', f: { ducted: 1, supply: 1, return: 0, shape: 2 } },
        { e: 'begin', id: 'ducts' },
        { e: 'piece', id: 'ducts/as-placed', kind: 'duct-pass', parent: 'ducts' },
        { e: 'begin', id: 'ducts/as-placed' },
        { e: 'piece', id: 'ducts/as-placed/u:fdum', kind: 'duct-unit', parent: 'ducts/as-placed', f: unit },
      ]);
      // (The time left is shown once a piece has said how far it has got.)
      script.say(1_000, [{ e: 'tick', id: 'ducts/as-placed', done: 0 }]);
      return script.read(1_500).timeLeftMs!;
    };
    // Its model alone expects minutes of 14 + 14 terminals; with 5 s of its time left, at most that and its last checks.
    expect(planned(null)).toBeGreaterThan(60_000);
    expect(planned(5_000)).toBeLessThanOrEqual(5_000 + 30_000 + 2_000);
  });
});

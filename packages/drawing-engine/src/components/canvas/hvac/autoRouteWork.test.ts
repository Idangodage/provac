import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { drawSyntheticBuilding } from './__fixtures__/autoRouteCorpus';
import { canonicalAutoRouteResult, FROZEN_NOW } from './__fixtures__/autoRouteFingerprint';
import { cancelAutoRoute, runAutoRoute } from './autoRouteController';
import { beginWork, cutWork, declareWork, endWork, factWork, inWork, skipWork, taskWork, tickWork, widenWorkRange, withWorkLog, WORK_CUT_MARK, workHeard, workRange, type WorkEvent } from './autoRouteWork';
import { planUnifiedAutoRoute, type AutoRouteStepMemo, type UnifiedAutoRouteResult } from './unifiedAutoRoute';
import type { UnifiedAutoRouteRequest } from './unifiedAutoRouteProtocol';

/** Collects what a run tells the progress bar. */
function listener() {
  const events: WorkEvent[] = [];
  return { events, sink: (batch: WorkEvent[]) => { events.push(...batch); } };
}

/**
 * What every run's messages must hold: each piece planned once, under a parent planned before it; begun at most once;
 * ended (itself or with a piece it belongs to); each `maybe` piece begun or skipped; ticks that only go forward.
 */
function expectWellFormed(events: readonly WorkEvent[]): void {
  const planned = new Map<string, Extract<WorkEvent, { e: 'piece' }>>();
  const begun = new Set<string>();
  const ended = new Set<string>();
  const skipped = new Set<string>();
  const done = new Map<string, number>();
  let at = -Infinity;
  for (const event of events) {
    expect(event.at).toBeGreaterThanOrEqual(at - 1e-6);
    at = event.at;
    switch (event.e) {
      case 'piece':
        expect(planned.has(event.id), `${event.id} planned twice`).toBe(false);
        if (event.parent) expect(planned.has(event.parent), `${event.id}: parent ${event.parent} not planned before it`).toBe(true);
        planned.set(event.id, event);
        break;
      case 'begin':
        expect(planned.has(event.id), `${event.id} begun, never planned`).toBe(true);
        expect(begun.has(event.id), `${event.id} begun twice`).toBe(false);
        begun.add(event.id);
        break;
      case 'tick': {
        expect(begun.has(event.id), `${event.id} ticked before it began`).toBe(true);
        expect(event.done).toBeGreaterThanOrEqual(done.get(event.id) ?? 0);
        expect(event.done).toBeLessThanOrEqual(1);
        done.set(event.id, event.done);
        break;
      }
      case 'task':
        expect(begun.has(event.id), `${event.id}: a task reported before its round began`).toBe(true);
        break;
      case 'end':
        expect(begun.has(event.id), `${event.id} ended, never begun`).toBe(true);
        ended.add(event.id);
        break;
      case 'skip':
        expect(planned.has(event.id), `${event.id} skipped, never planned`).toBe(true);
        skipped.add(event.id);
        break;
      case 'fact':
        break;
    }
  }
  const closed = (id: string): boolean => ended.has(id) || skipped.has(id) || Boolean(planned.get(id)?.parent && closed(planned.get(id)!.parent!));
  for (const id of begun) {
    // (The answer's hand-over ends when the page has it.)
    if (!id.endsWith('finish') || id.includes('/')) expect(closed(id), `${id} begun, never ended`).toBe(true);
  }
  for (const [id, piece] of planned) {
    if (piece.maybe) expect(begun.has(id) || skipped.has(id) || closed(id), `${id} (maybe) neither begun nor skipped`).toBe(true);
  }
}

describe('The work an Auto route run tells the progress bar', () => {
  it('says nothing with nobody listening', () => {
    expect(workHeard()).toBe(false);
    expect(declareWork('ducts', 'ducts')).toBe('ducts');
    expect(() => { beginWork('ducts'); tickWork(0.5); endWork('ducts'); factWork('x', 1); }).not.toThrow();
  });

  it('nests pieces, maps a range of a piece onto code that knows nothing of it, and only ticks forward', async () => {
    const { events, sink } = listener();
    await withWorkLog(sink, async () => {
      const ducts = declareWork('ducts', 'ducts', { units: 2 });
      beginWork(ducts);
      const unit = declareWork('u:a', 'duct-unit', { supply: 3 });
      expect(unit).toBe('ducts/u:a');
      beginWork(unit);
      workRange(0, 0.5, () => { tickWork(0.5); tickWork(1); });
      workRange(0.5, 1, () => { tickWork(0.5); tickWork(0.2); });
      endWork(unit);
      const second = declareWork('second', 'duct-pass', undefined, { maybe: true });
      skipWork(second);
      endWork(ducts);
      factWork('drain-hops', 2);
      await inWork('audit', 'audit', undefined, async () => { await Promise.resolve(); });
    });
    expectWellFormed(events);
    const ticks = events.filter((event): event is Extract<WorkEvent, { e: 'tick' }> => event.e === 'tick').map((event) => event.done);
    // The last of each range is sent at once with what follows it; ticks held back are the latest only.
    expect(ticks.at(-1)).toBe(1);
    expect(Math.max(...ticks)).toBe(1);
    expect(events.find((event) => event.e === 'piece' && event.id === 'ducts/second')).toMatchObject({ maybe: true, parent: 'ducts' });
    expect(events.filter((event) => event.e === 'end').map((event) => (event as { id: string }).id)).toEqual(['ducts/u:a', 'ducts', 'audit']);
    expect(workHeard()).toBe(false);
  });

  it('holds back ticks sent faster than it is worth, but never their last before what follows', async () => {
    const { events, sink } = listener();
    await withWorkLog(sink, async () => {
      beginWork(declareWork('refrigerant', 'refrigerant'));
      for (let index = 0; index < 200; index += 1) taskWork('refrigerant', index % 3, index, 200);
      endWork('refrigerant');
    });
    const tasks = events.filter((event) => event.e === 'task');
    expect(tasks.length).toBeLessThan(20);
    // Each task's latest count arrived before the round's end.
    expect(tasks.filter((event) => (event as { task: number }).task === 2).at(-1)).toMatchObject({ completed: 197 });
    expect(events.at(-1)).toMatchObject({ e: 'end', id: 'refrigerant' });
  });

  it("sends a piece's cut mark at once: its next tick, sent at once after, does not take its place", async () => {
    const { events, sink } = listener();
    await withWorkLog(sink, async () => {
      beginWork(declareWork('ducts', 'ducts'));
      tickWork(0.05);
      // (A void too shallow for a unit's ducts: none of the work its model expects is done.)
      cutWork();
      tickWork(0.95, 'services');
      endWork('ducts');
    });
    expect(events.find((event) => event.e === 'tick' && event.mark === WORK_CUT_MARK)).toMatchObject({ id: 'ducts' });
  });

  it('a part widened once its work to come will not be done: no jump, its ticks up to the new end, what follows after it', async () => {
    const { events, sink } = listener();
    const said: number[] = [];
    // (A clock that moves on: no tick is held back.)
    let clock = 0;
    const timer = vi.spyOn(performance, 'now').mockImplementation(() => (clock += 100));
    await withWorkLog(sink, async () => {
      beginWork(declareWork('unit', 'duct-unit'));
      const mark = (done: number) => {
        tickWork(done);
        said.push(events.filter((event): event is Extract<WorkEvent, { e: 'tick' }> => event.e === 'tick').at(-1)!.done);
      };
      workRange(0, 0.5, () => {
        mark(0.4);
        widenWorkRange(0.9);
        mark(0.4);
        mark(0.7);
        mark(1);
      });
      workRange(0.5, 1, () => {
        mark(0);
        mark(1);
      });
      endWork('unit');
    });
    timer.mockRestore();
    expectWellFormed(events);
    [0.2, 0.2, 0.55, 0.9, 0.9, 1].forEach((done, index) => expect(said[index]).toBeCloseTo(done, 3));
  });

  it('a run inside a heard run is a part of it', async () => {
    const { events, sink } = listener();
    await withWorkLog(sink, async () => {
      beginWork(declareWork('unturned', 'unturned'));
      await withWorkLog(() => { throw new Error('the inner run has no listener of its own'); }, async () => {
        beginWork(declareWork('ducts', 'ducts'));
        endWork('unturned/ducts');
      });
      endWork('unturned');
    });
    expect(events.filter((event) => event.e === 'piece').map((event) => (event as { id: string }).id)).toEqual(['unturned', 'unturned/ducts']);
  });
});

/** The request the app sends its worker for what is drawn. */
function requestForTheDrawing(): UnifiedAutoRouteRequest {
  let sent: UnifiedAutoRouteRequest | null = null;
  vi.stubGlobal('Worker', class {
    onmessage = null;
    onerror = null;
    postMessage(request: UnifiedAutoRouteRequest): void { sent = request; }
    terminate(): void { /* nothing runs */ }
  });
  runAutoRoute({ services: { gas: true, liquid: true, condensate: true, supplyDuct: true, returnDuct: true }, scope: 'drawing', profile: undefined,
    duct: { shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false } });
  cancelAutoRoute();
  vi.unstubAllGlobals();
  return sent!;
}

describe('A real run, as the progress bar hears it', () => {
  let request: UnifiedAutoRouteRequest;
  let quiet: UnifiedAutoRouteResult;
  let heard: UnifiedAutoRouteResult;
  let memo: AutoRouteStepMemo | undefined;
  const run = listener();
  const again = listener();

  beforeAll(async () => {
    drawSyntheticBuilding({ ducted: 1, terminals: 2, cassettes: 2 });
    request = requestForTheDrawing();
    // As the golden master runs: the clock frozen and Math.random fixed, so generated ids are made alike (and renamed).
    vi.spyOn(Date, 'now').mockReturnValue(FROZEN_NOW);
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    try {
      quiet = await planUnifiedAutoRoute(request.scene, { ...request.options });
      heard = await planUnifiedAutoRoute(request.scene, { ...request.options, onWork: run.sink, onMemo: (steps) => { memo = steps; } });
      await planUnifiedAutoRoute(request.scene, { ...request.options, previous: memo, onWork: again.sink, onMemo: () => undefined });
    } finally {
      vi.restoreAllMocks();
    }
  }, 300_000);
  afterEach(() => vi.unstubAllGlobals());

  it('gives exactly the same answer heard or not', () => {
    expect(canonicalAutoRouteResult(heard)).toEqual(canonicalAutoRouteResult(quiet));
  });

  it('tells its work well formed: planned before begun, every piece ended or skipped, ticks only forward', () => {
    expectWellFormed(run.events);
    expectWellFormed(again.events);
  });

  it('plans its steps first, then each step its pieces: the duct units, the refrigerant rounds, the drains', () => {
    const pieces = run.events.filter((event): event is Extract<WorkEvent, { e: 'piece' }> => event.e === 'piece');
    const top = pieces.filter((piece) => !piece.parent).map((piece) => piece.id);
    expect(top).toEqual(expect.arrayContaining(['ducts', 'refrigerant', 'condensate', 'audit', 'drainage-first', 'finish']));
    expect(pieces.find((piece) => piece.kind === 'duct-unit')).toMatchObject({ f: expect.objectContaining({ supply: expect.any(Number), return: expect.any(Number) }) });
    expect(pieces.find((piece) => piece.kind === 'ref-round' && piece.id.endsWith('/first'))).toMatchObject({ f: expect.objectContaining({ units: expect.any(Number), starts: expect.any(Number) }) });
    expect(pieces.some((piece) => piece.kind === 'cond-pass')).toBe(true);
    // The duct unit ticked inside its design, not only at its end.
    const unit = pieces.find((piece) => piece.kind === 'duct-unit')!.id;
    expect(run.events.filter((event) => event.e === 'tick' && event.id === unit).length).toBeGreaterThan(1);
    // The facts that settle the drainage-first comparison, and whether it ran.
    const facts = new Map(run.events.filter((event): event is Extract<WorkEvent, { e: 'fact' }> => event.e === 'fact').map((event) => [event.name, event.value]));
    expect([...facts.keys()]).toEqual(expect.arrayContaining(['objective-cost', 'gullies', 'refrigerant-left-out', 'drains-unconnected', 'drain-hops', 'drainage-first']));
    const comparison = run.events.find((event) => (event.e === 'begin' || event.e === 'skip') && event.id === 'drainage-first');
    expect(comparison?.e).toBe(facts.get('drainage-first') ? 'begin' : 'skip');
  });

  it('on Route again, says which steps it takes from the last run', () => {
    const reused = again.events.filter((event) => event.e === 'skip' && event.why === 'reused').map((event) => (event as { id: string }).id);
    expect(reused).toEqual(expect.arrayContaining(['ducts', 'refrigerant', 'condensate']));
    expect(again.events.some((event) => event.e === 'fact' && event.name === 'previous-drainage-first')).toBe(true);
  });
});

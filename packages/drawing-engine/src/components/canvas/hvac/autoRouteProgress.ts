/**
 * The progress bar of an Auto route run: how much of the run's time has gone, and about how much is left.
 *
 * It is an estimate (nobody knows when a run will end until it has: the run decides as it goes how much work to do),
 * made as close as the run lets it be:
 *  - the run's worker tells it the work as it is planned, begun, advanced and finished (autoRouteWork.ts), down to
 *    each unit's ducts and each round of refrigerant starts, and the facts that decide the work only some runs do;
 *  - each piece's time is expected from what it is made of (autoRouteWorkModel.ts), work done again from what it took
 *    the first time, and work that may not happen at its likelihood until it is decided;
 *  - the computer's pace is learned from the pieces it finishes (and kept between runs by the caller);
 *  - the bar moves with time, at the pace the time left gives it (b' = (1 - b) / time left): it never stands still
 *    while work is left, never goes back, slows when more work turns up, and is full only when the answer is there.
 *
 * Pure: its clock is passed in, so a recorded run can be replayed through it (docs/hvac-auto-route-progress.md).
 */
import { WORK_CUT_MARK, type WorkEvent, type WorkFeatures } from './autoRouteWork';
import { counterpartOf, expectedOwnMs, likelihoodOf, modelKindOf, overheadMs, tickTime, WORK_MODEL, type ModelContext, type ModelPiece } from './autoRouteWorkModel';
import type { RunWorkStep } from './unifiedAutoRoute';

export interface AutoRouteProgressOptions {
  /** The run's steps as the page works them out before the worker's first word (runWorkOutline). */
  outline?: readonly RunWorkStep[];
  /** This computer's pace from earlier runs: its time over the reference computer's (1: as fast). */
  speed?: number;
  /** How much reference work that pace was measured on (ms): the more, the longer it holds against this run's own. */
  speedWeightMs?: number;
  now?: () => number;
}

export interface AutoRouteProgressReading {
  /** Share of the run's time gone, 0 to 1: never less than before; 1 only once the answer is there. */
  fraction: number;
  /** About how long is left (ms); null until the estimate has settled. */
  timeLeftMs: number | null;
}

export interface AutoRouteProgressEstimator {
  hearWork(events: readonly WorkEvent[]): void;
  /** The reading at `now` (the bar moves between messages too: call it as often as the bar is drawn). */
  at(now?: number): AutoRouteProgressReading;
  /** The answer is there. */
  finish(now?: number): void;
  /** The pace this run showed, to start the next run on this computer from (null: too little was measured). */
  pace(): { speed: number; weightMs: number } | null;
  setClock(now: () => number): void;
}

/** The kinds of work whose pace on a drawing is learned apart (their pieces' kinds start with these). */
function paceGroupOf(kind: string): string {
  if (kind.startsWith('duct')) return 'ducts';
  if (kind.startsWith('ref')) return 'refrigerant';
  if (kind.startsWith('cond')) return 'drains';
  return 'other';
}

/** How far the bar goes before the answer is there. */
const MOST_OF_THE_BAR = 0.995;
/** The bar's steps of time while it is moved on (ms). */
const STEP_MS = 100;
/** The least the time left is taken to be (ms): the bar never jumps to its end. */
const LEAST_LEFT_MS = 80;
/** The time left is shown from this long after the click (ms), once a piece has said how far it has got. */
const TIME_LEFT_AFTER_MS = 1200;
/** A run's length before anything is known of it (reference ms). */
const UNKNOWN_RUN_MS = 10_000;
/**
 * Past its time a duct unit's search has stopped; what follows is bounded work on the designs it has (sizing and checking
 * them, the tidy pass's own 20 s): at most this long (ms, wall clock).
 */
const UNIT_LIMIT_TAIL_MS = 30_000;

/**
 * The most a duct unit's piece may take (ms, wall clock): what was left of its time (Time per unit) when it was planned,
 * as the engine says it (ductAutoRoute's `limit`); null where it is not said (recorded runs from before it was).
 */
function limitOf(piece: { kind: string; f: WorkFeatures }): number | null {
  const limit = piece.f.limit;
  return piece.kind === 'duct-unit' && typeof limit === 'number' && Number.isFinite(limit) ? limit : null;
}

interface Task { completed: number; total: number; phase?: string; at: number }

interface Piece extends ModelPiece {
  children: string[];
  state: 'planned' | 'running' | 'done' | 'skipped';
  reused: boolean;
  beganAt: number | null;
  endedAt: number | null;
  done: number;
  doneAt: number | null;
  tasks: Map<number, Task>;
  provisional: boolean;
  /** It stopped short of the work its model expects (WORK_CUT_MARK): its time teaches no pace. */
  cut?: boolean;
}

export function createAutoRouteProgress(options: AutoRouteProgressOptions = {}): AutoRouteProgressEstimator {
  let now = options.now ?? (() => Date.now());
  const created = now();
  const pieces = new Map<string, Piece>();
  const top: string[] = [];
  const facts = new Map<string, number>();
  const priorSpeed = options.speed && Number.isFinite(options.speed) && options.speed > 0 ? options.speed : 1;
  const priorWeight = options.speedWeightMs ?? WORK_MODEL.pace.machineWeightMs;
  /** The worker's clock to the page's: the least delay seen (the worker's run started at `offset` on the page's clock). */
  let offset: number | null = null;
  let bar = 0;
  let barAt = created;
  let finished = false;
  let heardProgress = false;

  const add = (id: string, kind: string, f: WorkFeatures, maybe: boolean, parent: string | null, provisional: boolean): Piece => {
    const existing = pieces.get(id);
    if (existing) {
      existing.kind = kind;
      existing.f = f;
      existing.maybe = maybe;
      existing.provisional = provisional && existing.provisional;
      return existing;
    }
    const piece: Piece = { id, kind, f, maybe, parent, children: [], state: 'planned', reused: false, beganAt: null, endedAt: null, done: 0, doneAt: null,
      tasks: new Map(), provisional };
    pieces.set(id, piece);
    if (parent) pieces.get(parent)?.children.push(id);
    else top.push(id);
    return piece;
  };
  for (const step of options.outline ?? []) add(step.id, step.kind, step.f, Boolean(step.maybe), null, true);

  // ---- What the model sees ----------------------------------------------------------------------------------------
  let cache = new Map<string, number>();
  let paceCache: { machine: number; groups: Map<string, number> } | null = null;
  const fromModel = new Set<string>();
  const context: ModelContext = {
    fact: (name) => facts.get(name),
    piece: (id) => pieces.get(id),
    tookMs: (id) => {
      const piece = pieces.get(id);
      if (!piece || piece.state !== 'done' || piece.reused || piece.beganAt === null || piece.endedAt === null) return null;
      return (piece.endedAt - piece.beganAt) / pace(paceGroupOf(piece.kind));
    },
    expectMs: (id) => {
      const piece = pieces.get(id);
      return piece ? expected(piece) : 0;
    },
    doneMs: () => {
      let total = 0;
      for (const piece of pieces.values()) {
        if (!piece.children.length && piece.state === 'done' && !piece.reused && piece.beganAt !== null && piece.endedAt !== null) total += piece.endedAt - piece.beganAt;
      }
      return total / speed();
    },
  };

  /** The reference time a piece is expected to take, all of it (its pieces at their likelihood, and its own work). */
  function expected(piece: Piece): number {
    const cached = cache.get(piece.id);
    if (cached !== undefined) return cached;
    cache.set(piece.id, 0); // (no piece is expected from itself)
    let value: number;
    if (piece.children.length) {
      value = overheadMs(piece.kind);
      for (const id of piece.children) {
        const child = pieces.get(id)!;
        value += expected(child) * likelihoodOf(child, context);
      }
    } else {
      value = Math.max(1, expectedOwnMs(piece, context));
      const counterpart = counterpartOf(piece);
      if (!counterpart || context.tookMs(counterpart) === null) fromModel.add(piece.id);
      else fromModel.delete(piece.id);
    }
    cache.set(piece.id, value);
    return value;
  }

  /**
   * The paces: this computer's (its time over the reference time, from every piece it has finished, and the one under
   * way as far as it has said), and each kind of work's on this drawing (its own pieces against the computer's pace):
   * a drawing whose ducts are hard need not have hard refrigerant.
   */
  function computePaces(): { machine: number; groups: Map<string, number> } {
    paceCache = { machine: priorSpeed, groups: new Map() }; // (expectations below may ask for it)
    const evidence = new Map<string, { actual: number; reference: number }>();
    let actual = priorSpeed * priorWeight;
    let reference = priorWeight;
    for (const piece of pieces.values()) {
      if (piece.children.length || piece.reused || piece.cut || piece.beganAt === null || !fromModel.has(piece.id)) continue;
      let pieceActual = 0;
      let pieceReference = 0;
      if (piece.state === 'done' && piece.endedAt !== null) {
        pieceActual = piece.endedAt - piece.beganAt;
        pieceReference = expected(piece);
      } else if (piece.state === 'running' && piece.doneAt !== null && piece.done >= WORK_MODEL.pace.fromDone) {
        // A piece under way that has said how far it has got: its pace so far counts for what it has done.
        pieceActual = piece.doneAt - piece.beganAt;
        pieceReference = expected(piece) * piece.done;
      } else continue;
      actual += pieceActual;
      reference += pieceReference;
      const group = paceGroupOf(piece.kind);
      const entry = evidence.get(group) ?? { actual: 0, reference: 0 };
      entry.actual += pieceActual;
      entry.reference += pieceReference;
      evidence.set(group, entry);
    }
    const clamp = (value: number) => Math.max(0.2, Math.min(8, value));
    const machine = clamp(actual / reference);
    const kindWeight = WORK_MODEL.pace.kindWeightMs;
    const groups = new Map([...evidence].map(([group, entry]) => [group, clamp((machine * kindWeight + entry.actual) / (kindWeight + entry.reference))]));
    paceCache = { machine, groups };
    // (What was expected while the paces were being found is worked out again at the paces found.)
    cache = new Map();
    return paceCache;
  }

  /** This computer's pace. */
  function speed(): number {
    return (paceCache ?? computePaces()).machine;
  }

  /** The pace of a kind of work on this drawing, on this computer. */
  function pace(group: string): number {
    const paces = paceCache ?? computePaces();
    return paces.groups.get(group) ?? paces.machine;
  }

  // ---- Hearing the run --------------------------------------------------------------------------------------------
  const toPage = (at: number) => at + (offset ?? created);

  function close(piece: Piece, at: number): void {
    for (const id of piece.children) {
      const child = pieces.get(id)!;
      if (child.state === 'running') {
        child.state = 'done';
        child.endedAt = at;
        close(child, at);
      } else if (child.state === 'planned') {
        child.state = 'skipped';
        close(child, at);
      }
    }
  }

  function hearWork(events: readonly WorkEvent[]): void {
    if (!events.length) return;
    const received = now();
    // The least delay seen from the worker's clock: the best guess of when its run started on the page's.
    const delay = received - events[events.length - 1]!.at;
    offset = offset === null ? delay : Math.min(offset, delay);
    for (const event of events) {
      switch (event.e) {
        case 'piece':
          add(event.id, event.kind, event.f ?? {}, Boolean(event.maybe), event.parent ?? null, false);
          break;
        case 'begin': {
          // By the first piece begun the worker has planned all its steps: one the page planned that it did not is not taken.
          for (const planned of pieces.values()) {
            if (planned.provisional) {
              planned.provisional = false;
              planned.state = 'skipped';
            }
          }
          const piece = pieces.get(event.id);
          if (!piece) break;
          piece.state = 'running';
          piece.beganAt = toPage(event.at);
          break;
        }
        case 'tick': {
          const piece = pieces.get(event.id);
          if (!piece) break;
          // (Stopped short of its work: the user's room of 19 November, its void too shallow, ended at once where a
          // design was expected and taught the bar a pace five times this computer's, so the next run raced ahead.)
          if (event.mark === WORK_CUT_MARK && !piece.cut) {
            piece.cut = true;
            paceCache = null;
            cache = new Map();
          }
          // What the piece says, as the share of its time that has gone (tickCurves).
          const done = tickTime(piece.kind, event.done, piece.f);
          if (done >= piece.done) {
            piece.done = done;
            piece.doneAt = toPage(event.at);
          }
          heardProgress = true;
          break;
        }
        case 'task': {
          const piece = pieces.get(event.id);
          if (!piece) break;
          piece.tasks.set(event.task, { completed: event.completed, total: event.total, ...(event.phase ? { phase: event.phase } : {}), at: toPage(event.at) });
          // A first start that has connected every unit: no unit is left out, so no round runs from one (nor under the ducts).
          if (event.total > 0 && event.completed >= event.total && event.id.endsWith('/first')) facts.set(`all-connected:${piece.parent ?? ''}`, 1);
          heardProgress = true;
          break;
        }
        case 'end': {
          const piece = pieces.get(event.id);
          if (!piece) break;
          const at = toPage(event.at);
          if (piece.state !== 'done') {
            piece.state = 'done';
            piece.beganAt ??= at;
            piece.endedAt = at;
          }
          close(piece, at);
          heardProgress = true;
          break;
        }
        case 'skip': {
          const piece = pieces.get(event.id);
          if (!piece) break;
          if (event.why === 'reused') {
            piece.reused = true;
            if (piece.state === 'running') {
              piece.state = 'done';
              piece.endedAt = toPage(event.at);
            } else piece.state = 'skipped';
          } else piece.state = 'skipped';
          close(piece, toPage(event.at));
          break;
        }
        case 'fact':
          facts.set(event.name, event.value);
          break;
      }
    }
    cache = new Map();
    paceCache = null;
  }

  // ---- The time left ----------------------------------------------------------------------------------------------
  /** How much of one start is done, 0 to 1: its units connected (each costing more than the last), then its refining. */
  function startDone(task: Task): number {
    if (task.phase === 'done') return 1;
    if (task.phase === 'refine') return tickTime('ref-start', 1);
    return tickTime('ref-start', task.total > 0 ? Math.min(1, task.completed / task.total) : 0);
  }

  /**
   * A round of starts ends when its slowest start does: the slowest start still running is how far the round has got
   * (a start not heard from yet has not begun).
   */
  function leftOfRound(piece: Piece, t: number, expectedHere: number): number {
    const began = piece.beganAt ?? t;
    const starts = Math.max(piece.tasks.size, Number.isFinite(piece.f.starts) ? piece.f.starts! : piece.tasks.size);
    let slowest: { done: number; at: number | null } | null = null;
    for (let index = 0; index < starts; index += 1) {
      const task = piece.tasks.get(index);
      if (task?.phase === 'done') continue;
      const done = task ? startDone(task) : 0;
      if (!slowest || done < slowest.done) slowest = { done, at: task?.at ?? null };
    }
    // (Every start has finished: the round's end is on its way.)
    if (!slowest) return LEAST_LEFT_MS;
    return leftOfSpan(piece.kind, began, slowest.done, slowest.at, expectedHere, t);
  }

  /**
   * What is left of a piece begun at `began`, expected to take `expectedHere` in all, `done` of it said at `at`: its
   * expected length and what its pace so far says, weighed by how far it has got and by how far that kind's word
   * follows its time (WORK_MODEL.trust); past both, the time since its last word says it is not over yet.
   */
  function leftOfSpan(kind: string, began: number, done: number, at: number | null, expectedHere: number, t: number): number {
    const trust = WORK_MODEL.trust[kind] ?? WORK_MODEL.trust.other ?? 0;
    let duration = expectedHere;
    const heard = done > 0 && at !== null && at > began;
    if (heard && trust > 0) {
      const byPace = (at - began) / done;
      const weight = (trust * done) / Math.max(0.02, 1 - done);
      duration = (weight * byPace + expectedHere) / (weight + 1);
    }
    const since = t - (heard ? at : began);
    return Math.max(duration - (t - began), WORK_MODEL.overdue.share * since * (1 - done), WORK_MODEL.overdue.leastShareLeft * expectedHere * (1 - done));
  }

  function leftOfLeaf(piece: Piece, t: number): number {
    const expectedHere = expected(piece) * pace(paceGroupOf(piece.kind));
    if (piece.tasks.size || piece.kind === 'ref-round') return leftOfRound(piece, t, expectedHere);
    const left = leftOfSpan(modelKindOf(piece.kind, piece.f), piece.beganAt ?? t, Math.min(0.999, piece.done), piece.doneAt, expectedHere, t);
    // A duct unit stops searching at the end of its time: never more than that is left of it (and its last checks).
    const limit = limitOf(piece);
    return limit === null ? left : Math.min(left, Math.max(LEAST_LEFT_MS, (piece.beganAt ?? t) + limit + UNIT_LIMIT_TAIL_MS - t));
  }

  function left(piece: Piece, t: number): number {
    switch (piece.state) {
      case 'done':
      case 'skipped':
        return 0;
      case 'planned': {
        const limit = limitOf(piece);
        const expectedHere = expected(piece) * pace(paceGroupOf(piece.kind));
        return (limit === null ? expectedHere : Math.min(expectedHere, limit + UNIT_LIMIT_TAIL_MS)) * likelihoodOf(piece, context);
      }
      case 'running': {
        if (!piece.children.length) return leftOfLeaf(piece, t);
        let total = 0;
        let open = 0;
        for (const id of piece.children) {
          const child = pieces.get(id)!;
          total += left(child, t);
          if (child.state === 'planned' || child.state === 'running') open += 1;
        }
        const children = total + overheadMs(piece.kind) * pace(paceGroupOf(piece.kind)) * (open / piece.children.length);
        // A piece may say its pieces as it comes to them: until all are said, at least what its own estimate still leaves.
        const own = expectedOwnMs(piece, context) * pace(paceGroupOf(piece.kind)) - (t - (piece.beganAt ?? t));
        return Math.max(children, own);
      }
    }
  }

  function timeLeft(t: number): number {
    let total = 0;
    // Before the worker's first word: its start-up.
    if (offset === null) total += Math.max(WORK_MODEL.startupMs * speed() - (t - created), WORK_MODEL.overdue.share * (t - created));
    // With no plan at all yet (none was worked out on the page), a run of a usual length: the bar must not run ahead.
    if (!top.length) total += UNKNOWN_RUN_MS * speed();
    for (const id of top) total += left(pieces.get(id)!, t);
    return total;
  }

  /**
   * Moves the bar on to `to`, toward where the estimate puts it (time gone over time gone and left): it catches up
   * within a moment when it is behind, and when it is ahead it goes on at a fraction of its pace until the run
   * catches up with it. It never goes back and never stands still.
   */
  function advance(to: number): void {
    const { catchUpMs, aheadPace } = WORK_MODEL.bar;
    while (barAt < to && !finished) {
      const step = Math.min(STEP_MS, to - barAt);
      const t = barAt + step;
      const leftMs = Math.max(LEAST_LEFT_MS, timeLeft(t));
      const gone = Math.max(0, t - created);
      const target = gone / (gone + leftMs);
      const natural = (1 - bar) * Math.min(1, step / leftMs);
      bar += target > bar ? Math.max(natural, (target - bar) * Math.min(1, step / catchUpMs)) : natural * aheadPace;
      bar = Math.min(MOST_OF_THE_BAR, bar);
      barAt = t;
    }
  }

  return {
    hearWork(events) {
      advance(now());
      hearWork(events);
    },
    at(t = now()) {
      if (finished) return { fraction: 1, timeLeftMs: 0 };
      advance(t);
      const show = heardProgress && t - created >= TIME_LEFT_AFTER_MS;
      return { fraction: bar, timeLeftMs: show ? Math.max(0, timeLeft(t)) : null };
    },
    finish(t = now()) {
      advance(t);
      finished = true;
      bar = 1;
    },
    pace() {
      let reference = 0;
      for (const piece of pieces.values()) {
        if (!piece.children.length && piece.state === 'done' && !piece.reused && !piece.cut && fromModel.has(piece.id)) reference += expected(piece);
      }
      return reference >= 500 ? { speed: speed(), weightMs: Math.min(20_000, reference) } : null;
    },
    setClock(next) {
      now = next;
    },
  };
}

/** The time left as the bar says it: never to more than it can honestly tell. */
export function formatAutoRouteTimeLeft(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 8) return 'a few seconds left';
  if (seconds < 60) return `about ${Math.ceil(seconds / 5) * 5} s left`;
  return `about ${Math.round(seconds / 60)} min left`;
}

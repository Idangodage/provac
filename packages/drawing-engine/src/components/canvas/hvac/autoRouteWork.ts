/**
 * What an Auto route run is doing, told to the progress bar (autoRouteProgress.ts): the pieces of work as they are
 * planned, begun, advanced and finished, and the facts that decide the work still to come.
 *
 * Messages only. Nothing in the run reads them back, so they cannot change an answer, and with nobody listening (any
 * call outside a run with a listener) every function here returns at once.
 *
 * Pieces nest: a piece declared while another is under way belongs to it, and its id is the path to it
 * ("refrigerant/s0/first"). A piece declared as `maybe` is work that may or may not happen: it is begun if it does, and
 * skipped if it does not. A tick says how much of the innermost piece under way is done (0 to 1); `workRange` lets a
 * caller hand part of that span to code that knows nothing of the piece (a duct design ticks its own blocks, and they
 * land in the part of the unit it was given).
 */

/** Numbers that describe a piece, from which its time is expected (terminals, units, starts, workers). */
export type WorkFeatures = Record<string, number>;

export type WorkEvent =
  /** A piece of work, planned (`maybe`: it may not happen). */
  | { e: 'piece'; at: number; id: string; kind: string; parent?: string; maybe?: true; f?: WorkFeatures }
  | { e: 'begin'; at: number; id: string }
  /** How much of the piece is done, 0 to 1 (never less than before); `mark` names the point reached. */
  | { e: 'tick'; at: number; id: string; done: number; mark?: string }
  /** One task of a piece run as several at once (refrigerant starts): how far it has got. */
  | { e: 'task'; at: number; id: string; task: number; completed: number; total: number; phase?: string; attempts?: number }
  | { e: 'end'; at: number; id: string }
  /** A planned piece that is not needed, or whose answer the last run already had. */
  | { e: 'skip'; at: number; id: string; why: 'reused' | 'not-needed' }
  /** Something learned that decides the work to come (a unit left out, the drains needing hops). */
  | { e: 'fact'; at: number; name: string; value: number };

/** At most this often a tick is sent on its own (ms); anything else goes at once, with the ticks held back. */
const TICK_INTERVAL_MS = 50;

const clockMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

interface OpenPiece {
  id: string;
  /** The part of the piece the code now running ticks into, innermost last. */
  ranges: Array<[number, number]>;
  /** The most done it has said. */
  done: number;
}

interface WorkLog {
  sink: (events: WorkEvent[]) => void;
  started: number;
  open: OpenPiece[];
  buffer: WorkEvent[];
  /** Ticks held back, the latest of each piece (and task) only. */
  held: Map<string, WorkEvent>;
  lastSent: number;
}

let log: WorkLog | null = null;

/** Runs `run` with `sink` hearing its work. A run already heard keeps its listener: the inner one is a part of it. */
export async function withWorkLog<T>(sink: ((events: WorkEvent[]) => void) | undefined, run: () => Promise<T>): Promise<T> {
  if (!sink || log) return run();
  const opened: WorkLog = { sink, started: clockMs(), open: [], buffer: [], held: new Map(), lastSent: -Infinity };
  log = opened;
  try {
    return await run();
  } finally {
    flush(opened);
    if (log === opened) log = null;
  }
}

/** Whether anyone is listening (to skip working out what only a message would carry). */
export function workHeard(): boolean {
  return log !== null;
}

function stamp(): number {
  return log ? Math.round((clockMs() - log.started) * 10) / 10 : 0;
}

function flush(target: WorkLog): void {
  if (!target.buffer.length && !target.held.size) return;
  const events = [...target.buffer, ...target.held.values()];
  target.buffer = [];
  target.held.clear();
  target.lastSent = clockMs();
  target.sink(events);
}

function send(event: WorkEvent): void {
  if (!log) return;
  // A piece's ticks go before what follows them (its end, or the next piece's start).
  log.buffer.push(...log.held.values());
  log.held.clear();
  log.buffer.push(event);
  flush(log);
}

function sendTick(key: string, event: WorkEvent): void {
  if (!log) return;
  log.held.set(key, event);
  if (clockMs() - log.lastSent >= TICK_INTERVAL_MS) flush(log);
}

/** The piece under way that new pieces belong to (its id), if any. */
function innermost(): OpenPiece | undefined {
  return log?.open[log.open.length - 1];
}

/** Plans a piece of the piece under way (or of the run); returns its id. */
export function declareWork(localId: string, kind: string, features?: WorkFeatures, options: { maybe?: boolean } = {}): string {
  const parent = innermost()?.id;
  const id = parent ? `${parent}/${localId}` : localId;
  if (!log) return id;
  send({ e: 'piece', at: stamp(), id, kind, ...(parent ? { parent } : {}), ...(options.maybe ? { maybe: true as const } : {}),
    ...(features && Object.keys(features).length ? { f: features } : {}) });
  return id;
}

/** A planned piece starts: pieces declared now belong to it, and ticks are its. */
export function beginWork(id: string): void {
  if (!log) return;
  send({ e: 'begin', at: stamp(), id });
  log.open.push({ id, ranges: [[0, 1]], done: 0 });
}

/** The piece is done (and any of its pieces still open with it). */
export function endWork(id: string): void {
  if (!log) return;
  const at = log.open.findIndex((piece) => piece.id === id);
  if (at >= 0) log.open.length = at;
  send({ e: 'end', at: stamp(), id });
}

/** A planned piece that will not run: not needed, or its answer is the last run's. */
export function skipWork(id: string, why: 'reused' | 'not-needed' = 'not-needed'): void {
  if (!log) return;
  send({ e: 'skip', at: stamp(), id, why });
}

/** Declares, begins and ends a piece around `run` (which may return a promise). */
export function inWork<T>(localId: string, kind: string, features: WorkFeatures | undefined, run: () => T): T {
  if (!log) return run();
  const id = declareWork(localId, kind, features);
  beginWork(id);
  let result: T;
  try {
    result = run();
  } catch (error) {
    endWork(id);
    throw error;
  }
  if (result instanceof Promise) return result.finally(() => endWork(id)) as T;
  endWork(id);
  return result;
}

/**
 * A tick's mark for a piece that stopped short of the work its model expects (a ceiling void too shallow for a unit's
 * ducts: none searched): its time says nothing of this computer's pace (autoRouteProgress.ts).
 */
export const WORK_CUT_MARK = 'cut';

/** The piece under way stopped short of the work it was expected to do (WORK_CUT_MARK). */
export function cutWork(): void {
  const piece = innermost();
  if (!log || !piece) return;
  // (Sent at once, not held with the ticks: the piece's next tick would take its place, and the mark be lost.)
  send({ e: 'tick', at: stamp(), id: piece.id, done: Math.round(piece.done * 10_000) / 10_000, mark: WORK_CUT_MARK });
}

/** How much of the piece under way is done, 0 to 1 of the part this code was given. */
export function tickWork(done: number, mark?: string): void {
  const piece = innermost();
  if (!log || !piece) return;
  const [from, to] = piece.ranges[piece.ranges.length - 1]!;
  const value = Math.max(piece.done, Math.min(1, from + Math.max(0, Math.min(1, done)) * (to - from)));
  piece.done = value;
  sendTick(piece.id, { e: 'tick', at: stamp(), id: piece.id, done: Math.round(value * 10_000) / 10_000, ...(mark ? { mark } : {}) });
}

/** Gives `run` the part [from, to] of what is left it, of the piece under way: its ticks 0 to 1 land there. */
export function workRange<T>(from: number, to: number, run: () => T): T {
  const piece = innermost();
  if (!log || !piece) return run();
  const [outerFrom, outerTo] = piece.ranges[piece.ranges.length - 1]!;
  const span = outerTo - outerFrom;
  const end = outerFrom + to * span;
  // (From no earlier than what the piece has said: the part before this one may have been widened into it.)
  piece.ranges.push([Math.min(end, Math.max(outerFrom + from * span, piece.done)), end]);
  try {
    return run();
  } finally {
    // (The whole of its part is done, whatever it ticked.)
    if (log && innermost() === piece) tickWork(1);
    piece.ranges.pop();
  }
}

/**
 * The part this code was given reaches further, to `to` of what that part was given out of: what was to follow it will
 * most likely not be done (a unit's second duct design, once its supply is laid whole). What is done stays where it is
 * and the ticks still to come take what the part now has left. Nothing where it reaches that far already, or where
 * this code was given no part.
 */
export function widenWorkRange(to: number): void {
  const piece = innermost();
  if (!log || !piece || piece.ranges.length < 2) return;
  const [from, until] = piece.ranges[piece.ranges.length - 1]!;
  const [outerFrom, outerTo] = piece.ranges[piece.ranges.length - 2]!;
  const wider = outerFrom + to * (outerTo - outerFrom);
  const at = Math.max(from, Math.min(until, piece.done));
  if (wider <= until || at >= until) return;
  // (The same share of the part done, at the same place: its start moves back as its end moves on.)
  const share = (at - from) / (until - from);
  piece.ranges[piece.ranges.length - 1] = [(at - share * wider) / (1 - share), wider];
}

/** How far one of a piece's tasks has got (tasks run at once: refrigerant starts). */
export function taskWork(id: string, task: number, completed: number, total: number, phase?: string, attempts?: number): void {
  if (!log) return;
  sendTick(`${id}#${task}`, { e: 'task', at: stamp(), id, task, completed, total, ...(phase ? { phase } : {}), ...(attempts !== undefined ? { attempts } : {}) });
}

/** Something learned that decides the work to come. */
export function factWork(name: string, value: number): void {
  if (!log) return;
  send({ e: 'fact', at: stamp(), name, value });
}

/**
 * How long each piece of an Auto route run is expected to take, and how likely the work only some runs do is: the
 * progress bar's model (autoRouteProgress.ts reads it; autoRouteWork.ts says what the pieces are).
 *
 * Times are milliseconds on the reference computer (the benchmark laptop: Chrome, a production build, on its
 * charger). A run learns its own computer's pace from the pieces it finishes, so only the ratios between pieces have
 * to be right. Work done again in the same run (the drainage-first comparison, a duct pass with units turned, a
 * second refrigerant round) is expected from what the first time took.
 *
 * Fitted on 214 recorded runs of the 77 benchmark requests (November 2026; the medians of ratios, robust to the
 * few pieces that take ten times what their numbers suggest). The times of one kind of piece spread widely for the
 * same numbers (a 7-unit drain pass took 2 to 16 s), which is why each piece also says how far it has got.
 * docs/hvac-auto-route-progress.md says how to record and fit them again when the engine gets faster or slower.
 */
import type { WorkFeatures } from './autoRouteWork';

/** A piece as the model sees it. */
export interface ModelPiece {
  id: string;
  kind: string;
  f: WorkFeatures;
  maybe: boolean;
  parent: string | null;
  children: readonly string[];
}

/** What the model may look at besides the piece: the run's facts, and what its other pieces are or took. */
export interface ModelContext {
  fact(name: string): number | undefined;
  piece(id: string): ModelPiece | undefined;
  /** How long a finished piece took, in reference ms (its time on this computer over the run's pace). Null: not finished. */
  tookMs(id: string): number | null;
  /** The expected time of another piece (reference ms). */
  expectMs(id: string): number;
  /** Reference ms of work the run has done so far. */
  doneMs(): number;
}

/** The fitted numbers. */
export const WORK_MODEL = {
  /** From the click to the run's first word: the worker starting. */
  startupMs: 40,
  turns: { base: 2.4, perUnit: 20 },
  /** One unit's duct design: base + perTerminal × terminals^power for each service, times the shape's factor. */
  ductUnit: { base: 20, perTerminal: 286.5, power: 1.8, laterUnit: 0, shape: { 1: 1.58, 2: 0.39, 3: 0.32, 4: 1.05 } as Record<number, number> },
  /**
   * ... a service of more terminals than the tree router takes (ZONED_ABOVE_TERMINALS), laid by its zoned designs:
   * base + perTerminal × terminals, times the shape's. Fitted on five big rooms (19 November: 24 to 60 terminals, the
   * reference laptop's 6 to 43 s); their times vary three times over for the same count (a zone that fails and is
   * tried again, a hall's long mains), so the bar leans on the zones' own ticks (tickCurves, trust) as they come.
   */
  ductUnitZoned: { base: 8000, perTerminal: 350, shape: { 1: 1, 2: 1, 3: 1, 4: 1 } as Record<number, number> },
  /** One round of refrigerant starts: base + perUnit × units^power; with fewer workers than starts, a little more. */
  refRound: { base: 20, perUnit: 446, power: 1.4, perExtraWave: 0.3 },
  refFinish: { base: 28, perUnit: 9 },
  condEnv: { base: 7.3, perElement: 0.28 },
  /** A drain pass: base + perUnit × units^power (units counted to at most `unitsCap`); none to do with no termination. */
  condPass: { base: 1, perUnit: 8.07, power: 3, unitsCap: 12 },
  condBuild: { base: 0.5, perUnit: 1.06 },
  audit: { base: 0.5, perElement: 6.9 },
  finish: { base: 0.5, perElement: 0.073 },
  /** A parent's own work besides its pieces. */
  overhead: { ducts: 1, 'duct-pass': 5, refrigerant: 4, 'ref-system': 4, condensate: 2, 'drainage-first': 0 } as Record<string, number>,
  /** Work done again, against what it took the first time: in the drainage-first comparison (drains first: no refrigerant to keep off). */
  repeatDrainageFirst: { condensate: 0.08, 'cond-env': 0.04, 'cond-pass': 0.36, 'cond-build': 0.33, refrigerant: 0.91, 'ref-system': 0.99,
    'ref-round': 0.98, 'ref-finish': 0.53, audit: 0.62 } as Record<string, number>,
  /** ... with units turned (the duct pass again, unit by unit). */
  repeatTurned: { 'duct-pass': 1.06, 'duct-unit': 1.05 } as Record<string, number>,
  /** ... a refrigerant round after the first (its spare start often under way already), the drains' second pass. */
  repeatAgain: { 'left-out': 0.43, 'stacked-left-out': 0.43, stacked: 1, under: 1.13, round: 0.92 } as Record<string, number>,
  /**
   * What a piece's ticks say against the share of its time really gone (points [said, time], in between straight):
   * a duct design says its blocks by its terminals, but its candidate layouts take longer than that says.
   */
  tickCurves: {
    'duct-unit': [[0, 0], [0.05, 0.136], [0.15, 0.182], [0.25, 0.357], [0.35, 0.357], [0.45, 0.45], [0.55, 0.557], [0.65, 0.608], [0.75, 0.815],
      [0.85, 0.855], [0.95, 0.992], [1, 1]],
    'cond-pass': [[0, 0], [0.05, 0.154], [0.15, 0.309], [0.25, 0.309], [0.35, 0.309], [0.55, 0.531], [0.75, 0.682], [1, 1]],
    // The slowest start of a round (the round ends with it): its units connected against its time; its seed takes long.
    'ref-start': [[0, 0], [0.2, 0.43], [0.4, 0.5], [0.6, 0.56], [0.8, 0.75], [1, 0.87]],
    // A zoned unit's duct design (zonedUnit): its zones say each as it is laid (to 0.75), then its zoned designs'
    // sizing and feasibility rounds (to 0.9); the five big rooms' median.
    'duct-unit-zoned': [[0, 0], [0.05, 0.038], [0.15, 0.114], [0.25, 0.196], [0.35, 0.3], [0.45, 0.403], [0.55, 0.642], [0.65, 0.754],
      [0.75, 0.863], [0.8, 0.901], [0.85, 0.957], [0.9, 0.978], [0.95, 1], [1, 1]],
  } as Record<string, ReadonlyArray<readonly [number, number]>>,
  /** Of a refrigerant start: the share of its time refining what it attached (the rest attaching units). */
  refRefineShare: 0.01,
  /** A start's units against its time: the share of its attaching done is (connected / total)^this. */
  refAttachPower: 0.7,
  /**
   * How the pace is learned (reference ms of work each prior is worth: the computer's from earlier runs, or 1; each
   * kind's on a drawing, against the computer's), and from how much of a piece under way it counts.
   */
  pace: { machineWeightMs: 4800, kindWeightMs: 1000, fromDone: 0.2 },
  /**
   * A piece past what was expected of it: the share of the time since its last word still taken to be left; and the
   * least share of its expected time a piece under way is taken to have left.
   */
  overdue: { share: 0.7, leastShareLeft: 0.03 },
  /**
   * How far a piece's own word on how far it has got is trusted against its expected length, by kind (0: not at all;
   * it counts more as the piece nears its end). A refrigerant start says its units, but its last unit and its
   * refining can take longer than all the others. A zoned unit's zones say each as it is laid, where its expected
   * length is the roughest of all: its word counts twice (tuned on the five big rooms).
   */
  trust: { 'duct-unit': 1, 'duct-unit-zoned': 2, 'cond-pass': 0.5, 'ref-round': 0.5, other: 1 } as Record<string, number>,
  /**
   * The bar toward the estimate: how soon it catches up when behind (ms, its time constant), and its pace when ahead,
   * against its own (it goes on, slower, until the run catches up).
   */
  bar: { catchUpMs: 1500, aheadPace: 0.25 },
  likelihood: {
    /**
     * The drainage-first comparison, before the run shows more. It always runs with no gully or with "Lowest cost"
     * (rules below); with pipes already drawn it ran in 8 of 8 recorded runs; otherwise in 12 of 74.
     */
    drainageFirst: 0.25,
    drainageFirstWithPipes: 0.9,
    /** ... once the drains are clean (no hop, all connected): 1 of 31. Not clean: 33 of 33. */
    drainageFirstCleanDrains: 0.03,
    /** ... the last run on this drawing ran it (or not). */
    previousDrainageFirst: 0.9,
    ductTurned: 0.16,
    ductTurnedAgain: 0.02,
    ductSecond: 0.02,
    /** A refrigerant round from the units the first left out: 39 of 64; under the ducts: 24 of 72. */
    refLeftOut: 0.55,
    refStacked: 0.3,
    refStackedLeftOut: 0.5,
    refUnder: 0.25,
    refStackedAfterLeftOut: 0.5,
    refUnderAfterLeftOut: 0.5,
    /** Any round after the first, once a start of the first has connected every unit. */
    refAfterAllConnected: 0.03,
    /** The drains' pass round low bodies: 36 of 90. */
    condRound: 0.5,
    unturned: 0.005,
    alternateAudit: 0.88,
  },
};

const M = WORK_MODEL;
const n = (f: WorkFeatures, key: string, fallback = 0) => (Number.isFinite(f[key]) ? f[key]! : fallback);
export const localOf = (id: string) => id.slice(id.lastIndexOf('/') + 1);

/**
 * A service with more terminals than this is laid by zoned designs (the duct design's GROUPED_MAX_TERMINALS, in
 * optimizer/steinerArborescence.ts): its time, and how its ticks follow it, are its own (ductUnitZoned, tickCurves).
 */
export const ZONED_ABOVE_TERMINALS = 16;

/** Whether a duct design's pieces (its features) are a zoned unit's. */
function zonedUnit(f: WorkFeatures): boolean {
  return n(f, 'supply') > ZONED_ABOVE_TERMINALS || n(f, 'return') > ZONED_ABOVE_TERMINALS;
}

/** The kind a piece's ticks are read as (tickCurves, trust): a zoned unit's duct design is its own. */
export function modelKindOf(kind: string, f?: WorkFeatures): string {
  return kind === 'duct-unit' && f && zonedUnit(f) ? 'duct-unit-zoned' : kind;
}

function ductUnitMs(supply: number, ret: number, shape: number, index: number): number {
  // (A zoned service's shape factor is its own: rectangular throughout it is not the small units' 1.58 times as long.)
  const service = (terminals: number) => (terminals > ZONED_ABOVE_TERMINALS
    ? (M.ductUnitZoned.base + M.ductUnitZoned.perTerminal * terminals) * (M.ductUnitZoned.shape[shape] ?? 1)
    : terminals > 0 ? (M.ductUnit.base + M.ductUnit.perTerminal * terminals ** M.ductUnit.power) * (M.ductUnit.shape[shape] ?? 1) : 0);
  return (service(supply) + service(ret)) * (1 + M.ductUnit.laterUnit * index);
}

function refRoundMs(units: number, starts: number, workers: number): number {
  const waves = Math.ceil(Math.max(1, starts) / Math.max(1, workers));
  return (M.refRound.base + M.refRound.perUnit * Math.max(1, units) ** M.refRound.power) * (1 + M.refRound.perExtraWave * (waves - 1));
}

function condPassMs(units: number, sinks: number): number {
  if (sinks <= 0 || units <= 0) return 2;
  return M.condPass.base + M.condPass.perUnit * Math.min(units, M.condPass.unitsCap) ** M.condPass.power;
}

/**
 * The piece this one does again, in the same run: the baseline step a drainage-first piece repeats, the as-placed
 * duct pass a turned pass repeats (unit by unit), a refrigerant round after the first, the drains' second pass.
 */
export function counterpartOf(piece: Pick<ModelPiece, 'id' | 'kind'>): string | null {
  const { id } = piece;
  if (id.includes('drainage-first/')) return id.replace('drainage-first/', '');
  if (/\/turned(-again)?(\/|$)/.test(id)) return id.replace(/\/turned(-again)?(\/|$)/, '/as-placed$2');
  if (id.includes('/second/')) return id.replace('/second/', '/');
  if (piece.kind === 'ref-round' && !id.endsWith('/first')) return id.replace(/[^/]+$/, 'first');
  if (piece.kind === 'cond-pass' && id.endsWith('/round')) return id.replace(/round$/, 'over');
  return null;
}

/** What doing a piece again takes, against the first time. */
function repeatFactor(piece: Pick<ModelPiece, 'id' | 'kind'>): number {
  if (piece.id.includes('drainage-first/')) return M.repeatDrainageFirst[piece.kind] ?? 1;
  if (/\/turned(-again)?(\/|$)/.test(piece.id) || piece.id.includes('/second/')) return M.repeatTurned[piece.kind] ?? 1;
  return M.repeatAgain[localOf(piece.id)] ?? 1;
}

/** The expected time of a piece with no pieces of its own planned yet (reference ms). */
export function expectedOwnMs(piece: ModelPiece, context: ModelContext): number {
  // (A replay that knows each piece's time, to measure the bar apart from the model: never sent by a run.)
  if (Number.isFinite(piece.f.knownMs)) return piece.f.knownMs!;
  const counterpart = counterpartOf(piece);
  if (counterpart) {
    const took = context.tookMs(counterpart);
    if (took !== null) return took * repeatFactor(piece);
  }
  const f = piece.f;
  switch (piece.kind) {
    case 'turns': return M.turns.base + M.turns.perUnit * n(f, 'cassettes');
    case 'ducts': {
      // Before the queue is known: the terminals shared out among the ducted units in scope.
      const units = Math.max(1, n(f, 'selectedUnits', n(f, 'ducted', 1)));
      let total = (M.overhead.ducts ?? 0) + (M.overhead['duct-pass'] ?? 0);
      for (let index = 0; index < units; index += 1) total += ductUnitMs(n(f, 'supply') / units, n(f, 'return') / units, n(f, 'shape', 1), index);
      return total;
    }
    case 'duct-pass': {
      const parent = piece.parent ? context.piece(piece.parent) : undefined;
      if (localOf(piece.id) === 'second' && parent) {
        // Boxed-in units first: the first pass's units again.
        return parent.children.filter((id) => context.piece(id)?.kind === 'duct-unit').reduce((sum, id) => sum + (context.tookMs(id) ?? context.expectMs(id)), 0);
      }
      if (counterpart) return context.expectMs(counterpart) * repeatFactor(piece);
      // As placed, before its units are known: the duct step's estimate from the drawing.
      return parent ? Math.max(50, expectedOwnMs(parent, context) - (M.overhead.ducts ?? 0)) : 1000;
    }
    case 'duct-unit': return ductUnitMs(n(f, 'supply'), n(f, 'return'), n(f, 'shape', 1), n(f, 'index'));
    case 'refrigerant': {
      if (counterpart) return context.expectMs(counterpart) * repeatFactor(piece);
      const units = Math.max(1, n(f, 'selected', n(f, 'indoor', 1)));
      return (M.overhead.refrigerant ?? 0) + (M.overhead['ref-system'] ?? 0) + refRoundMs(units, Math.min(3, units), n(f, 'workers', 4))
        + M.refFinish.base + M.refFinish.perUnit * units;
    }
    case 'ref-system': {
      const units = Math.max(1, n(f, 'units', 1));
      return (M.overhead['ref-system'] ?? 0) + refRoundMs(units, Math.min(3, units), 4) + M.refFinish.base + M.refFinish.perUnit * units;
    }
    case 'ref-round': return refRoundMs(n(f, 'units', 1), n(f, 'starts', 1), n(f, 'workers', 4));
    case 'ref-finish': return M.refFinish.base + M.refFinish.perUnit * n(f, 'units', 1);
    case 'condensate': {
      if (counterpart) return context.expectMs(counterpart) * repeatFactor(piece);
      const units = Math.max(1, n(f, 'indoor', 1));
      return (M.overhead.condensate ?? 0) + M.condEnv.base + M.condEnv.perElement * n(f, 'elements') * 4 + condPassMs(units, n(f, 'gullies', 1))
        + M.condBuild.base + M.condBuild.perUnit * units;
    }
    case 'cond-env': return M.condEnv.base + M.condEnv.perElement * n(f, 'elements');
    case 'cond-pass': return condPassMs(n(f, 'units', 1), n(f, 'sinks', 1));
    case 'cond-build': return M.condBuild.base + M.condBuild.perUnit * n(f, 'units', 1);
    case 'audit': return M.audit.base + M.audit.perElement * n(f, 'elements');
    case 'drainage-first': {
      const near = (local: string) => (piece.parent ? `${piece.parent}/${local}` : local);
      const again = (local: string, kind: string) => (context.tookMs(near(local)) ?? context.expectMs(near(local))) * (M.repeatDrainageFirst[kind] ?? 1);
      return (M.overhead['drainage-first'] ?? 0) + again('condensate', 'condensate') + again('refrigerant', 'refrigerant')
        + again('audit', 'audit') * M.likelihood.alternateAudit;
    }
    case 'unturned': return Math.max(500, context.doneMs());
    case 'finish': {
      const answer = context.fact('answer-elements');
      return M.finish.base + M.finish.perElement * (answer ?? n(f, 'elements') * 0.6);
    }
    default: return 100;
  }
}

/**
 * The share of a piece's time gone when its ticks say `said` of it is done (tickCurves; as said for other kinds). A
 * zoned unit's duct design (its features) follows its own curve.
 */
export function tickTime(kind: string, said: number, f?: WorkFeatures): number {
  const curve = M.tickCurves[modelKindOf(kind, f)];
  if (!curve) return said;
  for (let index = 1; index < curve.length; index += 1) {
    const [x1, y1] = curve[index]!;
    if (said > x1) continue;
    const [x0, y0] = curve[index - 1]!;
    return x1 > x0 ? y0 + ((said - x0) * (y1 - y0)) / (x1 - x0) : y1;
  }
  return 1;
}

/** The work a parent does besides its pieces (reference ms). */
export function overheadMs(kind: string): number {
  return M.overhead[kind] ?? 0;
}

/** How likely a piece is to run (1 for any piece not `maybe`). */
export function likelihoodOf(piece: ModelPiece, context: ModelContext): number {
  if (!piece.maybe) return 1;
  const L = M.likelihood;
  const local = localOf(piece.id);
  switch (piece.kind) {
    case 'drainage-first': {
      const decided = context.fact('drainage-first');
      if (decided !== undefined) return decided ? 1 : 0;
      // Settled before anything is routed, or as soon as the run shows it.
      if (context.fact('objective-cost') === 1) return 1;
      if (context.fact('gullies') === 0) return 1;
      if ((context.fact('refrigerant-left-out') ?? 0) > 0) return 1;
      const unconnected = context.fact('drains-unconnected');
      const hops = context.fact('drain-hops');
      if ((unconnected ?? 0) > 0 || (hops ?? 0) > 0) return 1;
      if (unconnected !== undefined && hops !== undefined) return L.drainageFirstCleanDrains;
      const previous = context.fact('previous-drainage-first');
      if (previous !== undefined) return previous ? L.previousDrainageFirst : 1 - L.previousDrainageFirst;
      // Pipes already drawn (a network kept, edited, or put in by hand): the drains have more to keep off.
      const steps = (local: string) => context.piece(piece.parent ? `${piece.parent}/${local}` : local);
      const pipes = steps('condensate')?.f.pipes ?? steps('refrigerant')?.f.pipes ?? 0;
      return pipes > 0 ? L.drainageFirstWithPipes : L.drainageFirst;
    }
    case 'duct-pass': return local === 'turned' ? L.ductTurned : local === 'turned-again' ? L.ductTurnedAgain : L.ductSecond;
    case 'ref-round': {
      // (A start of the first round has already connected every unit: none is left out to start from.)
      if (context.fact(`all-connected:${piece.parent ?? ''}`) === 1) return L.refAfterAllConnected;
      const leftOut = context.fact('ref-first-left-out');
      if (leftOut === 0) return 0;
      const known = leftOut !== undefined;
      if (local === 'left-out') return known ? 1 : L.refLeftOut;
      if (local === 'stacked') return known ? L.refStackedAfterLeftOut : L.refStacked;
      if (local === 'stacked-left-out') return L.refStackedLeftOut * (known ? L.refStackedAfterLeftOut : L.refStacked);
      return known ? L.refUnderAfterLeftOut : L.refUnder;
    }
    case 'cond-pass': return L.condRound;
    case 'unturned': return L.unturned;
    case 'audit': return L.alternateAudit;
    default: return 0.5;
  }
}

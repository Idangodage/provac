/**
 * Put it right: after an Auto route that left something undone, the drawing is changed as the run's own advice says
 * (putRightFixes.ts) and everything is laid again, round after round while each round lays more, until nothing is left
 * undone, nothing more helps, or the time allowed is up.
 *
 * The rounds run in a workspace (drawingWorkspace.ts):
 *  - on a copy of the drawing (tryFixesOnCopy): quietly, nobody sees the drawing change; the review offers what they
 *    found once it is tried, and Accept makes the same commands again on the drawing as ONE undo step ("Put it
 *    right"), the routes laid on the copy its preview (acceptTestedFixes);
 *  - on the drawing itself (putItRight): every change goes in as it is made; at the end the changes kept are ONE undo
 *    step, its last round's run is the preview. Cancel, while it works, puts the drawing back as it was at the click.
 * Either way a round that does not help is taken back, and Apply joins the services to that same step. Discard takes
 * the step back.
 */
import { useSmartDrawingStore, type HvacDrawingSnapshot } from '../../../../store';
import type { HvacElement } from '../../../../types';
import {
  cancelAutoRoute,
  cancelQuietAutoRoute,
  currentAutoRouteSignatures,
  foldNextApplyInto,
  isAutoRouteRunning,
  lastAutoRouteRunOptions,
  onAutoRouteCancel,
  onAutoRouteDiscard,
  runAutoRouteOnCopy,
  runAutoRouteRound,
  runAutoRouteTrial,
  runAutoRouteWholeTrial,
  sameAutoRouteSignatures,
  setAutoRouteStage,
  showAutoRoutePreview,
  type QuietProgress,
} from '../autoRouteController';
import { useCondensatePreviewStore, type AutoRouteSignatures } from '../condensate/condensatePreviewStore';
import { isCondensateGully } from '../condensate/condensateTypes';
import { servingUnits } from '../duct/ductAirSystems';
import { applyDuctProposal } from '../duct/ductAutoRoute';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import { copyWorkspace, liveWorkspace, replayOnDrawing, type DrawingWorkspace, type WorkspaceCommand } from './drawingWorkspace';
import { applyPutRightFixes, type CeilingChoice, type PutRightChange, type PutRightChangeKind } from './putRightFixes';
import { moveTerminalsForDucts, type DuctTrial } from './putRightMoves';
import { problemsByUnit, putRightProblems, putRightScore, scoreImproves } from './putRightProblems';
import { usePutRightStore, type PutRightOutcome } from './putRightStore';
import { relayoutRoomsForDucts } from './putRightRoomLayout';
import { moveUnitsForServices, type WholeTrial } from './putRightUnitMoves';

/** The kinds of change applyPutRightFixes can make again one by one (`only`); moves are tried before they are made. */
const FIX_KINDS: ReadonlySet<PutRightChangeKind> = new Set(['raise', 'lower-ceiling', 'seat', 'reassign', 'turn', 'add-terminals', 'ceiling-return', 'pump', 'add-outdoor', 'add-drain',
  'rebuild', 'more-time']);
/** Every kind of change the rounds make: the fixes, and the moves (each place tried first). */
export const ALL_CHANGE_KINDS: ReadonlySet<PutRightChangeKind> = new Set([...FIX_KINDS, 'move-terminal', 'relay-terminals', 'move-unit']);
/** What the card's ceiling buttons let Put it right change: the void's depth, and the terminals then seated in the ceiling. */
export const CEILING_KINDS: ReadonlySet<PutRightChangeKind> = new Set(['raise', 'lower-ceiling', 'seat']);

/**
 * What the drawing lacks that no change Put it right makes can stand in for: an outdoor unit for refrigerant left
 * undone, a floor gully or drain point for drains left undone (null: nothing).
 */
export function missingEquipment(result: UnifiedAutoRouteResult, scene: readonly HvacElement[]): string | null {
  const notes: string[] = [];
  const refrigerantOpen = Boolean(result.refrigerant?.unconnectedIndoorIds.length) || (result.blockingIssues ?? []).some((message) => /refrigerant route/i.test(message));
  if (refrigerantOpen && !scene.some((element) => element.type === 'outdoor-unit')) notes.push('the drawing has no outdoor unit for the refrigerant: add one, then route again');
  const drainOpen = (result.condensate?.perUnit ?? []).some((unit) => unit.status === 'infeasible' || unit.status === 'skipped')
    || (result.blockingIssues ?? []).some((message) => /drain route/i.test(message));
  if (drainOpen && !scene.some(isCondensateGully)) notes.push('the drawing has no floor gully or drain point for the drains: add one, then route again');
  return notes.length ? notes.join('; ') : null;
}

/** The undo step Put it right's changes make (Apply joins its services to it). */
export const PUT_IT_RIGHT_STEP = 'Put it right';
/** Rounds at most: each one a whole run. */
const MAX_ROUNDS = 6;
/** The time allowed for all of it (ms). */
const TIME_ALLOWED_MS = 5 * 60_000;

function drawingNow(): HvacDrawingSnapshot {
  const state = useSmartDrawingStore.getState();
  return { hvacElements: state.hvacElements, buildingParts: state.buildingParts, walls: state.walls, rooms: state.rooms };
}

/** Whether the drawing is still the one Put it right left (rooms aside: they are detected again after a restore). */
const sameDrawing = (a: HvacDrawingSnapshot, b: HvacDrawingSnapshot) => a.hvacElements === b.hvacElements && a.buildingParts === b.buildingParts && a.walls === b.walls;

/** Whether Put it right has something to do for `result`: something left undone, and a run to repeat. */
export function canPutRight(result: UnifiedAutoRouteResult | null): boolean {
  return Boolean(result && lastAutoRouteRunOptions() && putRightProblems(result).length);
}

/**
 * Whether a round that replaces ducts or gives a unit more terminals costs what there was: a unit it is for left with
 * no layout, or a terminal without the duct it had (the drawing's, or the run's before). Such a round is no gain,
 * whatever its score says.
 */
export function costsDucts(changes: readonly PutRightChange[], was: { scene: readonly HvacElement[]; result: UnifiedAutoRouteResult },
  now: { scene: readonly HvacElement[]; result: UnifiedAutoRouteResult }): boolean {
  const risky = changes.filter((change) => change.kind === 'rebuild' || change.key.startsWith('assign:'));
  if (!risky.length) return false;
  const designed = new Set((now.result.ducts?.units ?? []).flatMap((unit) => (unit.status === 'designed' ? [unit.unitId] : [])));
  if (risky.some((change) => change.unitIds.some((id) => !designed.has(id)))) return true;
  const after = servingUnits(applyDuctProposal(now.scene, now.result.ducts ?? null));
  return [...servingUnits(applyDuctProposal(was.scene, was.result.ducts ?? null)).keys()].some((id) => !after.has(id));
}

/** How the rounds lay and try: the drawing's own runs, or quiet runs on a copy. */
interface RoundRunners {
  /** One whole run of the workspace's drawing (`words`: what the bar says): its result, or why the rounds stop. */
  layAgain(words: string): Promise<{ result: UnifiedAutoRouteResult; signatures: AutoRouteSignatures } | 'stop'>;
  trial: DuctTrial;
  wholeTrial: WholeTrial;
  /** Whether a round taken back is restored (not after a cancel, nor once the drawing changed under it). */
  mayRestore(): boolean;
  cancelled(): boolean;
}

/** What the rounds found: the best run, the changes kept for it, and why they stopped. */
export interface FixRoundsOutcome {
  best: UnifiedAutoRouteResult;
  bestSignatures: AutoRouteSignatures;
  kept: PutRightChange[];
  rounds: number;
  stoppedBecause: string | null;
  log: string[];
}

/** The rounds (see above) in `ws`, from `start`. */
async function fixRounds(start: UnifiedAutoRouteResult, startSignatures: AutoRouteSignatures, ws: DrawingWorkspace, runners: RoundRunners, options: {
  deadline: number; maxRounds: number; ceiling?: CeilingChoice; kinds?: ReadonlySet<PutRightChangeKind>; say: (stage: string) => void;
}): Promise<FixRoundsOutcome> {
  const { say, deadline, maxRounds } = options;
  const fixOptions = { workspace: ws, ...(options.ceiling ? { ceiling: options.ceiling } : {}), ...(options.kinds ? { kinds: options.kinds } : {}) };
  let best = start;
  let bestSignatures = startSignatures;
  let bestScore = putRightScore(start);
  const kept: PutRightChange[] = [];
  // (Judged against the drawing and the run the rounds began from: a later round cannot lose what an earlier kept.)
  const origin = { scene: ws.drawing().hvacElements, result: start };
  const improves = (result: UnifiedAutoRouteResult, made: readonly PutRightChange[]) => scoreImproves(putRightScore(result), bestScore)
    && !costsDucts([...kept, ...made], origin, { scene: ws.drawing().hvacElements, result });
  const tried = new Set<string>();
  let rounds = 0;
  let stoppedBecause: string | null = null;
  const log: string[] = [];
  const undone = (result: UnifiedAutoRouteResult) => putRightScore(result).open;
  const layAgain = (words: string) => {
    rounds += 1;
    return runners.layAgain(`round ${rounds}: ${words}`);
  };
  while (putRightProblems(best).length) {
    if (rounds >= maxRounds) { stoppedBecause = `it stopped after ${maxRounds} rounds`; break; }
    if (Date.now() > deadline) { stoppedBecause = 'the time allowed ran out'; break; }
    const before = ws.mark();
    // The run's own advice first; then the terminals no duct reaches moved, each place tried first (where the kinds
    // allowed take moves: all of them, unless the card's buttons or another way to try name only some).
    let changes = applyPutRightFixes(best, tried, say, fixOptions);
    const kinds = options.kinds;
    if (!changes.length && (!kinds || kinds.has('move-terminal') || kinds.has('relay-terminals'))) {
      const moved = await moveTerminalsForDucts(best, tried, { say, trial: runners.trial, deadline, workspace: ws });
      if (moved === 'stop' || runners.cancelled()) break;
      changes = moved;
    }
    // Then the units whose own place is the cause moved (and turned) in their rooms, each place tried first.
    if (!changes.length && (!kinds || kinds.has('move-unit'))) {
      const moved = await moveUnitsForServices(best, tried, { say, ductTrial: runners.trial, wholeTrial: runners.wholeTrial, deadline, workspace: ws });
      if (moved === 'stop' || runners.cancelled()) break;
      changes = moved;
    }
    // Where neither local nudges nor ±3 m unit shifts laid a room's ductwork, propose and test a coordinated full-room MEP layout.
    if (!changes.length && (!kinds || kinds.has('relay-terminals'))) {
      const relaid = await relayoutRoomsForDucts(best, tried, {
        say,
        ductTrial: runners.trial,
        deadline,
        workspace: ws,
        allowMoveUnit: !kinds || kinds.has('move-unit'),
        allowAddTerminals: !kinds || kinds.has('add-terminals'),
      });
      if (relaid === 'stop' || runners.cancelled()) break;
      changes = relaid;
    }
    if (!changes.length) { stoppedBecause = 'nothing more it can change'; break; }
    let laid = await layAgain('laying everything again');
    if (laid === 'stop') {
      if (runners.mayRestore()) ws.restore(before);
      break;
    }
    log.push(`round ${rounds}: ${changes.map((change) => change.key).join(', ')} -> ${undone(laid.result)} undone (was ${undone(best)})`);
    let made = changes;
    if (!improves(laid.result, made)) {
      // The round laid no more as a whole: taken back, and what to try instead laid again, the likeliest first:
      // the changes of the units it put right (none of a unit it left worse); else, of several changes, each alone
      // (two changes for one unit can undo each other: a roof raised under its own return through the ceiling).
      // Its fixes are not made again either way: the rounds go on with what is left to try.
      const was = problemsByUnit(best);
      const now = problemsByUnit(laid.result);
      const better = (unitId: string) => (now.get(unitId) ?? 0) < (was.get(unitId) ?? 0);
      const worse = (unitId: string) => (now.get(unitId) ?? 0) > (was.get(unitId) ?? 0);
      const fixes = changes.filter((change) => FIX_KINDS.has(change.kind));
      const helped = fixes.filter((change) => change.unitIds.some(better) && !change.unitIds.some(worse));
      ws.restore(before);
      stoppedBecause = 'its last changes laid no more';
      const retries = helped.length && helped.length < changes.length ? [helped]
        : !helped.length && fixes.length > 1 ? fixes.map((change) => [change]) : [];
      let improved = false;
      let stop = false;
      for (const subset of retries) {
        if (rounds >= maxRounds || Date.now() > deadline) break;
        const again = applyPutRightFixes(best, tried, say, { ...fixOptions, only: new Set(subset.map((change) => change.key)) });
        if (!again.length) continue;
        laid = await layAgain(subset.length === 1 ? `laying everything again with only: ${subset[0]!.title}` : 'laying everything again, with only the changes that helped');
        if (laid === 'stop') {
          if (runners.mayRestore()) ws.restore(before);
          stop = true;
          break;
        }
        log.push(`round ${rounds}: only ${again.map((change) => change.key).join(', ')} -> ${undone(laid.result)} undone`);
        if (improves(laid.result, again)) {
          made = again;
          improved = true;
          break;
        }
        ws.restore(before);
      }
      if (stop) break;
      if (!improved || laid === 'stop') continue;
    }
    stoppedBecause = null;
    best = laid.result;
    bestSignatures = laid.signatures;
    bestScore = putRightScore(laid.result);
    kept.push(...made);
  }
  return { best, bestSignatures, kept, rounds, stoppedBecause, log };
}

/**
 * Puts the open preview's drawing right on the drawing itself (see above). Resolves with what it did (null: it did
 * not start, or was cancelled). `ceiling`: how a void too shallow is put right (default: the slab or roof raised);
 * `kinds`: only changes of these kinds (no moves either).
 */
export async function putItRight(options: { timeAllowedMs?: number; maxRounds?: number; ceiling?: CeilingChoice; kinds?: ReadonlySet<PutRightChangeKind> } = {}): Promise<PutRightOutcome | null> {
  // (A fix being tried on a copy gives way.)
  cancelQuietAutoRoute();
  const preview = useCondensatePreviewStore.getState();
  const start = preview.unified;
  const startSignatures = preview.signatures;
  if (!start || !startSignatures || isAutoRouteRunning() || usePutRightStore.getState().running) return null;
  if (!lastAutoRouteRunOptions()) {
    preview.setMessage('Run Auto route first.');
    return null;
  }
  const startedAt = Date.now();
  const atClick = drawingNow();
  const settingsAtClick = useSmartDrawingStore.getState().ductSettings;
  const restoreSettings = () => {
    if (useSmartDrawingStore.getState().ductSettings !== settingsAtClick) useSmartDrawingStore.setState({ ductSettings: settingsAtClick });
  };
  let cancelled = false;
  let drawingChanged = false;
  let stopError: string | null = null;
  const stopHearing = onAutoRouteCancel(() => { cancelled = true; });
  usePutRightStore.getState().begin();
  // The old preview off the plan while it works; the bar says what it is doing.
  preview.setUnified(null, null);
  setAutoRouteStage('Put it right · reading what was left undone');
  const say = (stage: string) => setAutoRouteStage(`Put it right · ${stage}`);
  const runners: RoundRunners = {
    async layAgain(words) {
      const changed = drawingNow();
      const outcome = await runAutoRouteRound(`Put it right · ${words}`);
      if (cancelled || 'cancelled' in outcome) { cancelled = true; return 'stop'; }
      if (!sameDrawing(drawingNow(), changed)) { drawingChanged = true; return 'stop'; }
      if ('error' in outcome) { stopError = outcome.error; return 'stop'; }
      return outcome;
    },
    async trial(scene, unitId, terminalIds, words) {
      const outcome = await runAutoRouteTrial(scene, unitId, terminalIds, `Put it right · ${words}`);
      if (cancelled || 'cancelled' in outcome) { cancelled = true; return 'stop'; }
      if ('error' in outcome) return null;
      return outcome.result.ducts?.units.find((unit) => unit.unitId === unitId) ?? null;
    },
    async wholeTrial(scene, words) {
      const outcome = await runAutoRouteWholeTrial(scene, `Put it right · ${words}`);
      if (cancelled || 'cancelled' in outcome) { cancelled = true; return 'stop'; }
      return 'error' in outcome ? null : outcome.result;
    },
    mayRestore: () => !cancelled && !drawingChanged,
    cancelled: () => cancelled,
  };
  let rounds: FixRoundsOutcome;
  try {
    rounds = await fixRounds(start, startSignatures, liveWorkspace(), runners, {
      deadline: startedAt + (options.timeAllowedMs ?? TIME_ALLOWED_MS), maxRounds: options.maxRounds ?? MAX_ROUNDS, say,
      ...(options.ceiling ? { ceiling: options.ceiling } : {}), ...(options.kinds ? { kinds: options.kinds } : {}),
    });
  } finally {
    stopHearing();
  }
  const { best, bestSignatures, kept, log } = rounds;
  const stoppedBecause = stopError ?? rounds.stoppedBecause;
  const seconds = Math.round((Date.now() - startedAt) / 100) / 10;
  const store = useSmartDrawingStore.getState();
  const latest = useCondensatePreviewStore.getState();

  if (cancelled) {
    // The drawing as it was at the click (its duct settings too), and the run it had.
    store.restoreDrawing(atClick);
    restoreSettings();
    usePutRightStore.getState().end(null);
    showAutoRoutePreview(start, startSignatures);
    latest.setMessage('Put it right cancelled: the drawing is as it was.');
    return null;
  }
  if (drawingChanged) {
    // Someone changed the drawing meanwhile: everything kept as it is (one undo takes back both), no preview.
    if (kept.length) store.saveToHistory(PUT_IT_RIGHT_STEP);
    setAutoRouteStage(null);
    usePutRightStore.getState().end(null);
    latest.setMessage('The drawing changed while Put it right worked: it stopped. Run Auto route again.');
    return null;
  }
  // What nothing it moves could give: an outdoor unit, a drain point.
  const missing = missingEquipment(best, store.hvacElements);
  const outcome: PutRightOutcome = { result: best, changes: kept, stillOpen: putRightProblems(best), rounds: rounds.rounds, seconds,
    stoppedBecause: putRightProblems(best).length ? missing ?? stoppedBecause : null, log };
  if (!kept.length) {
    store.restoreDrawing(atClick);
    restoreSettings();
    showAutoRoutePreview(start, startSignatures);
    usePutRightStore.getState().end({ ...outcome, result: start });
    return outcome;
  }
  store.saveToHistory(PUT_IT_RIGHT_STEP);
  foldNextApplyInto(PUT_IT_RIGHT_STEP);
  showAutoRoutePreview(best, bestSignatures);
  usePutRightStore.getState().end(outcome);
  return outcome;
}

/** Fixes found on a copy of the drawing: what the rounds found there, the commands that made it, and the drawing they began from. */
export interface TestedFixes extends FixRoundsOutcome {
  /** The commands made on the copy, in order: Accept makes them again on the drawing. */
  commands: WorkspaceCommand[];
  /** The drawing the copy was taken from (a change since makes the test stale). */
  from: HvacDrawingSnapshot;
  /** The run the copy began from. */
  start: UnifiedAutoRouteResult;
  seconds: number;
  /** Stopped before it was done (the user ran something, or the drawing changed). */
  cancelled: boolean;
}

/**
 * Put it right's rounds on a copy of the drawing, quietly (see above): the drawing, the preview and the bar are left
 * as they are; `progress` hears how far each run is and what it is doing. `stale`: whether the drawing changed since
 * (the rounds then stop). Null where there is nothing to try.
 */
export async function tryFixesOnCopy(start: UnifiedAutoRouteResult, startSignatures: AutoRouteSignatures, options: {
  progress: QuietProgress; stale: () => boolean; ceiling?: CeilingChoice; kinds?: ReadonlySet<PutRightChangeKind>; timeAllowedMs?: number; maxRounds?: number;
}): Promise<TestedFixes | null> {
  if (!lastAutoRouteRunOptions() || !putRightProblems(start).length) return null;
  const startedAt = Date.now();
  const from = drawingNow();
  const ws = copyWorkspace(from);
  let cancelled = false;
  const say = (words: string) => options.progress({ fraction: 0, timeLeftMs: null, stage: words });
  const stopped = () => cancelled || options.stale();
  const runners: RoundRunners = {
    async layAgain(words) {
      if (stopped()) { cancelled = true; return 'stop'; }
      const outcome = await runAutoRouteOnCopy(ws.drawing(), words, options.progress);
      if ('cancelled' in outcome || stopped()) { cancelled = true; return 'stop'; }
      if ('error' in outcome) return 'stop';
      return outcome;
    },
    async trial(scene, unitId, terminalIds, words) {
      if (stopped()) { cancelled = true; return 'stop'; }
      const outcome = await runAutoRouteTrial(scene, unitId, terminalIds, words, { drawing: ws.drawing(), progress: options.progress });
      if ('cancelled' in outcome || stopped()) { cancelled = true; return 'stop'; }
      if ('error' in outcome) return null;
      return outcome.result.ducts?.units.find((unit) => unit.unitId === unitId) ?? null;
    },
    async wholeTrial(scene, words) {
      if (stopped()) { cancelled = true; return 'stop'; }
      const outcome = await runAutoRouteWholeTrial(scene, words, { drawing: ws.drawing(), progress: options.progress });
      if ('cancelled' in outcome || stopped()) { cancelled = true; return 'stop'; }
      return 'error' in outcome ? null : outcome.result;
    },
    mayRestore: () => true,
    cancelled: stopped,
  };
  const rounds = await fixRounds(start, startSignatures, ws, runners, {
    deadline: startedAt + (options.timeAllowedMs ?? TIME_ALLOWED_MS), maxRounds: options.maxRounds ?? MAX_ROUNDS, say,
    ...(options.ceiling ? { ceiling: options.ceiling } : {}), ...(options.kinds ? { kinds: options.kinds } : {}),
  });
  return { ...rounds, commands: ws.commands(), from, start, seconds: Math.round((Date.now() - startedAt) / 100) / 10, cancelled };
}

/**
 * Accepts fixes tried on a copy: their commands made again on the drawing as ONE undo step, and the routes laid on the
 * copy its preview (where the drawing is now what the copy was; else it is laid again, once). Resolves with whether
 * it was accepted (false: the drawing changed since the test, or there was nothing to accept).
 */
export async function acceptTestedFixes(tested: TestedFixes): Promise<boolean> {
  if (!tested.kept.length || !tested.commands.length || !sameDrawing(drawingNow(), tested.from)) return false;
  cancelQuietAutoRoute();
  if (isAutoRouteRunning()) return false;
  const store = useSmartDrawingStore.getState();
  const startedAt = Date.now();
  usePutRightStore.getState().begin();
  replayOnDrawing(tested.commands);
  store.saveToHistory(PUT_IT_RIGHT_STEP);
  foldNextApplyInto(PUT_IT_RIGHT_STEP);
  let result = tested.best;
  let signatures = tested.bestSignatures;
  if (!sameAutoRouteSignatures(currentAutoRouteSignatures(), tested.bestSignatures)) {
    // (The drawing came out other than the copy, in a detail the routes read: they are laid on it again, once.)
    const laid = await runAutoRouteRound('Laying the fix');
    if ('result' in laid) {
      result = laid.result;
      signatures = laid.signatures;
    }
  }
  showAutoRoutePreview(result, signatures);
  const open = putRightProblems(result);
  usePutRightStore.getState().end({
    result, changes: tested.kept, stillOpen: open, rounds: tested.rounds, seconds: Math.round(tested.seconds * 10 + (Date.now() - startedAt) / 100) / 10,
    stoppedBecause: open.length ? missingEquipment(result, useSmartDrawingStore.getState().hvacElements) ?? tested.stoppedBecause : null, log: tested.log,
  });
  return true;
}

/** Stops Put it right while it works (the drawing goes back as it was at the click). */
export function cancelPutRight(): void {
  cancelAutoRoute();
}

/** Discard of a preview Put it right left: its step taken back (it never comes back with Redo). */
function takeBackChanges(): void {
  const outcome = usePutRightStore.getState().outcome;
  if (!outcome) return;
  usePutRightStore.getState().clear();
  if (!outcome.changes.length) return;
  // (Duct settings a change set are not in the drawing's undo steps: put back as they were.)
  for (const change of [...outcome.changes].reverse()) if (change.settingsBefore) useSmartDrawingStore.getState().setDuctSettings(change.settingsBefore);
  const state = useSmartDrawingStore.getState();
  const newest = state.history[state.historyIndex];
  if (newest?.action !== PUT_IT_RIGHT_STEP || state.historyIndex !== state.history.length - 1) {
    // (Edited since: the fix is under that edit, never taken back over it, and never kept without a word.)
    if (outcome.changes.some((change) => !change.settingsBefore) && state.history.slice(0, state.historyIndex + 1).some((step) => step.action === PUT_IT_RIGHT_STEP)) {
      useCondensatePreviewStore.getState().setMessage('Routes discarded. The fix stays, under your later edit: press Undo until it is gone to take it back.');
    }
    return;
  }
  state.undo();
  useSmartDrawingStore.setState((current) => ({ history: current.history.slice(0, current.historyIndex + 1), canRedo: false }));
  useCondensatePreviewStore.getState().setMessage('The fix is taken back: the drawing is as it was.');
}

onAutoRouteDiscard(takeBackChanges);
// Ducts a fix took out are never left out with no routes in their place: a run over them that ends with none
// (cancelled, failed) takes the fix back, as Discard does.
useCondensatePreviewStore.subscribe((state, previous) => {
  if (!previous.running || state.running || state.unified) return;
  const { running, outcome } = usePutRightStore.getState();
  if (!running && outcome?.changes.some((change) => change.kind === 'rebuild')) takeBackChanges();
});
// An Apply keeps the changes (its step holds them with the services): nothing left to take back.
useCondensatePreviewStore.subscribe((state, previous) => {
  if (state.applied && state.applied !== previous.applied) usePutRightStore.getState().clear();
});

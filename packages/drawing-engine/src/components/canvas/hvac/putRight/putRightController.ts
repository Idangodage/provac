/**
 * Put it right: after an Auto route that left something undone, one click changes the drawing as the run's own
 * advice says (putRightFixes.ts) and lays everything again, round after round while each round lays more, until
 * nothing is left undone, nothing more helps, or the time allowed is up.
 *
 * Every change goes into the drawing as it is made, without an undo step of its own; a round that does not help is
 * taken back. At the end the changes kept are ONE undo step ("Put it right"), its last round's run is the preview,
 * and Apply joins its services to that same step. Discard takes the step back; Cancel, while it works, puts the
 * drawing back as it was at the click.
 */
import { useSmartDrawingStore, type HvacDrawingSnapshot } from '../../../../store';
import type { HvacElement } from '../../../../types';
import {
  cancelAutoRoute,
  foldNextApplyInto,
  isAutoRouteRunning,
  lastAutoRouteRunOptions,
  onAutoRouteCancel,
  onAutoRouteDiscard,
  runAutoRouteRound,
  runAutoRouteTrial,
  runAutoRouteWholeTrial,
  setAutoRouteStage,
  showAutoRoutePreview,
} from '../autoRouteController';
import { useCondensatePreviewStore, type AutoRouteSignatures } from '../condensate/condensatePreviewStore';
import { isCondensateGully } from '../condensate/condensateTypes';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import { applyPutRightFixes, type CeilingChoice, type PutRightChange, type PutRightChangeKind } from './putRightFixes';
import { moveTerminalsForDucts, type DuctTrial } from './putRightMoves';
import { problemsByUnit, putRightProblems, putRightScore, scoreImproves } from './putRightProblems';
import { usePutRightStore, type PutRightOutcome } from './putRightStore';
import { moveUnitsForServices, type WholeTrial } from './putRightUnitMoves';

/** The kinds of change applyPutRightFixes can make again one by one (`only`); moves are tried before they are made. */
const FIX_KINDS: ReadonlySet<PutRightChangeKind> = new Set(['raise', 'lower-ceiling', 'seat', 'reassign', 'turn', 'add-terminals', 'ceiling-return', 'pump']);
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
 * Puts the open preview's drawing right (see above). Resolves with what it did (null: it did not start, or was
 * cancelled). `ceiling`: how a void too shallow is put right (default: the slab or roof raised); `kinds`: only changes
 * of these kinds (the card's ceiling buttons: no moves either).
 */
export async function putItRight(options: { timeAllowedMs?: number; maxRounds?: number; ceiling?: CeilingChoice; kinds?: ReadonlySet<PutRightChangeKind> } = {}): Promise<PutRightOutcome | null> {
  const preview = useCondensatePreviewStore.getState();
  const start = preview.unified;
  const startSignatures = preview.signatures;
  if (!start || !startSignatures || isAutoRouteRunning() || usePutRightStore.getState().running) return null;
  if (!lastAutoRouteRunOptions()) {
    preview.setMessage('Run Auto route first.');
    return null;
  }
  const startedAt = Date.now();
  const deadline = startedAt + (options.timeAllowedMs ?? TIME_ALLOWED_MS);
  const maxRounds = options.maxRounds ?? MAX_ROUNDS;
  const atClick = drawingNow();
  let cancelled = false;
  const stopHearing = onAutoRouteCancel(() => { cancelled = true; });
  usePutRightStore.getState().begin();
  // The old preview off the plan while it works; the bar says what it is doing.
  preview.setUnified(null, null);
  setAutoRouteStage('Put it right · reading what was left undone');

  let best = start;
  let bestSignatures = startSignatures;
  let bestScore = putRightScore(start);
  const kept: PutRightChange[] = [];
  const tried = new Set<string>();
  let rounds = 0;
  let stoppedBecause: string | null = null;
  let drawingChanged = false;
  const log: string[] = [];
  const undone = (result: UnifiedAutoRouteResult) => putRightScore(result).open;
  const say = (stage: string) => setAutoRouteStage(`Put it right · ${stage}`);
  /** One round's run of the drawing as changed: its result, or why the rounds stop. */
  const layAgain = async (words: string): Promise<{ result: UnifiedAutoRouteResult; signatures: AutoRouteSignatures } | 'stop'> => {
    rounds += 1;
    const changed = drawingNow();
    const outcome = await runAutoRouteRound(`Put it right · round ${rounds}: ${words}`);
    if (cancelled || 'cancelled' in outcome) { cancelled = true; return 'stop'; }
    if (!sameDrawing(drawingNow(), changed)) { drawingChanged = true; return 'stop'; }
    if ('error' in outcome) { stoppedBecause = outcome.error; return 'stop'; }
    return outcome;
  };
  /** A try of one unit's ducts in a scene of its own (the drawing left as it is). */
  const trial: DuctTrial = async (scene, unitId, terminalIds, words) => {
    const outcome = await runAutoRouteTrial(scene, unitId, terminalIds, `Put it right · ${words}`);
    if (cancelled || 'cancelled' in outcome) { cancelled = true; return 'stop'; }
    if ('error' in outcome) return null;
    return outcome.result.ducts?.units.find((unit) => unit.unitId === unitId) ?? null;
  };
  /** A try of the whole drawing as a scene would make it. */
  const wholeTrial: WholeTrial = async (scene, words) => {
    const outcome = await runAutoRouteWholeTrial(scene, `Put it right · ${words}`);
    if (cancelled || 'cancelled' in outcome) { cancelled = true; return 'stop'; }
    return 'error' in outcome ? null : outcome.result;
  };
  try {
    while (putRightProblems(best).length) {
      if (rounds >= maxRounds) { stoppedBecause = `it stopped after ${maxRounds} rounds`; break; }
      if (Date.now() > deadline) { stoppedBecause = 'the time allowed ran out'; break; }
      const before = drawingNow();
      // The run's own advice first; then the terminals no duct reaches moved, each place tried first.
      const fixOptions = { ...(options.ceiling ? { ceiling: options.ceiling } : {}), ...(options.kinds ? { kinds: options.kinds } : {}) };
      let changes = applyPutRightFixes(best, tried, say, fixOptions);
      if (!changes.length && !options.kinds) {
        const moved = await moveTerminalsForDucts(best, tried, { say, trial, deadline });
        if (moved === 'stop' || cancelled) {
          cancelled = true;
          break;
        }
        changes = moved;
      }
      // Then the units whose own place is the cause moved (and turned) in their rooms, each place tried first.
      if (!changes.length && !options.kinds) {
        const moved = await moveUnitsForServices(best, tried, { say, ductTrial: trial, wholeTrial, deadline });
        if (moved === 'stop' || cancelled) {
          cancelled = true;
          break;
        }
        changes = moved;
      }
      if (!changes.length) { stoppedBecause = 'nothing more it can change'; break; }
      let laid = await layAgain('laying everything again');
      if (laid === 'stop') {
        if (!cancelled && !drawingChanged) useSmartDrawingStore.getState().restoreDrawing(before);
        break;
      }
      log.push(`round ${rounds}: ${changes.map((change) => change.key).join(', ')} -> ${undone(laid.result)} undone (was ${undone(best)})`);
      let made = changes;
      if (!scoreImproves(putRightScore(laid.result), bestScore)) {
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
        useSmartDrawingStore.getState().restoreDrawing(before);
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
            if (!cancelled && !drawingChanged) useSmartDrawingStore.getState().restoreDrawing(before);
            stop = true;
            break;
          }
          log.push(`round ${rounds}: only ${again.map((change) => change.key).join(', ')} -> ${undone(laid.result)} undone`);
          if (scoreImproves(putRightScore(laid.result), bestScore)) {
            made = again;
            improved = true;
            break;
          }
          useSmartDrawingStore.getState().restoreDrawing(before);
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
  } finally {
    stopHearing();
  }
  const seconds = Math.round((Date.now() - startedAt) / 100) / 10;
  const store = useSmartDrawingStore.getState();
  const latest = useCondensatePreviewStore.getState();

  if (cancelled) {
    // The drawing as it was at the click, and the run it had.
    store.restoreDrawing(atClick);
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
  const outcome: PutRightOutcome = { result: best, changes: kept, stillOpen: putRightProblems(best), rounds, seconds,
    stoppedBecause: putRightProblems(best).length ? missing ?? stoppedBecause : null, log };
  if (!kept.length) {
    store.restoreDrawing(atClick);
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
  const state = useSmartDrawingStore.getState();
  const newest = state.history[state.historyIndex];
  if (newest?.action !== PUT_IT_RIGHT_STEP || state.historyIndex !== state.history.length - 1) return;
  state.undo();
  useSmartDrawingStore.setState((current) => ({ history: current.history.slice(0, current.historyIndex + 1), canRedo: false }));
  useCondensatePreviewStore.getState().setMessage('Put it right discarded: the drawing is as it was.');
}

onAutoRouteDiscard(takeBackChanges);
// An Apply keeps the changes (its step holds them with the services): nothing left to take back.
useCondensatePreviewStore.subscribe((state, previous) => {
  if (state.applied && state.applied !== previous.applied) usePutRightStore.getState().clear();
});

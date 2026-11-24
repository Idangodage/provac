/**
 * The review's fixes, tried before they are offered: as soon as an Auto route leaves something undone, Put it right's
 * rounds run on a copy of the drawing (tryFixesOnCopy), quietly, while the review shows what is wrong; the card then
 * offers what they found as the recommended fix, with what its test showed (testedVerdict: all routed and no faults,
 * all routed with faults left, or some still open), and Accept makes it so at once. Then the
 * other way is tried and offered beside it where it lays as much: the ceiling lowered where the slab or roof was
 * raised (or raised where it was lowered), else the rounds again without the recommended fix's main change (otherWay).
 * Of a slab raised and a ceiling lowered, the cheaper to build is tried first, and the cheapest that routes everything
 * is the recommended one (ceilingWays.ts).
 *
 * The test stops when the drawing changes, when the user runs anything, or when the preview goes; a test the drawing
 * has moved on from is stale (the card says to route again).
 */
import { create } from 'zustand';

import { useSmartDrawingStore, type HvacDrawingSnapshot } from '../../../../store';
import { cancelQuietAutoRoute } from '../autoRouteController';
import { useCondensatePreviewStore, type AutoRouteSignatures } from '../condensate/condensatePreviewStore';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import { lowerOption } from './ceilingOptions';
import { firstCeilingWay, isCeilingWay, recommendedFirst } from './ceilingWays';
import { acceptTestedFixes, ALL_CHANGE_KINDS, canPutRight, tryFixesOnCopy, type TestedFixes } from './putRightController';
import type { CeilingChoice, PutRightChange, PutRightChangeKind } from './putRightFixes';
import { putRightProblems, putRightScore, scoreImproves } from './putRightProblems';
import { usePutRightStore } from './putRightStore';

export type FixTestStatus = 'idle' | 'testing' | 'done' | 'stale';

export interface FixTestProgress {
  fraction: number;
  timeLeftMs: number | null;
  stage: string;
}

interface FixTesterState {
  status: FixTestStatus;
  /** The failed run the fixes are for. */
  forResult: UnifiedAutoRouteResult | null;
  progress: FixTestProgress | null;
  /** What testing found first (Put it right's own way): the recommended fix. */
  recommended: TestedFixes | null;
  /** The other way, where one lays as much (the ceiling lowered instead of the slab raised, a unit moved instead of turned). */
  alternative: TestedFixes | null;
  /** Testing the other way now. */
  testingAlternative: boolean;
  /** The other way was tested, and none lays as much. */
  noAlternative: boolean;
  accepting: boolean;
  set: (patch: Partial<Omit<FixTesterState, 'set'>>) => void;
}

export const useFixTesterStore = create<FixTesterState>()((set) => ({
  status: 'idle', forResult: null, progress: null, recommended: null, alternative: null, testingAlternative: false, noAlternative: false, accepting: false,
  set: (patch) => set(patch),
}));

/** Changes nothing else can stand in for: what the drawing lacks, and time. */
const NO_OTHER_WAY: ReadonlySet<PutRightChangeKind> = new Set(['add-outdoor', 'add-drain', 'more-time']);

/**
 * The other way to try beside `kept` (the recommended fix), null where there is none: the ceiling lowered for a slab
 * or roof raised (`lowerable`: it can come down that far), else the rounds without its main change (the first that is
 * more than seating; moving terminals and laying them out again count as one). It has the time the recommended fix had:
 * less, and whether another option is found would hang on how fast the computer is.
 */
export function otherWay(kept: readonly PutRightChange[], lowerable: boolean): { kinds: ReadonlySet<PutRightChangeKind>; ceiling?: CeilingChoice } | null {
  const raised = kept.some((change) => change.kind === 'raise');
  const main = raised ? 'raise' : (kept.find((change) => change.kind !== 'seat') ?? kept[0])?.kind;
  if (!main || NO_OTHER_WAY.has(main) || (raised && !lowerable)) return null;
  const kinds = new Set(ALL_CHANGE_KINDS);
  kinds.delete(main);
  if (main === 'move-terminal' || main === 'relay-terminals') {
    kinds.delete('move-terminal');
    kinds.delete('relay-terminals');
  }
  return raised ? { kinds, ceiling: 'lower' } : { kinds };
}

/** A void too shallow put right by its ceiling lowered, the slab or roof left where it is. */
const LOWERED: { kinds: ReadonlySet<PutRightChangeKind>; ceiling: CeilingChoice } = {
  kinds: new Set([...ALL_CHANGE_KINDS].filter((kind) => kind !== 'raise')), ceiling: 'lower',
};

/** Counts tests: a test's answer is kept only while it is the newest. */
let testSerial = 0;
/** The runs fixes were tried for already (a result tested once is not tested again). */
const testedResults = new WeakSet<UnifiedAutoRouteResult>();

function drawingNow(): HvacDrawingSnapshot {
  const state = useSmartDrawingStore.getState();
  return { hvacElements: state.hvacElements, buildingParts: state.buildingParts, walls: state.walls, rooms: state.rooms };
}
const sameDrawing = (a: HvacDrawingSnapshot, b: HvacDrawingSnapshot) => a.hvacElements === b.hvacElements && a.buildingParts === b.buildingParts && a.walls === b.walls;

/** Stops a test that is running, and forgets what was found (the preview went, or another run began). */
export function stopFixTesting(): void {
  testSerial += 1;
  cancelQuietAutoRoute();
  useFixTesterStore.getState().set({ status: 'idle', forResult: null, progress: null, recommended: null, alternative: null, testingAlternative: false, noAlternative: false, accepting: false });
}

/** Whether a test of `tested`'s kind lays everything. */
export const routesEverything = (tested: TestedFixes | null) => Boolean(tested && tested.kept.length && !putRightProblems(tested.best).length);

/** What a test showed: all routed and no fault ('clean'), all routed but with faults, or something still open. */
export function testedVerdict(tested: TestedFixes | null): 'clean' | 'faults' | 'open' {
  if (!tested || !routesEverything(tested)) return 'open';
  return tested.best.routeFaults?.length ? 'faults' : 'clean';
}

/** Tries the fixes for `result` on a copy of the drawing (see above). */
export async function startFixTesting(result: UnifiedAutoRouteResult, signatures: AutoRouteSignatures): Promise<void> {
  if (!canPutRight(result)) return;
  testSerial += 1;
  const serial = testSerial;
  testedResults.add(result);
  const store = useFixTesterStore.getState();
  store.set({ status: 'testing', forResult: result, progress: { fraction: 0, timeLeftMs: null, stage: 'Looking for a fix' }, recommended: null, alternative: null, testingAlternative: false, noAlternative: false, accepting: false });
  const from = drawingNow();
  const current = () => serial === testSerial;
  const stale = () => !current() || !sameDrawing(drawingNow(), from);
  const progress = (reading: FixTestProgress) => {
    if (current()) useFixTesterStore.getState().set({ progress: reading });
  };
  // A void too shallow: the cheaper way to build is tried first, the ceiling lowered where that is the one.
  const rates = () => useSmartDrawingStore.getState().ductSettings;
  const lowerFirst = firstCeilingWay(result, from, rates()) === 'lower';
  const tested = await tryFixesOnCopy(result, signatures, { progress, stale, ...(lowerFirst ? LOWERED : {}) });
  if (!current()) return;
  if (!tested || tested.cancelled) {
    useFixTesterStore.getState().set({ status: stale() ? 'stale' : 'done', progress: null });
    return;
  }
  // (One that leaves something open is not recommended before the slab or roof raised is tried too.)
  const waits = lowerFirst && !routesEverything(tested);
  if (!waits) useFixTesterStore.getState().set({ status: 'done', progress: null, recommended: tested });
  // The other way. For a void too shallow: the ceiling lowered instead, where it can come down that far.
  const ceilingUnits = (result.ducts?.units ?? []).filter((unit) => unit.ceiling && unit.status !== 'designed');
  const lowerable = ceilingUnits.some((unit) => lowerOption(useSmartDrawingStore.getState(), {
    unitId: unit.unitId, terminalIds: unit.terminalIds ?? [], soffitMm: unit.ceiling!.soffitMm, neededSoffitMm: unit.ceiling!.neededSoffitMm ?? unit.ceiling!.soffitMm,
    floorAtTerminals: unit.ceiling!.floorAtTerminals,
  }).option);
  const other: { kinds?: ReadonlySet<PutRightChangeKind>; ceiling?: CeilingChoice } | null = lowerFirst ? {} : otherWay(tested.kept, lowerable);
  if (!other) return;
  if (!waits) useFixTesterStore.getState().set({ testingAlternative: true });
  const second = await tryFixesOnCopy(result, signatures, { progress: waits ? progress : () => undefined, stale, ...other });
  if (!current()) return;
  const finished = second !== null && !second.cancelled;
  // Of a slab raised and a ceiling lowered, both tried, the cheapest that routes everything is the recommended one.
  const ceilingWays = lowerFirst || other.ceiling === 'lower';
  const secondFirst = finished && ceilingWays && second.kept.length > 0 && recommendedFirst(tested, second, rates()) > 0;
  const recommended = secondFirst ? second : tested;
  const alternative = secondFirst ? tested : second;
  const offered = finished && alternative!.kept.length > 0 && !scoreImproves(putRightScore(recommended.best), putRightScore(alternative!.best));
  useFixTesterStore.getState().set({
    ...(waits ? { status: !finished && stale() ? 'stale' as const : 'done' as const, progress: null } : {}),
    testingAlternative: false, recommended, alternative: offered ? alternative : null, noAlternative: finished && !offered,
  });
}

/** Accepts a tested fix (the recommended one, or the other): the drawing changed as on the copy, its routes the preview. */
export async function acceptFix(which: 'recommended' | 'alternative'): Promise<boolean> {
  const state = useFixTesterStore.getState();
  const tested = which === 'recommended' ? state.recommended : state.alternative;
  if (!tested || state.accepting) return false;
  testSerial += 1;
  cancelQuietAutoRoute();
  state.set({ accepting: true, testingAlternative: false });
  const accepted = await acceptTestedFixes(tested);
  useFixTesterStore.getState().set({ accepting: false, ...(accepted ? { status: 'idle', recommended: null, alternative: null, forResult: null } : { status: 'stale' }) });
  // Still something left (a fix that put right part of it): the next fix is looked for at once.
  const { unified, signatures } = useCondensatePreviewStore.getState();
  if (accepted && unified && signatures && putRightProblems(unified).length && !testedResults.has(unified)) void startFixTesting(unified, signatures);
  return accepted;
}

// A run that leaves something undone is tested at once; the tests stop when the preview goes or the drawing changes.
useCondensatePreviewStore.subscribe((state, previous) => {
  if (state.unified === previous.unified && state.running === previous.running) return;
  if (!state.unified) {
    if (previous.unified) stopFixTesting();
    return;
  }
  if (state.running || state.unified === previous.unified) return;
  const putRight = usePutRightStore.getState();
  if (putRight.running || testedResults.has(state.unified) || !state.signatures) return;
  if (!putRightProblems(state.unified).length) {
    if (useFixTesterStore.getState().status !== 'idle') stopFixTesting();
    return;
  }
  void startFixTesting(state.unified, state.signatures);
});
useSmartDrawingStore.subscribe((state, previous) => {
  const tester = useFixTesterStore.getState();
  // The rates edited while the card is open: of a slab raised and a ceiling lowered, the one now cheaper is recommended.
  if (state.ductSettings !== previous.ductSettings && tester.status === 'done' && !tester.accepting && tester.recommended && tester.alternative
    && isCeilingWay(tester.recommended.kept) && isCeilingWay(tester.alternative.kept) && recommendedFirst(tester.recommended, tester.alternative, state.ductSettings) > 0) {
    tester.set({ recommended: tester.alternative, alternative: tester.recommended });
  }
  if (state.hvacElements === previous.hvacElements && state.buildingParts === previous.buildingParts && state.walls === previous.walls) return;
  if (tester.status === 'done' && tester.recommended && !tester.accepting && !sameDrawing(drawingNow(), tester.recommended.from)) {
    tester.set({ status: 'stale' });
  }
});

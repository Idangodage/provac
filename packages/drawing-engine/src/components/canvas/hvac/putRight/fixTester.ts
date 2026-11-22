/**
 * The review's fixes, tried before they are offered: as soon as an Auto route leaves something undone, Put it right's
 * rounds run on a copy of the drawing (tryFixesOnCopy), quietly, while the review shows what is wrong; the card then
 * offers what they found as the recommended fix ("Tested: everything routed"), and Accept makes it so at once. Where a
 * void too shallow was put right by raising the slab or roof, lowering the ceiling instead is tried next and offered
 * as the other option.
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
import { acceptTestedFixes, canPutRight, CEILING_KINDS, tryFixesOnCopy, type TestedFixes } from './putRightController';
import { putRightProblems } from './putRightProblems';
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
  /** The other way, where there is one (the ceiling lowered instead of the slab raised). */
  alternative: TestedFixes | null;
  /** Testing the other way now. */
  testingAlternative: boolean;
  accepting: boolean;
  set: (patch: Partial<Omit<FixTesterState, 'set'>>) => void;
}

export const useFixTesterStore = create<FixTesterState>()((set) => ({
  status: 'idle', forResult: null, progress: null, recommended: null, alternative: null, testingAlternative: false, accepting: false,
  set: (patch) => set(patch),
}));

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
  useFixTesterStore.getState().set({ status: 'idle', forResult: null, progress: null, recommended: null, alternative: null, testingAlternative: false, accepting: false });
}

/** Whether a test of `tested`'s kind lays everything. */
export const routesEverything = (tested: TestedFixes | null) => Boolean(tested && tested.kept.length && !putRightProblems(tested.best).length);

/** Tries the fixes for `result` on a copy of the drawing (see above). */
export async function startFixTesting(result: UnifiedAutoRouteResult, signatures: AutoRouteSignatures): Promise<void> {
  if (!canPutRight(result)) return;
  testSerial += 1;
  const serial = testSerial;
  testedResults.add(result);
  const store = useFixTesterStore.getState();
  store.set({ status: 'testing', forResult: result, progress: { fraction: 0, timeLeftMs: null, stage: 'Looking for a fix' }, recommended: null, alternative: null, testingAlternative: false, accepting: false });
  const from = drawingNow();
  const current = () => serial === testSerial;
  const stale = () => !current() || !sameDrawing(drawingNow(), from);
  const progress = (reading: FixTestProgress) => {
    if (current()) useFixTesterStore.getState().set({ progress: reading });
  };
  const recommended = await tryFixesOnCopy(result, signatures, { progress, stale });
  if (!current()) return;
  if (!recommended || recommended.cancelled) {
    useFixTesterStore.getState().set({ status: stale() ? 'stale' : 'done', progress: null, recommended: recommended && !recommended.cancelled ? recommended : null });
    return;
  }
  useFixTesterStore.getState().set({ status: 'done', progress: null, recommended });
  // The other way for a void too shallow: the ceiling lowered instead, where it can come down that far.
  const raised = recommended.kept.find((change) => change.kind === 'raise');
  if (!raised) return;
  const ceilingUnits = (result.ducts?.units ?? []).filter((unit) => unit.ceiling && unit.status !== 'designed');
  const lowerable = ceilingUnits.some((unit) => lowerOption(useSmartDrawingStore.getState(), {
    unitId: unit.unitId, terminalIds: unit.terminalIds ?? [], soffitMm: unit.ceiling!.soffitMm, neededSoffitMm: unit.ceiling!.neededSoffitMm ?? unit.ceiling!.soffitMm,
    floorAtTerminals: unit.ceiling!.floorAtTerminals,
  }).option);
  if (!lowerable) return;
  useFixTesterStore.getState().set({ testingAlternative: true });
  const alternative = await tryFixesOnCopy(result, signatures, { progress: () => undefined, stale, ceiling: 'lower', kinds: CEILING_KINDS });
  if (!current()) return;
  useFixTesterStore.getState().set({ testingAlternative: false, alternative: alternative && !alternative.cancelled && alternative.kept.length ? alternative : null });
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
  if (state.hvacElements === previous.hvacElements && state.buildingParts === previous.buildingParts && state.walls === previous.walls) return;
  const tester = useFixTesterStore.getState();
  if (tester.status === 'done' && tester.recommended && !tester.accepting && !sameDrawing(drawingNow(), tester.recommended.from)) {
    tester.set({ status: 'stale' });
  }
});

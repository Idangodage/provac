/**
 * Auto route for every ticked service: generate off-thread → preview on the
 * board → Apply (ONE undo step for ducts + refrigerant + condensate + approved
 * refrigerant hops) or Discard. Results computed against a drawing that has
 * since changed are refused.
 */

import { resolveBuilding } from '../../../building/buildingModel';
import { unitFits, type UnitFit } from '../../../building/unitFit';
import { useSmartDrawingStore, type DrawingState, type HvacDrawingSnapshot } from '../../../store';
import type { HvacElement } from '../../../types';
import type { ManufacturerRuleProfile } from '../../../vrf/rules';

import { autoRouteSourceSignature, prepareAutoRouteCommand } from './autoRouteCommand';
import { incompleteServiceRouteRefusal, leftOutParts, partialApplyRefusal, withDuctLeftOutReasons, withInsulationChoices } from './autoRouteCompleteness';
import { effectiveAutoRouteSettings, type AutoRouteCostRates } from './autoRouteEvaluation';
import { createAutoRouteProgress } from './autoRouteProgress';
import { routingBuildingOf, withBuildingLevels } from './buildingRoutingState';
import { condensateSourceSignature, prepareCondensateCommand, type CondensateCommandSource } from './condensate/condensateCommand';
import { useCondensatePreviewStore, type AutoRouteSignatures } from './condensate/condensatePreviewStore';
import { buildRefrigerantHopUpdates } from './condensate/refrigerantHopProposal';
import { drawingBuildingRouting } from './drawingBuilding';
import { isAirSystemUnit } from './duct/airSystemUnits';
import { DEFAULT_AUTO_DUCT_SHAPE, terminalSpigotUpdates, type AutoDuctShape } from './duct/ductAutoLayout';
import { ductSourceSignature } from './duct/ductAutoRoute';
import { ductWallInputs } from './duct/ductBuilding';
import type { DuctDesignSettings } from './duct/ductSettings';
import type { FanSpeed } from './duct/ductSizing';
import { stampDesignedAt } from './duct/ductSizingRecord';
import { isDuctTerminalElement } from './duct/ductTerminals';
import { useTerminalProposalStore } from './duct/terminalProposalStore';
import { poolSizeFor } from './parallel/workerPool';
import { withRouteFaults } from './routeFaultAudit';
import { faultCount } from './routeFaults';
import { applyServiceRouteCommand, serviceRouteCommitIssues } from './serviceRouteValidation';
import {
  foldRefrigerantHopUpdates,
  planUnifiedAutoRoute,
  runWorkOutline,
  unitTurnCommandUpdates,
  wantsDucts,
  type AutoRouteServices,
  type AutoRouteStepMemo,
  type HvacElementUpdate,
  type UnifiedAutoRouteProgress,
  type UnifiedAutoRouteResult,
} from './unifiedAutoRoute';
import type { UnifiedAutoRouteRequest, UnifiedAutoRouteResponse } from './unifiedAutoRouteProtocol';
import { autoTurnSettingsOf } from './unitOrientation';

export interface AutoRouteRunOptions {
  services: AutoRouteServices;
  scope: 'drawing' | 'selection';
  profile?: ManufacturerRuleProfile;
  objective?: 'balanced' | 'cost' | 'fewest-fittings';
  rates?: AutoRouteCostRates;
  rebuildExisting?: boolean;
  /** Duct design: trunk shape, the units' fan speed, and whether ducts already on a collar are replaced. */
  duct?: { shape: AutoDuctShape; fanSpeed: FanSpeed; rebuildExisting: boolean };
  /** Scripted checks: no worker pool, every task in the run's own worker, and nothing taken from the last run (the same answers, more slowly). */
  inlineTasks?: boolean;
  /**
   * Keep every service inside the ceiling void of the drawing's building (its roof, slab and ceilings); absent: the
   * drawing's choice (Building settings, on unless turned off). Without building parts there is nothing to keep to,
   * and the drawing routes as it always has.
   */
  insideBuilding?: boolean;
}

let activeWorker: Worker | null = null;
/** The run in that worker is a quiet one (a fix tried on a copy of the drawing): the user's runs stop it, and the toolbar is not busy. */
let activeQuiet = false;
/** The run waiting for its answer, told when it is cancelled (its worker stops and answers nothing). */
let pendingCancel: (() => void) | null = null;
/** The last run's steps: the next run takes from them whatever has not changed. */
let lastSteps: AutoRouteStepMemo | null = null;
/** The options the last run was asked with (the toolbar's): Put it right's rounds route with them. */
let lastRunOptions: AutoRouteRunOptions | null = null;
/** Put it right's undo step: the next Apply joins it (the changes and the services one step), while it is the newest. */
let applyFoldsInto: string | null = null;
/** Hear a Cancel (Put it right stops its rounds) and a Discard (it takes its changes back). */
const cancelListeners = new Set<() => void>();
const discardListeners = new Set<() => void>();
/** The rule profile the open preview was calculated with (needed again at apply). */
let previewProfile: ManufacturerRuleProfile | undefined;
/** Moves the progress bar between the run's messages (it moves with time). */
let progressTimer: ReturnType<typeof setInterval> | null = null;
/** Counts runs (and cancels): an answer shown after its full bar belongs to the run still current. */
let runSerial = 0;
/** How often the bar is moved on (ms): about four times a second, smoothed by its own transition. */
const PROGRESS_REDRAW_MS = 250;
/** How long the full bar stays after the answer arrives (ms): the run is seen to finish. */
const FULL_BAR_MS = 350;

function stopProgressTimer(): void {
  if (progressTimer !== null) clearInterval(progressTimer);
  progressTimer = null;
}

/** This computer's pace from earlier runs (autoRouteProgress.ts), remembered in the browser: a convenience only. */
const AUTO_ROUTE_PACE_STORAGE_KEY = 'provacx.autoRoute.pace';
/** How much an earlier pace weighs against a run's own (reference ms): conditions change (the charger, other programs). */
const REMEMBERED_PACE_WEIGHT_MS = 4000;

function readAutoRoutePace(): { speed: number; weightMs: number } | null {
  try {
    const stored = JSON.parse(window.localStorage.getItem(AUTO_ROUTE_PACE_STORAGE_KEY) ?? 'null') as { speed?: unknown; weightMs?: unknown } | null;
    if (!stored || typeof stored.speed !== 'number' || !(stored.speed > 0) || typeof stored.weightMs !== 'number') return null;
    return { speed: stored.speed, weightMs: Math.min(REMEMBERED_PACE_WEIGHT_MS, stored.weightMs) };
  } catch {
    return null;
  }
}

function keepAutoRoutePace(pace: { speed: number; weightMs: number } | null): void {
  if (!pace) return;
  try {
    const before = readAutoRoutePace();
    // The new run counts for more than the old ones: the pace follows the computer as it is now.
    const weight = (before?.weightMs ?? 0) * 0.5 + pace.weightMs;
    const speed = before ? (before.speed * before.weightMs * 0.5 + pace.speed * pace.weightMs) / weight : pace.speed;
    window.localStorage.setItem(AUTO_ROUTE_PACE_STORAGE_KEY, JSON.stringify({ speed, weightMs: Math.min(30_000, weight) }));
  } catch {
    // (No storage: the next run starts from the reference pace.)
  }
}

function condensateSource(state: DrawingState = useSmartDrawingStore.getState()): CondensateCommandSource {
  return {
    scene: state.hvacElements,
    settings: state.condensateSettings,
    routingSettings: state.pipeRoutingSettings,
    walls: state.walls,
    rooms: state.rooms,
  };
}

function refrigerantSource(profile: ManufacturerRuleProfile | undefined, state: DrawingState = useSmartDrawingStore.getState()) {
  return { scene: state.hvacElements, settings: state.pipeRoutingSettings, profile, walls: state.walls };
}

/** Whether a run the user can see is working (a quiet run, a fix tried on a copy, is not one: any run of theirs stops it). */
export function isAutoRouteRunning(): boolean {
  return (activeWorker !== null && !activeQuiet) || useCondensatePreviewStore.getState().running;
}

/** Stops a quiet run (a fix being tried on a copy), the preview and the bar left as they are. */
export function cancelQuietAutoRoute(): void {
  if (!activeQuiet) return;
  activeWorker?.terminate();
  activeWorker = null;
  activeQuiet = false;
  const cancelled = pendingCancel;
  pendingCancel = null;
  cancelled?.();
}

export function cancelAutoRoute(): void {
  cancelQuietAutoRoute();
  stopProgressTimer();
  runSerial += 1;
  activeWorker?.terminate();
  activeWorker = null;
  const cancelled = pendingCancel;
  pendingCancel = null;
  cancelled?.();
  const preview = useCondensatePreviewStore.getState();
  // (With whatever part of a proposal it had shown.)
  preview.setUnified(null, null);
  preview.setRunning(null);
  preview.setMessage('Auto route cancelled.');
  for (const listener of [...cancelListeners]) listener();
}

export function discardAutoRoutePreview(): void {
  previewProfile = undefined;
  applyFoldsInto = null;
  useCondensatePreviewStore.getState().clear();
  useTerminalProposalStore.getState().setProposal(null);
  for (const listener of [...discardListeners]) listener();
}

/** `listener` hears every Cancel (the run's and Put it right's); returns what stops it hearing. */
export function onAutoRouteCancel(listener: () => void): () => void {
  cancelListeners.add(listener);
  return () => { cancelListeners.delete(listener); };
}

/** `listener` hears every Discard of the preview; returns what stops it hearing. */
export function onAutoRouteDiscard(listener: () => void): () => void {
  discardListeners.add(listener);
  return () => { discardListeners.delete(listener); };
}

/** The options the last run was asked with (null: none run yet). */
export function lastAutoRouteRunOptions(): AutoRouteRunOptions | null {
  return lastRunOptions;
}

/** The next Apply joins the newest undo step when it is named `action` (Put it right's); null: Apply makes its own. */
export function foldNextApplyInto(action: string | null): void {
  applyFoldsInto = action;
}

/** A run ready to go: what the worker is asked, what the drawing looked like (to refuse a stale Apply), and the units that cannot fit. */
interface PreparedAutoRoute {
  request: UnifiedAutoRouteRequest;
  signatures: AutoRouteSignatures;
  cannotFit: string[];
  ceilingFits: UnitFit[];
  profile: ManufacturerRuleProfile | undefined;
}

/** The outcome of one run: its result (and the drawing it was made on), why there is none, or that it was cancelled. */
export type AutoRouteRunOutcome =
  | { result: UnifiedAutoRouteResult; signatures: AutoRouteSignatures }
  | { error: string }
  | { cancelled: true };

/** The selection a run of the selection routed (its units, gullies and terminals), for Put it right's rounds. */
let lastRunSelectionIds: string[] | null = null;

/** Before a run: any live manual draft ended (a generated network is previewed); terminals proposed for the last one go. */
function settleForRun(): void {
  useSmartDrawingStore.getState().setTool('select');
  useTerminalProposalStore.getState().setProposal(null);
}

export function runAutoRoute(options: AutoRouteRunOptions): void {
  const preview = useCondensatePreviewStore.getState();
  // (A fix being tried on a copy gives way to the user's run.)
  cancelQuietAutoRoute();
  if (activeWorker) return;
  const prepared = prepareAutoRoute(options);
  if ('refused' in prepared) {
    preview.setMessage(prepared.refused);
    return;
  }
  lastRunOptions = options;
  lastRunSelectionIds = options.scope === 'selection' ? [...useSmartDrawingStore.getState().selectedIds] : null;
  settleForRun();
  preview.setMessage(null);
  preview.setUnified(null, null);
  const outcome = executeAutoRoute(prepared, { partial: true });
  const run = runSerial;
  void outcome.then((outcome) => {
    // (Not if the run was cancelled, or another started, meanwhile.)
    if ('cancelled' in outcome || run !== runSerial) return;
    const store = useCondensatePreviewStore.getState();
    if ('error' in outcome) {
      store.setUnified(null, null);
      store.setRunning(null);
      store.setMessage(outcome.error);
      return;
    }
    // The answer is there: the bar full for a moment (the run is seen to finish), then the review and Apply.
    setTimeout(() => {
      if (run !== runSerial) return;
      const latest = useCondensatePreviewStore.getState();
      latest.setUnified(outcome.result, outcome.signatures);
      latest.setMessage(null);
    }, FULL_BAR_MS);
  });
}

/** A drawing a run may be made on instead of the store's: a copy (a fix tried before it is offered), with its own duct settings where it has them. */
export type RunDrawing = HvacDrawingSnapshot & { ductSettings?: DuctDesignSettings };

/** How a quiet run tells its progress (the share of its time gone, about how long is left, and what it is doing). */
export type QuietProgress = (reading: { fraction: number; timeLeftMs: number | null; stage: string }) => void;

/**
 * One whole run of `drawing` (a copy: a fix tried before it is offered) with the last run's options, quietly: the
 * preview, the bar and the drawing are left alone; `progress` hears how far it is.
 */
export function runAutoRouteOnCopy(drawing: RunDrawing, stage: string, progress: QuietProgress): Promise<AutoRouteRunOutcome> {
  if (activeWorker) return Promise.resolve({ error: 'Auto route is already running.' });
  if (!lastRunOptions) return Promise.resolve({ error: 'Run Auto route first.' });
  const prepared = prepareAutoRoute(lastRunOptions, lastRunSelectionIds, null, drawing);
  if ('refused' in prepared) return Promise.resolve({ error: prepared.refused });
  return executeAutoRoute(prepared, { partial: false, stage, quiet: progress });
}

/** What a run of the drawing as it is now would be made on (its signatures), with the last run's options; null: none run. */
export function currentAutoRouteSignatures(): AutoRouteSignatures | null {
  if (!lastRunOptions) return null;
  const prepared = prepareAutoRoute(lastRunOptions, lastRunSelectionIds);
  return 'refused' in prepared ? null : prepared.signatures;
}

/**
 * What the open proposal was made on (`signatures`), as its worker is asked again (its ducts' insulation switched);
 * null: the drawing has changed since.
 */
export function autoRouteRequestFor(signatures: AutoRouteSignatures): Pick<UnifiedAutoRouteRequest, 'scene' | 'options' | 'checks'> | null {
  if (!lastRunOptions) return null;
  const prepared = prepareAutoRoute(lastRunOptions, lastRunSelectionIds);
  if ('refused' in prepared || !sameAutoRouteSignatures(prepared.signatures, signatures)) return null;
  const { previous: _steps, ...options } = prepared.request.options;
  return { scene: prepared.request.scene, options, ...(prepared.request.checks ? { checks: prepared.request.checks } : {}) };
}

/** Whether two runs were made on the same drawing (a fix tried on a copy, and the drawing once it is accepted). */
export function sameAutoRouteSignatures(a: AutoRouteSignatures | null, b: AutoRouteSignatures | null): boolean {
  return Boolean(a && b) && a!.refrigerant === b!.refrigerant && a!.condensate === b!.condensate && a!.ducts === b!.ducts && a!.building === b!.building;
}

/**
 * One whole run of the drawing as it is now, with the options of the last (Put it right's rounds): the progress bar
 * follows it, its words after `stage`; the preview is left alone (the caller shows the answer it chooses).
 */
export function runAutoRouteRound(stage: string): Promise<AutoRouteRunOutcome> {
  if (activeWorker) return Promise.resolve({ error: 'Auto route is already running.' });
  if (!lastRunOptions) return Promise.resolve({ error: 'Run Auto route first.' });
  const prepared = prepareAutoRoute(lastRunOptions, lastRunSelectionIds);
  if ('refused' in prepared) return Promise.resolve({ error: prepared.refused });
  settleForRun();
  return executeAutoRoute(prepared, { partial: false, stage });
}

/**
 * A try, the drawing left as it is: one unit's ducts designed alone in `scene` (the drawing with Put it right's
 * candidate change, and the other units' proposed ducts in it), with the last run's duct options; the progress bar
 * follows it, its words after `stage`.
 */
export function runAutoRouteTrial(scene: HvacElement[], unitId: string, terminalIds: readonly string[], stage: string,
  copy: { drawing: RunDrawing; progress: QuietProgress } | null = null): Promise<AutoRouteRunOutcome> {
  if (activeWorker) return Promise.resolve({ error: 'Auto route is already running.' });
  if (!lastRunOptions) return Promise.resolve({ error: 'Run Auto route first.' });
  const services: AutoRouteServices = {
    gas: false, liquid: false, condensate: false,
    supplyDuct: lastRunOptions.services.supplyDuct ?? false, returnDuct: lastRunOptions.services.returnDuct ?? false,
  };
  const prepared = prepareAutoRoute({ ...lastRunOptions, services, scope: 'selection' }, [unitId, ...terminalIds], scene, copy?.drawing ?? null);
  if ('refused' in prepared) return Promise.resolve({ error: prepared.refused });
  return executeAutoRoute(prepared, { partial: false, stage, ...(copy ? { quiet: copy.progress } : {}) });
}

/**
 * A try of the whole drawing as `scene` would make it (the last run's options and scope), the drawing left as it is;
 * `copy`: on a copy of the drawing (its building, walls and rooms), quietly.
 */
export function runAutoRouteWholeTrial(scene: HvacElement[], stage: string,
  copy: { drawing: RunDrawing; progress: QuietProgress } | null = null): Promise<AutoRouteRunOutcome> {
  if (activeWorker) return Promise.resolve({ error: 'Auto route is already running.' });
  if (!lastRunOptions) return Promise.resolve({ error: 'Run Auto route first.' });
  const prepared = prepareAutoRoute(lastRunOptions, lastRunSelectionIds, scene, copy?.drawing ?? null);
  if ('refused' in prepared) return Promise.resolve({ error: prepared.refused });
  return executeAutoRoute(prepared, { partial: false, stage, ...(copy ? { quiet: copy.progress } : {}) });
}

/** Shows `result` as the preview, made on the drawing `signatures` describe (Put it right's last round). */
export function showAutoRoutePreview(result: UnifiedAutoRouteResult, signatures: AutoRouteSignatures): void {
  stopProgressTimer();
  const store = useCondensatePreviewStore.getState();
  store.setUnified(result, signatures);
  store.setMessage(null);
}

/** Moves the progress bar's words on between runs (Put it right changing the drawing); null: the bar put away. */
export function setAutoRouteStage(stage: string | null): void {
  stopProgressTimer();
  useCondensatePreviewStore.getState().setRunning(stage === null ? null : { stage, completed: 0, total: 0 });
}

/**
 * `sceneOverride`: a try's scene in place of the drawing's HVAC elements (its signatures are then of no use);
 * `drawing`: a copy of the drawing in place of the store's (its elements, building parts, walls and rooms; the
 * settings are the drawing's), its signatures those of the copy.
 */
function prepareAutoRoute(options: AutoRouteRunOptions, selectionIds: readonly string[] | null = null, sceneOverride: HvacElement[] | null = null,
  drawing: RunDrawing | null = null): PreparedAutoRoute | { refused: string } {
  const { services } = options;
  if (!services.gas && !services.liquid && !services.condensate && !wantsDucts(services)) {
    return { refused: 'Tick ducts, gas, liquid or condensate to route.' };
  }
  // (A copy's duct settings, where it has them, are its own: its run and its signatures are made with them.)
  const state: DrawingState = drawing ? { ...useSmartDrawingStore.getState(), ...drawing } : useSmartDrawingStore.getState();
  const selected = new Set(selectionIds ?? state.selectedIds);
  const elements = sceneOverride ?? state.hvacElements;
  const selection = options.scope === 'selection' ? elements.filter((element) => selected.has(element.id)) : [];
  if (options.scope === 'selection' && !selection.length) {
    return { refused: 'Select the units (and their gullies, diffusers or grilles) to route, or choose all units in the drawing.' };
  }
  // The building (roof, slab, ceilings): its levels in the services' settings, its keep-outs for the run.
  const building = (options.insideBuilding ?? state.buildingSettings.routeInsideVoid) ? drawingBuildingRouting(state) : null;
  const levels = building
    ? withBuildingLevels({ routing: state.pipeRoutingSettings, condensate: state.condensateSettings, duct: state.ductSettings }, building)
    : { routing: state.pipeRoutingSettings, condensate: state.condensateSettings, duct: state.ductSettings };
  // The units that cannot fit the void (whatever the routes do): the review says them (one problem, its numbers).
  const ceilingFits = building
    ? unitFits(state.hvacElements, resolveBuilding(state.buildingParts, state.walls, state.rooms)).filter((fit) => fit.status === 'cannot')
    : [];
  const cannotFit = ceilingFits.map((fit) => fit.message);
  const signatures = {
    refrigerant: services.gas || services.liquid ? autoRouteSourceSignature(refrigerantSource(options.profile, state)) : null,
    condensate: services.condensate ? condensateSourceSignature(condensateSource(state)) : null,
    ducts: wantsDucts(services) ? ductSourceSignature(state.hvacElements, state.ductSettings, ductWallInputs(state.walls)) : null,
    building: building?.key ?? null,
  };
  const request: UnifiedAutoRouteRequest = {
    type: 'route',
    scene: [...elements],
    // The drawing as its design checks read it, for the run to say its faults ("Ready" only without).
    checks: {
      walls: [...state.walls], rooms: [...state.rooms], buildingParts: [...state.buildingParts],
      routeInsideVoid: state.buildingSettings.routeInsideVoid, pipeRoutingSettings: state.pipeRoutingSettings,
      condensateSettings: state.condensateSettings, ductSettings: state.ductSettings, profile: options.profile,
    },
    ...(options.inlineTasks ? { inlineTasks: true } : {}),
    options: {
      services,
      refrigerant: {
        settings: levels.routing,
        profile: options.profile,
        objective: options.objective ?? 'balanced',
        rates: options.rates,
        selectedIds: options.scope === 'selection' ? selection.map((element) => element.id) : undefined,
        walls: [...state.walls],
        rebuildExisting: options.rebuildExisting ?? true,
      },
      condensate: {
        settings: levels.condensate,
        walls: [...state.walls],
        rooms: [...state.rooms],
        ...(options.scope === 'selection' ? {
          unitIds: selection.filter((element) => element.type !== 'condensate-gully').map((element) => element.id),
          gullyIds: selection.filter((element) => element.type === 'condensate-gully').map((element) => element.id),
        } : {}),
      },
      // Auto-turn: 4-way cassettes turned for shorter runs first, ducted units to face their terminals (Route defaults).
      orientation: autoTurnSettingsOf(state.pipeRoutingSettings),
      ...(building ? { building: routingBuildingOf(building) } : {}),
      ...(lastSteps && !options.inlineTasks ? { previous: lastSteps } : {}),
      // Always passed: every step plans duct bodies with the document's duct settings.
      duct: {
        settings: levels.duct,
        shape: options.duct?.shape ?? DEFAULT_AUTO_DUCT_SHAPE,
        fanSpeed: options.duct?.fanSpeed ?? 'hi',
        rebuildExisting: options.duct?.rebuildExisting ?? false,
        scope: options.scope,
        walls: ductWallInputs(state.walls),
        // (With each room's design criteria: a unit designs by those of the rooms it serves.)
        rooms: state.rooms.map((room) => ({ id: room.id, vertices: room.vertices, designCriteria: room.designCriteria ?? null })),
        ...(options.scope === 'selection' ? {
          unitIds: selection.filter(isAirSystemUnit).map((element) => element.id),
          terminalIds: selection.filter(isDuctTerminalElement).map((element) => element.id),
        } : {}),
      },
    },
  };
  return { request, signatures, cannotFit, ceilingFits, profile: options.profile };
}

/**
 * Runs `prepared` in its own worker (on this thread where there are no module workers), the progress bar following it
 * (`stage`: words before the run's own); `partial`: the proposal so far shown as each service finishes. Resolves with
 * the result (the units that cannot fit among its issues), why there is none, or that it was cancelled.
 */
function executeAutoRoute(prepared: PreparedAutoRoute, options: { partial: boolean; stage?: string; quiet?: QuietProgress }): Promise<AutoRouteRunOutcome> {
  const { request, signatures, cannotFit, ceilingFits } = prepared;
  const quiet = options.quiet ?? null;
  if (!quiet) previewProfile = prepared.profile;
  // The progress bar (autoRouteProgress.ts): the run's steps worked out here at once, the rest as the worker tells
  // them; moved on with time between messages, so it never stands still while work is left. A quiet run tells its
  // own listener instead, and leaves the bar, the preview and the run count alone.
  if (!quiet) runSerial += 1;
  const pace = readAutoRoutePace();
  const estimator = createAutoRouteProgress({
    outline: runWorkOutline(request.scene, request.options, request.inlineTasks ? 1 : poolSizeFor(typeof navigator === 'undefined' ? undefined : navigator.hardwareConcurrency)),
    ...(pace ? { speed: pace.speed, speedWeightMs: pace.weightMs } : {}),
  });
  const prefix = options.stage ? `${options.stage} · ` : '';
  let words: UnifiedAutoRouteProgress = { stage: 'Preparing equipment, drains and routing rules', completed: 0, total: 0 };
  const redraw = quiet
    ? () => quiet({ ...estimator.at(), stage: prefix + words.stage })
    : () => useCondensatePreviewStore.getState().setRunning({ ...words, stage: prefix + words.stage, ...estimator.at() });
  redraw();
  let quietTimer: ReturnType<typeof setInterval> | null = null;
  if (quiet) {
    quietTimer = setInterval(redraw, PROGRESS_REDRAW_MS);
  } else {
    stopProgressTimer();
    progressTimer = setInterval(redraw, PROGRESS_REDRAW_MS);
  }
  activeQuiet = Boolean(quiet);
  return new Promise<AutoRouteRunOutcome>((resolve) => {
    let settled = false;
    const settle = (outcome: AutoRouteRunOutcome) => {
      if (settled) return;
      settled = true;
      if (quietTimer !== null) clearInterval(quietTimer);
      if (quiet && activeWorker === null) activeQuiet = false;
      if (pendingCancel === cancel) pendingCancel = null;
      resolve(outcome);
    };
    const cancel = () => settle({ cancelled: true });
    pendingCancel = cancel;
    const finish = (response: UnifiedAutoRouteResponse) => {
      if (settled) return;
      if (response.type === 'progress') { words = response.progress; redraw(); return; }
      if (response.type === 'work') { estimator.hearWork(response.events); return; }
      if (response.type === 'partial') {
        if (options.partial && !quiet) useCondensatePreviewStore.getState().setPartial(response.result);
        return;
      }
      activeWorker?.terminate();
      activeWorker = null;
      activeQuiet = false;
      if (!quiet) stopProgressTimer();
      if (response.type === 'error') {
        settle({ error: response.message });
        return;
      }
      lastSteps = response.memo ?? null;
      estimator.finish();
      keepAutoRoutePace(estimator.pace());
      // The answer is there: the bar full (the run is seen to finish).
      redraw();
      const result = cannotFit.length ? { ...response.result, issues: [...new Set([...cannotFit, ...response.result.issues])], ceilingFits } : response.result;
      settle({ result, signatures });
    };
    try {
      const worker = new Worker(new URL('./unifiedAutoRoute.worker.ts', import.meta.url), { type: 'module' });
      activeWorker = worker;
      worker.onmessage = ({ data }: MessageEvent<UnifiedAutoRouteResponse>) => {
        if (activeWorker !== worker) return;
        finish(data);
      };
      worker.onerror = () => {
        if (activeWorker !== worker) return;
        finish({ type: 'error', message: 'Auto route could not finish. The drawing is unchanged; try again.' });
      };
      worker.postMessage(request);
    } catch {
      // No module-worker support (tests, older browsers): compute on the main thread.
      activeWorker = null;
      void planUnifiedAutoRoute(request.scene, {
        ...request.options,
        onProgress: (progress) => finish({ type: 'progress', progress }),
        onWork: (events) => finish({ type: 'work', events }),
      }).then(
        (result) => finish({ type: 'result', result: withRouteFaults(request.scene, result, request.options, request.checks) }),
        (error: unknown) => finish({ type: 'error', message: error instanceof Error ? error.message : 'Unable to calculate the network.' }),
      );
    }
  });
}

/**
 * Commits the open preview as one undo step. Returns the status message shown
 * to the user. `completeOnly` ("Apply complete parts"): the parts that are
 * incomplete are left out (duct units with no layout keep the ducts they
 * have, units with no refrigerant or drain route stay unconnected) instead of
 * refusing the whole preview; the message names them.
 */
export function applyAutoRoutePreview(options: { completeOnly?: boolean } = {}): string {
  const preview = useCondensatePreviewStore.getState();
  const { unified, signatures } = preview;
  if (!unified || !signatures) return 'Run Auto route first.';
  const refuse = (message: string) => {
    preview.setMessage(message);
    return message;
  };
  if (preview.reworking !== null) return refuse(`${preview.reworking}: apply it in a moment.`);
  // Laid inside the building as it was: not applied once its roof, slab or ceilings have changed.
  if (signatures.building && drawingBuildingRouting(useSmartDrawingStore.getState())?.key !== signatures.building) {
    return refuse('The roof, slab or ceilings changed after Auto route ran: run it again to lay the services inside the void as it is now. Nothing was changed.');
  }
  const incomplete = options.completeOnly ? partialApplyRefusal(unified) : incompleteServiceRouteRefusal(unified);
  if (incomplete) return refuse(incomplete);
  const labels = new Map(useSmartDrawingStore.getState().hvacElements.map((element) => [element.id, element.label || element.id]));
  const leftOut = options.completeOnly ? leftOutParts(unified, (id) => labels.get(id) ?? id) : [];
  if (unified.condensate?.hopProposals.some((proposal) => !preview.approvedHopKeys.includes(proposal.key))) {
    return refuse('Review and approve the required refrigerant hops before applying. Nothing was changed.');
  }
  let add: HvacElement[] = [];
  const removeIds: string[] = [];
  // The units Auto route turned, first: everything after is laid to them as turned.
  let updates: HvacElementUpdate[] = unitTurnCommandUpdates(unified.orientation);

  const ducts = unified.ducts;
  if (ducts && signatures.ducts && (ducts.elementsToAdd.length || ducts.removeElementIds.length || ducts.terminalUpdates?.length)) {
    const state = useSmartDrawingStore.getState();
    if (ductSourceSignature(state.hvacElements, state.ductSettings, ductWallInputs(state.walls)) !== signatures.ducts) {
      return refuse('The drawing or duct settings changed since the preview. Run Auto route again.');
    }
    add.push(...stampDesignedAt(ducts.elementsToAdd, new Date().toISOString()));
    removeIds.push(...ducts.removeElementIds);
    updates.push(...terminalSpigotUpdates(ducts.terminalUpdates ?? []));
  }

  if (unified.refrigerant && signatures.refrigerant) {
    const prepared = prepareAutoRouteCommand(signatures.refrigerant, refrigerantSource(previewProfile), unified.refrigerant);
    if (prepared.issue) return refuse(prepared.issue);
    add.push(...(prepared.command?.add ?? []));
    removeIds.push(...(prepared.command?.removeIds ?? []));
    updates.push(...(prepared.command?.updates ?? []));
  }

  let hopMessage = '';
  if (unified.condensate && signatures.condensate) {
    const latest = condensateSource();
    const approved = unified.condensate.hopProposals.filter((proposal) => preview.approvedHopKeys.includes(proposal.key));
    // Hops land on the refrigerant as it will be after this apply (new runs included).
    const virtual = applyServiceRouteCommand(latest.scene, { add, removeIds, updates });
    const hops = buildRefrigerantHopUpdates(virtual, approved, latest.settings,
      effectiveAutoRouteSettings(previewProfile, latest.routingSettings, virtual));
    if (hops.rejected.length) return refuse(`Nothing was applied. ${hops.rejected[0]!.reason}`);
    const folded = foldRefrigerantHopUpdates(add, updates, hops.updates);
    add = folded.add;
    updates = folded.updates;
    const coordinated = applyServiceRouteCommand(latest.scene, { add, removeIds, updates });
    const prepared = prepareCondensateCommand(signatures.condensate, latest, unified.condensate, folded.existing, coordinated);
    if (prepared.issue && (unified.condensate.elementsToAdd.length || unified.condensate.removeElementIds.length)) return refuse(prepared.issue);
    add.push(...(prepared.command?.add ?? []));
    removeIds.push(...(prepared.command?.removeIds ?? []));
    updates.push(...(prepared.command?.updates ?? []));
    if (hops.updates.length) hopMessage += ` ${hops.updates.length} refrigerant run${hops.updates.length === 1 ? '' : 's'} hopped over drains.`;
    if (hops.rejected.length) {
      hopMessage += ` ${hops.rejected.length} approved hop${hops.rejected.length === 1 ? ' was' : 's were'} not possible: ${[...new Set(hops.rejected.map((entry) => entry.reason))].join(' ')}`;
    }
  }

  if (!add.length && !removeIds.length && !updates.length) return refuse('Nothing to apply — the existing layout is already the best found.');
  const state = useSmartDrawingStore.getState();
  const issues = serviceRouteCommitIssues(state.hvacElements, { add, removeIds, updates }, {
    condensate: state.condensateSettings, routing: state.pipeRoutingSettings, ducts: state.ductSettings,
    profile: previewProfile, walls: state.walls,
  });
  if (issues.length) return refuse(`Nothing was applied. ${issues[0]}`);
  // After Put it right: its changes and these services one undo step, while its step is still the newest.
  const newest = state.history[state.historyIndex];
  const fold = applyFoldsInto && newest?.action === applyFoldsInto && state.historyIndex === state.history.length - 1 ? applyFoldsInto : null;
  applyFoldsInto = null;
  state.commitHvacElementCommand(fold ?? 'Auto route', {
    add, removeIds, updates: withInsulationChoices(withDuctLeftOutReasons(updates, state.hvacElements, unified.ducts), state.hvacElements, unified.ducts), selectedIds: [],
  },
    fold ? { skipHistory: true } : undefined);
  if (fold) useSmartDrawingStore.getState().amendLastHistoryEntry(fold);
  const refrigerantUnits = unified.refrigerant?.connectedIndoorIds.length ?? 0;
  const refrigerantChanged = Boolean(unified.refrigerant && (unified.refrigerant.elementsToAdd.length
    || unified.refrigerant.removeElementIds.length || unified.refrigerant.updates.length));
  const drainUnits = unified.condensate?.metrics.unitsConnected ?? 0;
  const ductRuns = unified.ducts?.elementsToAdd.length ?? 0;
  const ductUnits = unified.ducts?.units.filter((unit) => unit.status === 'designed').length ?? 0;
  const turnedUnits = unified.orientation?.turns.length ?? 0;
  const parts = [
    turnedUnits ? `${turnedUnits} unit${turnedUnits === 1 ? '' : 's'} turned` : null,
    ductRuns ? `${ductRuns} duct run${ductRuns === 1 ? '' : 's'} for ${ductUnits} unit${ductUnits === 1 ? '' : 's'}` : null,
    unified.refrigerant && !refrigerantChanged ? 'refrigerant unchanged' : null,
    refrigerantChanged ? `${refrigerantUnits} unit${refrigerantUnits === 1 ? '' : 's'} on refrigerant` : null,
    unified.condensate ? `${drainUnits} drain${drainUnits === 1 ? '' : 's'}` : null,
  ].filter(Boolean);
  // The parts left out come first: the toolbar shows the start of a long message.
  const ductless = leftOut.filter((part) => part.service === 'ducts').map((part) => part.label);
  const without = leftOut.length ? ` without ${[
    ductless.length ? `${ductless.join(', ')} (no duct layout; ${ductless.length === 1 ? 'it keeps its' : 'they keep their'} ducts)` : null,
    ...leftOut.filter((part) => part.service !== 'ducts').map((part) => `${part.label} (${part.service === 'refrigerant' ? 'no refrigerant route'
      : part.service === 'drains' ? 'no drain route' : 'no duct reaches it'})`),
  ].filter(Boolean).join(', ')}` : '';
  const faults = unified.routeFaults?.length ?? 0;
  const message = `Auto route applied${faults ? ` with ${faultCount(faults)}` : ''}${without}: ${parts.join(', ')}. One undo reverts it.${hopMessage}`;
  previewProfile = undefined;
  preview.clear();
  preview.setMessage(message);
  preview.setApplied({ at: Date.now(), parts: parts as string[], leftOut: without ? without.replace(/^ without /, '') : null, faults });
  return message;
}

/**
 * Auto route for every ticked service: generate off-thread → preview on the
 * board → Apply (ONE undo step for ducts + refrigerant + condensate + approved
 * refrigerant hops) or Discard. Results computed against a drawing that has
 * since changed are refused.
 */

import { resolveBuilding } from '../../../building/buildingModel';
import { unitFits } from '../../../building/unitFit';
import { useSmartDrawingStore } from '../../../store';
import type { HvacElement } from '../../../types';
import type { ManufacturerRuleProfile } from '../../../vrf/rules';

import { autoRouteSourceSignature, prepareAutoRouteCommand } from './autoRouteCommand';
import { incompleteServiceRouteRefusal, leftOutParts, partialApplyRefusal, withDuctLeftOutReasons } from './autoRouteCompleteness';
import { effectiveAutoRouteSettings, type AutoRouteCostRates } from './autoRouteEvaluation';
import { createAutoRouteProgress } from './autoRouteProgress';
import { routingBuildingOf, withBuildingLevels } from './buildingRoutingState';
import { condensateSourceSignature, prepareCondensateCommand, type CondensateCommandSource } from './condensate/condensateCommand';
import { useCondensatePreviewStore } from './condensate/condensatePreviewStore';
import { buildRefrigerantHopUpdates } from './condensate/refrigerantHopProposal';
import { drawingBuildingRouting } from './drawingBuilding';
import { isAirSystemUnit } from './duct/airSystemUnits';
import { DEFAULT_AUTO_DUCT_SHAPE, terminalSpigotUpdates, type AutoDuctShape } from './duct/ductAutoLayout';
import { ductSourceSignature } from './duct/ductAutoRoute';
import { ductWallInputs } from './duct/ductBuilding';
import type { FanSpeed } from './duct/ductSizing';
import { stampDesignedAt } from './duct/ductSizingRecord';
import { isDuctTerminalElement } from './duct/ductTerminals';
import { useTerminalProposalStore } from './duct/terminalProposalStore';
import { poolSizeFor } from './parallel/workerPool';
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
/** The last run's steps: the next run takes from them whatever has not changed. */
let lastSteps: AutoRouteStepMemo | null = null;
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

function condensateSource(): CondensateCommandSource {
  const state = useSmartDrawingStore.getState();
  return {
    scene: state.hvacElements,
    settings: state.condensateSettings,
    routingSettings: state.pipeRoutingSettings,
    walls: state.walls,
    rooms: state.rooms,
  };
}

function refrigerantSource(profile: ManufacturerRuleProfile | undefined) {
  const state = useSmartDrawingStore.getState();
  return { scene: state.hvacElements, settings: state.pipeRoutingSettings, profile, walls: state.walls };
}

export function isAutoRouteRunning(): boolean {
  return activeWorker !== null || useCondensatePreviewStore.getState().running;
}

export function cancelAutoRoute(): void {
  stopProgressTimer();
  runSerial += 1;
  activeWorker?.terminate();
  activeWorker = null;
  const preview = useCondensatePreviewStore.getState();
  // (With whatever part of a proposal it had shown.)
  preview.setUnified(null, null);
  preview.setRunning(null);
  preview.setMessage('Auto route cancelled.');
}

export function discardAutoRoutePreview(): void {
  previewProfile = undefined;
  useCondensatePreviewStore.getState().clear();
  useTerminalProposalStore.getState().setProposal(null);
}

export function runAutoRoute(options: AutoRouteRunOptions): void {
  const preview = useCondensatePreviewStore.getState();
  if (activeWorker) return;
  const { services } = options;
  if (!services.gas && !services.liquid && !services.condensate && !wantsDucts(services)) {
    preview.setMessage('Tick ducts, gas, liquid or condensate to route.');
    return;
  }
  const state = useSmartDrawingStore.getState();
  const selected = new Set(state.selectedIds);
  const selection = options.scope === 'selection' ? state.hvacElements.filter((element) => selected.has(element.id)) : [];
  if (options.scope === 'selection' && !selection.length) {
    preview.setMessage('Select the units (and their gullies, diffusers or grilles) to route, or choose all units in the drawing.');
    return;
  }
  // End any live manual draft before a generated network is previewed; terminals proposed for the last one go.
  state.setTool('select');
  useTerminalProposalStore.getState().setProposal(null);
  // The building (roof, slab, ceilings): its levels in the services' settings, its keep-outs for the run.
  const building = (options.insideBuilding ?? state.buildingSettings.routeInsideVoid) ? drawingBuildingRouting(state) : null;
  const levels = building
    ? withBuildingLevels({ routing: state.pipeRoutingSettings, condensate: state.condensateSettings, duct: state.ductSettings }, building)
    : { routing: state.pipeRoutingSettings, condensate: state.condensateSettings, duct: state.ductSettings };
  // The units that cannot fit the void (whatever the routes do): the review lists them.
  const cannotFit = building
    ? unitFits(state.hvacElements, resolveBuilding(state.buildingParts, state.walls, state.rooms)).filter((fit) => fit.status === 'cannot').map((fit) => fit.message)
    : [];
  const signatures = {
    refrigerant: services.gas || services.liquid ? autoRouteSourceSignature(refrigerantSource(options.profile)) : null,
    condensate: services.condensate ? condensateSourceSignature(condensateSource()) : null,
    ducts: wantsDucts(services) ? ductSourceSignature(state.hvacElements, state.ductSettings, ductWallInputs(state.walls)) : null,
    building: building?.key ?? null,
  };
  const request: UnifiedAutoRouteRequest = {
    type: 'route',
    scene: [...state.hvacElements],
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
  previewProfile = options.profile;
  preview.setMessage(null);
  preview.setUnified(null, null);
  // The progress bar (autoRouteProgress.ts): the run's steps worked out here at once, the rest as the worker tells
  // them; moved on with time between messages, so it never stands still while work is left.
  const run = (runSerial += 1);
  const pace = readAutoRoutePace();
  const estimator = createAutoRouteProgress({
    outline: runWorkOutline(request.scene, request.options, request.inlineTasks ? 1 : poolSizeFor(typeof navigator === 'undefined' ? undefined : navigator.hardwareConcurrency)),
    ...(pace ? { speed: pace.speed, speedWeightMs: pace.weightMs } : {}),
  });
  let words: UnifiedAutoRouteProgress = { stage: 'Preparing equipment, drains and routing rules', completed: 0, total: 0 };
  const redraw = () => useCondensatePreviewStore.getState().setRunning({ ...words, ...estimator.at() });
  redraw();
  stopProgressTimer();
  progressTimer = setInterval(redraw, PROGRESS_REDRAW_MS);
  const finish = (response: UnifiedAutoRouteResponse) => {
    const store = useCondensatePreviewStore.getState();
    if (response.type === 'progress') { words = response.progress; redraw(); return; }
    if (response.type === 'work') { estimator.hearWork(response.events); return; }
    if (response.type === 'partial') { store.setPartial(response.result); return; }
    activeWorker?.terminate();
    activeWorker = null;
    stopProgressTimer();
    if (response.type === 'error') {
      store.setUnified(null, null);
      store.setRunning(null);
      store.setMessage(response.message);
      return;
    }
    lastSteps = response.memo ?? null;
    estimator.finish();
    keepAutoRoutePace(estimator.pace());
    // The answer is there: the bar full for a moment (the run is seen to finish), then the review and Apply.
    store.setRunning({ ...words, ...estimator.at() });
    const result = cannotFit.length ? { ...response.result, issues: [...new Set([...cannotFit, ...response.result.issues])] } : response.result;
    setTimeout(() => {
      // (Not if the run was cancelled, or another started, meanwhile.)
      if (run !== runSerial) return;
      const latest = useCondensatePreviewStore.getState();
      latest.setUnified(result, signatures);
      latest.setMessage(null);
    }, FULL_BAR_MS);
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
      (result) => finish({ type: 'result', result }),
      (error: unknown) => finish({ type: 'error', message: error instanceof Error ? error.message : 'Unable to calculate the network.' }),
    );
  }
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
  state.commitHvacElementCommand('Auto route', { add, removeIds, updates: withDuctLeftOutReasons(updates, state.hvacElements, unified.ducts), selectedIds: [] });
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
  const message = `Auto route applied${without}: ${parts.join(', ')}. One undo reverts it.${hopMessage}`;
  previewProfile = undefined;
  preview.clear();
  preview.setMessage(message);
  preview.setApplied({ at: Date.now(), parts: parts as string[], leftOut: without ? without.replace(/^ without /, '') : null });
  return message;
}

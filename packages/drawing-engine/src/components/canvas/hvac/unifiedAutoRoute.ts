/**
 * One Auto route for every ticked service — supply and return ducts, gas,
 * liquid, condensate — coordinated so the services do not clash.
 *
 * Order (and why):
 *  First, the turns: 4-way cassettes whose services this run lays are turned
 *     a quarter where their pipes and drain then reach their networks shorter
 *     (unitOrientation); every step after sees them turned, and Apply turns
 *     them with the routes (one undo).
 *  0. Ducts — the largest bodies, tied to fixed collars and terminals, with
 *     the least freedom to move; pipes can pass them, not the other way round.
 *     Each ducted unit gets the optimiser's best life-cycle design; the new
 *     runs are part of the scene every later step sees (the pipe clearance
 *     check treats duct bodies as obstacles).
 *  1. Refrigerant — the most constrained pipe topology (unit ports, branch kits).
 *     Its router already rejects every candidate that clashes in 3D with any
 *     other pipe, existing condensate included. Drains that THIS run will
 *     regenerate are taken out of its scene first, so refrigerant never bends
 *     around pipes that are about to be replaced.
 *     The engine always designs gas + liquid as a coordinated pair; with only
 *     one line ticked the pair is laid out and only the ticked line (and its
 *     kits) is kept — the partner's corridor stays free for later.
 *  2. Condensate — on the scene WITH the new refrigerant, with gravity
 *     priority: below a refrigerant run, else above it, else a refrigerant hop
 *     is proposed for approval.
 *  3. Audit the assembled services and actual proposed hops. If coordination
 *     fails, compare one drainage-first alternative with the same duct layout.
 *     Physical validity and coverage precede normalized installation preference.
 */
import type { UnitFit } from '../../../building/unitFit';
import type { HvacElement, Point2D, Room, Wall } from '../../../types';


import { incompleteAutoRouteRefusal } from './autoRouteCommand';
import { incompleteDuctRouteRefusal, incompleteServiceRouteRefusal } from './autoRouteCompleteness';
import { effectiveAutoRouteSettings, evaluateAutoRouteNetwork } from './autoRouteEvaluation';
import { aggregateAutoRouteMetrics, planAutoRouteNetwork, replaceableGeneratedRefrigerantIds, softenBranches, type AutoRouteNetworkOptions, type AutoRouteNetworkResult } from './autoRouteNetwork';
import { beginWork, declareWork, endWork, factWork, skipWork, withWorkLog, workHeard, type WorkEvent, type WorkFeatures } from './autoRouteWork';
import { setActiveRoutingBuilding, type RoutingBuilding } from './buildingRoutingState';
import { buildingCeiling } from './buildingSection';
import { incompleteCondensateRefusal } from './condensate/condensateCommand';
import { reservedDrainDrops } from './condensate/condensateDropReservation';
import { replaceableCondensatePipeIds } from './condensate/condensateEnvironment';
import { generateCondensateNetwork, type CondensateGenerationResult } from './condensate/condensateGenerator';
import type { CondensateDesignSettings } from './condensate/condensateSettings';
import { isCondensateGully, isCondensatePipe } from './condensate/condensateTypes';
import { findCondensateRefrigerantClashes } from './condensate/condensateValidation';
import { buildRefrigerantHopUpdates } from './condensate/refrigerantHopProposal';
import { isAirSystemUnit } from './duct/airSystemUnits';
import { terminalSpigotUpdates } from './duct/ductAutoLayout';
import { applyDuctProposal, planAutoRouteDucts, type AutoRouteDuctOptions, type AutoRouteDuctResult } from './duct/ductAutoRoute';
import { getActiveDuctSettings, setActiveDuctSettings } from './duct/ductSettings';
import { isDuctTerminalElement, readDuctTerminalSpec } from './duct/ductTerminals';
import { isDuctElement, readDuctRunSpec } from './duct/ductTypes';
import { newDuctUnitClock } from './duct/ductUnitClock';
import { findDuctClashes } from './duct/ductVolumes';
import { findNewNetworkPipeClashes, listNetworkPipeLanes } from './networkPipeClearance';
import { activeTaskRunner } from './parallel/taskRunner';
import type { PoolReport } from './parallel/workerPool';
import { autoRouteElementSignature, getAutoRouteOwnership, retainGeneratedPipeEdit } from './pipeEditRetention';
import { getActivePipeRoutingSettings, setActivePipeRoutingSettings } from './pipeRoutingSettings';
import { isRefrigerantBranchKitElement, resolveRefrigerantBranchKitLineSelection } from './refrigerantBranchKitModel';
import { refrigerantBelowCeiling } from './refrigerantCeilingCheck';
import { getRefrigerantPipeBundleSnapTargets, resolveRefrigerantPipeSpec } from './refrigerantPipePairModel';
import type { RouteFault } from './routeFaults';
import { inRoutingSession } from './routingSession';
import { rankServiceRouteCandidates, type ServiceRouteCandidate, type ServiceRouteObjective } from './serviceRouteObjective';
import { applyServiceRouteCommand, serviceRouteCommitDiagnostics, type ServiceRouteCommand, type ServiceRouteIssue } from './serviceRouteValidation';
import { planSplitLines } from './split/splitRefrigerantPlanner';
import { applyUnitTurns, planDuctedUnitTurns, planUnitOrientations, unitRuns, type AutoTurnSettings, type UnitKept, type UnitTurn } from './unitOrientation';

export interface AutoRouteServices {
  gas: boolean;
  liquid: boolean;
  condensate: boolean;
  /** Ducts from each ducted unit's collars to its diffusers / grilles (absent = not routed). */
  supplyDuct?: boolean;
  returnDuct?: boolean;
}

export type RoutedService = 'gas' | 'liquid' | 'both' | 'condensate' | 'supply-duct' | 'return-duct' | 'other';

export function wantsDucts(services: AutoRouteServices): boolean {
  return Boolean(services.supplyDuct || services.returnDuct);
}

export interface UnifiedAutoRouteProgress {
  stage: string;
  completed: number;
  total: number;
  /** The step it belongs to, for the progress bar. */
  step?: AutoRouteStep;
}

/** A step of the run, as timed: the turns, each service, the audit, and the alternatives compared. */
export type AutoRouteStep = 'turns' | 'ducts' | 'refrigerant' | 'condensate' | 'audit' | 'high-pair' | 'drainage-first' | 'unturned';

/** How long the run and each of its steps took (ms). It measures the run, not its answer. */
export interface AutoRouteTimings {
  totalMs: number;
  steps: Array<{ step: AutoRouteStep; ms: number }>;
  /** What the run's worker pool did (absent: no pool). */
  pool?: PoolReport;
}

const clockMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * What a run remembers for the next: each service step's answer and what went
 * into it. A step's answer depends only on that, so where it has not changed
 * the next run takes the answer from here instead of working it out again.
 */
export interface AutoRouteStepMemo {
  ducts?: { key: string; value: AutoRouteDuctResult };
  refrigerant?: { key: string; value: AutoRouteNetworkResult };
  condensate?: { key: string; value: CondensateGenerationResult };
  alternateCondensate?: { key: string; value: CondensateGenerationResult };
  alternateRefrigerant?: { key: string; value: AutoRouteNetworkResult };
  /** The pair on one level high in the void, and the drains under it: compared when a low pair stands across the drains. */
  highRefrigerant?: { key: string; value: AutoRouteNetworkResult };
  highCondensate?: { key: string; value: CondensateGenerationResult };
  /** The pipes laid again clear of where the drains had no way past them, and the drains after them. */
  clearRefrigerant?: { key: string; value: AutoRouteNetworkResult };
  clearCondensate?: { key: string; value: CondensateGenerationResult };
}

export interface UnifiedAutoRouteOptions {
  services: AutoRouteServices;
  refrigerant: Omit<AutoRouteNetworkOptions, 'onProgress'>;
  condensate: {
    settings: CondensateDesignSettings;
    walls?: Wall[];
    rooms?: Room[];
    unitIds?: string[];
    gullyIds?: string[];
  };
  /** Duct design (and the duct settings every step plans duct bodies with). */
  duct?: AutoRouteDuctOptions;
  /** Auto-turn: 4-way cassettes turned for shorter runs before anything is routed (absent: none). */
  orientation?: AutoTurnSettings;
  /**
   * The building (its roof, slab and ceilings): every service kept inside the ceiling void. Its levels come in the
   * services' settings (the soffit, the ceiling plane); its keep-outs and void's floor here (buildingRoutingState.ts).
   * Absent: the drawing routes exactly as it did before buildings.
   */
  building?: RoutingBuilding | null;
  onProgress?: (progress: UnifiedAutoRouteProgress) => void;
  /** Hears the run's work as it is planned, begun, advanced and finished (autoRouteWork.ts), for the progress bar. */
  onWork?: (events: WorkEvent[]) => void;
  /** Hears the proposal so far as each service finishes: to look at (only the run's final answer can be applied). */
  onPartial?: (result: UnifiedAutoRouteResult) => void;
  /** The last run's steps (onMemo): what has not changed is not worked out again. */
  previous?: AutoRouteStepMemo;
  /** Hears this run's steps at its end, to give the next as `previous`. */
  onMemo?: (memo: AutoRouteStepMemo) => void;
}

export interface ServiceClash {
  elementIds: [string, string];
  services: [RoutedService, RoutedService];
  distanceMm: number | null;
  requiredMm: number | null;
  message: string;
  /** A proposed refrigerant hop resolves this contact once approved. */
  resolvedByHop: boolean;
}

export interface UnifiedAutoRouteResult {
  services: AutoRouteServices;
  /** How much of the proposed refrigerant runs level below the ceiling, in the rooms (mm; refrigerantCeilingCheck.ts). */
  refrigerantBelowCeilingMm?: number;
  /** Duct proposal (every unit's best life-cycle design). */
  ducts: AutoRouteDuctResult | null;
  /** Refrigerant proposal, already reduced to the ticked line(s). */
  refrigerant: AutoRouteNetworkResult | null;
  condensate: CondensateGenerationResult | null;
  clashes: ServiceClash[];
  issues: string[];
  /** Hard failures after auditing the assembled services and every proposed hop. */
  blockingIssues?: string[];
  /**
   * What is wrong with what it would lay, short of what stops Apply (routeFaultAudit.ts, worked out with the run on the
   * drawing's own checks): "Ready" is said only with none. Kept out of the golden master, as a run's timings are.
   */
  routeFaults?: RouteFault[];
  /** Entity references retained for focusing conflicts from the review. */
  blockingDetails?: ServiceRouteIssue[];
  coordination?: { strategy: 'refrigerant-first' | 'drainage-first'; candidatesEvaluated: number };
  /** The cassettes turned before routing (as they will be), and those kept as placed (why). */
  orientation?: { turns: UnitTurn[]; kept: UnitKept[]; units: HvacElement[] };
  timings?: AutoRouteTimings;
  /**
   * The units and terminals the ceiling void cannot take where they are (building/unitFit.ts, 'cannot'), whatever the
   * routes do: their boxes or bodies reach into the slab or roof. Set by the controller from the drawing (the review
   * says them as one problem; Put it right raises or lowers for them).
   */
  ceilingFits?: UnitFit[];
}

export function routedServiceOf(element: HvacElement | undefined): RoutedService {
  if (!element) return 'other';
  if (isDuctElement(element)) return readDuctRunSpec(element)?.service === 'return' ? 'return-duct' : 'supply-duct';
  if (isCondensatePipe(element)) return 'condensate';
  if (element.type === 'refrigerant-pipe') return resolveRefrigerantPipeSpec(element.properties).lineKind;
  if (element.type === 'refrigerant-pipe-pair') return 'both';
  if (element.type === 'refrigerant-branch-kit' || isRefrigerantBranchKitElement(element)) {
    const selection = resolveRefrigerantBranchKitLineSelection(element);
    return selection === 'gas' || selection === 'liquid' ? selection : 'both';
  }
  return 'other';
}

const CONNECTION_REFERENCE_KEY = /(?:sourceElementId|hostElementId|snapSourceElementId)$/i;

function connectionReferences(value: unknown, into: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const entry of value) connectionReferences(entry, into);
  } else if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      if (CONNECTION_REFERENCE_KEY.test(key) && typeof entry === 'string') into.push(entry);
      else connectionReferences(entry, into);
    }
  }
  return into;
}

/** Groups refrigerant elements and their equipment into circuits (one per outdoor unit) by what they connect to. */
function refrigerantCircuits(elements: readonly HvacElement[]): (id: string) => string {
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    let root = id;
    while ((parent.get(root) ?? root) !== root) root = parent.get(root)!;
    parent.set(id, root);
    return root;
  };
  const union = (a: string, b: string) => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent.set(rootA, rootB);
  };
  for (const element of elements) {
    for (const id of connectionReferences(element.properties)) union(element.id, id);
    const owner = getAutoRouteOwnership(element);
    if (owner) union(element.id, owner.outdoorUnitId);
  }
  return find;
}

/**
 * Keeps only the ticked refrigerant line from a paired proposal. The partner
 * line's existing pipes and kits are left untouched (never removed or
 * updated), so its current layout survives next to the new line.
 *
 * The engine designs, keeps or rebuilds a whole circuit (both lines). When it
 * rebuilds a circuit whose partner line stays in place, the new ticked line is
 * only kept if it does not run into that partner; otherwise the circuit is
 * left exactly as it is, because gas and liquid of an existing circuit have to
 * be rerouted together.
 */
export function reduceRefrigerantResultToLine(
  result: AutoRouteNetworkResult,
  scene: readonly HvacElement[],
  line: 'gas' | 'liquid',
): AutoRouteNetworkResult {
  const partner = line === 'gas' ? 'liquid' : 'gas';
  const byId = new Map(scene.map((element) => [element.id, element]));
  const keeps = (element: HvacElement | undefined) => {
    const service = routedServiceOf(element);
    return service === line || service === 'both';
  };
  const add = result.elementsToAdd.filter(keeps);
  const removeIds = result.removeElementIds.filter((id) => keeps(byId.get(id)));
  const updates = result.updates.filter((element) => keeps(byId.get(element.id) ?? element));

  const isRefrigerant = (element: HvacElement) => ['gas', 'liquid', 'both'].includes(routedServiceOf(element));
  const circuitOf = refrigerantCircuits([...scene.filter(isRefrigerant), ...result.elementsToAdd, ...result.updates]);
  const proposedByCircuit = new Map<string, HvacElement[]>();
  for (const element of [...add, ...updates]) {
    const circuit = circuitOf(element.id);
    proposedByCircuit.set(circuit, [...(proposedByCircuit.get(circuit) ?? []), element]);
  }
  const dropped = new Set<string>();
  let issues = [...result.issues];
  for (const [circuit, proposed] of proposedByCircuit) {
    if (!findNewNetworkPipeClashes([...scene], proposed, removeIds).length) continue;
    dropped.add(circuit);
    const outdoorUnit = scene.find((element) => element.type === 'outdoor-unit' && circuitOf(element.id) === circuit);
    const name = outdoorUnit?.label || outdoorUnit?.id || 'Circuit';
    // The engine's notes about rebuilding this circuit no longer apply.
    if (outdoorUnit) issues = issues.filter((issue) => !issue.startsWith(`${name}:`));
    issues.push(`${name}: the new ${line} line would run into the existing ${partner} line, which stays where it is. `
      + `Gas and liquid of an existing circuit are rerouted together — tick both lines to reroute it. It was left unchanged.`);
  }
  const kept = (id: string) => !dropped.has(circuitOf(id));
  // Units of a circuit left unchanged keep whatever connections they have.
  const unconnectedIndoorIds = result.unconnectedIndoorIds.filter(kept);
  const reduced: AutoRouteNetworkResult = {
    ...result,
    elementsToAdd: add.filter((element) => kept(element.id)),
    removeElementIds: removeIds.filter(kept),
    updates: updates.filter((element) => kept(element.id)),
    connectedIndoorIds: result.connectedIndoorIds.filter(kept),
    unconnectedIndoorIds,
    complete: result.complete || (result.unconnectedIndoorIds.length > 0 && unconnectedIndoorIds.length === 0),
    issues,
  };
  if (reduced.elementsToAdd.length) {
    reduced.issues.push(`Only the ${line} line was created; the paired layout keeps room for the ${partner} line.`);
  }
  return reduced;
}

export interface HvacElementUpdate {
  id: string;
  updates: Partial<HvacElement>;
}

/**
 * Folds approved refrigerant hops into the refrigerant part of one Apply.
 * A hop on a run this Apply ADDS edits that new element; a hop on a run it
 * UPDATES merges into that update; the rest are hops on untouched existing
 * runs and are returned separately. Either way the hopped run is a deliberate
 * edit, so its generated network is kept (retain) on the next Auto route.
 */
export function foldRefrigerantHopUpdates(
  add: readonly HvacElement[],
  updates: readonly HvacElementUpdate[],
  hops: readonly HvacElementUpdate[],
): { add: HvacElement[]; updates: HvacElementUpdate[]; existing: HvacElementUpdate[] } {
  const nextAdd = [...add];
  const nextUpdates = [...updates];
  const existing: HvacElementUpdate[] = [];
  for (const hop of hops) {
    const addIndex = nextAdd.findIndex((element) => element.id === hop.id);
    const updateIndex = nextUpdates.findIndex((entry) => entry.id === hop.id);
    if (addIndex >= 0) {
      const original = nextAdd[addIndex]!;
      nextAdd[addIndex] = retainGeneratedPipeEdit(original, { ...original, ...hop.updates, id: original.id });
    } else if (updateIndex >= 0) {
      nextUpdates[updateIndex] = { id: hop.id, updates: { ...nextUpdates[updateIndex]!.updates, ...hop.updates } };
    } else {
      existing.push(hop);
    }
  }
  return { add: nextAdd, updates: nextUpdates, existing };
}

/** The scene as it will be once a refrigerant proposal is applied. */
export function applyRefrigerantProposal(scene: readonly HvacElement[], result: AutoRouteNetworkResult | null): HvacElement[] {
  if (!result) return [...scene];
  const removed = new Set(result.removeElementIds);
  const updates = new Map(result.updates.map((element) => [element.id, element]));
  return [
    ...scene.filter((element) => !removed.has(element.id)).map((element) => updates.get(element.id) ?? element),
    ...result.elementsToAdd,
  ];
}

/** Compose before checking: terminal moves and approved hops affect other services. */
export function unifiedRouteCommand(result: Pick<UnifiedAutoRouteResult, 'ducts' | 'refrigerant' | 'condensate' | 'orientation'>): ServiceRouteCommand {
  return {
    add: [...(result.ducts?.elementsToAdd ?? []), ...(result.refrigerant?.elementsToAdd ?? []), ...(result.condensate?.elementsToAdd ?? [])],
    removeIds: [...(result.ducts?.removeElementIds ?? []), ...(result.refrigerant?.removeElementIds ?? []), ...(result.condensate?.removeElementIds ?? [])],
    updates: [
      // The cassettes turned first: the routes are laid to them as turned.
      ...unitTurnCommandUpdates(result.orientation),
      ...terminalSpigotUpdates(result.ducts?.terminalUpdates ?? []), ...(result.refrigerant?.updates ?? []).map((element) => ({ id: element.id, updates: element })),
    ],
  };
}

/** The updates that turn an Auto route's turned units (their rotation, and who set it). */
export function unitTurnCommandUpdates(orientation: UnifiedAutoRouteResult['orientation']): HvacElementUpdate[] {
  return (orientation?.units ?? []).map((unit) => ({ id: unit.id, updates: { rotation: unit.rotation, properties: unit.properties } }));
}

/**
 * The duct design with the units it could not design turned to face their terminals, as far as that gets them
 * designed: a unit a turn does not help stays as placed, with the advice it had.
 */
function withDuctedUnitsTurned(
  scene: HvacElement[], asPlaced: AutoRouteDuctResult, design: (from: HvacElement[], pass: DuctTurnPass) => AutoRouteDuctResult,
  options: { walls: readonly Wall[]; replaceable: ReadonlySet<string>; skipPass: (pass: DuctTurnPass) => void; outOfTime: () => boolean },
): AutoRouteDuctResult {
  const planned = planDuctedUnitTurns(scene, asPlaced.units, options);
  // A pass with units turned designs every unit again: not where a unit's time already ran out (it would be designed
  // again with none left). The units a turn would have helped say why they were not turned.
  if (planned.turns.length && options.outOfTime()) {
    const why = 'a unit ran out of time (Route defaults, Time per unit), so no unit was turned and designed again';
    planned.kept.push(...planned.turns.map((turn) => ({ unitId: turn.unitId, label: turn.label, reason: why })));
    planned.turns.length = 0;
  }
  const asPlacedWithKept = planned.kept.length ? { ...asPlaced, unitTurns: { turns: [], kept: planned.kept } } : asPlaced;
  if (!planned.turns.length) {
    options.skipPass('turned');
    options.skipPass('turned-again');
    return asPlacedWithKept;
  }
  const designedIn = (result: AutoRouteDuctResult) => result.units.filter((unit) => unit.status === 'designed').map((unit) => unit.unitId);
  let turns = planned.turns;
  let turned = design(applyUnitTurns(scene, turns), 'turned');
  const helped = turns.filter((turn) => designedIn(turned).includes(turn.unitId));
  if (!helped.length) {
    options.skipPass('turned-again');
    return asPlacedWithKept;
  }
  if (helped.length < turns.length) {
    turns = helped;
    turned = design(applyUnitTurns(scene, turns), 'turned-again');
  } else options.skipPass('turned-again');
  return designedIn(turned).length > designedIn(asPlaced).length ? { ...turned, unitTurns: { turns, kept: planned.kept } } : asPlacedWithKept;
}

/** The duct passes a turn may add: designed again with units turned (and once more, with only those it helped). */
type DuctTurnPass = 'turned' | 'turned-again';

/** Every run a turned cassette had is replaced (its ports moved: a run kept would no longer reach it). */
function turnsHold(scene: readonly HvacElement[], result: UnifiedAutoRouteResult, turns: readonly UnitTurn[]): boolean {
  const removed = new Set(unifiedRouteCommand(result).removeIds ?? []);
  return turns.every((turn) => unitRuns(scene, turn.unitId).every((run) => removed.has(run.id)));
}

export { incompleteDuctRouteRefusal, incompleteServiceRouteRefusal } from './autoRouteCompleteness';

function auditUnifiedCandidate(originalScene: HvacElement[], result: UnifiedAutoRouteResult, options: UnifiedAutoRouteOptions): UnifiedAutoRouteResult {
  const previous = getActivePipeRoutingSettings();
  const settings = effectiveAutoRouteSettings(options.refrigerant.profile, options.refrigerant.settings,
    applyServiceRouteCommand(originalScene, unifiedRouteCommand(result)));
  setActivePipeRoutingSettings(settings);
  try {
    return auditCandidateWithSettings(originalScene, result, { ...options, refrigerant: { ...options.refrigerant, settings } });
  } finally {
    setActivePipeRoutingSettings(previous);
  }
}

function auditCandidateWithSettings(originalScene: HvacElement[], result: UnifiedAutoRouteResult, options: UnifiedAutoRouteOptions): UnifiedAutoRouteResult {
  const { hops, withHops, hoppedScene } = assembleWithHops(originalScene, result, options);
  const blockingDetails = serviceRouteCommitDiagnostics(originalScene, withHops, { condensate: options.condensate.settings, routing: options.refrigerant.settings,
    ducts: options.duct?.settings, profile: options.refrigerant.profile, walls: options.refrigerant.walls });
  const blockingIssues = [...new Set([
    ...blockingDetails.map(issue => issue.message),
    ...hops.rejected.map((entry) => entry.reason),
    ...(result.condensate ? [incompleteCondensateRefusal(originalScene, result.condensate)].filter((issue): issue is string => Boolean(issue)) : []),
    ...[incompleteServiceRouteRefusal(result)].filter((issue): issue is string => Boolean(issue)),
  ])];
  const clashes = [
    ...auditServiceClashes(applyDuctProposal(originalScene, result.ducts), result.refrigerant, result.condensate, hoppedScene),
    ...(options.duct ? auditDuctClashes(originalScene, result.ducts, result.refrigerant, result.condensate, options.duct,
      { scene: hoppedScene, changedIds: hops.updates.map((entry) => entry.id) }) : []),
  ];
  let refrigerant = result.refrigerant;
  if (refrigerant && hops.updates.length) {
    // Compare the material, bends and risers of the actual proposed assembly,
    // including conditional hops; never rank their shorter pre-hop routes.
    const evaluations = refrigerant.evaluations.map((evaluation) => {
      const outdoorUnitId = evaluation.paths[0]?.outdoorUnitId;
      if (!outdoorUnitId) return evaluation;
      return evaluateAutoRouteNetwork({ elements: hoppedScene, outdoorUnitId,
        indoorUnitIds: [...new Set(evaluation.paths.map((path) => path.indoorUnitId))],
        profile: options.refrigerant.profile, rates: options.refrigerant.rates,
        objective: options.refrigerant.objective, walls: options.refrigerant.walls });
    });
    refrigerant = { ...refrigerant, evaluations, metrics: aggregateAutoRouteMetrics(evaluations) };
  }
  // Mains belong above the ceiling: where this candidate lays any below it, in the rooms, it says so (and ranks after one that does not).
  const proposed = new Set([...(result.refrigerant?.elementsToAdd ?? []), ...(result.refrigerant?.updates ?? [])].map((element) => element.id));
  const rooms = options.condensate.rooms ?? [];
  // (With a building, its ceilings' face: where the rooms end.)
  const ceilingMm = options.building?.ceilingFaceMm ?? buildingCeiling(originalScene, rooms).ceilingMm;
  const below = proposed.size ? refrigerantBelowCeiling(hoppedScene.filter((element) => proposed.has(element.id)), rooms, ceilingMm).lengthMm : 0;
  const belowNote = below >= 500
    ? [`Refrigerant mains run ${(below / 1000).toFixed(1)} m below the ${Math.round(ceilingMm)} mm ceiling, in the rooms: the ceiling void had no way for them that reaches every unit. They are flagged on the drawing: raise them where the void allows, or box them in.`]
    : [];
  return { ...result, refrigerant, clashes, blockingIssues, blockingDetails, refrigerantBelowCeilingMm: below,
    issues: [...new Set([...belowNote, ...result.issues, ...blockingIssues])] };
}

/**
 * `result` with its ducts as given (the same ducts, insulated or bare: duct/previewInsulation.ts), checked again as it
 * will be built: its clashes, what blocks Apply. Nothing is routed again.
 */
export function withDuctRuns(drawnScene: HvacElement[], result: UnifiedAutoRouteResult, ducts: AutoRouteDuctResult, options: UnifiedAutoRouteOptions): UnifiedAutoRouteResult {
  const previousBuilding = setActiveRoutingBuilding(options.building ?? null);
  const previousDucts = getActiveDuctSettings();
  if (options.duct) setActiveDuctSettings(options.duct.settings);
  try {
    const scene = result.orientation?.turns.length ? applyUnitTurns(drawnScene, result.orientation.turns) : drawnScene;
    // (What the first check said is left to the new one.)
    const stale = new Set(result.blockingIssues ?? []);
    const issues = result.issues.filter((issue) => !stale.has(issue) && !issue.startsWith('Refrigerant mains run '));
    return auditUnifiedCandidate(scene, { ...result, ducts, issues }, options);
  } finally {
    setActiveRoutingBuilding(previousBuilding);
    setActiveDuctSettings(previousDucts);
  }
}

/** A result's whole proposal on the drawing it was made on, every proposed hop made. */
function assembleWithHops(originalScene: readonly HvacElement[], result: UnifiedAutoRouteResult, options: UnifiedAutoRouteOptions) {
  const command = unifiedRouteCommand(result);
  const assembled = applyServiceRouteCommand(originalScene, command);
  const hops = buildRefrigerantHopUpdates(assembled, result.condensate?.hopProposals ?? [], options.condensate.settings, options.refrigerant.settings);
  const folded = foldRefrigerantHopUpdates([...(command.add ?? [])], [...(command.updates ?? [])], hops.updates);
  const withHops = { ...command, add: folded.add, updates: [...folded.updates, ...folded.existing] };
  return { hops, withHops, hoppedScene: applyServiceRouteCommand(originalScene, withHops) };
}

/** The drawing as Apply would leave it (every hop approved), assembled with the settings the final audit assembles with. */
export function proposedDrawing(drawnScene: readonly HvacElement[], result: UnifiedAutoRouteResult, options: UnifiedAutoRouteOptions): HvacElement[] {
  const previous = getActivePipeRoutingSettings();
  const settings = effectiveAutoRouteSettings(options.refrigerant.profile, options.refrigerant.settings,
    applyServiceRouteCommand(drawnScene, unifiedRouteCommand(result)));
  setActivePipeRoutingSettings(settings);
  try {
    return assembleWithHops(drawnScene, result, { ...options, refrigerant: { ...options.refrigerant, settings } }).hoppedScene;
  } finally {
    setActivePipeRoutingSettings(previous);
  }
}

/** One Auto route run, in a routing session (routingSession.ts): what each step works out is reused by the next. */
export async function planUnifiedAutoRoute(drawnScene: HvacElement[], options: UnifiedAutoRouteOptions): Promise<UnifiedAutoRouteResult> {
  // The building for this run only (put back after, whatever happens).
  const previousBuilding = setActiveRoutingBuilding(options.building ?? null);
  try {
    // Pipes (and drains, with them) are designed in hard copper where hard copper reaches, and the pipes' branches made
    // soft at the end, only where the soft shape touches nothing the final check would name (softenSelected): the drains
    // find their way past the same pipes as without soft copper.
    const services = options.services;
    const softAtEnd = (services.gas || services.liquid) && options.refrigerant.settings.softCopperBranches;
    const planned = softAtEnd ? { ...options, refrigerant: { ...options.refrigerant, softenLater: true } } : options;
    const result = await inRoutingSession(() => withWorkLog(options.onWork, () => planUnified(drawnScene, planned)));
    return softAtEnd ? softenSelected(drawnScene, result, options) : result;
  } finally {
    setActiveRoutingBuilding(previousBuilding);
  }
}

/**
 * The chosen answer's refrigerant branches made soft copper where the soft shape touches nothing that stays: the
 * equipment, the ducts and the drains of this answer (softenBranches). Each line changed keeps its record of what Auto
 * route made, so it does not read as edited by hand. The answer is then measured and checked again as it will be built:
 * its lengths, bends and cost, its clashes, what blocks Apply, the length below the ceiling.
 */
function softenSelected(drawnScene: HvacElement[], result: UnifiedAutoRouteResult, options: UnifiedAutoRouteOptions): UnifiedAutoRouteResult {
  const settings = options.refrigerant.settings;
  const refrigerant = result.refrigerant;
  if (!refrigerant?.elementsToAdd.length) return result;
  const scene = result.orientation?.turns.length ? applyUnitTurns(drawnScene, result.orientation.turns) : drawnScene;
  const removed = new Set([...refrigerant.removeElementIds, ...(result.condensate?.removeElementIds ?? [])]);
  const others = [...applyDuctProposal(scene, result.ducts).filter((element) => !removed.has(element.id)), ...(result.condensate?.elementsToAdd ?? [])];
  const outdoor = new Set(others.filter((element) => element.type === 'outdoor-unit').map((element) => element.id));
  const softened = softenBranches(refrigerant.elementsToAdd, others, settings, outdoor);
  if (softened === refrigerant.elementsToAdd) return result;
  const stamped = softened.map((element, index) => {
    if (element === refrigerant.elementsToAdd[index]) return element;
    const { autoRouteNetwork: ownership, ...properties } = element.properties;
    if (!ownership || typeof ownership !== 'object') return element;
    const bare = { ...element, properties };
    return { ...bare, properties: { ...properties, autoRouteNetwork: { ...(ownership as Record<string, unknown>), signature: autoRouteElementSignature(bare) } } };
  });
  // (What the first check said of the hard answer is said again of this one: its notes of length below the ceiling and
  // what blocks Apply are left to the new check.)
  const stale = new Set(result.blockingIssues ?? []);
  const issues = result.issues.filter((issue) => !stale.has(issue) && !issue.startsWith('Refrigerant mains run '));
  const measure = (network: HvacElement[]): UnifiedAutoRouteResult => {
    const softResult = { ...result, refrigerant: { ...refrigerant, elementsToAdd: network } };
    // (On the units as this run turned them: what every step designed against.)
    const assembled = applyServiceRouteCommand(scene, unifiedRouteCommand(softResult));
    const evaluations = refrigerant.evaluations.map((evaluation) => {
      const outdoorUnitId = evaluation.paths[0]?.outdoorUnitId;
      if (!outdoorUnitId) return evaluation;
      return evaluateAutoRouteNetwork({ elements: assembled, outdoorUnitId, indoorUnitIds: [...new Set(evaluation.paths.map((path) => path.indoorUnitId))],
        profile: options.refrigerant.profile, rates: options.refrigerant.rates, objective: options.refrigerant.objective, walls: options.refrigerant.walls });
    });
    return auditUnifiedCandidate(scene, { ...softResult, refrigerant: { ...softResult.refrigerant, evaluations, metrics: aggregateAutoRouteMetrics(evaluations) },
      issues }, options);
  };
  // A soft branch the final check finds in a clash the hard answer did not have (its formed offset against its partner
  // line or its own unit, beside the unit's connections) goes back to hard copper, and the answer is checked again.
  const pair = (ids: readonly string[]) => [...ids].sort().join('|');
  const before = new Set(result.clashes.map((clash) => pair(clash.elementIds)));
  let network = stamped;
  let measured = measure(network);
  for (let pass = 0; pass < SOFT_CHECK_PASSES; pass += 1) {
    const softIds = new Set(network.filter((element, index) => element !== refrigerant.elementsToAdd[index]).map((element) => element.id));
    const blamed = new Set(measured.clashes.filter((clash) => !before.has(pair(clash.elementIds)))
      .flatMap((clash) => clash.elementIds).filter((id) => softIds.has(id)));
    if (!blamed.size) break;
    network = network.map((element, index) => (blamed.has(element.id) ? refrigerant.elementsToAdd[index]! : element));
    measured = measure(network);
  }
  return measured;
}

/** How often the soft branches are checked again after some went back to hard copper (softenSelected). */
const SOFT_CHECK_PASSES = 3;

/** Codes of the duct shapes, as the progress bar's numbers carry them. */
const DUCT_SHAPE_CODES: Record<string, number> = { rectangular: 1, rect: 2, round: 3, optimal: 4 };

/** A step of a run as the progress bar is first told it. */
export interface RunWorkStep {
  id: 'turns' | 'ducts' | 'refrigerant' | 'condensate' | 'audit' | 'drainage-first' | 'unturned' | 'finish';
  kind: string;
  /** What its time is expected from. */
  f: WorkFeatures;
  /** Only some runs do it. */
  maybe?: true;
}

/**
 * The steps a run takes, each with the numbers its time is expected from: what the run's worker first tells the
 * progress bar, and what the page works out for itself before the worker's first word (the same function, so the
 * same plan). `workers`: the pool's size. Each step says more as it starts.
 */
export function runWorkOutline(scene: readonly HvacElement[], options: Pick<UnifiedAutoRouteOptions, 'services' | 'refrigerant' | 'condensate' | 'duct' | 'orientation'>,
  workers: number): RunWorkStep[] {
  const { services } = options;
  const wantsRefrigerant = services.gas || services.liquid;
  const routeDucts = wantsDucts(services) && Boolean(options.duct);
  if (!wantsRefrigerant && !services.condensate && !routeDucts) return [];
  const count = (test: (element: HvacElement) => boolean) => scene.filter(test).length;
  const indoor = count((element) => element.category === 'indoor-unit' || element.type === 'ducted-ac' || element.type === 'ceiling-cassette-ac');
  // (Every unit ducts start from, ducted or packaged: the duct part of the work.)
  const ducted = count(isAirSystemUnit);
  const cassettes = count((element) => element.type === 'ceiling-cassette-ac');
  const terminals = scene.filter(isDuctTerminalElement);
  const supply = terminals.filter((element) => readDuctTerminalSpec(element)?.service !== 'return').length;
  const gullies = count(isCondensateGully);
  const walls = options.refrigerant.walls?.length ?? options.condensate.walls?.length ?? 0;
  const rooms = options.condensate.rooms?.length ?? 0;
  const pipes = count((element) => element.type === 'refrigerant-pipe' || element.type === 'refrigerant-pipe-pair' || isCondensatePipe(element));
  const ducts = count(isDuctElement);
  const scope = options.refrigerant.selectedIds?.length ?? 0;
  const common = { indoor, ducted, cassettes, walls, rooms, elements: scene.length, ...(scope ? { selected: scope } : {}) };
  const steps: RunWorkStep[] = [];
  if (options.orientation?.enabled && (wantsRefrigerant || services.condensate)) steps.push({ id: 'turns', kind: 'turns', f: { ...common } });
  if (routeDucts) {
    steps.push({ id: 'ducts', kind: 'ducts', f: { ...common, terminals: terminals.length, supply, return: terminals.length - supply,
      shape: DUCT_SHAPE_CODES[options.duct?.shape ?? 'rectangular'] ?? 0, rebuild: options.duct?.rebuildExisting ? 1 : 0, existingDucts: ducts,
      ...(options.duct?.unitIds ? { selectedUnits: options.duct.unitIds.length } : {}) } });
  }
  const ductsAfter = ducts + (routeDucts ? terminals.length : 0);
  if (wantsRefrigerant) {
    steps.push({ id: 'refrigerant', kind: 'refrigerant', f: { ...common, outdoor: count((element) => element.type === 'outdoor-unit'), workers, pipes,
      ducts: ductsAfter, sideBySide: options.refrigerant.settings.pairArrangement !== 'stacked' ? 1 : 0, line: services.gas && services.liquid ? 2 : 1 } });
  }
  if (services.condensate) steps.push({ id: 'condensate', kind: 'condensate', f: { ...common, gullies, pipes, ducts: ductsAfter } });
  steps.push({ id: 'audit', kind: 'audit', f: { ...common, pipes, ducts } });
  if (wantsRefrigerant && services.condensate) steps.push({ id: 'drainage-first', kind: 'drainage-first', f: { ...common, gullies, workers }, maybe: true });
  if (options.orientation?.enabled) steps.push({ id: 'unturned', kind: 'unturned', f: { ...common }, maybe: true });
  // The answer put together and handed over (it ends when the page has it).
  steps.push({ id: 'finish', kind: 'finish', f: { ...common, pipes, ducts } });
  return steps;
}

/**
 * Tells the progress bar the run's steps (autoRouteWork.ts) and what settles its extra work before anything is
 * routed; returns the steps' ids (null: a step this run does not take).
 */
function declareRunWork(scene: readonly HvacElement[], options: UnifiedAutoRouteOptions) {
  const ids: Partial<Record<RunWorkStep['id'], string>> = {};
  for (const step of runWorkOutline(scene, options, activeTaskRunner().concurrency)) {
    ids[step.id] = declareWork(step.id, step.kind, step.f, step.maybe ? { maybe: true } : {});
  }
  factWork('objective-cost', options.refrigerant.objective === 'cost' ? 1 : 0);
  factWork('gullies', scene.filter(isCondensateGully).length);
  if (options.previous) factWork('previous-drainage-first', options.previous.alternateCondensate || options.previous.alternateRefrigerant ? 1 : 0);
  return {
    turns: ids.turns ?? null, ducts: ids.ducts ?? null, refrigerant: ids.refrigerant ?? null, condensate: ids.condensate ?? null,
    audit: ids.audit ?? declareWork('audit', 'audit'), drainageFirst: ids['drainage-first'] ?? null, unturned: ids.unturned ?? null,
    finish: ids.finish ?? declareWork('finish', 'finish'),
  };
}

/**
 * The progress line for refrigerant: the units the leading start has connected so far, first (a narrow line still
 * shows them), then which starts these are.
 */
function refrigerantWords(prefix: string, step: { stage: string; completed: number; total: number }): string {
  const count = step.total > 0 ? `${Math.min(step.completed, step.total)} of ${step.total} units connected` : '';
  return `${prefix}: ${[count, step.stage].filter(Boolean).join(' · ')}`;
}

/** A pair low in the void may hop over a drain at the odd crossing: one crossing (both its lines) for this many units. */
const UNITS_PER_ACCEPTED_HOP = 5;
/** How far either side of a place the drains had no way past the pipes keep clear of it when laid again (mm). */
const DRAIN_WAY_HALF_MM = 450;
/** A place that near a unit's refrigerant connection is the unit's own rise: the pipes are not kept from it (mm). */
const UNIT_CONNECTION_KEEP_MM = 1200;

/** How a pair laid low was laid, in words that open a sentence. */
function laidAsked(refrigerant: AutoRouteNetworkResult | null): string {
  const lifted = refrigerant?.elementsToAdd.some((element) => element.type === 'refrigerant-pipe'
    && (element.properties.networkLevelPlan as { lifts?: unknown } | undefined)?.lifts === true);
  return lifted ? 'On one level low in the void' : 'On two levels low in the void';
}

/** The pair as Auto route laid it low in the void, on two levels or on one (its branches lifted): its pipes say so. */
function laidLowInVoid(refrigerant: AutoRouteNetworkResult | null): boolean {
  return Boolean(refrigerant?.elementsToAdd.some((element) => {
    if (element.type !== 'refrigerant-pipe') return false;
    const plan = element.properties.networkLevelPlan as { arrangement?: unknown; gasElevationMm?: unknown; liquidElevationMm?: unknown; lifts?: unknown } | undefined;
    return plan?.arrangement === 'side-by-side' && typeof plan.gasElevationMm === 'number' && typeof plan.liquidElevationMm === 'number'
      && (Math.abs(plan.gasElevationMm - plan.liquidElevationMm) > 0.5 || plan.lifts === true);
  }));
}

/** Why the drainage-first layout is compared, in a few words for the progress line (the first reason that holds). */
function drainageFirstReason(facts: { objectiveCost: boolean; refrigerantLeftOut: number; drainsUnconnected: number; hops: number; clashes: number; blockers: number }): string {
  const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  if (facts.refrigerantLeftOut) return `refrigerant left ${plural(facts.refrigerantLeftOut, 'unit', 'units')} out`;
  if (facts.drainsUnconnected) return `${plural(facts.drainsUnconnected, 'drain', 'drains')} could not be connected`;
  if (facts.hops) return `the drains needed ${plural(facts.hops, 'hop', 'hops')}`;
  if (facts.clashes) return `${plural(facts.clashes, 'clash was', 'clashes were')} left`;
  if (facts.blockers) return `${plural(facts.blockers, 'issue', 'issues')} would stop Apply`;
  if (facts.objectiveCost) return 'Lowest cost compares both layouts';
  return 'to compare';
}

async function planUnified(drawnScene: HvacElement[], options: UnifiedAutoRouteOptions): Promise<UnifiedAutoRouteResult> {
  const { services } = options;
  const progress = options.onProgress ?? (() => undefined);
  const issues: string[] = [];
  const wantsRefrigerant = services.gas || services.liquid;
  const routeDucts = wantsDucts(services) && Boolean(options.duct);
  if (!wantsRefrigerant && !services.condensate && !routeDucts) {
    return { services, ducts: null, refrigerant: null, condensate: null, clashes: [], issues: ['Tick at least one service to route.'] };
  }
  const runStarted = clockMs();
  const steps: AutoRouteTimings['steps'] = [];
  let stepStarted = runStarted;
  const lap = (step: AutoRouteStep) => {
    const now = clockMs();
    steps.push({ step, ms: now - stepStarted });
    stepStarted = now;
  };
  const memo: AutoRouteStepMemo = {};
  /**
   * A service step: its answer from the last run when `inputs` (everything it reads) are what they were. `piece` is
   * its piece of the progress bar's work: begun here, and said to be reused when the last run's answer is taken.
   */
  const remembered = async <K extends keyof AutoRouteStepMemo, T extends NonNullable<AutoRouteStepMemo[K]>['value']>(name: K, inputs: unknown, work: () => T | Promise<T>, piece: string | null): Promise<T> => {
    if (piece) beginWork(piece);
    try {
      if (!options.onMemo) return await work();
      const key = contentKey(inputs);
      const earlier = options.previous?.[name];
      let value: T;
      if (earlier?.key === key) {
        value = earlier.value as T;
        if (piece) skipWork(piece, 'reused');
      } else value = await work();
      (memo as Record<string, { key: string; value: unknown }>)[name] = { key, value };
      return value;
    } finally {
      if (piece) endWork(piece);
    }
  };
  const turnsFirst = Boolean(options.orientation?.enabled && (wantsRefrigerant || services.condensate));
  // The run's steps, for the progress bar.
  const work = declareRunWork(drawnScene, options);

  // First, the turns (see the module comment): every step below sees the cassettes turned.
  let originalScene = drawnScene;
  let orientation: UnifiedAutoRouteResult['orientation'];
  if (turnsFirst) {
    progress({ stage: 'Turning units for shorter runs', completed: 0, total: 0, step: 'turns' });
    beginWork(work.turns!);
    const replaceable = new Set([
      ...(services.condensate ? replaceableCondensatePipeIds(drawnScene, options.condensate.settings, options.condensate) : []),
      ...(services.gas && services.liquid ? replaceableGeneratedRefrigerantIds(drawnScene, options.refrigerant) : []),
    ]);
    const scope = options.refrigerant.selectedIds ?? options.condensate.unitIds;
    const planned = planUnitOrientations(drawnScene, {
      refrigerant: wantsRefrigerant, condensate: services.condensate, walls: options.condensate.walls ?? [],
      settings: options.orientation!, condensateSettings: options.condensate.settings, routing: options.refrigerant.settings,
      ...(scope ? { unitIds: scope } : {}), ...(options.condensate.gullyIds ? { gullyIds: options.condensate.gullyIds } : {}),
      replaceable,
    });
    if (planned.turns.length) {
      originalScene = applyUnitTurns(drawnScene, planned.turns);
      const turned = new Set(planned.turns.map((turn) => turn.unitId));
      orientation = { ...planned, units: originalScene.filter((element) => turned.has(element.id)) };
    } else if (planned.kept.length) orientation = { turns: [], kept: planned.kept, units: [] };
    endWork(work.turns!);
    lap('turns');
  }
  // Pipes are clash-checked against duct bodies planned with the document's duct settings (also in the worker).
  if (options.duct) setActiveDuctSettings(options.duct.settings);

  // Reserve only routes this operation is explicitly allowed to replace.
  // Otherwise an obsolete generated pipe can block the fixed duct collar before
  // the pipe planners get a chance to coordinate its replacement. Manual,
  // retained, locked and out-of-scope services remain real obstacles.
  const replacedDrains = services.condensate
    ? new Set(replaceableCondensatePipeIds(originalScene, options.condensate.settings, options.condensate))
    : new Set<string>();
  const replaceableRefrigerant = services.gas && services.liquid
    ? new Set(replaceableGeneratedRefrigerantIds(originalScene, options.refrigerant))
    : new Set<string>();
  const ductScene = originalScene.filter(element => !replacedDrains.has(element.id) && !replaceableRefrigerant.has(element.id));

  let ducts: AutoRouteDuctResult | null = null;
  if (routeDucts) {
    progress({ stage: 'Designing ducts', completed: 0, total: 0, step: 'ducts' });
    const wanted = { supply: Boolean(services.supplyDuct), return: Boolean(services.returnDuct) };
    // What a turn would take with it: the runs this Auto route replaces anyway.
    const replaceable = options.orientation?.enabled ? [...replacedDrains, ...replaceableRefrigerant,
      ...(options.duct!.rebuildExisting ? ductScene.filter(isDuctElement).map((element) => element.id) : [])].sort() : null;
    ducts = await remembered('ducts', [ductScene, wanted, options.duct, replaceable, options.building?.key ?? null], () => {
      // Each unit's time (Time per unit) is spent over every pass below, never had afresh (duct/ductUnitClock.ts).
      const clock = newDuctUnitClock();
      // The passes of the duct step: as placed, and (where units may turn) once or twice more with units turned.
      const passes: Record<'as-placed' | DuctTurnPass, string | null> = {
        'as-placed': declareWork('as-placed', 'duct-pass'),
        turned: replaceable ? declareWork('turned', 'duct-pass', undefined, { maybe: true }) : null,
        'turned-again': replaceable ? declareWork('turned-again', 'duct-pass', undefined, { maybe: true }) : null,
      };
      const designDucts = (from: HvacElement[], pass: 'as-placed' | DuctTurnPass) => {
        const piece = passes[pass];
        if (piece) beginWork(piece);
        try {
          return planAutoRouteDucts(from, wanted, options.duct!, (step) => progress({
            stage: `${pass === 'as-placed' ? 'Ducts' : 'Ducts, units turned'}: ${step.stage}`, completed: step.completed, total: step.total, step: 'ducts' }), clock);
        } finally {
          if (piece) endWork(piece);
        }
      };
      const asPlaced = designDucts(ductScene, 'as-placed');
      return replaceable ? withDuctedUnitsTurned(ductScene, asPlaced, designDucts, {
        walls: options.condensate.walls ?? [], replaceable: new Set(replaceable),
        skipPass: (pass) => { if (passes[pass]) skipWork(passes[pass]!); }, outOfTime: () => clock.outOfTime.size > 0,
      }) : asPlaced;
    }, work.ducts);
    issues.push(...ducts.issues);
    if (ducts.unitTurns) {
      // They stay turned for every step below, and in what is applied.
      originalScene = applyUnitTurns(originalScene, ducts.unitTurns.turns);
      const turns = [...(orientation?.turns ?? []), ...ducts.unitTurns.turns];
      const turned = new Set(turns.map((turn) => turn.unitId));
      orientation = { turns, kept: [...(orientation?.kept ?? []), ...ducts.unitTurns.kept], units: originalScene.filter((element) => turned.has(element.id)) };
    }
    lap('ducts');
    if (wantsRefrigerant || services.condensate) options.onPartial?.({ services, ducts, refrigerant: null, condensate: null, clashes: [], issues: [...issues], ...(orientation ? { orientation } : {}) });
  }
  // Every later step sees the new ducts as part of the drawing.
  const scene = applyDuctProposal(originalScene, ducts);

  let refrigerant: AutoRouteNetworkResult | null = null;
  // The drains follow, but where they end is fixed: the main keeps off their drops, as it can move and they cannot.
  const refrigerantScene = wantsRefrigerant ? [...scene.filter((element) => !replacedDrains.has(element.id)),
    ...(services.condensate ? reservedDrainDrops(scene, { ...options.condensate, topZ: options.refrigerant.settings.ceilingLimitMm }) : [])] : scene;
  // A split system's lines (each condensing unit to its paired air handler, split/splitRefrigerantPlanner.ts): laid
  // once, apart from the VRF networks (their own units, over the roof), and part of every candidate's refrigerant
  // below, so the candidates are compared with them alike. With split systems and no VRF one, the VRF planner's "place
  // an outdoor unit / indoor units" is not to the point, and the refrigerant is complete when the systems are laid.
  const splitPlan = services.gas && services.liquid ? planSplitLines(refrigerantScene, {
    ...(options.building?.outlines ? { roofOutlines: options.building.outlines } : {}),
    ...(options.refrigerant.selectedIds ? { unitIds: options.refrigerant.selectedIds } : {}),
  }) : null;
  const withSplitLines = (network: AutoRouteNetworkResult): AutoRouteNetworkResult => {
    if (!splitPlan || (!splitPlan.systems.length && !splitPlan.issues.length)) return network;
    const vrfIdle = !network.connectedIndoorIds.length && !network.unconnectedIndoorIds.length && !network.elementsToAdd.length;
    return {
      ...network,
      elementsToAdd: [...network.elementsToAdd, ...splitPlan.elementsToAdd],
      removeElementIds: [...network.removeElementIds, ...splitPlan.removeElementIds],
      issues: [...(splitPlan.systems.length ? network.issues.filter((issue) => !/^Place (an outdoor unit|or select indoor units) with/.test(issue)) : network.issues),
        ...splitPlan.issues],
      complete: vrfIdle && splitPlan.systems.length ? splitPlan.systems.every((system) => system.status !== 'failed') : network.complete,
    };
  };
  if (wantsRefrigerant) {
    progress({ stage: 'Routing refrigerant', completed: 0, total: 0, step: 'refrigerant' });
    const paired = await remembered('refrigerant', [refrigerantScene, options.refrigerant, options.duct?.settings, options.building?.key ?? null], () => planAutoRouteNetwork(refrigerantScene, {
      ...options.refrigerant,
      onProgress: (step) => progress({ stage: refrigerantWords('Refrigerant', step), completed: step.completed, total: step.total, step: 'refrigerant' }),
    }), work.refrigerant);
    refrigerant = services.gas && services.liquid
      ? paired
      : reduceRefrigerantResultToLine(paired, scene, services.gas ? 'gas' : 'liquid');
    // Never preview a refrigerant change that Apply would refuse: keep the
    // existing refrigerant, and design the drains around what is really there.
    const refusal = incompleteAutoRouteRefusal(refrigerant);
    if (refusal) {
      const names = refrigerant.unconnectedIndoorIds.map((id) => scene.find((element) => element.id === id)?.label || id);
      refrigerant = {
        ...refrigerant,
        elementsToAdd: [],
        removeElementIds: [],
        updates: [],
        issues: [
          `Refrigerant kept as it is: the best layout found connects ${refrigerant.connectedIndoorIds.length} of `
            + `${refrigerant.connectedIndoorIds.length + refrigerant.unconnectedIndoorIds.length} units and would replace the existing network`
            + `${names.length ? ` (not connected: ${names.join(', ')})` : ''}. ${refusal}`,
          // The engine's notes describe that layout; its claim of a rebuild no longer holds.
          ...refrigerant.issues.filter((issue) => !/circuit was rebuilt/i.test(issue)),
        ],
      };
    }
    refrigerant = withSplitLines(refrigerant);
    issues.push(...refrigerant.issues);
    factWork('refrigerant-left-out', refrigerant.unconnectedIndoorIds.length);
    lap('refrigerant');
    if (services.condensate) options.onPartial?.({ services, ducts, refrigerant, condensate: null, clashes: [], issues: [...issues], ...(orientation ? { orientation } : {}) });
  }

  let condensate: CondensateGenerationResult | null = null;
  if (services.condensate) {
    progress({ stage: 'Routing condensate around the refrigerant', completed: 0, total: 0, step: 'condensate' });
    const drainScene = applyRefrigerantProposal(scene, refrigerant);
    condensate = await remembered('condensate', [drainScene, options.condensate, options.refrigerant.settings, options.duct?.settings, options.building?.key ?? null], () => generateCondensateNetwork(drainScene, {
      settings: options.condensate.settings,
      routingSettings: options.refrigerant.settings,
      walls: options.condensate.walls,
      rooms: options.condensate.rooms,
      unitIds: options.condensate.unitIds,
      gullyIds: options.condensate.gullyIds,
      onProgress: (step) => progress({ stage: `Drains: ${step.stage}`, completed: step.completed, total: step.total, step: 'condensate' }),
    }), work.condensate);
    issues.push(...condensate.issues);
    factWork('drains-unconnected', condensate.metrics.unitsTotal - condensate.metrics.unitsConnected);
    factWork('drain-hops', condensate.hopProposals.length);
    lap('condensate');
  }

  progress({ stage: 'Checking clashes between services', completed: 0, total: 0, step: 'audit' });
  beginWork(work.audit);
  const baseline = auditUnifiedCandidate(originalScene, { services, ducts, refrigerant, condensate, clashes: [], issues }, options);
  endWork(work.audit);
  lap('audit');
  const candidates = [{ key: 'refrigerant-first', result: baseline }];
  // Ducts are the same in every candidate, so a unit with no duct layout blocks them all alike: it stays in each
  // result (Apply refuses on it), but the candidates are compared, and the retry decided, on everything else.
  const ductRefusal = incompleteDuctRouteRefusal({ services, ducts });
  const blockersOf = (result: UnifiedAutoRouteResult) => (result.blockingIssues ?? []).filter((issue) => issue !== ductRefusal);
  let leading = { result: baseline, refrigerant, condensate };
  const inTrouble = (result: UnifiedAutoRouteResult, drains: CondensateGenerationResult | null) => blockersOf(result).length > 0
    || result.clashes.some((clash) => !clash.resolvedByHop) || Boolean(drains && drains.metrics.unitsConnected < drains.metrics.unitsTotal);
  // Where the drains met the pipes and had no way past (a crossing with no clearance over or under), or got past only by a
  // hop of the pipes over them (a hop is fittings and an approval: it may stand where nothing better is, but a layout
  // without it ranks first), the pipes are laid again keeping clear of those places, then the drains after them: compared
  // like the others, first (clear, the high pair is not worked out), and before any drainage-first layout (which may put
  // the mains below the ceiling).
  const stuckAt = (_result: UnifiedAutoRouteResult, drains: CondensateGenerationResult | null): Point2D[] => [
    ...(drains?.crossings ?? []).filter((crossing) => crossing.relation === 'unresolved' && !crossing.overBody).map((crossing) => crossing.point),
    ...(drains?.hopProposals ?? []).map((proposal) => proposal.point)];
  // (Not where the trouble is at a unit's own connection, its rise into the unit: keeping clear of that would keep the
  // pipes from the unit itself.)
  const unitConnections = getRefrigerantPipeBundleSnapTargets(scene.filter((element) => element.category === 'indoor-unit'))
    .map((port) => port.point);
  const stuck = (wantsRefrigerant && condensate && refrigerant?.complete ? stuckAt(baseline, condensate) : [])
    .filter((point) => unitConnections.every((port) => Math.hypot(port.x - point.x, port.y - point.y) > UNIT_CONNECTION_KEEP_MM));
  if (stuck.length) {
    progress({ stage: 'The drains had no way past the pipes in places: laying the pipes again clear of them', completed: 0, total: 1, step: 'high-pair' });
    const clearPiece = declareWork('high-pair', 'drainage-first');
    beginWork(clearPiece);
    const keepOut = stuck.map((point, index) => ({ id: `drain-way-${index}`, minX: point.x - DRAIN_WAY_HALF_MM, minY: point.y - DRAIN_WAY_HALF_MM,
      maxX: point.x + DRAIN_WAY_HALF_MM, maxY: point.y + DRAIN_WAY_HALF_MM }));
    // (Grown again from the start the first search settled on: only the keep-outs changed. Its later rounds run as ever.)
    const clearOptions = { ...options.refrigerant, obstacles: [...(options.refrigerant.obstacles ?? []), ...keepOut],
      ...(refrigerant?.winningStarts ? { preferredStarts: refrigerant.winningStarts } : {}) };
    const clearPaired = await remembered('clearRefrigerant', [refrigerantScene, clearOptions, options.duct?.settings, options.building?.key ?? null], () => planAutoRouteNetwork(refrigerantScene, {
      ...clearOptions,
      onProgress: (step) => progress({ ...step, stage: refrigerantWords('Refrigerant clear of the drains', step), step: 'high-pair' }),
    }), declareWork('refrigerant', 'refrigerant', { alternate: 1, clear: 1 }));
    const clearRefrigerant = services.gas && services.liquid ? withSplitLines(clearPaired) : reduceRefrigerantResultToLine(clearPaired, scene, services.gas ? 'gas' : 'liquid');
    if (clearRefrigerant.complete && !incompleteAutoRouteRefusal(clearRefrigerant)) {
      const clearDrainScene = applyRefrigerantProposal(scene, clearRefrigerant);
      const clearDrains = await remembered('clearCondensate', [clearDrainScene, options.condensate, options.refrigerant.settings, options.duct?.settings, options.building?.key ?? null], () => generateCondensateNetwork(clearDrainScene, {
        settings: options.condensate.settings,
        routingSettings: options.refrigerant.settings,
        walls: options.condensate.walls,
        rooms: options.condensate.rooms,
        unitIds: options.condensate.unitIds,
        gullyIds: options.condensate.gullyIds,
        onProgress: (step) => progress({ stage: `Drains after the pipes laid clear: ${step.stage}`, completed: step.completed, total: step.total, step: 'high-pair' }),
      }), declareWork('condensate', 'condensate', { alternate: 1, clear: 1 }));
      const auditPiece = declareWork('audit', 'audit', { alternate: 1 });
      beginWork(auditPiece);
      const clear = auditUnifiedCandidate(originalScene, {
        services, ducts, refrigerant: clearRefrigerant, condensate: clearDrains, clashes: [],
        issues: [...(ducts?.issues ?? []), ...clearRefrigerant.issues, ...clearDrains.issues],
      }, options);
      endWork(auditPiece);
      candidates.push({ key: 'refrigerant-first-clear', result: clear });
      if (selectServiceRouteCandidate(candidates, options.refrigerant.objective).key === 'refrigerant-first-clear') {
        leading = { result: clear, refrigerant: clearRefrigerant, condensate: clearDrains };
      }
    }
    endWork(clearPiece);
    lap('high-pair');
  }
  // A pair laid on two levels low in the void lies in the height the drains fall through. Where they found no way past
  // it (or it would have to hop over them at more than the odd crossing), the same order is worked out with the pair
  // on one level high in the void, over the drains, and compared: clear, it is the answer, before any drainage-first
  // layout (whose pair, stacked, may lie below the ceiling).
  const askedLow = options.refrigerant.settings.pairArrangement === 'two-levels' || options.refrigerant.settings.pairArrangement === 'one-level-low';
  if (wantsRefrigerant && condensate && refrigerant?.complete && askedLow
    && laidLowInVoid(refrigerant) && leading.condensate && (inTrouble(leading.result, leading.condensate)
      || leading.condensate.hopProposals.length > 2 * Math.ceil(refrigerant.connectedIndoorIds.length / UNITS_PER_ACCEPTED_HOP))) {
    options.onPartial?.({ ...leading.result, ...(orientation ? { orientation } : {}) });
    progress({ stage: 'The drains found no clear way past the low pair: comparing the pair high in the void, over them', completed: 0, total: 1, step: 'high-pair' });
    const highPair = declareWork('high-pair', 'drainage-first');
    beginWork(highPair);
    const highOptions = { ...options.refrigerant, settings: { ...options.refrigerant.settings, pairArrangement: 'one-level-high' as const } };
    const highPaired = await remembered('highRefrigerant', [refrigerantScene, highOptions, options.duct?.settings, options.building?.key ?? null], () => planAutoRouteNetwork(refrigerantScene, {
      ...highOptions,
      onProgress: (step) => progress({ ...step, stage: refrigerantWords('Refrigerant high in the void', step), step: 'high-pair' }),
    }), declareWork('refrigerant', 'refrigerant', { alternate: 1, high: 1 }));
    const highRefrigerant = services.gas && services.liquid ? withSplitLines(highPaired) : reduceRefrigerantResultToLine(highPaired, scene, services.gas ? 'gas' : 'liquid');
    if (highRefrigerant.complete && !incompleteAutoRouteRefusal(highRefrigerant)) {
      const highDrainScene = applyRefrigerantProposal(scene, highRefrigerant);
      const highDrains = await remembered('highCondensate', [highDrainScene, options.condensate, highOptions.settings, options.duct?.settings, options.building?.key ?? null], () => generateCondensateNetwork(highDrainScene, {
        settings: options.condensate.settings,
        routingSettings: highOptions.settings,
        walls: options.condensate.walls,
        rooms: options.condensate.rooms,
        unitIds: options.condensate.unitIds,
        gullyIds: options.condensate.gullyIds,
        onProgress: (step) => progress({ stage: `Drains under the high pair: ${step.stage}`, completed: step.completed, total: step.total, step: 'high-pair' }),
      }), declareWork('condensate', 'condensate', { alternate: 1, high: 1 }));
      const auditPiece = declareWork('audit', 'audit', { alternate: 1 });
      beginWork(auditPiece);
      const high = auditUnifiedCandidate(originalScene, {
        services, ducts, refrigerant: highRefrigerant, condensate: highDrains, clashes: [],
        issues: [...(ducts?.issues ?? []), ...highRefrigerant.issues, ...highDrains.issues,
          `${laidAsked(refrigerant)} the pair lay across the drains, which fall through that height and found no clear way past it; so the pair runs on one level high in the void, over the drains, the liquid dipping under the gas at the branches.`],
      }, options);
      endWork(auditPiece);
      candidates.push({ key: 'refrigerant-first-high', result: high });
      // (The better of the two is what a drainage-first layout would have to beat.)
      if (selectServiceRouteCandidate(candidates, options.refrigerant.objective).key === 'refrigerant-first-high') {
        leading = { result: high, refrigerant: highRefrigerant, condensate: highDrains };
      }
    }
    endWork(highPair);
    lap('high-pair');
  }
  // A second, bounded order reserves the less flexible gravity route first.
  // Ducts are held fixed; compare complete final assemblies, never independently
  // optimized service scores that ignore each other's physical space.
  // (A pair low in the void may hop over a drain at the odd crossing, UNITS_PER_ACCEPTED_HOP: an answer otherwise clean
  // with no more crossings than that is not worked out again drains first.)
  const acceptedHops = 2 * Math.ceil((leading.refrigerant?.connectedIndoorIds.length ?? 0) / UNITS_PER_ACCEPTED_HOP);
  const retry = wantsRefrigerant && leading.condensate && (blockersOf(leading.result).length
    || leading.result.clashes.some(clash => !clash.resolvedByHop)
    || leading.condensate.hopProposals.length > acceptedHops || leading.condensate.metrics.unitsConnected < leading.condensate.metrics.unitsTotal
    || (leading.refrigerant && !leading.refrigerant.complete) || options.refrigerant.objective === 'cost');
  // Why it would be compared: what the progress line says, and what the progress bar is told.
  const retryFacts = {
    objectiveCost: options.refrigerant.objective === 'cost',
    refrigerantLeftOut: leading.refrigerant && !leading.refrigerant.complete ? leading.refrigerant.unconnectedIndoorIds.length : 0,
    drainsUnconnected: leading.condensate ? leading.condensate.metrics.unitsTotal - leading.condensate.metrics.unitsConnected : 0,
    hops: leading.condensate?.hopProposals.length ?? 0,
    clashes: leading.result.clashes.filter((clash) => !clash.resolvedByHop).length,
    blockers: blockersOf(leading.result).length,
  };
  if (work.drainageFirst) {
    factWork('baseline-clashes', retryFacts.clashes);
    factWork('baseline-blockers', retryFacts.blockers);
    factWork('drainage-first', retry ? 1 : 0);
  }
  if (retry) {
    // (What is found so far can be looked at while the alternative is worked out.)
    options.onPartial?.({ ...leading.result, ...(orientation ? { orientation } : {}) });
    progress({ stage: `Comparing a drainage-first layout: ${drainageFirstReason(retryFacts)}`, completed: 0, total: 1, step: 'drainage-first' });
    const drainageFirst = work.drainageFirst ?? declareWork('drainage-first', 'drainage-first');
    beginWork(drainageFirst);
    const replacedRefrigerant = new Set([...replaceableRefrigerant, ...(refrigerant?.removeElementIds ?? [])]);
    const drainBase = scene.filter((element) => !replacedDrains.has(element.id) && !replacedRefrigerant.has(element.id));
    const alternateDrains = await remembered('alternateCondensate', [drainBase, options.condensate, options.refrigerant.settings, options.duct?.settings, options.building?.key ?? null], () => generateCondensateNetwork(drainBase, {
      ...options.condensate, routingSettings: options.refrigerant.settings,
      onProgress: (step) => progress({ ...step, stage: `Drainage-first drains: ${step.stage}`, step: 'drainage-first' }),
    }), declareWork('condensate', 'condensate', { alternate: 1 }));
    // Preserve the original drain removal scope even though replaced drains
    // were excluded from the routing scene above.
    alternateDrains.removeElementIds = [...replacedDrains];
    const reservedScene = [...scene.filter((element) => !replacedDrains.has(element.id)), ...alternateDrains.elementsToAdd];
    // The drains laid first hold the high void a side-by-side pair would take, so here the pair is stacked.
    const stackedRefrigerant = { ...options.refrigerant, settings: { ...options.refrigerant.settings, pairArrangement: 'stacked' as const } };
    const paired = await remembered('alternateRefrigerant', [reservedScene, stackedRefrigerant, options.duct?.settings, options.building?.key ?? null], () => planAutoRouteNetwork(reservedScene, {
      ...stackedRefrigerant,
      onProgress: (step) => progress({ ...step, stage: refrigerantWords('Drainage-first refrigerant', step), step: 'drainage-first' }),
    }), declareWork('refrigerant', 'refrigerant', { alternate: 1, stacked: 1 }));
    const alternateRefrigerant = services.gas && services.liquid ? withSplitLines(paired)
      : reduceRefrigerantResultToLine(paired, reservedScene, services.gas ? 'gas' : 'liquid');
    // Incomplete destructive rebuilds remain diagnostics; they cannot win or
    // replace the protected baseline network.
    const auditPiece = declareWork('audit', 'audit', { alternate: 1 }, { maybe: true });
    if (!incompleteAutoRouteRefusal(alternateRefrigerant)) {
      beginWork(auditPiece);
      candidates.push({ key: 'drainage-first', result: auditUnifiedCandidate(originalScene, {
        services, ducts, refrigerant: alternateRefrigerant, condensate: alternateDrains, clashes: [],
        issues: [...(ducts?.issues ?? []), ...alternateRefrigerant.issues, ...alternateDrains.issues],
      }, options) });
      endWork(auditPiece);
    } else skipWork(auditPiece);
    endWork(drainageFirst);
    lap('drainage-first');
  } else if (work.drainageFirst) skipWork(work.drainageFirst);
  const selected = selectServiceRouteCandidate(candidates, options.refrigerant.objective);
  const result: UnifiedAutoRouteResult = {
    ...selected.result, ...(orientation ? { orientation } : {}),
    coordination: { strategy: selected.key === 'drainage-first' ? 'drainage-first' : 'refrigerant-first', candidatesEvaluated: candidates.length },
  };
  // A turned cassette must lose every run it had: where a run of it is kept (its network kept as it is), route unturned.
  if (orientation?.turns.length && !turnsHold(drawnScene, result, orientation.turns)) {
    // (Its steps are pieces of this one: the progress bar sees one run.)
    const again = work.unturned ?? declareWork('unturned', 'unturned');
    progress({ stage: 'Routing again with the units as placed: a run they keep would no longer reach them', completed: 0, total: 0, step: 'unturned' });
    beginWork(again);
    const unturned = await planUnifiedAutoRoute(drawnScene, { ...options, orientation: { ...options.orientation!, enabled: false } });
    endWork(again);
    steps.push({ step: 'unturned', ms: unturned.timings?.totalMs ?? 0 });
    beginFinish(work.finish, unturned);
    return { ...unturned, issues: [...unturned.issues, 'Units were not turned: a run they keep would no longer reach them.'],
      timings: { totalMs: clockMs() - runStarted, steps } };
  }
  if (work.unturned) skipWork(work.unturned);
  options.onMemo?.(memo);
  beginFinish(work.finish, result);
  return { ...result, timings: { totalMs: clockMs() - runStarted, steps } };
}

/** The answer is put together and handed over: how big it is decides how long that takes. */
function beginFinish(piece: string, result: UnifiedAutoRouteResult): void {
  if (!workHeard()) return;
  factWork('answer-elements', (result.ducts?.elementsToAdd.length ?? 0) + (result.refrigerant ? result.refrigerant.elementsToAdd.length + result.refrigerant.updates.length : 0)
    + (result.condensate?.elementsToAdd.length ?? 0));
  beginWork(piece);
}

/** What identifies a step's inputs: two hashes of their content, 106 bits together (never the same for different inputs in practice). */
function contentKey(inputs: unknown): string {
  const text = JSON.stringify(inputs, (_key, value: unknown) => (typeof value === 'number' && !Number.isFinite(value) ? String(value) : value));
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${text.length.toString(36)}-${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}-${(4294967296 * (2097151 & a) + (b >>> 0)).toString(36)}`;
}

/**
 * The coordinated candidate to keep (the first is the baseline). Their ducts
 * are the same, so a duct unit with no layout blocks every candidate alike:
 * they are ranked on everything else, and the refusal stays in the result
 * (Apply refuses on it; "Apply N designed units" gets the best of the rest).
 */
export function selectServiceRouteCandidate<T extends ServiceRouteCandidate>(candidates: readonly T[], objective?: ServiceRouteObjective): T {
  const ductRefusal = incompleteDuctRouteRefusal(candidates[0]!.result);
  const best = rankServiceRouteCandidates(candidates.map((candidate) => ({
    key: candidate.key, result: { ...candidate.result, blockingIssues: (candidate.result.blockingIssues ?? []).filter((issue) => issue !== ductRefusal) },
  })), { objective, baselineKey: candidates[0]!.key })[0]!;
  return candidates.find((candidate) => candidate.key === best.key)!;
}

const SERVICE_NAMES: Record<RoutedService, string> = {
  gas: 'gas pipe', liquid: 'liquid pipe', both: 'refrigerant pair', condensate: 'condensate pipe',
  'supply-duct': 'supply duct', 'return-duct': 'return duct', other: 'equipment',
};

/**
 * New duct contacts once everything is applied: new ducts against anything,
 * and new or changed pipes against any duct. Unchanged existing pairs are
 * ignored; changing either body requires checking the pair again.
 */
export function auditDuctClashes(
  originalScene: readonly HvacElement[],
  ducts: AutoRouteDuctResult | null,
  refrigerant: AutoRouteNetworkResult | null,
  condensate: CondensateGenerationResult | null,
  options: Pick<AutoRouteDuctOptions, 'settings'>,
  resolved?: { scene: readonly HvacElement[]; changedIds: readonly string[] },
): ServiceClash[] {
  const changed = new Set([
    ...(ducts?.elementsToAdd ?? []).map((element) => element.id),
    ...(ducts?.terminalUpdates ?? []).map((element) => element.id),
    ...(refrigerant ? [...refrigerant.elementsToAdd, ...refrigerant.updates].map((element) => element.id) : []),
    ...(condensate?.elementsToAdd ?? []).map((element) => element.id),
    ...(resolved?.changedIds ?? []),
  ]);
  if (!changed.size) return [];
  const afterDucts = applyDuctProposal(originalScene, ducts);
  const afterRefrigerant = applyRefrigerantProposal(afterDucts, refrigerant);
  const removedDrains = new Set(condensate?.removeElementIds ?? []);
  const finalScene = resolved ? [...resolved.scene] : [...afterRefrigerant.filter((element) => !removedDrains.has(element.id)), ...(condensate?.elementsToAdd ?? [])];
  const byId = new Map(finalScene.map((element) => [element.id, element]));
  const key = (clash: { ductId: string; otherId: string }) => [clash.ductId, clash.otherId].sort().join('|');
  const clashes: ServiceClash[] = [];
  const seen = new Set<string>();
  for (const clash of findDuctClashes(finalScene, options.settings, listNetworkPipeLanes(finalScene))) {
    const pair = key(clash);
    if (seen.has(pair) || (!changed.has(clash.ductId) && !changed.has(clash.otherId))) continue;
    seen.add(pair);
    const duct = byId.get(clash.ductId);
    const other = byId.get(clash.otherId);
    const services: [RoutedService, RoutedService] = [routedServiceOf(duct), routedServiceOf(other)];
    const name = (element: HvacElement | undefined, service: RoutedService) => `${SERVICE_NAMES[service]}${element?.label ? ` ${element.label}` : ''}`;
    clashes.push({
      elementIds: [clash.ductId, clash.otherId],
      services,
      distanceMm: null,
      requiredMm: null,
      message: clash.kind === 'terminal'
        ? `The ${name(duct, services[0])} passes through ${other?.label || 'an air terminal'}.`
        : `The ${name(duct, services[0])} (${clash.mark}) runs into the ${name(other, services[1])}.`,
      resolvedByHop: false,
    });
  }
  return clashes;
}

/**
 * 3D clash audit of everything this run adds or changes:
 *  - refrigerant ↔ refrigerant / other services: the network clearance check
 *    (only NEW contacts; existing ones are preserved, as everywhere else);
 *  - condensate ↔ refrigerant: the condensate validator's CD_CLASH, which
 *    applies the unit connection zone the generator also uses.
 */
/** A building keep-out's id in words ("the slab or roof", "a higher ceiling"); null for an element's id. */
function buildingKeepOutWords(id: string): string | null {
  if (id.startsWith('building-structure-')) return 'the slab or roof';
  if (id.startsWith('building-ceiling-')) return 'a higher ceiling';
  return null;
}

export function auditServiceClashes(
  scene: readonly HvacElement[],
  refrigerant: AutoRouteNetworkResult | null,
  condensate: CondensateGenerationResult | null,
  hoppedScene?: readonly HvacElement[],
): ServiceClash[] {
  const clashes: ServiceClash[] = [];
  const afterRefrigerant = applyRefrigerantProposal(scene, refrigerant);
  const removedDrains = new Set(condensate?.removeElementIds ?? []);
  const finalScene = [
    ...afterRefrigerant.filter((element) => !removedDrains.has(element.id)),
    ...(condensate?.elementsToAdd ?? []),
  ];
  const byId = new Map(finalScene.map((element) => [element.id, element]));
  if (refrigerant && (refrigerant.elementsToAdd.length || refrigerant.updates.length)) {
    const proposed = [...refrigerant.elementsToAdd, ...refrigerant.updates];
    const removed = [...refrigerant.removeElementIds, ...removedDrains];
    for (const clash of findNewNetworkPipeClashes([...scene], proposed, removed)) {
      const [a, b] = clash.elementIds;
      const services: [RoutedService, RoutedService] = [routedServiceOf(byId.get(a)), routedServiceOf(byId.get(b))];
      // Drain contacts are judged by the condensate rules below (connection zone).
      if (services.includes('condensate')) continue;
      // A building keep-out (buildingRoutingState.ts) is the roof or slab, or a higher ceiling: named as such.
      const building = buildingKeepOutWords(a) ?? buildingKeepOutWords(b);
      const service = buildingKeepOutWords(a) ? services[1] : services[0];
      clashes.push({
        elementIds: clash.elementIds,
        services,
        distanceMm: clash.distanceMm,
        requiredMm: clash.requiredMm,
        message: building
          ? `The ${service} run reaches into ${building} (${Math.round(clash.requiredMm - clash.distanceMm)} mm): it must stay inside the ceiling void.`
          : `${services[0]} and ${services[1]} runs are ${Math.round(clash.distanceMm)} mm apart (need ${Math.round(clash.requiredMm)} mm).`,
        resolvedByHop: false,
      });
    }
  }
  const remaining = hoppedScene ? new Set(findCondensateRefrigerantClashes(hoppedScene).map((clash) => `${clash.condensateId}|${clash.refrigerantId}`)) : null;
  const changed = new Set([
    ...(refrigerant?.elementsToAdd ?? []).map((element) => element.id), ...(refrigerant?.updates ?? []).map((element) => element.id),
    ...(condensate?.elementsToAdd ?? []).map((element) => element.id),
  ]);
  for (const clash of findCondensateRefrigerantClashes(finalScene)) {
    if (!changed.has(clash.condensateId) && !changed.has(clash.refrigerantId)) continue;
    const service = routedServiceOf(byId.get(clash.refrigerantId));
    clashes.push({
      elementIds: [clash.condensateId, clash.refrigerantId],
      services: ['condensate', service],
      distanceMm: null,
      requiredMm: null,
      message: `Condensate pipe touches the ${service === 'gas' || service === 'liquid' ? `${service} ` : ''}refrigerant run ${byId.get(clash.refrigerantId)?.label ?? clash.refrigerantId}.`,
      resolvedByHop: remaining !== null && !remaining.has(`${clash.condensateId}|${clash.refrigerantId}`),
    });
  }
  return clashes;
}

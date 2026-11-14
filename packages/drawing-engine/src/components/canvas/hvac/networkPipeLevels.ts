import type { HvacElement, Point2D } from '../../../types';
import { isPointInPolygon } from '../../../utils/geometry';

import { getActiveRoutingBuilding } from './buildingRoutingState';
import { resolveCopperSocketElbow, resolveCopperSocketElbowMinimumRadius, usesCopperSocketElbows } from './copperSocketElbows';
import { formedOffsetAt, leastFormedOffsetRunMm } from './formedOffset';
import { withPairDips } from './pairDips';
import { findSampledQuarterTurns } from './pipeRiserCornerProjection';
import { generateRiserTurnAlternatives } from './pipeRiserOptimization';
import { liftPipePlanRouteTo3d, normalizePipeRouteNodes3d, type PipeRouteNode3D } from './pipeRoute3d';
import { getActivePipeRoutingSettings, type PipeRoutingSettings } from './pipeRoutingSettings';
import { buildRefrigerantBranchKitViewModel } from './refrigerantBranchKitModel';
import {
  resolveRefrigerantPipeSpec,
  type RefrigerantPipeBundleConnection,
  type RefrigerantPipeConnection,
} from './refrigerantPipePairModel';
import { activeRoutingSession, memoTable } from './routingSession';
import { isSoftCopper, isSoftCopperBranch, softCopperSize, withSoftCopper } from './softCopper';

type Service = 'gas' | 'liquid';
const EPS = 0.5;
/** Where a route reaches the building's wall line is found at this step, then halved (mm). */
const WALL_STEP_MM = 50;
/** An outdoor connection's riser stands this far out from the wall's face (mm). */
const WALL_RISER_SETBACK_MM = 100;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {};

export interface NetworkLevelSummary {
  gasElevationMm: number;
  liquidElevationMm: number;
  clearGapMm: number;
  coordinatedRunCount: number;
  connectedIndoorCount: number;
  connectedOutdoorCount: number;
  transitionCount: number;
  verticalTravelMm: number;
  requiresCoordination: boolean;
  notes: string[];
}

export interface NetworkPipeLevelPlan extends NetworkLevelSummary {
  id: string;
  feasible: boolean;
  issues: string[];
  affectedIds: string[];
  /** Exact source snapshot for rejecting stale apply operations. */
  sourceSignatures: Record<string, string>;
  updates: HvacElement[];
  settings: PipeRoutingSettings;
  /** A checked straight-riser fallback must survive preview and reapplication. */
  preferCornerRisers?: boolean;
  /** Stable through branch preview/commit even when connection pipe IDs change. */
  cornerRisersByService?: Partial<Record<Service, boolean>>;
  /** Auto route reserves the main until all takeoffs have physical sockets. */
  deferRiserTurnOptimization?: boolean;
  /** Gas and liquid at one level (side by side), Auto route still growing the network: the liquid's dips come when it is grown. */
  flatPending?: boolean;
  /**
   * One level, low in the void (pairArrangement 'one-level-low'): nothing dips. At each branch the kit of the line further
   * from the unit faces its own outer side and that branch rises right after the kit's straight to the unit's connection
   * level, over both mains (branchKitProposal.ts); the nearer line runs level and rises into its unit.
   */
  lifts?: boolean;
  /**
   * The pair laid on two levels (pairArrangement 'two-levels', pairLevelGapMm): each line on one level all along, a
   * branch of either passing over or under the other line with no step. Its levels are kept whatever joins it; a
   * unit's connection off its line's level steps right after its stub.
   */
  sideBySide?: boolean;
  /** The outdoor units of the network (their ids): a line from a kit to any other unit is a branch to an indoor unit. */
  outdoorUnitIds?: string[];
  lockedRoutes: Array<{ sourceIds: string[]; service: Service; nodes: PipeRouteNode3D[] }>;
}

interface PipeEntry {
  element: HvacElement;
  service: Service;
  radius: number;
  socketPipeDiameterMm?: number;
  minimumBendRadiusMm: number;
  level: number;
  nodes: PipeRouteNode3D[];
  locked: boolean;
  start: RefrigerantPipeConnection | null;
  end: RefrigerantPipeConnection | null;
  routePoints: Point2D[];
}

// In an Auto route run what is worked out from one element is kept: nothing edits an element in place there
// (routingSession.ts). Each table says what else its value reads.
const SOURCE_SIGNATURES = memoTable<HvacElement, string>('level-plan fingerprints');
const PIPE_ENTRIES = memoTable<HvacElement, PipeEntry>('level-plan pipe entries');
/** A pipe at a level plan's levels (or why it cannot be): the pipe, the plan's levels, ends and riser rules. */
const LEVELLED_PIPES = memoTable<HvacElement, { element?: HvacElement; issue?: string }>('pipes at planned levels');
/** A branch kit at its service's level. */
const LEVELLED_KITS = memoTable<HvacElement, HvacElement>('kits at planned levels');
/** A pipe's centreline as the change summary compares it (the plan's settings). */
const GEOMETRY_NODES = memoTable<HvacElement, PipeRouteNode3D[]>('level-plan centrelines');

/** A number in a memo variant, -0 kept apart from 0. */
const num = (value: number | undefined) => (value === undefined ? '-' : Object.is(value, -0) ? '-0' : String(value));

export function networkLevelSourceSignature(element: HvacElement): string {
  const session = activeRoutingSession();
  return session ? session.memo(SOURCE_SIGNATURES, element, '', () => JSON.stringify(element)) : JSON.stringify(element);
}

/** Explicit network identities only: proximity and plan crossings never join systems. */
function connectedScope(scene: HvacElement[], seeds: string[]): HvacElement[] {
  const groups = new Map<string, string[]>();
  const byId = new Map(scene.map(element => [element.id, element]));
  const add = (key: string, id: string) => groups.set(key, [...(groups.get(key) ?? []), id]);
  for (const element of scene) {
    add(`id:${element.id}`, element.id);
    for (const key of ['bundleId', 'teeId']) {
      const value = element.properties[key];
      if (typeof value === 'string' && value) {
        add(`${key}:${value}`, element.id);
        if (key === 'bundleId') add(`id:${value}`, element.id);
      }
    }
    for (const key of ['startConnection', 'endConnection', 'startBundleConnection', 'endBundleConnection']) {
      const connection = record(element.properties[key]);
      for (const sourceKey of ['sourceElementId', 'gasSourceElementId', 'liquidSourceElementId']) {
        if (typeof connection[sourceKey] === 'string') add(`id:${connection[sourceKey]}`, element.id);
      }
      for (const identity of ['nodeId', 'portId', 'gasNodeId', 'liquidNodeId', 'gasPortId', 'liquidPortId']) {
        if (typeof connection[identity] === 'string') add(`port:${connection[identity]}`, element.id);
      }
    }
  }
  const adjacency = new Map<string, Set<string>>();
  for (const group of groups.values()) {
    const first = group[0]!;
    for (const id of group) {
      if (!adjacency.has(first)) adjacency.set(first, new Set());
      if (!adjacency.has(id)) adjacency.set(id, new Set());
      adjacency.get(first)!.add(id);
      adjacency.get(id)!.add(first);
    }
  }
  const visited = new Set<string>();
  const queue = seeds.flatMap(seed => byId.has(seed) ? [seed] : groups.get(`bundleId:${seed}`) ?? []);
  for (let index = 0; index < queue.length; index += 1) {
    const id = queue[index]!;
    if (visited.has(id)) continue;
    visited.add(id);
    for (const next of adjacency.get(id) ?? []) if (!visited.has(next)) queue.push(next);
  }
  return scene.filter(element => visited.has(element.id));
}

function pipeEntries(scope: HvacElement[]): PipeEntry[] {
  const session = activeRoutingSession();
  const settings = session?.contentKey(getActivePipeRoutingSettings()) ?? '';
  return scope.filter(element => element.type === 'refrigerant-pipe')
    .map(element => (session ? session.memo(PIPE_ENTRIES, element, settings, () => pipeEntry(element)) : pipeEntry(element)));
}

/** A pipe as level planning reads it: the pipe and the active settings (its smallest bend radius reads them). */
function pipeEntry(element: HvacElement): PipeEntry {
  const spec = resolveRefrigerantPipeSpec(element.properties);
  const nodes = normalizePipeRouteNodes3d(element.properties.routeNodes3d);
  const managed = record(element.properties.networkLevelPlan).generated === true;
  const varying = nodes.length > 1 && Math.max(...nodes.map(node => node.z)) - Math.min(...nodes.map(node => node.z)) > EPS;
  const level = finite(record(element.properties.networkLevelPlan).corridorElevationMm)
    ? record(element.properties.networkLevelPlan).corridorElevationMm as number
    : nodes[Math.floor(nodes.length / 2)]?.z ?? spec.startConnection?.elevationMm ?? spec.endConnection?.elevationMm ?? element.elevation + spec.outerDiameterMm / 2;
  return { element, service: spec.lineKind, radius: spec.outerDiameterMm / 2, level, nodes,
    socketPipeDiameterMm: usesCopperSocketElbows(element.properties) ? spec.pipeDiameterMm : undefined,
    minimumBendRadiusMm: resolveCopperSocketElbowMinimumRadius(element.properties),
    start: spec.startConnection, end: spec.endConnection, routePoints: spec.routePoints,
    locked: element.properties.networkLevelLocked === true || (!managed && varying)
      || (Array.isArray(element.properties.bypasses) && element.properties.bypasses.length > 0),
  };
}

interface Terminal { service: Service; level: number; outdoor: boolean; id: string }

const INSULATION_BOTH_SIDES_MM = 50.8;

/** Both vertical elbows and protected straights must fit the complete cup
 * mouths. An uninsulated pipe's small envelope is not a fitting takeoff. */
export function riserBendExtentMm(radius: number, settings: PipeRoutingSettings,
  pipeDiameterMm?: number, minimumBendRadiusMm = 0): number {
  const socket = finite(pipeDiameterMm) ? resolveCopperSocketElbow(pipeDiameterMm, 90) : null;
  return Math.max(1, radius * 2 * settings.bendRadiusFactor, settings.minimumFieldBendRadiusMm,
    minimumBendRadiusMm, socket?.centerToFaceMm ?? 0);
}

/**
 * The corridor that passes under everything above `lowestZ`: as high as it can go, gas on top as in a compact pair,
 * while each indoor unit's riser keeps room for its two full-radius bends. Sized for the largest pipe on the system.
 */
export function corridorUnder(lowestZ: number, outdoor: RefrigerantPipeBundleConnection, indoors: readonly RefrigerantPipeBundleConnection[],
  settings: PipeRoutingSettings): { gas: number; liquid: number } {
  const largest = (read: (port: RefrigerantPipeBundleConnection) => number | undefined, fallback: number) =>
    Math.max(...[outdoor, ...indoors].map(port => read(port) ?? fallback));
  const gasPipe = largest(port => port.gasOuterDiameterMm, 15.875);
  const liquidPipe = largest(port => port.liquidOuterDiameterMm, 9.525);
  const gasRadius = (gasPipe + INSULATION_BOTH_SIDES_MM) / 2;
  const liquidRadius = (liquidPipe + INSULATION_BOTH_SIDES_MM) / 2;
  const rise = (radius: number, pipe: number) => 2 * riserBendExtentMm(radius, settings, pipe);
  const gas = Math.min(lowestZ - gasRadius - settings.defaultPipeGapMm,
    ...indoors.map(port => port.gasElevationMm - rise(gasRadius, gasPipe)));
  const separation = gasRadius + liquidRadius + Math.max(0, settings.defaultPipeGapMm, settings.zOffsetClearanceMm);
  const liquid = Math.min(gas - separation, ...indoors.map(port => port.liquidElevationMm - rise(liquidRadius, liquidPipe)));
  return { gas, liquid };
}

function collectTerminals(entries: PipeEntry[], scope: HvacElement[], start: RefrigerantPipeBundleConnection): Terminal[] {
  const outdoorIds = new Set(scope.filter(element => element.type === 'outdoor-unit').map(element => element.id));
  const terminals = new Map<string, Terminal>();
  for (const entry of entries) for (const connection of [entry.start, entry.end]) {
    if (connection?.connectionKind !== 'unit-port') continue;
    const id = connection.sourceElementId ?? `${entry.element.id}:${connection.portId ?? 'port'}`;
    terminals.set(`${id}:${entry.service}`, { id, service: entry.service, level: connection.elevationMm, outdoor: outdoorIds.has(id) });
  }
  if (start.connectionKind === 'unit-port') for (const service of ['gas', 'liquid'] as const) {
    const id = start.sourceElementId ?? 'proposed-unit';
    terminals.set(`${id}:${service}`, { id, service, level: service === 'gas' ? start.gasElevationMm : start.liquidElevationMm, outdoor: outdoorIds.has(id) });
  }
  return [...terminals.values()];
}

/** Lexicographic objective: low-pocket depth, reversal travel, transitions,
 * total travel, indoor distribution proximity, existing-level displacement.
 * These are geometric costs, not pressure loss. */
function levelCost(gas: number, liquid: number, services: Array<{ service: Service; ports: Terminal[]; outdoors: Terminal[] }>, entries: PipeEntry[]): number[] {
  let reversalTravel = 0;
  let lowPocketDepth = 0;
  let transitions = 0;
  let travel = 0;
  let indoorTravel = 0;
  for (const { service, ports, outdoors } of services) {
    const level = service === 'gas' ? gas : liquid;
    for (const port of ports) {
      const difference = Math.abs(level - port.level);
      travel += difference;
      if (!port.outdoor) indoorTravel += difference;
      if (difference > EPS) transitions += 1;
      if (!port.outdoor) for (const outdoor of outdoors) {
        lowPocketDepth += Math.max(0, Math.min(outdoor.level, port.level) - level);
        reversalTravel += Math.max(0, Math.abs(outdoor.level - level) + difference - Math.abs(outdoor.level - port.level));
      }
    }
  }
  const movement = entries.reduce((sum, entry) => sum + Math.abs(entry.level - (entry.service === 'gas' ? gas : liquid)), 0);
  // When transition count and total travel tie, keep distribution near the
  // served indoor zone and take the common rise near the outdoor connection.
  // This avoids favoring repeated tall indoor drops solely because the first
  // piece of main happened to be drawn from the low outdoor port.
  return [lowPocketDepth, reversalTravel, transitions, travel, indoorTravel, movement];
}

function compareCost(a: number[], b: number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) if (Math.abs(a[i]! - b[i]!) > EPS) return a[i]! - b[i]!;
  return 0;
}

export interface NetworkPipeLevelOptions {
  gasHostId: string;
  liquidHostId: string;
  startBundle: RefrigerantPipeBundleConnection;
  gasHostElevationMm: number;
  liquidHostElevationMm: number;
  settings?: PipeRoutingSettings;
  /** Layouts whose new branch approach failed; try the next feasible corridor. */
  excludedLevels?: Array<{ gas: number; liquid: number }>;
  deferRiserTurnOptimization?: boolean;
  /**
   * The corridor to use instead of searching for one (see corridorUnder); it must still fit. Both at one level: side by
   * side (pairDips.ts). `sideBySide`: the pair laid on two levels, its own gap apart (pairLevelGapMm).
   */
  corridor?: { gas: number; liquid: number; sideBySide?: boolean; lifts?: boolean };
  /** The copper the new connection is drawn in ('hard': the pipe tool's Hard copper); absent, the Route defaults' rule. */
  connectionCopper?: 'hard';
}

const levelPlanCache = new WeakMap<HvacElement[], Map<string, NetworkPipeLevelPlan>>();
/**
 * Plans kept per scene. One unit's insertion in Auto route asks for more
 * (hosts × corridors already refused) than the old 32, which emptied the
 * whole cache and started over; the oldest plan now goes first.
 */
const LEVEL_PLANS_PER_SCENE = 256;

/** Pointer movement changes the fitting station much more often than network
 * inputs. Reuse the level analysis within the immutable scene snapshot. */
export function planNetworkPipeLevels(scene: HvacElement[], options: NetworkPipeLevelOptions): NetworkPipeLevelPlan {
  const resolved = { ...options, settings: options.settings ?? getActivePipeRoutingSettings() };
  const key = JSON.stringify(resolved);
  let cache = levelPlanCache.get(scene);
  if (!cache) { cache = new Map(); levelPlanCache.set(scene, cache); }
  let plan = cache.get(key);
  // Most recently used last.
  if (plan) cache.delete(key);
  if (plan && !isNetworkLevelPlanCurrent(plan, scene)) plan = undefined;
  if (!plan) {
    plan = computeNetworkPipeLevels(scene, resolved);
    if (cache.size >= LEVEL_PLANS_PER_SCENE) cache.delete(cache.keys().next().value!);
  }
  cache.set(key, plan);
  // Proposal-specific clearance findings must not mutate the cached analysis.
  return { ...plan, issues: [...plan.issues], notes: [...plan.notes] };
}

/** Choose one service corridor for the connected component, considering both
 * vertical orders and actual terminal elevations. No per-crossing hops. */
function computeNetworkPipeLevels(scene: HvacElement[], options: NetworkPipeLevelOptions): NetworkPipeLevelPlan {
  const settings = options.settings ?? getActivePipeRoutingSettings();
  const start = options.startBundle;
  const scope = connectedScope(scene, [options.gasHostId, options.liquidHostId, start.sourceElementId ?? '', start.gasSourceElementId ?? '', start.liquidSourceElementId ?? '']);
  const entries = pipeEntries(scope);
  const preparedEntries = new Map(entries.map(entry => [entry.element.id, entry]));
  const terminals = collectTerminals(entries, scope, start);
  // Membership is invariant across level candidates. Keep source order so the
  // floating-point cost accumulation and every lexicographic tie stay identical.
  const terminalServices = (['gas', 'liquid'] as const).map(service => {
    const ports = terminals.filter(terminal => terminal.service === service);
    return { service, ports, outdoors: ports.filter(terminal => terminal.outdoor) };
  });
  const gasRadius = Math.max(1, ...entries.filter(entry => entry.service === 'gas').map(entry => entry.radius), (start.gasOuterDiameterMm ?? 0) / 2);
  const liquidRadius = Math.max(1, ...entries.filter(entry => entry.service === 'liquid').map(entry => entry.radius), (start.liquidOuterDiameterMm ?? 0) / 2);
  const serviceBendExtent = (service: Service) => Math.max(
    riserBendExtentMm(service === 'gas' ? gasRadius : liquidRadius, settings),
    ...entries.filter(entry => entry.service === service).map(entry => riserBendExtentMm(entry.radius, settings,
      entry.socketPipeDiameterMm, entry.minimumBendRadiusMm)));
  const clearGap = Math.max(0, settings.defaultPipeGapMm, settings.zOffsetClearanceMm);
  const separation = gasRadius + liquidRadius + clearGap;
  const gasBounds = [settings.floorLimitMm + gasRadius, settings.ceilingLimitMm - gasRadius];
  const liquidBounds = [settings.floorLimitMm + liquidRadius, settings.ceilingLimitMm - liquidRadius];
  const issues: string[] = [];
  const notes: string[] = [];
  const outdoorCount = new Set(terminals.filter(port => port.outdoor).map(port => port.id)).size;
  if (outdoorCount > 1) issues.push('Multiple outdoor modules require their manufacturer piping arrangement; shared-level changes are not applied automatically.');
  if (scope.some(element => element.type === 'refrigerant-pipe-pair')) issues.push('Convert legacy composite pipes to editable gas/liquid runs before coordinating network levels.');
  const levels: Record<Service, number[]> = { gas: [options.gasHostElevationMm], liquid: [options.liquidHostElevationMm] };
  for (const entry of entries) levels[entry.service].push(entry.level);
  for (const port of terminals) levels[port.service].push(port.level);
  // A plumb riser needs room for both full-radius 90-degree bends. Include
  // nearby buildable levels instead of squeezing those bends into a tiny rise
  // or stretching a small level difference into an inclined distribution run.
  for (const service of ['gas', 'liquid'] as const) {
    const minimumRise = serviceBendExtent(service) * 2;
    const terminalLevels = terminals.filter(port => port.service === service).map(port => port.level);
    levels[service].push(...terminalLevels.flatMap(level => [level - minimumRise, level + minimumRise]));
  }
  const fixed: Record<Service, number[]> = { gas: [], liquid: [] };
  for (const entry of entries) if (entry.locked) fixed[entry.service].push(entry.level);
  for (const element of scope) if (element.type === 'refrigerant-branch-kit' && element.properties.networkLevelLocked === true) {
    const model = buildRefrigerantBranchKitViewModel(element);
    const kind = element.properties.branchKitLineKind;
    for (const service of ['gas', 'liquid'] as const) if (kind === service || kind === 'both') fixed[service].push(element.elevation + model[service].centerlineZMm);
  }
  const proposedMinimumRise: Record<Service, number> = { gas: 0, liquid: 0 };
  const startIsIndoor = !scope.some(element => element.id === start.sourceElementId
    && (element.type === 'outdoor-unit' || element.category === 'outdoor-unit'));
  if (start.connectionKind === 'unit-port') for (const service of ['gas', 'liquid'] as const) {
    const diameter = service === 'gas' ? start.gasOuterDiameterMm : start.liquidOuterDiameterMm;
    const ownEntries = entries.filter(entry => entry.service === service
      && [entry.start, entry.end].some(connection => connection?.connectionKind === 'unit-port'
        && connection.sourceElementId === start.sourceElementId));
    // Soft copper meets its unit at any height, in two formed bends (formedOffset.ts): the unit's own lines soft already,
    // or a new connection the Route defaults' rule makes soft (an indoor unit's, its tube within the limit, not drawn in
    // hard copper). Hard copper needs none or a full step of two bends.
    const soft = ownEntries.length ? ownEntries.every(entry => isSoftCopper(entry.element))
      : startIsIndoor && options.connectionCopper !== 'hard' && softCopperSize(diameter, settings);
    proposedMinimumRise[service] = soft ? 0 : Math.max(
      riserBendExtentMm((diameter ?? (service === 'gas' ? gasRadius : liquidRadius) * 2) / 2, settings),
      ...ownEntries.map(entry => riserBendExtentMm(entry.radius, settings, entry.socketPipeDiameterMm, entry.minimumBendRadiusMm))) * 2;
  }
  const admissible = (level: number, service: Service) => {
    const bounds = service === 'gas' ? gasBounds : liquidBounds;
    if (start.connectionKind === 'unit-port') {
      const terminalLevel = service === 'gas' ? start.gasElevationMm : start.liquidElevationMm;
      const minimumRise = proposedMinimumRise[service];
      const rise = Math.abs(level - terminalLevel);
      if (rise > 1e-6 && rise < minimumRise - 1e-6) return false;
    }
    return level >= bounds[0]! - EPS && level <= bounds[1]! + EPS && fixed[service].every(value => Math.abs(value - level) <= EPS);
  };
  const gasCandidates = new Set([...levels.gas, ...levels.liquid.flatMap(z => [z - separation, z + separation]), ...gasBounds]);
  const liquidCandidates = new Set([...levels.liquid, ...levels.gas.flatMap(z => [z - separation, z + separation]), ...liquidBounds]);
  type Candidate = { gas: number; liquid: number; cost: number[] };
  const candidates: Candidate[] = [];
  const excluded = (gas: number, liquid: number) => options.excludedLevels?.some(pair =>
    Math.abs(pair.gas - gas) <= EPS && Math.abs(pair.liquid - liquid) <= EPS) ?? false;
  for (const gas of gasCandidates) for (const liquid of liquidCandidates) {
    if (excluded(gas, liquid) || !admissible(gas, 'gas') || !admissible(liquid, 'liquid') || Math.abs(gas - liquid) < separation - EPS) continue;
    candidates.push({ gas, liquid, cost: levelCost(gas, liquid, terminalServices, entries) });
  }
  // Keep the services in one compact distribution corridor after screening
  // low points/reversals. Saving one terminal transition must not spread a
  // normal pair across an entire storey and obstruct every later takeoff.
  candidates.sort((a, b) => compareCost(a.cost.slice(0, 2), b.cost.slice(0, 2))
    || compareCost([Math.abs(a.gas - a.liquid)], [Math.abs(b.gas - b.liquid)])
    || (options.excludedLevels?.length && start.connectionKind === 'unit-port'
      ? compareCost(
        [Math.abs(a.gas - start.gasElevationMm) + Math.abs(a.liquid - start.liquidElevationMm)],
        [Math.abs(b.gas - start.gasElevationMm) + Math.abs(b.liquid - start.liquidElevationMm)],
      ) : 0)
    || compareCost(a.cost.slice(2), b.cost.slice(2))
    || a.gas - b.gas || a.liquid - b.liquid);
  const preferExisting = (gas: number, liquid: number, sideBySide = false) => {
    if (excluded(gas, liquid) || !admissible(gas, 'gas') || !admissible(liquid, 'liquid') || (!sideBySide && Math.abs(gas - liquid) < separation - EPS)) return;
    const existingIndex = candidates.findIndex(candidate => Math.abs(candidate.gas - gas) <= EPS && Math.abs(candidate.liquid - liquid) <= EPS);
    if (existingIndex >= 0) candidates.splice(existingIndex, 1);
    candidates.unshift({ gas, liquid, cost: levelCost(gas, liquid, terminalServices, entries) });
  };
  const established = entries.find(entry => record(entry.element.properties.networkLevelPlan).generated === true);
  const metadata = record(established?.element.properties.networkLevelPlan);
  const managedGap = finite(metadata.gasElevationMm) && finite(metadata.liquidElevationMm)
    ? Math.abs(metadata.gasElevationMm - metadata.liquidElevationMm) : 0;
  const legacyWideCorridor = established && metadata.version !== 2 && managedGap > separation + EPS;
  // An earlier generated, excessively separated corridor is eligible for a
  // compact replacement. Actual authored/locked levels still constrain it,
  // and any geometry change is disclosed before the coordinated commit.
  if (!legacyWideCorridor) preferExisting(options.gasHostElevationMm, options.liquidHostElevationMm);
  // Keep an established managed corridor stable when it is still admissible:
  // connecting another unit must not progressively raise/lower the whole system.
  if (established && !legacyWideCorridor) {
    const gas = metadata.gasElevationMm; const liquid = metadata.liquidElevationMm;
    if (finite(gas) && finite(liquid)) preferExisting(gas, liquid);
  }
  // Side by side: both services on the one level this network has, or is given. It is not searched.
  const asked = options.corridor && Math.abs(options.corridor.gas - options.corridor.liquid) <= EPS ? options.corridor.gas : null;
  const establishedFlat = !options.corridor && finite(metadata.gasElevationMm) && finite(metadata.liquidElevationMm)
    && Math.abs(metadata.gasElevationMm - metadata.liquidElevationMm) <= EPS ? metadata.gasElevationMm : null;
  // (An established one that cannot take this unit at its level is levelled again from the usual, stacked, candidates.
  // Not while Auto route still grows it: a unit that cannot join there is not served by moving the whole main, and a
  // recovery ruling the level out finds no other; Auto route stacks the whole pair instead where side by side cannot
  // serve every unit.)
  const growingFlat = !options.corridor && establishedFlat !== null
    && scope.some(element => record(element.properties.networkLevelPlan).flatPending === true);
  // The pair on two levels (its own gap apart), asked for or the one this network has: kept as it is, as strictly.
  const askedOffset = options.corridor?.sideBySide === true && Math.abs(options.corridor.gas - options.corridor.liquid) > EPS;
  const establishedOffset = !options.corridor && metadata.arrangement === 'side-by-side' && finite(metadata.gasElevationMm)
    && finite(metadata.liquidElevationMm) && Math.abs(metadata.gasElevationMm - metadata.liquidElevationMm) > EPS
    ? { gas: metadata.gasElevationMm, liquid: metadata.liquidElevationMm } : null;
  const flatLevel = asked ?? (establishedFlat !== null && !excluded(establishedFlat, establishedFlat)
    && admissible(establishedFlat, 'gas') && admissible(establishedFlat, 'liquid') ? establishedFlat : null);
  if (options.corridor) {
    candidates.length = 0;
    // (A pair laid as one keeps its own gap, not the separation of two searched levels.)
    preferExisting(options.corridor.gas, options.corridor.liquid, flatLevel !== null || askedOffset);
  } else if (growingFlat) {
    candidates.length = 0;
    preferExisting(establishedFlat, establishedFlat, true);
  } else if (establishedOffset) {
    candidates.length = 0;
    preferExisting(establishedOffset.gas, establishedOffset.liquid, true);
  } else if (flatLevel !== null) {
    candidates.length = 0;
    preferExisting(flatLevel, flatLevel, true);
  }
  let best = candidates[0] ?? null;
  if (!best && growingFlat) issues.push(`Side by side the pair keeps its level (${Math.round(establishedFlat)} mm): this connection cannot join it there.`);
  else if (!best && establishedOffset) issues.push(`Side by side the pair keeps its levels (gas ${Math.round(establishedOffset.gas)} mm, liquid ${Math.round(establishedOffset.liquid)} mm): this connection cannot join it there.`);
  else if (!best) issues.push('The required insulated service separation does not fit the available levels and authored/locked routes. Review the network corridor instead of adding local offsets.');
  if (entries.some(entry => entry.locked)) notes.push('Authored risers, explicit offsets and locked routes retain their geometry.');
  if (!outdoorCount) notes.push('Outdoor connection is unresolved; level planning uses connected equipment only.');
  const plan: NetworkPipeLevelPlan = {
    id: `network-level:${[options.gasHostId, options.liquidHostId].sort().join(':')}`,
    feasible: issues.length === 0, issues, notes, settings,
    deferRiserTurnOptimization: options.deferRiserTurnOptimization
      ?? scope.some(element => record(element.properties.networkLevelPlan).deferRiserTurnOptimization === true),
    ...(asked !== null || growingFlat || (flatLevel !== null && scope.some(element => record(element.properties.networkLevelPlan).flatPending === true)) ? { flatPending: true } : {}),
    ...(askedOffset || establishedOffset ? { sideBySide: true } : {}),
    // (One level low: asked with the corridor, or the network's own record of how it was laid.)
    ...((asked !== null && options.corridor?.lifts === true) || (asked === null && establishedFlat !== null && metadata.lifts === true) ? { lifts: true } : {}),
    outdoorUnitIds: scope.filter(element => element.type === 'outdoor-unit').map(element => element.id),
    gasElevationMm: best?.gas ?? options.gasHostElevationMm,
    liquidElevationMm: best?.liquid ?? options.liquidHostElevationMm,
    clearGapMm: best ? Math.abs(best.gas - best.liquid) - gasRadius - liquidRadius : 0,
    coordinatedRunCount: 0,
    connectedIndoorCount: new Set(terminals.filter(port => !port.outdoor).map(port => port.id)).size,
    connectedOutdoorCount: outdoorCount,
    transitionCount: best?.cost[2] ?? 0, verticalTravelMm: best?.cost[3] ?? 0,
    requiresCoordination: false,
    affectedIds: scope.map(element => element.id),
    sourceSignatures: Object.fromEntries(scope.map(element => [element.id, networkLevelSourceSignature(element)])),
    updates: [],
    lockedRoutes: entries.filter(entry => entry.locked).map(entry => ({
      sourceIds: [entry.element.id, typeof entry.element.properties.bundleId === 'string' ? entry.element.properties.bundleId : ''].filter(Boolean),
      service: entry.service,
      nodes: entry.nodes.length >= 2 ? entry.nodes : entry.routePoints.map(point => ({ ...point, z: entry.level })),
    })),
  };
  if (plan.feasible) {
    // Evaluate only as many candidates as needed, in geometric cost order.
    // A good elevation score cannot compensate for an approach too short to
    // build: another service order may leave that short approach level.
    let firstFailure: string[] | null = null;
    let accepted = false;
    for (const candidate of candidates) {
      const trial = { ...plan, gasElevationMm: candidate.gas, liquidElevationMm: candidate.liquid,
        clearGapMm: Math.abs(candidate.gas - candidate.liquid) - gasRadius - liquidRadius,
        transitionCount: candidate.cost[2] ?? 0, verticalTravelMm: candidate.cost[3] ?? 0 };
      const result = applyPreparedNetworkPipeLevels(scope, trial, preparedEntries);
      if (result.issues.length) { firstFailure ??= result.issues; continue; }
      best = candidate;
      Object.assign(plan, trial, { updates: result.elements });
      accepted = true;
      break;
    }
    if (!accepted) {
      plan.feasible = false;
      plan.issues.push(...(firstFailure ?? ['No shared service levels fit the existing approaches.']));
    }
  }
  if (best && best.cost[0]! > EPS) notes.push('The available corridor creates a potential low pocket between equipment. Review the manufacturer arrangement before installation.');
  else if (best && best.cost[1]! > EPS) notes.push('These terminal levels require a network rise/fall reversal. Review the selected manufacturer arrangement.');
  return summarizeNetworkLevelChanges(plan, scope);
}

function summarizeNetworkLevelChanges(plan: NetworkPipeLevelPlan, scope: HvacElement[]): NetworkPipeLevelPlan {
  const settings = plan.settings;
  const session = activeRoutingSession();
  // (Also the active settings: the smallest bend radius and the lift's defaults read them.)
  const settingsKey = session ? `${session.contentKey(settings)}|${session.contentKey(getActivePipeRoutingSettings())}` : '';
  // Compare the physical centreline, ignoring redundant sample points and
  // metadata-only adoption. A change to a remote branch must be disclosed even
  // when the tapped mains keep their existing levels.
  const geometryNodes = (element: HvacElement): PipeRouteNode3D[] => (session
    ? session.memo(GEOMETRY_NODES, element, settingsKey, () => centreline(element)) : centreline(element));
  const centreline = (element: HvacElement): PipeRouteNode3D[] => {
    const spec = resolveRefrigerantPipeSpec(element.properties);
    const authored = normalizePipeRouteNodes3d(element.properties.routeNodes3d);
    const baseline = spec.startConnection?.elevationMm ?? spec.endConnection?.elevationMm ?? element.elevation + spec.outerDiameterMm / 2;
    const guide = authored.length >= 2 ? authored : spec.routePoints.map(point => ({ ...point, z: baseline }));
    const nodes = liftPipePlanRouteTo3d(spec.routePoints, guide, { startConnection: spec.startConnection, endConnection: spec.endConnection,
      minimumPortStubMm: settings.minimumPortStubMm, outerDiameterMm: spec.outerDiameterMm,
      bendRadiusMm: spec.outerDiameterMm * settings.bendRadiusFactor,
      pipeDiameterMm: usesCopperSocketElbows(element.properties) ? spec.pipeDiameterMm : undefined,
      minimumBendRadiusMm: Math.max(settings.minimumFieldBendRadiusMm, resolveCopperSocketElbowMinimumRadius(element.properties)) });
    const simplified: PipeRouteNode3D[] = [];
    for (const node of nodes) {
      simplified.push(node);
      while (simplified.length >= 3) {
        const a = simplified.at(-3)!; const b = simplified.at(-2)!; const c = simplified.at(-1)!;
        const dx = c.x - a.x; const dy = c.y - a.y; const dz = c.z - a.z;
        const squaredLength = dx * dx + dy * dy + dz * dz;
        if (squaredLength <= 1e-10) break;
        const t = ((b.x - a.x) * dx + (b.y - a.y) * dy + (b.z - a.z) * dz) / squaredLength;
        if (t < 0 || t > 1 || Math.hypot(b.x - a.x - t * dx, b.y - a.y - t * dy, b.z - a.z - t * dz) > EPS) break;
        simplified.splice(simplified.length - 2, 1);
      }
    }
    return simplified;
  };
  const originals = new Map(scope.map(element => [element.id, element]));
  const geometricallyChanged = plan.updates.filter(update => {
    const original = originals.get(update.id);
    if (!original) return true;
    if (update.type !== 'refrigerant-pipe') return Math.abs(update.elevation - original.elevation) > EPS;
    const before = geometryNodes(original); const after = geometryNodes(update);
    return before.length !== after.length || before.some((node, index) => {
      const next = after[index]!; return Math.hypot(node.x - next.x, node.y - next.y, node.z - next.z) > EPS;
    });
  });
  plan.coordinatedRunCount = geometricallyChanged.filter(element => element.type === 'refrigerant-pipe').length;
  plan.requiresCoordination = geometricallyChanged.length > 0;
  return plan;
}

/** Rebuild only riser stations at the accepted service levels. Callers must
 * check complete scene clearances before accepting the returned candidate. */
export function replanNetworkPipeRisers(scene: HvacElement[], plan: NetworkPipeLevelPlan,
  preferCornerRisers: boolean, cornerRisersByService?: NetworkPipeLevelPlan['cornerRisersByService']): NetworkPipeLevelPlan {
  const affected = new Set(plan.affectedIds);
  const scope = scene.filter(element => affected.has(element.id));
  const candidate = { ...plan, preferCornerRisers, cornerRisersByService,
    issues: [...plan.issues], notes: [...plan.notes], updates: [] as HvacElement[] };
  if (!plan.feasible) return candidate;
  const rebuilt = applyNetworkPipeLevels(scope, candidate);
  candidate.updates = rebuilt.elements;
  if (rebuilt.issues.length) { candidate.feasible = false; candidate.issues.push(...rebuilt.issues); }
  return summarizeNetworkLevelChanges(candidate, scope);
}

/** Avoid repeating clearance searches when a rejected candidate has no
 * combined rise/turn to replace. This scans persisted stations, not meshes. */
export function hasNetworkCornerRiser(elements: readonly HvacElement[]): boolean {
  return elements.some(element => {
    const nodes = normalizePipeRouteNodes3d(element.properties.routeNodes3d);
    for (let index = 1; index < nodes.length - 2; index += 1) {
      const a = nodes[index - 1]!; const b = nodes[index]!; const c = nodes[index + 1]!; const d = nodes[index + 2]!;
      if (Math.hypot(c.x - b.x, c.y - b.y) > 1e-6 || Math.abs(c.z - b.z) < 1e-6
        || Math.abs(a.z - b.z) > 1e-6 || Math.abs(d.z - c.z) > 1e-6) continue;
      const incoming = Math.hypot(b.x - a.x, b.y - a.y); const outgoing = Math.hypot(d.x - c.x, d.y - c.y);
      if (incoming > 1e-6 && outgoing > 1e-6
        && Math.abs((b.x - a.x) * (d.x - c.x) + (b.y - a.y) * (d.y - c.y)) <= incoming * outgoing * 1e-6) return true;
    }
    return false;
  });
}

/** Construct level approaches and plumb terminal risers. A riser at the first
 * eligible plan corner turns in two vertical planes, consuming that existing
 * direction change with its two elbows instead of adding a third elbow.
 * The trunk stays on its corridor between units. */
export function buildNetworkLevelRoute(inputRoute: Point2D[], corridor: number, options: {
  start?: RefrigerantPipeConnection | null;
  end?: RefrigerantPipeConnection | null;
  radiusMm: number;
  /** Supply only for CxC construction; formed tube retains its bend policy. */
  pipeDiameterMm?: number;
  minimumBendRadiusMm?: number;
  preferCornerRisers?: boolean;
  deferRiserTurnOptimization?: boolean;
  /** Final complete-network checks may compare every independent riser move. */
  includeRiserAlternatives?: boolean;
  /** The bend room both lines of a side-by-side pair take, so they step at one station (else this line's own). */
  riserExtentMm?: number;
  /**
   * A branch raised over a drain (branchAtOwnLevel): its level change off its kit is made this far from the kit, or at
   * the nearest station with room for its bends (the hop code searches for a distance clear of other lines).
   */
  kitStepFromKitMm?: number;
  /**
   * Side by side: a unit's connection steps right after its stub, never at a corner further on, so what runs through
   * the void runs at the corridor level and the void under it stays clear for the drains.
   */
  risersAtUnits?: boolean;
  /**
   * Soft copper (softCopper.ts): the level change at these ends is an offset of two formed bends (formedOffset.ts),
   * at 45 degrees where a straight has room and steeper where it has not, in place of a plumb step of two elbows.
   */
  formedEnds?: { start?: boolean; end?: boolean };
  settings: PipeRoutingSettings;
}): { nodes: PipeRouteNode3D[]; issue?: string; alternativeNodes?: PipeRouteNode3D[][] } {
  // Paired physical lanes already contain sampled circular elbows. Recover
  // their exact tangent intersections for station planning; otherwise each
  // little arc chord hides the existing 90-degree corner from the optimizer.
  // Only the elevation guide uses these intersections. Saved plan lanes stay
  // immutable, and the shared lift preserves their other rounded elbows.
  const needsTransition = [options.start, options.end].some(connection => connection
    && Math.abs(connection.elevationMm - corridor) > 1e-6);
  const sampledCorners = needsTransition && options.preferCornerRisers !== false ? new Map(findSampledQuarterTurns(inputRoute)
    .map(corner => [corner.startIndex, corner])) : null;
  const engineeringRoute: Point2D[] = [];
  for (let index = 0; index < inputRoute.length; index += 1) {
    const corner = sampledCorners?.get(index);
    engineeringRoute.push(corner?.corner ?? inputRoute[index]!);
    if (corner) index = corner.endIndex;
  }
  // Multiple clicks along one straight do not divide its usable approach.
  // Keep true corners and reversals; only remove duplicate/collinear stations.
  const route: Point2D[] = [];
  for (const point of engineeringRoute) {
    const last = route.at(-1);
    if (last && Math.hypot(point.x - last.x, point.y - last.y) <= 1e-6) continue;
    route.push(point);
    while (route.length >= 3) {
      const a = route.at(-3)!; const b = route.at(-2)!; const c = route.at(-1)!;
      const dx = c.x - a.x; const dy = c.y - a.y;
      const lengthSquared = dx * dx + dy * dy;
      if (lengthSquared <= 1e-12) break;
      const t = ((b.x - a.x) * dx + (b.y - a.y) * dy) / lengthSquared;
      if (t < 0 || t > 1 || Math.hypot(b.x - a.x - t * dx, b.y - a.y - t * dy) > 1e-6) break;
      route.splice(route.length - 2, 1);
    }
  }
  if (route.length < 2) return { nodes: [], issue: 'A level route needs two distinct plan points.' };
  const lengths = [0];
  for (let i = 1; i < route.length; i += 1) lengths.push(lengths[i - 1]! + Math.hypot(route[i]!.x - route[i - 1]!.x, route[i]!.y - route[i - 1]!.y));
  const total = lengths.at(-1)!;
  const z0 = options.start?.elevationMm ?? corridor;
  const z1 = options.end?.elevationMm ?? corridor;
  const radius = options.riserExtentMm ?? riserBendExtentMm(options.radiusMm, options.settings, options.pipeDiameterMm, options.minimumBendRadiusMm);
  const straight = (connection?: RefrigerantPipeConnection | null) => Math.max(radius * 2, !connection ? 0 :
    (connection.connectionKind === 'unit-port' ? options.settings.minimumPortStubMm : options.settings.defaultBranchKitClearanceMm) + radius);
  const startProtected = straight(options.start);
  const endProtected = straight(options.end);
  const needsStart = Math.abs(z0 - corridor) > 1e-6;
  const needsEnd = Math.abs(z1 - corridor) > 1e-6;
  const formedStart = needsStart && options.formedEnds?.start === true;
  const formedEnd = needsEnd && options.formedEnds?.end === true;
  // (What follows for a plumb step is not asked of a formed offset.)
  const plumbStart = needsStart && !formedStart;
  const plumbEnd = needsEnd && !formedEnd;
  if ((plumbStart && Math.abs(z0 - corridor) < radius * 2 - 1e-6)
    || (plumbEnd && Math.abs(z1 - corridor) < radius * 2 - 1e-6)) {
    return { nodes: [], issue: 'The level difference is too small for two full-radius 90-degree bends. Keep the approach level or choose another corridor level.' };
  }
  // A corner can host the vertical stack itself: incoming horizontal -> Z ->
  // outgoing horizontal. Only the nearest actual corner at each terminal is
  // eligible; moving past other corners would spread a terminal level through
  // the distribution route merely to save a fitting at a remote location.
  const cornerStation = (fromEnd: boolean): number | null => {
    if (route.length < 3) return null;
    const index = fromEnd ? route.length - 2 : 1;
    const a = route[index - 1]!; const b = route[index]!; const c = route[index + 1]!;
    const incoming = Math.hypot(b.x - a.x, b.y - a.y);
    const outgoing = Math.hypot(c.x - b.x, c.y - b.y);
    const cosine = ((b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y)) / (incoming * outgoing);
    if (Math.abs(cosine) > 1e-6) return null;
    const station = lengths[index]!;
    const terminalLead = fromEnd ? outgoing : incoming;
    const corridorLead = fromEnd ? incoming : outgoing;
    if (terminalLead < (fromEnd ? endProtected : startProtected) - 1e-6
      || corridorLead < radius * 2 - 1e-6
      || station < startProtected - 1e-6 || station > total - endProtected + 1e-6) return null;
    return station;
  };
  // A plan bend kept as drawn (its samples go back in below) takes its own run either side of its corner.
  const setbackAt = (index: number): number => {
    if (!sampledCorners || index <= 0 || index >= route.length - 1) return radius;
    for (const corner of sampledCorners.values()) {
      if (Math.hypot(corner.corner.x - route[index]!.x, corner.corner.y - route[index]!.y) > 1e-6) continue;
      const tangent = inputRoute[corner.startIndex]!;
      return Math.max(radius, Math.hypot(tangent.x - corner.corner.x, tangent.y - corner.corner.y));
    }
    return radius;
  };
  // Retain the straight-span solution when a corner cannot host both elbows.
  // Reserve both bend setbacks next to plan corners and between risers. Height
  // does not consume horizontal run: a tall outdoor rise stays localized.
  /** The station with room for a step nearest `target`, within [minimum, maximum]. */
  const nearestRiser = (target: number, minimum: number, maximum: number): number | null => {
    let best: number | null = null;
    for (let i = 1; i < lengths.length; i += 1) {
      const lo = Math.max(minimum, lengths[i - 1]! + radius + setbackAt(i - 1));
      const hi = Math.min(maximum, lengths[i]! - radius - setbackAt(i));
      if (hi < lo - 1e-6) continue;
      const at = Math.min(hi, Math.max(lo, target));
      if (best === null || Math.abs(at - target) < Math.abs(best - target) - 1e-9) best = at;
    }
    return best;
  };
  const findRiser = (fromEnd: boolean, minimum: number, maximum: number): number | null => {
    const candidates: number[] = [];
    for (let i = 1; i < lengths.length; i += 1) {
      const lo = Math.max(minimum, lengths[i - 1]! + radius + setbackAt(i - 1));
      const hi = Math.min(maximum, lengths[i]! - radius - setbackAt(i));
      if (hi >= lo - 1e-6) candidates.push(fromEnd ? hi : lo);
    }
    return candidates.length ? (fromEnd ? candidates.at(-1)! : candidates[0]!) : null;
  };
  // With a building (an Auto route run's: buildingRoutingState.ts), a terminal outside it, the outdoor unit, rises
  // where the route reaches the building, just outside its wall: the run out under an overhang stays at the
  // terminal's level, as pipes go up the wall under the eaves. Without a building: as before.
  const outlines = getActiveRoutingBuilding()?.outlines ?? [];
  const insideBuilding = (point: Point2D) => outlines.some((ring) => isPointInPolygon(point, ring));
  const stationPoint = (s: number): Point2D => {
    let i = 1; while (i < lengths.length - 1 && lengths[i]! < s) i += 1;
    const t = (s - lengths[i - 1]!) / Math.max(lengths[i]! - lengths[i - 1]!, 1e-9);
    return { x: route[i - 1]!.x + (route[i]!.x - route[i - 1]!.x) * t, y: route[i - 1]!.y + (route[i]!.y - route[i - 1]!.y) * t };
  };
  const wallRiser = (fromEnd: boolean): number | null => {
    if (insideBuilding(fromEnd ? route.at(-1)! : route[0]!)) return null;
    // The wall's outer face: where the route first goes in, from the terminal's side (stepped, then halved).
    let outside = fromEnd ? total : 0;
    let inside: number | null = null;
    for (let k = 1; ; k += 1) {
      const s = fromEnd ? total - k * WALL_STEP_MM : k * WALL_STEP_MM;
      if (fromEnd ? s <= 0 : s >= total) break;
      if (insideBuilding(stationPoint(s))) { inside = s; break; }
      outside = s;
    }
    if (inside === null) return null;
    let into: number = inside;
    for (let i = 0; i < 16; i += 1) {
      const mid = (outside + into) / 2;
      if (insideBuilding(stationPoint(mid))) into = mid; else outside = mid;
    }
    return fromEnd
      ? findRiser(false, outside + WALL_RISER_SETBACK_MM, total - endProtected)
      : findRiser(true, startProtected, outside - WALL_RISER_SETBACK_MM);
  };
  // Soft copper: the offset's two corners on the straight nearest its end that has room for them and for the straight
  // each takes beside it; at 45 degrees if it fits, else steeper, down to the least run the bend radius allows (plumb
  // from twice the radius up). `a`, `b`: the corners' stations, `a` the earlier along the route.
  const formedOffsetOn = (fromEnd: boolean, height: number, minimum: number, maximum: number): { a: number; b: number } | null => {
    const least = leastFormedOffsetRunMm(height, radius);
    const wanted = Math.max(least, height);
    const segments = lengths.map((_, index) => index).filter(index => index >= 1);
    if (fromEnd) segments.reverse();
    for (const index of segments) {
      const from = lengths[index - 1]! + (index - 1 > 0 ? setbackAt(index - 1) : 0);
      const to = lengths[index]! - (index < lengths.length - 1 ? setbackAt(index) : 0);
      for (let step = 0; step <= 4; step += 1) {
        const offset = formedOffsetAt(height, radius, wanted + (least - wanted) * (step / 4));
        const low = Math.max(minimum, from + offset.tangentMm);
        const high = Math.min(maximum, to - offset.tangentMm);
        if (high - low < offset.runMm - 1e-6) continue;
        return fromEnd ? { a: high - offset.runMm, b: high } : { a: low, b: low + offset.runMm };
      }
    }
    return null;
  };
  const startOffset = formedStart ? formedOffsetOn(false, Math.abs(z0 - corridor), startProtected, total - endProtected) : null;
  const endOffset = formedEnd ? formedOffsetOn(true, Math.abs(z1 - corridor), Math.max(startProtected, startOffset ? startOffset.b + radius : 0), total - endProtected) : null;
  if ((formedStart && !startOffset) || (formedEnd && !endOffset)) {
    return { nodes: [], issue: 'No straight has room for the formed offset of the level change. Extend the approach.' };
  }
  const startAtWall = plumbStart && outlines.length ? wallRiser(false) : null;
  const endAtWall = plumbEnd && outlines.length ? wallRiser(true) : null;
  const atUnit = (connection?: RefrigerantPipeConnection | null) => options.risersAtUnits === true && connection?.connectionKind === 'unit-port';
  const startAtUnit = plumbStart && startAtWall === null && atUnit(options.start);
  const endAtUnit = plumbEnd && endAtWall === null && atUnit(options.end);
  const startCorner = plumbStart && startAtWall === null && options.preferCornerRisers !== false && !startAtUnit ? cornerStation(false) : null;
  const endCorner = plumbEnd && endAtWall === null && options.preferCornerRisers !== false && !endAtUnit ? cornerStation(true) : null;
  const atKit = (connection?: RefrigerantPipeConnection | null) => connection?.connectionKind === 'field-pipe' && typeof connection.terminalRole === 'string';
  const kitRiseAtStart = options.kitStepFromKitMm !== undefined && atKit(options.start);
  const kitRiseAtEnd = options.kitStepFromKitMm !== undefined && atKit(options.end);
  // (A plumb step at one end keeps clear of a formed offset at the other.)
  const plumbFrom = Math.max(startProtected, startOffset ? startOffset.b + radius : 0);
  const plumbTo = Math.min(total - endProtected, endOffset ? endOffset.a - radius : total);
  let bestStations: { start: number; end: number; corners: number; terminalTravel: number } | null = null;
  // Jointly choose the two terminal stations. Independent corner selection can
  // put both risers at the same corner or consume the straight between them.
  for (const useStartCorner of startCorner === null ? [false] : [true, false]) {
    for (const useEndCorner of endCorner === null ? [false] : [true, false]) {
      const start = !plumbStart ? 0 : startAtWall ?? (useStartCorner ? startCorner! : kitRiseAtStart
        ? nearestRiser(options.kitStepFromKitMm!, startProtected, plumbTo)
        : findRiser(false, startProtected, Math.min(plumbTo, useEndCorner ? endCorner! - radius * 2 : total)));
      if (start === null) continue;
      const end = !plumbEnd ? total : endAtWall ?? (useEndCorner ? endCorner! : kitRiseAtEnd
        ? nearestRiser(total - options.kitStepFromKitMm!, Math.max(plumbFrom, plumbStart ? start + radius * 2 : 0), total - endProtected)
        : findRiser(true, Math.max(plumbFrom, plumbStart ? start + radius * 2 : 0), total - endProtected));
      if (end === null || (plumbStart && plumbEnd && end - start < radius * 2 - 1e-6)) continue;
      const candidate = { start, end, corners: Number(useStartCorner) + Number(useEndCorner),
        terminalTravel: (plumbStart ? start : 0) + (plumbEnd ? total - end : 0) };
      if (!bestStations || candidate.corners > bestStations.corners
        || (candidate.corners === bestStations.corners && candidate.terminalTravel < bestStations.terminalTravel - 1e-6)) {
        bestStations = candidate;
      }
    }
  }
  if (!bestStations) {
    return { nodes: [], issue: 'No straight approach can fit the socket clearances and vertical riser bends. Extend the approach.' };
  }
  const startStation = bestStations.start; const endStation = bestStations.end;
  const stationValues = new Set([...lengths, ...(plumbStart ? [startStation] : []), ...(plumbEnd ? [endStation] : []),
    ...(startOffset ? [startOffset.a, startOffset.b] : []), ...(endOffset ? [endOffset.a, endOffset.b] : [])]);
  /** The level at a station that is not a plumb step's. */
  const levelAt = (s: number): number => {
    if (startOffset && s < startOffset.b) return s <= startOffset.a ? z0 : z0 + (corridor - z0) * (s - startOffset.a) / (startOffset.b - startOffset.a);
    if (plumbStart && s < startStation) return z0;
    if (endOffset && s > endOffset.a) return s >= endOffset.b ? z1 : corridor + (z1 - corridor) * (s - endOffset.a) / (endOffset.b - endOffset.a);
    if (plumbEnd && s > endStation) return z1;
    return corridor;
  };
  const pointAt = (s: number) => {
    let i = 1; while (i < lengths.length - 1 && lengths[i]! < s) i += 1;
    const t = (s - lengths[i - 1]!) / Math.max(lengths[i]! - lengths[i - 1]!, 1e-9);
    return { x: route[i - 1]!.x + (route[i]!.x - route[i - 1]!.x) * t, y: route[i - 1]!.y + (route[i]!.y - route[i - 1]!.y) * t };
  };
  let nodes: PipeRouteNode3D[] = [];
  for (const s of [...stationValues].sort((a, b) => a - b)) {
    const point = pointAt(s);
    if (plumbStart && s === startStation) nodes.push({ ...point, z: z0 }, { ...point, z: corridor });
    else if (plumbEnd && s === endStation) nodes.push({ ...point, z: corridor }, { ...point, z: z1 });
    // (A formed offset with no run is a plumb step in formed bends.)
    else if (startOffset && startOffset.b - startOffset.a < 1e-6 && s === startOffset.a) nodes.push({ ...point, z: z0 }, { ...point, z: corridor });
    else if (endOffset && endOffset.b - endOffset.a < 1e-6 && s === endOffset.a) nodes.push({ ...point, z: corridor }, { ...point, z: z1 });
    else nodes.push({ ...point, z: levelAt(s) });
  }
  // Port-spacing gathers can hide the first field corner from terminal-only
  // station selection. Examine the completed rise/turn sequence in either
  // direction: move its plumb leg to the adjacent perpendicular intersection
  // and resize both horizontal legs together. This preserves endpoints, plan
  // footprint and vertical travel while removing one unnecessary elbow.
  // The enclosing proposal still screens the resulting physical service pair
  // against equipment and pipe clearances, and can retain the straight fallback.
  let riserAlternatives: PipeRouteNode3D[][] | undefined;
  if (options.preferCornerRisers !== false && !options.deferRiserTurnOptimization && !startAtUnit && !endAtUnit
    && startAtWall === null && endAtWall === null && !startOffset && !endOffset) {
    const alternatives = generateRiserTurnAlternatives(nodes, {
      bendTakeoffMm: radius,
      startStraightMm: Math.max(0, startProtected - radius),
      endStraightMm: Math.max(0, endProtected - radius),
      includeAllAlternatives: options.includeRiserAlternatives,
    });
    if (alternatives.length) {
      nodes = alternatives[0]!.nodes;
      if (options.includeRiserAlternatives) riserAlternatives = alternatives.map(alternative => alternative.nodes);
    }
  }
  // Tangent intersections are useful for station planning, but ordinary plan
  // elbows must retain their actual sampled radius in the saved 3D guide too.
  // The evaluator reads that guide directly; replacing an unrelated circular
  // elbow with a sharp node would erase its verified geometric radius.
  const retainedArcs = [...(sampledCorners?.values() ?? [])];
  const expand = (candidate: PipeRouteNode3D[]) => !retainedArcs.length ? candidate : candidate.flatMap((node, index) => {
    const before = candidate[index - 1]; const after = candidate[index + 1];
    if (!before || !after || Math.abs(before.z - node.z) > 1e-6 || Math.abs(after.z - node.z) > 1e-6) return [node];
    const arc = retainedArcs.find(candidate => Math.hypot(candidate.corner.x - node.x, candidate.corner.y - node.y) <= 1e-6);
    return arc ? inputRoute.slice(arc.startIndex, arc.endIndex + 1).map(point => ({ ...point, z: node.z })) : [node];
  });
  if (riserAlternatives) {
    const alternativeNodes = riserAlternatives.map(expand);
    return { nodes: alternativeNodes[0]!, alternativeNodes };
  }
  return { nodes: expand(nodes) };
}

/** Which ends of a line are at an indoor unit's connection (a soft line's formed ends there). */
function unitEnds(start: RefrigerantPipeConnection | null, end: RefrigerantPipeConnection | null, outdoorUnitIds: readonly string[] = []): { start: boolean; end: boolean } {
  const atUnit = (connection: RefrigerantPipeConnection | null) => connection?.connectionKind === 'unit-port' && !outdoorUnitIds.includes(connection.sourceElementId ?? '');
  return { start: atUnit(start), end: atUnit(end) };
}

/** Whether a line is a branch to an indoor unit: one end at the unit's connection, the other at a branch kit's outlet. */
function isBranchToIndoorUnit(start: RefrigerantPipeConnection | null, end: RefrigerantPipeConnection | null, outdoorUnitIds: ReadonlySet<string>): boolean {
  const atUnit = (connection: RefrigerantPipeConnection | null) => connection?.connectionKind === 'unit-port'
    && !outdoorUnitIds.has(connection.sourceElementId ?? '');
  const atKit = (connection: RefrigerantPipeConnection | null) => connection?.connectionKind === 'field-pipe' && typeof connection.terminalRole === 'string';
  return (atUnit(start) && atKit(end)) || (atUnit(end) && atKit(start));
}

/**
 * A branch to an indoor unit laid at a level of its own (`branchLevelMm`), where its network's level will not do: a
 * drain crosses it there (refrigerantHopProposal.ts). It steps off its kit's level right after the kit's straight,
 * runs at its own level to its unit and steps once more into the unit's connection: one rise and one fall on its
 * path, no low point between, where a hop would rise, come down again and (under the unit's connection) rise once
 * more. Kept at that level whenever the network's levels are laid again. Returns why it cannot be built, if not.
 */
export function branchAtOwnLevel(element: HvacElement, levelMm: number, settings: PipeRoutingSettings, outdoorUnitIds: ReadonlySet<string>,
  kitStepFromKitMm?: number): { element?: HvacElement; issue?: string } {
  if (element.type !== 'refrigerant-pipe') return { issue: 'Only a refrigerant line runs at a level of its own.' };
  const entry = pipeEntry(element);
  if (!isBranchToIndoorUnit(entry.start, entry.end, outdoorUnitIds)) return { issue: 'Only a branch from a kit to an indoor unit runs at a level of its own.' };
  const built = buildNetworkLevelRoute(entry.routePoints, levelMm, { start: entry.start, end: entry.end, radiusMm: entry.radius, settings,
    pipeDiameterMm: entry.socketPipeDiameterMm, minimumBendRadiusMm: entry.minimumBendRadiusMm, preferCornerRisers: false, risersAtUnits: true,
    ...(kitStepFromKitMm !== undefined ? { kitStepFromKitMm } : {}),
    ...(isSoftCopper(element) ? { formedEnds: unitEnds(entry.start, entry.end, [...outdoorUnitIds]) } : {}) });
  if (built.issue) return { issue: built.issue };
  const min = Math.min(...built.nodes.map(node => node.z)); const max = Math.max(...built.nodes.map(node => node.z));
  return { element: { ...element, elevation: min - entry.radius, height: max - min + entry.radius * 2,
    properties: { ...element.properties, routeNodes3d: built.nodes, branchLevelMm: levelMm,
      ...(kitStepFromKitMm !== undefined ? { branchKitStepMm: kitStepFromKitMm } : {}),
      networkLevelPlan: { ...record(element.properties.networkLevelPlan), corridorElevationMm: levelMm } } } };
}

/**
 * A line as soft copper (softCopper.ts), laid again with formed bends at its own levels as last laid: Auto route grows a
 * network in hard copper and makes its branches soft once it is grown, so where its lines go is chosen the same way
 * whatever they are made of. On two levels a level change becomes a formed offset; on one level (its dips made) the
 * shape stays and only its bends are formed (every plumb step there has room for two formed bends). Null: the rule
 * does not make it soft, it is soft already, or it cannot be built so (it stays as it is).
 */
export function softenedLine(element: HvacElement, settings: PipeRoutingSettings, outdoorUnitIds: ReadonlySet<string>): HvacElement | null {
  if (element.type !== 'refrigerant-pipe' || isSoftCopper(element) || !isSoftCopperBranch(element, outdoorUnitIds, settings)) return null;
  const plan = record(element.properties.networkLevelPlan);
  const soft = withSoftCopper(element, true);
  if (soft === element) return null;
  const flat = finite(plan.gasElevationMm) && finite(plan.liquidElevationMm) && Math.abs(plan.gasElevationMm - plan.liquidElevationMm) <= EPS;
  if (flat || !finite(plan.corridorElevationMm)) return soft;
  const entry = pipeEntry(element);
  const ownLevel = finite(element.properties.branchLevelMm);
  const built = buildNetworkLevelRoute(entry.routePoints, plan.corridorElevationMm, { start: entry.start, end: entry.end, radiusMm: entry.radius,
    settings, minimumBendRadiusMm: entry.minimumBendRadiusMm, preferCornerRisers: plan.preferCornerRisers !== false && !ownLevel,
    ...(plan.arrangement === 'side-by-side' || ownLevel ? { risersAtUnits: true } : {}),
    ...(ownLevel && finite(element.properties.branchKitStepMm) ? { kitStepFromKitMm: element.properties.branchKitStepMm } : {}),
    formedEnds: ownLevel && element.properties.branchLift !== true ? unitEnds(entry.start, entry.end, [...outdoorUnitIds]) : { start: true, end: true } });
  if (built.issue) return null;
  const min = Math.min(...built.nodes.map(node => node.z)); const max = Math.max(...built.nodes.map(node => node.z));
  return { ...soft, elevation: min - entry.radius, height: max - min + entry.radius * 2, properties: { ...soft.properties, routeNodes3d: built.nodes } };
}

/**
 * A soft line made hard copper (the pipe card's "Socket elbows"): its marks taken off, its level changes laid again at
 * its own levels as plumb steps with elbows (a formed offset's slope has no elbow made for it). On one level the shape
 * stays (it was grown in hard copper) and only its bends become elbows. Why it cannot be, if not: a plumb step needs
 * room for its two elbows.
 */
export function hardenedLine(element: HvacElement, settings: PipeRoutingSettings): { element?: HvacElement; issue?: string } {
  if (element.type !== 'refrigerant-pipe') return { issue: 'Only a refrigerant line is laid in copper.' };
  const hard = withSoftCopper(element, false);
  if (hard === element) return { element };
  const plan = record(element.properties.networkLevelPlan);
  const flat = finite(plan.gasElevationMm) && finite(plan.liquidElevationMm) && Math.abs(plan.gasElevationMm - plan.liquidElevationMm) <= EPS;
  if (flat || !finite(plan.corridorElevationMm)) return { element: hard };
  const entry = pipeEntry(hard);
  const ownLevel = finite(element.properties.branchLevelMm);
  const built = buildNetworkLevelRoute(entry.routePoints, plan.corridorElevationMm, { start: entry.start, end: entry.end, radiusMm: entry.radius,
    settings, pipeDiameterMm: entry.socketPipeDiameterMm, minimumBendRadiusMm: entry.minimumBendRadiusMm,
    preferCornerRisers: plan.preferCornerRisers !== false && !ownLevel,
    ...(plan.arrangement === 'side-by-side' || ownLevel ? { risersAtUnits: true } : {}),
    ...(ownLevel && finite(element.properties.branchKitStepMm) ? { kitStepFromKitMm: element.properties.branchKitStepMm } : {}) });
  if (built.issue) return { issue: `Socket elbows need room for two elbows at each change of level: ${built.issue}` };
  const min = Math.min(...built.nodes.map(node => node.z)); const max = Math.max(...built.nodes.map(node => node.z));
  return { element: { ...hard, elevation: min - entry.radius, height: max - min + entry.radius * 2, properties: { ...hard.properties, routeNodes3d: built.nodes } } };
}

/** Pure atomic-update builder, used by proposal preview and acceptance. */
export function networkFieldConnectionLevel(connection: RefrigerantPipeConnection, service: Service, plan: NetworkPipeLevelPlan): number {
  const corridor = service === 'gas' ? plan.gasElevationMm : plan.liquidElevationMm;
  let level = corridor;
  let bestDistance = Infinity;
  for (const locked of plan.lockedRoutes) {
    if (locked.service !== service || !connection.sourceElementId || !locked.sourceIds.includes(connection.sourceElementId)) continue;
    for (let i = 1; i < locked.nodes.length; i += 1) {
      const a = locked.nodes[i - 1]!; const b = locked.nodes[i]!;
      const dx = b.x - a.x; const dy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((connection.portPoint.x - a.x) * dx + (connection.portPoint.y - a.y) * dy) / Math.max(dx * dx + dy * dy, 1e-9)));
      const distance = Math.hypot(connection.portPoint.x - a.x - t * dx, connection.portPoint.y - a.y - t * dy);
      const z = a.z + t * (b.z - a.z);
      if (distance <= EPS && (distance < bestDistance - 1e-6 || (Math.abs(distance - bestDistance) <= 1e-6 && Math.abs(z - connection.elevationMm) < Math.abs(level - connection.elevationMm)))) {
        level = z; bestDistance = distance;
      }
    }
  }
  return level;
}

export function applyNetworkPipeLevels(elements: HvacElement[], plan: NetworkPipeLevelPlan): { elements: HvacElement[]; issues: string[] } {
  return applyPreparedNetworkPipeLevels(elements, plan, new Map(pipeEntries(elements).map(entry => [entry.element.id, entry])));
}

/** Only reused inside one synchronous level search over an unchanged scope. */
function applyPreparedNetworkPipeLevels(elements: HvacElement[], plan: NetworkPipeLevelPlan, entries: Map<string, PipeEntry>): { elements: HvacElement[]; issues: string[] } {
  const result: HvacElement[] = [];
  const issues: string[] = [];
  // In an Auto route run the same pipe at the same levels is the same element: built once, so what is kept for it
  // later (its envelope in the clash check) is reused too. The variant holds everything the levelled pipe reads.
  const session = activeRoutingSession();
  const settingsKey = session ? `${session.contentKey(plan.settings)}|${session.contentKey(getActivePipeRoutingSettings())}` : '';
  // One level: side by side, its liquid dipped at the tees (below). With the liquid under the gas, side by side too.
  const flat = Math.abs(plan.gasElevationMm - plan.liquidElevationMm) <= EPS;
  const sideBySide = flat || plan.sideBySide === true;
  // Side by side, each unit's connection steps right after its stub. On one level both lines step at one station: each
  // takes the larger line's bend room. (The liquid under the gas rises less: it keeps its own.)
  const pairExtent = flat ? Math.max(1, ...[...entries.values()].map(entry => riserBendExtentMm(entry.radius, plan.settings, entry.socketPipeDiameterMm, entry.minimumBendRadiusMm))) : undefined;
  for (const element of elements) {
    const entry = entries.get(element.id);
    if (entry?.locked) continue;
    if (entry) {
      const resolveConnection = (connection: RefrigerantPipeConnection | null) => connection?.connectionKind === 'field-pipe'
        ? { ...connection, elevationMm: networkFieldConnectionLevel(connection, entry.service, plan) } : connection;
      const start = resolveConnection(entry.start); const end = resolveConnection(entry.end);
      // (A branch to an indoor unit keeps a level of its own, if it was given one: branchAtOwnLevel.)
      const own = element.properties.branchLevelMm;
      const ownLevel = finite(own) && isBranchToIndoorUnit(start, end, new Set(plan.outdoorUnitIds ?? [])) ? own : null;
      const corridor = ownLevel ?? (entry.service === 'gas' ? plan.gasElevationMm : plan.liquidElevationMm);
      const preferCornerRisers = ownLevel !== null ? false : plan.cornerRisersByService?.[entry.service]
        ?? plan.preferCornerRisers ?? record(element.properties.networkLevelPlan).preferCornerRisers !== false;
      // A line's copper (softCopper.ts) was decided when it was made, and is kept: a soft line's level changes are laid
      // as formed offsets, a hard line's as plumb steps with elbows. (Laying the levels again changes no line's copper.)
      const laid = element;
      const soft = isSoftCopper(laid);
      const level = (): { element?: HvacElement; issue?: string } => {
        const built = buildNetworkLevelRoute(entry.routePoints, corridor, { start, end, radiusMm: entry.radius, settings: plan.settings,
          pipeDiameterMm: soft ? undefined : entry.socketPipeDiameterMm, minimumBendRadiusMm: entry.minimumBendRadiusMm, preferCornerRisers,
          deferRiserTurnOptimization: plan.deferRiserTurnOptimization, ...(sideBySide || ownLevel !== null ? { risersAtUnits: true } : {}),
          ...(pairExtent !== undefined && ownLevel === null ? { riserExtentMm: pairExtent } : {}),
          ...(ownLevel !== null && finite(element.properties.branchKitStepMm) ? { kitStepFromKitMm: element.properties.branchKitStepMm } : {}),
          // (A branch raised over a drain rises plumb off its kit, beside its partner line; into its unit, formed. One
          // lifted at its kit, one level low, rises formed there too: nothing stands beside it on its outer side.)
          ...(soft ? { formedEnds: ownLevel === null || element.properties.branchLift === true ? { start: true, end: true }
            : unitEnds(start, end, plan.outdoorUnitIds) } : {}) });
        if (built.issue) return { issue: `${element.label || entry.service}: ${built.issue}` };
        const min = Math.min(...built.nodes.map(node => node.z)); const max = Math.max(...built.nodes.map(node => node.z));
        return { element: { ...laid, elevation: min - entry.radius, height: max - min + entry.radius * 2,
          properties: { ...laid.properties, startConnection: start, endConnection: end, routeNodes3d: built.nodes,
            networkLevelPlan: { version: 2, generated: true, transitionStyle: 'vertical-riser', preferCornerRisers, id: plan.id, corridorElevationMm: corridor,
              ...(plan.deferRiserTurnOptimization ? { deferRiserTurnOptimization: true } : {}),
              ...(plan.flatPending ? { flatPending: true } : {}),
              ...(plan.lifts ? { lifts: true } : {}),
              gasElevationMm: plan.gasElevationMm, liquidElevationMm: plan.liquidElevationMm,
              clearGapMm: plan.clearGapMm, arrangement: sideBySide ? 'side-by-side' : plan.gasElevationMm >= plan.liquidElevationMm ? 'gas-above' : 'liquid-above' },
          } } };
      };
      const levelled = session ? session.memo(LEVELLED_PIPES, element, [session.identity(entry), plan.id, num(corridor),
        num(plan.gasElevationMm), num(plan.liquidElevationMm), num(plan.clearGapMm), num(start?.elevationMm), num(end?.elevationMm),
        String(preferCornerRisers), plan.deferRiserTurnOptimization ? 'defer' : '', plan.flatPending ? 'flat' : '', num(pairExtent),
        sideBySide ? 'side' : '', plan.lifts ? 'lifts' : '', ownLevel !== null ? 'own' : '', soft ? 'soft' : '', settingsKey].join('|'), level) : level();
      if (levelled.issue) { issues.push(levelled.issue); continue; }
      result.push(levelled.element!);
    } else if (element.type === 'refrigerant-branch-kit' && element.properties.networkLevelLocked !== true) {
      const kind = element.properties.branchKitLineKind;
      if (kind !== 'gas' && kind !== 'liquid') { issues.push('A combined or unclassified branch fitting needs separate service-level placement.'); continue; }
      const corridor = kind === 'gas' ? plan.gasElevationMm : plan.liquidElevationMm;
      const level = () => ({ ...element, elevation: corridor - buildRefrigerantBranchKitViewModel(element)[kind].centerlineZMm });
      result.push(session ? session.memo(LEVELLED_KITS, element, num(corridor), level) : level());
    }
  }
  // A one-level side-by-side network already grown (an edit after Auto route): its dips, re-made for these levels.
  if (flat && !plan.flatPending && !issues.length) return { elements: settleSideBySide(result, plan.settings, plan.gasElevationMm), issues };
  return { elements: result, issues };
}

/**
 * The gap between the levels of a pair laid on two levels (pairArrangement 'two-levels'), centre to centre (mm). The
 * least: the insulations just clear of each other, by the pair's gap, up to the next 5 mm (or the larger figure set),
 * never less than touching; the most as set. A branch of one line then passes over or under the other with nothing
 * stepping, and no more of the void is taken than the crossing needs.
 */
export function pairLevelGapMm(gasPipeMm: number, liquidPipeMm: number, settings: PipeRoutingSettings): { min: number; max: number } {
  const touching = (gasPipeMm + liquidPipeMm + 2 * INSULATION_BOTH_SIDES_MM) / 2;
  const justClear = Math.ceil((touching + Math.max(0, settings.defaultPipeGapMm)) / 5) * 5;
  const min = Math.max(touching, settings.pairLevelGapMinMm > 0 ? settings.pairLevelGapMinMm : justClear);
  return { min, max: Math.max(min, settings.pairLevelGapMaxMm) };
}

/** How far a side-by-side pair's liquid dips under its gas: clear of it, and deep enough for two full bends (mm, to 5). */
export function pairDipMm(gasRadiusMm: number, liquidRadiusMm: number, settings: PipeRoutingSettings): { dipMm: number; bendMm: number } {
  const bendMm = riserBendExtentMm(liquidRadiusMm, settings);
  return { dipMm: Math.ceil(Math.max(gasRadiusMm + liquidRadiusMm + Math.max(0, settings.defaultPipeGapMm), 2 * bendMm) / 5) * 5, bendMm };
}

/**
 * The liquid of a side-by-side network dipped where it meets the gas, and the network no longer waiting for that. Laid
 * on one level low (its lines' plans say `lifts`), nothing dips: its branches rose over the mains as they were made.
 */
export function settleSideBySide(elements: readonly HvacElement[], settings: PipeRoutingSettings, level: number): HvacElement[] {
  const radius = (service: Service) => Math.max(1, ...elements.filter(element => element.type === 'refrigerant-pipe')
    .map(element => resolveRefrigerantPipeSpec(element.properties)).filter(spec => spec.lineKind === service).map(spec => spec.outerDiameterMm / 2));
  const lifts = elements.some(element => element.type === 'refrigerant-pipe' && record(element.properties.networkLevelPlan).lifts === true);
  const dipped = lifts ? elements : withPairDips(elements, {
    corridorZ: level, ...pairDipMm(radius('gas'), radius('liquid'), settings), kitClearanceMm: settings.defaultBranchKitClearanceMm,
  });
  return dipped.map(element => {
    const plan = record(element.properties.networkLevelPlan);
    if (plan.flatPending !== true) return element;
    const { flatPending: _settled, ...rest } = plan;
    return { ...element, properties: { ...element.properties, networkLevelPlan: rest } };
  });
}

export function isNetworkLevelPlanCurrent(plan: NetworkPipeLevelPlan, scene: HvacElement[]): boolean {
  const byId = new Map(scene.map(element => [element.id, element]));
  const scope = connectedScope(scene, plan.affectedIds);
  if (scope.length !== plan.affectedIds.length || scope.some(element => !plan.affectedIds.includes(element.id))) return false;
  return Object.entries(plan.sourceSignatures).every(([id, signature]) => {
    const element = byId.get(id); return !!element && networkLevelSourceSignature(element) === signature;
  });
}

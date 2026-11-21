import type { HvacElement, Point2D, Wall } from '../../../types';
import { buildVrfDocumentFromHvacElements } from '../../../vrf/domain';
import { PROJECT_FALLBACK_RULE_PROFILE, type ManufacturerRuleProfile } from '../../../vrf/rules';

import { effectiveAutoRouteSettings, evaluateAutoRouteNetwork, type AutoRouteCostRates } from './autoRouteEvaluation';
import { beginWork, declareWork, endWork, factWork, skipWork, taskWork, workHeard } from './autoRouteWork';
import { directBranchApproachStations } from './branchApproachStations';
import { buildBranchKitInsertion, getBranchKitApproachRouteOptions, proposeBranchKit, type BranchKitProposal } from './branchKitProposal';
import { getActiveRoutingBuilding, setActiveRoutingBuilding, type RoutingBuilding } from './buildingRoutingState';
import { buildingCeiling } from './buildingSection';
import { connectionRatioMessage, connectionRatioProblems, type ConnectionRatio } from './connectionRatio';
import { coordinatedBranchApproachStations } from './coordinatedBranchStations';
import { getActiveDuctSettings, setActiveDuctSettings, type DuctDesignSettings } from './duct/ductSettings';
import { ductBoxesInScene, solidBoxesInScene } from './duct/ductVolumes';
import { findNewNetworkPipeClashes, hasNewNetworkPipeClash } from './networkPipeClearance';
import { applyNetworkPipeLevels, corridorUnder, hasNetworkCornerRiser, pairDipMm, pairLevelGapMm, planNetworkPipeLevels, riserBendExtentMm, settleSideBySide,
  softenedLine } from './networkPipeLevels';
import { buildNetworkRiserRefinements } from './networkRiserRefinement';
import { findObstacleAwareOrthogonalRoute, type ObstacleAwareOrthogonalRoute,
  type ObstacleAwareOrthogonalRouteOptions, type OrthogonalRouteObstacle } from './obstacleAwareOrthogonalRoute';
import { reportTaskProgress, type TaskProgress } from './parallel/taskProgress';
import { activeTaskRunner, type ParallelTask, type SpeculativeTask } from './parallel/taskRunner';
import { autoRouteElementSignature, getAutoRouteOwnership as ownership, protectedPipeNetworkElementIds } from './pipeEditRetention';
import { normalizePipeRouteNodes3d } from './pipeRoute3d';
import { getActivePipeRoutingSettings, setActivePipeRoutingSettings, type PipeRoutingSettings } from './pipeRoutingSettings';
import { buildRefrigerantBranchKitViewModel } from './refrigerantBranchKitModel';
import { ruledLineSize } from './refrigerantLineSizes';
import {
  buildRefrigerantPipeElements, getBranchKitPortConnections, getRefrigerantPipeBundleSegmentTargets,
  getRefrigerantPipeBundleSnapTargets, getUnitPortApproachStraightMm, resolveRefrigerantPipeSpec,
  type RefrigerantPipeBundleConnection,
} from './refrigerantPipePairModel';
import { inRoutingSession } from './routingSession';
import { isKitToIndoorUnit, isSoftCopper, isSoftCopperBranch, softCopperSize, withSoftCopper } from './softCopper';
import { ALL_PIPE_PORT_TYPES } from './unitPipePortModel';

export interface AutoRouteNetworkProgress { completed: number; total: number; stage: string }
export interface AutoRouteNetworkOptions {
  settings: PipeRoutingSettings;
  /** Set while a side-by-side network grows (its one level): each step is judged as it will be built, its liquid dipped. */
  sideBySideLevelMm?: number;
  profile?: ManufacturerRuleProfile;
  objective: 'balanced' | 'cost' | 'fewest-fittings';
  rates?: AutoRouteCostRates;
  selectedIds?: string[];
  walls?: Wall[];
  obstacles?: OrthogonalRouteObstacle[];
  /** Explicit scope: replace a complete, unlocked existing circuit in one undo step. */
  rebuildExisting?: boolean;
  /**
   * The caller makes the branches soft copper itself, once everything else is designed (the drains: unifiedAutoRoute.ts
   * softenSelected): the network is given as grown, in hard copper where hard copper reaches.
   */
  softenLater?: boolean;
  /**
   * On two levels low in the void: the level a unit's branch rises to, off its kit, where the network's levels cannot
   * reach the unit (boxed in by its ducts or what stands round it): the level one level high in the void runs at.
   */
  branchOwnLevelMm?: number;
  /** Set while a unit is tried with its branch on that level (attachUnitWithCoordination). */
  connectionLevelMm?: number;
  /**
   * By outdoor unit: the start an earlier search of the same drawing settled on (its result's `winningStarts`). The first
   * round then grows from that start alone instead of every start (the pipes laid again clear of the drains, where only
   * a few keep-outs changed); the later rounds run as ever where a unit is left out.
   */
  preferredStarts?: Readonly<Record<string, AutoRouteStart>>;
  onProgress?: (progress: AutoRouteNetworkProgress) => void;
}
/** One start of the network search: the unit the main is first laid to, and the order the rest are inserted in. */
export interface AutoRouteStart { seedId: string; nearestFirst: boolean }
type Evaluation = ReturnType<typeof evaluateAutoRouteNetwork>;
export interface AutoRouteNetworkResult {
  elementsToAdd: HvacElement[];
  removeElementIds: string[];
  updates: HvacElement[];
  complete: boolean;
  connectedIndoorIds: string[];
  unconnectedIndoorIds: string[];
  issues: string[];
  metrics: Evaluation['metrics'] | null;
  evaluations: Evaluation[];
  evaluatedCandidates: number;
  /** Systems whose connection ratio is outside the project's range (indoor kW over outdoor kW). */
  connectionRatios?: ConnectionRatio[];
  /** By outdoor unit: the first round's start its network came from, where no later round bettered it. */
  winningStarts?: Record<string, AutoRouteStart>;
  /**
   * Each unit left out: why its branch-kit positions failed most often (Put it right reads it). Kept out of the golden
   * master's fingerprint, as a run's timings are.
   */
  diagnosis?: Record<string, UnitRejection>;
}
interface Unit { element: HvacElement; port: RefrigerantPipeBundleConnection }
interface System { outdoor: Unit; indoors: Unit[] }
interface Candidate {
  scene: HvacElement[];
  connected: string[];
  evaluation: Evaluation;
  /** Search-only checkpoint. Rebuild neighboring fittings through the same
   * insertion transaction instead of translating already-connected sockets. */
  attachment?: { parent: Candidate; unit: Unit; proposal: BranchKitProposal; station: BranchStation; kitElementIds: string[] };
}
interface SearchStats {
  evaluatedCandidates: number;
  rejectedReasons: string[];
  /** Per indoor unit: why its branch-kit positions failed, counted (the reason a unit left out reports). */
  unitRejections: Map<string, Map<UnitRejection, number>>;
}
/** Why a branch-kit position for a unit failed, in a designer's terms. */
export type UnitRejection = 'approach' | 'clash' | 'clearance-zone' | 'kit-spacing' | 'no-route' | 'equipment' | 'other';
const UNIT_REJECTION_TEXT: Record<UnitRejection, string> = {
  approach: 'every branch-kit position near it leaves too little straight for the bends down to its connections',
  clash: 'every branch-kit position near it clashes with another pipe or a duct',
  'clearance-zone': "the branch-kit positions near it lie in a unit's clearance zone",
  'kit-spacing': 'the branch-kit positions near it are too close to other branch kits',
  'no-route': 'no clear route reaches its connections from the network',
  equipment: 'every approach to its connections passes through equipment',
  other: 'no branch-kit position near it passes the fitting and clearance checks',
};
function noteUnitRejection(stats: SearchStats, unitId: string, why: UnitRejection): void {
  const counts = stats.unitRejections.get(unitId) ?? new Map<UnitRejection, number>();
  counts.set(why, (counts.get(why) ?? 0) + 1);
  stats.unitRejections.set(unitId, counts);
}
/** A proposal's violation, classified. */
function rejectionOf(violations: readonly string[]): UnitRejection {
  const text = violations.join(' ');
  if (/straight approach|more straight length/i.test(text)) return 'approach';
  if (/clash/i.test(text)) return 'clash';
  if (/clearance zone/i.test(text)) return 'clearance-zone';
  if (/existing branch kit/i.test(text)) return 'kit-spacing';
  return 'other';
}
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {};
const distance = (a: Point2D, b: Point2D) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const isOutdoor = (element: HvacElement) => element.type === 'outdoor-unit' || element.category === 'outdoor-unit';
function recordRejections(stats: SearchStats, reasons: string[]): void {
  for (const reason of reasons) if (stats.rejectedReasons.length < 5 && !stats.rejectedReasons.includes(reason)) stats.rejectedReasons.push(reason);
}

export function isAutoRouteEquipment(element: HvacElement): boolean { return ALL_PIPE_PORT_TYPES.has(element.type); }

export { autoRouteElementSignature } from './pipeEditRetention';
function occupiedUnitIds(scene: HvacElement[]): Set<string> {
  const result = new Set<string>();
  for (const pipe of scene) for (const key of ['startConnection', 'endConnection', 'startBundleConnection', 'endBundleConnection']) {
    const connection = record(pipe.properties[key]);
    if (connection.connectionKind === 'unit-port' && typeof connection.sourceElementId === 'string') result.add(connection.sourceElementId);
  }
  return result;
}
function resolveSystems(scene: HvacElement[], selectedIds: string[] | undefined, issues: string[]): { systems: System[]; requested: string[] } {
  const recognized = scene.filter(isAutoRouteEquipment);
  const ports = new Map(getRefrigerantPipeBundleSnapTargets(scene.filter(isAutoRouteEquipment))
    .filter(port => port.sourceElementId && [port.point.x, port.point.y, port.gasPoint.x, port.gasPoint.y,
      port.liquidPoint.x, port.liquidPoint.y, port.gasElevationMm, port.liquidElevationMm].every(Number.isFinite))
    .map(port => [port.sourceElementId!, port]));
  const units = scene.filter(isAutoRouteEquipment).flatMap(element => ports.has(element.id) ? [{ element, port: ports.get(element.id)! }] : []);
  const selected = new Set(selectedIds);
  if (selected.size && !recognized.some(element => selected.has(element.id))) {
    issues.push('Select indoor and outdoor equipment to route a selected group.');
    return { systems: [], requested: [] };
  }
  const selectedOutdoors = units.filter(unit => isOutdoor(unit.element) && selected.has(unit.element.id));
  const rawSelectedOutdoors = recognized.filter(element => isOutdoor(element) && selected.has(element.id));
  const rawSelectedIndoors = recognized.filter(element => !isOutdoor(element) && selected.has(element.id));
  const allIndoors = recognized.filter(element => !isOutdoor(element));
  const inferredIndoors = rawSelectedOutdoors.length && !rawSelectedIndoors.length && recognized.filter(isOutdoor).length > 1
    ? allIndoors.filter(element => {
      const assignment = element.properties.outdoorUnitId; const systemId = element.properties.systemId;
      return typeof assignment === 'string' && assignment.length > 0 ? rawSelectedOutdoors.some(outdoor => outdoor.id === assignment)
        : typeof systemId === 'string' && systemId.length > 0 && rawSelectedOutdoors.some(outdoor => outdoor.properties.systemId === systemId);
    }) : allIndoors;
  const requested = (rawSelectedIndoors.length ? rawSelectedIndoors : inferredIndoors).map(element => element.id);
  if (rawSelectedOutdoors.length && !rawSelectedIndoors.length && inferredIndoors.length === 0 && allIndoors.length) {
    issues.push('Select the unassigned indoor units together with their outdoor unit, or assign them to that system.');
  }
  for (const element of recognized.filter(element => requested.includes(element.id) && !ports.has(element.id))) {
    issues.push(`${element.label || element.id}: gas and liquid connection coordinates are missing or invalid.`);
  }
  const outdoors = rawSelectedOutdoors.length ? selectedOutdoors : units.filter(unit => isOutdoor(unit.element));
  const indoors = units.filter(unit => requested.includes(unit.element.id));
  const systems = outdoors.map(outdoor => ({ outdoor, indoors: [] as Unit[] }));
  for (const indoor of indoors) {
    const assignedId = indoor.element.properties.outdoorUnitId;
    const systemId = indoor.element.properties.systemId;
    const choices = systems.filter(system =>
      typeof assignedId === 'string' && assignedId.length > 0 ? system.outdoor.element.id === assignedId
        : typeof systemId === 'string' && systemId.length > 0
          ? system.outdoor.element.properties.systemId === systemId : outdoors.length === 1);
    if (choices.length === 1) choices[0]!.indoors.push(indoor);
    else issues.push(selectedOutdoors.length === 1 && (typeof assignedId === 'string' && assignedId.length > 0 || typeof systemId === 'string' && systemId.length > 0)
      ? `${indoor.element.label || indoor.element.id}: its assigned outdoor unit or system differs from the selected outdoor unit; update the assignment before rerouting.`
      : `${indoor.element.label || indoor.element.id}: select its outdoor unit and indoor group, or assign an outdoor unit before routing.`);
  }
  if (!outdoors.length) issues.push('Place an outdoor unit with gas and liquid ports before using Auto route.');
  if (!indoors.length) issues.push('Place or select indoor units with refrigerant ports before using Auto route.');
  return { systems: systems.filter(system => system.indoors.length), requested };
}
function replaceableNetworkIds(scene: HvacElement[], system: System): string[] {
  const protectedIds = protectedPipeNetworkElementIds(scene);
  const intended = new Set(system.indoors.map(unit => unit.element.id));
  const groups = new Map<string, HvacElement[]>();
  for (const element of scene) {
    const owner = ownership(element);
    if (owner?.outdoorUnitId !== system.outdoor.element.id || owner.indoorUnitIds.some(id => !intended.has(id))) continue;
    groups.set(owner.networkId, [...(groups.get(owner.networkId) ?? []), element]);
  }
  const removable: string[] = [];
  for (const group of groups.values()) {
    const ids = new Set(group.map(element => element.id));
    if (group.some(element => protectedIds.has(element.id))) continue;
    const externallyReferenced = scene.filter(element => !ids.has(element.id)).some(element =>
      ['startConnection', 'endConnection', 'startBundleConnection', 'endBundleConnection'].some(key =>
        ids.has(String(record(element.properties[key]).sourceElementId ?? ''))));
    if (!externallyReferenced) removable.push(...ids);
  }
  return removable;
}

function needsBranchSelector(element: HvacElement): boolean {
  const properties = element.properties;
  const arrangement = ['arrangement', 'refrigerantArrangement', 'systemArrangement', 'systemType', 'refrigerantSystemType', 'pipingArrangement']
    .map(key => String(properties[key] ?? '').toLowerCase().replace(/[ _]/g, '-'));
  return properties.refrigerantPipeCount === 3
    || arrangement.some(value => ['heat-recovery', 'three-pipe', '3-pipe'].includes(value));
}

/** Generated circuits eligible for an explicitly requested rebuild, using the
 * same scope, retained-edit and external-connection rules as the network planner.
 * This only reserves space for coordination; the final proposal must still
 * actually replace these elements before any conflicting route can be applied. */
export function replaceableGeneratedRefrigerantIds(
  scene: HvacElement[],
  options: Pick<AutoRouteNetworkOptions, 'selectedIds' | 'rebuildExisting'>,
): string[] {
  if (!options.rebuildExisting) return [];
  const { systems } = resolveSystems(scene, options.selectedIds, []);
  return [...new Set(systems.filter(system => !needsBranchSelector(system.outdoor.element))
    .flatMap(system => replaceableNetworkIds(scene, system)))];
}

function replaceableExistingCircuit(scene: HvacElement[], system: System, options: AutoRouteNetworkOptions): { ids: string[]; indoorIds: string[] } {
  const none = { ids: [], indoorIds: [] };
  if (!options.rebuildExisting) return none;
  // Screening an existing circuit for replacement uses topology, not the old
  // circuit's compliance with the newly selected manufacturer's length limits.
  const requested = system.indoors.map(unit => unit.element.id);
  const topologyOptions = { ...options, profile: undefined };
  const probe = evaluation(scene, system, requested, topologyOptions, 'existing-layout');
  const indoorIds = [...new Set(probe.paths.map(path => path.indoorUnitId))];
  if (!indoorIds.length || indoorIds.some(id => !requested.includes(id)
    || !['gas', 'liquid'].every(service => probe.paths.some(path => path.indoorUnitId === id && path.lineKind === service)))) return none;
  const existing = evaluation(scene, system, indoorIds, topologyOptions, 'existing-layout');
  if (!existing.feasible) return none;
  const document = buildVrfDocumentFromHvacElements(scene);
  const ids = new Set(existing.paths.flatMap(path => [...path.runIds.map(id => document.pipeRuns[id]?.metadata?.sourceElementId),
    ...path.branchIds.map(id => document.branchKits[id]?.metadata?.sourceElementId)]).filter((id): id is string => typeof id === 'string'));
  const members = scene.filter(element => ids.has(element.id));
  const protectedIds = protectedPipeNetworkElementIds(scene);
  if (!members.length || members.length !== ids.size || members.some(element => protectedIds.has(element.id))) return none;
  const references = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.some(references);
    if (!value || typeof value !== 'object') return false;
    return Object.entries(value).some(([key, entry]) => /(?:sourceElementId|hostElementId|snapSourceElementId)$/i.test(key)
      && typeof entry === 'string' && ids.has(entry) || references(entry));
  };
  if (scene.some(element => !ids.has(element.id) && references(element.properties))) return none;
  return { ids: [...ids], indoorIds };
}
/** How far the plan search goes among many obstacles: the grid of their edges, and the states it may open. */
const LARGE_ROUTE_GRID = { maxGridNodes: 700_000, maxExpandedStates: 30_000 };
/**
 * A network with its branches soft copper (softCopper.ts): each line from a kit to an indoor unit within the size limit
 * laid again with formed bends (softenedLine). The network is then checked against what stays (`others`: equipment,
 * ducts, drains) as the final check does; a soft line in a clash the hard network did not have goes back to hard copper,
 * and it is checked again, until it is clear. Auto route grows a network in hard copper and softens it once grown.
 */
export function softenBranches(generated: HvacElement[], others: HvacElement[], settings: PipeRoutingSettings, outdoorUnitIds: ReadonlySet<string>): HvacElement[] {
  if (!settings.softCopperBranches) return generated;
  let network = generated.map(element => softenedLine(element, settings, outdoorUnitIds) ?? element);
  if (network.every((element, index) => element === generated[index])) return generated;
  const pair = (ids: readonly string[]) => [...ids].sort().join('|');
  const had = new Set(findNewNetworkPipeClashes(others, generated).map(clash => pair(clash.elementIds)));
  for (let pass = 0; pass < 8; pass += 1) {
    const softened = new Set(network.filter((element, index) => element !== generated[index]).map(element => element.id));
    if (!softened.size) return generated;
    const blamed = new Set(findNewNetworkPipeClashes(others, network).filter(clash => !had.has(pair(clash.elementIds)))
      .flatMap(clash => clash.elementIds).filter(id => softened.has(id)));
    if (!blamed.size) return network;
    network = network.map((element, index) => (blamed.has(element.id) ? generated[index]! : element));
  }
  return generated;
}
function equipmentObstacles(units: Unit[], excludedIds: string[]): OrthogonalRouteObstacle[] {
  return units.flatMap(unit => !excludedIds.includes(unit.element.id) && unit.port.sourceBoundsMm
    ? [{ id: unit.element.id, ...unit.port.sourceBoundsMm }] : []);
}
function expandObstacle(obstacle: OrthogonalRouteObstacle, paddingMm: number): OrthogonalRouteObstacle {
  return { id: obstacle.id, minX: obstacle.minX - paddingMm, minY: obstacle.minY - paddingMm,
    maxX: obstacle.maxX + paddingMm, maxY: obstacle.maxY + paddingMm };
}
function findAutoEquipmentRoute(
  routeOptions: ObstacleAwareOrthogonalRouteOptions,
  explicitObstacles: readonly OrthogonalRouteObstacle[],
  equipmentKeepouts: readonly OrthogonalRouteObstacle[],
): ObstacleAwareOrthogonalRoute | null {
  // (Among the ducts of a full ceiling void, where the simple routes are all blocked, the way round is searched for
  // as well: LARGE_ROUTE_GRID.)
  const strict = findObstacleAwareOrthogonalRoute({ ...routeOptions, largeGrid: LARGE_ROUTE_GRID,
    obstacles: [...explicitObstacles, ...equipmentKeepouts] });
  if (strict || equipmentKeepouts.length === 0 || (routeOptions.clearanceMm ?? 0) <= 0) return strict;
  return findObstacleAwareOrthogonalRoute({ ...routeOptions, largeGrid: LARGE_ROUTE_GRID, clearanceMm: 0,
    obstacles: [...explicitObstacles.map(obstacle => expandObstacle(obstacle, routeOptions.clearanceMm ?? 0)),
      ...equipmentKeepouts] });
}

/** Screen the built service lanes in 3D, including unit bodies that the plan search could route above. */
function crossesEquipment(pipes: HvacElement[], units: Unit[]): boolean {
  for (const kit of pipes.filter(element => element.type === 'refrigerant-branch-kit')) {
    const model = buildRefrigerantBranchKitViewModel(kit);
    const selected = kit.properties.branchKitLineKind;
    const lines = selected === 'gas' ? [model.gas] : selected === 'liquid' ? [model.liquid] : [model.gas, model.liquid];
    const angle = kit.rotation * Math.PI / 180; const cos = Math.cos(angle); const sin = Math.sin(angle);
    for (const line of lines) {
      const tubes = [line.inletTube, line.inletRunTube, line.mainTube, line.branchTube];
      const radius = Math.max(...tubes.map(tube => tube.outerDiameterMm / 2), line.splitNode.outerDiameterMm / 2,
        ...line.bands.map(band => band.outerDiameterMm / 2));
      const points = tubes.flatMap(tube => tube.points).map(point => ({
        x: kit.position.x + kit.width / 2 + point.x * cos - point.y * sin,
        y: kit.position.y + kit.depth / 2 + point.x * sin + point.y * cos,
      }));
      const bounds = { minX: Math.min(...points.map(point => point.x)) - radius, maxX: Math.max(...points.map(point => point.x)) + radius,
        minY: Math.min(...points.map(point => point.y)) - radius, maxY: Math.max(...points.map(point => point.y)) + radius,
        minZ: kit.elevation + line.centerlineZMm - radius, maxZ: kit.elevation + line.centerlineZMm + radius };
      if (units.some(unit => unit.port.sourceBoundsMm && bounds.minX < unit.port.sourceBoundsMm.maxX && bounds.maxX > unit.port.sourceBoundsMm.minX
        && bounds.minY < unit.port.sourceBoundsMm.maxY && bounds.maxY > unit.port.sourceBoundsMm.minY
        && bounds.minZ < unit.element.elevation + unit.element.height && bounds.maxZ > unit.element.elevation)) return true;
    }
  }
  for (const pipe of pipes.filter(element => element.type === 'refrigerant-pipe')) {
    const spec = resolveRefrigerantPipeSpec(pipe.properties);
    const radius = spec.outerDiameterMm / 2;
    const stored = normalizePipeRouteNodes3d(pipe.properties.routeNodes3d);
    const nodes = stored.length ? stored : spec.routePoints.map(point => ({ ...point, z: pipe.elevation + radius }));
    for (const unit of units) {
      const box = unit.port.sourceBoundsMm;
      if (!box) continue;
      const bounds = [
        [box.minX - radius, box.maxX + radius], [box.minY - radius, box.maxY + radius],
        [unit.element.elevation - radius, unit.element.elevation + unit.element.height + radius],
      ];
      for (let index = 1; index < nodes.length; index += 1) {
        const a = nodes[index - 1]!; const b = nodes[index]!;
        let lo = 0; let hi = 1;
        for (const [axisIndex, axis] of (['x', 'y', 'z'] as const).entries()) {
          const min = bounds[axisIndex]![0]!; const max = bounds[axisIndex]![1]!;
          const delta = b[axis] - a[axis];
          if (Math.abs(delta) < 1e-6) { if (a[axis] <= min || a[axis] >= max) { hi = -1; break; } }
          else { const t0 = (min - a[axis]) / delta; const t1 = (max - a[axis]) / delta;
            lo = Math.max(lo, Math.min(t0, t1)); hi = Math.min(hi, Math.max(t0, t1)); }
        }
        if (hi > lo + 1e-6 && hi > 0 && lo < 1) {
          // Port necks occupy their manufacturer's reserved casing connection area.
          const ownStart = record(pipe.properties.startConnection).sourceElementId === unit.element.id;
          const ownEnd = record(pipe.properties.endConnection).sourceElementId === unit.element.id;
          if ((ownStart && index === 1 && lo <= 1e-6) || (ownEnd && index === nodes.length - 1 && hi >= 1 - 1e-6)) continue;
          return true;
        }
      }
    }
  }
  return false;
}
/** A side-by-side network as it will be built (its liquid dipped under its gas), for the checks while it grows. */
function asBuilt(elements: HvacElement[], options: Pick<AutoRouteNetworkOptions, 'settings' | 'sideBySideLevelMm'>): HvacElement[] {
  return options.sideBySideLevelMm === undefined ? elements : settleSideBySide(elements, options.settings, options.sideBySideLevelMm);
}
/**
 * Side by side, whether a network chosen on the checks while it grows (its gas and liquid not yet apart) is clear as it
 * will be built: a gas riser beside the liquid main cannot be dipped round. Run on a choice, not on every candidate.
 */
function clearAsBuilt(scene: HvacElement[], baselineIds: Set<string>, against: HvacElement[], allUnits: Unit[],
  options: Pick<AutoRouteNetworkOptions, 'settings' | 'sideBySideLevelMm'>): boolean {
  if (options.sideBySideLevelMm === undefined) return true;
  const built = asBuilt(scene.filter(element => !baselineIds.has(element.id)), options);
  return !crossesEquipment(built, allUnits) && !hasNewNetworkPipeClash(against, built);
}
function applyInsertion(scene: HvacElement[], insertion: NonNullable<ReturnType<typeof buildBranchKitInsertion>>): HvacElement[] {
  const removed = new Set(insertion.removeElementIds);
  const updates = new Map(insertion.updates?.map(element => [element.id, element]));
  return [...scene.filter(element => !removed.has(element.id)).map(element => updates.get(element.id) ?? element), ...insertion.elementsToAdd];
}
function stampInsertionSettings(insertion: ReturnType<typeof buildBranchKitInsertion>, settings: PipeRoutingSettings): ReturnType<typeof buildBranchKitInsertion> {
  if (!insertion) return null;
  const stamp = (element: HvacElement) => element.type === 'refrigerant-pipe'
    ? { ...element, properties: { ...element.properties, bendRadiusFactor: settings.bendRadiusFactor } } : element;
  return { ...insertion, elementsToAdd: insertion.elementsToAdd.map(stamp), updates: insertion.updates?.map(stamp) };
}
function evaluation(scene: HvacElement[], system: System, connected: string[], options: AutoRouteNetworkOptions,
  elevationPolicy: 'new-layout' | 'existing-layout' = 'new-layout'): Evaluation {
  return evaluateAutoRouteNetwork({ elements: scene, outdoorUnitId: system.outdoor.element.id, indoorUnitIds: connected,
    profile: options.profile, objective: options.objective, rates: options.rates, walls: options.walls, elevationPolicy });
}
function reportPreservedNetwork(scene: HvacElement[], system: System, options: AutoRouteNetworkOptions, result: AutoRouteNetworkResult): number {
  const topologyOptions = { ...options, profile: undefined };
  const probe = evaluation(scene, system, system.indoors.map(unit => unit.element.id), topologyOptions, 'existing-layout');
  const connected = system.indoors.map(unit => unit.element.id).filter(id => ['gas', 'liquid'].every(service =>
    probe.paths.some(path => path.indoorUnitId === id && path.lineKind === service)));
  if (!connected.length || !evaluation(scene, system, connected, topologyOptions, 'existing-layout').feasible) return 0;
  const preserved = evaluation(scene, system, connected, options, 'existing-layout');
  result.connectedIndoorIds.push(...connected.filter(id => !result.connectedIndoorIds.includes(id)));
  result.evaluations.push(preserved);
  result.issues.push(...preserved.hardIssues, ...preserved.advisoryIssues);
  return connected.length;
}
function better(left: Pick<Candidate, 'connected' | 'evaluation'>, right: Pick<Candidate, 'connected' | 'evaluation'> | null): boolean {
  return !right || left.connected.length > right.connected.length
    || (left.connected.length === right.connected.length && left.evaluation.score < right.evaluation.score);
}
/** Once all branch sockets have fixed the topology, reconsider any risers
 * kept separate while reserving the main for subsequent takeoffs. A local
 * elbow saving must improve the complete network's chosen objective too. */
function refineCandidateRisers(candidate: Candidate, baselineIds: Set<string>, system: System,
  allUnits: Unit[], options: AutoRouteNetworkOptions, stats: SearchStats): Candidate {
  const baseline = candidate.scene.filter(element => baselineIds.has(element.id));
  let best = candidate;
  // A move can clear space for a previously rejected neighbouring riser.
  // Reconsider only after a strict bend-count reduction; this terminates at a
  // fixed point and never repeats a search over an unchanged network.
  for (;;) {
    const alternatives = buildNetworkRiserRefinements(best.scene.filter(element => !baselineIds.has(element.id)), options.settings);
    const initialBendCount = best.evaluation.metrics.bendCount;
    const currentById = new Map(best.scene.map(element => [element.id, element]));
    let improved = false;
    for (const updates of alternatives) {
      if (updates.every(element => JSON.stringify(element.properties.routeNodes3d)
        === JSON.stringify(currentById.get(element.id)?.properties.routeNodes3d)) || crossesEquipment(updates, allUnits)) continue;
      const byId = new Map(updates.map(element => [element.id, element]));
      const nextScene = best.scene.map(element => byId.get(element.id) ?? element);
      if (hasNewNetworkPipeClash(baseline, nextScene.filter(element => !baselineIds.has(element.id)))) continue;
      const rated = evaluation(nextScene, system, best.connected, options);
      stats.evaluatedCandidates += 1;
      if (!rated.feasible || rated.score >= best.evaluation.score - 1e-6
        || rated.metrics.bendCount > best.evaluation.metrics.bendCount
        || rated.metrics.bendCount >= initialBendCount
        || rated.metrics.verticalTravelMm > best.evaluation.metrics.verticalTravelMm + 1e-5
        || rated.metrics.elevationReversalCount > best.evaluation.metrics.elevationReversalCount) continue;
      if (!clearAsBuilt(nextScene, baselineIds, baseline, allUnits, options)) continue;
      best = { ...best, scene: nextScene, evaluation: rated };
      improved = true;
      for (const element of updates) currentById.set(element.id, element);
    }
    if (!improved) return best;
  }
}
/** Conservative incumbent screen: saved intent must be orthogonal and actual
 * terminals/plumb legs must still match the current equipment and fittings.
 * (Exported for its tests.) */
export function supportedIncumbentGeometry(members: HvacElement[], scene: HvacElement[], settings: PipeRoutingSettings): boolean {
  const byId = new Map(scene.map(element => [element.id, element]));
  for (const pipe of members.filter(element => element.type === 'refrigerant-pipe')) {
    const spec = resolveRefrigerantPipeSpec(pipe.properties);
    const guide = pipe.properties.authoredCenterlineRoute;
    if (!Array.isArray(guide) || guide.length < 2) return false;
    for (let index = 1; index < guide.length; index += 1) {
      const a = record(guide[index - 1]); const b = record(guide[index]);
      if (![a.x, a.y, b.x, b.y].every(value => typeof value === 'number' && Number.isFinite(value))
        || Math.abs(Number(a.x) - Number(b.x)) > 0.5 && Math.abs(Number(a.y) - Number(b.y)) > 0.5) return false;
    }
    const nodes = normalizePipeRouteNodes3d(pipe.properties.routeNodes3d);
    if (nodes.length < 2) return false;
    // (Level legs and plumb steps; a soft-copper line's formed offsets slope: softCopper.ts.)
    if (!isSoftCopper(pipe)) for (let index = 1; index < nodes.length; index += 1) {
      const a = nodes[index - 1]!; const b = nodes[index]!;
      if (Math.hypot(a.x - b.x, a.y - b.y) > 0.5 && Math.abs(a.z - b.z) > 0.5) return false;
    }
    for (const [connection, node] of [[spec.startConnection, nodes[0]!], [spec.endConnection, nodes.at(-1)!]] as const) {
      const source = connection?.sourceElementId ? byId.get(connection.sourceElementId) : undefined;
      if (!source || !connection) return false;
      const target = source.type === 'refrigerant-branch-kit'
        ? getBranchKitPortConnections(source).find(port => port.terminalRole === connection.terminalRole)
        : getRefrigerantPipeBundleSnapTargets([source])[0];
      if (!target) return false;
      const point = spec.lineKind === 'gas' ? target.gasPoint : target.liquidPoint;
      const z = spec.lineKind === 'gas' ? target.gasElevationMm : target.liquidElevationMm;
      if (Math.hypot(node.x - point.x, node.y - point.y, node.z - z) > 0.5) return false;
    }
    // (A soft-copper line's bends are formed, in plan too: an arc, a short straight and an arc where it steps aside to
    // its kit's outlet, softCopper.ts. Its plan shape is as Auto route made it; a hard line's is level legs at right
    // angles and arcs.)
    if (isSoftCopper(pipe)) continue;
    const points = spec.routePoints;
    const segments = points.slice(1).map((point, index) => {
      const a = points[index]!; const length = Math.hypot(point.x - a.x, point.y - a.y);
      return { x: (point.x - a.x) / Math.max(length, 1e-9), y: (point.y - a.y) / Math.max(length, 1e-9), length };
    });
    const total = segments.reduce((sum, segment) => sum + segment.length, 0);
    const adapterLength = settings.minimumPortStubMm + spec.outerDiameterMm * 4;
    let station = 0;
    for (const [index, segment] of segments.entries()) {
      const before = station; station += segment.length;
      if (Math.abs(segment.x) < 1e-6 || Math.abs(segment.y) < 1e-6 || segment.length < 0.5) continue;
      if (spec.startConnection?.connectionKind === 'unit-port' && station <= adapterLength
        || spec.endConnection?.connectionKind === 'unit-port' && total - before <= adapterLength) continue;
      const circular = [index - 2, index - 1, index].some(start => {
        const triple = segments.slice(Math.max(0, start), start + 3);
        if (start < 0 || triple.length !== 3 || Math.max(...triple.map(item => item.length)) > 1.1 * Math.min(...triple.map(item => item.length))) return false;
        const turns = [0, 1].map(i => Math.atan2(triple[i]!.x * triple[i + 1]!.y - triple[i]!.y * triple[i + 1]!.x,
          triple[i]!.x * triple[i + 1]!.x + triple[i]!.y * triple[i + 1]!.y));
        return turns.every(turn => Math.abs(turn) > 1e-5 && Math.abs(turn) <= Math.PI / 6)
          && turns[0]! * turns[1]! > 0 && Math.abs(turns[0]! - turns[1]!) < 0.01;
      });
      if (!circular) return false;
    }
  }
  return members.every(element => element.type === 'refrigerant-pipe' || element.type === 'refrigerant-branch-kit');
}
/** How a network's pair is laid, as its pipes' level plans say: on one level (low, its branches lifted, or high), on two levels (their gap), stacked. */
function pairLayout(elements: readonly HvacElement[]): { kind: string; gapMm: number } {
  const kinds = new Set<string>();
  let gapMm = 0;
  for (const element of elements) {
    if (element.type !== 'refrigerant-pipe') continue;
    const plan = record(element.properties.networkLevelPlan);
    if (typeof plan.gasElevationMm !== 'number' || typeof plan.liquidElevationMm !== 'number') { kinds.add('unplanned'); continue; }
    const apart = Math.abs(plan.gasElevationMm - plan.liquidElevationMm);
    kinds.add(plan.arrangement === 'side-by-side' ? (apart < 0.5 ? (plan.lifts === true ? 'one-level-low' : 'one-level') : 'two-levels') : 'stacked');
    gapMm = Math.max(gapMm, apart);
  }
  return { kind: kinds.size === 1 ? [...kinds][0]! : kinds.size ? 'mixed' : 'none', gapMm };
}
/**
 * Whether a network's branches are of the copper the soft-copper settings now make them (softCopper.ts), line by line:
 * a soft line the settings now make hard, or a hard one they make soft, says the settings changed since it was laid.
 * (A hard line where the rule says soft is also how a soft shape that would clash is kept: Auto route records the
 * settings it laid the network with, and a network laid with soft copper on, its size limit as now, is as laid. Lines
 * whose bends were chosen by hand are as chosen.)
 */
function copperAsLaid(incumbent: readonly HvacElement[], settings: Pick<PipeRoutingSettings, 'softCopperBranches' | 'softCopperMaxDiameterMm'>,
  outdoorUnitIds: ReadonlySet<string>): boolean {
  const recorded = incumbent.map(element => record(record(element.properties.autoRouteNetwork).copper)).find(copper => typeof copper.soft === 'boolean');
  const laidSoft = recorded?.soft === true;
  const laidMax = typeof recorded?.maxMm === 'number' ? recorded.maxMm : Infinity;
  for (const line of incumbent) {
    if (line.type !== 'refrigerant-pipe' || line.properties.fieldBendConstructionChosen === true || !isKitToIndoorUnit(line.properties, outdoorUnitIds)) continue;
    const soft = isSoftCopper(line);
    const ruled = isSoftCopperBranch(line, outdoorUnitIds, settings);
    if (soft && !ruled) return false;
    const size = Number(line.properties.pipeDiameterMm);
    if (!soft && ruled && (!laidSoft || size > laidMax + 0.02)) return false;
  }
  return true;
}
/**
 * Whether a network already in the drawing is laid as one made now would be: the same arrangement and, on two levels,
 * its gap within the limits set; its branches' copper by the same soft-copper settings. A network laid otherwise (a
 * Route defaults choice changed since) is not kept for costing no more than the new one: Auto route was asked for the
 * new settings.
 */
function laidAlike(incumbent: readonly HvacElement[], made: readonly HvacElement[], gap: { min: number; max: number },
  settings: Pick<PipeRoutingSettings, 'softCopperBranches' | 'softCopperMaxDiameterMm'>, outdoorUnitIds: ReadonlySet<string>,
  scene: readonly HvacElement[]): boolean {
  const kept = pairLayout(incumbent);
  const now = pairLayout(made);
  if (kept.kind !== now.kind) return false;
  if (kept.kind === 'two-levels' && (kept.gapMm < gap.min - 0.5 || kept.gapMm > gap.max + 0.5)) return false;
  return copperAsLaid(incumbent, settings, outdoorUnitIds) && branchesSizedAsRuled(incumbent, scene, outdoorUnitIds);
}
/**
 * Whether each of a network's branches, kit to indoor unit, is its unit's own size (refrigerantLineSizes.ts): one laid
 * before the branches were sized so (all at the program's default) is laid again.
 */
function branchesSizedAsRuled(incumbent: readonly HvacElement[], scene: readonly HvacElement[], outdoorUnitIds: ReadonlySet<string>): boolean {
  return incumbent.every(line => {
    if (line.type !== 'refrigerant-pipe' || !isKitToIndoorUnit(line.properties, outdoorUnitIds)) return true;
    const size = ruledLineSize(line, scene, outdoorUnitIds, true);
    return size === null || Math.abs(Number(line.properties.pipeDiameterMm) - size) <= 0.05;
  });
}
export function aggregateAutoRouteMetrics(evaluations: Evaluation[]): Evaluation['metrics'] | null {
  if (!evaluations.length) return null;
  const values = evaluations.map(item => item.metrics);
  const sum = (key: keyof Evaluation['metrics']) => values.reduce((total, value) => total + Number(value[key] ?? 0), 0);
  return { ...values[0]!, pipeLengthMm: sum('pipeLengthMm'), gasLengthMm: sum('gasLengthMm'), liquidLengthMm: sum('liquidLengthMm'),
    networkLengthMm: sum('networkLengthMm'), maxPathLengthMm: Math.max(...values.map(value => value.maxPathLengthMm)),
    maxEquivalentPathLengthMm: values.some(value => value.maxEquivalentPathLengthMm === null) ? null
      : Math.max(...values.map(value => value.maxEquivalentPathLengthMm!)),
    bendCount: sum('bendCount'), branchPairCount: sum('branchPairCount'), riserCount: sum('riserCount'),
    verticalTravelMm: sum('verticalTravelMm'), elevationReversalCount: sum('elevationReversalCount'), planUturnCount: sum('planUturnCount'),
    connectedIndoorCount: sum('connectedIndoorCount'), relativeCostIndex: sum('relativeCostIndex'), wallCrossingCount: sum('wallCrossingCount'),
    estimatedCost: values.some(value => value.estimatedCost === null) ? null : sum('estimatedCost'),
    totalCapacityIndex: values.some(value => value.totalCapacityIndex === null) ? null : sum('totalCapacityIndex') };
}
function seedNetwork(scene: HvacElement[], system: System, indoor: Unit, allUnits: Unit[], options: AutoRouteNetworkOptions, seedIndex: number,
  stats: SearchStats, corridor?: GrowNetworkTask['corridor']): HvacElement[] | null {
  const gasDiameter = Math.max(system.outdoor.port.gasOuterDiameterMm ?? 15.875, indoor.port.gasOuterDiameterMm ?? 15.875);
  const liquidDiameter = Math.max(system.outdoor.port.liquidOuterDiameterMm ?? 9.525, indoor.port.liquidOuterDiameterMm ?? 9.525);
  const physicalRadius = (Math.max(gasDiameter, liquidDiameter) + 50.8) * options.settings.bendRadiusFactor;
  const pairSpacing = (gasDiameter + liquidDiameter + 101.6) / 2 + options.settings.defaultPipeGapMm;
  const radius = physicalRadius + pairSpacing / 2;
  const acceptedSeeds = new Map<string, HvacElement[]>();
  const buildSeed = (points: readonly Point2D[]): HvacElement[] | null => {
    const pipes = buildRefrigerantPipeElements(points.map(point => ({ ...point })), {
      startBundleConnection: system.outdoor.port, endBundleConnection: indoor.port,
      gasPipeDiameterMm: gasDiameter, liquidPipeDiameterMm: liquidDiameter,
      bendRadiusFactor: options.settings.bendRadiusFactor,
      segmentMaterialMode: 'hard', bundleId: `auto-seed-${system.outdoor.element.id}-${seedIndex}`,
    }).map((element, index) => ({ ...element, rotation: 0, id: `auto-seed-${system.outdoor.element.id}-${seedIndex}-${index}`,
      properties: { ...element.properties, bendRadiusFactor: options.settings.bendRadiusFactor } } as HvacElement));
    if (pipes.length !== 2) return null;
    // On levels only soft branches reach (twoLevelCorridor), the seed's step into its unit is made in soft copper where
    // two elbows do not fit (the liquid tried first, then the gas, then both): once a kit splits it, that piece is the
    // unit's branch, soft; the piece from the outdoor unit, a main, is hard copper again (halvesAsRuled).
    const softened = (lines: ReadonlyArray<'liquid' | 'gas'>) => pipes.map(pipe => (lines.includes(pipe.properties.lineKind === 'liquid' ? 'liquid' : 'gas')
      ? withSoftCopper(pipe, true) : pipe));
    const variants = corridor?.soft ? [pipes, softened(['liquid']), softened(['gas']), softened(['gas', 'liquid'])] : [pipes];
    let plan: ReturnType<typeof planNetworkPipeLevels> | null = null;
    let leveled: ReturnType<typeof applyNetworkPipeLevels> | null = null;
    let laidPipes = pipes;
    for (const [index, variant] of variants.entries()) {
      const trial = planNetworkPipeLevels([...scene, ...variant], { gasHostId: variant[0]!.id, liquidHostId: variant[1]!.id,
        gasHostElevationMm: indoor.port.gasElevationMm, liquidHostElevationMm: indoor.port.liquidElevationMm,
        startBundle: indoor.port, settings: options.settings, deferRiserTurnOptimization: true, ...(corridor ? { corridor } : {}) });
      // (The reasons counted are the first try's: the others are its soft-copper fallbacks.)
      if (!trial.feasible) { if (index === 0) recordRejections(stats, trial.issues); continue; }
      const laid = applyNetworkPipeLevels(variant, trial);
      if (index === 0) recordRejections(stats, laid.issues);
      if (laid.issues.length || laid.elements.length !== 2) continue;
      plan = trial; leveled = laid; laidPipes = variant;
      break;
    }
    if (!plan || !leveled) return null;
    const built = asBuilt(leveled.elements, options);
    if (crossesEquipment(built, allUnits) || hasNewNetworkPipeClash(scene, built)) {
      if (!hasNetworkCornerRiser(leveled.elements)) return null;
      // A clearance problem on one service must not add an elbow to its clear
      // partner. Compare service-specific and paired fallbacks at the same
      // levels using the selected technical/economic objective.
      let fallback: typeof leveled | null = null;
      let fallbackScore = Infinity;
      for (const cornerRisersByService of [{ gas: false, liquid: true }, { gas: true, liquid: false }, { gas: false, liquid: false }]) {
        const trial = applyNetworkPipeLevels(laidPipes, { ...plan, cornerRisersByService });
        const trialBuilt = trial.issues.length || trial.elements.length !== 2 ? null : asBuilt(trial.elements, options);
        if (!trialBuilt || crossesEquipment(trialBuilt, allUnits) || hasNewNetworkPipeClash(scene, trialBuilt)) continue;
        const rated = evaluation([...scene, ...trial.elements], system, [indoor.element.id], options);
        if (!rated.feasible) continue;
        if (!fallback || rated.score < fallbackScore) { fallback = trial; fallbackScore = rated.score; }
      }
      if (!fallback) return null;
      leveled = fallback;
    }
    return leveled.elements;
  };
  const route = findAutoEquipmentRoute({ start: system.outdoor.port.point, end: indoor.port.point,
    startDirection: system.outdoor.port.direction, endDirection: indoor.port.direction,
    startStraightMm: Math.max(options.settings.minimumPortStubMm + radius * 2,
      getUnitPortApproachStraightMm(system.outdoor.port, pairSpacing, physicalRadius, options.settings.minimumPortStubMm)),
    endStraightMm: Math.max(options.settings.minimumPortStubMm + radius * 2,
      getUnitPortApproachStraightMm(indoor.port, pairSpacing, physicalRadius, options.settings.minimumPortStubMm)), bendRadiusMm: radius,
    clearanceMm: Math.max(options.settings.defaultUnitClearanceMm, options.settings.defaultPipeGapMm + radius),
    bendPenaltyMm: options.objective === 'fewest-fittings' ? 5000 : 1000,
    maxCandidateChecks: 32,
    acceptRoute: points => {
      const seed = buildSeed(points);
      if (!seed) return false;
      acceptedSeeds.set(JSON.stringify(points), seed);
      return true;
    } }, options.obstacles ?? [], equipmentObstacles(allUnits, [system.outdoor.element.id, indoor.element.id]));
  if (!route) return null;
  const seed = acceptedSeeds.get(JSON.stringify(route.points)) ?? buildSeed(route.points);
  return seed ? [...scene, ...seed] : null;
}
/**
 * The room a pair low in the void leaves over it, under the soffit, for a drain to cross: an insulated 32 to 40 mm drain
 * (about 60 mm), 50 mm clear of the pair's insulation, the rest to the soffit and its fall across the crossing (mm). A
 * pair in the middle of the void leaves the drains no way over it or under it.
 */
const DRAIN_PASS_OVER_MM = 150;
/**
 * Where a pair laid on two levels runs (pairArrangement 'two-levels'): low in the void. Of the level pairs made from
 * the units' connection levels (each line at a connection level, or the level gap or a riser's two bends off one),
 * above the ceiling and under the soffit, their gap within its limits, every unit in reach: the lowest (the drains
 * fall from their units' lifts, and pass over a pair that lies under them: a pair at the height of the units'
 * connections stands across their way), then the one with the fewest level changes at the units (the gas's counted
 * half as much again: its oil), the least vertical pipe, the smallest gap. A hard-copper level change is nothing or
 * at least two full bends. With the outdoor unit above the gas main no unit's gas connection may be above it too:
 * the main between them would be a low pocket, and the oil's. What stands in the pair's band is gone round: its plan
 * box comes back with the levels. Null when no pair of levels fits the void with room over it for the drains
 * (DRAIN_PASS_OVER_MM), or when every such pair leaves a unit out of reach (units whose connections differ by less
 * than two bends: hard copper cannot step so little). Where hard copper finds none and the branches are soft copper
 * (Route defaults), the search is made again with each unit's soft lines reaching any level (two formed bends; the void's
 * lowest levels tried too): only the hard lines (a unit's larger than the soft limit) still need none or two full bends.
 * Such a pair is grown with its branches soft (`soft`). Else why not, in words.
 */
/** A pair laid low on two levels: its levels, what stands in its band (gone round), and whether only soft branches reach it. */
interface LowCorridor { gas: number; liquid: number; tall: OrthogonalRouteObstacle[]; soft: boolean }
function twoLevelCorridor(baseline: HvacElement[], system: System, indoors: readonly Unit[], settings: PipeRoutingSettings):
  LowCorridor | { reason: string } {
  if (!indoors.length) return { reason: 'no indoor unit to reach' };
  const ports = [system.outdoor.port, ...indoors.map(unit => unit.port)];
  const gasPipe = Math.max(...ports.map(port => port.gasOuterDiameterMm ?? 15.875));
  const liquidPipe = Math.max(...ports.map(port => port.liquidOuterDiameterMm ?? 9.525));
  const gasRadius = (gasPipe + 50.8) / 2;
  const liquidRadius = (liquidPipe + 50.8) / 2;
  const clear = Math.max(0, settings.defaultPipeGapMm);
  // (With a building, above its ceiling system and the clear space kept over it.)
  const ceiling = getActiveRoutingBuilding()?.voidBottomMm ?? buildingCeiling(baseline).ceilingMm;
  const floor = { gas: ceiling + gasRadius + clear, liquid: ceiling + liquidRadius + clear };
  const cap = { gas: settings.ceilingLimitMm - gasRadius - clear, liquid: settings.ceilingLimitMm - liquidRadius - clear };
  const gap = pairLevelGapMm(gasPipe, liquidPipe, settings);
  // (A millimetre over the two bends: the level planner and the riser builder round their own way.)
  const rise = { gas: 2 * riserBendExtentMm(gasRadius, settings, gasPipe) + 1, liquid: 2 * riserBendExtentMm(liquidRadius, settings, liquidPipe) + 1 };
  const gasPorts = indoors.map(unit => unit.port.gasElevationMm);
  const liquidPorts = indoors.map(unit => unit.port.liquidElevationMm);
  /**
   * The best pair, its lines reaching each unit in hard copper (none or two full bends), or with `softReach` in soft
   * copper too where the unit's line is soft by the Route defaults (softCopper.ts: its connection's size within the
   * limit), soft copper taking any step in two formed bends. With soft reach the void's lowest levels are tried too.
   * Else why not: the units out of reach at the best pair that fits the void, or what the void leaves.
   */
  const search = (softReach: boolean): { best: { gas: number; liquid: number } | null; reason: string } => {
    const gasLevels = new Set(gasPorts.flatMap(level => [level, level - rise.gas, level + rise.gas]));
    const liquidLevels = new Set(liquidPorts.flatMap(level => [level, level - rise.liquid, level + rise.liquid]));
    if (softReach) { gasLevels.add(floor.gas); liquidLevels.add(floor.liquid); }
    const pairs: Array<{ gas: number; liquid: number }> = [];
    for (const gas of gasLevels) for (const liquid of [gas + gap.min, gas - gap.min, ...liquidLevels]) pairs.push({ gas, liquid });
    for (const liquid of liquidLevels) for (const gas of [liquid + gap.min, liquid - gap.min]) pairs.push({ gas, liquid });
    const soft = indoors.map(unit => ({ gas: softReach && softCopperSize(unit.port.gasOuterDiameterMm, settings),
      liquid: softReach && softCopperSize(unit.port.liquidOuterDiameterMm, settings) }));
    /** A unit's level change on one line: none, two bends and their travel, or out of reach (hard copper: too small for two bends). */
    const change = (level: number, port: number, least: number, softLine: boolean): { reached: boolean; bends: number; travel: number } => {
      const travel = Math.abs(level - port);
      return travel < 0.5 ? { reached: true, bends: 0, travel: 0 } : { reached: softLine || travel >= least - 1e-6, bends: 2, travel };
    };
    let best: { gas: number; liquid: number; cost: number[] } | null = null;
    let fitsVoid = false;
    let pocket = false;
    for (const pair of pairs) {
      const apart = Math.abs(pair.gas - pair.liquid);
      if (apart < gap.min - 1e-6 || apart > gap.max + 1e-6) continue;
      if (pair.gas < floor.gas - 1e-6 || pair.gas > cap.gas + 1e-6 || pair.liquid < floor.liquid - 1e-6 || pair.liquid > cap.liquid + 1e-6) continue;
      // (Low: the drains pass over it.)
      const top = Math.max(pair.gas + gasRadius, pair.liquid + liquidRadius);
      if (top > settings.ceilingLimitMm - DRAIN_PASS_OVER_MM + 1e-6) continue;
      fitsVoid = true;
      // (No gas low pocket: the main under both the outdoor unit's connection and a unit's.)
      if (system.outdoor.port.gasElevationMm > pair.gas + 0.5 && gasPorts.some(port => port > pair.gas + 0.5)) { pocket = true; continue; }
      let unreached = 0;
      let bends = 0;
      let travel = 0;
      indoors.forEach((_unit, index) => {
        const gas = change(pair.gas, gasPorts[index]!, rise.gas, soft[index]!.gas);
        const liquid = change(pair.liquid, liquidPorts[index]!, rise.liquid, soft[index]!.liquid);
        if (!gas.reached || !liquid.reached) unreached += 1;
        bends += 1.5 * gas.bends + liquid.bends;
        travel += gas.travel + liquid.travel;
      });
      const cost = [unreached, top, bends, travel, apart];
      // (The first figure that differs decides.)
      const kept: number[] | undefined = best?.cost;
      const differs = kept ? cost.findIndex((value, index) => Math.abs(value - kept[index]!) > 1e-6) : 0;
      if (!kept || (differs >= 0 && cost[differs]! < kept[differs]!)) best = { ...pair, cost };
    }
    if (best && best.cost[0]! === 0) return { best: { gas: best.gas, liquid: best.liquid }, reason: '' };
    if (!fitsVoid) return { best: null, reason: 'no two levels fit low in the void with room over them for the drains' };
    if (!best) return { best: null, reason: pocket ? 'a low gas main would leave a pocket between the outdoor unit\'s connection and the units\''
      : 'no two levels fit low in the void' };
    // (Who is out of reach at the best pair the void allows, and why: a hard-copper step too small for its two elbows.)
    const shortOf = indoors.flatMap((unit, index) => (['gas', 'liquid'] as const).flatMap((line) => {
      const level = line === 'gas' ? best!.gas : best!.liquid;
      const port = line === 'gas' ? gasPorts[index]! : liquidPorts[index]!;
      const least = line === 'gas' ? rise.gas : rise.liquid;
      if (change(level, port, least, soft[index]![line]).reached) return [];
      const size = line === 'gas' ? unit.port.gasOuterDiameterMm : unit.port.liquidOuterDiameterMm;
      return [`${unit.element.label || unit.element.id}'s ${line}${typeof size === 'number' ? ` (${size.toFixed(2)} mm, hard copper)` : ''} would step ${Math.round(Math.abs(level - port))} mm into its connection, less than its two elbows take (${Math.round(least)} mm)`];
    }));
    return { best: null, reason: shortOf.slice(0, 2).join('; ') + (shortOf.length > 2 ? `; ${shortOf.length - 2} more` : '') };
  };
  let found = search(false);
  let soft = false;
  if (!found.best && settings.softCopperBranches) {
    const softFound = search(true);
    if (softFound.best) { found = softFound; soft = true; } else found = { best: null, reason: softFound.reason };
  }
  const best = found.best;
  if (!best) return { reason: found.reason };
  const low = Math.min(best.gas - gasRadius, best.liquid - liquidRadius) - clear;
  const high = Math.max(best.gas + gasRadius, best.liquid + liquidRadius) + clear;
  const tall = solidBoxesInScene(baseline, getActiveDuctSettings())
    .filter(solid => solid.bounds.maxZ > low + 1e-6 && solid.bounds.minZ < high - 1e-6)
    .filter(solid => solid.mark !== 'equipment casing')
    .map(solid => ({ minX: solid.bounds.minX, minY: solid.bounds.minY, maxX: solid.bounds.maxX, maxY: solid.bounds.maxY }));
  return { gas: best.gas, liquid: best.liquid, tall, soft };
}
/**
 * How far over a pair laid on one level low a unit's connection must stand, line by line (mm): the branch of the line
 * further from the unit rises right after its kit's straight to the unit's connection level, over the other main and
 * its own (its insulated radius, the larger main's and the pair's gap); in hard copper that rise takes two full bends.
 * Either line may be the one further from its unit (which side of the mains the unit lies), so both must have it.
 */
function oneLevelLift(unit: Unit, line: 'gas' | 'liquid', mainRadius: { gas: number; liquid: number }, settings: PipeRoutingSettings): number {
  const pipe = (line === 'gas' ? unit.port.gasOuterDiameterMm : unit.port.liquidOuterDiameterMm) ?? (line === 'gas' ? 15.875 : 9.525);
  const radius = (pipe + 50.8) / 2;
  const over = radius + Math.max(mainRadius.gas, mainRadius.liquid) + Math.max(0, settings.defaultPipeGapMm);
  const soft = settings.softCopperBranches && softCopperSize(pipe, settings);
  return Math.max(over, soft ? 0 : 2 * riserBendExtentMm(radius, settings, pipe) + 1);
}
/**
 * Where a pair laid on one level low in the void runs (pairArrangement 'one-level-low', Route defaults "Option 1"): gas
 * and liquid side by side just above the ceiling (its clear space kept), to the next 5 mm, with room over it for the
 * drains (DRAIN_PASS_OVER_MM) and every unit's connections far enough above it for its branch to rise over the mains
 * and keep rising (oneLevelLift): no line comes down again. With the outdoor unit's connection above the main no unit's
 * gas connection may be above it too (the gas between them a low pocket). What stands in its band is gone round: its
 * plan box comes back with the level. Else why not, in words.
 */
function oneLevelLowCorridor(baseline: HvacElement[], system: System, indoors: readonly Unit[], settings: PipeRoutingSettings):
  { level: number; tall: OrthogonalRouteObstacle[]; soft: boolean } | { reason: string } {
  if (!indoors.length) return { reason: 'no indoor unit to reach' };
  const ports = [system.outdoor.port, ...indoors.map(unit => unit.port)];
  const mainRadius = { gas: (Math.max(...ports.map(port => port.gasOuterDiameterMm ?? 15.875)) + 50.8) / 2,
    liquid: (Math.max(...ports.map(port => port.liquidOuterDiameterMm ?? 9.525)) + 50.8) / 2 };
  const radius = Math.max(mainRadius.gas, mainRadius.liquid);
  const clear = Math.max(0, settings.defaultPipeGapMm);
  const ceiling = getActiveRoutingBuilding()?.voidBottomMm ?? buildingCeiling(baseline).ceilingMm;
  const level = Math.ceil((ceiling + radius + clear) / 5) * 5;
  if (level + radius > settings.ceilingLimitMm - DRAIN_PASS_OVER_MM + 1e-6) return { reason: 'the void leaves no room over a low pair for the drains' };
  if (system.outdoor.port.gasElevationMm > level + 0.5 && indoors.some(unit => unit.port.gasElevationMm > level + 0.5)) {
    return { reason: 'a low gas main would leave a pocket between the outdoor unit\'s connection and the units\'' };
  }
  const short = indoors.flatMap(unit => (['gas', 'liquid'] as const).flatMap((line) => {
    const port = line === 'gas' ? unit.port.gasElevationMm : unit.port.liquidElevationMm;
    const need = oneLevelLift(unit, line, mainRadius, settings);
    return port - level >= need - 1e-6 ? [] : [`${unit.element.label || unit.element.id}'s ${line} connection would stand ${Math.round(port - level)} mm over the pair, less than the ${Math.round(need)} mm its branch needs to rise over the mains`];
  }));
  if (short.length) return { reason: `at ${Math.round(level)} mm, ${short.slice(0, 2).join('; ')}${short.length > 2 ? `; ${short.length - 2} more` : ''}` };
  // (A rise only soft copper makes, too short for two full bends: the network is grown with its branches soft.)
  const hardSettings = { ...settings, softCopperBranches: false };
  const soft = indoors.some(unit => (['gas', 'liquid'] as const).some((line) => {
    const port = line === 'gas' ? unit.port.gasElevationMm : unit.port.liquidElevationMm;
    return port - level < oneLevelLift(unit, line, mainRadius, hardSettings) - 1e-6;
  }));
  const low = level - radius - clear;
  const high = level + radius + clear;
  const tall = solidBoxesInScene(baseline, getActiveDuctSettings())
    .filter(solid => solid.bounds.maxZ > low + 1e-6 && solid.bounds.minZ < high - 1e-6)
    .filter(solid => solid.mark !== 'equipment casing')
    .map(solid => ({ minX: solid.bounds.minX, minY: solid.bounds.minY, maxX: solid.bounds.maxX, maxY: solid.bounds.maxY }));
  return { level, tall, soft };
}
/**
 * Where a side-by-side pair runs: in the void, over what it can clear, under the soffit. Low enough for no more
 * vertical pipe than that takes, at least two full bends above every unit's stub. A body too tall to pass over is
 * gone round: its plan box comes back with the level.
 */
function sideBySideCorridor(baseline: HvacElement[], system: System, indoors: readonly Unit[], settings: PipeRoutingSettings):
  { level: number; tall: OrthogonalRouteObstacle[] } {
  const ports = [system.outdoor.port, ...indoors.map(unit => unit.port)];
  const gasPipe = Math.max(...ports.map(port => port.gasOuterDiameterMm ?? 15.875));
  const radius = (gasPipe + 50.8) / 2;
  const gap = Math.max(0, settings.defaultPipeGapMm);
  const highest = settings.ceilingLimitMm - radius - gap;
  const solids = solidBoxesInScene(baseline, getActiveDuctSettings());
  const over = solids.map(solid => solid.bounds.maxZ + radius + gap).filter(level => level <= highest + 1e-6);
  const rise = 2 * riserBendExtentMm(radius, settings, gasPipe);
  // A liquid riser rising only to the dipped level (at a kit) still takes its two bends.
  const liquidRadius = (Math.max(...ports.map(port => port.liquidOuterDiameterMm ?? 9.525)) + 50.8) / 2;
  const { dipMm, bendMm } = pairDipMm(radius, liquidRadius, settings);
  // (With a building, above its ceiling system and the clear space kept over it.)
  const ceiling = getActiveRoutingBuilding()?.voidBottomMm ?? buildingCeiling(baseline).ceilingMm;
  const wanted = Math.max(ceiling + radius + gap, ...over,
    ...indoors.map(unit => unit.port.gasElevationMm + rise), ...indoors.map(unit => unit.port.liquidElevationMm + 2 * bendMm + dipMm));
  const level = Math.min(highest, Math.ceil(wanted / 5) * 5);
  const tall = solids.filter(solid => solid.bounds.maxZ + radius + gap > level + 1e-6 && solid.bounds.minZ - radius - gap < level - 1e-6)
    .filter(solid => solid.mark !== 'equipment casing')
    .map(solid => ({ minX: solid.bounds.minX, minY: solid.bounds.minY, maxX: solid.bounds.maxX, maxY: solid.bounds.maxY }));
  return { level, tall };
}
interface BranchStation {
  point: Point2D;
  target: ReturnType<typeof getRefrigerantPipeBundleSegmentTargets>[number];
  primary?: boolean;
}
function branchStations(scene: HvacElement[], generatedIds: Set<string>, port: RefrigerantPipeBundleConnection, settings: PipeRoutingSettings): BranchStation[] {
  const spans = getRefrigerantPipeBundleSegmentTargets(scene, { minSegmentLengthMm: 2 * settings.defaultBranchKitClearanceMm + 500 }).filter(span =>
    generatedIds.has(span.gasSourceElementId ?? '') && generatedIds.has(span.liquidSourceElementId ?? ''));
  const localAlong = (point: Point2D) => (point.x - port.point.x) * port.direction.x + (point.y - port.point.y) * port.direction.y;
  const localAcross = (point: Point2D) => -(point.x - port.point.x) * port.direction.y + (point.y - port.point.y) * port.direction.x;
  const groups = spans.map(span => {
    const a = span.segmentStart; const b = span.segmentEnd; const dx = b.x - a.x; const dy = b.y - a.y;
    const t = Math.max(0.15, Math.min(0.85, ((port.point.x - a.x) * dx + (port.point.y - a.y) * dy) / Math.max(1, dx * dx + dy * dy)));
    return [t, 0.5, 0.25, 0.75].map((fraction, index) => ({ target: span, primary: index === 0,
      point: { x: a.x + dx * fraction, y: a.y + dy * fraction } }));
  }).sort((a, b) => distance(a[0]!.point, port.point) - distance(b[0]!.point, port.point)
    || localAlong(a[0]!.point) - localAlong(b[0]!.point) || localAcross(a[0]!.point) - localAcross(b[0]!.point)).slice(0, 6);
  // Give each nearby straight a first chance before spending the budget on
  // several percentages of one host. Socket-derived stations are added below.
  return [0, 1, 2, 3].flatMap(index => groups.map(group => group[index]!)).slice(0, 16);
}
function attachUnit(candidate: Candidate, baselineIds: Set<string>, system: System, unit: Unit, allUnits: Unit[], options: AutoRouteNetworkOptions,
  stats: SearchStats, exactStations?: BranchStation[]): Candidate | null {
  const generatedIds = new Set(candidate.scene.filter(element => !baselineIds.has(element.id)).map(element => element.id));
  const originalScene = candidate.scene.filter(element => baselineIds.has(element.id));
  const insertionFits = (insertion: ReturnType<typeof buildBranchKitInsertion>): insertion is NonNullable<typeof insertion> => {
    if (!insertion || insertion.updates?.some(element => baselineIds.has(element.id))
      || insertion.removeElementIds.some(id => baselineIds.has(id))) return false;
    if (crossesEquipment([...(insertion.updates ?? []), ...insertion.elementsToAdd], allUnits)) { noteUnitRejection(stats, unit.element.id, 'equipment'); return false; }
    // A delta check can retain pre-existing contact on a split host. Every new
    // automatic tree must also pass against the original, untouched scene.
    const next = applyInsertion(candidate.scene, insertion);
    if (!hasNewNetworkPipeClash(originalScene, next.filter(element => !baselineIds.has(element.id)))) return true;
    noteUnitRejection(stats, unit.element.id, 'clash');
    return false;
  };
  const fits: Candidate[] = [];
  const stations = exactStations ?? branchStations(candidate.scene, generatedIds, unit.port, options.settings);
  const primary = stations.filter(station => station.primary);
  const fallback = stations.filter(station => !station.primary);
  const directGroups: BranchStation[][] = [];
  const visited = new Set<string>();
  const expanded = new Set<string>();
  // Reserve a first probe per straight, then interleave the socket-derived
  // positions so one host cannot consume the budget before another is tried.
  // Two buildable but folded approaches are not a stopping rule.
  const nextStation = (): BranchStation | undefined => {
    if (primary.length) return primary.shift();
    while (directGroups.length) {
      const group = directGroups.shift()!;
      const next = group.shift();
      if (group.length) directGroups.push(group);
      if (next) return next;
    }
    return fallback.shift();
  };
  for (let attempt = 0; attempt < (exactStations ? exactStations.length : 24);) {
    const station = nextStation();
    if (!station) break;
    const hostKey = `${station.target.gasSourceElementId}:${station.target.liquidSourceElementId}`;
    const pointKey = `${hostKey}:${station.point.x.toFixed(2)}:${station.point.y.toFixed(2)}`;
    if (visited.has(pointKey)) continue;
    visited.add(pointKey);
    attempt += 1;
    const proposal = proposeBranchKit(candidate.scene, unit.port, station.point, { settings: options.settings,
      bendRadiusFactor: options.settings.bendRadiusFactor,
      ...(options.connectionLevelMm !== undefined ? { connectionLevelsMm: { gas: options.connectionLevelMm, liquid: options.connectionLevelMm } } : {}),
      proposalRadiusMm: 100, maxRecoveryStations: exactStations ? 0 : 1,
      excludeSourceIds: candidate.scene.filter(element => baselineIds.has(element.id)
        || element.id !== station.target.gasSourceElementId && element.id !== station.target.liquidSourceElementId).map(element => element.id) });
    if (!proposal) { noteUnitRejection(stats, unit.element.id, 'other'); continue; }
    if (exactStations && distance(proposal.teePoint, station.point) > 1) continue;
    // Invalid previews may use a display-only footprint without the requested
    // radius policy. Derive candidates using the same policy as reconstruction,
    // and reconsider the span if its actual outlet orientation changes.
    const approach = getBranchKitApproachRouteOptions({ ...proposal, bendRadiusFactor: options.settings.bendRadiusFactor }, unit.port);
    const spanKey = `${hostKey}:${JSON.stringify([proposal.target.segmentStart, proposal.target.segmentEnd,
      approach.endDirection, approach.bendRadiusMm,
      (approach.end.x - proposal.teePoint.x).toFixed(3), (approach.end.y - proposal.teePoint.y).toFixed(3)])}`;
    if (!exactStations && !expanded.has(spanKey)) {
      expanded.add(spanKey);
      const directStations = directBranchApproachStations({ route: approach,
        station: proposal.teePoint, segmentStart: proposal.target.segmentStart, segmentEnd: proposal.target.segmentEnd });
      if (directStations.length) directGroups.push(directStations.map(point => ({ point, target: station.target })));
    }
    if (proposal.validity === 'invalid') { noteUnitRejection(stats, unit.element.id, rejectionOf(proposal.violations)); continue; }
    const radius = Math.max(proposal.target.gasOuterDiameterMm, proposal.target.liquidOuterDiameterMm) * options.settings.bendRadiusFactor
      + Math.hypot(proposal.gasGhost.branchOutletPoint.x - proposal.liquidGhost.branchOutletPoint.x,
        proposal.gasGhost.branchOutletPoint.y - proposal.liquidGhost.branchOutletPoint.y) / 2;
    const end = { x: (proposal.gasGhost.branchOutletPoint.x + proposal.liquidGhost.branchOutletPoint.x) / 2,
      y: (proposal.gasGhost.branchOutletPoint.y + proposal.liquidGhost.branchOutletPoint.y) / 2 };
    let insertion = stampInsertionSettings(buildBranchKitInsertion(proposal, unit.port, candidate.scene), options.settings);
    if (!insertionFits(insertion) || options.obstacles?.length) {
      insertion = null;
      const acceptedInsertions = new Map<string, NonNullable<ReturnType<typeof buildBranchKitInsertion>>>();
      const routed = findAutoEquipmentRoute({ start: unit.port.point, end, startDirection: unit.port.direction,
        endDirection: proposal.gasGhost.branchOutletDirection,
        startStraightMm: Math.max(options.settings.minimumPortStubMm + radius * 2, approach.startStraightMm),
        endStraightMm: options.settings.defaultBranchKitClearanceMm, bendRadiusMm: radius,
        clearanceMm: options.settings.defaultUnitClearanceMm, bendPenaltyMm: options.objective === 'fewest-fittings' ? 5000 : 1000,
        maxCandidateChecks: 16,
        acceptRoute: points => {
          const trial = stampInsertionSettings(buildBranchKitInsertion({ ...proposal, connectionRoute: points.map(point => ({ ...point })) }, unit.port, candidate.scene), options.settings);
          if (!insertionFits(trial)) return false;
          acceptedInsertions.set(JSON.stringify(points), trial);
          return true;
        } }, options.obstacles ?? [], equipmentObstacles(allUnits, [unit.element.id]));
      if (!routed) { noteUnitRejection(stats, unit.element.id, 'no-route'); continue; }
      insertion = acceptedInsertions.get(JSON.stringify(routed.points)) ?? null;
    }
    if (!insertion) continue;
    const nextScene = applyInsertion(candidate.scene, insertion);
    const connected = [...candidate.connected, unit.element.id];
    const rated = evaluation(nextScene, system, connected, options);
    stats.evaluatedCandidates += 1;
    if (!rated.feasible) { recordRejections(stats, rated.hardIssues); continue; }
    fits.push({ scene: nextScene, connected, evaluation: rated,
      attachment: { parent: candidate, unit, proposal, station, kitElementIds: insertion.kitElementIds } });
  }
  // The best, as one after another (the first of equals); side by side, the best that is clear as built.
  while (fits.length) {
    let pick = 0;
    for (let index = 1; index < fits.length; index += 1) if (better(fits[index]!, fits[pick]!)) pick = index;
    const [chosen] = fits.splice(pick, 1);
    if (clearAsBuilt(chosen!.scene, baselineIds, originalScene, allUnits, options)) return chosen!;
    noteUnitRejection(stats, unit.element.id, 'clash');
  }
  return null;
}

function hasFoldedUnitApproach(scene: HvacElement[], unitId: string): boolean {
  return scene.some(element => {
    if (element.type !== 'refrigerant-pipe'
      || !['startConnection', 'endConnection'].some(key => record(element.properties[key]).sourceElementId === unitId)) return false;
    const guide = element.properties.authoredCenterlineRoute as Point2D[] | undefined;
    if (!Array.isArray(guide)) return false;
    let previous: Point2D | undefined;
    let bends = 0;
    for (let index = 1; index < guide.length; index += 1) {
      const a = guide[index - 1]!; const b = guide[index]!;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (length < 0.5) continue;
      const direction = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
      if (previous && previous.x * direction.x + previous.y * direction.y < 1 - 1e-6) bends += 1;
      previous = direction;
    }
    return bends > 2;
  });
}

/** Find the rebuilt half of the SAME straight at a reserved station. A crossing
 * or a nearby parallel network is never used as a substitute host. */
function rebuiltBranchStations(scene: HvacElement[], baselineIds: Set<string>, point: Point2D,
  original: BranchStation['target'], kitElementIds?: string[]): BranchStation[] {
  const dx = original.segmentEnd.x - original.segmentStart.x;
  const dy = original.segmentEnd.y - original.segmentStart.y;
  const length = Math.hypot(dx, dy);
  if (length < 1) return [];
  const axis = { x: dx / length, y: dy / length };
  const across = (p: Point2D) => Math.abs((p.x - original.segmentStart.x) * axis.y - (p.y - original.segmentStart.y) * axis.x);
  const throughHostIds = kitElementIds && new Set(scene.filter(element => ['startConnection', 'endConnection'].some(key => {
    const connection = record(element.properties[key]);
    return kitElementIds.includes(String(connection.sourceElementId))
      && (connection.terminalRole === 'inlet' || connection.terminalRole === 'run-outlet');
  })).map(element => element.id));
  return getRefrigerantPipeBundleSegmentTargets(scene, { minSegmentLengthMm: 1 }).filter(span => {
    if (baselineIds.has(span.gasSourceElementId ?? '') || baselineIds.has(span.liquidSourceElementId ?? '')
      || throughHostIds && (!throughHostIds.has(span.gasSourceElementId ?? '') || !throughHostIds.has(span.liquidSourceElementId ?? ''))
      || across(span.segmentStart) > 0.5 || across(span.segmentEnd) > 0.5) return false;
    const a = (span.segmentStart.x - point.x) * axis.x + (span.segmentStart.y - point.y) * axis.y;
    const b = (span.segmentEnd.x - point.x) * axis.x + (span.segmentEnd.y - point.y) * axis.y;
    return Math.min(a, b) <= 0.5 && Math.max(a, b) >= -0.5;
  }).sort((a, b) => Number(b.gasSourceElementId === original.gasSourceElementId)
    - Number(a.gasSourceElementId === original.gasSourceElementId)).map(target => ({ point, target }));
}

/** A locally cheapest fitting must not permanently consume the next fitting's
 * direct approach. Reopen at most two adjacent insertions only when the greedy
 * result folds or fails; every trial still passes full geometry/tree/cost checks. */
function attachUnitWithCoordination(candidate: Candidate, baselineIds: Set<string>, system: System, unit: Unit,
  allUnits: Unit[], options: AutoRouteNetworkOptions, stats: SearchStats): Candidate | null {
  let best = attachUnit(candidate, baselineIds, system, unit, allUnits, options, stats);
  if (best && !hasFoldedUnitApproach(best.scene, unit.element.id)) return best;
  const generatedIds = new Set(candidate.scene.filter(element => !baselineIds.has(element.id)).map(element => element.id));
  // A failed insertion may have NO eligible host: include short spans here,
  // because moving their upstream fitting is precisely what can make room.
  const crowdedHosts = best?.attachment ? [best.attachment.station]
    : getRefrigerantPipeBundleSegmentTargets(candidate.scene, { minSegmentLengthMm: 1 })
      .filter(span => generatedIds.has(span.gasSourceElementId ?? '') && generatedIds.has(span.liquidSourceElementId ?? ''))
      .map(target => {
        const a = target.segmentStart; const b = target.segmentEnd;
        const dx = b.x - a.x; const dy = b.y - a.y;
        const t = Math.max(0, Math.min(1, ((unit.port.point.x - a.x) * dx + (unit.port.point.y - a.y) * dy) / Math.max(1, dx * dx + dy * dy)));
        return { target, point: { x: a.x + dx * t, y: a.y + dy * t } };
      }).sort((a, b) => distance(a.point, unit.port.point) - distance(b.point, unit.port.point)).slice(0, 6);
  const hostIds = new Set(crowdedHosts.flatMap(({ target }) => [target.gasSourceElementId, target.liquidSourceElementId]));
  const neighborIds = new Set(candidate.scene.filter(element => hostIds.has(element.id)).flatMap(element =>
    ['startConnection', 'endConnection'].map(key => String(record(element.properties[key]).sourceElementId ?? ''))));
  let checkpoint = candidate;
  const later: NonNullable<Candidate['attachment']>[] = [];
  const groups: { attachment: NonNullable<Candidate['attachment']>; later: NonNullable<Candidate['attachment']>[];
    positions: ReturnType<typeof coordinatedBranchApproachStations> }[] = [];
  // Find physical neighbors through socket identities, irrespective of the
  // order in which units elsewhere in the building happened to be connected.
  while (checkpoint.attachment && groups.length < 2) {
    const attachment = checkpoint.attachment;
    const { parent, unit: previousUnit, proposal: previous, station } = attachment;
    if (!attachment.kitElementIds.some(id => neighborIds.has(id))) {
      later.unshift(attachment); checkpoint = parent; continue;
    }
    const next = proposeBranchKit(parent.scene, unit.port, previous.teePoint, { settings: options.settings,
      bendRadiusFactor: options.settings.bendRadiusFactor, proposalRadiusMm: 100, maxRecoveryStations: 0,
      excludeSourceIds: parent.scene.filter(element => baselineIds.has(element.id)
        || element.id !== station.target.gasSourceElementId && element.id !== station.target.liquidSourceElementId).map(element => element.id) });
    const positions = next ? coordinatedBranchApproachStations({ previous, previousPort: previousUnit.port,
      next, nextPort: unit.port, settings: options.settings }) : [];
    if (positions.length) groups.push({ attachment, later: [...later], positions });
    later.unshift(attachment);
    checkpoint = parent;
  }
  // Interleave the neighbors' analytical positions so one cannot spend the
  // entire replay budget before the other gets its first trial.
  for (let attempt = 0; attempt < 4 && groups.length; attempt += 1) {
    const group = groups.shift()!;
    const position = group.positions.shift()!;
    if (group.positions.length) groups.push(group);
    const { parent, unit: previousUnit, station } = group.attachment;
    const moved = attachUnit(parent, baselineIds, system, previousUnit, allUnits, options, stats,
      [{ ...station, point: position.previousStation }]);
    if (!moved) continue;
    const hosts = rebuiltBranchStations(moved.scene, baselineIds, position.nextStation, station.target, moved.attachment!.kitElementIds);
    if (!hosts.length) continue;
    let trial = attachUnit(moved, baselineIds, system, unit, allUnits, options, stats, hosts);
    for (const saved of group.later) {
      if (!trial) break;
      const savedHosts = rebuiltBranchStations(trial.scene, baselineIds, saved.proposal.teePoint, saved.station.target);
      const replayed = savedHosts.length ? attachUnit(trial, baselineIds, system, saved.unit, allUnits, options, stats, savedHosts) : null;
      trial = replayed ?? attachUnit(trial, baselineIds, system, saved.unit, allUnits, options, stats);
    }
    if (trial && candidate.connected.every(id => trial!.connected.includes(id)) && better(trial, best)) best = trial;
  }
  // On two levels low in the void, a unit the network's levels cannot reach (boxed in by its ducts or what stands round
  // it): its branch rises off its kit to a level of its own over them, the level one level high in the void runs at,
  // and into its connection from there. The mains stay low.
  // (Tried at the few stations nearest the unit, the first on each straight: it is a last resort, not a second search.)
  if (!best && options.branchOwnLevelMm !== undefined && options.connectionLevelMm === undefined) {
    best = attachUnit(candidate, baselineIds, system, unit, allUnits, { ...options, connectionLevelMm: options.branchOwnLevelMm }, stats);
  }
  return best;
}
function finalizeGenerated(generated: readonly HvacElement[], system: System, connected: string[],
  options: AutoRouteNetworkOptions, score: number): HvacElement[] {
  const networkId = `auto-network-${system.outdoor.element.id}`;
  const replacements = new Map(generated.map((element, index) => [element.id, `${networkId}-${index + 1}`]));
  // Terminal/node/bundle strings contain component IDs. Replace their exact substrings, longest first.
  const entries = [...replacements].sort(([left], [right]) => right.length - left.length);
  const rewrite = (value: unknown): unknown => {
    if (typeof value === 'string') { let result = value; for (const [from, to] of entries) result = result.split(from).join(to); return result; }
    if (Array.isArray(value)) return value.map(rewrite);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, rewrite(entry)]));
    return value;
  };
  // Non-element grouping IDs are randomized by the insertion builder too.
  const groupIds = new Map<string, string>();
  for (const element of generated) for (const key of ['bundleId', 'teeId', 'branchKitPairId']) {
    const id = element.properties[key];
    if (typeof id === 'string' && !groupIds.has(id)) groupIds.set(id, `${networkId}-group-${groupIds.size + 1}`);
  }
  entries.push(...[...groupIds].sort(([a], [b]) => b.length - a.length));
  return generated.map(element => {
    const next = rewrite(element) as HvacElement;
    delete next.properties.autoRouteNetwork;
    // Transient planner signatures are replaced by persisted geometry and need not retain random UUIDs.
    const level = record(next.properties.networkLevelPlan);
    delete level.deferRiserTurnOptimization;
    if (Object.keys(level).length) next.properties.networkLevelPlan = { ...level, id: networkId };
    next.properties.autoRouteNetwork = { version: 1, networkId, outdoorUnitId: system.outdoor.element.id,
      indoorUnitIds: [...connected].sort(), signature: autoRouteElementSignature(next), objective: options.objective,
      profileId: options.profile?.id ?? PROJECT_FALLBACK_RULE_PROFILE.id, rates: options.rates ? { ...options.rates } : undefined,
      rebuildExisting: options.rebuildExisting === true, score,
      // (The soft-copper settings it was laid with: laid again when they change, laidAlike.)
      copper: { soft: options.settings.softCopperBranches === true, maxMm: options.settings.softCopperMaxDiameterMm } };
    return next;
  });
}

/** One start of the network search: everything it reads, so a worker runs it as it would run here. */
export interface GrowNetworkTask {
  /** What the network grows on and may not change. */
  baseline: HvacElement[];
  system: System;
  allUnits: Unit[];
  /** The units to connect, farthest from the outdoor unit first. */
  ordered: Unit[];
  seedId: string;
  seedIndex: number;
  nearestFirst: boolean;
  options: Omit<AutoRouteNetworkOptions, 'onProgress'>;
  /** The duct settings the clash check plans duct bodies with (the run's). */
  ductSettings: DuctDesignSettings;
  /** The run's building: its keep-outs are solid bodies, its void's floor the corridor's start (buildingRoutingState.ts). */
  building?: RoutingBuilding | null;
  /**
   * The main's levels: side by side (on one level, or `sideBySide` on two levels, their own gap apart), or under the ducts
   * (corridorUnder, see planNetwork); otherwise chosen from the units'.
   */
  corridor?: { gas: number; liquid: number; sideBySide?: boolean; soft?: boolean; lifts?: boolean };
}

/** What a start grew (null: nothing feasible): the elements it added in scene order, and what its search rejected. */
export interface GrownNetwork {
  network: { generated: HvacElement[]; connected: string[]; evaluation: Evaluation } | null;
  stats: SearchStats;
}

/**
 * The network grown from one start: the seed's own run from the outdoor unit,
 * then every other unit inserted. A pure function of the task (the routing and
 * duct settings are set here and put back), whether a worker runs it or not.
 */
export function growNetwork(task: GrowNetworkTask): GrownNetwork {
  const { baseline, system, allUnits, ordered } = task;
  const options = task.corridor && Math.abs(task.corridor.gas - task.corridor.liquid) <= 0.5
    ? { ...task.options, sideBySideLevelMm: task.corridor.gas } : task.options;
  const previousRouting = getActivePipeRoutingSettings();
  const previousDucts = getActiveDuctSettings();
  setActivePipeRoutingSettings(options.settings);
  setActiveDuctSettings(task.ductSettings);
  const previousBuilding = setActiveRoutingBuilding(task.building ?? null);
  const stats: SearchStats = { evaluatedCandidates: 0, rejectedReasons: [], unitRejections: new Map() };
  const baselineIds = new Set(baseline.map(element => element.id));
  const grow = (): Candidate | null => {
    const seed = ordered.find(unit => unit.element.id === task.seedId)!;
    const seeded = seedNetwork(baseline, system, seed, allUnits, options, task.seedIndex, stats, task.corridor);
    if (!seeded) return null;
    const seedEvaluation = evaluation(seeded, system, [seed.element.id], options);
    stats.evaluatedCandidates += 1;
    if (!seedEvaluation.feasible) { recordRejections(stats, seedEvaluation.hardIssues); return null; }
    let candidate: Candidate = { scene: seeded, connected: [seed.element.id], evaluation: seedEvaluation };
    // Farthest-first and nearest-first insertion orders explore different shared-trunk trees.
    // A unit that cannot use the current tree may become feasible after a later
    // insertion creates or splits a nearby straight. Defer it, then retry only
    // after the topology has grown. This reaches a fixed point without looping
    // on an unchanged network or weakening any fitting/clearance rule.
    let pending = ordered.filter(unit => unit.element.id !== seed.element.id);
    if (task.nearestFirst) pending.reverse();
    /** Units tried so far, the deferred ones again included (only the progress bar reads it). */
    let attempts = 0;
    while (pending.length) {
      const deferred: Unit[] = [];
      let topologyGrew = false;
      for (const unit of pending) {
        reportTaskProgress({ completed: candidate.connected.length, total: ordered.length, attempts });
        attempts += 1;
        const attached = attachUnitWithCoordination(candidate, baselineIds, system, unit, allUnits, options, stats);
        if (attached) { candidate = attached; topologyGrew = true; }
        else deferred.push(unit);
      }
      if (!topologyGrew) break;
      pending = deferred;
    }
    reportTaskProgress({ completed: candidate.connected.length, total: ordered.length, attempts, phase: 'refine' });
    const refined = refineCandidateRisers(candidate, baselineIds, system, allUnits, options, stats);
    if (!task.corridor || Math.abs(task.corridor.gas - task.corridor.liquid) > 0.5) return refined;
    // Side by side: now the tree stands, the liquid dips under the gas where they meet, and all of it is judged as built.
    const settled = settleSideBySide(refined.scene.filter(element => !baselineIds.has(element.id)), options.settings, task.corridor.gas);
    if (crossesEquipment(settled, allUnits) || hasNewNetworkPipeClash(baseline, settled)) {
      stats.rejectedReasons.push('The side-by-side pair could not dip clear of itself and what is round it.');
      return null;
    }
    const scene = [...baseline, ...settled];
    const rated = evaluation(scene, system, refined.connected, options);
    stats.evaluatedCandidates += 1;
    if (!rated.feasible) { recordRejections(stats, rated.hardIssues); return null; }
    return { ...refined, scene, evaluation: rated };
  };
  let connectedAtEnd = 0;
  try {
    const grown = grow();
    connectedAtEnd = grown?.connected.length ?? 0;
    return { stats, network: grown && { generated: grown.scene.filter(element => !baselineIds.has(element.id)), connected: grown.connected, evaluation: grown.evaluation } };
  } finally {
    setActivePipeRoutingSettings(previousRouting);
    setActiveDuctSettings(previousDucts);
    setActiveRoutingBuilding(previousBuilding);
    // (The progress bar: this start is over, whether it grew a network or not.)
    reportTaskProgress({ completed: connectedAtEnd, total: ordered.length, phase: 'done' });
  }
}

/** A start's search statistics added to the run's, as if it had run after those before it. */
function mergeSearchStats(into: SearchStats, from: SearchStats): void {
  into.evaluatedCandidates += from.evaluatedCandidates;
  recordRejections(into, from.rejectedReasons);
  for (const [unitId, counts] of from.unitRejections) {
    const total = into.unitRejections.get(unitId) ?? new Map<UnitRejection, number>();
    for (const [why, count] of counts) total.set(why, (total.get(why) ?? 0) + count);
    into.unitRejections.set(unitId, total);
  }
}

/**
 * Bounded multi-start insertion search. Every accepted state is a complete
 * rooted service tree. Runs in a routing session (routingSession.ts): the
 * Auto route run's, or its own when called alone.
 */
export async function planAutoRouteNetwork(inputScene: HvacElement[], inputOptions: AutoRouteNetworkOptions): Promise<AutoRouteNetworkResult> {
  return inRoutingSession(() => planNetwork(inputScene, inputOptions));
}

async function planNetwork(inputScene: HvacElement[], inputOptions: AutoRouteNetworkOptions): Promise<AutoRouteNetworkResult> {
  const options = { ...inputOptions, settings: effectiveAutoRouteSettings(inputOptions.profile, inputOptions.settings, inputScene) };
  const previousSettings = getActivePipeRoutingSettings();
  setActivePipeRoutingSettings(options.settings);
  try {
  const issues: string[] = [];
  const { systems, requested } = resolveSystems(inputScene, options.selectedIds, issues);
  const result: AutoRouteNetworkResult = { elementsToAdd: [], removeElementIds: [], updates: [], complete: false,
    connectedIndoorIds: [], unconnectedIndoorIds: requested, issues, metrics: null, evaluations: [], evaluatedCandidates: 0 };
  const searchStats: SearchStats = { evaluatedCandidates: 0, rejectedReasons: [], unitRejections: new Map() };
  let workingScene = inputScene;
    const allUnits = inputScene.filter(isAutoRouteEquipment).flatMap(element => {
      const port = getRefrigerantPipeBundleSnapTargets([element])[0];
      return port && [port.point.x, port.point.y, port.gasElevationMm, port.liquidElevationMm].every(Number.isFinite) ? [{ element, port }] : [];
    });
    for (const [systemIndex, system] of systems.entries()) {
      // The progress bar's piece for this outdoor unit's network (autoRouteWork.ts); its rounds of starts are its pieces.
      const systemPiece = declareWork(`s${systemIndex}`, 'ref-system', { units: system.indoors.length, systems: systems.length, index: systemIndex });
      beginWork(systemPiece);
      try {
      if (needsBranchSelector(system.outdoor.element)) {
        issues.push(`${system.outdoor.element.label || system.outdoor.element.id}: this heat-recovery or three-pipe system needs its manufacturer branch-selector arrangement; the two-pipe planner did not modify it.`);
        continue;
      }
      const existingCircuit = replaceableExistingCircuit(workingScene, system, options);
      const removable = [...new Set([...replaceableNetworkIds(workingScene, system), ...existingCircuit.ids])];
      const removableSet = new Set(removable);
      const baseline = workingScene.filter(element => !removableSet.has(element.id));
      const occupied = occupiedUnitIds(baseline);
      if (occupied.has(system.outdoor.element.id)) {
        const preservedIndoorCount = reportPreservedNetwork(baseline, system, options, result);
        const retained = protectedPipeNetworkElementIds(baseline);
        if (baseline.some(element => retained.has(element.id) && ownership(element)?.outdoorUnitId === system.outdoor.element.id)) {
          issues.push(`${system.outdoor.element.label || system.outdoor.element.id}: manual edits or route locks protect its generated network. Allow auto rerouting in the pipe editor to reconsider retained edits; locked routes remain protected.`);
        }
        issues.push(preservedIndoorCount === system.indoors.length
          ? `${system.outdoor.element.label || system.outdoor.element.id}: its existing connected network was preserved.`
          : `${system.outdoor.element.label || system.outdoor.element.id}: its existing or edited network was preserved. New connections need an extension of that network or a free outdoor connection.`);
        continue;
      }
      const available = system.indoors.filter(unit => !occupied.has(unit.element.id));
      for (const unit of system.indoors.filter(unit => occupied.has(unit.element.id))) issues.push(`${unit.element.label || unit.element.id}: existing pipe connections were preserved.`);
      if (!available.length) continue;
      const ordered = [...available].sort((a, b) => distance(b.port.point, system.outdoor.port.point) - distance(a.port.point, system.outdoor.port.point) || a.element.id.localeCompare(b.element.id));
      const seeds = [...new Map([ordered[0]!, ordered[1] ?? ordered[0]!, ordered.at(-1)!].map(unit => [unit.element.id, unit])).values()];
      // (Grown in hard copper; its branches made soft once it is grown, below: softenBranches.)
      const { onProgress, ...grownOptions } = options;
      const startOptions = { ...grownOptions, settings: { ...options.settings, softCopperBranches: false } };
      const startTask = (seed: Unit, seedIndex: number, nearestFirst: boolean, corridor?: GrowNetworkTask['corridor'], taskOptions = startOptions): ParallelTask<'grow-network'> => ({ kind: 'grow-network',
        input: { baseline, system, allUnits, ordered, seedId: seed.element.id, seedIndex, nearestFirst, options: taskOptions, ductSettings: getActiveDuctSettings(), building: getActiveRoutingBuilding(), ...(corridor ? { corridor } : {}) } });
      // First the pair as asked: on two levels low in the void, going round what stands in its band; or on one level
      // high in the void, going round what is too tall to pass over. (Stacked: the levels searched from the units'.)
      const asked = options.settings.pairArrangement;
      // (One level low asked: where it cannot reach every unit, the other low arrangement, two levels, is tried next.)
      const oneLowSearch = asked === 'one-level-low' ? oneLevelLowCorridor(baseline, system, ordered, options.settings) : null;
      const oneLow = oneLowSearch && !('reason' in oneLowSearch) ? oneLowSearch : null;
      const lowSearch = asked === 'two-levels' || (asked === 'one-level-low' && !oneLow) ? twoLevelCorridor(baseline, system, ordered, options.settings) : null;
      const low = lowSearch && !('reason' in lowSearch) ? lowSearch : null;
      // (Levels only soft branches reach: grown with its branches soft, as the Route defaults have them. A unit the low
      // levels cannot reach has its branch on the level one level high would run at, off its kit: branchOwnLevelMm.)
      const highLevel = low ? sideBySideCorridor(baseline, system, ordered, options.settings) : null;
      const lowOptions = { ...(low?.soft ? { ...grownOptions, settings: options.settings } : startOptions),
        ...(highLevel ? { branchOwnLevelMm: highLevel.level } : {}) };
      // (No low pair in this void: on one level high in it, as when that is asked for.)
      const level = asked === 'one-level-high' || ((asked === 'two-levels' || asked === 'one-level-low') && !oneLow && !low)
        ? sideBySideCorridor(baseline, system, ordered, options.settings) : null;
      const flat = oneLow ? { gas: oneLow.level, liquid: oneLow.level, tall: oneLow.tall }
        : low ? { gas: low.gas, liquid: low.liquid, tall: low.tall }
        : level ? { gas: level.level, liquid: level.level, tall: level.tall } : null;
      const withTall = (tall: OrthogonalRouteObstacle[], base = startOptions) => (tall.length ? { ...base, obstacles: [...(base.obstacles ?? []), ...tall] } : base);
      const flatOptions = withTall(flat?.tall ?? [], low ? lowOptions : oneLow?.soft ? { ...grownOptions, settings: options.settings } : startOptions);
      const firstTask = (seed: Unit, seedIndex: number, nearestFirst: boolean) => (flat
        ? startTask(seed, seedIndex, nearestFirst, { gas: flat.gas, liquid: flat.liquid, ...(low ? { sideBySide: true } : {}),
          ...(low?.soft || oneLow?.soft ? { soft: true } : {}), ...(oneLow ? { lifts: true } : {}) }, flatOptions)
        : startTask(seed, seedIndex, nearestFirst));
      const runner = activeTaskRunner();
      // (The start an earlier search of this drawing settled on, when it is one of these: the first round grows from it alone.)
      const preferred = options.preferredStarts?.[system.outdoor.element.id];
      const preferredAt = preferred ? seeds.findIndex((seed, seedIndex) => seed.element.id === preferred.seedId && (seedIndex % 2 === 1) === preferred.nearestFirst) : -1;
      const firstSeeds = preferredAt >= 0 ? [preferredAt] : seeds.map((_, seedIndex) => seedIndex);
      // The progress bar's pieces: the first round of starts, and the rounds that run only when a unit is left out.
      const roundFeatures = (starts: number) => ({ units: ordered.length, starts, workers: runner.concurrency, sideBySide: flat ? 1 : 0,
        speculative: runner.speculate ? 1 : 0, existing: baseline.length });
      const spareStarts = Math.min(2, ordered.length - seeds.length);
      const pieces = {
        first: declareWork('first', 'ref-round', roundFeatures(firstSeeds.length)),
        leftOut: spareStarts > 0 ? declareWork('left-out', 'ref-round', roundFeatures(spareStarts), { maybe: true }) : null,
        twoLow: oneLow ? declareWork('two-low', 'ref-round', roundFeatures(seeds.length), { maybe: true }) : null,
        high: low || oneLow ? declareWork('high', 'ref-round', roundFeatures(seeds.length), { maybe: true }) : null,
        stacked: flat ? declareWork('stacked', 'ref-round', roundFeatures(seeds.length), { maybe: true }) : null,
        stackedLeftOut: flat && spareStarts > 0 ? declareWork('stacked-left-out', 'ref-round', roundFeatures(spareStarts), { maybe: true }) : null,
        under: declareWork('under', 'ref-round', roundFeatures(Math.min(2, ordered.length)), { maybe: true }),
        finish: declareWork('finish', 'ref-finish', { units: ordered.length, existing: baseline.length }),
      };
      /** Shows the furthest any running start has got (and tells the progress bar how far each has). */
      const reporter = (count: number, stage: string, piece: string | null) => {
        const reached = new Array<number>(count).fill(0);
        onProgress?.({ completed: result.connectedIndoorIds.length, total: requested.length, stage });
        return (index: number, progress: TaskProgress) => {
          // (A start that is over keeps what it reached: a failed one says nothing of the others.)
          if (progress.phase !== 'done') reached[index] = progress.completed;
          if (piece) taskWork(piece, index, progress.completed, progress.total, progress.phase, progress.attempts);
          onProgress?.({ completed: result.connectedIndoorIds.length + Math.max(...reached), total: requested.length, stage });
        };
      };
      /** Only tells the progress bar (the rounds that showed nothing before). */
      const quietReporter = (piece: string | null, offset = 0) => (piece && workHeard()
        ? (index: number, progress: TaskProgress) => taskWork(piece, offset + index, progress.completed, progress.total, progress.phase, progress.attempts) : undefined);
      beginWork(pieces.first);
      // The starts run at once; the answers are taken in their order, so ties are broken as one after another.
      const started = runner.all(firstSeeds.map((seedIndex) => firstTask(seeds[seedIndex]!, seedIndex, seedIndex % 2 === 1)),
        reporter(firstSeeds.length, `comparing ${firstSeeds.length === 1 ? 'one network' : `${firstSeeds.length} networks`} for ${system.outdoor.element.label || 'the outdoor unit'}`, pieces.first));
      // A spare worker meanwhile starts from the unit most often left out below (the furthest not started from), so
      // that start is already under way. Its answer is used only if the logic below asks for that very start; more
      // of them would only slow the others on the cores they share.
      const likely = runner.speculate ? ordered.find(unit => !seeds.includes(unit)) : undefined;
      const ahead: SpeculativeTask<'grow-network'> | undefined = likely && runner.speculate?.(firstTask(likely, seeds.length, false));
      let best: GrownNetwork['network'] = null;
      let bestStart: AutoRouteStart | null = null;
      const firstGrown = await started;
      for (let at = 0; at < firstGrown.length; at += 1) {
        const grown = firstGrown[at]!;
        mergeSearchStats(searchStats, grown.stats);
        if (grown.network && better(grown.network, best)) {
          best = grown.network;
          const seedIndex = firstSeeds[at]!;
          bestStart = { seedId: seeds[seedIndex]!.element.id, nearestFirst: seedIndex % 2 === 1 };
        }
      }
      const firstRoundBest = best;
      endWork(pieces.first);
      // A unit the bounded starts leave out (ducts or other units shaping the main past it) is often reached when the
      // main is laid out from it: one more start from each such unit, at most two. Nothing more runs when all are in.
      const chosen = best;
      if (workHeard()) factWork('ref-first-left-out', ordered.filter(unit => !chosen?.connected.includes(unit.element.id)).length);
      const leftOut = ordered.filter(unit => !chosen?.connected.includes(unit.element.id) && !seeds.includes(unit)).slice(0, 2);
      if (leftOut[0] !== likely) ahead?.cancel();
      if (pieces.leftOut) {
        if (leftOut.length) beginWork(pieces.leftOut);
        else skipWork(pieces.leftOut);
      }
      const againReport = quietReporter(leftOut.length ? pieces.leftOut : null);
      const again = leftOut.map((seed, index) => (index === 0 && ahead && seed === likely
        ? ahead.want(againReport && ((progress) => againReport(index, progress)))
        : runner.all([firstTask(seed, seeds.length + index, false)], againReport && ((_task, progress) => againReport(index, progress))).then(([grown]) => grown!)));
      if (leftOut.length) onProgress?.({ completed: result.connectedIndoorIds.length, total: requested.length,
        stage: `starting again from ${leftOut.map(seed => seed.element.label || seed.element.id).join(' and ')}` });
      for (const grown of await Promise.all(again)) {
        mergeSearchStats(searchStats, grown.stats);
        if (grown.network && better(grown.network, best)) best = grown.network;
      }
      if (pieces.leftOut && leftOut.length) endWork(pieces.leftOut);
      // On one level low a unit still left out: the pair on two levels low in the void instead (the same starts).
      const oneLowReached = best;
      const twoLow = oneLow && ordered.some(unit => !oneLowReached?.connected.includes(unit.element.id))
        ? twoLevelCorridor(baseline, system, ordered, options.settings) : null;
      if (twoLow && !('reason' in twoLow)) {
        if (pieces.twoLow) beginWork(pieces.twoLow);
        const twoOptions = withTall(twoLow.tall, twoLow.soft ? { ...grownOptions, settings: options.settings } : startOptions);
        for (const grown of await runner.all(seeds.map((seed, seedIndex) => startTask(seed, seeds.length + 16 + seedIndex, seedIndex % 2 === 1,
          { gas: twoLow.gas, liquid: twoLow.liquid, sideBySide: true, ...(twoLow.soft ? { soft: true } : {}) }, twoOptions)),
        reporter(seeds.length, 'the pair on two levels, low in the void', pieces.twoLow))) {
          mergeSearchStats(searchStats, grown.stats);
          if (grown.network && better(grown.network, best)) best = grown.network;
        }
        if (pieces.twoLow) endWork(pieces.twoLow);
      } else if (pieces.twoLow) skipWork(pieces.twoLow);
      // Low in the void a unit still left out (what stands in the pair's band leaves it no way round): the pair on one
      // level high in the void instead, over what stands below (the same starts).
      const lowReached = best;
      if ((low || oneLow) && ordered.some(unit => !lowReached?.connected.includes(unit.element.id))) {
        if (pieces.high) beginWork(pieces.high);
        const corridor = sideBySideCorridor(baseline, system, ordered, options.settings);
        for (const grown of await runner.all(seeds.map((seed, seedIndex) => startTask(seed, seeds.length + 12 + seedIndex, seedIndex % 2 === 1,
          { gas: corridor.level, liquid: corridor.level }, withTall(corridor.tall))), reporter(seeds.length, 'the pair on one level, high in the void', pieces.high))) {
          mergeSearchStats(searchStats, grown.stats);
          if (grown.network && better(grown.network, best)) best = grown.network;
        }
        if (pieces.high) endWork(pieces.high);
      } else if (pieces.high) skipWork(pieces.high);
      // A unit still left out, side by side: the pair stacked instead, at levels chosen from the units' (the same starts:
      // from the furthest units, then one from each unit they leave out).
      const flatReached = best;
      if (flat && ordered.some(unit => !flatReached?.connected.includes(unit.element.id))) {
        if (pieces.stacked) beginWork(pieces.stacked);
        let stackedBest: GrownNetwork['network'] = null;
        for (const grown of await runner.all(seeds.map((seed, seedIndex) => startTask(seed, seeds.length + 4 + seedIndex, seedIndex % 2 === 1)),
          reporter(seeds.length, 'the pair stacked', pieces.stacked))) {
          mergeSearchStats(searchStats, grown.stats);
          if (grown.network && better(grown.network, stackedBest)) stackedBest = grown.network;
        }
        if (pieces.stacked) endWork(pieces.stacked);
        const stackedReached = stackedBest;
        const stackedLeftOut = ordered.filter(unit => !stackedReached?.connected.includes(unit.element.id) && !seeds.includes(unit)).slice(0, 2);
        if (pieces.stackedLeftOut) {
          if (stackedLeftOut.length) beginWork(pieces.stackedLeftOut);
          else skipWork(pieces.stackedLeftOut);
        }
        for (const grown of await runner.all(stackedLeftOut.map((seed, index) => startTask(seed, seeds.length + 8 + index, false)),
          quietReporter(stackedLeftOut.length ? pieces.stackedLeftOut : null))) {
          mergeSearchStats(searchStats, grown.stats);
          if (grown.network && better(grown.network, stackedBest)) stackedBest = grown.network;
        }
        if (pieces.stackedLeftOut && stackedLeftOut.length) endWork(pieces.stackedLeftOut);
        if (stackedBest && better(stackedBest, best)) best = stackedBest;
      } else {
        if (pieces.stacked) skipWork(pieces.stacked);
        if (pieces.stackedLeftOut) skipWork(pieces.stackedLeftOut);
      }
      // The starts above choose the main's height from the units' without looking at the ducts, so it can stop at the
      // first duct across its way. With a unit still left out, two more starts lay it under them, at one height throughout.
      const reached = best;
      const boxes = ordered.some(unit => !reached?.connected.includes(unit.element.id)) ? ductBoxesInScene(baseline, getActiveDuctSettings()) : [];
      if (boxes.length) {
        beginWork(pieces.under);
        const corridor = corridorUnder(Math.min(...boxes.map(box => box.bounds.minZ)), system.outdoor.port, ordered.map(unit => unit.port), options.settings);
        const underSeeds = [...new Map([ordered[0]!, ordered[1] ?? ordered[0]!].map(unit => [unit.element.id, unit])).values()];
        const under = await runner.all(underSeeds.map((seed, index) => startTask(seed, seeds.length + 2 + index, index === 1, corridor)),
          reporter(underSeeds.length, 'a main under the ducts', pieces.under));
        for (const grown of under) {
          mergeSearchStats(searchStats, grown.stats);
          if (grown.network && better(grown.network, best)) best = grown.network;
        }
        endWork(pieces.under);
      } else skipWork(pieces.under);
      // (The first round's start this network came from, when no later round bettered it: a later search of the same
      // drawing may begin from it alone, preferredStarts.)
      if (best && best === firstRoundBest && bestStart) result.winningStarts = { ...(result.winningStarts ?? {}), [system.outdoor.element.id]: bestStart };
      // (What follows, to the network's end, is the progress bar's last piece of this outdoor unit.)
      beginWork(pieces.finish);
      const arrangements = new Set(best?.generated.map(element => record(element.properties.networkLevelPlan).arrangement) ?? []);
      const systemLabel = system.outdoor.element.label || system.outdoor.element.id;
      if (flat && best && !arrangements.has('side-by-side')) {
        const stacked = arrangements.has('liquid-above') ? 'liquid over gas' : 'gas over liquid';
        issues.push(asked === 'two-levels'
          ? `${systemLabel}: neither on two levels low in the void nor on one level high in it could the pair reach every unit, so its levels are taken from the units' alone, ${stacked}.`
          : asked === 'one-level-low'
            ? `${systemLabel}: neither low in the void (on one level or two) nor on one level high in it could the pair reach every unit, so its levels are taken from the units' alone, ${stacked}.`
            : `${systemLabel}: side by side the pair could not reach every unit, so it is stacked, ${stacked}.`);
      } else if (asked === 'two-levels' && best) {
        const plan = record(best.generated.find(element => element.type === 'refrigerant-pipe')?.properties.networkLevelPlan);
        if (typeof plan.gasElevationMm === 'number' && typeof plan.liquidElevationMm === 'number' && Math.abs(plan.gasElevationMm - plan.liquidElevationMm) < 0.5) {
          issues.push(low
            ? `${systemLabel}: on two levels low in the void the pair could not reach every unit (what stands in its way leaves no way round), so it runs on one level high in the void, the liquid dipping under the gas at the branches.`
            : `${systemLabel}: no two levels low in the void suit every unit (${lowSearch && 'reason' in lowSearch ? lowSearch.reason : 'none was searched'}), so the pair runs on one level high in the void, the liquid dipping under the gas at the branches.`);
        }
      } else if (asked === 'one-level-low' && best) {
        // (One level low asked and not laid so: which arrangement it fell back to, and why.)
        const plan = record(best.generated.find(element => element.type === 'refrigerant-pipe')?.properties.networkLevelPlan);
        if (plan.lifts !== true && typeof plan.gasElevationMm === 'number' && typeof plan.liquidElevationMm === 'number') {
          const why = oneLowSearch && 'reason' in oneLowSearch ? oneLowSearch.reason : 'what stands in its way leaves no way round';
          const now = Math.abs(plan.gasElevationMm - plan.liquidElevationMm) < 0.5
            ? 'on one level high in the void, the liquid dipping under the gas at the branches' : 'on two levels low in the void';
          issues.push(`${systemLabel}: on one level low in the void the pair could not reach every unit (${why}), so it runs ${now}.`);
        }
      }
      const previousIndoorIds = new Set([...existingCircuit.indoorIds,
        ...workingScene.filter(element => removableSet.has(element.id)).flatMap(element => ownership(element)?.indoorUnitIds ?? [])]);
      const incumbentMembers = workingScene.filter(element => removableSet.has(element.id));
      const systemPorts = [system.outdoor.port, ...ordered.map(unit => unit.port)];
      const gapLimits = pairLevelGapMm(Math.max(...systemPorts.map(port => port.gasOuterDiameterMm ?? 15.875)),
        Math.max(...systemPorts.map(port => port.liquidOuterDiameterMm ?? 9.525)), options.settings);
      if (best && incumbentMembers.length && supportedIncumbentGeometry(incumbentMembers, workingScene, options.settings)
        && laidAlike(incumbentMembers, best.generated, gapLimits, options.settings, new Set([system.outdoor.element.id]), workingScene)
        && !crossesEquipment(incumbentMembers, allUnits) && !hasNewNetworkPipeClash(baseline, incumbentMembers)) {
        const incumbent = evaluation(workingScene, system, system.indoors.map(unit => unit.element.id), options);
        if (incumbent.feasible && incumbent.score <= best.evaluation.score + 1e-6) {
          reportPreservedNetwork(workingScene, system, options, result);
          issues.push(`${system.outdoor.element.label || system.outdoor.element.id}: existing layout retained; no better feasible alternative was found for the selected objective.`);
          continue;
        }
      }
      const requiredIndoorIds = system.indoors.map(unit => unit.element.id);
      const missingIndoorIds = requiredIndoorIds.filter(id => !best?.connected.includes(id));
      const dropsPreviousIndoor = [...previousIndoorIds].some(id => !best?.connected.includes(id));
      if (!best || dropsPreviousIndoor) {
        reportPreservedNetwork(workingScene, system, options, result);
        const missingLabels = system.indoors.filter(unit => missingIndoorIds.includes(unit.element.id))
          .map(unit => unit.element.label || unit.element.id);
        issues.push(`${system.outdoor.element.label || system.outdoor.element.id}: no complete replacement with clear ports and buildable branch approaches was found${missingLabels.length ? ` for ${missingLabels.join(', ')}` : ''}; existing elements were preserved.`);
        continue;
      }
      const added = finalizeGenerated(options.softenLater ? best.generated : softenBranches(best.generated, baseline, options.settings, new Set([system.outdoor.element.id])),
        system, best.connected, options, best.evaluation.score);
      const evaluationIndoorIds = missingIndoorIds.length ? best.connected : requiredIndoorIds;
      const committedEvaluation = evaluation([...baseline, ...added], system, evaluationIndoorIds, options);
      if (!committedEvaluation.feasible || hasNewNetworkPipeClash(baseline, added)) {
        reportPreservedNetwork(workingScene, system, options, result);
        issues.push('The final connected network did not pass geometry validation; no elements were changed for this outdoor unit.');
        continue;
      }
      result.elementsToAdd.push(...added);
      result.removeElementIds.push(...removable);
      result.connectedIndoorIds.push(...best.connected);
      result.evaluations.push(committedEvaluation);
      if (existingCircuit.ids.length) issues.push(`${system.outdoor.element.label || system.outdoor.element.id}: the unlocked connected circuit was rebuilt; one undo restores its previous layout.`);
      if (missingIndoorIds.length) issues.push(`${system.outdoor.element.label || system.outdoor.element.id}: routed the best feasible sealed subset (${best.connected.length} of ${requiredIndoorIds.length} indoor units). Remaining units need more clear port or branch approach space.`);
      issues.push(...committedEvaluation.advisoryIssues);
      workingScene = [...baseline, ...added];
      } finally {
        endWork(systemPiece);
      }
    }
    result.unconnectedIndoorIds = requested.filter(id => !result.connectedIndoorIds.includes(id));
    result.complete = requested.length > 0 && result.unconnectedIndoorIds.length === 0;
    result.evaluatedCandidates = searchStats.evaluatedCandidates;
    result.metrics = aggregateAutoRouteMetrics(result.evaluations);
    if (result.unconnectedIndoorIds.length && result.connectedIndoorIds.length) issues.push(`${result.unconnectedIndoorIds.length} indoor unit(s) could not be connected within the available fitting and clearance constraints. The connected network has no open branch ends.`);
    // Each unit left out, with why: the reason its branch-kit positions failed most often.
    for (const id of result.unconnectedIndoorIds) {
      const counts = [...(searchStats.unitRejections.get(id) ?? new Map<UnitRejection, number>())].sort((a, b) => b[1] - a[1]);
      if (!counts.length) continue;
      result.diagnosis = { ...(result.diagnosis ?? {}), [id]: counts[0]![0] };
      const element = inputScene.find(candidate => candidate.id === id);
      issues.push(`${element?.label || id}: not connected — ${UNIT_REJECTION_TEXT[counts[0]![0]]}. Move the unit, or the ducts and pipes by its connections, or route its pipes by hand.`);
    }
    if (!result.complete) issues.push(...searchStats.rejectedReasons);
    // An outdoor unit too small (or too large) for the indoor units it serves: routed all the same, and said first.
    const ratios = connectionRatioProblems(inputScene, options.settings);
    if (ratios.length) {
      result.connectionRatios = ratios;
      issues.unshift(...ratios.map(connectionRatioMessage));
    }
    result.issues = [...new Set(issues)];
    options.onProgress?.({ completed: result.connectedIndoorIds.length, total: requested.length, stage: 'done' });
    return result;
  } finally { setActivePipeRoutingSettings(previousSettings); }
}

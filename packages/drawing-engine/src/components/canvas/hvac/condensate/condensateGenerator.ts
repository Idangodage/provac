/**
 * Top-level condensate generation: plan → elements → a structured-clone-safe
 * result for the worker, the preview overlay and the apply command.
 */
import type { HvacElement, Point2D } from '../../../../types';
import { beginWork, declareWork, endWork, workHeard } from '../autoRouteWork';
import { getActiveRoutingBuilding } from '../buildingRoutingState';
import { ductWallsFromWalls } from '../duct/ductBuilding';

import { buildCondensateBom, type CondensateBomRow } from './condensateBom';
import { buildCondensatePlanElements } from './condensateElements';
import type { CondensateEnvelope } from './condensateEnvironment';
import {
  planCondensateNetwork,
  type CondensateCrossing,
  type CondensatePlanOptions,
  type CondensateUnitResult,
  type NetNodeKind,
  type RefrigerantHopProposal,
} from './condensateNetworkPlanner';
import { isCondensateGully } from './condensateTypes';
import { planSurfaceDrains } from './surfaceDrainPlanner';

export interface CondensateNetworkSummary {
  networkId: string;
  gullyId: string;
  gullyLabel: string;
  terminationKind: string;
  unitIds: string[];
  mainSlopePercent: number;
  exposed: boolean;
  nodes: Array<{ id: string; kind: NetNodeKind; x: number; y: number; z: number; slackMm: number; down: string | null }>;
}

export interface CondensateGenerationMetrics {
  unitsTotal: number;
  unitsConnected: number;
  pumpedUnits: number;
  networks: number;
  pipeLengthMm: number;
  fittingCount: number;
  crossings: number;
  hops: number;
}

export interface CondensateGenerationResult {
  elementsToAdd: HvacElement[];
  removeElementIds: string[];
  perUnit: CondensateUnitResult[];
  crossings: CondensateCrossing[];
  hopProposals: RefrigerantHopProposal[];
  networks: CondensateNetworkSummary[];
  unresolvedPaths: Array<{ unitId: string; points: Point2D[]; shortfallMm: number | null }>;
  issues: string[];
  envelope: CondensateEnvelope;
  metrics: CondensateGenerationMetrics;
  bom: CondensateBomRow[];
}

export function generateCondensateNetwork(scene: HvacElement[], options: CondensatePlanOptions): CondensateGenerationResult {
  const voidPlan = planCondensateNetwork(scene, options);
  // Units that drain on a surface (packaged and rooftop units on a roof or the ground, an air handler upright on its
  // floor): each its own trap and run to its outlet, or one proposed beside it (surfaceDrainPlanner.ts).
  const surface = planSurfaceDrains(scene, {
    settings: options.settings, rooms: options.rooms, roofOutlines: getActiveRoutingBuilding()?.outlines,
    ...(options.unitIds ? { unitIds: options.unitIds } : {}),
  });
  // (Without a unit in the void, its "place a termination" is not to the point: the surface drains have theirs.)
  const voidIssues = voidPlan.environment.sources.length ? voidPlan.issues
    : voidPlan.issues.filter((issue) => !/^(Place at least one condensate termination|No indoor units with a drain outlet are in scope)/.test(issue));
  const plan = {
    ...voidPlan,
    networks: [...voidPlan.networks, ...surface.networks],
    perUnit: [...voidPlan.perUnit, ...surface.perUnit],
    issues: [...voidIssues, ...surface.issues],
    environment: {
      ...voidPlan.environment,
      sources: [...voidPlan.environment.sources, ...surface.sources],
      // (An unscoped run already replaces every generated drain: once each.)
      replaceableElementIds: [...new Set([...voidPlan.environment.replaceableElementIds, ...surface.replaceableIds])],
    },
  };
  // The progress bar's last piece of the drains: their elements and bill of materials (autoRouteWork.ts).
  const buildPiece = workHeard() ? declareWork('build', 'cond-build', { units: plan.perUnit.length, networks: plan.networks.length }) : null;
  if (buildPiece) beginWork(buildPiece);
  const generated = buildGeneratedNetwork([...scene, ...surface.proposed], options, plan);
  // (Its proposed outlets first: the drains end at them.)
  generated.elementsToAdd.unshift(...surface.proposed);
  if (buildPiece) endWork(buildPiece);
  return generated;
}

function buildGeneratedNetwork(scene: HvacElement[], options: CondensatePlanOptions, plan: ReturnType<typeof planCondensateNetwork>): CondensateGenerationResult {
  let counter = 0;
  const salt = Math.random().toString(36).slice(2, 8);
  const idFactory = options.idFactory ?? ((prefix: string) => `${prefix}-${salt}${(counter++).toString(36)}`);
  const elementsToAdd = buildCondensatePlanElements(plan, { settings: options.settings, idFactory });
  const pipeLengthMm = elementsToAdd.reduce((sum, element) => {
    const nodes = (element.properties.routeNodes3d as Array<{ x: number; y: number; z: number }>) ?? [];
    let total = 0;
    for (let index = 1; index < nodes.length; index += 1) {
      total += Math.hypot(nodes[index]!.x - nodes[index - 1]!.x, nodes[index]!.y - nodes[index - 1]!.y, nodes[index]!.z - nodes[index - 1]!.z);
    }
    return sum + total;
  }, 0);
  const fittingCount = elementsToAdd.reduce((sum, element) => sum + ((element.properties.fittings as unknown[]) ?? []).length, 0);
  const crossings = plan.networks.flatMap((network) => network.crossings);
  const gullies = scene.filter(isCondensateGully);
  return {
    elementsToAdd,
    removeElementIds: plan.environment.replaceableElementIds,
    perUnit: plan.perUnit,
    crossings,
    hopProposals: plan.hopProposals,
    networks: plan.networks.map((network) => ({
      networkId: network.networkId,
      gullyId: network.sink.gullyId,
      gullyLabel: network.sink.label,
      terminationKind: network.sink.kind,
      unitIds: network.units.map((unit) => unit.source.unitId),
      mainSlopePercent: network.mainSlopePercent,
      exposed: network.exposed,
      nodes: [...network.nodes.values()].map((node) => ({
        id: node.id, kind: node.kind, x: node.point.x, y: node.point.y, z: node.z, slackMm: node.slackMm, down: node.down,
      })),
    })),
    unresolvedPaths: plan.unresolvedPaths,
    issues: plan.issues,
    envelope: plan.envelope,
    metrics: {
      unitsTotal: plan.environment.sources.length,
      unitsConnected: plan.perUnit.filter((unit) => unit.status === 'gravity' || unit.status === 'pumped').length,
      pumpedUnits: plan.perUnit.filter((unit) => unit.status === 'pumped').length,
      networks: plan.networks.length,
      pipeLengthMm,
      fittingCount,
      crossings: crossings.length,
      hops: plan.hopProposals.length,
    },
    bom: buildCondensateBom([...elementsToAdd, ...gullies], options.settings, ductWallsFromWalls(options.walls ?? [])),
  };
}
